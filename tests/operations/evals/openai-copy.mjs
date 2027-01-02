// Runs inside the disposable, networkless Node container. The real Chat
// routes handle thread creation, authorization, tool results and accounting.
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createRequire } from 'node:module';
import { createHash, randomBytes } from 'node:crypto';
import { createInterface } from 'node:readline';
import { setTimeout as pause } from 'node:timers/promises';
import { loadSet } from '../../evals/lib/questions.mjs';
import { createAsk } from '../../evals/lib/chat.mjs';
import { grade } from '../../evals/lib/grade.mjs';
import { adjudicate, OPENAI_MODEL, OPENAI_JUDGE } from '../../evals/lib/judge.mjs';
import { baselineCoverage } from './acceptance.mjs';
import { checkTruth } from './truth.mjs';
import { checkWindow } from './window.mjs';
import { clientFor } from '../../../agent/dist/src/provider.js';
import { loadAgentConfig } from '../../../agent/dist/src/config.js';
import { createServer } from '../../../agent/dist/src/server.js';
import { createTurn } from '../../../agent/dist/src/turn.js';
import { cubeTokenPayload, signCubeToken } from '../../../platform/dist/cubeIdentity.js';
import { configureSpend } from '../../../platform/dist/spend.js';
import { requirePermission, ROUTE_TABLE } from '../../../platform/dist/permissions.js';
import { registerThreads } from '../../../platform/dist/routes/threads.js';
import { finalErrorHandler } from '../../../platform/dist/errors.js';

const require = createRequire(new URL('../../../platform/package.json',import.meta.url));
const express = require('express');
const pg = require('pg');
const {questions,personas} = loadSet(new URL('../../../',import.meta.url));
const {APP_DB_URL, CUBEJS_API_SECRET, CUBEBI_EVAL_REVISION} = process.env;
const lines = createInterface({input:process.stdin});
const replies = new Map();
let next = 0;
const send = msg => process.stdout.write(JSON.stringify(msg)+'\n');
const {mode} = JSON.parse((await once(lines,'line'))[0]);
lines.on('line', line => {
  const {id,data,error} = JSON.parse(line);
  const reply = replies.get(id);
  replies.delete(id);
  if (error) reply.reject(Error('Provider unavailable'));
  else reply.resolve(data);
});
lines.on('close', () => { for (const reply of replies.values()) reply.reject(Error('Connection closed')); });
function model(body) {
  assert.ok(mode === '--smoke' || mode === '--pay');
  return new Promise((resolve,reject) => {
    replies.set(++next,{resolve,reject});
    send({id:next,body});
  });
}
const network = globalThis.fetch;
const pool = new pg.Pool({connectionString: APP_DB_URL,max:12});
const channel = randomBytes(32).toString('hex');
const app = express();
app.use(express.json());
app.use((req,res,next) => {
  const id = req.headers.persona;
  const p = personas.get(id);
  if (!p) return res.sendStatus(403);
  res.locals.session = { userSub:'fixture-'+id, username:id, viewAs:null,
    claims:{roles:[p.role],groups:p.groups,country:p.country} };
  next();
});
app.use(requirePermission(ROUTE_TABLE,()=>{}));
configureSpend(pool,{userDailyUsd:100,globalMonthlyUsd:100,invalid:false});
registerThreads(app,pool,{aiProvider:'openai',aiAgentSecret:channel,cubeApiSecret:CUBEJS_API_SECRET,aiMaxRows:100});
app.use(finalErrorHandler);
const settings = loadAgentConfig('/sample/agents');
assert.equal(settings.state,'ready');
const client = clientFor({CUBEBI_AI_PROVIDER:'openai',OPENAI_API_KEY:'synthetic'},async (url,init) => {
  assert.equal(String(url),'https://api.openai.com/v1/responses');
  assert.equal(init.redirect,'error');
  return Response.json(await model(JSON.parse(init.body)));
});
const turn = createTurn(client,settings);
// Emit only fixed failure categories. Never print model text, tool arguments,
// raw errors or the short-lived identity used by a trial.
const agent = createServer(channel,async()=>{throw Error();},async (body,signal,sendFrame)=>{
  try {
    await turn(body,signal,event=>{
      if (event.t==='error') console.error('Agent rejected the turn:',event.code);
      sendFrame(event);
    });
  } catch (error) {
    const category = ['Invalid model usage','Unexpected model response','Invalid model output',
      'Incomplete model output','Invalid model text','Unsupported model output','Missing model output',
      'Model request failed','Model request aborted','Incomplete model response',
      'Incomplete model response: truncated','Incomplete model response: refused'].find(s=>error?.message===s);
    console.error('Agent failure:',category ?? 'other');
    throw error;
  }
},undefined,'openai');
const server = app.listen(0,'127.0.0.1');
agent.listen(0,'127.0.0.1');
await Promise.all([once(server,'listening'),once(agent,'listening')]);
const base = 'http://127.0.0.1:'+server.address().port;
globalThis.fetch = (url,init) => {
  if (String(url)==='http://agent:8080/turn') {
    return network('http://127.0.0.1:'+agent.address().port+'/turn',init).then(response=>{
      if (!response.ok) console.error('Agent HTTP status',response.status);
      return response;
    });
  }
  assert.equal(new URL(url).origin,'http://cube:4000');
  return network(url,init);
};
const loads = new Map();
async function load(id, query) {
  const key = JSON.stringify([id,query]);
  if (loads.has(key)) return loads.get(key);
  const persona = personas.get(id);
  const token = signCubeToken(CUBEJS_API_SECRET,cubeTokenPayload('fixture-'+id,persona,persona.role,Math.floor(Date.now()/1000)));
  const signal = AbortSignal.timeout(100000);
  for (;;) {
    const res = await network('http://127.0.0.1:4000/cubejs-api/v1/load?query='+encodeURIComponent(JSON.stringify(query)),
      {headers:{Authorization:token},redirect:'error',signal});
    const data = await res.json();
    if (/Continue wait|No pre-aggregation partitions were built yet/.test(data.error)) { await pause(400); continue; }
    assert.ok(res.ok && Array.isArray(data.data));
    const result = {rows:data.data};
    loads.set(key,result);
    return result;
  }
}
async function preflight() {
  for (let i=0; i<80; i++) {
    const res = await network('http://127.0.0.1:4000/readyz',{signal:AbortSignal.timeout(2000)}).catch(()=>null);
    if (res?.ok) break;
    await pause(500);
  }
  const truths = new Map();
  for (const q of questions) {
    const results = q.truth ? {
      persona:await load(q.persona,q.truth),
      unrestricted:await load('developer-finance-everywhere',q.truth),
      ...(q.seen_by && {seen_by:await load(q.seen_by,q.truth)}),
    } : {};
    checkTruth(q,results,personas.get(q.persona));
    truths.set(q.id,results);
  }
  console.error('Verified',questions.length,'questions,',personas.size,'personas and',loads.size,'scoped reference loads.');
  return truths;
}

async function trial(question,repetition,results) {
  const started = Date.now();
  let frames, thread;
  const ask = createAsk({provider:'openai',request:async (persona,path,init) => {
    const response = await network(base+path,{...init,headers:{...init.headers,persona},redirect:'error',
      signal:AbortSignal.timeout(245000)});
    const body = await response.text();
    if (path === '/api/threads') thread = JSON.parse(body).id;
    else frames = body.trim().split('\n').map(line=>JSON.parse(line));
    return new Response(body,{status:response.status});
  }});
  const {id,expect} = question;
  const answer = await ask({persona:question.persona,question:question.question});
  const end = frames?.at(-1);
  if (answer.error || end?.outcome !== 'done') {
    console.error('Incomplete Chat response',question.id,repetition,end?.outcome,end?.code);
    throw Error('Chat did not finish');
  }
  const usage = end.usage;
  assert.deepEqual(usage.models,[OPENAI_MODEL]);
  const calls = (await pool.query('SELECT * FROM model_calls WHERE thread_id=$1',[thread])).rows;
  assert.ok(calls.length > 0 && calls.length <= 4 && usage.llmCalls === calls.length);
  const sum = field => calls.reduce((n,row) => n+row[field],0);
  for (const row of calls) {
    assert.ok(row.status === 'completed' && row.model === OPENAI_MODEL && row.attempts.length === 1 &&
      row.cache_write_tokens === 0 && row.cost_usd === ((row.input_tokens*750+row.cache_read_tokens*75+row.output_tokens*4500)/1e9).toFixed(9));
  }
  assert.equal(usage.inputTokens,sum('input_tokens'));
  assert.equal(usage.cacheReadTokens,sum('cache_read_tokens'));
  assert.equal(usage.outputTokens,sum('output_tokens'));
  const received = Date.now();
  const latencyMs = received-started;
  let review;
  const exact = grade(question,results,answer);
  const run = {id,expect,repetition,latencyMs,exact:exact.verdict,verdict:exact.verdict};
  if (expect === 'answer') {
    const queries = frames.filter(f=>f.t==='result' && f.name==='query' && !f.isError && Array.isArray(f.result?.rows));
    if (queries.length === 1) assert.deepEqual(answer.shown?.rows, queries[0].result.rows);
    const match = queries.length === 1 && queries[0].result.truncated === false && checkWindow(queries[0].input.sql,question.truth.timeDimensions,started,received);
    run.strictDateMatch = match === 'match';
    if (!run.strictDateMatch) run.verdict = 'fail';
    if (run.verdict !== 'pass') console.error('Numerical miss',id,repetition,run.exact,match);
  } else {
    run.verdict = await adjudicate({question,results,answer,exact,model:OPENAI_MODEL,judgeModel:OPENAI_JUDGE,
      judge:async request => {
        const tool = request.tools[0];
        const response = await model({model:OPENAI_JUDGE, store:false,service_tier:'default',
          reasoning:{effort:'none'},instructions:request.system,input:request.messages[0].content[0].text,
          max_output_tokens:request.max_tokens, parallel_tool_calls:false,
          tools:[{type:'function',name:tool.name,description:tool.description,parameters:tool.input_schema,strict:true}],
          tool_choice:{type:'function',name:tool.name}});
        const [call] = response.output;
        assert.ok(response.status === 'completed' && response.output.length === 1 &&
          call.type === 'function_call' && call.status === 'completed' && call.name === 'verdict' && response.id);
        run.judgeCallId = createHash('sha256').update(response.id).digest('hex');
        run.judgeModel = response.model;
        review = JSON.parse(call.arguments);
        return {model:response.model,stop_reason:'tool_use',content:[{type:'tool_use',name:call.name,input:review}]};
      }});
    if (run.verdict !== 'pass') console.error('Review miss',id,repetition,run.exact,run.verdict);
  }
  send({evidence:{run,started,received,answer,review,exact,usage,results,
    queries:frames.filter(f=>f.t==='result' && f.name==='query').map(f=>({sql:f.input.sql,result:f.result,isError:f.isError}))}});
  return run;
}

try {
  const truths = await preflight();
  const report = {sourceId:process.env.CUBEBI_EVAL_SOURCES,seed:'2026-12-02',started:new Date().toISOString(),revision:CUBEBI_EVAL_REVISION,mode:mode==='--pay'?'live':mode.slice(2),model:OPENAI_MODEL,
    judge:OPENAI_JUDGE,questions:questions.length,personas:personas.size,loads:loads.size,runs:[]};
  if (mode !== '--preflight') {
    const tasks = mode === '--smoke' ? [...new Set(questions.map(q=>q.expect))].map(kind =>
      [questions.find(q=>q.expect===kind),0]) : questions.flatMap(q=>[0,1,2].map(i=>[q,i]));
    for (let i=0; i<tasks.length; i+=4) {
      const batch = await Promise.allSettled(tasks.slice(i,i+4).map(([q,j])=>trial(q,j,truths.get(q.id))));
      if (batch.some(r=>r.status==='rejected')) throw Error('Incomplete trial batch');
      report.runs.push(...batch.map(r=>r.value));
      console.error('Scored',report.runs.length,'of',tasks.length);
    }
    report.coverage = baselineCoverage(report);
  }
  report.ended = new Date().toISOString();
  send({report});
} finally {
  server.close();
  agent.close();
  await pool.end();
  lines.close();
  process.stdin.unref();
}
