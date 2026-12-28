import type { Express } from 'express';
import type pg from 'pg';
import { HttpError, wrap } from '../errors.js';
import { PATHS } from '../permissions.js';

// One snapshot for scores, chart and slowest rows. Keep query text, SQL, errors
// and identities out of the aggregate response. The history route serves detail.
export const PERFORMANCE_SQL = `
WITH bounds AS (
  SELECT now() AS finish, now() - make_interval(hours => $1::int) AS start,
         CASE $1::int WHEN 1 THEN interval '1 minute'
                      WHEN 24 THEN interval '1 hour' ELSE interval '24 hours' END AS step
), coverage AS (
  SELECT *, greatest(start, finish - $2::int * interval '24 hours') AS available_from
  FROM bounds
), sample AS (
  SELECT q.id, q.at, q.api_type, q.status, q.duration_ms, q.used_pre_aggregations,
         date_bin(b.step, q.at, b.start) AS bucket
  FROM public.query_log q CROSS JOIN coverage b
  WHERE q.at >= b.available_from AND q.at < b.finish
), totals AS (
  SELECT count(*) AS total, count(*) FILTER (WHERE status='error') AS errors,
         count(*) FILTER (WHERE status='success') AS successes,
         count(*) FILTER (WHERE status='success' AND used_pre_aggregations) AS accelerated,
         percentile_cont(ARRAY[0.5,0.95]) WITHIN GROUP (ORDER BY duration_ms)
           FILTER (WHERE duration_ms >= 0) AS percentiles
  FROM sample
), activity AS (
  SELECT bucket, count(*) AS total, count(*) FILTER (WHERE status='error') AS errors
  FROM sample GROUP BY bucket
), slow AS (
  SELECT * FROM sample WHERE duration_ms >= 0 ORDER BY duration_ms DESC, id DESC LIMIT 10
)
SELECT json_build_object(
  'hours', $1::int, 'asOf', finish, 'availableFrom', available_from,
  'effectiveHours', extract(epoch FROM (finish - available_from))::int / 3600,
  'total', total, 'errors', errors,
  'successes', successes, 'accelerated', accelerated,
  'p50Ms', percentiles[1], 'p95Ms', percentiles[2],
  'series', (SELECT json_agg(json_build_object(
      'at', t, 'available', t >= available_from,
      'total', CASE WHEN t >= available_from THEN coalesce(a.total,0) END,
      'errors', CASE WHEN t >= available_from THEN coalesce(a.errors,0) END) ORDER BY t)
    FROM generate_series(start, finish-step, step) AS ticks(t)
    LEFT JOIN activity a ON a.bucket=t),
  'slowest', coalesce((SELECT json_agg(json_build_object(
      'id', id::text, 'at', at, 'apiType', api_type, 'status', status,
      'durationMs', duration_ms, 'accelerated', used_pre_aggregations)
      ORDER BY duration_ms DESC, id DESC) FROM slow), '[]'::json)
) AS report
FROM coverage CROSS JOIN totals`;

export function registerPerformance(app: Express, pool: pg.Pool, retentionDays = 30) {
  app.get(
    PATHS.queryPerformance,
    wrap(async (req, res) => {
      res.set('Cache-Control', 'no-store');
      const hours = req.query.hours ?? '24';
      if (Object.keys(req.query).some((k) => k !== 'hours') || (hours !== '1' && hours !== '24' && hours !== '168')) {
        throw new HttpError(400, 'Choose a window of 1, 24 or 168 hours');
      }
      const { rows } = await pool.query<{ report: unknown }>(PERFORMANCE_SQL, [Number(hours), retentionDays]);
      res.json(rows[0]?.report);
    }),
  );
}
