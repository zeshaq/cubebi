// Disposable PostgreSQL (test-worker.sh): one pending call per user; a
// colliding beginCall is refused with HTTP 429 before any row is written.
import assert from 'node:assert/strict';
import { once } from 'node:events';
import express from 'express';
import pg from 'pg';
import { configureSpend } from './dist/spend.js';
import { beginCall, parseUsage } from './dist/modelUsage.js';
import { registerAi } from './dist/routes/ai.js';
import { requirePermission, ROUTE_TABLE } from './dist/permissions.js';
import { finalErrorHandler } from './dist/errors.js';

const pool = new pg.Pool({ connectionString: process.env.APP_DB_URL });
const app = express();
app.use(express.json());
app.use((req, res, next) => {
  res.locals.session = { userSub: req.headers.user, username: 'fixture',
    claims: { roles: ['admin'], groups: [], country: null }, viewAs: null };
  next();
});
app.use(requirePermission(ROUTE_TABLE, () => {}));
registerAi(app, pool, { aiAgentSecret: 'fixture', cubeApiSecret: 'fixture' });
app.use(finalErrorHandler);
const server = app.listen(0, '127.0.0.1');
try {
  await once(server, 'listening');
  const limits = (userDailyUsd, globalMonthlyUsd) => configureSpend(pool, {userDailyUsd,globalMonthlyUsd,invalid:false});
  limits(4, 25);
  const call = (user='ai-spend') => beginCall(pool, user, null, 'chat', 100);
  const results = await Promise.allSettled(Array.from({length:20}, () => call()));
  const winners = results.filter(r => r.status === 'fulfilled');
  assert.equal(winners.length, 3);
  assert.ok(results.filter(r => r.status === 'rejected').every(r => r.reason.status === 429));
  const rows = await pool.query("SELECT * FROM model_calls WHERE user_sub='ai-spend'");
  assert.equal(rows.rowCount, 3);
  const usage = model => parseUsage({durationMs:10,stopReason:'end_turn',attempts:[
    {model,inputTokens:3,outputTokens:5,cacheReadTokens:7,cacheWriteTokens:1,hourWriteTokens:0}
  ]});
  await winners[0].value(usage('claude-unknown'), true);
  await winners[1].value(null, false);
  await assert.rejects(call(), {status:429});
  await winners[2].value(usage('claude-opus-5-5'), true);
  await call();
  limits(4, 4);
  await assert.rejects(call('another'), {status:429});
  const answer = await fetch('http://127.0.0.1:'+server.address().port+'/api/admin/ai/usage', {headers:{user:'admin'}});
  assert.equal(answer.status, 200);
  const {items} = await answer.json();
  const first = items.find(row => row.user === 'ai-spend');
  assert.equal(+first.daily, 18);
  assert.equal(+first.unknown, 3);
  assert.equal(+first.read, 14);
  assert.ok(+first.cost > 0);
  assert.equal(+items.find(row => row.user === 'another').monthly, 1);
  await pool.query("UPDATE model_calls SET started_at=started_at-interval '1 day' WHERE user_sub='ai-spend'");
  limits(4, 25);
  await call();
  limits(0,25);
  await assert.rejects(call('another'),{status:429});
  console.log('AI spending smoke passed');
} finally {
  server.close();
  await pool.end();
}
