// A renderer gets an opaque, short-lived ticket, never the user's cookies. Its
// reads pass through the same session, CSRF, role and content checks as the app.
import express, { type Express, type RequestHandler } from 'express';
import { createHash } from 'node:crypto';
import { rmSync } from 'node:fs';
import type pg from 'pg';
import { actorOf, writeRecord } from '../audit.js';
import {
  contentRoute,
  dashboardObject,
  loadContent,
  maySeeSql,
  reportObject,
  RoleRefused,
  type DashboardRow,
  type ReportRow,
  type ContentIdentity,
} from '../contentAccess.js';
import { inSnapshot } from '../db.js';
import { HttpError } from '../errors.js';
import { PATHS, type RefusalHook } from '../permissions.js';
import { requestRender } from '../renderClient.js';
import { withRenderLock } from '../renderLock.js';
import { RenderTickets } from '../renderTicket.js';
import { sessionOf } from '../session.js';
import { onlyKeys, parseDbId, referenceField, type Body } from '../validate.js';
import { DASHBOARD_SQL } from './dashboards.js';
import { REPORT_SQL } from './reports.js';
import { presetView } from './presets.js';
import { dashboardNotices } from '../jobs/dashboardDelivery.js';

type Kind = 'dashboard' | 'report';
interface Scope {
  cookie: string;
  csrf: string;
  object: string;
  identity: string;
  snapshot?: string;
}
const tickets = new RenderTickets<Scope>();
let localOrigin = '';
const snapshot = (content: unknown) => createHash('sha256').update(JSON.stringify(content)).digest('hex');

function fingerprint(s: NonNullable<ReturnType<typeof sessionOf>>) {
  return JSON.stringify([s.userSub, s.claims, s.viewAs]);
}

export const checkRender: RequestHandler = (req, res, next) => {
  const key = req.get('X-Cubebi-Render');
  if (key === undefined) return next();
  const scope = tickets.read(key);
  const session = sessionOf(res);
  if (!scope || !session || fingerprint(session) !== scope.identity) {
    res.sendStatus(403);
    return;
  }
  next();
};

export function allowedRead(object: string, path: string, method: string) {
  if (method === 'GET' && (path === object || path === '/api/me' || path === '/cubejs-api/v1/meta')) return true;
  return (
    (method === 'GET' || method === 'POST') &&
    /^\/cubejs-api\/v1\/(?:load|cubesql|sql-filters)(?:\?[^#\s]*)?$/.test(path)
  );
}

// A separate Unix listener, with a fixed local destination. Request headers,
// session secrets and token-bearing responses never cross into the child.
export function renderBridgeApp(port: number, publicUrl: string) {
  localOrigin = 'http://127.0.0.1:' + port;
  const bridge = express();
  bridge.use(express.json({ limit: '2mb' }));
  bridge.post('/read', async (req, res) => {
    const key = req.get('X-Cubebi-Render') ?? '';
    const scope = tickets.read(key);
    const { path, method, body } = (req.body ?? {}) as Body;
    if (
      !scope ||
      typeof path !== 'string' ||
      typeof method !== 'string' ||
      !allowedRead(scope.object, path, method) ||
      (method === 'POST' && typeof body !== 'string')
    ) {
      res.sendStatus(403);
      return;
    }
    try {
      const answer = await fetch(localOrigin + path, {
        method,
        headers: {
          cookie: scope.cookie,
          'X-CSRF-Token': scope.csrf,
          origin: new URL(publicUrl).origin,
          'X-Cubebi-Render': key,
          'Content-Type': 'application/json',
        },
        redirect: 'error',
        body: method === 'POST' ? String(body) : undefined,
        signal: AbortSignal.timeout(50000),
      });
      if (!answer.ok) {
        await answer.body?.cancel();
        res.sendStatus(answer.status);
        return;
      }
      const value = (await answer.json()) as Body;
      if (path === scope.object) scope.snapshot = snapshot(value);
      if (path === '/api/me') {
        delete value.csrfToken;
        delete value.email;
      }
      res.json(value);
    } catch {
      res.sendStatus(503);
    }
  });
  bridge.use((_error: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    res.sendStatus(400);
  });
  return bridge;
}

export function startRenderBridge(port: number, publicUrl: string) {
  const bridge = renderBridgeApp(port, publicUrl);
  const socket = '/run/cubebi-tickets/read.sock';
  rmSync(socket, { force: true });
  return bridge.listen(socket);
}

type TileRevision = { reportId: number; reportVersion: number; updatedAt: string };

async function checkAccess(
  pool: pg.Pool,
  who: ContentIdentity,
  kind: Kind,
  id: number,
  tile?: number,
  revision?: TileRevision,
) {
  await inSnapshot(pool, async (db) => {
    if (kind === 'report') {
      const row = (await db.query<ReportRow>(REPORT_SQL.one, [id])).rows[0];
      if (!row) throw new HttpError(404, 'Not found');
      const state = await loadContent(db, [reportObject(row)]);
      state.require(who, reportObject(row), 'view');
      if (row.query_kind === 'sql') {
        if (!maySeeSql(who)) throw new RoleRefused();
        const params = (row.query as { params?: unknown } | null)?.params;
        if (Array.isArray(params) && params.length)
          throw new HttpError(409, 'Downloads are unavailable for SQL reports with parameters');
      }
    } else {
      const row = (await db.query<DashboardRow & { updated_at: Date }>(DASHBOARD_SQL.one, [id])).rows[0];
      if (!row || row.published_version === 0) throw new HttpError(404, 'Not found');
      const state = await loadContent(db, [dashboardObject(row)]);
      state.require(who, dashboardObject(row), 'view');
      if (tile !== undefined) {
        const item = (
          await db.query<{ id: number; report: ReportRow & { version: number } }>(DASHBOARD_SQL.items, [id])
        ).rows.find((i) => i.id === tile);
        if (!item) throw new HttpError(404, 'Not found');
        const reports = await loadContent(db, [reportObject(item.report)]);
        reports.require(who, reportObject(item.report), 'view');
        if (item.report.query_kind === 'sql' && !maySeeSql(who)) throw new RoleRefused();
        if (
          revision &&
          (revision.updatedAt !== row.updated_at.toISOString() ||
            revision.reportId !== item.report.id ||
            revision.reportVersion !== item.report.version)
        )
          throw new HttpError(409, 'Refresh the dashboard before exporting');
      }
    }
  });
}

// For a scheduled link only the server chooses the saved controls. A notice
// carries no right to download and cannot be reused for another dashboard.
async function savedView(
  pool: pg.Pool,
  session: NonNullable<ReturnType<typeof sessionOf>>,
  issuer: string | undefined,
  id: number,
  noticeId: number,
) {
  if (!issuer || session.viewAs) throw new HttpError(404, 'Not found');
  const links = await inSnapshot(pool, (db) =>
    dashboardNotices(db, session, issuer, [{ id: noticeId, kind: 'dashboard_ready' }]),
  );
  const link = links.get(noticeId);
  if (!link || link.object.id !== id) throw new HttpError(404, 'Not found');
  return presetView(link.detail);
}

export function registerDownloads(
  app: Express,
  pool: pg.Pool,
  onRefused: RefusalHook,
  issuer?: string,
  rendererSocket = '/run/cubebi-renderer/renderer.sock',
) {
  for (const [kind, path] of [
    ['dashboard', PATHS.dashboardDownload],
    ['report', PATHS.reportDownload],
  ] as const) {
    app.post(
      path,
      contentRoute('POST', path, onRefused, async (req, res, who) => {
        res.set('Cache-Control', 'no-store');
        const id = parseDbId(req.params.id);
        const input = (req.body ?? {}) as Body;
        // CSV reuses the rows on screen. Check the exact published tile and
        // report before the client saves them. No row data enters this route.
        if (kind === 'dashboard' && input.format === 'csv') {
          onlyKeys(input, ['format', 'tile', 'reportId', 'reportVersion', 'updatedAt']);
          if (!who.sub || who.governed) throw new RoleRefused();
          const tile = referenceField(input, 'tile');
          const reportId = referenceField(input, 'reportId');
          const reportVersion = referenceField(input, 'reportVersion');
          const updatedAt = input.updatedAt;
          if (!tile || !reportId || !reportVersion || typeof updatedAt !== 'string' || !updatedAt)
            throw new HttpError(400, 'Invalid tile revision');
          await checkAccess(pool, who, kind, id, tile, { reportId, reportVersion, updatedAt });
          if (res.destroyed) return;
          await writeRecord(pool, { actor: actorOf(res), action: 'dashboard.download', objectId: id });
          res.json({ ready: true });
          return;
        }
        const fromInbox = kind === 'dashboard' && Object.hasOwn(input, 'noticeId');
        onlyKeys(
          input,
          kind === 'report' ? ['format'] : fromInbox ? ['format', 'noticeId'] : ['format', 'tile', 'search'],
        );
        if (fromInbox && typeof input.noticeId !== 'number') throw new HttpError(400, 'Invalid notice');
        const noticeId = fromInbox ? parseDbId(String(input.noticeId)) : undefined;
        const { format, search } = input;
        if (
          (format !== 'png' && format !== 'pdf') ||
          (search !== undefined && (typeof search !== 'string' || search.length > 8192 || /[#\s]/.test(search))) ||
          (input.tile !== undefined && typeof input.tile !== 'number')
        )
          throw new HttpError(400, 'Invalid download options');
        const tile = input.tile === undefined ? undefined : parseDbId(String(input.tile));
        await checkAccess(pool, who, kind, id, tile);
        const session = sessionOf(res);
        if (process.env.CUBEBI_RENDERER !== '1' || !session || !req.headers.cookie)
          throw new HttpError(503, 'Renderer unavailable');
        const effectiveSearch = noticeId === undefined ? search : await savedView(pool, session, issuer, id, noticeId);
        const scope: Scope = {
          object: '/api/' + kind + 's/' + id,
          identity: fingerprint(session),
          cookie: req.headers.cookie,
          csrf: session.csrfToken,
        };
        const file = await withRenderLock(pool, async (lockLost) => {
          if (res.destroyed) return;
          const ticket = tickets.issue(scope);
          const revoke = () => tickets.revoke(ticket);
          res.once('close', revoke);
          lockLost.addEventListener('abort', revoke, { once: true });
          try {
            const rendered = await requestRender(rendererSocket, {
              kind,
              id,
              format,
              tile,
              ticket,
              search: effectiveSearch,
            });
            if (res.destroyed) return;
            // A second read checks that the session, projected object (including
            // every visible report), and access are still the same at delivery.
            const fresh = await fetch(localOrigin + scope.object, {
              headers: { cookie: scope.cookie, 'X-Cubebi-Render': ticket },
              redirect: 'error',
              signal: AbortSignal.any([lockLost, AbortSignal.timeout(5000)]),
            });
            if (!fresh.ok || snapshot(await fresh.json()) !== scope.snapshot)
              throw new HttpError(403, 'Download no longer available');
            // Access to the dashboard alone is insufficient if the owner
            // removed or replaced this schedule while rendering.
            if (noticeId !== undefined && (await savedView(pool, session, issuer, id, noticeId)) !== effectiveSearch)
              throw new HttpError(404, 'Not found');
            return rendered;
          } finally {
            lockLost.removeEventListener('abort', revoke);
            res.off('close', revoke);
            revoke();
          }
        });
        if (!file || res.destroyed) return;
        await writeRecord(pool, { actor: actorOf(res), action: kind + '.download', objectId: id });
        if (!res.destroyed) res.attachment(kind + '-' + id + (tile ? '-tile-' + tile : '') + '.' + format).send(file);
      }),
    );
  }
}
