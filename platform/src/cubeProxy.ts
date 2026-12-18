// The Cube proxy: the browser never sees the API secret. Only listed Cube endpoints are forwarded, with a token this
// service signs itself for the person of the session, a new one for every request (plan 1.4 package 1, ADR 0028), which
// carries the role the gate decided for the request, for Cube's API scopes (plan 1.4 package 7, ADR 0034), and a
// request id it mints itself (ADR 0004). Nothing the caller sends reaches Cube as identity: the proxy writes its own
// Authorization and x-request-id headers and forwards no other header of the request. Every forwarded request needs a
// permission decided for it on the path that is forwarded (plan 1.5 package 1, src/permissions.ts): the cancel route's by
// the gate, the generic route's here, on the decoded path; forwardToCube refuses to forward without one the person's
// role holds, and after that 403 has been sent calls the refusal hook (the audit log's record, plan 1.7 package 1) with
// the entry's name: "cube <path>" for a Cube entry, the table entry's name for the cancel route.
import { randomUUID } from 'node:crypto';
import type { Express, Request, Response } from 'express';
import { cubeIdentity, cubeTokenPayload, signCubeToken } from './cubeIdentity.js';
import {
  cubeEntryName,
  cubePermission,
  hasQueryString,
  isPermission,
  PATHS,
  refuseByRole,
  roleHolds,
  tableEntryName,
  type Permission,
  type RefusalHook,
} from './permissions.js';
import { roleOfClaims, type Role } from './roles.js';
import { NOT_SIGNED_IN, sessionOf } from './session.js';
import type { SessionRow } from './sessionStore.js';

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

/**
 * The token for one request: the session's subject, and its groups and country as the session stores them, and the role
 * the gate decided for this request (the caller passes the value it compared, so that the gate and Cube never decide on
 * two different roles within one request; plan 1.4 package 7), signed for five minutes. The claim rules are applied
 * again here, so a row written before them is read by the same rules; but such a row cannot recover an entry the old
 * code already dropped (it kept the strings of a groups claim, so a raw ["finance", 7] is stored as ["finance"] and still
 * gives finance). That lasts until the row's first session check after the deploy, which rewrites it by the rules.
 */
export function cubeTokenFor(
  session: Pick<SessionRow, 'userSub' | 'claims'>,
  role: Role,
  secret: string,
  nowSeconds: number,
): string {
  return signCubeToken(secret, cubeTokenPayload(session.userSub, cubeIdentity(session.claims), role, nowSeconds));
}

export interface CubeProxyOptions {
  cubeUrl: string;
  /** CUBEJS_API_SECRET, which Cube verifies the tokens with. */
  cubeApiSecret: string;
  /** Seconds since the epoch (the unit tests pass their own). */
  nowSeconds?: () => number;
  /** Called after a refusal by role has been answered (src/audit.ts, refusalRecorder; src/app.ts wires it). */
  onRefused: RefusalHook;
}

const realNowSeconds = (): number => Math.floor(Date.now() / 1000);

/**
 * Forwards one request to Cube, in the session's name. The permission decided for the request is required: without one,
 * or with one the person's role does not hold, nothing is forwarded and the answer is the role refusal (rule 5), after
 * which the refusal hook is called with the entry's name.
 */
async function forwardToCube(
  req: Request,
  res: Response,
  path: string,
  opts: CubeProxyOptions,
  decided: Permission,
  entry: string,
): Promise<void> {
  const qs = new URL(req.originalUrl, 'http://x').search;
  // Every route here is behind the session middleware (src/app.ts); without a session nothing is signed.
  const session = sessionOf(res);
  if (!session) {
    res.set('Cache-Control', 'no-store').status(401).json(NOT_SIGNED_IN);
    return;
  }
  const role = roleOfClaims(session.claims);
  if (!isPermission(decided) || !roleHolds(role, decided)) {
    refuseByRole(res);
    opts.onRefused(session, role, entry);
    return;
  }
  try {
    const headers: Record<string, string> = {
      // The role compared above, and no other reading of the row: Cube's API scopes follow the gate's decision.
      Authorization: cubeTokenFor(session, role, opts.cubeApiSecret, (opts.nowSeconds ?? realNowSeconds)()),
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
  // The gate decided cube.cancel for this route (src/permissions.ts).
  app.delete(PATHS.cubeCancel, (req, res) => {
    const id = String(req.params.id);
    if (!RUNNING_QUERY_ID.test(id)) {
      res.status(400).json({ error: 'bad id' });
      return;
    }
    return forwardToCube(
      req,
      res,
      `running-query/${id}`,
      opts,
      'cube.cancel',
      tableEntryName({ method: 'DELETE', path: PATHS.cubeCancel }),
    );
  });
  // The gate passes this route here undecided: the permission is decided on the decoded path that is forwarded, and on
  // whether the request has a query string at all (rule 2 of plan 1.5). An unlisted path stays 404.
  app.all([PATHS.cubeOne, PATHS.cubeTwo], (req, res) => {
    const params = req.params as Record<string, string | undefined>;
    const path = [params.a, params.b].filter(Boolean).join('/');
    const permission = isAllowedCubePath(path) ? cubePermission(path, hasQueryString(req)) : null;
    if (permission === null) {
      res.status(404).json({ error: 'Not found' });
      return;
    }
    return forwardToCube(req, res, path, opts, permission, cubeEntryName(path));
  });
}
