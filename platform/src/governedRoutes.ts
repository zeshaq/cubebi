import type { Request, Response as ExpressResponse } from 'express';
import type { Config } from './config.js';
import { GovernedClient } from './governed.js';
import { makeExchange } from './governedExchange.js';
import { decodeGovernedBody, parseGovernedLoad } from './governedQuery.js';
import { loadUndici } from './oidc.js';
import type { SessionChecker } from './session.js';
import type { SessionRow } from './sessionStore.js';
import { openTokens } from './sessionTokens.js';
import type { Sealer } from './seal.js';
import { identityFor } from './viewAs.js';
import { roleHolds } from './permissions.js';

type Send = (url: string, init: RequestInit) => Promise<Response>;
function transport(ca?: string | null): Send {
  if (!ca) return fetch;
  const { Agent, fetch: send } = loadUndici();
  const dispatcher = new Agent({ connect: { ca, rejectUnauthorized: true } });
  return (url, init) =>
    send(url, {
      method: init.method,
      signal: init.signal,
      redirect: 'error',
      cache: 'no-store',
      headers: Object.fromEntries(new Headers(init.headers)),
      body:
        init.body instanceof URLSearchParams
          ? init.body.toString()
          : typeof init.body === 'string'
            ? init.body
            : undefined,
      dispatcher,
    }) as unknown as Promise<Response>;
}

export class GovernedRoutes {
  private readonly client: GovernedClient;
  private readonly running = new Map<string, AbortController>();

  private readonly checker: SessionChecker;
  private readonly sealer: Sealer;
  constructor(config: Config, checker: SessionChecker, sealer: Sealer, send?: Send) {
    this.sealer = sealer;
    this.checker = checker;
    const settings = config.governed;
    if (!settings) throw new Error('Missing measures configuration');
    const exchange = makeExchange(
      config.provider,
      config.oidcClientSecret,
      settings.audience,
      settings.scope,
      send ?? transport(config.provider.caCertificates),
    );
    this.client = new GovernedClient(settings, exchange, send ?? transport(settings.caCertificates));
  }

  // A queued read can outlive a logout, a credential rotation or the start of view-as.
  // Load the session again before each exchange, including retries and cancellation.
  private async access(session: SessionRow): Promise<string> {
    const current = await this.checker.resolveHash(session.idHash);
    if (
      current.kind !== 'session' ||
      current.row.userSub !== session.userSub ||
      current.row.viewAs != null ||
      !current.row.idHash.equals(session.idHash) ||
      identityFor(current.row).role !== identityFor(session).role
    ) {
      throw new Error('Session changed');
    }
    const pair = openTokens(this.sealer, session.idHash, current.row.refreshEnc);
    if (!pair?.access || !pair.expires || pair.expires <= Date.now()) throw new Error('Sign in again');
    return pair.access;
  }

  async metadata(session: SessionRow): Promise<unknown> {
    if (session.viewAs != null || !roleHolds(identityFor(session).role, 'cube.meta')) throw new Error('Unavailable');
    const result = await this.client.read(
      session.userSub,
      () => this.access(session),
      null,
      AbortSignal.timeout(10000),
    );
    if (result.status !== 200) throw new Error('Unavailable');
    return result.body;
  }

  async forward(req: Request, res: ExpressResponse, session: SessionRow, path: string): Promise<void> {
    res.set('Cache-Control', 'no-store');
    const search = new URL(req.originalUrl, 'http://x').search;
    const key = (id: string) => session.idHash.toString('hex') + ':' + id;
    if (session.viewAs != null) {
      res.status(403).json({ error: 'Governed data is unavailable during view as' });
      return;
    }
    if (
      path.startsWith('running-query/') &&
      req.method === 'DELETE' &&
      !req.originalUrl.includes('?') &&
      req.body === undefined
    ) {
      const active = this.running.get(key(String(req.params.id)));
      const cancelled = active && !active.signal.aborted ? 1 : 0;
      active?.abort();
      res.json({ cancelled });
      return;
    }
    let query: unknown = null;
    let multi = false;
    if (path === 'load') {
      try {
        const body: unknown = typeof req.body === 'string' ? decodeGovernedBody(req.body) : req.body;
        query = parseGovernedLoad(req.method, search, body);
        multi =
          req.method === 'GET'
            ? new URLSearchParams(search).has('queryType')
            : Object.hasOwn(body as object, 'queryType');
      } catch {
        res.status(400).json({ error: 'Invalid governed query' });
        return;
      }
    } else if (path !== 'meta' || req.method !== 'GET' || req.originalUrl.includes('?') || req.body !== undefined) {
      res.status(404).json({ error: 'Not found' });
      return;
    }
    const controller = new AbortController();
    const caller = req.get('x-request-id');
    const id = path === 'load' && caller && /^[\w-]{1,64}$/.test(caller) ? key(caller) : undefined;
    if (id && this.running.has(id)) {
      res.status(409).json({ error: 'Request already active' });
      return;
    }
    if (id) this.running.set(id, controller);
    const stop = () => controller.abort();
    res.once('close', stop);
    if (res.destroyed) stop();
    try {
      const result = await this.client.read(session.userSub, () => this.access(session), query, controller.signal);
      // The SDK automatically polls a 502. Only the server may retry governed reads.
      const status = result.status === 502 ? 503 : result.status;
      const body =
        multi && status === 200
          ? { queryType: 'regularQuery', results: [result.body], pivotQuery: query }
          : result.body;
      res.status(status).json(body);
    } catch {
      if (!res.destroyed) res.status(controller.signal.aborted ? 409 : 503).json({ error: 'Query unavailable' });
    } finally {
      res.off('close', stop);
      if (id) this.running.delete(id);
    }
  }
}
