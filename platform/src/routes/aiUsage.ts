import type { Express } from 'express';
import type pg from 'pg';
import type { Config } from '../config.js';
import { HttpError, wrap } from '../errors.js';
import { PATHS } from '../permissions.js';
import { sessionOf } from '../session.js';
import { spendLimits } from '../spend.js';

export function registerAiUsage(app: Express, pool: pg.Pool, config: Config) {
  app.get(
    PATHS.adminAiUsage,
    wrap(async (req, res) => {
      if (sessionOf(res)?.viewAs) throw new HttpError(409, 'End view as before reading AI usage');
      const offset = req.query.offset ?? '0';
      if (typeof offset !== 'string' || !/^\d{1,9}$/.test(offset)) throw new HttpError(400, 'Invalid offset');
      const { rows } = await pool.query(
        `
 WITH events AS (
 SELECT user_sub,started_at AS at,input_tokens,output_tokens,cache_read_tokens,cache_write_tokens,
 cost_usd,reserved_usd,NULL::text AS reason FROM model_calls
 UNION ALL
 SELECT user_sub,at,NULL,NULL,NULL,NULL,NULL,NULL,reason FROM model_limits
 )
 SELECT user_sub AS "user", (at AT TIME ZONE 'UTC')::date::text AS day,
 count(*) FILTER (WHERE reason IS NULL) AS calls,
 coalesce(sum(input_tokens),0) AS input, coalesce(sum(output_tokens),0) AS output,
 coalesce(sum(cache_read_tokens),0) AS read,coalesce(sum(cache_write_tokens),0) AS write,
 coalesce(sum(cost_usd),0) AS cost,
 coalesce(sum(reserved_usd) FILTER (WHERE cost_usd IS NULL),0) AS reserved,
 count(*) FILTER (WHERE reason IS NULL AND cost_usd IS NULL) AS unknown,
 count(*) FILTER (WHERE reason='day') AS daily,count(*) FILTER (WHERE reason='month') AS monthly,
 count(*) FILTER (WHERE reason='invalid') AS invalid
 FROM events WHERE at >= ((statement_timestamp() AT TIME ZONE 'UTC')::date - 29)::timestamp AT TIME ZONE 'UTC'
 GROUP BY 1,2 ORDER BY 2 DESC,1 LIMIT 51 OFFSET $1`,
        [Number(offset)],
      );
      res.json({
        items: rows.slice(0, 50),
        more: rows.length > 50,
        limits: spendLimits(pool),
        rowLimit: config.aiMaxRows ?? 100,
        retentionDays: config.chatRetentionDays ?? null,
      });
    }),
  );
}
