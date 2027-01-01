// Run only in test-worker.sh on its disposable database. Exercise the real
// scheduler, queue, permission checks and inbox with a synthetic directory and Cube.
import assert from 'node:assert/strict';
import { once } from 'node:events';
import express from 'express';
import pg from 'pg';
import jwt from 'jsonwebtoken';
import { defaultProviderSettings } from './dist/config.js';
import { registerAlerts } from './dist/routes/alerts.js';
import { registerInbox } from './dist/routes/inbox.js';
import { requirePermission, ROUTE_TABLE } from './dist/permissions.js';
import { finalErrorHandler } from './dist/errors.js';
import { inTransaction } from './dist/db.js';
import { controlSchedule } from './dist/jobs/controls.js';
import { alertHandler } from './dist/jobs/alert.js';
import { makeQueue, recover, tick, dispatch } from './dist/jobs/runner.js';

const pool = new pg.Pool({ connectionString: process.env.APP_DB_URL });
const boss = makeQueue(process.env.APP_DB_URL);
const client = globalThis.fetch;
const owner = '65432178-aaaa-4321-abcd-123456789abc';
const origin = 'http://127.0.0.1:18550';
const keycloakUrl = 'http://keycloak:8080/auth';
const { issuer } = defaultProviderSettings({ publicUrl: origin, keycloakPublicUrl: origin+'/auth', keycloakUrl });
const env = { CUBEBI_PUBLIC_URL: origin, KEYCLOAK_URL: keycloakUrl,
  KEYCLOAK_DIRECTORY_CLIENT_SECRET: 'fixture', CUBEJS_API_SECRET: 'synthetic-cube-key-for-daily-checks' };
const measure = 'sales.revenue';
const rule = { kind: 'level', is: 'above', line: 120 };
const schedule = { every: 'day', time: '09:00', timeZone: 'Asia/Dhaka' };
let value = 135;
let enabled = true;
let country = 'France';
let beforeReply;
let observedQuery;
let loads = 0;
function listen(daily) {
  const app = express();
  app.use(express.json());
  app.use((req, res, next) => {
    res.locals.session = {
      userSub: req.headers.user || owner, username: 'alerts-fixture',
      viewAs: req.headers.context ? { role: 'viewer', groups: [], country: null } : null,
      claims: { roles: [req.headers.context ? 'admin' : req.headers.role || 'viewer'],
        groups: [], country: req.headers.country || 'France' },
    };
    next();
  });
  app.use(requirePermission(ROUTE_TABLE, () => {}));
  process.env.CUBEBI_DELIVERIES = 'true';
  process.env.CUBEBI_DAILY_ALERTS = daily;
  registerAlerts(app, pool, () => {}, async () => [{ [measure]: value }], issuer);
  registerInbox(app, pool, issuer);
  app.use(finalErrorHandler);
  return app.listen(0, '127.0.0.1');
}
const disabled = listen('false');
const server = listen('true');
globalThis.fetch = async (url, init) => {
  if (url.startsWith(keycloakUrl + '/')) {
    if (url.endsWith('/token')) return Response.json({ access_token: 'fixture', expires_in: 120 });
    if (url.endsWith(owner)) return Response.json({ id: owner, enabled, attributes: { country: [country] } });
    if (url.includes('/groups?')) return Response.json([]);
    if (url.endsWith('/composite')) return Response.json([{ name: 'viewer' }]);
  }
  assert.equal(url, 'http://cube:4000/cubejs-api/v1/load');
  const identity = jwt.verify(init.headers.Authorization, env.CUBEJS_API_SECRET);
  assert.equal(identity.sub, owner);
  assert.equal(identity.cubebi.role, 'viewer');
  assert.equal(identity.cubeCloud.userAttributes.country, country);
  observedQuery = JSON.parse(init.body).query;
  assert.deepEqual(observedQuery.measures, [measure]);
  assert.ok(init.headers['x-request-id']);
  loads++;
  if (beforeReply) await beforeReply();
  return Response.json({ data: value === null ? [] : [{ [measure]: value }] });
};

try {
  await Promise.all([once(server,'listening'), once(disabled,'listening')]);
  await boss.start();
  for (const opt of [{ CUBEBI_OIDC_ISSUER: 'external' }, { CUBEBI_MEASURES_URL: 'external' },
    { CUBEBI_OIDC_GROUPS_CLAIM: 'other' }, { CUBEJS_API_SECRET: '' }]) {
    assert.throws(() => alertHandler(pool, { ...env, ...opt }));
  }
  const handlers = new Map([['alert', alertHandler(pool, env)]]);
  await recover(pool, boss, handlers);
  const query = async (sql, params) => (await pool.query(sql, params)).rows;
  const [{ id }] = await query(`INSERT INTO reports(name,query,owner_sub)
    VALUES ('Daily revenue','{"measures":["sales.revenue"]}','creator') RETURNING id`);
  const grant = () => query(`INSERT INTO content_grants(report_id,principal_type,principal,level)
    VALUES ($1,'everyone','','view')`, [id]);
  await grant();
  const address = s => 'http://127.0.0.1:' + s.address().port + '/api';
  let api = address(server);
  const alerts = '/reports/' + id + '/alerts';
  async function request(path, method='GET', body, status=200, headers={}) {
    const res = await client(api+path, { method, body: JSON.stringify(body),
      headers: { 'content-type': 'application/json', ...headers } });
    assert.equal(res.status, status, method + ' ' + path);
    if (status === 204) return;
    const data = await res.json();
    if (res.ok) assert.equal(res.headers.get('cache-control'), 'no-store');
    return data;
  }
  const { id: alertId } = await request(alerts, 'POST', { measure, rule }, 201);
  const path = alerts + '/' + alertId;
  const put = (form, status=200, headers) => request(path, 'PUT', { schedule: form }, status, headers);
  const list = async headers => (await request(alerts, 'GET', undefined, 200, headers)).items[0];
  const inbox = async headers => (await request('/inbox', 'GET', undefined, 200, headers)).items.filter(n => n.kind === 'alert_fired');
  const jobs = () => query("SELECT * FROM job_runs WHERE kind='alert' AND target_id=$1 ORDER BY id DESC", [alertId]);
  const scheduleRow = async () => (await query("SELECT * FROM schedules WHERE kind='alert' AND target_id=$1",[alertId]))[0];
  async function queue() {
    await query("UPDATE schedules SET next_run_at=clock_timestamp() WHERE kind='alert' AND target_id=$1", [alertId]);
    await tick(pool,boss,handlers);
    assert.equal((await jobs())[0].status, 'queued');
  }
  async function run(n, expected='ok') {
    value = n;
    await queue();
    await dispatch(pool,boss,handlers);
    const [job] = await jobs();
    assert.equal(job.status, expected);
    return job;
  }

  assert.equal((await request(alerts)).schedulingEnabled, true);
  await put(schedule, 404, { user: 'creator', role: 'admin' });
  await put(schedule, 409, { context: 'yes' });
  await put({ ...schedule, every: 'hour' }, 400);
  await put({ ...schedule, timeZone: 'invalid' }, 400);
  await request(path, 'PUT', { schedule, recipient: 'other' }, 400);
  await put(null, 404);
  assert.equal(await scheduleRow(), undefined);
  api = address(disabled);
  assert.equal((await request(alerts)).schedulingEnabled, undefined);
  await put(schedule, 409);
  assert.equal(await scheduleRow(), undefined);
  api = address(server);
  const created = (await put(schedule)).schedule;
  assert.deepEqual(created.form, schedule);
  assert.equal(created.state, 'active');
  assert.deepEqual(created.checks, []);
  assert.ok(Date.parse(created.nextRunAt) > Date.now() - 1000);
  assert.deepEqual((await list()).schedule, created);
  // A manual check cannot consume the first scheduled crossing.
  assert.equal((await request(path+'/check', 'POST', {})).fired, true);
  assert.equal((await inbox()).length, 0);
  const first = await run(135);
  assert.equal(loads, 1);
  const [message] = await inbox();
  assert.deepEqual(message.object, { kind: 'report', name: 'Daily revenue', id });
  assert.deepEqual(message.detail, { measure, rule, numbers: { value: 135 } });
  assert.deepEqual(await query("SELECT detail FROM notices WHERE kind='alert_fired' AND person_sub=$1", [owner]),
    [{ detail: { alertId, runId: first.id } }]);
  assert.deepEqual(await inbox({ user: 'creator', role: 'admin' }), []);
  assert.deepEqual(await inbox({ context: 'yes' }), []);
  const hidden = async headers => {
    const [item] = await inbox(headers);
    assert.equal(item.object, null);
    assert.equal(Object.hasOwn(item, 'detail'), false);
  };
  await hidden({ country: 'Spain' });
  await hidden({ role: 'developer' });
  assert.deepEqual((await list({ country:'Spain' })).schedule.checks, []);
  assert.equal((await list()).schedule.checks.length, 1);
  assert.equal((await list()).checks.length, 1);
  await put({ ...schedule, time:'10:00' });
  await run(137);
  await run(null);
  await run(141);
  assert.equal((await inbox()).length, 1);
  await run(100);
  await run(140);
  assert.equal((await inbox()).length, 2);
  assert.deepEqual((await list()).schedule.checks.map(c=>c.fired), [true,false,false,false,false,true]);
  assert.equal((await list()).checks.length, 1);

  const current = await scheduleRow();
  const control = action => inTransaction(pool, db => controlSchedule(db, current.id, action));
  assert.equal(await control('pause'), true);
  assert.equal((await scheduleRow()).alert_state, null);
  await hidden();
  await put(schedule, 409);
  assert.equal((await list()).schedule.nextRunAt, null);
  assert.equal(await control('resume'), true);
  assert.deepEqual((await list()).schedule.checks, []);
  value = 100;
  await queue();
  await put(null, 409);
  await put(schedule,409);
  await dispatch(pool,boss,handlers);
  assert.equal((await inbox()).length, 2);

  // Neither a changed role/country nor a changed query may publish the result of an in-flight check.
  // Even a pause followed by an immediate resume invalidates an in-flight reading.
  beforeReply = async () => {
    assert.equal(await control('pause'), true);
    assert.equal(await control('resume'), true);
  };
  await run(140, 'failed');
  assert.equal((await scheduleRow()).alert_state, null);
  assert.equal((await inbox()).length, 2);
  beforeReply = undefined;
  await run(100);
  const previous = (await scheduleRow()).alert_state;
  beforeReply = () => { country = 'Spain'; };
  await run(91, 'failed');
  country = 'France';
  assert.deepEqual((await scheduleRow()).alert_state, previous);
  beforeReply = () => query(`UPDATE reports SET query=query || '{"limit":10}'::jsonb WHERE id=$1`,[id]);
  await run(91,'failed');
  assert.deepEqual((await scheduleRow()).alert_state, previous);
  assert.deepEqual((await list()).schedule.checks, []);
  await hidden();
  beforeReply = undefined;
  await run(91);
  assert.equal((await list()).schedule.checks.length, 1);

  // A failed notice write rolls back its baseline and the edge. The next good run can still fire.
  await query("ALTER TABLE notices ADD CONSTRAINT fixture_no_alert CHECK (kind <> 'alert_fired') NOT VALID");
  try {
    await run(136, 'failed');
    assert.equal((await list()).schedule.checks.length, 1);
    assert.equal((await inbox()).length, 2);
  } finally {
    await query('ALTER TABLE notices DROP CONSTRAINT fixture_no_alert');
  }
  await run(136);
  assert.equal((await inbox()).length, 3);
  assert.equal((await list()).schedule.checks[0].fired, true);
  beforeReply = () => query('DELETE FROM content_grants WHERE report_id=$1',[id]);
  await run(11, 'failed');
  beforeReply = undefined;
  assert.equal((await scheduleRow()).reason, 'no_access');
  assert.equal((await scheduleRow()).alert_state, null);
  await hidden();
  await request(alerts, 'GET', undefined, 403);
  await grant();
  assert.equal((await list()).schedule.state, 'stopped');
  await put(schedule);
  enabled = false;
  const before = loads;
  await run(130, 'failed');
  assert.equal(loads, before);
  assert.equal((await scheduleRow()).state, 'stopped');
  enabled = true;
  await put(schedule);
  beforeReply = () => { enabled = false; };
  await run(130, 'failed');
  assert.equal((await scheduleRow()).reason, 'no_access');
  assert.equal((await inbox()).length, 3);
  enabled = true;
  beforeReply = undefined;
  // The earlier report edit hid the old manual series as well.
  assert.deepEqual((await list()).checks, []);
  assert.equal((await request(path+'/check', 'POST', {})).fired, true);
  // After disabling daily checks an owner can still remove an idle schedule.
  api = address(disabled);
  await put(schedule, 409);
  assert.deepEqual(await put(null), { schedule: null });
  api = address(server);
  assert.equal(await scheduleRow(), undefined);
  assert.equal((await list()).checks.length, 1);
  await put(schedule);
  await run(135);
  assert.equal((await inbox())[0].detail.numbers.value, 135);
  for (let n = 0; n < 30; n++) await run(140);
  assert.equal((await inbox()).length, 4);
  assert.equal((await list()).schedule.checks.length, 30);
  assert.deepEqual((await scheduleRow()).alert_state.matches, []);
  await hidden();
  // A timely tick is not permission to run a stale job after a long queue.
  await queue();
  const queued = (await jobs())[0];
  await query("UPDATE job_runs SET planned_for=now()-interval '7 hours' WHERE id=$1", [queued.id]);
  const attempts = loads;
  await dispatch(pool,boss,handlers);
  assert.equal((await jobs())[0].status, 'missed');
  assert.equal(loads, attempts);
  // Simulate crossing local midnight in the queue. Choose a report zone in
  // which the beginning of the current UTC hour is local midnight.
  const boundary = new Date();
  boundary.setUTCMinutes(0,0,0);
  const hour = boundary.getUTCHours();
  const offset = hour > 12 ? 24-hour : -hour;
  const timezone = 'Etc/GMT' + (offset < 0 ? '+' : '-') + Math.abs(offset);
  const grouped = { measures: [measure], timezone, timeDimensions: [{dimension:'sales.at', granularity:'day'}] };
  await query("UPDATE reports SET query=$2 WHERE id=$1", [id, grouped]);
  await queue();
  const at = new Date(+boundary - 60000);
  await query("UPDATE job_runs SET planned_for=$2 WHERE id=$1", [(await jobs())[0].id, at]);
  value = null;
  await dispatch(pool,boss,handlers);
  assert.equal((await jobs())[0].status, 'ok');
  assert.equal((await list()).schedule.checks[0].checkedAt, at.toISOString());
  const day = new Date(+boundary + offset*3600000 - 2*86400000).toISOString().slice(0,10);
  assert.deepEqual(observedQuery.timeDimensions[0].dateRange, [day+'T00:00:00.000',day+'T23:59:59.999']);
  await queue();
  await request(path, 'DELETE', undefined, 204);
  assert.equal(await scheduleRow(), undefined);
  assert.equal((await jobs())[0].status, 'refused');
  assert.equal((await jobs())[0].schedule_id, null);
  await hidden();
  assert.deepEqual(await query("SELECT DISTINCT detail FROM audit_log WHERE actor_sub=$1 AND action IN ('alert.schedule','alert.unschedule')", [owner]),
    [{ detail: { alert_id: alertId } }]);
  const extra = await request(alerts, 'POST', {measure,rule}, 201);
  await request(alerts+'/'+extra.id, 'PUT', {schedule});
  await query('DELETE FROM reports WHERE id=$1', [id]);
  assert.deepEqual(await query("SELECT 1 FROM schedules WHERE kind='alert' AND target_id=$1", [extra.id]), []);
  console.log('Daily alert scheduling, owner checks, independent history, private notices, recovery and cancellation passed.');
} finally {
  globalThis.fetch = client;
  server.close();
  disabled.close();
  await boss.stop();
  await pool.end();
}
