// /api/dashboards: dashboards and their tiles (dashboard_items). The patterns are the permission table's
// (src/permissions.ts).
import type { Express } from 'express';
import type pg from 'pg';
import { HttpError, wrap } from '../errors.js';
import { PATHS } from '../permissions.js';
import { need, parseId, requireString, type Body } from '../validate.js';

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
        `SELECT i.id, i.position, i.width, row_to_json(c) AS chart
         FROM dashboard_items i JOIN charts c ON c.id = i.chart_id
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
      const { rows } = await pool.query('INSERT INTO dashboards (name, description) VALUES ($1,$2) RETURNING *', [
        name,
        body.description ?? '',
      ]);
      res.status(201).json(rows[0]);
    }),
  );

  app.put(
    PATHS.dashboard,
    wrap(async (req, res) => {
      const body = req.body as Body;
      const name = requireString(body, 'name');
      const { rows } = await pool.query(
        `UPDATE dashboards SET name=$2, description=$3, date_range=$4, updated_at=now()
         WHERE id=$1 RETURNING *`,
        [parseId(req.params.id), name, body.description ?? '', body.date_range || null],
      );
      if (rows[0]) res.json(rows[0]);
      else res.status(404).json({ error: 'Not found' });
    }),
  );

  // A dashboard that does not exist is also answered 204: the result, no such dashboard, is the same.
  app.delete(
    PATHS.dashboard,
    wrap(async (req, res) => {
      await pool.query('DELETE FROM dashboards WHERE id = $1', [parseId(req.params.id)]);
      res.status(204).end();
    }),
  );

  app.post(
    PATHS.dashboardItems,
    wrap(async (req, res) => {
      const body = req.body as Body;
      need(body, 'chart_id');
      const did = parseId(req.params.id);
      // A missing dashboard or chart is a foreign-key violation, answered 404 by errorAnswer.
      const { rows } = await pool.query(
        `INSERT INTO dashboard_items (dashboard_id, chart_id, width, position)
         SELECT $1, $2, $3, coalesce(max(position) + 1, 0) FROM dashboard_items WHERE dashboard_id = $1
         RETURNING *`,
        [did, parseId(body.chart_id), tileWidth(body.width)],
      );
      await pool.query('UPDATE dashboards SET updated_at = now() WHERE id = $1', [did]);
      res.status(201).json(rows[0]);
    }),
  );

  app.put(
    PATHS.dashboardItem,
    wrap(async (req, res) => {
      const body = req.body as Body;
      const { rows } = await pool.query(
        'UPDATE dashboard_items SET width = $3 WHERE dashboard_id = $1 AND id = $2 RETURNING *',
        [parseId(req.params.id), parseId(req.params.itemId), tileWidth(body.width)],
      );
      if (rows[0]) res.json(rows[0]);
      else res.status(404).json({ error: 'Not found' });
    }),
  );

  app.delete(
    PATHS.dashboardItem,
    wrap(async (req, res) => {
      await pool.query('DELETE FROM dashboard_items WHERE dashboard_id = $1 AND id = $2', [
        parseId(req.params.id),
        parseId(req.params.itemId),
      ]);
      res.status(204).end();
    }),
  );

  app.put(
    PATHS.dashboardOrder,
    wrap(async (req, res) => {
      const did = parseId(req.params.id);
      const ids = orderIds((req.body as Body).itemIds);
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        // A dashboard that does not exist is 404, as adding a tile to one is. FOR SHARE keeps it from being
        // deleted until the reorder commits.
        const found = await client.query('SELECT 1 FROM dashboards WHERE id = $1 FOR SHARE', [did]);
        if (found.rowCount === 0) throw new HttpError(404, 'Not found');
        for (const [pos, itemId] of ids.entries()) {
          await client.query('UPDATE dashboard_items SET position=$3 WHERE dashboard_id=$1 AND id=$2', [
            did,
            itemId,
            pos,
          ]);
        }
        await client.query('COMMIT');
      } catch (e) {
        await client.query('ROLLBACK');
        throw e;
      } finally {
        client.release();
      }
      res.status(204).end();
    }),
  );
}
