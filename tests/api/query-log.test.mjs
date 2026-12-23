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

test('a limit that is a number but not whole is refused with 400; what is no number, 0 or out of range is not', async () => {
  for (const limit of ['1.5', '0.5', '-1.5', '5000.5']) {
    const res = await api('GET', `/api/query-log?limit=${limit}`);
    assert.deepEqual([res.status, res.body], [400, { error: 'limit must be a whole number' }], limit);
  }
  for (const [limit, most] of [['abc', 100], ['0', 100], ['', 100], ['-5', 1], ['2.0', 2]]) {
    const res = await api('GET', `/api/query-log?limit=${limit}`);
    assert.equal(res.status, 200, `limit=${limit}`);
    assert.ok(res.body.length <= most, `limit=${limit}`);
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

test('query history combines filters and looks up an individual record', async () => {
  const latest = await api('GET', '/api/query-log?limit=1');
  assert.equal(latest.status, 200);
  const [row] = latest.body;
  // An unused copy can have an empty log. Never depend on a particular test running first.
  if (!row) {
    const empty = await api('GET', '/api/query-log?id=9223372036854775807');
    assert.deepEqual([empty.status, empty.body], [200, []]);
    return;
  }
  assert.equal(typeof row.id, 'string');
  for (const key of ['queue_wait_ms', 'cache_hit', 'username', 'api_type', 'query', 'sql', 'error']) {
    assert.ok(key in row);
  }
  const at = Date.parse(row.at);
  const filters = new URLSearchParams({
    id: row.id, status: row.status,
    from: new Date(at).toISOString(), to: new Date(at + 1).toISOString(),
  });
  if (row.api_type === null) filters.set('api', 'missing');
  else if (row.api_type && row.api_type.length <= 64 && row.api_type !== 'missing') filters.set('api', row.api_type);
  if (row.user_sub && row.user_sub.length <= 255) filters.set('user', row.user_sub);
  if (row.duration_ms !== null && row.duration_ms >= 0) {
    filters.set('minMs', row.duration_ms);
    filters.set('maxMs', row.duration_ms);
  }
  const one = await api('GET', '/api/query-log?' + filters);
  assert.equal(one.status, 200);
  assert.equal(one.headers.get('cache-control'), 'no-store');
  assert.deepEqual(one.body.map((r) => r.id), [row.id]);
  filters.set('to', new Date(at).toISOString());
  filters.delete('from');
  const before = await api('GET', '/api/query-log?' + filters);
  assert.deepEqual([before.status, before.body], [200, []]);
});

test('bad query history filters return 400', async () => {
  for (const query of ['user=a&user=b', 'api=', 'minMs=-1', 'maxMs=1.5', 'from=2026-12-01', 'id=0']) {
    const res = await api('GET', '/api/query-log?' + query);
    assert.equal(res.status, 400, query);
  }
});

test('query performance buckets reconcile with totals and link to history without returning query details', async () => {
  for (const [hours, count] of [[1, 60], [24, 24], [168, 7]]) {
    const res = await api('GET', '/api/query-performance?hours=' + hours);
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('cache-control'), 'no-store');
    const { series, slowest, total, successes, errors, accelerated, p50Ms, p95Ms } = res.body;
    assert.equal(successes + errors, total);
    assert.ok(accelerated <= successes);
    assert.equal(series.length, count);
    assert.equal(series.reduce((n, p) => n + p.total, 0), total);
    assert.equal(series.reduce((n, p) => n + p.errors, 0), errors);
    assert.ok(slowest.length <= 10);
    for (const row of slowest) {
      assert.deepEqual(Object.keys(row).sort(), ['accelerated', 'apiType', 'at', 'durationMs', 'id', 'status']);
      assert.equal(typeof row.id, 'string');
    }
    if (slowest.length) {
      assert.ok(p50Ms >= 0 && p50Ms <= p95Ms && p95Ms <= slowest[0].durationMs);
      const detail = await api('GET', '/api/query-log?id=' + slowest[0].id);
      assert.equal(detail.body[0].id, slowest[0].id);
    } else {
      assert.deepEqual([p50Ms, p95Ms], [null, null]);
    }
  }
});
