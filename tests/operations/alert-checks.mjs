// Run by test-worker.sh after migration on its disposable database. Only
// the viewer session and Cube responses are fixtures.
import assert from 'node:assert/strict';
import { once } from 'node:events';
import express from 'express';
import pg from 'pg';
import { registerAlerts } from './dist/routes/alerts.js';
import { requirePermission, ROUTE_TABLE } from './dist/permissions.js';
import { finalErrorHandler } from './dist/errors.js';

const pool = new pg.Pool({connectionString: process.env.APP_DB_URL});
const app = express();
app.use(express.json());
app.use((req, res, next) => {
  res.locals.session = {username: 'fixture', userSub: req.headers.user,
    claims: {roles: ['viewer'], groups: [], country: req.headers.country || null}};
  next();
});
app.use(requirePermission(ROUTE_TABLE, () => {}));
let value = 0;
let block;
registerAlerts(app, pool, () => {}, async (session, query) => {
  assert.equal(session.userSub, 'watcher');
  assert.deepEqual(query.measures, ['sales.revenue']);
  if (block) await block();
  return value === null ? [] : [{'sales.revenue': value}];
});
app.use(finalErrorHandler);
const server = app.listen(0, '127.0.0.1');
try {
  await once(server, 'listening');
  const id = (await pool.query(`INSERT INTO reports(name,query,owner_sub)
    VALUES ('check fixture','{"measures":["sales.revenue"]}','report-owner') RETURNING id`)).rows[0].id;
  await pool.query(`INSERT INTO content_grants(report_id,principal_type,principal,level)
    VALUES ($1,'everyone','','view')`, [id]);
  const url = 'http://127.0.0.1:' + server.address().port + '/api/reports/' + id + '/alerts';
  const post = (suffix, body, user='watcher', country='France') => fetch(url + suffix, {
    method: 'POST', headers: {user, country, 'content-type':'application/json'}, body: JSON.stringify(body),
  });
  const list = async (user='watcher', country='France') => {
    const response = await fetch(url, { headers: { user, country } });
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    return (await response.json()).items;
  };
  const create = async rule => {
    const response = await post('', {measure:'sales.revenue', rule});
    assert.equal(response.status, 201);
    return '/' + (await response.json()).id + '/check';
  };
  const check = async (path, n, country) => {
    value = n;
    const response = await post(path, {}, 'watcher', country);
    assert.equal(response.status, 200);
    return response.json();
  };
  const level = await create({kind:'level', is:'above', line:10});
  await assert.rejects(pool.query("UPDATE report_alerts SET earlier='[[1]]' WHERE report_id=$1", [id]), { code: '23514' });
  assert.equal((await post(level, {}, 'other')).status, 404);
  const outcomes = [];
  assert.deepEqual((await list())[0].checks, []);
  for (const [n, fired] of [[9,false],[12,true],[13,false],[null,false],[11,false],[8,false],[15,true]]) {
    const result = await check(level, n);
    assert.equal(result.fired, fired);
    outcomes.unshift({ checkedAt: result.checkedAt, answer: n === null ? 'no-data' : n > 10 ? 'holds' : 'holds-not', fired });
    assert.deepEqual(result.checks, outcomes);
  }
  assert.deepEqual((await list())[0], {
    id: Number(level.split('/')[1]), measure: 'sales.revenue', rule: { kind: 'level', is: 'above', line: 10 }, checks: outcomes,
  });
  assert.deepEqual(await list('other'), []);
  assert.deepEqual(await list('report-owner'), []);
  assert.deepEqual((await list('watcher', 'Spain'))[0].checks, []);
  await pool.query(`UPDATE reports SET query=query || '{"limit":15}'::jsonb WHERE id=$1`, [id]);
  assert.deepEqual((await list())[0].checks, []);
  await pool.query(`UPDATE reports SET query=query - 'limit' WHERE id=$1`, [id]);
  assert.deepEqual((await list())[0].checks, outcomes);
  const unusual = await create({kind:'unusual'});
  for (const n of [100, 102, null, 98, 101, 99, 103, 97, 100]) {
    assert.equal((await check(unusual, n)).reason, n === null ? 'no-rows' : 'too-few-values');
  }
  const outlier = await check(unusual, 104.6);
  assert.equal(outlier.fired, true);
  assert.deepEqual(outlier.numbers, {
    period: null, value: 104.6, earlier: 8, median: 100, mad: 1.5, low: 95.5, high: 104.5,
  });
  for (let i=0; i<30; i++) await check(unusual, i);
  const saved = async () => (await pool.query(
    'SELECT earlier FROM report_alerts WHERE report_id=$1 AND id=$2',[id,unusual.split('/')[1]])).rows[0].earlier;
  assert.deepEqual(await saved(), Array.from({length:30}, (_,i) => i));
  const items = await list();
  assert.deepEqual(items[0].checks, outcomes);
  assert.equal(items[1].checks.length, 30);
  const changed = await check(unusual, 9, 'Spain');
  assert.equal(changed.numbers.earlier, 0);
  assert.deepEqual(changed.checks, [{ checkedAt: changed.checkedAt, answer: 'no-data', fired: false }]);
  assert.deepEqual((await list())[1].checks, []);
  assert.deepEqual((await list('watcher', 'Spain'))[1].checks, changed.checks);
  assert.deepEqual(await saved(), [9]);

  // Both requests see the same crossing before either can store a result.
  assert.equal((await check(level, 9)).fired, false);
  value = 12;
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  let arrived = 0;
  block = () => {
    if (++arrived === 2) release(true);
    return gate;
  };
  const timer = setTimeout(() => release(false), 5000);
  try {
    const pair = await Promise.all([post(level, {}), post(level, {})]);
    assert.equal(await gate, true, 'Both checks must reach the barrier before timeout');
    assert.equal(arrived, 2);
    assert.deepEqual(pair.map(r => r.status).sort(), [200,409]);
    const winner = pair.find(r => r.status === 200);
    const winning = await winner.json();
    assert.equal(winning.fired, true);
    const checks = (await list())[0].checks;
    assert.deepEqual(checks, winning.checks);
    assert.equal(checks.length, outcomes.length + 2);
    assert.equal(checks.filter(c => c.fired).length, 3);
  } finally {
    clearTimeout(timer);
    block = undefined;
    release(false);
  }
  assert.equal((await check(level, 12)).fired, false);
  assert.equal((await check(level, 8)).fired, false);
  assert.equal((await check(level, 14)).fired, true);
  assert.equal((await check(level, 14)).fired, false);

  block = () => pool.query('DELETE FROM content_grants WHERE report_id=$1', [id]);
  try {
    assert.equal((await post(level, {})).status, 403);
  } finally {
    block = undefined;
  }
  assert.equal((await fetch(url, { headers: { user: 'watcher', country: 'France' } })).status, 403);
  console.log('Alert history, cap, identity change, concurrent check and revocation passed.');
} finally {
  server.close();
  await pool.end();
}
