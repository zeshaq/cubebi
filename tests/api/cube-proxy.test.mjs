// The Cube proxy under /cubejs-api/v1/: listed endpoints are forwarded, others refused; the query-cancel id check.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { api } from './lib.mjs';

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
  for (const [method, path] of [['GET', 'run-scheduled-refresh'], ['POST', 'pre-aggregations/jobs'],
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
