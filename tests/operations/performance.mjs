// Run by test-worker.sh on its newly migrated disposable database, before any traffic.
import assert from 'node:assert/strict';
import pg from 'pg';
import { PERFORMANCE_SQL } from './dist/routes/performance.js';
const pool = new pg.Pool({ connectionString: process.env.APP_DB_URL });
const db = await pool.connect();
const report = async (hours) => (await db.query(PERFORMANCE_SQL, [hours, 30])).rows[0].report;
try {
  await db.query('BEGIN');
  await db.query("SET LOCAL TIME ZONE 'America/New_York'");
  for (const [hours, buckets] of [
    [1, 60],
    [24, 24],
    [168, 7],
  ]) {
    const r = await report(hours);
    assert.equal(r.total, 0);
    assert.equal(r.p50Ms, null);
    assert.equal(r.p95Ms, null);
    assert.deepEqual(r.slowest, []);
    assert.equal(r.series.length, buckets);
  }
  await db.query(`INSERT INTO query_log(at,status,event,api_type,user_sub,query,sql,duration_ms,error,used_pre_aggregations)
    SELECT now()-n*interval '1 minute',case when n%4=0 then 'error' else 'success' end,'Load','rest','PRIVATE','{"PRIVATE":1}','PRIVATE',n*100,'PRIVATE',n%3=0
    FROM generate_series(1,60) n`);
  await db.query(
    `INSERT INTO query_log(at,status,event) VALUES(now()-interval '1 second','error','Load'),(now()-interval '4 days','error','Load'),(now(),'error','Load')`,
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
  console.log('PostgreSQL metrics OK');
} finally {
  await db.query('ROLLBACK');
  db.release();
  await pool.end();
}
