// Disposable PostgreSQL and actual queue. Never contact an identity provider, model or SMTP relay.
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { observeRequest, workerMetrics } from './dist/observability.js';
import { defaultProviderSettings } from './dist/config.js';
import express from 'express';
import pg from 'pg';
import nodemailer from 'nodemailer';
import { registerInbox } from './dist/routes/inbox.js';
import * as downloads from './dist/routes/downloads.js';
import { tileCsv } from '../tests/operations/tile-csv.mjs';
import { downloadFixture } from '../tests/operations/inbox-downloads.mjs';
import { registerChatSchedule } from './dist/routes/chatSchedule.js';
import { renderDashboard } from './dist/jobs/renderDashboard.js';
import { dashboardReaders, readerDirectory } from '../tests/operations/dashboard-readers.mjs';
import { dashboardAttachments } from '../tests/operations/dashboard-attachments.mjs';
import { dashboardSummaryTest } from '../tests/operations/dashboard-summary.mjs';
import { chatSchedule } from '../tests/operations/chat-schedule.mjs';
import { registerDeliveries } from './dist/routes/deliveries.js';
import { modelFieldUses } from '../tests/operations/model-field-uses.mjs';
import { modelHistory } from '../tests/operations/model-history.mjs';
import { modelReviews } from '../tests/operations/model-review.mjs';
import { registerModelDrafts } from './dist/routes/modelDrafts.js';
import { deliveryHandler } from './dist/jobs/delivery.js';
import { makeQueue, recover, tick, dispatch } from './dist/jobs/runner.js';
import { requirePermission, ROUTE_TABLE } from './dist/permissions.js';
import { configureSpend, spendLimits } from './dist/spend.js';
import { finalErrorHandler } from './dist/errors.js';

const pool = new pg.Pool({ connectionString: process.env.APP_DB_URL });
const boss = makeQueue(process.env.APP_DB_URL);
const origin = 'http://127.0.0.1:18450';
const owner = '12345678-abcd-4321-abcd-123456789abc';
const config = {aiProvider:'deepseek',provider:defaultProviderSettings({publicUrl:origin,keycloakPublicUrl:origin+'/auth',keycloakUrl:'http://keycloak:8080/auth'}),aiAgentSecret:'fixture'};
Object.assign(process.env,{
  CUBEBI_AI_PROVIDER:'deepseek',CUBEBI_PUBLIC_URL:origin,KEYCLOAK_URL:'http://keycloak:8080/auth',KEYCLOAK_DIRECTORY_CLIENT_SECRET:'fixture',
  CUBEBI_DELIVERIES:'true',CUBEBI_MAIL_ENABLED:'true',CUBEBI_SCHEDULED_AI:'true',AI_ENABLED:'true',
  CUBEBI_SMTP_HOST:'mailpit',CUBEBI_SMTP_PORT:'1025',CUBEBI_SMTP_FROM:'reports@cubebi.test',
  CUBEBI_SMTP_USER:'',CUBEBI_SMTP_PASSWORD:'',NODE_ENV:'test',AI_AGENT_SECRET:'fixture',CUBEJS_API_SECRET:'synthetic'
});
process.env.CUBEBI_OBSERVABILITY="true";
let requestedId;
const loads=[];
const app = express();
app.use(observeRequest);
app.use(express.json());
app.use((req,res,next)=>{
  res.locals.session={username:'fixture',email:'subscriber@example.test',userSub:req.headers.person||owner,governed:req.headers.governed==='yes',
    viewAs:req.headers.simulate?{role:'viewer',groups:[],country:null}:null,
    claims:{roles:[req.headers.role||'developer'],groups:req.headers.group?[req.headers.group]:[],country:req.headers.country||null}};
  next();
});
app.use(requirePermission(ROUTE_TABLE,()=>{}));
registerDeliveries(app,pool,config,()=>{});
registerChatSchedule(app,pool,config);
registerInbox(app,pool,config.provider.issuer,!!config.aiAgentSecret);
registerModelDrafts(app,pool,config);
const files = downloadFixture({app,pool,issuer:config.provider.issuer,downloads,fetchLocal:globalThis.fetch});
app.use(finalErrorHandler);
const server=app.listen(0,'127.0.0.1');
const localFetch=globalThis.fetch;
const mail=[];
nodemailer.createTransport=()=>({sendMail:async message=>mail.push(message),close(){}});
let enabled=true,changed=false,turns=0;
let observed = 12, afterCheck;
const facts = [];
const questions = [];
const summaries = [];
let afterSummary;
const observe = (value,hook) => { observed=value; afterCheck=hook; };
let address='subscriber@example.test',directoryUnavailable=false,disableDuringSummary=false,verified=true;
globalThis.fetch=async (url,init)=>{
  if(url.endsWith('/token'))return Response.json({access_token:'test',expires_in:120});
  const reader=await readerDirectory(url);
  if(reader) return reader;
  if(url.endsWith(owner)&&directoryUnavailable)return new Response(null,{status:503});
  if(url.endsWith(owner))return Response.json({id:owner,enabled,emailVerified:verified,email:address});
  if(url.includes('/groups?'))return Response.json([]);
  if(url.endsWith('/composite'))return Response.json([{name:changed?'viewer':'developer'}]);
  if(url.endsWith('/load')){
    loads.push(init.headers['x-request-id']);
    if (afterCheck) {
      const hook=afterCheck;
      afterCheck=undefined;
      await hook();
    }
    return Response.json({data:[{'sales.revenue':observed}]});
  }
  assert.equal(url,'http://agent:8080/turn');
  assert.equal(init.headers['x-cubebi-ai-provider'],'deepseek');
  let useTool=false;
  const initial = JSON.parse(init.body).messages[0].content[0].text;
  if(initial.startsWith('Untrusted saved report JSON: ')) facts.push(JSON.parse(initial.slice(initial.indexOf('{'))).condition);
  else if (initial.startsWith('Untrusted dashboard JSON: ')) {
    summaries.push(JSON.parse(init.body).messages);
    const hook = afterSummary;
    afterSummary = undefined;
    if (hook) {
      useTool = hook.tool;
      await hook.action();
    }
  } else questions.push(JSON.parse(init.body).messages);
  if(++turns===2)changed=true;
  if(disableDuringSummary)enabled=false;
  return new Response([
    {t:'usage',usage:{stopReason:useTool?'tool_use':'end_turn',durationMs:20,attempts:[{model:'deepseek-flash',inputTokens:40,outputTokens:6,cacheReadTokens:0,cacheWriteTokens:0,hourWriteTokens:0}]}},
    ...(useTool ? [
      {t:'tool',id:'check',name:'query'},
      {t:'turn',content:[{type:'tool_use',id:'check',name:'query',input:{}}],
        results:[{type:'tool_result',tool_use_id:'check',content:'Scoped results'}]}
    ] : [{t:'turn',content:[{type:'text',text:'Private result'}],results:[]}])
  ].map(event=>JSON.stringify(event)).join('\n'));
};
try{
  await once(server,'listening');
  await boss.start();
  for(const key of ['CUBEBI_OIDC_ISSUER','CUBEBI_MEASURES_URL']) {
    assert.throws(()=>deliveryHandler(pool,{...process.env,[key]:'https://example.test'}),/standalone directory/);
  }
  assert.throws(()=>deliveryHandler(pool,{...process.env,CUBEBI_OIDC_GROUPS_CLAIM:'division'}),/standalone directory/);
  const handlers=new Map([['delivery',deliveryHandler(pool,process.env)]]);
  await recover(pool,boss,handlers);
  const id=(await pool.query(`INSERT INTO reports(name,query,owner_sub) VALUES ('fixture','{"measures":["sales.revenue"]}','creator') RETURNING id`)).rows[0].id;
  await pool.query("INSERT INTO content_grants(report_id,principal_type,principal,level) VALUES ($1,'everyone','','view')",[id]);
  const path='/reports/'+id+'/delivery';
  async function request(method,body,status=200,route=path,role='developer',extra={}){
    const response=await localFetch('http://127.0.0.1:'+server.address().port+'/api'+route,{
      method,headers:{'content-type':'application/json','x-cubebi-ai-provider':'deepseek',role,...extra},body:JSON.stringify(body)
    });
    if(route===path+'/now' && response.ok) requestedId=response.headers.get('x-cubebi-request-id');
    if(route.endsWith('/answer')) assert.equal(response.headers.get('cache-control'),'no-store');
    const result=response.status===204 ? null : await response.json();
    if (Array.isArray(status)) {
      assert.ok(status.includes(response.status),JSON.stringify(result));
      return response.status;
    }
    assert.equal(response.status,status,JSON.stringify(result));
    return result;
  }
  await tileCsv({pool,request,owner});
  await modelFieldUses(pool, config.provider.issuer);
  const draft='/admin/model-drafts/sales';
  const original=await request('GET',undefined,200,draft,'admin');
  assert.equal((await request('PUT',original,200,draft,'admin')).revision,1);
  await request('PUT',original,409,draft,'admin');
  // Exercise the real impact SQL, including object links in unpublished nested
  // layouts which have no corresponding published dashboard_items row.
  const content = async (name, kind, query) => (await pool.query(
    "INSERT INTO reports(name,query_kind,query,owner_sub) VALUES ($1,$2,$3,'impact') RETURNING id,uid",
    [name,kind,query])).rows[0];
  const sql = await content('Indirect SQL','sql',{sql:'SELECT MEASURE(revenue) FROM sales'});
  for (const [view,member,alias] of [['sales','product','item_name'],['orders_overview','order_id','key_order']]) {
    const route='/admin/model-drafts/'+view;
    const source=await request('GET',undefined,200,route,'admin');
    const edit={revision:source.revision,yaml:source.original.replace('alias: '+member,'alias: '+alias)};
    const certifiedMember = view==='sales' ? 'city' : 'channel';
    const name = view==='sales' ? 'revenue-by-city' : 'orders-by-channel';
    const certified = {checked:2, reviewRequired:false, affected:[{name,members:[view+'.'+certifiedMember]}]};
    const include = view==='sales' ? 'country, city, segment' : 'status, channel, count';
    const withExample = {...edit, yaml: edit.yaml.replace(include, include.replace(certifiedMember,
      '{name: '+certifiedMember+', alias: renamed_'+certifiedMember+'}'))};
    await request('POST',withExample,403,route,'developer');
    await request('PUT',withExample,403,route,'viewer');
    const qualified=view+'.'+member;
    // No SQL text, values or arbitrary identifiers should leave this review.
    await pool.query('UPDATE reports SET query=$1 WHERE id=$2',[
      {sql:`SELECT v."${member}", MEASURE(${view==='sales'?'revenue':'count'}) FROM ${view} v WHERE v.${member} <> 'private_sql_${certifiedMember}'`},
      sql.id,
    ]);
    const measure = view==='sales' ? 'sales.revenue' : 'orders_overview.count';
    const related=view+'.'+certifiedMember;
    const used=await content('Member reference','json',{measures:[measure],filters:[
      {member:qualified,operator:'set'},{member:related,operator:'set'}]});
    const [{id:alert}]=(await pool.query(`INSERT INTO report_alerts(report_id,owner_sub,measure,rule)
      VALUES ($1,'impact',$2,'{"kind":"level","is":"above","line":10}') RETURNING id`,[used.id,measure])).rows;
    const board = async (name,doc,published) => (await pool.query(
      "INSERT INTO dashboards(name,owner_sub,document,draft,published_version) VALUES ($1,'impact',$2,$3,$4) RETURNING id",
      [name,published?doc:null,published?null:doc,published?1:0])).rows[0].id;
    const hidden=await board('Unpublished',{widgets:[{type:'tabs',tabs:[{widgets:[{type:'chart',report:used.uid}]}]}]},false);
    const published=await board('Published',{widgets:[{type:'chart',report:used.uid}]},true);
    await pool.query('INSERT INTO dashboard_items(dashboard_id,report_id) VALUES ($1,$2)',[published,used.id]);
    const control=await board('Draft control',{widgets:[{type:'filter',member:qualified}]},false);
    const live=await board('Published control',{widgets:[{type:'field-switcher',members:[qualified]}]},true);
    const indirect=await board('SQL draft',{widgets:[{type:'tabs',tabs:[{widgets:[
      {type:'chart',report:sql.uid},{type:'chart',report:sql.uid},
    ]}]}]},false);
    await pool.query('INSERT INTO dashboard_items(dashboard_id,report_id) VALUES ($1,$2)',[published,sql.id]);
    // Several reports and controls can explain one dashboard. Each field and
    // each delivery must count once. Nothing from a private schedule is shown.
    await pool.query("UPDATE dashboards SET draft=$1 WHERE id=$2",[
      {widgets:[{type:'filter',member:qualified},{type:'chart',report:used.uid},{type:'chart',report:sql.uid}]},published]);
    const issuer = config.provider.issuer;
    const tracking = async (id, subscriber, state='active', site=issuer) => {
      await pool.query("INSERT INTO schedules(kind,target_id,owner_sub,issuer,form,state,next_run_at) VALUES('delivery',$1,$2,$3,'{}',$4,now()+interval '1 day')",
        [id,subscriber,site,state]);
    };
    for (const [subscriber,state,site] of [
      ['private-active-1','active',issuer],['private-active-2','active',issuer],['private-paused','paused',issuer],
      ['private-old-site','active','old-site'],['private-no-job',null,issuer],['private-mismatch','active',issuer],
    ]) {
      const {rows:[{id}]}=await pool.query("INSERT INTO report_deliveries(report_id,owner_sub,issuer,email,prompt) VALUES ($1,$2,$3,false,'private prompt') RETURNING id",
        [used.id,subscriber,site]);
      if (state) await tracking(id,subscriber==='private-mismatch'?'different':subscriber,state,site);
    }
    const {rows:[dashboardDelivery]}=await pool.query(
      "INSERT INTO report_deliveries(dashboard_id,owner_sub,issuer,email,prompt,dashboard_version,dashboard_view,dashboard_context) VALUES ($1,'private-subscriber',$2,false,'',1,'country=private_view','{}') RETURNING id",
      [published,issuer]);
    await tracking(dashboardDelivery.id,'private-subscriber');
    const preview=async()=>request('POST',edit,200,route,'admin');
    const result=await preview();
    assert.deepEqual(result.removed,[qualified]);
    assert.deepEqual(result.added,[view+'.'+alias]);
    assert.deepEqual(result.previewMembers.filter(m => m.draft !== m.live), [{draft:view+'.'+alias,live:qualified}]);
    assert.ok(result.previewMembers.some(m => m.draft === measure && m.live === measure));
    assert.equal(result.sqlReviewRequired,true);
    assert.equal(result.affectedTruncated,false);
    assert.deepEqual(result.certified,{checked:2,reviewRequired:false,affected:[]});
    assert.deepEqual(result.affected,[
      {kind:'alert',id:alert},
      ...[hidden,published,control,live,indirect].map(id=>({kind:'dashboard',id})),
      {kind:'report',id:used.id},{kind:'sql-review',id:sql.id},
    ]);
    assert.equal(result.affectedNext,null);
    const details = fields => ({
      ['alert:'+alert]:{reportId:used.id,members:fields},
      ['dashboard:'+hidden]:{members:fields,activeDeliveries:0},
      ['dashboard:'+published]:{members:fields,activeDeliveries:1,sqlReportIds:[sql.id],sqlReportCount:1},
      ['dashboard:'+indirect]:{members:[],activeDeliveries:0,sqlReportIds:[sql.id],sqlReportCount:1},
      ['dashboard:'+control]:{members:[qualified],activeDeliveries:0},
      ['dashboard:'+live]:{members:[qualified],activeDeliveries:0},
      ['report:'+used.id]:{members:fields,activeDeliveries:2},
      ['sql-review:'+sql.id]:{members:[],possibleMembers:[qualified],activeDeliveries:0},
    });
    assert.deepEqual(result.affectedDetails,details([qualified]));
    assert.doesNotMatch(JSON.stringify(result),/private[-_ ]|old-site/);
    await request('POST',edit,403,route,'admin',{simulate:'yes'});
    const checkPage = page => {
      assert.deepEqual(Object.keys(page.affectedDetails).sort(),page.affected.map(r=>r.kind+':'+r.id).sort());
      assert.doesNotMatch(JSON.stringify(page.affectedDetails),/private[-_ ]|old-site/);
    };
    for (const after of [null,[],{},'123',{kind:'unknown',id:1},{kind:'dashboard',id:1,extra:1},
      ...[0,-1,1.5,'1',2147483648].map(id=>({kind:'report',id}))]) {
      await request('POST',{...edit,after},400,route,'admin');
    }
    const first = result.affected[0];
    await request('PUT',{...edit,after:first},400,route,'admin');
    await request('POST',{...edit,after:first},403,route,'developer');
    const second = await request('POST',{...edit,after:first},200,route,'admin');
    assert.deepEqual(second.affected,result.affected.slice(1));
    checkPage(second);
    const end = await request('POST',{...edit,after:result.affected.at(-1)},200,route,'admin');
    assert.deepEqual(end.affected,[]);
    assert.deepEqual(end.affectedDetails,{});
    assert.equal(end.affectedNext,null);
    for (const count of [100,101,102,202,203]) {
      const extra = await pool.query(`INSERT INTO reports(name,query_kind,query,owner_sub)
        SELECT 'Boundary '||n,'json',$1::jsonb,'impact-extra' FROM generate_series(1,$2::int) n RETURNING id`,
        [{dimensions:[qualified]},count-result.affected.length]);
      const boundary=await request('POST',withExample,200,route,'admin');
      assert.deepEqual(boundary.certified,certified);
      checkPage(boundary);
      assert.equal(boundary.affected.length,Math.min(count,101));
      assert.equal(boundary.affectedTruncated,count>101);
      assert.equal(boundary.sqlReviewRequired,true);
      const all=[...boundary.affected];
      let page=boundary;
      while (page.affectedTruncated) {
        assert.deepEqual(page.affectedNext,page.affected.at(-1));
        assert.equal(page.affected.length,101);
        assert.ok(all.length<count);
        page=await request('POST',{...withExample,after:page.affectedNext},200,route,'admin');
        assert.equal(page.revision,source.revision);
        assert.deepEqual(page.certified,certified);
        checkPage(page);
        assert.ok(page.affected.length>0);
        all.push(...page.affected);
      }
      assert.equal(page.affectedNext,null);
      assert.deepEqual(all,[...result.affected.slice(0,-1),...extra.rows.map(({id})=>({kind:'report',id})),result.affected.at(-1)]);
      await pool.query("DELETE FROM reports WHERE owner_sub='impact-extra'");
    }
    // Six more saved queries. Complex SQL remains a manual review and
    // overlapping draft and published tiles do not inflate the source count.
    const complex=[];
    for (let i=0; i<6; i++) {
      const item=await content('SQL tile '+i,'sql',{sql:'SELECT * FROM sales JOIN orders_overview ON 1=1 /* private_value */'});
      complex.push(item.id);
      await pool.query('INSERT INTO dashboard_items(dashboard_id,report_id) VALUES ($1,$2)',[published,item.id]);
    }
    const crowded=await preview();
    assert.deepEqual(crowded.affectedDetails['dashboard:'+published], {
      members:[qualified],activeDeliveries:1,sqlReportCount:7,sqlReportIds:[sql.id,...complex.slice(0,4)],
    });
    for (const item of complex) assert.deepEqual(crowded.affectedDetails['sql-review:'+item],{members:[],activeDeliveries:0});
    assert.doesNotMatch(JSON.stringify(crowded),/private[-_ ]|MEASURE\(|SELECT |JOIN orders/);
    await pool.query('DELETE FROM dashboard_items WHERE report_id=ANY($1::int[])',[complex]);
    await pool.query('DELETE FROM reports WHERE id=ANY($1::int[])',[complex]);
    const saved = await request('PUT',withExample,200,route,'admin');
    assert.deepEqual(saved.certified,certified);
    assert.deepEqual(saved.affectedDetails,details([qualified,related].sort()));
    assert.ok(saved.previewMembers.some(m => m.draft === view+'.'+alias && m.live === qualified));
    assert.ok(saved.previewMembers.some(m => m.draft === view+'.renamed_'+certifiedMember && m.live === view+'.'+certifiedMember));
    assert.equal(saved.revision,source.revision+1);
    await request('POST',{...withExample,after:first},409,route,'admin');
    const restored = await request('POST',{yaml:source.original,revision:saved.revision},200,route,'admin');
    assert.deepEqual(restored.certified.affected,[]);
    assert.deepEqual(restored.affectedDetails,{});
    await pool.query("DELETE FROM schedules WHERE owner_sub='different' AND kind='delivery'");
    await pool.query("DELETE FROM dashboards WHERE owner_sub='impact'");
    await pool.query('DELETE FROM reports WHERE id=$1',[used.id]);
  }
  await pool.query("DELETE FROM reports WHERE owner_sub='impact'");
  await modelHistory({pool,request,owner});
  await modelReviews({pool,request,owner});
  console.log('Both view aliases, SQL hints, bounded linked reports, nested drafts, published tiles, controls and paged impact passed.');
  const body={form:{every:'day',time:'09:15',timeZone:'Asia/Dhaka'},email:true,prompt:'What changed?'};
  const run=async()=>{
    const accepted=await request('POST',{},200,path+'/now');
    assert.equal(accepted.requestId,requestedId);
    const queued={requestId:requestedId,status:'queued'};
    assert.deepEqual((await request('GET')).delivery.manual,queued);
    await request('POST',{},409,path+'/now');
    await request('PUT',body,409);
    await recover(pool,boss,handlers);
    assert.deepEqual((await request('GET')).delivery.manual,queued);
    await request('PUT',body,409);
    await tick(pool,boss,handlers);
    await tick(pool,boss,handlers);
    await dispatch(pool,boss,handlers);
  };
  await request('PUT',body);
  await run();
  assert.match(requestedId,/^[a-f0-9-]{36}$/);
  assert.deepEqual(loads,[requestedId]);
  assert.equal((await pool.query('SELECT request_id FROM job_runs WHERE person_sub=$1',[owner])).rows[0].request_id,requestedId);
  assert.equal((await pool.query('SELECT pending_request_id FROM report_deliveries WHERE owner_sub=$1',[owner])).rows[0].pending_request_id,null);
  assert.equal(workerMetrics().attempts_ok_total,1);
  const result=(await request('GET')).delivery;
  assert.equal(result.aiProvider,'deepseek');
  assert.equal(result.lastStatus,'ok');
  assert.deepEqual(result.manual,{requestId:requestedId,status:'ok'});
  assert.equal(result.answer,'Private result');
  assert.equal(mail.length,1);
  assert.equal(mail[0].to,'subscriber@example.test');
  assert.ok(mail[0].text.includes(origin+'/#/reports/'+id));
  assert.ok(!JSON.stringify(mail).includes('Private result'));
  // The list may name the report, but only this owner can fetch the answer
  // through a separate, current access check for the exact run.
  const answersFor = async (role,extra) =>
    (await request('GET',undefined,200,'/inbox',role,extra)).items.filter(item=>item.kind==='report_answer');
  const firstAnswers = await answersFor();
  assert.equal(firstAnswers.length,1);
  const [answerNotice] = firstAnswers;
  assert.deepEqual(answerNotice.object,{kind:'report',id,name:'fixture'});
  assert.ok(!JSON.stringify(answerNotice).includes('Private result'));
  assert.ok(!Object.hasOwn(answerNotice,'detail'));
  const answerPath = '/inbox/'+answerNotice.id+'/answer';
  const readAnswer = (status=200,role,extra)=>request('GET',undefined,status,answerPath,role,extra);
  const unavailableAnswer = async (role,extra) => {
    assert.deepEqual(await readAnswer(404,role,extra),{error:'Not found'});
    for(const item of await answersFor(role,extra)) {
      assert.equal(item.object,null);
      assert.ok(!Object.hasOwn(item,'detail'));
    }
  };
  const answerResult = await readAnswer();
  assert.deepEqual(Object.keys(answerResult).sort(),['answer','answeredAt']);
  assert.equal(answerResult.answer,'Private result');
  assert.ok(Number.isFinite(Date.parse(answerResult.answeredAt)));
  const storedAnswer = (await pool.query(
    "SELECT n.detail,d.answer_run_id,d.id,d.answered_at FROM notices n CROSS JOIN report_deliveries d WHERE n.id=$1 AND d.owner_sub=$2",
    [answerNotice.id,owner])).rows[0];
  assert.deepEqual(storedAnswer.detail,{runId:storedAnswer.answer_run_id,deliveryId:storedAnswer.id});
  assert.equal(typeof storedAnswer.answer_run_id,'number');
  await assert.rejects(pool.query("INSERT INTO notices(person_sub,kind,detail) VALUES ($1,'report_answer',$2)",
    [owner,storedAnswer.detail]),{code:'23505'});
  await assert.rejects(pool.query("INSERT INTO notices(person_sub,kind,detail) VALUES ($1,'report_answer',$2)",
    [owner,{...storedAnswer.detail,runId:1234567,answer:'Private result'}]),{code:'23514'});
  for(const [role,extra] of [['viewer'],['admin'],['developer',{group:'new'}],['developer',{country:'FR'}],
    ['developer',{person:'another'}],['admin',{simulate:'yes'}]]) await unavailableAnswer(role,extra);
  for (const flag of ['CUBEBI_SCHEDULED_AI','CUBEBI_DELIVERIES']) {
    process.env[flag]='false';
    try { await unavailableAnswer(); } finally { process.env[flag]='true'; }
  }
  await pool.query("UPDATE report_deliveries SET answered_at=now()-interval '1 day' WHERE id=$1",[storedAnswer.id]);
  await unavailableAnswer();
  await pool.query("UPDATE report_deliveries SET answered_at=now() WHERE id=$1",[storedAnswer.id]);
  await pool.query("UPDATE schedules SET state='paused' WHERE target_id=$1 AND kind='delivery'",[storedAnswer.id]);
  await unavailableAnswer();
  await pool.query("UPDATE schedules SET state='active' WHERE target_id=$1 AND kind='delivery'",[storedAnswer.id]);
  await pool.query("DELETE FROM content_grants WHERE report_id=$1",[id]);
  await unavailableAnswer();
  await pool.query("INSERT INTO content_grants(report_id,principal_type,principal,level) VALUES ($1,'everyone','','view')",[id]);
  assert.equal((await readAnswer()).answer,'Private result');
  await pool.query('UPDATE reports SET version=version+1 WHERE id=$1',[id]);
  await unavailableAnswer();
  assert.equal((await request('GET')).delivery.answer,null);
  await request('PUT',body);
  await unavailableAnswer();
  // Replacing a schedule cannot reset the per-report immediate run limit.
  await request('POST',{},409,path+'/now');
  // Consecutive fixtures can run in one minute. Give each scheduled occurrence a distinct instant.
  const due=async()=>{
    await pool.query("UPDATE schedules SET next_run_at=date_trunc('milliseconds',now()) WHERE owner_sub=$1",[owner]);
    await tick(pool,boss,handlers);
    await dispatch(pool,boss,handlers);
  };
  await due();
  assert.equal((await request('GET')).delivery.state,'stopped');
  assert.equal(loads.length,2);
  assert.notEqual(loads[1],requestedId);
  assert.equal(workerMetrics().attempts_failed_total,1);
  assert.equal(workerMetrics().attempts_in_flight,0);
  assert.equal((await request('GET')).delivery.answer,null);
  changed=false;
  // A deployment switch cannot transfer an existing approval to the new provider.
  handlers.set('delivery',deliveryHandler(pool,{...process.env,CUBEBI_AI_PROVIDER:'anthropic'}));
  await request('PUT',body);
  await due();
  assert.equal((await request('GET')).delivery.lastStatus,'failed');
  assert.equal(turns,2);
  assert.equal(loads.length,2);
  assert.equal(mail.length,1);
  const assertStopped=async()=>{
    assert.deepEqual((await pool.query(
      "SELECT state,reason FROM schedules WHERE kind='delivery' AND owner_sub=$1",[owner]
    )).rows,[{state:'stopped',reason:'no_access'}]);
  };
  const assertDisabled=async()=>{
    const delivery=(await request('GET')).delivery;
    assert.equal(delivery.lastStatus,'failed');
    assert.equal(delivery.state,'stopped');
    await assertStopped();
    assert.equal(mail.length,1);
  };
  // The second owner read must stop the schedule before saving or sending the answer.
  handlers.set('delivery',deliveryHandler(pool,process.env));
  await request('PUT',body);
  disableDuringSummary=true;
  await due();
  disableDuringSummary=false;
  assert.equal(turns,3);
  await assertDisabled();
  assert.equal((await request('GET')).delivery.answer,null);

  // A temporary directory failure fails only this run.
  enabled=true;
  const emailOnly={...body,prompt:''};
  await request('PUT',emailOnly);
  directoryUnavailable=true;
  await due();
  directoryUnavailable=false;
  const temporary=(await request('GET')).delivery;
  assert.equal(temporary.lastStatus,'failed');
  assert.equal(temporary.state,'active');
  assert.equal(mail.length,1);

  // A disabled owner on the first read needs an explicit save even after re-enabling.
  await request('PUT',emailOnly);
  enabled=false;
  await due();
  await assertDisabled();
  enabled=true;
  await due();
  await assertDisabled();
  await request('PUT',emailOnly);
  await due();
  assert.equal((await request('GET')).delivery.lastStatus,'ok');
  assert.equal(mail.length,2);
  assert.equal(mail[1].to,'subscriber@example.test');

  // Finish two successful prompt-only runs of the same schedule. The older
  // notice must never follow a newer answer, even on the very same report.
  assert.equal((await answersFor()).length,1);
  await request('PUT',{...body,email:false});
  await due();
  const [earlier]=await answersFor();
  assert.ok(earlier.object);
  assert.equal(earlier.object.id,id);
  assert.equal((await request('GET',undefined,200,'/inbox/'+earlier.id+'/answer')).answer,'Private result');
  await due();
  const latestAnswers = await answersFor();
  assert.equal(latestAnswers.length,3);
  assert.equal(latestAnswers[0].object.id,id);
  assert.equal(latestAnswers[1].object,null);
  await request('GET',undefined,404,'/inbox/'+earlier.id+'/answer');
  await pool.query("ALTER TABLE notices ADD CONSTRAINT fixture_summary CHECK (kind<>'report_answer') NOT VALID");
  try { await due(); } finally { await pool.query('ALTER TABLE notices DROP CONSTRAINT fixture_summary'); }
  assert.equal((await request('GET')).delivery.lastStatus,'failed');
  assert.equal((await answersFor()).length,3);
  const beforeLimit = turns;
  const limits = spendLimits(pool);
  configureSpend(pool,{...limits,userDailyUsd:0});
  try { await due(); } finally { configureSpend(pool,limits); }
  assert.equal(turns,beforeLimit);
  assert.equal((await request('GET')).delivery.lastStatus,'failed');
  assert.equal((await answersFor()).length,3);
  assert.deepEqual((await pool.query('SELECT reason FROM model_limits WHERE user_sub=$1',[owner])).rows,[{reason:'day'}]);
  await request('DELETE');
  assert.ok((await answersFor()).every(n=>n.object===null));
  console.log('Private answers, one-day expiry, changed access, disabled AI, budget refusal, replacement and failed notices passed.');

  const { promptConditions } = await import('../tests/operations/prompt-conditions.mjs');
  await promptConditions({pool,owner,request,due,observe,calls:()=>turns,facts,loads,mail,
    manual:async()=>{ await tick(pool,boss,handlers); await dispatch(pool,boss,handlers); }});

  await request('PUT',emailOnly);
  await pool.query('DELETE FROM content_grants WHERE report_id=$1',[id]);
  await due();
  assert.equal(mail.length,2);
  await assertStopped();
  await pool.query('DELETE FROM reports WHERE id=$1',[id]);
  assert.equal((await pool.query('SELECT id FROM schedules WHERE owner_sub=$1',[owner])).rowCount,0);
  // Exercise both sides of the worker handoff. A new report per case keeps
  // the one-minute acceptance throttle intact without editing the audit log.
  for (const queued of [false,true]) for (const outcome of ['expire','cancel','overlap']) {
    const report=(await pool.query(`INSERT INTO reports(name,query,owner_sub)
      VALUES ('manual','{"measures":["sales.revenue"]}',$1) RETURNING id`,[owner])).rows[0].id;
    const route='/reports/'+report+'/delivery';
    await request('PUT',emailOnly,200,route);
    const {requestId}=await request('POST',{},200,route+'/now');
    const before=mail.length;
    const get=async()=> (await request('GET',undefined,200,route)).delivery;
    const identity=await pool.query(`SELECT d.id,s.id AS schedule FROM report_deliveries d
      JOIN schedules s ON s.target_id=d.id AND s.kind='delivery' WHERE report_id=$1`,[report]);
    const {id:target,schedule}=identity.rows[0];
    if (queued) await tick(pool,boss,handlers);
    if (outcome==='cancel') {
      assert.equal((await request('DELETE',undefined,200,route)).cancelled,true);
      assert.equal(await get(),null);
    } else if (outcome==='expire') {
      if (queued) await pool.query("UPDATE job_runs SET planned_for=now()-interval '6 hours 1 second' WHERE request_id=$1",[requestId]);
      else await pool.query("UPDATE report_deliveries SET pending_accepted_at=now()-interval '6 hours 1 second' WHERE id=$1",[target]);
    } else {
      await pool.query(`UPDATE schedules SET next_run_at=date_trunc('minute',now()),
        form=jsonb_set(form,'{time}',to_jsonb(to_char(now() AT TIME ZONE 'UTC','HH24:MI'))),
        updated_at=now() WHERE id=$1`,[schedule]);
    }
    await recover(pool,boss,handlers);
    await tick(pool,boss,handlers);
    await dispatch(pool,boss,handlers);
    const status=outcome==='expire'?'missed':outcome==='cancel'?'refused':'ok';
    const history=await pool.query('SELECT status FROM job_runs WHERE request_id=$1',[requestId]);
    assert.deepEqual(history.rows,[{status}]);
    assert.equal(mail.length,before+Number(outcome==='overlap'));
    if(outcome!=='cancel') assert.deepEqual((await get()).manual,{requestId,status});
    if(outcome==='overlap') {
      const skipped=await pool.query("SELECT reason FROM job_runs WHERE schedule_id=$1 AND trigger='schedule'",[schedule]);
      assert.deepEqual(skipped.rows,[{reason:'still_running'}]);
    }
    await pool.query('DELETE FROM reports WHERE id=$1',[report]);
  }
  // Dashboard deliveries use the same queue and owner quota. No data query,
  // provider, renderer or mail submission belongs to an Inbox link.
  const beforeDashboard = [turns, loads.length, mail.length];
  const dashboard = (await pool.query(
    "INSERT INTO dashboards(name,owner_sub) VALUES('Regional sales','creator') RETURNING id,updated_at")).rows[0];
  const dashboardPath = '/dashboards/'+dashboard.id+'/delivery';
  const dashboardNow = dashboardPath+'/now';
  const boardId = [dashboard.id];
  const grant = () => pool.query(
    "INSERT INTO content_grants(dashboard_id,principal_type,principal,level) VALUES ($1,'everyone','','view')",boardId);
  const revoke = () => pool.query('DELETE FROM content_grants WHERE dashboard_id=$1',boardId);
  const boardRequest = (method, payload, status=200, role, extra) =>
    request(method,payload,status,dashboardPath,role,extra);
  const saved = async (role, extra) => (await boardRequest('GET',undefined,200,role,extra)).delivery;
  const inbox = async (role, extra) =>
    (await request('GET',undefined,200,'/inbox',role,extra)).items.filter(item=>item.kind==='dashboard_ready');
  const unavailable = async (role,extra) => {
    const items = await inbox(role,extra);
    assert.ok(items.length);
    for (const item of items) {
      assert.equal(item.object,null);
      assert.ok(!Object.hasOwn(item,'detail'));
    }
  };
  const dashboardForm = { form:body.form, view:'range=last%2090%20days', updatedAt:dashboard.updated_at.toISOString() };
  await boardRequest('PUT',dashboardForm,403);
  await grant();
  assert.equal(await saved(),null);
  for (const change of [{email:1},{email:'true'},{email:null},{to:'someone@example.test'},{prompt:'Explain'},{recipients:['other']},{view:'#next'},{view:null},{view:'x'.repeat(8001)}])
    await boardRequest('PUT',{...dashboardForm,...change},400);
  await boardRequest('PUT',{...dashboardForm,updatedAt:'old'},409);
  await boardRequest('PUT',dashboardForm,409,'admin',{simulate:'yes'});
  for (const form of [
    {every:'hour',minute:0,timeZone:body.form.timeZone},
    {...body.form,every:'week',days:[]},
    {...body.form,every:'week',days:[1,1]},
    {...body.form,every:'week',days:[5,1]},
    {...body.form,every:'month',day:32},
  ]) await boardRequest('PUT',{...dashboardForm,form},400);
  assert.equal(await saved(),null);
  for (const form of [{...body.form,every:'week',days:[1,5]},{...body.form,every:'month',day:31}]) {
    await boardRequest('PUT',{...dashboardForm,form});
    assert.deepEqual((await saved()).form,form);
  }
  await boardRequest('PUT',dashboardForm);
  assert.equal((await saved()).email,false);
  assert.equal((await saved()).view,dashboardForm.view);
  assert.equal((await saved()).current,true);
  assert.equal(await saved('admin',{person:'other'}),null);
  assert.equal((await saved('viewer')).view,null);
  assert.equal((await saved('viewer')).current,false);
  await request('POST',{},409,dashboardNow,'viewer');
  await request('POST',{email:true},400,dashboardNow);
  const manual = await request('POST',{},200,dashboardNow);
  await boardRequest('PUT',dashboardForm,409);
  await recover(pool,boss,handlers);
  await tick(pool,boss,handlers);
  await dispatch(pool,boss,handlers);
  assert.deepEqual((await saved()).manual,{requestId:manual.requestId,status:'ok'});
  const notices = await inbox();
  assert.equal(notices.length,1);
  assert.deepEqual(notices[0].object,{kind:'dashboard',id:dashboard.id,name:'Regional sales'});
  assert.deepEqual(notices[0].detail,{view:dashboardForm.view});
  const notice = (await pool.query("SELECT detail FROM notices WHERE id=$1",[notices[0].id])).rows[0].detail;
  assert.deepEqual(Object.keys(notice).sort(),['deliveryId','runId']);
  assert.deepEqual(await inbox('admin',{person:'other'}),[]);
  assert.deepEqual(await inbox('admin',{simulate:'yes'}),[]);
  await unavailable('viewer');
  await unavailable('developer',{country:'France'});
  await unavailable('developer',{group:'finance'});
  await assert.rejects(pool.query("INSERT INTO notices(person_sub,kind,detail) VALUES($1,'dashboard_ready',$2)",
    [owner,notice]),{code:'23505'});
  await assert.rejects(pool.query("INSERT INTO notices(person_sub,kind,detail) VALUES($1,'dashboard_ready',$2)",
    [owner,{...notice,view:dashboardForm.view}]),{code:'23514'});
  await assert.rejects(pool.query("UPDATE report_deliveries SET email=true WHERE dashboard_id=$1",boardId),{code:'23514'});
  await files.verify({server,dashboard,noticeId:notices[0].id,view:dashboardForm.view,revoke,grant});
  // A fresh scheduled run gets a second link. An access loss removes both
  // views and the next run stops, even after a previous successful manual run.
  await due();
  assert.equal((await inbox()).length,2);
  await revoke();
  await unavailable();
  await due();
  await assertStopped();
  await grant();
  await unavailable();
  await boardRequest('PUT',{...dashboardForm,view:''});
  assert.equal((await saved()).view,'');
  await unavailable();
  await request('POST',{},409,dashboardNow);
  changed=true;
  await due();
  changed=false;
  await assertStopped();
  await boardRequest('PUT',dashboardForm);
  enabled=false;
  await due();
  enabled=true;
  await assertStopped();
  await boardRequest('PUT',dashboardForm);
  // A failed Inbox insertion cannot leave a successful run or leak controls.
  await pool.query("ALTER TABLE notices ADD CONSTRAINT fixture_mailbox CHECK (kind<>'dashboard_ready') NOT VALID");
  try { await due(); } finally { await pool.query('ALTER TABLE notices DROP CONSTRAINT fixture_mailbox'); }
  assert.equal((await saved()).lastStatus,'failed');
  await unavailable();
  await boardRequest('PUT',dashboardForm,200,'viewer');
  changed=true;
  await due();
  assert.equal((await saved('viewer')).lastStatus,'ok');
  assert.equal((await inbox('viewer'))[0].detail.view,dashboardForm.view);
  await pool.query("UPDATE dashboards SET name='Updated region', updated_at=now() WHERE id=$1",boardId);
  assert.equal((await saved('viewer')).current,false);
  await unavailable('viewer');
  await due();
  await assertStopped();
  changed=false;
  await boardRequest('PUT',dashboardForm,409);
  process.env.CUBEBI_DELIVERIES='false';
  assert.equal((await boardRequest('GET')).enabled,false);
  await boardRequest('PUT',dashboardForm,409);
  await boardRequest('DELETE');
  process.env.CUBEBI_DELIVERIES='true';
  assert.equal(await saved(),null);
  assert.deepEqual((await pool.query(`SELECT DISTINCT object_type,detail FROM audit_log
    WHERE actor_sub=$1 AND action LIKE 'dashboard.delivery.%'`,[owner])).rows,[{object_type:'dashboard',detail:{}}]);
  const fresh = (await pool.query("SELECT updated_at FROM dashboards WHERE id=$1",boardId)).rows[0];
  // Reminder mail never contains the title, a dashboard URL, a filter or data.
  assert.deepEqual([turns,loads.length,mail.length],beforeDashboard);
  const updated = {...dashboardForm,updatedAt:fresh.updated_at.toISOString()};
  const remind = {...updated,email:true};
  process.env.CUBEBI_MAIL_ENABLED='false';
  assert.equal((await boardRequest('GET')).emailEnabled,false);
  await boardRequest('PUT',remind,409);
  process.env.CUBEBI_MAIL_ENABLED='true';
  await boardRequest('PUT',remind);
  await boardRequest('PUT',updated,409); // A client missing the setting cannot silently disable it.
  assert.equal((await saved()).email,true);
  const beforeReminder = mail.length;
  await due();
  assert.equal((await saved()).lastStatus,'ok');
  assert.deepEqual((await inbox())[0].detail,{view:updated.view});
  assert.deepEqual(mail.slice(beforeReminder),[{
    from:process.env.CUBEBI_SMTP_FROM,to:'subscriber@example.test',subject:'Check your CubeBI Inbox',
    text:'Sign in to CubeBI to check your Inbox.\n\n'+origin+'/#/inbox',disableUrlAccess:true,disableFileAccess:true
  }]);
  verified=false;
  await due();
  verified=true;
  assert.equal((await saved()).lastStatus,'failed');
  process.env.CUBEBI_MAIL_ENABLED='false';
  await boardRequest('PUT',remind,409);
  await request('POST',{},409,dashboardNow);
  await due();
  assert.equal((await saved()).lastStatus,'failed');
  await boardRequest('PUT',{...updated,email:false});
  assert.equal((await saved()).email,false);
  await due();
  assert.equal((await saved()).lastStatus,'ok');
  process.env.CUBEBI_MAIL_ENABLED='true';
  await boardRequest('PUT',remind);
  await revoke();
  await due();
  await grant();
  await assertStopped();
  await boardRequest('PUT',remind);
  changed=true;
  await due();
  changed=false;
  await assertStopped();
  await boardRequest('PUT',remind);
  enabled=false;
  await due();
  enabled=true;
  await assertStopped();
  assert.equal(mail.length,beforeReminder+1);
  // A relay failure must not be retried. A changed directory identity after
  // submission must stop publication of the corresponding dashboard link.
  const relay = nodemailer.createTransport;
  let submissions = 0;
  try {
    await boardRequest('PUT',remind);
    const countLinks = async () => Number((await pool.query(
      "SELECT count(*) FROM notices WHERE kind='dashboard_ready' AND person_sub=$1",[owner])).rows[0].count);
    const beforeLinks = await countLinks();
    nodemailer.createTransport=()=>({sendMail:async ()=>{
      submissions++;
      throw new Error('Refused by fixture');
    },close(){}});
    await due();
    await recover(pool,boss,handlers);
    await dispatch(pool,boss,handlers);
    assert.equal((await saved()).lastStatus,'failed');
    assert.equal(submissions,1);
    assert.equal(await countLinks(),beforeLinks);
    nodemailer.createTransport=()=>({sendMail:async ()=>{
      submissions++;
      changed=true;
    },close(){}});
    await due();
    await assertStopped();
    assert.equal(submissions,2);
    assert.equal(await countLinks(),beforeLinks);
  } finally {
    changed=false;
    nodemailer.createTransport=relay;
  }
  console.log('Only an opted-in owner with current access and a verified address received a generic Inbox reminder.');
  await pool.query('DELETE FROM dashboards WHERE id=$1',boardId);
  assert.equal((await pool.query('SELECT id FROM schedules WHERE owner_sub=$1',[owner])).rowCount,0);
  await unavailable();
  assert.deepEqual([turns,loads.length,mail.length - 1],beforeDashboard);
  console.log('Private dashboard links, current controls, manual and daily runs, access loss, failures and cleanup passed.');
  const beforeChat = [loads.length,mail.length];
  await chatSchedule({
    pool,request,owner,due,questions,config,
    run: async () => {
      await tick(pool,boss,handlers);
      await dispatch(pool,boss,handlers);
    },
    deny: value => { changed=value; },
    revokeDuring: value => { disableDuringSummary=value; enabled=true; },
    budget: value => configureSpend(pool,value ? limits : {...limits,userDailyUsd:0}),
  });
  assert.deepEqual([loads.length,mail.length],beforeChat);
  await dashboardSummaryTest({
    pool,owner,request,due,summaries,mail,
    during: (action,tool=false) => { afterSummary={action,tool}; },
    run: async () => {
      await tick(pool,boss,handlers);
      await dispatch(pool,boss,handlers);
    },
  });
  await dashboardReaders({
    pool,owner,request,due,mail,summaries,loads,issuer:config.provider.issuer,
    changeRole:value=>{changed=value;},
    run:async()=>{await tick(pool,boss,handlers);await dispatch(pool,boss,handlers);},
  });
  await dashboardAttachments({
    pool,owner,request,due,mail,loads,
    renderer: (paths) => handlers.set('delivery',deliveryHandler(pool,process.env,
      (db,cube,file,signal,confirm)=>renderDashboard(db,cube,file,signal,confirm,paths))),
    address: value => { address=value; },
    changeRole: value => { changed=value; },
    verified: value => { verified=value; },
    active: value => { enabled=value; },
    run: async () => { await tick(pool,boss,handlers); await dispatch(pool,boss,handlers); },
  });
  console.log('Standalone model revisions, schedule, mail, AI and revoked access passed.');
}finally{
  server.close();
  files.close();
  await boss.stop();
  await pool.end();
}
