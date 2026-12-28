// Only run on the disposable worker database before the normal migration command.
import assert from 'node:assert/strict';
import pg from 'pg';
import { readMigrations, migrate } from './dist/migrate.js';
import { PURGE_QUERY_LOG } from './dist/queryRetention.js';
const db = new pg.Client({ connectionString: process.env.APP_DB_URL });
await db.connect();
try {
  const files = readMigrations('migrations');
  const upgrade = async list => migrate(db, list, () => {});
  await upgrade(files.filter(f => f.version < '0029'));
  const before = await db.query(`INSERT INTO public.query_log(status,event,query,sql,error,duration_ms)
    VALUES('error','Load','{"filters":["PRIVATE"]}', 'PRIVATE','PRIVATE', 13) RETURNING id`);
  await upgrade(files.filter(f => f.version < '0032'));
  const report = await db.query("INSERT INTO reports(name,query,owner_sub) VALUES ('legacy','{}','owner') RETURNING id");
  const reportId = report.rows[0].id;
  await db.query(`INSERT INTO report_deliveries(report_id,owner_sub,issuer,email,prompt,run_now)
    VALUES ($1,'owner','issuer',false,'Summarize',true)`, [reportId]);
  // An older pending request may have neither a request ID nor a surviving
  // acceptance record. It must not become a fresh delivery on upgrade.
  await upgrade(files);
  await upgrade(files);
  const pending = (await db.query(`SELECT pending_request_id AS id,
    pending_accepted_at < now()-interval '6 hours' AS expired FROM report_deliveries WHERE report_id=$1`, [reportId])).rows[0];
  assert.ok(pending.id && pending.expired);
  await assert.rejects(db.query('UPDATE report_deliveries SET pending_accepted_at=NULL WHERE report_id=$1', [reportId]), {code: '23514'});
  const delivery = await db.query('SELECT prompt,ai_provider FROM report_deliveries WHERE report_id=$1', [reportId]);
  assert.deepEqual(delivery.rows, [{prompt: 'Summarize', ai_provider: 'anthropic'}]);
  await assert.rejects(db.query("UPDATE report_deliveries SET ai_provider='other' WHERE report_id=$1", [reportId]), {code: '23514'});
  await db.query('DELETE FROM reports WHERE id=$1', [reportId]);
  const cancelled = await db.query('DELETE FROM job_runs WHERE request_id=$1 RETURNING status,reason', [pending.id]);
  assert.deepEqual(cancelled.rows, [{status:'refused', reason:'target_gone'}]);
  const { rows: [legacy] } = await db.query('SELECT * FROM public.query_log');
  assert.equal(legacy.id, before.rows[0].id);
  assert.equal(legacy.duration_ms, 13);
  assert.ok(!JSON.stringify(legacy).includes('PRIVATE'));
  assert.equal(legacy.query.reason, 'legacy');
  assert.equal(legacy.sql, '[redacted]');
  assert.equal(legacy.error, '[redacted]');
  await db.query("DELETE FROM public.query_log WHERE id=$1", [legacy.id]);
  await db.query('BEGIN');
  await db.query("SET LOCAL TIME ZONE 'America/New_York'");
  await db.query(`INSERT INTO public.query_log(at,status,event)
    SELECT now() - interval '168 hours' - n * interval '1 second','success','Load'
    FROM generate_series(0,5001) n`);
  assert.equal((await db.query('SELECT count(distinct tableoid)::int n FROM public.query_log')).rows[0].n,8);
  assert.equal((await db.query(PURGE_QUERY_LOG,[7])).rowCount,5000);
  assert.equal((await db.query(PURGE_QUERY_LOG,[7])).rowCount,1);
  assert.equal((await db.query(PURGE_QUERY_LOG,[7])).rowCount,0);
  const kept = await db.query(`SELECT id, at = now() - interval '168 hours' AS boundary FROM public.query_log`);
  assert.equal(kept.rowCount,1);
  assert.ok(kept.rows[0].boundary && BigInt(kept.rows[0].id)>BigInt(legacy.id));
  await db.query('ROLLBACK');
  console.log('Query history upgrade, partitioning, redaction and expiry passed');
} finally {
  await db.end();
}
