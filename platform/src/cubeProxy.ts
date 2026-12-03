// The Cube proxy: the browser never sees the API secret. Only listed Cube endpoints are forwarded, with a token
// this service signs itself and a request id it mints itself (ADR 0004).
import { randomUUID } from 'node:crypto';
import type { Express, Request, Response } from 'express';
import jwt from 'jsonwebtoken';

/** Core endpoints the app may call. Anything else under /cubejs-api is refused with 404. */
export const CUBE_PATHS: ReadonlySet<string> = new Set([
  'load',
  'meta',
  'sql',
  'dry-run',
  'cubesql',
  'cubesql/params',
  'convert-query',
  'sql-filters',
]);

/** The id of a query to cancel (DELETE running-query/:id). */
export const RUNNING_QUERY_ID = /^[\w-]{1,200}$/;
/** A caller's x-request-id that is kept, as a suffix of the id this service mints. */
export const CALLER_REQUEST_ID = /^[\w-]{1,64}$/;

/**
 * The subject of the tokens this service signs for Cube. Cube's logger hook writes it to query_log.user_sub for
 * every query, so it keeps the value it had before the service was renamed, and old and new rows stay alike.
 */
export const CUBE_TOKEN_SUBJECT = 'cubebi-web';

export function isAllowedCubePath(path: string): boolean {
  return CUBE_PATHS.has(path);
}

/**
 * The request id sent to Cube. The proxy mints every id itself, so two requests can never share one: the query log
 * keeps one record per id (cube/cube.js). A caller's x-request-id that matches CALLER_REQUEST_ID is appended as a
 * suffix, so a caller can still find its request in the query log; any other value is dropped.
 */
export function mintRequestId(callerId: string | undefined, uuid: () => string = randomUUID): string {
  return callerId && CALLER_REQUEST_ID.test(callerId) ? `${uuid()}-${callerId}` : uuid();
}

/** Signs a token for Cube valid for an hour, and reuses it while more than five minutes of that are left. */
export class CubeTokenCache {
  private token: string | null = null;
  private exp = 0;

  constructor(
    private readonly secret: string,
    private readonly nowSeconds: () => number = () => Math.floor(Date.now() / 1000),
  ) {}

  get(): string {
    const now = this.nowSeconds();
    if (this.token && this.exp - now > 300) return this.token;
    const exp = now + 3600;
    this.token = jwt.sign({ sub: CUBE_TOKEN_SUBJECT, exp }, this.secret);
    this.exp = exp;
    return this.token;
  }
}

export interface CubeProxyOptions {
  cubeUrl: string;
  tokens: CubeTokenCache;
}

async function forwardToCube(req: Request, res: Response, path: string, opts: CubeProxyOptions): Promise<void> {
  const qs = new URL(req.originalUrl, 'http://x').search;
  try {
    const headers: Record<string, string> = {
      Authorization: opts.tokens.get(),
      'Content-Type': 'application/json',
      'x-request-id': mintRequestId(req.get('x-request-id')),
    };
    const upstream = await fetch(`${opts.cubeUrl}/cubejs-api/v1/${path}${qs}`, {
      method: req.method,
      headers,
      body: ['POST', 'PUT'].includes(req.method) ? JSON.stringify(req.body) : undefined,
    });
    const type = upstream.headers.get('content-type') || 'application/json';
    res
      .status(upstream.status)
      .type(type)
      .send(await upstream.text());
  } catch (e) {
    console.error(`Cube request failed (${req.method} ${path}):`, e instanceof Error ? e.message : String(e));
    res.status(502).json({ error: 'Cube is unreachable' });
  }
}

/** Registers the proxy's routes. The order matters; see the comment on the first route. */
export function registerCubeProxy(app: Express, opts: CubeProxyOptions): void {
  // Cancel a long-running query (e.g. when a user leaves a dashboard). Registered BEFORE the general route below:
  // that pattern also matches this path and would answer 404 first.
  app.delete('/cubejs-api/v1/running-query/:id', (req, res) => {
    const id = String(req.params.id);
    if (!RUNNING_QUERY_ID.test(id)) {
      res.status(400).json({ error: 'bad id' });
      return;
    }
    return forwardToCube(req, res, `running-query/${id}`, opts);
  });
  app.all(['/cubejs-api/v1/:a', '/cubejs-api/v1/:a/:b'], (req, res) => {
    const params = req.params as Record<string, string | undefined>;
    const path = [params.a, params.b].filter(Boolean).join('/');
    if (!isAllowedCubePath(path)) {
      res.status(404).json({ error: 'Not found' });
      return;
    }
    return forwardToCube(req, res, path, opts);
  });
}
