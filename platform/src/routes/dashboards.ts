// /api/dashboards: dashboards and their tiles (dashboard_items). The patterns are the permission table's
// (src/permissions.ts).
// A dashboard is in at most one folder, as a report is (folder_id; src/routes/reports.ts, ADR 0040); where its tiles' reports
// are filed is their own.
// Every change is written in one transaction with its audit record (plan 1.7 package 1, rule 3; src/audit.ts): a failed
// audit insert rolls the change back and is answered 500 with errorAnswer's fixed body. A change that changes nothing
// (an update or delete of something that does not exist) writes no record. A tile's records carry its dashboard's id.
import type { Express } from 'express';
import type pg from 'pg';
import { actorOf, writeRecord } from '../audit.js';
import { inTransaction } from '../db.js';
import { HttpError, wrap } from '../errors.js';
import { PATHS } from '../permissions.js';
import { isPlacementOnly, need, parseId, referenceField, requireString, type Body } from '../validate.js';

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

/** The statements of the changes (the unit tests answer them in a stand-in client). */
export const DASHBOARD_SQL = {
  insert: 'INSERT INTO dashboards (name, description) VALUES ($1,$2) RETURNING *',
  // The folder is kept in the statement itself unless the body named one ($5), so that a move made meanwhile stays.
  update:
    'UPDATE dashboards SET name=$2, description=$3, date_range=$4, ' +
    'folder_id=CASE WHEN $5::boolean THEN $6::int ELSE folder_id END, updated_at=now() WHERE id=$1 RETURNING *',
  place: 'UPDATE dashboards SET folder_id=$2, updated_at=now() WHERE id=$1 RETURNING *',
  // As for a report: the dashboard locked, its tiles deleted and counted by this transaction, then the dashboard.
  lock: 'SELECT id FROM dashboards WHERE id = $1 FOR UPDATE',
  deleteItems: 'DELETE FROM dashboard_items WHERE dashboard_id = $1',
  delete: 'DELETE FROM dashboards WHERE id = $1',
  addItem: `INSERT INTO dashboard_items (dashboard_id, report_id, width, position)
         SELECT $1, $2, $3, coalesce(max(position) + 1, 0) FROM dashboard_items WHERE dashboard_id = $1
         RETURNING *`,
  touch: 'UPDATE dashboards SET updated_at = now() WHERE id = $1',
  updateItem: 'UPDATE dashboard_items SET width = $3 WHERE dashboard_id = $1 AND id = $2 RETURNING *',
  removeItem: 'DELETE FROM dashboard_items WHERE dashboard_id = $1 AND id = $2 RETURNING id',
  // A dashboard that does not exist is 404, as adding a tile to one is. FOR SHARE keeps it from being deleted until the
  // reorder commits.
  lockShared: 'SELECT 1 FROM dashboards WHERE id = $1 FOR SHARE',
  position: 'UPDATE dashboard_items SET position=$3 WHERE dashboard_id=$1 AND id=$2',
} as const;

export function registerDashboards(app: Express, pool: pg.Pool): void {
  app.get(
    PATHS.dashboards,
    wrap(async (_req, res) => {
      const { rows } = await pool.query(
        `SELECT d.*, count(i.id)::int AS item_count FROM dashboards d
         LEFT JOIN dashboard_items i ON i.dashboard_id = d.id
         GROUP BY d.id ORDER BY d.updated_at DESC`,
      );
      res.json(rows);
    }),
  );

  app.get(
    PATHS.dashboard,
    wrap(async (req, res) => {
      const did = parseId(req.params.id);
      const { rows } = await pool.query('SELECT * FROM dashboards WHERE id = $1', [did]);
      if (!rows[0]) {
        res.status(404).json({ error: 'Not found' });
        return;
      }
      const items = await pool.query(
        `SELECT i.id, i.position, i.width, row_to_json(r) AS report
         FROM dashboard_items i JOIN reports r ON r.id = i.report_id
         WHERE i.dashboard_id = $1 ORDER BY i.position, i.id`,
        [did],
      );
      res.json({ ...rows[0], items: items.rows });
    }),
  );

  app.post(
    PATHS.dashboards,
    wrap(async (req, res) => {
      const body = req.body as Body;
      const name = requireString(body, 'name');
      const actor = actorOf(res);
      const dashboard = await inTransaction(pool, async (db) => {
        const { rows } = await db.query<{ id: number }>(DASHBOARD_SQL.insert, [name, body.description ?? '']);
        await writeRecord(db, { actor, action: 'dashboard.create', objectId: rows[0]?.id });
        return rows[0];
      });
      res.status(201).json(dashboard);
    }),
  );

  app.put(
    PATHS.dashboard,
    wrap(async (req, res) => {
      const body = req.body as Body;
      const folderId = referenceField(body, 'folder_id');
      const did = parseId(req.params.id);
      let change: { text: string; values: unknown[] };
      if (isPlacementOnly(body)) {
        change = { text: DASHBOARD_SQL.place, values: [did, folderId] };
      } else {
        const name = requireString(body, 'name');
        const placed = [folderId !== undefined, folderId ?? null];
        const values = [did, name, body.description ?? '', body.date_range || null, ...placed];
        change = { text: DASHBOARD_SQL.update, values };
      }
      const actor = actorOf(res);
      const dashboard = await inTransaction(pool, async (db) => {
        // A folder that does not exist is a foreign-key violation, answered 404 by errorAnswer (and rolled back).
        const { rows } = await db.query<{ id: number }>(change.text, change.values);
        if (rows[0]) await writeRecord(db, { actor, action: 'dashboard.update', objectId: rows[0].id });
        return rows[0];
      });
      if (dashboard) res.json(dashboard);
      else res.status(404).json({ error: 'Not found' });
    }),
  );

  // A dashboard that does not exist is also answered 204: the result, no such dashboard, is the same (and nothing is
  // recorded).
  app.delete(
    PATHS.dashboard,
    wrap(async (req, res) => {
      const did = parseId(req.params.id);
      const actor = actorOf(res);
      await inTransaction(pool, async (db) => {
        const found = await db.query(DASHBOARD_SQL.lock, [did]);
        if ((found.rowCount ?? 0) === 0) return;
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
    wrap(async (req, res) => {
      const body = req.body as Body;
      need(body, 'report_id');
      const did = parseId(req.params.id);
      const reportId = parseId(body.report_id);
      const actor = actorOf(res);
      // A missing dashboard or report is a foreign-key violation, answered 404 by errorAnswer (and rolled back).
      const item = await inTransaction(pool, async (db) => {
        const { rows } = await db.query<{ id: number }>(DASHBOARD_SQL.addItem, [did, reportId, tileWidth(body.width)]);
        await db.query(DASHBOARD_SQL.touch, [did]);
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
    wrap(async (req, res) => {
      const body = req.body as Body;
      const did = parseId(req.params.id);
      const itemId = parseId(req.params.itemId);
      const actor = actorOf(res);
      const item = await inTransaction(pool, async (db) => {
        const { rows } = await db.query<{ id: number }>(DASHBOARD_SQL.updateItem, [did, itemId, tileWidth(body.width)]);
        if (rows[0]) {
          await writeRecord(db, {
            actor,
            action: 'dashboard.item.update',
            objectId: rows[0].id,
            detail: { dashboard_id: did },
          });
        }
        return rows[0];
      });
      if (item) res.json(item);
      else res.status(404).json({ error: 'Not found' });
    }),
  );

  app.delete(
    PATHS.dashboardItem,
    wrap(async (req, res) => {
      const did = parseId(req.params.id);
      const itemId = parseId(req.params.itemId);
      const actor = actorOf(res);
      await inTransaction(pool, async (db) => {
        const { rows } = await db.query<{ id: number }>(DASHBOARD_SQL.removeItem, [did, itemId]);
        if (!rows[0]) return;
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
    wrap(async (req, res) => {
      const did = parseId(req.params.id);
      const ids = orderIds((req.body as Body).itemIds);
      const actor = actorOf(res);
      await inTransaction(pool, async (db) => {
        const found = await db.query(DASHBOARD_SQL.lockShared, [did]);
        if (found.rowCount === 0) throw new HttpError(404, 'Not found');
        for (const [pos, itemId] of ids.entries()) {
          await db.query(DASHBOARD_SQL.position, [did, itemId, pos]);
        }
        await writeRecord(db, { actor, action: 'dashboard.order', objectId: did, detail: { dashboard_id: did } });
      });
      res.status(204).end();
    }),
  );
}
