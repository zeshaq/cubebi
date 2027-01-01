// The stored notice never contains a name. Resolve the object and its current access
// in the same read-only snapshot. Do not expose even the object id after access ends.
import type { Express, Response } from 'express';
import type pg from 'pg';
import {
  contentIdentity,
  dashboardObject,
  folderObject,
  loadContent,
  reportObject,
  visibleDashboard,
  type DashboardRow,
  type FolderPlaceRow,
} from '../contentAccess.js';
import { dashboardAnswers, dashboardNotices } from '../jobs/dashboardDelivery.js';
import { chatAnswers } from '../jobs/chatAnswer.js';
import { reportAnswers } from '../jobs/reportAnswer.js';
import { alertNotices } from '../alerts/notice.js';
import { inSnapshot, inTransaction } from '../db.js';
import { actorOf, writeRecord } from '../audit.js';
import { leaveReader, readerNotices } from '../jobs/readerNotices.js';
import { HttpError, wrap } from '../errors.js';
import { PATHS } from '../permissions.js';
import { sessionOf } from '../session.js';
import { MAX_DB_ID, parseDbId, onlyKeys } from '../validate.js';

interface Item {
  id: number;
  kind: string;
  detail: unknown;
  count: number;
  updated_at: Date;
  read_at: Date | null;
  report_id: number | null;
  dashboard_id: number | null;
  folder_id: number | null;
}

function identity(res: Response) {
  res.set('Cache-Control', 'no-store');
  const session = sessionOf(res);
  if (!session) throw new HttpError(401, 'Not signed in');
  return contentIdentity(session);
}

function validId(v: unknown): v is number {
  return typeof v === 'number' && Number.isInteger(v) && v >= 1 && v <= MAX_DB_ID;
}

export function registerInbox(app: Express, pool: pg.Pool, alertIssuer?: string, scheduledAi = false): void {
  const answerIssuer = () =>
    scheduledAi && process.env.CUBEBI_DELIVERIES === 'true' && process.env.CUBEBI_SCHEDULED_AI === 'true'
      ? alertIssuer
      : undefined;
  app.get(
    PATHS.inboxAnswer,
    wrap(async (req, res) => {
      identity(res);
      const id = parseDbId(req.params.id);
      const issuer = answerIssuer();
      if (!issuer) throw new HttpError(404, 'Not found');
      const session = sessionOf(res)!;
      const row = await inSnapshot(pool, async (db) => {
        const reports = await reportAnswers(db, session, issuer, [id], true);
        return (
          reports.get(id) ??
          (await chatAnswers(db, session, issuer, [id], true)).get(id) ??
          (await dashboardAnswers(db, session, issuer, [id], true)).get(id)
        );
      });
      if (!row?.answer || !row.answered_at) throw new HttpError(404, 'Not found');
      res.json({ answer: row.answer, answeredAt: row.answered_at });
    }),
  );
  app.get(
    PATHS.inboxUnread,
    wrap(async (_req, res) => {
      const { sub } = identity(res);
      if (sub === null) return res.json({ viewAs: true, count: 0 });
      const { rows } = await pool.query<{ count: number }>(
        `SELECT count(*)::integer AS count FROM
      (SELECT 1 FROM notices WHERE person_sub=$1 AND read_at IS NULL LIMIT 100) unseen`,
        [sub],
      );
      res.json({ viewAs: false, count: rows[0]?.count ?? 0 });
    }),
  );
  app.get(
    PATHS.inbox,
    wrap(async (req, res) => {
      const who = identity(res);
      if (who.sub === null) return res.json({ viewAs: true, items: [] });
      if (Object.keys(req.query).some((k) => k !== 'before')) throw new HttpError(400, 'Only before can be given');
      const before = req.query.before === undefined ? null : parseDbId(req.query.before);
      const { items, hasQuestion } = await inSnapshot(pool, async (db) => {
        let hasQuestion = false;
        // Keep removal reachable after AI or the worker has been switched off.
        if (alertIssuer) {
          const saved = await db.query(
            'SELECT 1 FROM report_deliveries WHERE owner_sub=$1 AND issuer=$2 AND chat_context IS NOT NULL',
            [who.sub, alertIssuer],
          );
          hasQuestion = saved.rows.length > 0;
        }
        const { rows } = await db.query<Item>(
          `SELECT id, kind, detail, count, updated_at, read_at, report_id, dashboard_id, folder_id
          FROM notices WHERE person_sub=$1 AND ($2::int IS NULL OR id<$2) ORDER BY id DESC LIMIT 50`,
          [who.sub, before],
        );
        if (!rows.length) return { items: [], hasQuestion };
        const reports = (
          await db.query<{ id: number; name: string; folder_id: number | null; owner_sub: string | null }>(
            'SELECT id, name, folder_id, owner_sub FROM reports WHERE id = ANY($1::int[])',
            [rows.map((r) => r.report_id)],
          )
        ).rows;
        const dashboards = (
          await db.query<DashboardRow & { name: string }>(
            'SELECT id, name, folder_id, owner_sub, published_version FROM dashboards WHERE id = ANY($1::int[])',
            [rows.map((r) => r.dashboard_id)],
          )
        ).rows;
        const folders = (await db.query<FolderPlaceRow>('SELECT id, name, parent_id, owner_sub FROM folders')).rows;
        const state = await loadContent(
          db,
          [...reports.map(reportObject), ...dashboards.map(dashboardObject)],
          folders,
        );
        function resolve(r: Item) {
          const report = reports.find((o) => o.id === r.report_id);
          if (report && state.mayView(who, reportObject(report)))
            return { kind: 'report', id: report.id, name: report.name };
          const dashboard = dashboards.find((o) => o.id === r.dashboard_id);
          if (dashboard && visibleDashboard(state, who, dashboard))
            return { kind: 'dashboard', id: dashboard.id, name: dashboard.name };
          const folder = folders.find((o) => o.id === r.folder_id);
          if (folder && state.mayView(who, folderObject(folder)))
            return { kind: 'folder', id: folder.id, name: folder.name };
          return null;
        }
        const matches = await alertNotices(db, sessionOf(res)!, alertIssuer, rows);
        const links = await dashboardNotices(db, sessionOf(res)!, alertIssuer, rows);
        const shared = await readerNotices(db, who, alertIssuer, rows);
        const summaries = await dashboardAnswers(db, sessionOf(res)!, answerIssuer(), [...links.keys()]);
        const answers = await reportAnswers(
          db,
          sessionOf(res)!,
          answerIssuer(),
          rows.filter((r) => r.kind === 'report_answer').map((r) => r.id),
        );
        const chats = await chatAnswers(
          db,
          sessionOf(res)!,
          answerIssuer(),
          rows.filter((r) => r.kind === 'chat_answer').map((r) => r.id),
        );
        function answerLink(id: number) {
          const report = answers.get(id);
          return { object: report ? { kind: 'report', id: report.id, name: report.name } : null };
        }
        const items = rows.map((r) => ({
          id: r.id,
          kind: r.kind,
          count: r.count,
          updatedAt: r.updated_at,
          readAt: r.read_at,
          ...(r.kind === 'job_failed'
            ? { object: null, detail: r.detail }
            : r.kind === 'chat_answer'
              ? { object: null, available: chats.has(r.id) }
              : r.kind === 'alert_fired'
                ? (matches.get(r.id) ?? { object: null })
                : r.kind === 'dashboard_ready'
                  ? (shared.get(r.id) ?? {
                      ...(links.get(r.id) ?? { object: null }),
                      ...(summaries.has(r.id) && { summaryAvailable: true }),
                    })
                  : r.kind === 'report_answer'
                    ? answerLink(r.id)
                    : { object: resolve(r) }),
        }));
        return { items, hasQuestion };
      });
      res.json({ items, viewAs: false, ...(hasQuestion && { hasQuestion: true }) });
    }),
  );
  app.post(
    PATHS.inboxLeave,
    wrap(async (req, res) => {
      const who = identity(res);
      const sub = who.sub;
      if (!sub) throw new HttpError(409, 'Leave view as before updating the inbox');
      const id = parseDbId(req.params.id);
      if (!alertIssuer || who.governed) throw new HttpError(404, 'Not found');
      const body: unknown = req.body;
      if (
        !body ||
        typeof body !== 'object' ||
        Array.isArray(body) ||
        Object.keys(body).length ||
        Object.keys(req.query).length
      )
        throw new HttpError(400, 'Expected an empty object');
      await inTransaction(pool, async (db) => {
        await db.query('SELECT pg_advisory_xact_lock(73112, hashtext($1))', [sub]);
        const dashboard = await leaveReader(db, who, alertIssuer, id);
        await writeRecord(db, { actor: actorOf(res), action: 'dashboard.delivery.leave', objectId: dashboard });
      });
      res.sendStatus(204);
    }),
  );
  app.post(
    PATHS.inboxRead,
    wrap(async (req, res) => {
      const { sub } = identity(res);
      if (sub === null) throw new HttpError(409, 'Leave view as before updating the inbox');
      const body = req.body as { ids?: unknown; through?: unknown } | undefined;
      if (!body || Object.keys(body).length !== 1) throw new HttpError(400, 'Specify ids or through');
      onlyKeys(body, ['through', 'ids']);
      const { through, ids } = body;
      if (validId(through)) {
        await pool.query('UPDATE notices SET read_at=now() WHERE person_sub=$1 AND read_at IS NULL AND id<=$2', [
          sub,
          through,
        ]);
      } else if (Array.isArray(ids) && ids.length >= 1 && ids.length <= 100 && ids.every(validId)) {
        await pool.query(
          'UPDATE notices SET read_at=now() WHERE person_sub=$1 AND read_at IS NULL AND id=ANY($2::int[])',
          [sub, ids],
        );
      } else throw new HttpError(400, 'Invalid inbox selection');
      res.sendStatus(204);
    }),
  );
}
