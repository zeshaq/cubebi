import type { Usage } from './model.js';
import { createServer as httpServer } from 'node:http';
import { timingSafeEqual } from 'node:crypto';

export function createServer(secret: string, check: (token: string, signal: AbortSignal, record: (usage: Usage) => void) => Promise<string>) {
  const expected = Buffer.from('Bearer ' + secret);
  let active = false;
  return httpServer({ requestTimeout: 15000, headersTimeout: 10000 }, async (req, res) => {
    const fail = (status: number) => res.writeHead(status, { Connection: 'close' }).end();
    if (req.method !== 'POST' || req.url !== '/check') return fail(404);
    const auth = Buffer.from(req.headers.authorization ?? '');
    if (auth.length !== expected.length || !timingSafeEqual(auth, expected)) return fail(401);
    if (req.headers['content-type']?.split(';')[0]?.trim() !== 'application/json') return fail(415);
    const controller = new AbortController();
    res.once('close', () => { if (!res.writableEnded) controller.abort(); });
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(50000)]);
    let token: string;
    try {
      let size = 0;
      const chunks: Buffer[] = [];
      for await (const chunk of req.iterator({ destroyOnReturn: false })) {
        if ((size += chunk.length) > 32768) {
          req.resume();
          return fail(413);
        }
        chunks.push(chunk);
      }
      const body = JSON.parse(Buffer.concat(chunks).toString());
      if (typeof body?.cubeToken !== 'string' || !body.cubeToken.trim() || Object.keys(body).length !== 1) return fail(400);
      token = body.cubeToken;
    } catch {
      return fail(400);
    }
    if (active) return fail(429);
    active = true;
    let usage: Usage | undefined;
    try {
      signal.throwIfAborted();
      const answer = await check(token, signal, value => { usage = value; });
      res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }).end(JSON.stringify({ answer, usage }));
    } catch {
      if (usage) res.writeHead(502, { 'Content-Type': 'application/json' }).end(JSON.stringify({ usage }));
      else fail(502);
    } finally {
      active = false;
    }
  });
}
