// Run from platform on a freshly migrated disposable database before traffic.
import assert from 'node:assert/strict';
import pg from 'pg';
import { USAGE_SQL } from './dist/routes/usage.js';

const pool = new pg.Pool({ connectionString: process.env.APP_DB_URL });
const db = await pool.connect();
try {
  await db.query('BEGIN');
  await db.query("SET LOCAL TIME ZONE 'America/New_York'");
  const { as_of: asOf } = (await db.query('SELECT now() AS as_of')).rows[0];
  const check = async (days, retentionDays, expected = {}, sql = USAGE_SQL) => {
    const { rows } = await db.query(sql, [days, retentionDays]);
    assert.equal(rows.length, 1);
    const { report } = rows[0];
    assert.ok(!JSON.stringify(report).includes('PRIVATE'));
    assert.deepEqual(report, {
      asOf: asOf.toISOString(),
      days,
      retentionDays,
      series: Array.from({ length: days }, (_, i) => {
        const ago = days - i - 1;
        const date = new Date(asOf);
        date.setUTCDate(date.getUTCDate() - ago);
        return {
          day: date.toISOString().slice(0, 10),
          queries: 0,
          errors: 0,
          events: 0,
          denials: 0,
          calls: 0,
          tokens: 0,
          costUsd: 0,
          unpriced: 0,
          ...expected[ago],
        };
      }),
    });
  };
  await check(7, 30);
  await check(30, 7);

  await db.query(`
    WITH anchor AS (SELECT date_trunc('day', now(), 'UTC') AS midnight)
    INSERT INTO public.query_log(at, status, event, api_type, user_sub, query, sql, error)
    SELECT t, status, 'Load', 'rest', 'PRIVATE', '{"PRIVATE":1}', 'PRIVATE', 'PRIVATE'
    FROM anchor CROSS JOIN LATERAL (VALUES
      (midnight - interval '24 hours', 'success'),
      (midnight - interval '1 microsecond', 'error'),
      (now() - interval '72 hours', 'success'),
      (midnight - interval '96 hours', 'error'),
      (midnight - interval '144 hours', 'error'),
      (midnight - interval '144 hours 1 microsecond', 'success'),
      (midnight - interval '696 hours', 'error'),
      (midnight - interval '696 hours 1 microsecond', 'success'),
      (now(), 'error')
    ) AS fixture(t, status)`);

  await db.query(`
    WITH anchor AS (SELECT date_trunc('day', now(), 'UTC') AS midnight)
    INSERT INTO public.model_calls(started_at, user_sub, route, model, status, input_tokens,
                                   output_tokens, cache_read_tokens, cache_write_tokens, cost_usd)
    SELECT t, 'PRIVATE', 'chat', 'PRIVATE', status, i, o, r, w, cost
    FROM anchor CROSS JOIN LATERAL (VALUES
      (midnight - interval '24 hours', 'completed', 100, 20, 30, 4, 0.1),
      (midnight - interval '1 hour', 'completed', NULL, 1, NULL, NULL, 0),
      (midnight - interval '1 hour', 'failed', 400, NULL, NULL, NULL, NULL),
      (midnight - interval '1 hour', 'pending', NULL, NULL, NULL, NULL, NULL),
      (midnight - interval '144 hours', 'completed', 1, 2, 3, 4, 0.02),
      (midnight - interval '696 hours', 'pending', NULL, NULL, NULL, NULL, NULL),
      (midnight - interval '696 hours 1 microsecond', 'completed', 1, 2, 3, 4, 1),
      (now() + interval '1 hour', 'pending', NULL, NULL, NULL, NULL, NULL)
    ) AS fixture(t, status, i, o, r, w, cost)`);

  const yesterday = { queries: 2, errors: 1, calls: 4, tokens: 555, costUsd: 0.1, unpriced: 2 };
  const oldest = { calls: 1, tokens: 10, costUsd: 0.02 };
  const week = {
    1: yesterday,
    3: { queries: 1 },
    4: { queries: 1, errors: 1 },
    6: { ...oldest, queries: 1, errors: 1 },
  };
  await check(7, 30, week);
  await check(30, 60, {
    ...week,
    7: { queries: 1 },
    29: { queries: 1, errors: 1, calls: 1, unpriced: 1 },
  });
  await check(7, 3, { 1: yesterday, 3: { queries: 1 }, 6: oldest });

  // Keep the append-only audit log untouched. Supply synthetic outcomes only
  // after exercising the exported statement against all three migrated tables.
  const withAudits = USAGE_SQL.replace(
    'public.audit_log',
    `(SELECT t AS at, outcome, 'PRIVATE' AS actor
      FROM (SELECT date_trunc('day', now(), 'UTC') AS midnight) anchor
      CROSS JOIN LATERAL (VALUES
        (midnight - interval '24 hours', 'refused'),
        (midnight - interval '12 hours', 'allowed'),
        (midnight - interval '1 microsecond', 'refused'),
        (midnight - interval '144 hours', 'refused'),
        (midnight - interval '144 hours 1 microsecond', 'refused'),
        (now(), 'refused')
      ) AS fixture(t, outcome))`,
  );
  await check(
    7,
    3,
    {
      1: { ...yesterday, events: 3, denials: 2 },
      3: { queries: 1 },
      6: { ...oldest, events: 1, denials: 1 },
    },
    withAudits,
  );

  // Exercise the current partial day, even when the test starts just after midnight.
  const recent = await db.query(`
    INSERT INTO public.query_log(at, status, event)
    VALUES (now() - interval '1 second', 'success', 'Load')
    RETURNING (at AT TIME ZONE 'UTC')::date = (now() AT TIME ZONE 'UTC')::date AS today`);
  await check(7, 30, {
    ...week,
    ...(recent.rows[0].today ? { 0: { queries: 1 } } : { 1: { ...yesterday, queries: 3 } }),
  });
  console.log('PostgreSQL usage OK');
} finally {
  await db.query('ROLLBACK');
  db.release();
  await pool.end();
}
