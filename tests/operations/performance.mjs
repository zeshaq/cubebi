// Run by test-worker.sh on its newly migrated disposable database, before any traffic.
import assert from 'node:assert/strict';
import pg from 'pg';
import { PERFORMANCE_SQL } from './dist/routes/performance.js';
const pool = new pg.Pool({ connectionString: process.env.APP_DB_URL });
const db = await pool.connect();
const report = async (hours, retentionDays = 30) =>
  (await db.query(PERFORMANCE_SQL, [hours, retentionDays])).rows[0].report;
try {
  await db.query('BEGIN');
  await db.query("SET LOCAL TIME ZONE 'America/New_York'");
  for (const [hours, retentionDays, buckets, effectiveHours, expired] of [
    [1, 30, 60, 1, 0],
    [24, 30, 24, 24, 0],
    [168, 30, 7, 168, 0],
    [1, 1, 60, 1, 0],
    [24, 1, 24, 24, 0],
    [168, 1, 7, 24, 6],
  ]) {
    const r = await report(hours, retentionDays);
    assert.equal(r.hours, hours);
    assert.equal(r.effectiveHours, effectiveHours);
    assert.equal(Date.parse(r.asOf) - Date.parse(r.availableFrom), effectiveHours * 3600000);
    assert.equal(r.total, 0);
    assert.equal(r.p50Ms, null);
    assert.equal(r.p95Ms, null);
    assert.deepEqual(r.slowest, []);
    assert.equal(r.series.length, buckets);
    assert.equal(r.series[expired].at, r.availableFrom);
    for (const [index, bucket] of r.series.entries()) {
      assert.equal(bucket.available, index >= expired);
      assert.equal(bucket.total, index >= expired ? 0 : null);
      assert.equal(bucket.errors, index >= expired ? 0 : null);
    }
  }
  await db.query(`INSERT INTO query_log(at,status,event,api_type,user_sub,query,sql,duration_ms,error,used_pre_aggregations)
    SELECT now()-n*interval '1 minute',case when n%4=0 then 'error' else 'success' end,'Load','rest','PRIVATE','{"PRIVATE":1}','PRIVATE',n*100,'PRIVATE',n%3=0
    FROM generate_series(1,60) n`);
  await db.query(
    `INSERT INTO query_log(at,status,event) VALUES(now()-interval '1 second','error','Load'),(now()-interval '96 hours','error','Load'),(now(),'error','Load')`,
  );
  const r = await report(1);
  assert.equal(r.total, 61);
  assert.equal(r.errors, 16);
  assert.equal(r.successes, 45);
  assert.equal(r.accelerated, 15);
  assert.equal(r.p50Ms, 3050);
  assert.equal(r.p95Ms, 5705);
  assert.equal(r.slowest.length, 10);
  assert.equal(r.slowest[0].durationMs, 6000);
  assert.equal(typeof r.slowest[0].id, 'string');
  assert.equal(
    r.series.reduce((a, v) => a + v.errors, 0),
    16,
  );
  assert.equal(
    r.series.reduce((a, v) => a + v.total, 0),
    61,
  );
  assert.equal((await report(168)).total, 62);
  assert.ok(!JSON.stringify(r).includes('PRIVATE'));

  await db.query(`INSERT INTO query_log(at,status,event,duration_ms) VALUES
    (now()-interval '24 hours','error','Load',7000),
    (now()-interval '24 hours 1 second','error','Load',8000)`);
  const limited = await report(168, 1);
  assert.equal(limited.total, 62);
  assert.equal(limited.errors, 17);
  assert.equal(limited.slowest[0].durationMs, 7000);
  assert.deepEqual(
    limited.series.map(({ available, total, errors }) => [available, total, errors]),
    [...Array(6).fill([false, null, null]), [true, 62, 17]],
  );
  assert.ok(!JSON.stringify(limited).includes('PRIVATE'));

  const full = await report(168, 30);
  assert.equal(full.total, 64);
  assert.equal(full.slowest[0].durationMs, 8000);
  assert.deepEqual(
    full.series.map((bucket) => bucket.total),
    [0, 0, 0, 1, 0, 1, 62],
  );
  console.log('PostgreSQL metrics OK');
} finally {
  await db.query('ROLLBACK');
  db.release();
  await pool.end();
}
