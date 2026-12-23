// The four REST routes on Cube's SQL interface, through the proxy (plan 1.4 package 3, task 1.4.10, ADR 0029): with
// Cube's SQL protocol closed (cube/cube.js's checkSqlAuth refuses every sign-in), cubesql, cubesql/params,
// convert-query and sql-filters still answer for a signed-in apitest-user-… person, carry that person's token (the
// query log names the person's subject), refuse a `__user` switch, and answer 401 without a session. Nothing is
// written but query-log rows; cookies and CSRF tokens are never printed.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { BASE, logout, me, signIn, testUser } from './lib.mjs';

const ORIGIN = new URL(BASE).origin;
const MADE_UP = `cubebi_session=${'x'.repeat(43)}`;
const SQL = 'SELECT channel, MEASURE(revenue) FROM sales GROUP BY 1';
const FILTERED = "SELECT channel, MEASURE(revenue) FROM sales WHERE channel = 'web' GROUP BY 1";
const WEB_FILTER = [{ member: 'sales.channel', operator: 'equals', values: ['web'] }];

// The file's own session (user 1); signed out again after the last test, passed or failed.
let session = null; // { jar, csrf, sub }
before(async () => {
  const { jar } = await signIn(testUser(1));
  const m = await me(jar);
  if (m.status !== 200 || typeof m.body?.csrfToken !== 'string') throw new Error(`GET /api/me answered ${m.status}`);
  session = { jar, csrf: m.body.csrfToken, sub: m.body.sub };
});
after(async () => {
  const s = session;
  session = null;
  if (s) assert.equal((await logout(s.jar, s.csrf)).status, 200);
});

// One request to the copy. With `signed`, in the file's session (cookie, CSRF token, Origin); otherwise with the given
// cookie only (none, or a made-up one). Returns { status, text, json } (json: the body parsed when it is one JSON value).
async function call(method, path, { body, signed = true, cookie, requestId } = {}) {
  const headers = { origin: ORIGIN };
  if (signed) {
    headers.cookie = session.jar.header(new URL(BASE + path).pathname);
    headers['x-csrf-token'] = session.csrf;
  } else if (cookie) {
    headers.cookie = cookie;
  }
  if (requestId) headers['x-request-id'] = requestId;
  const init = { method, headers, signal: AbortSignal.timeout(30_000) };
  if (body !== undefined) {
    headers['content-type'] = 'application/json';
    init.body = JSON.stringify(body);
  }
  const res = await fetch(BASE + path, init);
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    // cubesql answers with lines of JSON (a schema line, then data lines)
  }
  return { status: res.status, text, json };
}

// cubesql's answer as its JSON lines.
const lines = (text) => text.split('\n').filter((l) => l.trim()).map((l) => JSON.parse(l));

// The query-log rows whose request id ends with the caller's id (Cube may append "-span-N"), waiting until there is one.
async function logRows(callerId) {
  const suffix = new RegExp(`-${callerId}(-span-[0-9]+)?$`);
  const deadline = Date.now() + 20_000;
  let rows = [];
  while (Date.now() < deadline) {
    const res = await call('GET', '/api/query-log?limit=1000');
    assert.equal(res.status, 200);
    rows = res.json.filter((r) => suffix.test(r.request_id || ''));
    if (rows.length) break;
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
  return rows;
}

test('cubesql answers through the proxy for the signed-in person, and the query log names that person', async () => {
  const callerId = `apitest-sql-${randomUUID().slice(0, 8)}`;
  const res = await call('POST', '/cubejs-api/v1/cubesql', { body: { query: SQL }, requestId: callerId });
  assert.equal(res.status, 200);
  const answer = lines(res.text);
  assert.ok(!answer.some((l) => l.error), 'no error line');
  const rows = answer.filter((l) => Array.isArray(l.data)).flatMap((l) => l.data);
  assert.equal(rows.length, 4, 'one row per channel of the sample data');
  const logged = await logRows(callerId);
  assert.equal(logged.length, 1, 'recorded once');
  assert.equal(logged[0].status, 'success');
  assert.equal(logged[0].user_sub, session.sub, "the row names the person's subject");
});

test('cubesql/params describes a :name placeholder through the proxy', async () => {
  const res = await call('POST', '/cubejs-api/v1/cubesql/params', {
    body: { query: 'SELECT channel, MEASURE(revenue) FROM sales WHERE channel = :ch GROUP BY 1' },
  });
  assert.equal(res.status, 200);
  assert.deepEqual(res.json, { params: [{ name: 'ch', type: 'string' }] });
});

test('convert-query turns SQL into a REST query through the proxy', async () => {
  const res = await call('POST', '/cubejs-api/v1/convert-query', {
    body: { input: 'sql', output: 'rest', query: 'SELECT category, MEASURE(revenue) FROM sales GROUP BY 1' },
  });
  assert.equal(res.status, 200);
  assert.equal(res.json.status, 'ok');
  assert.deepEqual(res.json.query.measures, ['sales.revenue']);
});

test('sql-filters reads (GET) and adds (POST) filters through the proxy', async () => {
  const read = await call('GET', `/cubejs-api/v1/sql-filters?query=${encodeURIComponent(FILTERED)}`);
  assert.equal(read.status, 200);
  assert.deepEqual(read.json.filters, WEB_FILTER);
  const added = await call('POST', '/cubejs-api/v1/sql-filters', { body: { query: SQL, add: WEB_FILTER } });
  assert.equal(added.status, 200);
  assert.deepEqual(added.json.filters, WEB_FILTER);
  assert.equal(typeof added.json.sql, 'string');
});

test('cubesql refuses a __user switch to another identity, and returns no data', async () => {
  const res = await call('POST', '/cubejs-api/v1/cubesql', {
    body: { query: `SELECT channel, MEASURE(revenue) FROM sales WHERE __user = 'apitest-other-${randomUUID().slice(0, 8)}' GROUP BY 1` },
  });
  // Cube's cubesql route has started its streamed answer when the switch is refused, so the refusal arrives as an
  // error line in a 200 answer (seen on the copy through the proxy and directly at cube:4000); the status is pinned so
  // that any change in how Cube or the proxy answers shows.
  assert.equal(res.status, 200, 'the refusal comes as an error line in a 200 answer');
  assert.ok(!/"data"/.test(res.text), 'no data line');
  const answer = lines(res.text);
  assert.equal(answer.length, 1, 'one line, the error');
  assert.match(answer[0].error ?? '', /cannot change security context via __user/);
});

test('each of the four routes answers 401 without a session and with a made-up session cookie', async () => {
  const requests = [
    ['POST', '/cubejs-api/v1/cubesql', { query: SQL }],
    ['POST', '/cubejs-api/v1/cubesql/params', { query: SQL }],
    ['POST', '/cubejs-api/v1/convert-query', { input: 'sql', output: 'rest', query: SQL }],
    ['GET', `/cubejs-api/v1/sql-filters?query=${encodeURIComponent(FILTERED)}`],
    ['POST', '/cubejs-api/v1/sql-filters', { query: SQL, add: WEB_FILTER }],
  ];
  for (const [method, path, body] of requests) {
    for (const cookie of [undefined, MADE_UP]) {
      const res = await call(method, path, { body, signed: false, cookie });
      assert.equal(res.status, 401, `${cookie ? 'made-up cookie' : 'no cookie'}: ${method} ${path.split('?')[0]}`);
      assert.deepEqual(res.json, { error: 'Not signed in' });
    }
  }
});

test('dashboard SQL filter rewrites support aliases, preserve quoted values and refuse unsupported shapes', async () => {
  const rewrite = (query, add = WEB_FILTER) => call('POST', '/cubejs-api/v1/sql-filters', { body: { query, add } });
  for (const [query, add] of [
    [SQL, [{ ...WEB_FILTER[0], member: 'orders_overview.channel' }]],
    [SQL + ' UNION ALL ' + SQL],
    ['SELECT * FROM (' + SQL + ' LIMIT 2) t'],
  ]) {
    const result = await rewrite(query, add);
    assert.equal(result.status, 400);
    assert.equal(result.json?.sql, undefined);
  }
  const add = [{ ...WEB_FILTER[0], values: ["x' OR '1'='1"] }];
  const result = await rewrite(SQL.replace('FROM sales', 'FROM sales s'), add);
  assert.equal(result.status, 200);
  assert.deepEqual(result.json.filters, add);
  const answer = await call('POST', '/cubejs-api/v1/cubesql', { body: { query: result.json.sql } });
  assert.equal(answer.status, 200);
  const rows = lines(answer.text);
  assert.ok(rows.length > 0 && rows.every(line => !line.error));
  assert.deepEqual(rows.flatMap(line => line.data || []), []);
});
