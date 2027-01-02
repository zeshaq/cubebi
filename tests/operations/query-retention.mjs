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
  // Two issuers can share a subject. A recent audit event for that pair
  // cannot prove which account accepted the pending or queued request.
  await db.query(`INSERT INTO report_deliveries(report_id,owner_sub,issuer,email,prompt,run_now)
    VALUES ($1,'pair','first',true,'',true),($1,'pair','second',true,'',false),($1,'single','only',true,'',false)`, [reportId]);
  await db.query(`INSERT INTO audit_log(actor_sub,actor_name,action,outcome,object_id,at)
    SELECT name,name,'delivery.now','ok',$1::text,now()-interval '2 hours' FROM unnest(ARRAY['pair','single']) name`,[reportId]);
  await db.query(`WITH due AS (
    INSERT INTO schedules(id,kind,target_id,owner_sub,issuer,form,next_run_at)
    SELECT 50000+id,'delivery',id,owner_sub,issuer,'{}',now() FROM report_deliveries WHERE report_id=$1 AND issuer IN ('second','only')
    RETURNING id,target_id,owner_sub)
    INSERT INTO job_runs(schedule_id,person_sub,kind,target_id,planned_for,trigger,created_at)
    SELECT id,owner_sub,'delivery',target_id,now(),'now',now()-interval '2 hours 1 second' FROM due`,[reportId]);
  // An older pending request may have neither a request ID nor a surviving
  // acceptance record. It must not become a fresh delivery on upgrade.
  await upgrade(files.filter(f => f.version < '0046'));
  await db.query("UPDATE report_deliveries SET ai_provider='deepseek' WHERE owner_sub='single'");
  const switchProvider = "UPDATE report_deliveries SET ai_provider='openai' WHERE owner_sub='single' RETURNING ai_provider";
  await assert.rejects(db.query(switchProvider), {code:'23514'});
  await upgrade(files);
  await upgrade(files);
  assert.deepEqual((await db.query("SELECT ai_provider FROM report_deliveries WHERE owner_sub='single'")).rows,
    [{ai_provider:'deepseek'}]);
  assert.deepEqual((await db.query(switchProvider)).rows,[{ai_provider:'openai'}]);
  const pending = (await db.query(`SELECT pending_request_id AS id,
    pending_accepted_at < now()-interval '6 hours' AS expired FROM report_deliveries WHERE report_id=$1 AND owner_sub='owner'`, [reportId])).rows[0];
  assert.ok(pending.id && pending.expired);
  const ambiguous = await db.query(`SELECT pending_accepted_at < now()-interval '6 hours' AS expired
    FROM report_deliveries WHERE report_id=$1 AND issuer='first'`,[reportId]);
  assert.deepEqual(ambiguous.rows,[{expired:true}]);
  const backfill = await db.query(`SELECT j.person_sub AS owner, j.request_id IS NOT NULL AS identified,
    j.planned_for < now()-interval '6 hours' AS expired, j.planned_for = a.at AS matched
    FROM job_runs j JOIN audit_log a ON a.actor_sub=j.person_sub AND a.object_id=$1::text
    WHERE j.trigger='now' ORDER BY j.person_sub`,[reportId]);
  assert.deepEqual(backfill.rows,[
    {owner:'pair',identified:true,expired:true,matched:false},
    {owner:'single',identified:true,expired:false,matched:true},
  ]);
  await assert.rejects(db.query('UPDATE report_deliveries SET pending_accepted_at=NULL WHERE report_id=$1', [reportId]), {code: '23514'});
  const delivery = await db.query("SELECT prompt,ai_provider FROM report_deliveries WHERE report_id=$1 AND owner_sub='owner'", [reportId]);
  assert.deepEqual(delivery.rows, [{prompt: 'Summarize', ai_provider: 'anthropic'}]);
  await assert.rejects(db.query("UPDATE report_deliveries SET ai_provider='other' WHERE report_id=$1", [reportId]), {code: '23514'});
  await db.query('DELETE FROM reports WHERE id=$1', [reportId]);
  const cancelled = await db.query('DELETE FROM job_runs WHERE request_id=$1 RETURNING status,reason', [pending.id]);
  assert.deepEqual(cancelled.rows, [{status:'refused', reason:'target_gone'}]);
  await db.query("DELETE FROM job_runs WHERE person_sub IN ('pair','single')");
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
