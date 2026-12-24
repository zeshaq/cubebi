// Disposable PostgreSQL. A 5-minute cache write, then a cache read.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import express from 'express';
import pg from 'pg';
import { configureSpend } from './dist/spend.js';
import { beginCall, parseUsage } from './dist/modelUsage.js';
import { registerAi } from './dist/routes/ai.js';
import { requirePermission, ROUTE_TABLE } from './dist/permissions.js';
import { finalErrorHandler } from './dist/errors.js';

const user = `cache-usage-${randomUUID()}`;
const pool = new pg.Pool({ connectionString: process.env.APP_DB_URL });
const app = express();
app.use(express.json());
app.use((req, res, next) => {
  res.locals.session = { userSub: req.headers.user, username: 'fixture',
    claims: { roles: ['admin'], groups: [], country: null }, viewAs: null };
  next();
});
app.use(requirePermission(ROUTE_TABLE, () => {}));
registerAi(app, pool, {});
app.use(finalErrorHandler);
const server = app.listen(0, '127.0.0.1');
try {
  await once(server, 'listening');
  configureSpend(pool, { userDailyUsd: 4, globalMonthlyUsd: 25, invalid: false });
  const usage = (cacheReadTokens, cacheWriteTokens) => parseUsage({ durationMs: 10, stopReason: 'end_turn', attempts: [
    { model: 'claude-opus-5-5', inputTokens: 10, outputTokens: 5, cacheReadTokens, cacheWriteTokens, hourWriteTokens: 0 }]});
  const write = usage(0, 1000);
  const read = usage(1000, 0);
  assert.equal(write.write, 1000);
  assert.equal(write.read, 0);
  assert.equal(write.cost, '0.005140000');
  assert.equal(read.read, 1000);
  assert.equal(read.write, 0);
  assert.equal(read.cost, '0.000340000');
  assert.ok(+read.cost < +write.cost);
  const recorded = () => pool.query(
    `SELECT model,status,input_tokens,output_tokens,cache_read_tokens,cache_write_tokens,cost_usd
     FROM model_calls WHERE user_sub=$1 ORDER BY cache_write_tokens DESC`, [user]);
  await (await beginCall(pool, user, null, 'chat', 0))(write, true);
  let rows = (await recorded()).rows;
  assert.equal(rows.length, 1);
  assert.deepEqual([rows[0].model, rows[0].status, rows[0].input_tokens, rows[0].output_tokens,
    rows[0].cache_read_tokens, rows[0].cache_write_tokens, Number(rows[0].cost_usd)],
    ['claude-opus-5-5', 'completed', 10, 5, 0, 1000, 0.00514]);
  await (await beginCall(pool, user, null, 'chat', 0))(read, true);
  rows = (await recorded()).rows;
  assert.equal(rows.length, 2);
  assert.deepEqual([rows[1].cache_read_tokens, rows[1].cache_write_tokens, Number(rows[1].cost_usd)], [1000, 0, 0.00034]);
  assert.ok(Number(rows[1].cost_usd) < Number(rows[0].cost_usd));
  const answer = await fetch('http://127.0.0.1:' + server.address().port + '/api/admin/ai/usage', { headers: { user: 'admin' } });
  assert.equal(answer.status, 200);
  const row = (await answer.json()).items.find(item => item.user === user);
  assert.equal(+row.calls, 2);
  assert.equal(+row.input, 20);
  assert.equal(+row.output, 10);
  assert.equal(+row.read, 1000);
  assert.equal(+row.write, 1000);
  assert.equal(+row.cost, 0.00548);
  assert.equal(+row.unknown, 0);
  console.log('Cache write then read recorded, cheaper, and totalled in admin usage');
} finally {
  server.close();
  await pool.end();
}
