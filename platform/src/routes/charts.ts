// /api/charts: saved charts. The patterns are the permission table's (src/permissions.ts).
import type { Express } from 'express';
import type pg from 'pg';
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
      const { rows } = await pool.query(
        'INSERT INTO charts (name, description, query, viz) VALUES ($1,$2,$3,$4) RETURNING *',
        [name, description, query, viz],
      );
      res.status(201).json(rows[0]);
    }),
  );

  app.put(
    PATHS.chart,
    wrap(async (req, res) => {
      const { name, description, query, viz } = chartFields(req.body as Body);
      const { rows } = await pool.query(
        `UPDATE charts SET name=$2, description=$3, query=$4, viz=$5, updated_at=now()
         WHERE id=$1 RETURNING *`,
        [parseId(req.params.id), name, description, query, viz],
      );
      if (rows[0]) res.json(rows[0]);
      else res.status(404).json({ error: 'Not found' });
    }),
  );

  // A chart that does not exist is also answered 204: the result, no such chart, is the same.
  app.delete(
    PATHS.chart,
    wrap(async (req, res) => {
      await pool.query('DELETE FROM charts WHERE id = $1', [parseId(req.params.id)]);
      res.status(204).end();
    }),
  );
}
