#!/usr/bin/env bash
# Run after npm ci and npm run build in platform. Only an isolated local socket
# connects this test to its throwaway PostgreSQL. There are no published ports.
set -euo pipefail
cd "$(dirname "$0")/.."
dir=$(mktemp -d)
mkdir "$dir/socket"
chmod 777 "$dir/socket"
image=$(awk '$1=="image:" && $2 ~ /^postgres:.*@sha256:/ {print $2; exit}' docker-compose.yml)
container=''
cleanup() {
  if [[ -n "$container" ]]; then docker stop "$container" >/dev/null; fi
  rmdir "$dir/socket" "$dir"
}
trap cleanup EXIT
container=$(docker run -d --rm --network none --mount "type=bind,source=$dir/socket,target=/var/run/postgresql" \
  -e POSTGRES_USER=owner -e POSTGRES_DB=owner -e POSTGRES_HOST_AUTH_METHOD=trust "$image" -c listen_addresses='')
for i in {1..60};do
  if docker logs "$container" 2>&1 | grep 'PostgreSQL init process complete' >/dev/null &&
     docker exec "$container" pg_isready -q -U owner -d owner; then break; fi
  sleep 1
done
docker exec "$container" psql -X -v ON_ERROR_STOP=1 -U owner -d owner \
  -c 'CREATE USER bi_app' -c 'CREATE DATABASE bi_app OWNER bi_app' -c 'CREATE DATABASE upgrade_test OWNER bi_app'
cd platform
export APP_DB_URL="postgres://bi_app@localhost/bi_app?host=$dir/socket"
# Keep the upgrade fixture’s append-only audit history out of zero-traffic tests.
APP_DB_URL="postgres://bi_app@localhost/upgrade_test?host=$dir/socket" node --input-type=module <../tests/operations/query-retention.mjs
node dist/migrate-main.js
# Check the release probe against a migrated database as the unprivileged application role.
node --input-type=module <<'JS'
import assert from 'node:assert/strict';
import pg from 'pg';
import { databaseReady } from './dist/release-check.js';
const pool = new pg.Pool({ connectionString: process.env.APP_DB_URL, max: 1 });
try {
  assert.equal(await databaseReady(pool), true);
  // Within this disposable database only, verify the probe refuses missing audit protection.
  await pool.query('ALTER TABLE public.audit_log DISABLE TRIGGER audit_log_append_only');
  try {
    assert.equal(await databaseReady(pool), false);
  } finally {
    await pool.query('ALTER TABLE public.audit_log ENABLE TRIGGER audit_log_append_only');
  }
  assert.equal(await databaseReady(pool), true);
} finally {
  await pool.end();
}
JS
# Exercise the rolling-window calculations before the worker fixtures insert any data.
node --input-type=module <../tests/operations/usage.mjs
node --input-type=module <../tests/operations/performance.mjs
node --input-type=module <<'JS'
import assert from 'node:assert/strict';
import pg from 'pg';
import {inTransaction} from './dist/db.js';
import {controlSchedule} from './dist/jobs/controls.js';
import {makeQueue,recover,tick,dispatch} from './dist/jobs/runner.js';
const pool=new pg.Pool({connectionString:process.env.APP_DB_URL});
const boss=makeQueue(process.env.APP_DB_URL);
const query=async(sql)=> (await pool.query(sql)).rows;
try {
  await boss.start();
  const runs=[];
  const handlers=new Map([['report.run',{repeatable:true,run:async job=>{runs.push(job.target_id);}}]]);
  await recover(pool,boss,handlers);
  await query(`INSERT INTO public.schedules(kind,target_id,owner_sub,issuer,form,next_run_at)
    SELECT 'report.run',n,'owner'||n,'issuer','{"every":"hour","minute":0,"timeZone":"UTC"}',date_trunc('hour',now())-interval '3 hours'
      FROM generate_series(1,2) n`);
  const control=action=>inTransaction(pool,db=>controlSchedule(db,1,action));
  assert.equal(await control('pause'),true);
  assert.equal(await control('pause'),false);
  assert.equal(await control('resume'),true);
  assert.equal(await control('resume'),false);
  await query("UPDATE public.schedules SET next_run_at=date_trunc('hour',now())-interval '3 hours'");
  await tick(pool,boss,new Map());
  assert.deepEqual(await query('SELECT id FROM public.job_runs'),[]);
  await tick(pool,boss,handlers);
  await tick(pool,boss,handlers);
  assert.deepEqual(await query("SELECT missed_count FROM public.job_runs WHERE status='missed'"),[{missed_count:3},{missed_count:3}]);
  assert.equal((await query("SELECT id FROM public.job_runs WHERE status='queued'")).length,2);
  await assert.rejects(query("UPDATE public.job_runs SET status='unknown'"),{code:'23514'});
  await assert.rejects(query("UPDATE public.job_runs SET status='queued'"),{code:'23505'});
  await recover(pool,boss,handlers);
  await dispatch(pool,boss,handlers);
  assert.deepEqual(runs.sort(),[1,2]);
  await query("UPDATE public.schedules SET next_run_at=now(),failures=4 WHERE id=1");
  const failing=new Map([['report.run',{repeatable:true,run:async()=>{throw Error('test failure');}}]]);
  await tick(pool,boss,failing);
  for(const attempt of [1,2,3]){
    await dispatch(pool,boss,failing);
    const [{status,tries,delay}]=await query(`SELECT status,attempt AS tries,round(extract(epoch from (retry_at-now())))::int AS delay
      FROM public.job_runs WHERE schedule_id=1 ORDER BY id DESC LIMIT 1`);
    assert.equal(tries,attempt);
    if(attempt===3){
      assert.equal(status,'failed');
      assert.equal((await query("SELECT reason FROM public.schedules WHERE id=1"))[0].reason,'failures');
      break;
    }
    assert.equal(status,'queued');
    assert.deepEqual(await query('SELECT id FROM notices'),[]);
    assert.ok(Math.abs(delay-(attempt===1?60:300))<5);
    await query("UPDATE public.job_runs SET retry_at=now() WHERE status='queued'");
    await recover(pool,boss,failing);
  }
  await query("UPDATE public.schedules SET state='active',reason='',failures=0");
  await query("UPDATE public.schedules SET form='{}',next_run_at=now()");
  await tick(pool,boss,handlers);
  assert.equal((await query("SELECT id FROM public.schedules WHERE reason='bad_schedule'")).length,2);
  // Simulate a final write that cannot commit. A non-repeatable job must
  // be marked interrupted on restart and must never execute twice.
  await query(`INSERT INTO public.job_runs(schedule_id,person_sub,kind,target_id,planned_for,trigger)
    VALUES(2,'owner2','report.run',2,now(),'now')`);
  const once=new Map([['report.run',{repeatable:false,run:async()=>{runs.push(99);}}]]);
  await recover(pool,boss,once);
  await query("ALTER TABLE public.job_runs ADD CONSTRAINT simulated_write_failure CHECK (status<>'ok') NOT VALID");
  await assert.rejects(dispatch(pool,boss,once),/Dispatch failed/);
  await recover(pool,boss,once);
  await dispatch(pool,boss,once);
  assert.equal(runs.filter(n=>n===99).length,1);
  assert.equal((await query("SELECT reason FROM public.job_runs ORDER BY id DESC LIMIT 1"))[0].reason,'interrupted');
  // A second restart must not redeliver either the job or its notice.
  await recover(pool,boss,once);
  await dispatch(pool,boss,once);
  assert.equal(runs.filter(n=>n===99).length,1);
  assert.deepEqual(await query("SELECT person_sub FROM notices ORDER BY id"),[{person_sub:'owner1'},{person_sub:'owner2'}]);
  const detail={runId:1,reason:'error',kind:'report.run'};
  for (const invalid of [{},{...detail,runId:null},{...detail,reason:'raw message'},{...detail,target:1}]) {
    await assert.rejects(pool.query("INSERT INTO notices(person_sub,kind,detail) VALUES('owner1','job_failed',$1)",
      [invalid]),{code:'23514'});
  }
  // Exercise the real SQL and role gate, with synthetic identities in place of sign-in.
  const {default: express}=await import('express');
  const {registerJobs}=await import('./dist/routes/jobs.js');
  const {registerInbox}=await import('./dist/routes/inbox.js');
  const {requirePermission,ROUTE_TABLE}=await import('./dist/permissions.js');
  const app=express();
  app.use((req,res,next)=>{
    const actor=req.headers['x-test-user'];
    res.locals.session={userSub:actor,claims:{roles:[actor==='admin'?'admin':'viewer'],groups:[],country:null},viewAs:null};
    next();
  });
  app.use(requirePermission(ROUTE_TABLE,()=>{}));
  registerJobs(app,pool);
  registerInbox(app,pool);
  const server=app.listen(0,'127.0.0.1');
  try {
    await new Promise(resolve=>server.once('listening',resolve));
    const get=async(path,who='admin',status=200)=>{
      const reply=await fetch('http://127.0.0.1:'+server.address().port+'/api/'+path,{headers:{'x-test-user':who}});
      assert.equal(reply.status,status);
      return reply.json();
    };
    await get('admin/jobs','owner1',403);
    await query("INSERT INTO audit_log(actor_sub,actor_name,action,outcome) VALUES('owner1','Operator','sign-in','ok')");
    const history=await get('admin/jobs?schedule=1');
    const failed=history.items[0];
    assert.equal(failed.status,'failed');
    assert.equal(failed.owner,'Operator');
    assert.equal(failed.attempt,3);
    assert.ok(Number.isFinite(failed.durationMs) && failed.durationMs>=0);
    assert.doesNotMatch(JSON.stringify(history),/owner1|target_id|targetId|person_sub|issuer|test failure/);
    const {items}=await get('inbox','owner1');
    assert.equal(items.length,1);
    assert.deepEqual(items[0].detail,{runId:failed.id,reason:'error',kind:'report.run'});
    assert.equal(items[0].kind,'job_failed');
    assert.equal(items[0].object,null);
    assert.equal((await get('inbox','owner2')).items[0].detail.reason,'interrupted');
    assert.deepEqual((await get('inbox','admin')).items,[]);
    assert.equal((await get('admin/jobs?view=schedules')).items[0].form,null);
    await query(`INSERT INTO job_runs(parent_id,person_sub,kind,target_id,planned_for,trigger,status)
      SELECT ${failed.id},'member'||n,'delivery',1,now(),'now','refused' FROM generate_series(1,26) n`);
    assert.equal((await get('admin/jobs?schedule=1')).items[0].childCount,26);
    const page=await get('admin/jobs?parent='+failed.id);
    assert.equal(page.items.length,25);
    const next=await get('admin/jobs?parent='+failed.id+'&before='+page.next);
    assert.equal(next.items.length,1);
    assert.equal(next.next,null);
    assert.ok(next.items[0].id<page.next);
  } finally { server.close(); }
  await query('ALTER TABLE public.job_runs DROP CONSTRAINT simulated_write_failure');
  console.log('Worker smoke test passed.');
}finally{
  await boss.stop();
  await pool.end();
}
JS
node --input-type=module <../tests/operations/alert-checks.mjs
node --input-type=module <../tests/operations/ai-disabled.mjs
node --input-type=module <../tests/operations/chat-threads.mjs
node --input-type=module <../tests/operations/chat-retention.mjs
node --input-type=module <../tests/operations/chat-run.mjs
node --input-type=module <../tests/operations/ai-spend.mjs
node --input-type=module <../tests/operations/cache-usage.mjs
node --input-type=module <../tests/operations/standalone.mjs
node --input-type=module <../tests/operations/status-mail.mjs
node --input-type=module <../tests/operations/daily-alerts.mjs
