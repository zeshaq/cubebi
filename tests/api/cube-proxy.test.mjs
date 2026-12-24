// The Cube proxy under /cubejs-api/v1/: listed endpoints are forwarded, others refused; the query-cancel route and its
// id check; the request id the proxy mints. The checks of the proxy path that scripts/verify.sh made through the open
// routes until plan 1.3 package 3 are here now (verify.sh never signs in and queries Cube from inside the network).
// Since plan 1.4 package 1 (task 1.4.1) every forwarded request carries a token for the person of the session: two
// apitest-user-… users' queries reach Cube with their own subjects (read back from the query log by request id), and a
// forged Authorization header never replaces it.
import { test } from 'node:test';
import { readdirSync, readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { createHmac, randomBytes, randomUUID } from 'node:crypto';
import { BASE, api, logout, me, signIn, testUser, useSession } from './lib.mjs';

// Signed in for the whole file (plan 1.3 package 3): api() sends the session's cookie, CSRF token and Origin.
useSession();

test('GET meta is forwarded to Cube and lists the public views', async () => {
  const res = await api('GET', '/cubejs-api/v1/meta');
  assert.equal(res.status, 200);
  assert.ok(Array.isArray(res.body.cubes) && res.body.cubes.length > 0);
  assert.ok(res.body.cubes.some((c) => c.name === 'sales'), 'the sales view is listed');
});

test('POST dry-run is forwarded to Cube', async () => {
  const res = await api('POST', '/cubejs-api/v1/dry-run', { query: { measures: ['sales.revenue'] } });
  assert.equal(res.status, 200);
  assert.ok(Array.isArray(res.body.normalizedQueries));
});

// Agent tests check the YAML and file sizes. Use a real signed-in session
// here to compile every example against the CI model without fetching rows.
test('all certified query files compile against Cube', async () => {
  const root = new URL('../../agents/certified_queries/', import.meta.url);
  for (const file of readdirSync(root, { withFileTypes: true })) {
    assert.ok(file.isFile() && file.name.endsWith('.md'), 'expected regular Markdown files');
    const source = readFileSync(new URL(encodeURIComponent(file.name), root), 'utf8').replaceAll('\r\n', '\n').trim();
    const match = /^---\n[\s\S]*?\n---\n\s*```json\n([\s\S]+)\n```$/.exec(source);
    assert.ok(match, file.name);
    const query = JSON.parse(match[1]);
    const res = await api('POST', '/cubejs-api/v1/dry-run', { query });
    assert.equal(res.status, 200, file.name);
    assert.ok(Array.isArray(res.body.normalizedQueries) && res.body.normalizedQueries.length, file.name);
  }
});

test('unlisted Cube endpoints are refused with 404', async () => {
  for (const [method, path] of [['GET', 'run-scheduled-refresh'], ['POST', 'pre-aggregations/jobs'], ['GET', 'pre-aggregations/jobs'],
    ['GET', 'context'], ['GET', 'cubesql/other'], ['POST', 'running-query']]) {
    const res = await api(method, `/cubejs-api/v1/${path}`, method === 'POST' ? {} : undefined);
    assert.equal(res.status, 404, `${method} ${path}`);
    assert.deepEqual(res.body, { error: 'Not found' });
  }
});

test('a malformed query-cancel id is refused with 400', async () => {
  for (const bad of ['bad.id', 'bad%20id', 'a'.repeat(201), '%3Bdrop']) {
    const res = await api('DELETE', `/cubejs-api/v1/running-query/${bad}`);
    assert.equal(res.status, 400, `running-query/${bad.slice(0, 20)}`);
    assert.deepEqual(res.body, { error: 'bad id' });
  }
});

test('an unknown query-cancel id answers 200 with only {cancelled: 0}', async () => {
  const res = await api('DELETE', `/cubejs-api/v1/running-query/apitest-no-such-query-${randomUUID().slice(0, 8)}`);
  assert.equal(res.status, 200);
  assert.deepEqual(res.body, { cancelled: 0 });
});

// The query-log rows whose request id ends with the caller's id (Cube may append "-span-N").
async function rowsFor(callerId) {
  const res = await api('GET', '/api/query-log?limit=1000');
  assert.equal(res.status, 200);
  const suffix = new RegExp(`-${callerId}(-span-[0-9]+)?$`);
  return res.body.filter((r) => suffix.test(r.request_id || ''));
}

// Waits until the query log holds n rows for the caller's id (Cube's logger posts every 2 seconds; allow for a busy
// host), and returns them.
async function waitForRows(callerId, n) {
  const deadline = Date.now() + 20_000;
  let rows = [];
  while (Date.now() < deadline) {
    rows = await rowsFor(callerId);
    if (rows.length >= n) break;
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
  return rows;
}

// A load the query log records at once: Cube answers 400, the member does not exist.
const MISSING_MEMBER = `/cubejs-api/v1/load?query=${encodeURIComponent(JSON.stringify({ measures: ['sales.apitest_no_such_member'] }))}`;
const MINTED = (callerId) => new RegExp(`^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}-${callerId}(-span-[0-9]+)?$`);

// The subject of the file's session (user 1), from GET /api/me.
async function ownSub() {
  const m = await api('GET', '/api/me');
  assert.equal(m.status, 200);
  assert.match(m.body.sub, /^[0-9a-f-]{36}$/, 'the session has a Keycloak subject');
  return m.body.sub;
}

test('the proxy mints every request id: a UUID with the caller\'s id as a suffix, a new one per request, signed for the person', async () => {
  const sub = await ownSub();
  const callerId = `apitest-rid-${randomUUID().slice(0, 8)}`;
  const load = () => api('GET', MISSING_MEMBER, undefined, { 'x-request-id': callerId });
  // Two requests with the same caller id: Cube answers each at once (400, the member does not exist).
  assert.deepEqual([(await load()).status, (await load()).status], [400, 400]);
  const rows = await waitForRows(callerId, 2);
  assert.equal(rows.length, 2, 'one row per request');
  for (const r of rows) {
    assert.match(r.request_id, MINTED(callerId));
    assert.equal(r.status, 'error');
    assert.equal(r.user_sub, sub, 'the row names the person who asked');
  }
  assert.notEqual(rows[0].request_id.slice(0, 36), rows[1].request_id.slice(0, 36), 'each request has its own id');
});

test('two people\'s load calls reach Cube with their own subjects (read back from the query log by request id)', async (t) => {
  const sub1 = await ownSub();
  // The second test user, in a session of its own; signed out again when the test ends, passed or failed.
  const { jar } = await signIn(testUser(2));
  t.after(async () => {
    const m = await me(jar);
    if (m.status === 200) await logout(jar, m.body.csrfToken);
  });
  const m2 = await me(jar);
  assert.equal(m2.status, 200);
  const sub2 = m2.body.sub;
  assert.match(sub2, /^[0-9a-f-]{36}$/);
  assert.notEqual(sub2, sub1, 'two users, two subjects');

  const id1 = `apitest-who1-${randomUUID().slice(0, 8)}`;
  const id2 = `apitest-who2-${randomUUID().slice(0, 8)}`;
  assert.equal((await api('GET', MISSING_MEMBER, undefined, { 'x-request-id': id1 })).status, 400);
  const second = await fetch(BASE + MISSING_MEMBER, {
    headers: { cookie: jar.header('/cubejs-api/v1/load'), 'x-request-id': id2 },
    signal: AbortSignal.timeout(30_000),
  });
  await second.text();
  assert.equal(second.status, 400);

  const [rows1, rows2] = [await waitForRows(id1, 1), await waitForRows(id2, 1)];
  assert.equal(rows1.length, 1, "user 1's request is recorded once");
  assert.equal(rows2.length, 1, "user 2's request is recorded once");
  assert.equal(rows1[0].user_sub, sub1, "user 1's request reached Cube as user 1");
  assert.equal(rows2[0].user_sub, sub2, "user 2's request reached Cube as user 2");
});

// A JWT for a made-up apitest-… subject, signed with a made-up secret (rule 4 of plan 1.4: never a live person). Were
// the proxy to pass the caller's Authorization header on, Cube would refuse it (403) instead of answering the query.
function forgedToken(sub) {
  const part = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
  const now = Math.floor(Date.now() / 1000);
  const head = `${part({ alg: 'HS256', typ: 'JWT' })}.${part({ sub, cubeCloud: { groups: ['all-countries', 'finance'] }, iat: now, exp: now + 300 })}`;
  return `${head}.${createHmac('sha256', randomBytes(32)).update(head).digest('base64url')}`;
}

test('a request with a forged Authorization header still carries the person\'s token', async () => {
  const sub = await ownSub();
  const forgedSub = `apitest-forged-${randomUUID().slice(0, 8)}`;
  const callerId = `apitest-forged-${randomUUID().slice(0, 8)}`;
  for (const authorization of [forgedToken(forgedSub), `Bearer ${forgedToken(forgedSub)}`, 'made-up-not-a-token']) {
    const res = await api('GET', MISSING_MEMBER, undefined, { 'x-request-id': callerId, authorization });
    assert.equal(res.status, 400, 'Cube answered the query itself (the member does not exist), not 403 for the forged token');
  }
  // GET meta with the forged header: Cube answers it with the person's token.
  const meta = await api('GET', '/cubejs-api/v1/meta', undefined, { authorization: forgedToken(forgedSub) });
  assert.equal(meta.status, 200);
  const rows = await waitForRows(callerId, 3);
  assert.equal(rows.length, 3, 'one row per request');
  for (const r of rows) assert.equal(r.user_sub, sub, 'the row names the person, never the forged subject');
});

// Plan 2.7 package 3: the cancel route takes the caller's id, looks it up in this session only, and answers with
// only the count Cube reports as cancelled, never Cube's own answer.
test('query-cancel without the CSRF token is refused with 403', async () => {
  const res = await api('DELETE', `/cubejs-api/v1/running-query/apitest-csrf-${randomUUID().slice(0, 8)}`, undefined,
    { 'x-csrf-token': undefined });
  assert.equal(res.status, 403);
  assert.deepEqual(res.body, { error: 'Request refused' });
});

test("cancelling by a caller's id of a finished query answers only {cancelled: 0}, again and by minted id", async () => {
  const callerId = `apitest-cancel-${randomUUID().slice(0, 8)}`;
  assert.equal((await api('GET', MISSING_MEMBER, undefined, { 'x-request-id': callerId })).status, 400);
  const rows = await waitForRows(callerId, 1);
  assert.equal(rows.length, 1);
  for (const id of [callerId, callerId, rows[0].request_id]) {
    const res = await api('DELETE', `/cubejs-api/v1/running-query/${id}`);
    assert.equal(res.status, 200, `running-query/${id.slice(0, 24)}`);
    assert.deepEqual(res.body, { cancelled: 0 });
  }
});

test("another person cancelling by the caller's id or the minted id answers {cancelled: 0}", async (t) => {
  const callerId = `apitest-cancel-other-${randomUUID().slice(0, 8)}`;
  assert.equal((await api('GET', MISSING_MEMBER, undefined, { 'x-request-id': callerId })).status, 400);
  const rows = await waitForRows(callerId, 1);
  assert.equal(rows.length, 1);
  const { jar } = await signIn(testUser(2));
  t.after(async () => {
    const m = await me(jar);
    if (m.status === 200) await logout(jar, m.body.csrfToken);
  });
  const m2 = await me(jar);
  assert.equal(m2.status, 200);
  const cancel = async (id) => {
    const res = await fetch(BASE + `/cubejs-api/v1/running-query/${id}`, {
      method: 'DELETE',
      headers: { cookie: jar.header('/cubejs-api/v1/running-query'), 'x-csrf-token': m2.body.csrfToken, origin: BASE },
      signal: AbortSignal.timeout(30_000),
    });
    return { status: res.status, body: await res.json() };
  };
  for (const id of [callerId, rows[0].request_id]) {
    assert.deepEqual(await cancel(id), { status: 200, body: { cancelled: 0 } }, `running-query/${id.slice(0, 24)}`);
  }
});
