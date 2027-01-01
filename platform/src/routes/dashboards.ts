// /api/dashboards: dashboards and their tiles (dashboard_items). The patterns are the permission table's
// (src/permissions.ts).
// A dashboard is in at most one folder, as a report is (folder_id; src/routes/reports.ts, ADR 0040); where its tiles' reports
// are filed is their own.
// What the person may do with a dashboard is src/contentAccess.ts's to decide (ADR 0041): every handler asks it, a change after its
// locks and in its transaction. A body that names folder_id locks folders before the dashboard's row, as every move does.
// Changing its tiles is changing the dashboard. A dashboard does not share its reports: the tile of one the person may not
// view stays, without the report.
// Every change is written in one transaction with its audit record (plan 1.7 package 1, rule 3; src/audit.ts): a failed
// audit insert rolls the change back and is answered 500 with errorAnswer's fixed body. A change that changes nothing
// (an update or delete of something that does not exist) writes no record. A tile's records carry its dashboard's id.
import type { Express, Response } from 'express';
import type pg from 'pg';
import { actorOf, writeRecord } from '../audit.js';
import {
  contentRoute,
  ContentState,
  dashboardObject,
  loadContent,
  initialAccess,
  recordMove,
  reportObject,
  requireMove,
  visibleDashboard,
  mayEditDashboard,
  shownDashboard,
  shownReport,
  type ContentIdentity,
  type DashboardRow,
  type Level,
  type ReportRow,
} from '../contentAccess.js';
import { acceptDashboard } from '../dashboardFormat.js';
import {
  withStoredZone,
  applyLayout,
  shownLayout,
  tileProjection,
  LAYOUT_SQL,
  repack,
  withoutTiles,
} from '../dashboardLayout.js';
import { inSnapshot, inTransaction } from '../db.js';
import { HttpError } from '../errors.js';
import { PATHS, type RefusalHook } from '../permissions.js';
import {
  everyoneField,
  useFolderAccess,
  isPlacementOnly,
  need,
  parseId,
  referenceField,
  requireString,
  type Body,
} from '../validate.js';
import { FOLDER_SQL } from './folders.js';
import { REPORT_SQL } from './reports.js';
import { draftDetail, registerVersions, revisionFields, type LayoutCheck } from './dashboardVersions.js';

// Advertise only a coarse hint on a successful, authorized dashboard read.
// The server checks each subsequent request and charges its usual budget.
function sendDashboard(res: Response, value: unknown) {
  if (res.locals.dashboardPressure === true) res.set('X-CubeBI-Read-Pressure', 'busy');
  res.json(value);
}

/** At most this many ids in one reorder. */
export const MAX_ORDER_IDS = 1000;

/** The ids of a reorder request: an array of at most MAX_ORDER_IDS valid ids, else 400. */
export function orderIds(raw: unknown): number[] {
  if (!Array.isArray(raw) || raw.length > MAX_ORDER_IDS) {
    throw new HttpError(400, `itemIds must be an array of at most ${MAX_ORDER_IDS} ids`);
  }
  return raw.map((v: unknown) => parseId(v));
}

/** A tile's width: 2 when the body says exactly 2, else 1. */
export const tileWidth = (v: unknown): 1 | 2 => (v === 2 ? 2 : 1);

/** The statements (the unit tests answer them in a stand-in client). */
export const DASHBOARD_SQL = {
  list: `SELECT d.*, count(i.id)::int AS item_count FROM dashboards d
         LEFT JOIN dashboard_items i ON i.dashboard_id = d.id
         GROUP BY d.id ORDER BY d.updated_at DESC`,
  one: 'SELECT * FROM dashboards WHERE id = $1',
  items: `SELECT i.id, i.position, i.width, row_to_json(r) AS report
         FROM dashboard_items i JOIN reports r ON r.id = i.report_id
         WHERE i.dashboard_id = $1 ORDER BY i.position, i.id`,
  insertDraft: 'INSERT INTO dashboards (name,description,owner_sub,published_version) VALUES ($1,$2,$3,0) RETURNING *',
  insert: 'INSERT INTO dashboards (name, description, owner_sub) VALUES ($1,$2,$3) RETURNING *',
  // The folder is kept in the statement itself unless the body named one ($5), so that a move made meanwhile stays.
  update:
    'UPDATE dashboards SET name=$2, description=$3, date_range=$4, ' +
    'folder_id=CASE WHEN $5::boolean THEN $6::int ELSE folder_id END, updated_at=now() WHERE id=$1 RETURNING *',
  place: 'UPDATE dashboards SET folder_id=$2, updated_at=now() WHERE id=$1 RETURNING *',
  // As for a report: every change locks the dashboard's row and is checked against it; a delete deletes and counts the
  // tiles itself, then the dashboard.
  lock: 'SELECT * FROM dashboards WHERE id = $1 FOR UPDATE',
  deleteItems: 'DELETE FROM dashboard_items WHERE dashboard_id = $1',
  delete: 'DELETE FROM dashboards WHERE id = $1',
  addItem: `INSERT INTO dashboard_items (dashboard_id, report_id, width, position)
         SELECT $1, $2, $3, coalesce(max(position) + 1, 0) FROM dashboard_items WHERE dashboard_id = $1
         RETURNING *`,
  // The report of a tile: kept from being moved or deleted while a tile is added to it.
  report: 'SELECT * FROM reports WHERE id = $1 FOR SHARE',
  touch: 'UPDATE dashboards SET updated_at = now() WHERE id = $1 RETURNING document',
  updateItem: 'UPDATE dashboard_items SET width = $3 WHERE dashboard_id = $1 AND id = $2 RETURNING *',
  removeItem: 'DELETE FROM dashboard_items WHERE dashboard_id = $1 AND id = $2 RETURNING id',
  ordered: 'SELECT id,width FROM dashboard_items WHERE dashboard_id=$1 ORDER BY position,id',
  position: 'UPDATE dashboard_items SET position=$3 WHERE dashboard_id=$1 AND id=$2',
} as const;

/** A tile's row, as its POST and PUT answer it. */
interface TileRow {
  id: number;
  report_id: number | null;
}

/**
 * The dashboard of a change to its tiles, its row locked, after the check of the person's access to it; undefined when it
 * does not exist.
 */
async function heldDashboard(
  db: pg.PoolClient,
  id: number,
  who: ContentIdentity,
  needs: Level,
): Promise<DashboardRow | undefined> {
  const row = (await db.query<DashboardRow>(DASHBOARD_SQL.lock, [id])).rows[0];
  if (row) (await loadContent(db, [dashboardObject(row)])).require(who, dashboardObject(row), needs);
  if (row && needs !== 'full') requirePublished(row);
  return row;
}

function requirePublished(row: DashboardRow) {
  if (row.draft || row.published_version === 0)
    throw new HttpError(409, 'This dashboard has an unpublished draft. Use the draft editor.');
}

async function repackTiles(db: pg.PoolClient, dashboard: DashboardRow) {
  if (!dashboard.document) throw new Error('Missing dashboard document');
  const { rows } = await db.query<{ id: number; width: number }>(DASHBOARD_SQL.ordered, [dashboard.id]);
  await db.query(LAYOUT_SQL.save, [dashboard.id, repack(dashboard.document, rows)]);
}

// Project the same published dashboard for an interactive read and a
// scheduled file. Only the signed-in route can open an unpublished draft.
export async function publishedDashboard(db: pg.PoolClient, row: DashboardRow, who: ContentIdentity, needs: Level) {
  const { rows: items } = await db.query<{ id: number; report: ReportRow & { version: number } }>(DASHBOARD_SQL.items, [
    row.id,
  ]);
  const state = await loadContent(db, [dashboardObject(row), ...items.map((i) => reportObject(i.report))]);
  state.require(who, dashboardObject(row), needs);
  const shown = items.map((item) => ({
    ...item,
    report: state.mayView(who, reportObject(item.report)) ? shownReport(state, who, item.report) : null,
  }));
  return {
    ...shownDashboard(state, who, row),
    ...(mayEditDashboard(state, who, row) ? revisionFields(row) : {}),
    layout: row.document ? shownLayout(row.document) : undefined,
    items: shown,
  };
}

export function registerDashboards(
  app: Express,
  pool: pg.Pool,
  onRefused: RefusalHook,
  validate?: LayoutCheck,
  timeZones: readonly string[] = ['UTC'],
): void {
  registerVersions(app, pool, onRefused, validate, timeZones);
  app.get(
    PATHS.dashboards,
    contentRoute('GET', PATHS.dashboards, onRefused, async (_req, res, who) => {
      const dashboards = await inSnapshot(pool, async (db) => {
        const { rows } = await db.query<DashboardRow>(DASHBOARD_SQL.list);
        const state = await loadContent(db, rows.map(dashboardObject));
        return rows
          .filter((d) => visibleDashboard(state, who, d))
          .map((d) => {
            const shown = shownDashboard(state, who, d);
            if (d.published_version !== 0 || !d.draft) return shown;
            return {
              ...shown,
              name: d.draft.title,
              description: d.draft.description,
              date_range: d.draft.settings.dateRange,
              item_count: tileProjection(d.draft).ids.length,
            };
          });
      });
      sendDashboard(res, dashboards);
    }),
  );

  app.get(
    PATHS.dashboard,
    contentRoute('GET', PATHS.dashboard, onRefused, async (req, res, who, needs) => {
      const did = parseId(req.params.id);
      const dashboard = await inSnapshot(pool, async (db) => {
        const row = (await db.query<DashboardRow>(DASHBOARD_SQL.one, [did])).rows[0];
        if (!row) return undefined;
        if (row.published_version === 0) {
          const state = await loadContent(db, [dashboardObject(row)]);
          if (!visibleDashboard(state, who, row)) return undefined;
          return draftDetail(db, row, who);
        }
        return publishedDashboard(db, row, who, needs);
      });
      if (dashboard) sendDashboard(res, dashboard);
      else res.status(404).json({ error: 'Not found' });
    }),
  );

  app.post(
    PATHS.dashboards,
    contentRoute('POST', PATHS.dashboards, onRefused, async (req, res, who) => {
      const body = req.body as Body;
      const name = requireString(body, 'name');
      const everyone = everyoneField(body);
      const actor = actorOf(res);
      const dashboard = await inTransaction(pool, async (db) => {
        const values = [name, body.description ?? '', actor.sub];
        const row = (
          await db.query<DashboardRow>(body.draft === true ? DASHBOARD_SQL.insertDraft : DASHBOARD_SQL.insert, values)
        ).rows[0];
        if (!row) throw new Error('dashboards: the insert answered no row');
        if (row.document) acceptDashboard(row.document, withStoredZone(row.document));
        await writeRecord(db, { actor, action: 'dashboard.create', objectId: row.id });
        const state = new ContentState([], []);
        await initialAccess(db, actor, state, dashboardObject(row), who, everyone);
        return { ...shownDashboard(state, who, row), ...(body.draft === true ? revisionFields(row) : {}) };
      });
      res.status(201).json(dashboard);
    }),
  );

  app.put(
    PATHS.dashboard,
    contentRoute('PUT', PATHS.dashboard, onRefused, async (req, res, who, needs) => {
      const body = req.body as Body;
      const folderId = referenceField(body, 'folder_id');
      const adopt = useFolderAccess(body, folderId);
      const did = parseId(req.params.id);
      const placementOnly = isPlacementOnly(body);
      let change: { text: string; values: unknown[] } | undefined;
      if ('layout' in body) {
        if (Object.keys(body).length !== 1) throw new HttpError(400, 'Save layout separately from dashboard metadata');
      } else if (placementOnly) {
        change = { text: DASHBOARD_SQL.place, values: [did, folderId] };
      } else {
        const name = requireString(body, 'name');
        const placed = [folderId !== undefined, folderId ?? null];
        const values = [did, name, body.description ?? '', body.date_range || null, ...placed];
        change = { text: DASHBOARD_SQL.update, values };
      }
      const actor = actorOf(res);
      const dashboard = await inTransaction(pool, async (db) => {
        if (folderId !== undefined) await db.query(FOLDER_SQL.lock);
        const stored = (await db.query<DashboardRow>(DASHBOARD_SQL.lock, [did])).rows[0];
        if (!stored) return undefined;
        const object = dashboardObject(stored);
        const state = await loadContent(db, [object]);
        state.require(who, object, needs);
        if (!placementOnly) requirePublished(stored);
        const moved = folderId !== undefined && folderId !== stored.folder_id;
        if (moved) requireMove(state, who, object, folderId);
        else if (adopt) state.require(who, object, 'full');
        if (!change) {
          if (!stored.document) throw new Error('Missing dashboard document');
          const document = applyLayout(stored.document, body.layout, timeZones);
          await validate?.(document, res);
          const { ids, widths } = tileProjection(document);
          const projected = await db.query(LAYOUT_SQL.project, [did, ids, widths]);
          if (projected.rowCount !== ids.length) throw new HttpError(409, 'Reload the dashboard');
          change = { text: LAYOUT_SQL.save, values: [did, document] };
        }
        const row = (await db.query<DashboardRow>(change.text, change.values)).rows[0];
        if (!row) throw new Error('dashboards: the update of a locked row answered none');
        if (!placementOnly || !moved) await writeRecord(db, { actor, action: 'dashboard.update', objectId: did });
        if (folderId !== undefined && (moved || adopt))
          await recordMove(db, actor, state, object, folderId, who, adopt);
        if (row.document) acceptDashboard(row.document, withStoredZone(row.document));
        return shownDashboard(state, who, row);
      });
      if (dashboard) res.json(dashboard);
      else res.status(404).json({ error: 'Not found' });
    }),
  );

  // A dashboard that does not exist is also answered 204: the result, no such dashboard, is the same (and nothing is
  // recorded). Its grants go with it, by the foreign key.
  app.delete(
    PATHS.dashboard,
    contentRoute('DELETE', PATHS.dashboard, onRefused, async (req, res, who, needs) => {
      const did = parseId(req.params.id);
      const actor = actorOf(res);
      await inTransaction(pool, async (db) => {
        if (!(await heldDashboard(db, did, who, needs))) return;
        const items = await db.query(DASHBOARD_SQL.deleteItems, [did]);
        await db.query(DASHBOARD_SQL.delete, [did]);
        await writeRecord(db, {
          actor,
          action: 'dashboard.delete',
          objectId: did,
          detail: { cascaded_items: items.rowCount ?? 0 },
        });
      });
      res.status(204).end();
    }),
  );

  app.post(
    PATHS.dashboardItems,
    contentRoute('POST', PATHS.dashboardItems, onRefused, async (req, res, who, needs) => {
      const body = req.body as Body;
      need(body, 'report_id');
      const did = parseId(req.params.id);
      const reportId = parseId(body.report_id);
      const actor = actorOf(res);
      const item = await inTransaction(pool, async (db) => {
        const missing = (): HttpError => new HttpError(404, 'Referenced item not found');
        // Lock the report first, in the same order as report deletion.
        const report = (await db.query<ReportRow>(DASHBOARD_SQL.report, [reportId])).rows[0];
        if (!(await heldDashboard(db, did, who, needs))) throw missing();
        if (!report) throw missing();
        // A tile shows its report to nobody who may not view it, the person who adds it included.
        (await loadContent(db, [reportObject(report)])).require(who, reportObject(report), 'view');
        const { rows } = await db.query<TileRow>(DASHBOARD_SQL.addItem, [did, reportId, tileWidth(body.width)]);
        const touched = (await db.query<DashboardRow>(DASHBOARD_SQL.touch, [did])).rows[0];
        if (touched?.document) acceptDashboard(touched.document, withStoredZone(touched.document));
        await writeRecord(db, {
          actor,
          action: 'dashboard.item.add',
          objectId: rows[0]?.id,
          detail: { dashboard_id: did },
        });
        return rows[0];
      });
      res.status(201).json(item);
    }),
  );

  app.put(
    PATHS.dashboardItem,
    contentRoute('PUT', PATHS.dashboardItem, onRefused, async (req, res, who, needs) => {
      const body = req.body as Body;
      const did = parseId(req.params.id);
      const itemId = parseId(req.params.itemId);
      const actor = actorOf(res);
      const item = await inTransaction(pool, async (db) => {
        const dashboard = await heldDashboard(db, did, who, needs);
        if (!dashboard) return undefined;
        const { rows } = await db.query<TileRow>(DASHBOARD_SQL.updateItem, [did, itemId, tileWidth(body.width)]);
        const tile = rows[0];
        if (!tile) return undefined;
        if (dashboard.document) await repackTiles(db, dashboard);
        const report = (await db.query<ReportRow>(REPORT_SQL.one, [tile.report_id])).rows[0];
        const visible = report && (await loadContent(db, [reportObject(report)])).mayView(who, reportObject(report));
        await writeRecord(db, {
          actor,
          action: 'dashboard.item.update',
          objectId: tile.id,
          detail: { dashboard_id: did },
        });
        return visible ? tile : { ...tile, report_id: null };
      });
      if (item) res.json(item);
      else res.status(404).json({ error: 'Not found' });
    }),
  );

  app.delete(
    PATHS.dashboardItem,
    contentRoute('DELETE', PATHS.dashboardItem, onRefused, async (req, res, who, needs) => {
      const did = parseId(req.params.id);
      const itemId = parseId(req.params.itemId);
      const actor = actorOf(res);
      await inTransaction(pool, async (db) => {
        const dashboard = await heldDashboard(db, did, who, needs);
        if (!dashboard) return;
        const { rows } = await db.query<{ id: number }>(DASHBOARD_SQL.removeItem, [did, itemId]);
        if (!rows[0]) return;
        if (dashboard.document) await db.query(LAYOUT_SQL.save, [did, withoutTiles(dashboard.document, [itemId])]);
        await writeRecord(db, {
          actor,
          action: 'dashboard.item.remove',
          objectId: rows[0].id,
          detail: { dashboard_id: did },
        });
      });
      res.status(204).end();
    }),
  );

  app.put(
    PATHS.dashboardOrder,
    contentRoute('PUT', PATHS.dashboardOrder, onRefused, async (req, res, who, needs) => {
      const did = parseId(req.params.id);
      const ids = orderIds((req.body as Body).itemIds);
      const actor = actorOf(res);
      await inTransaction(pool, async (db) => {
        const dashboard = await heldDashboard(db, did, who, needs);
        if (!dashboard) throw new HttpError(404, 'Not found');
        for (const [pos, itemId] of ids.entries()) {
          await db.query(DASHBOARD_SQL.position, [did, itemId, pos]);
        }
        if (dashboard.document && ids.length) await repackTiles(db, dashboard);
        await writeRecord(db, { actor, action: 'dashboard.order', objectId: did, detail: { dashboard_id: did } });
      });
      res.status(204).end();
    }),
  );
}
