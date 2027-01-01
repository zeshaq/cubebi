// The worker has no browser sessions or TCP listener. A fresh bridge exists only
// for the duration of one dashboard render, under the shared renderer lock.
import { once } from 'node:events';
import { rmSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import express from 'express';
import type pg from 'pg';
import { boundedJson } from '../boundedJson.js';
import { contentIdentity, type DashboardRow } from '../contentAccess.js';
import { cubeTokenFor, mintRequestId } from '../cubeProxy.js';
import { inSnapshot } from '../db.js';
import { permissionsOf } from '../permissions.js';
import { requestRender } from '../renderClient.js';
import { withRenderLock } from '../renderLock.js';
import { RenderTickets } from '../renderTicket.js';
import { DASHBOARD_SQL, publishedDashboard } from '../routes/dashboards.js';
import { onlyKeys, type Body } from '../validate.js';
import { identityFor } from '../viewAs.js';
import type { checkDashboardDelivery } from './dashboardDelivery.js';
import { fileApproval } from './fileApproval.js';
import type { resolveOwner } from './owner.js';
import { StopDelivery } from './policy.js';

type Owner = Awaited<ReturnType<typeof resolveOwner>>;
type File = NonNullable<Awaited<ReturnType<typeof checkDashboardDelivery>>['file']>;
type Cube = { cubeUrl: string; cubeApiSecret: string };
const load = '/cubejs-api/v1/load';
const meta = '/cubejs-api/v1/meta';

function object(value: unknown): Body {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw Error();
  return value as Body;
}

// Only the two JSON client operations used by a printed chart. Reconstruct
// a fixed request instead of accepting a destination or forwarding headers.
export function renderRead(id: number, value: unknown) {
  const read = object(value);
  onlyKeys(read, ['path', 'method', 'body']);
  const { path, method, body } = read;
  if (typeof path !== 'string' || /[#\s\\\p{Cc}]/u.test(path)) throw Error();
  let params: Body;
  if (method === 'GET' && body == null) {
    if (path === '/api/me') return { kind: 'me' } as const;
    if (path === '/api/dashboards/' + id) return { kind: 'dashboard' } as const;
    if (path === meta) return { kind: 'meta' } as const;
    if (!path.startsWith(load + '?')) throw Error();
    const search = new URLSearchParams(path.slice(load.length + 1));
    if (search.size !== 2 || search.get('queryType') !== 'multi') throw Error();
    params = { queryType: 'multi', query: JSON.parse(search.get('query') ?? '') as unknown };
  } else if (method === 'POST' && path === load && typeof body === 'string') {
    params = object(JSON.parse(body));
    onlyKeys(params, ['query', 'queryType']);
  } else throw Error();
  const query = object(params.query);
  if (params.queryType !== 'multi' || 'sql' in query) throw Error();
  return { kind: 'load', body: JSON.stringify({ query, queryType: 'multi' }) } as const;
}

async function readCube(cube: Cube, owner: Owner, signal: AbortSignal, body?: string) {
  const token = cubeTokenFor(owner, identityFor(owner).role, cube.cubeApiSecret, Math.floor(Date.now() / 1000));
  const response = await fetch(cube.cubeUrl + (body ? load : meta), {
    method: body ? 'POST' : 'GET',
    body,
    redirect: 'error',
    signal: AbortSignal.any([signal, AbortSignal.timeout(45000)]),
    headers: { Authorization: token, 'Content-Type': 'application/json', 'x-request-id': mintRequestId(undefined) },
  });
  if (!response.ok) {
    await response.body?.cancel();
    throw Error();
  }
  const result = object(await boundedJson(response, 16 * 1024 * 1024));
  if ('error' in result && result.error !== 'Continue wait') throw Error();
  return result;
}

async function readDashboard(pool: pg.Pool, file: File, owner: Owner) {
  return inSnapshot(pool, async (db) => {
    const row = (await db.query<DashboardRow>(DASHBOARD_SQL.one, [file.id])).rows[0];
    if (!row || !row.published_version || row.published_version !== file.version) throw new StopDelivery();
    const board = await publishedDashboard(db, row, contentIdentity(owner), 'view');
    const sources = board.items
      .map(({ id, report }) => {
        if (!report || report.query_kind !== 'json') throw new StopDelivery();
        return { itemId: id, reportId: report.id, version: report.version };
      })
      .sort((a, b) => a.itemId - b.itemId);
    if (!isDeepStrictEqual(sources, file.sources)) throw new StopDelivery();
    return board;
  });
}

// Profile-based dashboard controls need the same default as the signed-in
// application. The renderer never needs the subscriber's address or session.
export function renderProfile(owner: Owner) {
  const { role, country } = identityFor(owner);
  return {
    role,
    country,
    realRole: role,
    permissions: permissionsOf(role),
    viewAs: null,
    groups: [],
    roles: [role],
    linkHosts: [],
  };
}

const sockets = {
  read: '/run/cubebi-job-tickets/read.sock',
  render: '/run/cubebi-renderer/renderer.sock',
};

export function renderDashboard(
  pool: pg.Pool,
  cube: Cube,
  file: File,
  signal: AbortSignal,
  confirm: () => Promise<Owner>,
  paths = sockets,
) {
  return withRenderLock(pool, async (lockLost) => {
    const output = file.format === 'csv' ? { format: file.format, tiles: file.tiles } : { format: file.format };
    const tickets = new RenderTickets<File>();
    const stopped = new AbortController();
    const active = AbortSignal.any([signal, stopped.signal, lockLost]);
    const app = express();
    app.disable('x-powered-by');
    app.use(express.json({ limit: '2mb' }));
    let projected = false;
    let refused = false;
    let failed = false;
    app.post('/read', async (req, res) => {
      const approval = tickets.read(req.get('X-Cubebi-Render') ?? '');
      res.set('Cache-Control', 'no-store');
      if (!approval || active.aborted || failed) return void res.sendStatus(403);
      try {
        const read = renderRead(approval.id, req.body);
        const owner = await confirm();
        active.throwIfAborted();
        fileApproval({ ...output, sources: file.sources, recipient: file.recipient }, owner, true);
        let result: unknown;
        if (read.kind === 'me') {
          result = { ...renderProfile(owner), ...(file.format === 'csv' && { scheduledCsv: true }) };
        } else if (read.kind === 'dashboard') {
          result = await readDashboard(pool, approval, owner);
          projected = true;
        } else {
          if (read.kind === 'load' && !projected) throw Error();
          result = await readCube(cube, owner, active, read.kind === 'load' ? read.body : undefined);
        }
        active.throwIfAborted();
        res.json(result);
      } catch (error) {
        if (error instanceof StopDelivery) refused = true;
        failed = true;
        res.sendStatus(403);
      }
    });
    app.use((_error: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
      // Bad JSON must not let a renderer return an incomplete file.
      failed = true;
      res.sendStatus(400);
    });
    if (!cube.cubeApiSecret.trim()) throw Error('Cube unavailable');
    active.throwIfAborted();
    rmSync(paths.read, { force: true });
    const server = app.listen(paths.read);
    const ticket = tickets.issue(file);
    try {
      await once(server, 'listening');
      active.throwIfAborted();
      const bytes = await requestRender(paths.render, {
        caller: 'worker',
        kind: 'dashboard',
        id: file.id,
        ...output,
        search: file.search,
        ticket,
      });
      active.throwIfAborted();
      if (!projected || failed) throw Error();
      return bytes;
    } catch {
      if (refused) throw new StopDelivery();
      throw new Error('Dashboard render unavailable');
    } finally {
      tickets.revoke(ticket);
      stopped.abort();
      server.close();
      server.closeAllConnections();
    }
  });
}
