// Called by standalone.mjs against its disposable PostgreSQL, directory and model doubles.
import assert from 'node:assert/strict';

export async function chatSchedule({ pool, request, owner, due, run, questions, deny, revokeDuring, budget, config }) {
  const path = '/chat/schedule';
  const read = (role, extra, status = 200) => request('GET', undefined, status, path, role, extra);
  const save = (body, status = 200, role, extra) => request('PUT', body, status, path, role, extra);
  const now = (id, status = 200, extra) => request('POST', {id}, status, path + '/now', 'developer', extra);
  const remove = (id, status = 200, extra) => request('DELETE', undefined, status, path + '?id=' + id, 'developer', extra);
  const notices = async (role,extra) =>
    (await request('GET',undefined,200,'/inbox',role,extra)).items.filter(i => i.kind === 'chat_answer');
  const answer = (id,status = 200,role,extra) => request('GET',undefined,status,'/inbox/' + id + '/answer',role,extra);
  const form = { every: 'day', time: '09:15', timeZone: 'Asia/Dhaka' };
  const prompt = 'Which categories grew last month?';
  const create = { id: null, form, prompt };
  const other = {person:'33333333-abcd-4321-abcd-123456789abc'};
  const different = {'x-cubebi-ai-provider':'anthropic'};
  const disabled = 'CUBEBI_SCHEDULED_AI';
  const before = (await pool.query('SELECT count(*) FROM model_calls WHERE user_sub=$1',[owner])).rows[0].count;
  assert.deepEqual(await read(), {enabled:true, aiProvider:'deepseek', rowLimit:100, delivery:null});
  for (const invalid of [{prompt:' '},{id:0},{prompt:'x'.repeat(1001)},{prompt:'a\u0000b'},
    {threadId:1},{form:{...form,every:'hour'}},{email:true},{reportId:1},{id:'1'}]) {
    await save({...create,...invalid},400);
  }
  await save(create,409,'viewer');
  await save(create,409,'admin',{simulate:'yes'});
  await save(create,409,'developer',different);
  await save(create,409,'developer',{'x-cubebi-ai-provider':'openai'});
  await save(create,409,'developer',{'x-cubebi-ai-provider':''});
  await read('admin',{simulate:'yes'},409);
  assert.equal((await read()).delivery,null);
  await save(create);
  await save(create,409);
  const saved = (await read()).delivery;
  assert.equal((await request('GET',undefined,200,'/inbox')).hasQuestion,true);
  assert.equal((await request('GET',undefined,200,'/inbox','developer',other)).hasQuestion,undefined);
  assert.equal(saved.prompt,prompt);
  assert.equal(saved.current,true);
  assert.equal(saved.state,'active');
  assert.equal((await read('developer',other)).delivery,null);
  assert.equal((await read('developer',{country:'UK'})).delivery.prompt,null);
  assert.equal((await read('viewer')).delivery.prompt,null);
  await now(saved.id,409,different);
  await now(saved.id,409,other);
  await remove(saved.id,409,other);
  await now(saved.id,409,{country:'UK'});
  await assert.rejects(pool.query('UPDATE report_deliveries SET email=true WHERE id=$1',[saved.id]),{code:'23514'});
  await assert.rejects(pool.query('UPDATE report_deliveries SET inbox_reminder=true WHERE id=$1',[saved.id]),{code:'23514'});
  const accepted = await now(saved.id);
  await now(saved.id,409);
  await save({...create,id:saved.id},409);
  assert.deepEqual((await read()).delivery.manual,{requestId:accepted.requestId,status:'queued'});
  await run();
  assert.deepEqual((await read()).delivery.manual,{requestId:accepted.requestId,status:'ok'});
  assert.deepEqual(questions,[[{role:'user',content:[{type:'text',text:prompt}]}]]);
  assert.equal(Number((await pool.query('SELECT count(*) FROM model_calls WHERE user_sub=$1',[owner])).rows[0].count),Number(before)+1);
  const [first] = await notices();
  assert.ok(first?.available);
  assert.equal(first.object,null);
  assert.doesNotMatch(JSON.stringify(first), /Private result|categories|deliveryId|runId/);
  assert.doesNotMatch(JSON.stringify(await read()), /Private result/);
  assert.equal((await answer(first.id)).answer,'Private result');
  assert.equal((await notices('developer',other)).length,0);
  await answer(first.id,404,'developer',other);
  for (const [role,extra] of [['admin',{}],['viewer',{}],['developer',{group:'New'}],['developer',{country:'UK'}]]) {
    assert.equal((await notices(role,extra))[0].available,false);
    await answer(first.id,404,role,extra);
  }
  await answer(first.id,404,'admin',{simulate:'yes'});
  process.env[disabled]='false';
  try {
    assert.equal((await read()).delivery.prompt,null);
    assert.equal((await request('GET',undefined,200,'/inbox')).hasQuestion,true);
    await answer(first.id,404);
    await now(saved.id,409);
    await save({...create,id:saved.id},409);
  } finally { process.env[disabled]='true'; }
  await due();
  const [next,previous] = await notices();
  assert.equal(previous.id,first.id);
  assert.equal(previous.available,false);
  await answer(first.id,404);
  assert.equal((await answer(next.id)).answer,'Private result');
  await pool.query("UPDATE report_deliveries SET answered_at=now()-interval '24 hours' WHERE id=$1",[saved.id]);
  await answer(next.id,404);

  const calls = questions.length;
  budget(false);
  try { await due(); } finally { budget(true); }
  assert.equal(questions.length,calls);
  assert.equal((await read()).delivery.lastStatus,'failed');
  for (const provider of ['anthropic','openai']) {
    await pool.query('UPDATE report_deliveries SET ai_provider=$2 WHERE id=$1',[saved.id,provider]);
    await now(saved.id,409);
  }
  await due();
  assert.equal(questions.length,calls);
  assert.equal((await notices()).length,2);
  await save({...create,id:saved.id});
  const fresh = (await read()).delivery;
  assert.notEqual(fresh.id,saved.id);
  await now(saved.id,409);
  await now(fresh.id,409); // The owner's manual-run limit spans replacements.
  await remove(saved.id,409);
  await save({...create,id:saved.id},409);
  const issuer = config.provider.issuer;
  await pool.query("UPDATE report_deliveries SET issuer='retired' WHERE id=$1",[fresh.id]);
  try { assert.equal((await read()).delivery,null); } finally {
    await pool.query('UPDATE report_deliveries SET issuer=$2 WHERE id=$1',[fresh.id,issuer]);
  }
  deny(true);
  try { await due(); } finally { deny(false); }
  assert.equal((await read()).delivery.state,'stopped');
  assert.equal(questions.length,calls);
  await save({...create,id:fresh.id});
  const last = (await read()).delivery;
  revokeDuring(true);
  try { await due(); } finally { revokeDuring(false); }
  assert.equal((await read()).delivery.state,'stopped');
  assert.equal(questions.length,calls+1);
  assert.equal((await notices()).length,2);
  await save({...create,id:last.id});
  const rollback = (await read()).delivery;
  await pool.query("ALTER TABLE notices ADD CONSTRAINT chat_fixture CHECK (kind<>'chat_answer') NOT VALID");
  try { await due(); } finally { await pool.query('ALTER TABLE notices DROP CONSTRAINT chat_fixture'); }
  assert.equal((await read()).delivery.lastStatus,'failed');
  assert.equal((await pool.query('SELECT answer FROM report_deliveries WHERE id=$1',[rollback.id])).rows[0].answer,null);
  assert.equal((await notices()).length,2);
  process.env[disabled]='false';
  try { await remove(rollback.id); } finally { process.env[disabled]='true'; }
  assert.equal((await read()).delivery,null);
  // Two tabs creating the first question cannot replace each other. A pending
  // extra run may be cancelled by this second owner without dispatching it.
  const firstSave = () => save(create,[200,409],'developer',other);
  const race = await Promise.all([firstSave(),firstSave()]);
  assert.deepEqual(race.sort(),[200,409]);
  const second = (await read('developer',other)).delivery;
  await now(second.id,200,other);
  assert.equal((await remove(second.id,200,other)).cancelled,true);
  assert.equal((await read('developer',other)).delivery,null);
  const audits = (await pool.query("SELECT action,object_id,detail FROM audit_log WHERE action LIKE 'chat.schedule.%'")).rows;
  assert.deepEqual(new Set(audits.map(r=>r.action)),new Set(['chat.schedule.save','chat.schedule.now','chat.schedule.delete']));
  assert.ok(audits.every(r=>r.object_id===null && Object.keys(r.detail).length===0));
  console.log('Personal Chat schedules, private answers, expiry, stale tabs, provider binding and revoked access passed.');
}
