import { queryRowLimit } from './rowLimit.js';
import { validTurn, validMenu, type Handler, type MenuIdentity } from './turn.js';
import type { Usage } from './model.js';
import type { Provider } from './provider.js';
import { createServer as httpServer } from 'node:http';
import { timingSafeEqual } from 'node:crypto';

type Menu = (identity:MenuIdentity & {skillsOnly:boolean}, signal:AbortSignal) => Promise<unknown>;

export function createServer(secret: string, check: (token: string, signal: AbortSignal, record: (usage: Usage) => void) => Promise<string>, turn?: Handler, menu?: Menu, provider: Provider = 'anthropic') {
  const expected = Buffer.from('Bearer ' + secret);
  let active = false;
  let turns = 0;
  let menus = 0;
  return httpServer({ requestTimeout: 15000, headersTimeout: 10000 }, async (req, res) => {
    const fail = (status: number) => res.writeHead(status, { Connection: 'close' }).end();
    const chat = req.url === '/turn' && turn;
    const discover = req.url === '/menu' && menu;
    if (req.method !== 'POST' || (!chat && !discover && req.url !== '/check')) return fail(404);
    const auth = Buffer.from(req.headers.authorization ?? '');
    if (auth.length !== expected.length || !timingSafeEqual(auth, expected)) return fail(401);
    if (req.headers['content-type']?.split(';')[0]?.trim() !== 'application/json') return fail(415);
    // Only inference routes send data off the host. Older platforms used Anthropic.
    if (!discover && (req.headers['x-cubebi-ai-provider'] ?? 'anthropic') !== provider) return fail(503);
    const controller = new AbortController();
    res.once('close', () => { if (!res.writableEnded) controller.abort(); });
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(chat ? 90000 : 50000)]);
    let body: unknown;
    try {
      let size = 0;
      const chunks: Buffer[] = [];
      for await (const chunk of req.iterator({ destroyOnReturn: false })) {
        if ((size += chunk.length) > (chat ? 1024 * 1024 : 32768)) {
          req.resume();
          return fail(413);
        }
        chunks.push(chunk);
      }
      body = JSON.parse(new TextDecoder('utf8', { fatal: true }).decode(Buffer.concat(chunks)));
    } catch {
      return fail(400);
    }
    if (discover) {
      if (!validMenu(body)) return fail(400);
      if (menus >= 4) return fail(429);
      menus++;
      try {
        const result = await discover(body, signal);
        res.writeHead(200, { 'Content-Type':'application/json', 'Cache-Control':'no-store' }).end(JSON.stringify(result));
      } catch {
        fail(502);
      } finally {
        menus--;
      }
      return;
    }
    if (chat) {
      // Refuse mismatched overlay versions or configuration before contacting the provider.
      if ((req.headers['x-cubebi-ai-row-cap'] ?? '100') !== String(queryRowLimit)) return fail(503);
      if (!validTurn(body)) return fail(400);
      if (turns >= 4) return fail(429);
      turns++;
      try {
        res.writeHead(200, { 'Content-Type': 'application/x-ndjson', 'Cache-Control': 'no-store' });
        res.flushHeaders();
        await chat(body, signal, event => {
          if (res.destroyed) return;
          res.write(JSON.stringify(event) + '\n');
        });
      } catch {
        if (!res.destroyed) res.write(JSON.stringify({ t: 'error', code: signal.aborted ? 'timeout' : 'unavailable' }) + '\n');
      } finally {
        turns--;
        res.end();
      }
      return;
    }
    if (!body || typeof body !== 'object' || !('cubeToken' in body) ||
        typeof body.cubeToken !== 'string' || !body.cubeToken.trim() || Object.keys(body).length !== 1) return fail(400);
    if (active) return fail(429);
    active = true;
    let usage: Usage | undefined;
    try {
      signal.throwIfAborted();
      const answer = await check(body.cubeToken, signal, value => { usage = value; });
      res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }).end(JSON.stringify({ answer, usage }));
    } catch {
      if (usage) res.writeHead(502, { 'Content-Type': 'application/json' }).end(JSON.stringify({ usage }));
      else fail(502);
    } finally {
      active = false;
    }
  });
}
