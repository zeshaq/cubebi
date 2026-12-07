// The Cube proxy under /cubejs-api/v1/: listed endpoints are forwarded, others refused; the query-cancel route and its
// id check; the request id the proxy mints. The checks of the proxy path that scripts/verify.sh made through the open
// routes until plan 1.3 package 3 are here now (verify.sh never signs in and queries Cube from inside the network).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { api, useSession } from './lib.mjs';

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

test('the query-cancel route reaches Cube: a well-formed id of no running query answers 200', async () => {
  const res = await api('DELETE', `/cubejs-api/v1/running-query/apitest-no-such-query-${randomUUID().slice(0, 8)}`);
  assert.equal(res.status, 200);
});

// The query-log rows whose request id ends with the caller's id (Cube may append "-span-N").
async function rowsFor(callerId) {
  const res = await api('GET', '/api/query-log?limit=1000');
  assert.equal(res.status, 200);
  const suffix = new RegExp(`-${callerId}(-span-[0-9]+)?$`);
  return res.body.filter((r) => suffix.test(r.request_id || ''));
}

test('the proxy mints every request id: a UUID with the caller\'s id as a suffix, a new one per request, and signs as cubebi-web', async () => {
  const callerId = `apitest-rid-${randomUUID().slice(0, 8)}`;
  const load = () => api('GET', `/cubejs-api/v1/load?query=${encodeURIComponent(JSON.stringify({ measures: ['sales.apitest_no_such_member'] }))}`,
    undefined, { 'x-request-id': callerId });
  // Two requests with the same caller id: Cube answers each at once (400, the member does not exist).
  assert.deepEqual([(await load()).status, (await load()).status], [400, 400]);
  const deadline = Date.now() + 20_000; // Cube's logger posts every 2 seconds; allow for a busy host
  let rows = [];
  while (Date.now() < deadline) {
    rows = await rowsFor(callerId);
    if (rows.length >= 2) break;
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
  assert.equal(rows.length, 2, 'one row per request');
  const minted = new RegExp(`^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}-${callerId}(-span-[0-9]+)?$`);
  for (const r of rows) {
    assert.match(r.request_id, minted);
    assert.equal(r.status, 'error');
    assert.equal(r.user_sub, 'cubebi-web');
  }
  assert.notEqual(rows[0].request_id.slice(0, 36), rows[1].request_id.slice(0, 36), 'each request has its own id');
});
