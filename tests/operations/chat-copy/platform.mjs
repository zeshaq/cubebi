// Run in a *second* Node process on a disposable standalone platform.
// Inject only synthetic sessions here. The deployed service stays AI-off.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import express from 'express';
import pg from 'pg';
import { loadConfig } from './dist/config.js';
import { registerThreads } from './dist/routes/threads.js';
import { requirePermission, ROUTE_TABLE } from './dist/permissions.js';
import { finalErrorHandler } from './dist/errors.js';
import { configureSpend } from './dist/spend.js';

const { CUBEBI_TEST_PORT: port, CUBEBI_TEST_CHANNEL: channel } = process.env;
assert.ok(/^[1-9][0-9]{3,4}$/.test(port) && Number(port) <= 65535);
assert.ok(/^[0-9a-f]{64}$/.test(channel));
assert.notEqual(process.env.AI_ENABLED, 'true');
const config = loadConfig({ ...process.env, AI_ENABLED:'true', AI_AGENT_SECRET:channel, CUBEBI_AI_PROVIDER:'deepseek' });
assert.ok(!config.governed && !config.provider.external && config.aiAgentSecret);
const pool = new pg.Pool({ connectionString:process.env.APP_DB_URL, max:4, query_timeout:15000 });
configureSpend(pool, { userDailyUsd:2, globalMonthlyUsd:25, invalid:false });
const actors = {
  limited: ['developer', [], 'Germany'],
  finance: ['developer', ['finance'], 'Germany'],
  other: ['developer', [], 'France'],
  empty: ['developer', [], null],
  viewer: ['viewer', [], 'Germany'],
};
const prefix = 'apitest-verify-chat-' + randomUUID() + '-';
const app = express();
app.use(express.json());
app.use((req, res, next) => {
  const persona = req.headers.persona;
  if (!Object.hasOwn(actors, persona)) return res.sendStatus(400);
  const [role, groups, country] = actors[persona];
  res.locals.session = { userSub:prefix + persona, username:'fixture', viewAs:null, claims:{ roles:[role], groups, country } };
  next();
});
app.use(requirePermission(ROUTE_TABLE, () => {}));
registerThreads(app, pool, config);
app.use(finalErrorHandler);
const server = app.listen(0, '127.0.0.1');
const send = globalThis.fetch;
let turns = 0;
globalThis.fetch = async (url, init) => {
  if (url !== 'http://agent:8080/turn' || init?.method !== 'POST' || init.redirect !== 'error')
    throw Error('Unexpected test dispatch');
  turns++;
  return send('http://127.0.0.1:' + port + '/turn', init);
};
let stage = 'startup';
try {
  await once(server,'listening');
  const base = 'http://127.0.0.1:' + server.address().port + '/api';
  const request = async (persona, path, status, body, provider='deepseek') => {
    const method = body ? 'POST' : 'GET';
    const response = await send(base + path, {
      method, headers: { persona, 'content-type':'application/json', 'x-cubebi-ai-provider':provider },
      body: JSON.stringify(body), redirect:'error', signal:AbortSignal.timeout(50000),
    });
    assert.equal(response.status, status);
    return response;
  };
  const text = 'What are my revenue and cost by country?';
  const results = {};
  for (const persona of Object.keys(actors)) {
    stage = persona + ' status';
    const status = await (await request(persona,'/chat/status',200)).json();
    assert.equal(status.enabled, true);
    assert.equal(status.aiProvider,'deepseek');
    stage = persona + ' create';
    const { id } = await (await request(persona,'/threads',201,{title:'Governed sample'})).json();
    const path = '/threads/' + id + '/run';
    const start = turns;
    stage = persona + ' refused requests';
    await request(persona === 'viewer' ? 'other' : 'viewer',path,404,{text});
    await request(persona,path,409,{text},'anthropic');
    assert.equal(turns, start);
    stage = persona + ' answer';
    const wire = await (await request(persona,path,200,{text})).text();
    assert.ok(!wire.includes(channel) && !wire.includes('cubeToken'));
    const events = wire.trim().split('\n').map(line => JSON.parse(line));
    assert.equal(events.at(-1).outcome, 'done');
    const messages = events.filter(e => e.t === 'message');
    const tools = events.filter(e => e.t === 'result');
    assert.equal(messages.length, 1);
    const answer = messages[0].content;
    stage = persona + ' role and tool';
    if (persona === 'viewer') {
      assert.equal(turns - start, 1);
      assert.equal(tools.length, 0);
      assert.equal(answer, 'Query tool unavailable.');
      continue;
    }
    assert.equal(turns - start, 2);
    assert.equal(tools.length, 1);
    assert.equal(tools[0].toolCall.name,'query');
    const { rows, truncated } = JSON.parse(tools[0].toolCall.result);
    assert.equal(truncated, false);
    stage = persona + ' governed rows';
    if (persona === 'empty') {
      assert.deepEqual(rows, []);
      assert.equal(answer, 'No visible countries.');
      continue;
    }
    assert.equal(rows.length, 1);
    const row = rows[0];
    assert.equal(row.country, actors[persona][2]);
    assert.ok(Number(row.revenue) > 0);
    if (persona === 'finance') assert.ok(Number(row.cost) > 0);
    else assert.equal(row.cost, null);
    assert.equal(answer, `${row.country}: revenue ${row.revenue}, cost ${row.cost ?? 'hidden'}.`);
    results[persona] = row;
  }
  stage = 'matching totals';
  assert.equal(results.finance.revenue, results.limited.revenue);
  assert.notEqual(results.other.revenue, results.limited.revenue);
  console.log('Enabled Chat passed on sample Cube data for five synthetic identities, with a scripted model.');
} catch {
  // Keep raw bodies, tool rows and generated secrets out of operator logs.
  console.error('Copy Chat verification failed at ' + stage);
  process.exitCode = 1;
} finally {
  globalThis.fetch = send;
  server.close();
  await pool.end();
}
