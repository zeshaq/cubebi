// GET /api/query-log, and POST /internal/query-log (the receiver for Cube's logger hook), which the proxy answers 404
// through the published address whatever the token (the platform's 403 is checked inside the network by verify.sh).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { api, fakeToken, useSession } from './lib.mjs';

// Signed in for the whole file (plan 1.3 package 3): api() sends the session's cookie, CSRF token and Origin.
useSession();

test('GET /api/query-log answers an array, honours limit and filters by status', async () => {
  const all = await api('GET', '/api/query-log');
  assert.equal(all.status, 200);
  assert.equal(all.headers.get('cache-control'), 'no-store', 'the rows name people');
  assert.ok(Array.isArray(all.body));
  assert.ok(all.body.length <= 100, 'the default limit is 100');
  const two = await api('GET', '/api/query-log?limit=2');
  assert.ok(two.body.length <= 2);
  const big = await api('GET', '/api/query-log?limit=5000');
  assert.equal(big.status, 200);
  assert.ok(big.body.length <= 1000, 'limit is capped at 1000');
  for (const status of ['success', 'error']) {
    const res = await api('GET', `/api/query-log?status=${status}&limit=50`);
    assert.equal(res.status, 200);
    assert.ok(res.body.every((r) => r.status === status), `status=${status}`);
  }
  for (const row of all.body.slice(0, 5)) {
    for (const key of ['id', 'at', 'request_id', 'status', 'event', 'duration_ms', 'used_pre_aggregations']) {
      assert.ok(key in row, `a row has ${key}`);
    }
  }
});

test('POST /internal/query-log without a token is answered 404 by the proxy', async () => {
  const res = await api('POST', '/internal/query-log', { records: [] });
  assert.equal(res.status, 404);
  assert.deepEqual(res.body, { error: 'Not found' });
});

test('POST /internal/query-log with a wrong token of the same length is answered 404 by the proxy', async () => {
  const length = Number(process.env.CUBEBI_INTERNAL_TOKEN_LENGTH);
  assert.ok(Number.isInteger(length) && length > 0,
    'CUBEBI_INTERNAL_TOKEN_LENGTH must give the length of the stack\'s internal token (test-api.sh sets it)');
  const res = await api('POST', '/internal/query-log', { records: [] }, { 'X-Cubebi-Internal': fakeToken(length) });
  assert.equal(res.status, 404);
  assert.deepEqual(res.body, { error: 'Not found' });
});

test('POST /internal/query-log with a wrong token of another length is answered 404 by the proxy', async () => {
  for (const token of ['x', fakeToken(200)]) {
    const res = await api('POST', '/internal/query-log', { records: [] }, { 'X-Cubebi-Internal': token });
    assert.equal(res.status, 404, `a token of length ${token.length}`);
  }
});
