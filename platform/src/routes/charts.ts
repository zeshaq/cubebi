// /api/charts: saved charts. The patterns are the permission table's (src/permissions.ts).
// Every change is written in one transaction with its audit record (plan 1.7 package 1, rule 3; src/audit.ts): a failed
// audit insert rolls the change back and is answered 500 with errorAnswer's fixed body. A change that changes nothing
// (an update or delete of a chart that does not exist) writes no record.
import type { Express } from 'express';
import type pg from 'pg';
import { actorOf, writeRecord } from '../audit.js';
import { inTransaction } from '../db.js';
import { wrap } from '../errors.js';
import { PATHS } from '../permissions.js';
import { optionalJson, parseId, requireJson, requireString, type Body } from '../validate.js';

const DEFAULT_VIZ = { type: 'table' };

/** The fields of a chart from a request body; refuses (400) a missing, null or wrongly typed name, query or viz. */
export function chartFields(body: Body): { name: string; description: unknown; query: unknown; viz: unknown } {
  const name = requireString(body, 'name');
  const query = requireJson(body, 'query');
  const viz = optionalJson(body, 'viz', DEFAULT_VIZ);
  const description = body.description === undefined ? '' : body.description;
  return { name, description, query, viz };
}

/** The statements of the changes (the unit tests answer them in a stand-in client). */
export const CHART_SQL = {
  insert: 'INSERT INTO charts (name, description, query, viz) VALUES ($1,$2,$3,$4) RETURNING *',
  update: 'UPDATE charts SET name=$2, description=$3, query=$4, viz=$5, updated_at=now() WHERE id=$1 RETURNING *',
  // The chart is locked first, so that no tile can be added to it before the delete; its tiles are then deleted by this
  // transaction itself, which counts them exactly (the foreign key's cascade then finds none left).
  lock: 'SELECT id FROM charts WHERE id = $1 FOR UPDATE',
  deleteItems: 'DELETE FROM dashboard_items WHERE chart_id = $1',
  delete: 'DELETE FROM charts WHERE id = $1',
} as const;

export function registerCharts(app: Express, pool: pg.Pool): void {
  app.get(
    PATHS.charts,
    wrap(async (_req, res) => {
      const { rows } = await pool.query('SELECT * FROM charts ORDER BY updated_at DESC');
      res.json(rows);
    }),
  );

  app.get(
    PATHS.chart,
    wrap(async (req, res) => {
      const { rows } = await pool.query('SELECT * FROM charts WHERE id = $1', [parseId(req.params.id)]);
      if (rows[0]) res.json(rows[0]);
      else res.status(404).json({ error: 'Not found' });
    }),
  );

  app.post(
    PATHS.charts,
    wrap(async (req, res) => {
      const { name, description, query, viz } = chartFields(req.body as Body);
      const actor = actorOf(res);
      const chart = await inTransaction(pool, async (db) => {
        const { rows } = await db.query<{ id: number }>(CHART_SQL.insert, [name, description, query, viz]);
        await writeRecord(db, { actor, action: 'chart.create', objectId: rows[0]?.id });
        return rows[0];
      });
      res.status(201).json(chart);
    }),
  );

  app.put(
    PATHS.chart,
    wrap(async (req, res) => {
      const { name, description, query, viz } = chartFields(req.body as Body);
      const id = parseId(req.params.id);
      const actor = actorOf(res);
      const chart = await inTransaction(pool, async (db) => {
        const { rows } = await db.query<{ id: number }>(CHART_SQL.update, [id, name, description, query, viz]);
        if (rows[0]) await writeRecord(db, { actor, action: 'chart.update', objectId: rows[0].id });
        return rows[0];
      });
      if (chart) res.json(chart);
      else res.status(404).json({ error: 'Not found' });
    }),
  );

  // A chart that does not exist is also answered 204: the result, no such chart, is the same (and nothing is recorded).
  app.delete(
    PATHS.chart,
    wrap(async (req, res) => {
      const id = parseId(req.params.id);
      const actor = actorOf(res);
      await inTransaction(pool, async (db) => {
        const found = await db.query(CHART_SQL.lock, [id]);
        if ((found.rowCount ?? 0) === 0) return;
        const items = await db.query(CHART_SQL.deleteItems, [id]);
        await db.query(CHART_SQL.delete, [id]);
        await writeRecord(db, {
          actor,
          action: 'chart.delete',
          objectId: id,
          detail: { cascaded_items: items.rowCount ?? 0 },
        });
      });
      res.status(204).end();
    }),
  );
}
