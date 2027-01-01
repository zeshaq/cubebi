import assert from 'node:assert/strict';

// Real platform database, permissions, HTTP routes and job queue. The parent
// records model requests and mail locally, with no external provider or SMTP.
export async function dashboardSummaryTest({ pool, owner, request, due, run, summaries, mail, during }) {
  const board = (await pool.query(
    "INSERT INTO dashboards(name,owner_sub) VALUES ('Quarterly overview','creator') RETURNING id,updated_at"
  )).rows[0];
  const report = (await pool.query(
    `INSERT INTO reports(name,query,owner_sub) VALUES ('Internal report','{"measures":["sales.revenue"]}','creator') RETURNING id,version`
  )).rows[0];
  const item = (await pool.query(
    'INSERT INTO dashboard_items(dashboard_id,report_id) VALUES ($1,$2) RETURNING id',[board.id,report.id]
  )).rows[0];
  await pool.query("INSERT INTO content_grants(dashboard_id,principal_type,principal,level) VALUES ($1,'everyone','','view')",[board.id]);
  const grant = () => pool.query("INSERT INTO content_grants(report_id,principal_type,principal,level) VALUES ($1,'everyone','','view')",[report.id]);
  const revoke = () => pool.query('DELETE FROM content_grants WHERE report_id=$1',[report.id]);
  const path = '/dashboards/'+board.id+'/delivery';
  const save = (body,status=200,role,extra) => request('PUT',body,status,path,role,extra);
  const get = (role,extra) => request('GET',undefined,200,path,role,extra);
  const now = (body,status=200,extra) => request('POST',body,status,path+'/now','developer',extra);
  const notices = async (role,extra) => (await request('GET',undefined,200,'/inbox',role,extra)).items
    .filter(i => i.kind === 'dashboard_ready' && i.object?.id === board.id);
  const read = (id,status=200,role,extra) => request('GET',undefined,status,'/inbox/'+id+'/answer',role,extra);
  const dashboard = { title:'Quarterly overview', tiles:['Revenue'], fields:[['sales.revenue']],
    controls:[{label:'Date range',value:'last 90 days'}] };
  const source = { itemId:item.id, reportId:report.id, version:report.version };
  const summary = { dashboard, sources:[source] };
  const plain = { form:{every:'day',time:'09:15',timeZone:'Asia/Dhaka'},
    view:'range=last%2090%20days', updatedAt:board.updated_at.toISOString() };
  const form = { ...plain,summary,email:true };
  const different = { 'x-cubebi-ai-provider':'anthropic' };
  const before = mail.length;
  const flag = 'CUBEBI_SCHEDULED_AI';
  assert.equal((await get()).aiEnabled,true);
  assert.equal((await get('viewer')).aiEnabled,false);
  await save(form,409); // The dashboard grant alone is insufficient.
  await grant();
  await save(form,409,'viewer');
  await save(form,409,'admin',{simulate:'yes'});
  await save(form,409,'developer',different);
  await save({...form,summary:{...summary,sql:'none'}},400);
  await save({...form,summary:{...summary,sources:[{...source,version:source.version+1}]}},409);
  await save(form);
  const saved = (await get()).delivery;
  const { summaryId } = saved;
  assert.ok(Number.isInteger(summaryId));
  assert.equal(saved.aiProvider,'deepseek');
  assert.equal(saved.email,true);
  assert.equal((await get('developer',{person:'another'})).delivery,null);
  assert.doesNotMatch(JSON.stringify(saved),/sales\.revenue|sources|Private result/);
  await save(form,409);
  await save({...plain,summaryId,email:true},409);
  await save({...form,summaryId:summaryId+1},409);
  await now({},409);
  await now({summaryId},409,different);
  assert.equal(summaries.length,0);
  await now({summaryId});
  await run();
  assert.equal((await get()).delivery.manual.status,'ok');
  assert.equal(summaries.length,1);
  assert.equal(summaries[0].length,1);
  const [metadata, instruction] = summaries[0][0].content;
  assert.deepEqual(JSON.parse(metadata.text.slice(metadata.text.indexOf('{'))),dashboard);
  assert.match(instruction.text,/query data/);
  assert.doesNotMatch(JSON.stringify(summaries),/reportId|itemId|sources|Internal report|measures|Private result/);
  assert.equal(mail.length,before+1);
  assert.doesNotMatch(JSON.stringify(mail.at(-1)),/Quarterly|Revenue|sales\.revenue|Private result|90 days/);
  const [first] = await notices();
  assert.equal(first.summaryAvailable,true);
  assert.deepEqual(first.detail,{view:plain.view});
  assert.doesNotMatch(JSON.stringify(first),/sales\.revenue|Private result|summaryId/);
  const record = (await pool.query('SELECT detail FROM notices WHERE id=$1 AND person_sub=$2',[first.id,owner])).rows[0];
  assert.deepEqual(Object.keys(record.detail).sort(),['deliveryId','runId']);
  assert.equal((await read(first.id)).answer,'Private result');
  for (const [role,extra] of [['admin'],['viewer'],['developer',{person:'another'}],
    ['developer',{group:'new'}],['developer',{country:'UK'}],['admin',{simulate:'yes'}]]) {
    await read(first.id,404,role,extra);
  }
  await revoke();
  await read(first.id,404);
  assert.equal((await notices())[0].summaryAvailable,undefined);
  await now({summaryId},409);
  await grant();
  assert.equal((await read(first.id)).answer,'Private result');
  during(()=>{},true);
  await due();
  assert.equal(summaries.length,3);
  assert.equal(summaries[2][2].content[0].content,'Scoped results');
  const [latest,old] = await notices();
  assert.equal(old.id,first.id);
  assert.equal(old.summaryAvailable,undefined);
  assert.equal(latest.summaryAvailable,true);
  await read(old.id,404);
  assert.equal((await read(latest.id)).answer,'Private result');
  await pool.query("UPDATE report_deliveries SET answered_at=now()-interval '1 day' WHERE id=$1",[summaryId]);
  await read(latest.id,404);
  assert.equal((await notices())[0].summaryAvailable,undefined);
  // Change the published report during a model request. The existing private
  // link can never confer permission to publish the in-flight result.
  const messages = mail.length;
  during(() => pool.query('UPDATE reports SET version=version+1 WHERE id=$1',[report.id]));
  await due();
  assert.equal(summaries.length,4);
  assert.equal(mail.length,messages);
  assert.equal((await get()).delivery.state,'stopped');
  assert.equal((await notices()).length,0);
  await now({summaryId},409);
  source.version++;
  await save({...form,summaryId});
  let revision = (await get()).delivery.summaryId;
  assert.notEqual(revision,summaryId);
  await now({summaryId},409);
  await save({...form,summaryId},409);
  // A tool result must not be sent back after losing a report grant.
  during(revoke,true);
  await due();
  assert.equal(summaries.length,5);
  assert.equal(summaries.at(-1).length,1);
  assert.equal(mail.length,messages);
  assert.equal((await get()).delivery.state,'stopped');
  await grant();
  await save({...form,summaryId:revision,email:false});
  revision=(await get()).delivery.summaryId;
  // A saved provider cannot silently follow a server reconfiguration.
  process.env.CUBEBI_AI_PROVIDER='anthropic';
  try { await due(); } finally { process.env.CUBEBI_AI_PROVIDER='deepseek'; }
  assert.equal(summaries.length,5);
  assert.equal((await get()).delivery.lastStatus,'failed');
  // A notice failure must roll back the answer in the same transaction.
  await pool.query("ALTER TABLE notices ADD CONSTRAINT summary_fixture CHECK (kind<>'dashboard_ready') NOT VALID");
  try { await due(); } finally { await pool.query('ALTER TABLE notices DROP CONSTRAINT summary_fixture'); }
  assert.equal((await get()).delivery.lastStatus,'failed');
  assert.equal((await pool.query('SELECT answer FROM report_deliveries WHERE id=$1',[revision])).rows[0].answer,null);
  await due();
  const [current] = await notices();
  assert.equal(current.summaryAvailable,true);
  process.env[flag]='false';
  try {
    await read(current.id,404);
    assert.equal((await notices())[0].summaryAvailable,undefined);
  } finally { process.env[flag]='true'; }
  assert.equal((await read(current.id)).answer,'Private result');
  await pool.query('UPDATE reports SET version=version+1 WHERE id=$1',[report.id]);
  await read(current.id,404);
  assert.equal((await notices())[0].summaryAvailable,undefined);
  const count = summaries.length;
  await due();
  assert.equal(summaries.length,count);
  process.env[flag]='false';
  try {
    await save({...form,summaryId:revision},409);
    await save({...plain,summaryId:revision,summary:null,email:false});
  } finally { process.env[flag]='true'; }
  await due();
  const [link] = await notices();
  assert.ok(link);
  assert.equal(link.summaryAvailable,undefined);
  await read(link.id,404);
  assert.equal(summaries.length,count);
  await request('DELETE',undefined,200,path);
  assert.equal((await get()).delivery,null);
  console.log('Dashboard summary approval, mail isolation, access rechecks, expiration and opt-out passed.');
}
