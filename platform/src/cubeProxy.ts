import { requestId } from './observability.js';
// The Cube proxy: the browser never sees the API secret. Only listed Cube endpoints are forwarded, with a token this
// service signs itself for the person of the session, a new one for every request (plan 1.4 package 1, ADR 0028), which
// carries the role the gate decided for the request (under a view-as context, the admin's own role, while the gate decides
// with the context's; plan 1.4 package 8, ADR 0036), for Cube's API scopes (plan 1.4 package 7, ADR 0034), and a
// request id it mints itself (ADR 0004). Nothing the caller sends reaches Cube as identity: the proxy writes its own
// Authorization and x-request-id headers and forwards no other header of the request. Every forwarded request needs a
// permission decided for it on the path that is forwarded (plan 1.5 package 1, src/permissions.ts): the cancel route's by
// the gate, the generic route's here, on the decoded path; forwardToCube refuses to forward without one the person's
// role holds, and after that 403 has been sent calls the refusal hook (the audit log's record, plan 1.7 package 1) with
// the entry's name: "cube <path>" for a Cube entry, the table entry's name for the cancel route.
// Under a view-as context (plan 1.4 package 8, task 1.4.6, ADR 0036) every one of these reads identityFor
// (src/viewAs.ts) and nothing else: the permission is decided with the context's role, the token carries the context's
// groups and country, the session's own subject, and the role the gate decided for the request; under a view-as
// context, the admin's own role, while the gate decides with the context's (D-1.4-y). A caller still sends nothing that
// reaches Cube as identity: a context is stored by an admin through its own audited route, of a fixed form.
import { RunningQueries } from './runningQueries.js';
import { validateBindings } from './sqlParams.js';
import { randomUUID } from 'node:crypto';
import type { Express, Request, Response } from 'express';
import { cubeTokenPayload, signCubeToken } from './cubeIdentity.js';
import { redactSecrets } from './logRedact.js';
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
import type { Role } from './roles.js';
import { NOT_SIGNED_IN, sessionOf } from './session.js';
import type { SessionRow } from './sessionStore.js';
import { identityFor } from './viewAs.js';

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
 * The token for one request: the session's subject, the groups and country identityFor gives (the session's own, or a
 * view-as context's for an admin, plan 1.4 package 8), and the role the gate decided for the request; under a view-as
 * context, the admin's own role, while the gate decides with the context's (the caller passes the session's real role,
 * which without a context is the value the gate compared; plan 1.4 package 7, D-1.4-y), signed for five minutes. The
 * claim rules are applied
 * again here, so a row written before them is read by the same rules; but such a row cannot recover an entry the old
 * code already dropped (it kept the strings of a groups claim, so a raw ["finance", 7] is stored as ["finance"] and still
 * gives finance). That lasts until the row's first session check after the deploy, which rewrites it by the rules.
 */
export function cubeTokenFor(
  session: Pick<SessionRow, 'userSub' | 'claims' | 'viewAs'>,
  role: Role,
  secret: string,
  nowSeconds: number,
): string {
  const { groups, country } = identityFor(session);
  return signCubeToken(secret, cubeTokenPayload(session.userSub, { groups, country }, role, nowSeconds));
}

export interface CubeProxyOptions {
  governed?: import('./governedRoutes.js').GovernedRoutes;
  cubeUrl: string;
  /** CUBEJS_API_SECRET, which Cube verifies the tokens with. */
  cubeApiSecret: string;
  /** Seconds since the epoch (the unit tests pass their own). */
  nowSeconds?: () => number;
  /** Called after a refusal by role has been answered (src/audit.ts, refusalRecorder; src/app.ts wires it). */
  onRefused: RefusalHook;
}

const realNowSeconds = (): number => Math.floor(Date.now() / 1000);

// Cancel only server-minted request ids. Cube returns full queue entries, possibly
// containing SQL and filter values. Neither callers nor logs get those entries.
async function cancelAtCube(url: string, token: string, ids: string[]): Promise<number> {
  if (!ids.length) return 0;
  let failed = 0;
  let count = 0;
  // Limit fan-out for a request that polled for a long time.
  for (let i = 0; i < ids.length; i += 4) {
    const counts = await Promise.allSettled(
      ids.slice(i, i + 4).map(async (id) => {
        const response = await fetch(url + '/cubejs-api/v1/running-query/' + id, {
          method: 'DELETE',
          headers: { Authorization: token, 'x-request-id': randomUUID() },
          signal: AbortSignal.timeout(10000),
          redirect: 'error',
        });
        if (!response.ok) {
          await response.body?.cancel();
          throw new Error('Cube refused cancellation');
        }
        const body = (await response.json()) as { result?: unknown } | null;
        return Array.isArray(body?.result) ? body.result.length : 0;
      }),
    );
    for (const result of counts) {
      if (result.status === 'fulfilled') count += result.value;
      else failed++;
    }
  }
  if (failed) throw new Error('Cancellation incomplete');
  return count;
}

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
  running: RunningQueries,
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
  const identity = identityFor(session);
  const role = identity.role;
  if (!isPermission(decided) || !roleHolds(role, decided)) {
    refuseByRole(res);
    opts.onRefused(session, role, entry);
    return;
  }
  if (opts.governed) {
    return opts.governed.forward(req, res, session, path);
  }
  // Keep the role check first so a refused role cannot probe statement validation.
  if (path === 'cubesql' && req.body && Object.hasOwn(req.body as object, 'params')) {
    try {
      validateBindings((req.body as Record<string, unknown>).params);
    } catch {
      res.status(400).json({ error: 'Invalid SQL parameter bindings' });
      return;
    }
  }
  let finish: (() => string[]) | undefined;
  const caller = req.get('x-request-id');
  try {
    const headers: Record<string, string> = {
      // The session's real role: the role compared above when no context is applied; under a view-as context the
      // admin's own (D-1.4-y), whose scopes hold every lower role's (fact (e) of plan 1.4 package 8).
      Authorization: cubeTokenFor(
        session,
        identity.realRole,
        opts.cubeApiSecret,
        (opts.nowSeconds ?? realNowSeconds)(),
      ),
      'Content-Type': 'application/json',
      'x-request-id': mintRequestId(caller, () => requestId(res) ?? randomUUID()),
    };
    if (decided === 'cube.cancel') {
      const ids = running.cancel(session.idHash.toString('hex'), String(req.params.id));
      const cancelled = await cancelAtCube(opts.cubeUrl, headers.Authorization!, ids);
      res.set('Cache-Control', 'no-store').json({ cancelled });
      return;
    }
    if ((path === 'load' || path === 'cubesql') && caller && CALLER_REQUEST_ID.test(caller)) {
      finish = running.begin(session.idHash.toString('hex'), caller, headers['x-request-id']!);
    }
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
    if (decided === 'cube.cancel') console.error('Cube cancellation failed (502)');
    else
      console.error(
        `Cube request failed (${req.method} ${path}):`,
        redactSecrets(e instanceof Error ? e.message : String(e), []),
      );
    res.status(502).json({ error: 'Cube is unreachable' });
  } finally {
    // An in-flight load may have queued another step after the first DELETE.
    const retry = finish?.();
    if (retry?.length) {
      const token = cubeTokenFor(session, identity.realRole, opts.cubeApiSecret, (opts.nowSeconds ?? realNowSeconds)());
      void cancelAtCube(opts.cubeUrl, token, retry).catch(() => console.error('Cube cancellation retry failed'));
    }
  }
}

/** Registers the proxy's routes. The order matters; see the comment on the first route. */
export function registerCubeProxy(app: Express, opts: CubeProxyOptions): void {
  const running = new RunningQueries();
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
      running,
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
    return forwardToCube(req, res, path, opts, running, permission, cubeEntryName(path));
  });
}
