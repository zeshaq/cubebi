// GET /api/query-log and the refusals of POST /internal/query-log (the receiver for Cube's logger hook).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { api, fakeToken } from './lib.mjs';

test('GET /api/query-log answers an array, honours limit and filters by status', async () => {
  const all = await api('GET', '/api/query-log');
  assert.equal(all.status, 200);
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

test('POST /internal/query-log without a token is refused with 403', async () => {
  const res = await api('POST', '/internal/query-log', { records: [] });
  assert.equal(res.status, 403);
  assert.deepEqual(res.body, { error: 'Forbidden' });
});

test('POST /internal/query-log with a wrong token of the same length is refused with 403', async () => {
  const length = Number(process.env.CUBEBI_INTERNAL_TOKEN_LENGTH);
  assert.ok(Number.isInteger(length) && length > 0,
    'CUBEBI_INTERNAL_TOKEN_LENGTH must give the length of the stack\'s internal token (test-api.sh sets it)');
  const res = await api('POST', '/internal/query-log', { records: [] }, { 'X-Cubebi-Internal': fakeToken(length) });
  assert.equal(res.status, 403);
  assert.deepEqual(res.body, { error: 'Forbidden' });
});

test('POST /internal/query-log with a wrong token of another length is refused with 403', async () => {
  for (const token of ['x', fakeToken(200)]) {
    const res = await api('POST', '/internal/query-log', { records: [] }, { 'X-Cubebi-Internal': token });
    assert.equal(res.status, 403, `a token of length ${token.length}`);
  }
});
