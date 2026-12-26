import type { Express } from 'express';
import type pg from 'pg';
import { HttpError, wrap } from '../errors.js';
import { PATHS } from '../permissions.js';
import { sessionOf } from '../session.js';

// Reduce each log to one row per UTC day before combining sources. The detail
// cells count errors, refusals and unpriced calls respectively. Day subtotals
// carry the additive token and spend measures.
export const USAGE_SQL = `
WITH snapshot AS (
  SELECT now() AS finish, (now() AT TIME ZONE 'UTC')::date AS today
), bounds AS (
  SELECT finish, today,
         (today - ($1::int - 1))::timestamp AT TIME ZONE 'UTC' AS start
  FROM snapshot
), activity(day, source, volume, exceptions, tokens, cost_usd) AS (
  SELECT (q.at AT TIME ZONE 'UTC')::date, 'query', count(*),
         count(*) FILTER (WHERE q.status = 'error'), 0, 0
  FROM public.query_log q CROSS JOIN bounds b
  WHERE q.at >= greatest(b.start, b.finish - $2::int * interval '24 hours') AND q.at < b.finish
  GROUP BY 1
  UNION ALL
  SELECT (a.at AT TIME ZONE 'UTC')::date, 'audit', count(*),
         count(*) FILTER (WHERE a.outcome = 'refused'), 0, 0
  FROM public.audit_log a CROSS JOIN bounds b
  WHERE a.at >= b.start AND a.at < b.finish
  GROUP BY 1
  UNION ALL
  SELECT (m.started_at AT TIME ZONE 'UTC')::date, 'model', count(*),
         count(*) FILTER (WHERE m.cost_usd IS NULL),
         sum(coalesce(m.input_tokens, 0)::bigint + coalesce(m.output_tokens, 0)
             + coalesce(m.cache_read_tokens, 0) + coalesce(m.cache_write_tokens, 0)),
         sum(m.cost_usd)
  FROM public.model_calls m CROSS JOIN bounds b
  WHERE m.started_at >= b.start AND m.started_at < b.finish
  GROUP BY 1
), cells AS (
  SELECT day, source, sum(volume) AS volume, sum(exceptions) AS exceptions,
         sum(tokens) AS tokens, sum(cost_usd) AS cost_usd
  FROM activity
  GROUP BY CUBE(day, source)
  HAVING grouping(day) = 0
), daily AS (
  SELECT day,
         max(volume) FILTER (WHERE source = 'query') AS queries,
         max(exceptions) FILTER (WHERE source = 'query') AS errors,
         max(volume) FILTER (WHERE source = 'audit') AS events,
         max(exceptions) FILTER (WHERE source = 'audit') AS denials,
         max(volume) FILTER (WHERE source = 'model') AS calls,
         max(exceptions) FILTER (WHERE source = 'model') AS unpriced,
         max(tokens) FILTER (WHERE source IS NULL) AS tokens,
         max(cost_usd) FILTER (WHERE source IS NULL) AS cost_usd
  FROM cells GROUP BY day
)
SELECT json_build_object(
  'asOf', to_char(finish AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
  'days', $1::int, 'retentionDays', $2::int,
  'series', (SELECT json_agg(json_build_object(
      'day', to_char(today - n, 'YYYY-MM-DD'),
      'queries', coalesce(d.queries, 0), 'errors', coalesce(d.errors, 0),
      'events', coalesce(d.events, 0), 'denials', coalesce(d.denials, 0),
      'calls', coalesce(d.calls, 0), 'tokens', coalesce(d.tokens, 0),
      'costUsd', coalesce(d.cost_usd, 0), 'unpriced', coalesce(d.unpriced, 0)) ORDER BY n DESC)
    FROM generate_series(0, $1::int - 1) AS offsets(n)
    LEFT JOIN daily d ON d.day = today - n)
) AS report
FROM bounds`;

export function registerUsage(app: Express, pool: pg.Pool, retentionDays: number) {
  app.get(
    PATHS.adminUsage,
    wrap(async (req, res) => {
      res.set('Cache-Control', 'no-store');
      if (sessionOf(res)?.viewAs) throw new HttpError(409, 'End view as before reading usage');
      const days = req.query.days ?? '7';
      if (Object.keys(req.query).some((key) => key !== 'days') || (days !== '7' && days !== '30')) {
        throw new HttpError(400, 'Choose a window of 7 or 30 days');
      }
      const { rows } = await pool.query<{ report: unknown }>(USAGE_SQL, [Number(days), retentionDays]);
      res.json(rows[0]?.report);
    }),
  );
}
