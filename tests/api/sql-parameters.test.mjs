// SQL parameters (plan 2.7 package 8, tasks 2.7.3/2.7.4): an SQL report stores parameter descriptors
// {sql, params: [{name, label?, type, default?}]} (types string/number/boolean/time, no null, unique names, max 20),
// and a direct cubesql call takes {query, params: [{name, type, value}]} with `expr` refused. Invalid gives 400.
// Signed in as user 1 (a Developer), as in cube-sql-routes.test.mjs; cookies and CSRF tokens are never printed.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { BASE, logout, me, signIn, testUser, uniqueName } from './lib.mjs';

const ORIGIN = new URL(BASE).origin;
const SQL = 'SELECT channel, MEASURE(revenue) FROM sales WHERE channel = :ch GROUP BY 1';

let session = null;
before(async () => {
  const { jar } = await signIn(testUser(1));
  const m = await me(jar);
  if (m.status !== 200 || typeof m.body?.csrfToken !== 'string') throw new Error(`GET /api/me answered ${m.status}`);
  session = { jar, csrf: m.body.csrfToken };
});
after(async () => {
  const s = session;
  session = null;
  if (s) assert.equal((await logout(s.jar, s.csrf)).status, 200);
});

async function call(method, path, { body } = {}) {
  const headers = { origin: ORIGIN, cookie: session.jar.header(new URL(BASE + path).pathname), 'x-csrf-token': session.csrf };
  const init = { method, headers, signal: AbortSignal.timeout(30_000) };
  if (body !== undefined) {
    headers['content-type'] = 'application/json';
    init.body = JSON.stringify(body);
  }
  const res = await fetch(BASE + path, init);
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* cubesql answers with JSON lines */ }
  return { status: res.status, text, json };
}

const lines = (text) => text.split('\n').filter((l) => l.trim()).map((l) => JSON.parse(l));
const postReport = (query) => call('POST', '/api/reports', { body: { name: uniqueName('sqlparams'), query_kind: 'sql', query } });

// A refused POST must create nothing; delete anyway if it wrongly did.
async function refusedReport(query) {
  const res = await postReport(query);
  if (res.status >= 200 && res.status < 300 && Number.isInteger(res.json?.id)) {
    assert.equal((await call('DELETE', `/api/reports/${res.json.id}`)).status, 204);
  }
  return res;
}

test('POST /api/reports accepts SQL parameter descriptors of every valid type, and old {sql} reports', async (t) => {
  const queries = [
    { sql: SQL, params: [
      { name: 'ch', label: 'Channel', type: 'string', default: 'Web' },
      { name: 'limit_n', type: 'number', default: 5 },
      { name: 'flag', type: 'boolean', default: true },
      { name: 'since', type: 'time', default: '2026-01-01T00:00:00.000Z' },
      { name: 'bare', type: 'string' },
    ] },
    { sql: SQL, params: [] },
    { sql: SQL },
  ];
  for (const query of queries) {
    const res = await postReport(query);
    assert.equal(res.status, 201, JSON.stringify(query));
    assert.deepEqual([res.json.query_kind, res.json.query], ['sql', query]);
    t.after(async () => assert.equal((await call('DELETE', `/api/reports/${res.json.id}`)).status, 204));
  }
});

test('POST /api/reports refuses invalid SQL parameter descriptors with 400', async () => {
  const many = Array.from({ length: 21 }, (_, i) => ({ name: `p${i}`, type: 'string' }));
  const bad = [
    { sql: SQL, params: {} }, { sql: SQL, params: 'ch' }, { sql: SQL, params: null }, { sql: SQL, params: 5 },
    { sql: SQL, params: many },
    { sql: SQL, params: [{ name: 'ch', type: 'string' }, { name: 'ch', type: 'string' }] },
    { sql: SQL, params: ['ch'] }, { sql: SQL, params: [null] }, { sql: SQL, params: [[]] },
    { sql: SQL, params: [{ type: 'string' }] }, { sql: SQL, params: [{ name: 'ch' }] },
    { sql: SQL, params: [{ name: 'ch', type: 'string', extra: 1 }] },
    { sql: SQL, params: [{ name: '', type: 'string' }] }, { sql: SQL, params: [{ name: '1ch', type: 'string' }] },
    { sql: SQL, params: [{ name: 'ch-1', type: 'string' }] }, { sql: SQL, params: [{ name: 5, type: 'string' }] },
    { sql: SQL, params: [{ name: 'ch', type: 'expr' }] }, { sql: SQL, params: [{ name: 'ch', type: 'date' }] },
    { sql: SQL, params: [{ name: 'ch', type: null }] }, { sql: SQL, params: [{ name: 'ch', type: 5 }] },
    { sql: SQL, params: [{ name: 'ch', type: 'string', label: 5 }] },
    { sql: SQL, params: [{ name: 'ch', type: 'string', label: null }] },
    { sql: SQL, params: [{ name: 'ch', type: 'string', default: 5 }] },
    { sql: SQL, params: [{ name: 'ch', type: 'string', default: null }] },
    { sql: SQL, params: [{ name: 'n', type: 'number', default: '5' }] },
    { sql: SQL, params: [{ name: 'n', type: 'number', default: null }] },
    { sql: SQL, params: [{ name: 'f', type: 'boolean', default: 'true' }] },
    { sql: SQL, params: [{ name: 'f', type: 'boolean', default: null }] },
    { sql: SQL, params: [{ name: 't', type: 'time', default: 5 }] },
    { sql: SQL, params: [{ name: 't', type: 'time', default: 'not-a-date' }] },
    { sql: SQL, params: [{ name: 't', type: 'time', default: null }] },
    { sql: SQL, params: [], extra: 1 },
  ];
  for (const query of bad) {
    const res = await refusedReport(query);
    assert.equal(res.status, 400, JSON.stringify(query).slice(0, 120));
  }
});

test('cubesql binds a typed parameter as a literal', async () => {
  const res = await call('POST', '/cubejs-api/v1/cubesql', {
    body: { query: SQL, params: [{ name: 'ch', type: 'string', value: 'Web' }] },
  });
  assert.equal(res.status, 200);
  const rows = lines(res.text).filter((l) => Array.isArray(l.data)).flatMap((l) => l.data);
  assert.equal(rows.length, 1);
  assert.equal(rows[0][0], 'Web');
  const quoted = await call('POST', '/cubejs-api/v1/cubesql', {
    body: { query: SQL, params: [{ name: 'ch', type: 'string', value: "Web' OR 1=1 --" }] },
  });
  assert.equal(quoted.status, 200);
  const answer = lines(quoted.text);
  assert.ok(answer[0].schema && !answer.some(row => row.error));
  assert.deepEqual(answer.flatMap(row => row.data || []), []);
});

test('cubesql refuses a direct expr parameter with 400', async () => {
  const res = await call('POST', '/cubejs-api/v1/cubesql', {
    body: { query: SQL, params: [{ name: 'ch', type: 'expr', value: "'Web'" }] },
  });
  assert.equal(res.status, 400);
  assert.ok(!/"data"/.test(res.text), 'no data');
});

test('cubesql refuses invalid direct parameters with 400', async () => {
  const bad = [
    { query: SQL, params: [{ name: 'ch', type: 'date', value: '2026-01-01' }] },
    { query: SQL, params: 'ch' },
    { query: SQL, params: [{ name: 'ch', type: 'string' }] },
    { query: SQL, params: [{ name: 'ch', type: 'string', value: null }] },
    { query: SQL, params: [{ name: 'ch', type: 'string', value: 5 }] },
    { query: SQL, params: [{ name: 'ch', type: 'number', value: '5' }] },
    { query: SQL, params: [{ name: 'ch', type: 'boolean', value: 'true' }] },
    { query: SQL, params: [{ name: 'ch', type: 'time', value: 123 }] },
    { query: SQL, params: [{ name: 'ch', type: 'time', value: 'not-a-date' }] },
    { query: SQL, params: [{ name: 'ch', type: 'string', value: 'Web' }, { name: 'ch', type: 'string', value: 'retail' }] },
    { query: SQL, params: [{ name: '', type: 'string', value: 'Web' }] },
    { query: SQL, params: [{ name: 'ch', type: 'string', value: 'Web', extra: 1 }] },
  ];
  for (const body of bad) {
    const res = await call('POST', '/cubejs-api/v1/cubesql', { body });
    assert.equal(res.status, 400, JSON.stringify(body));
  }
});
