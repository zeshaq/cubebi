// /api/charts: create, list, read, update, delete, and the refusals (missing fields, bad ids, missing chart).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { api, objects, uniqueName, deletedChartId, QUERY, useSession } from './lib.mjs';

// Signed in for the whole file (plan 1.3 package 3): api() sends the session's cookie, CSRF token and Origin.
useSession();

test('POST /api/charts creates a chart with defaults', async (t) => {
  const name = uniqueName('chart');
  const c = await objects(t).chart({ name });
  assert.ok(Number.isInteger(c.id) && c.id > 0);
  assert.equal(c.name, name);
  assert.equal(c.description, '');
  assert.deepEqual(c.query, QUERY);
  assert.deepEqual(c.viz, { type: 'table' });
  assert.ok(c.created_at && c.updated_at);
});

test('GET /api/charts lists a new chart and GET /api/charts/:id reads it', async (t) => {
  const c = await objects(t).chart({ description: 'made by the API tests', viz: { type: 'line' } });
  const list = await api('GET', '/api/charts');
  assert.equal(list.status, 200);
  assert.ok(Array.isArray(list.body));
  assert.ok(list.body.some((r) => r.id === c.id && r.name === c.name));
  const one = await api('GET', `/api/charts/${c.id}`);
  assert.equal(one.status, 200);
  assert.deepEqual(one.body, c);
});

test('PUT /api/charts/:id replaces a chart', async (t) => {
  const c = await objects(t).chart();
  const name = uniqueName('renamed');
  const query = { measures: ['sales.units'] };
  const res = await api('PUT', `/api/charts/${c.id}`, { name, description: 'changed', query, viz: { type: 'kpi' } });
  assert.equal(res.status, 200);
  assert.equal(res.body.id, c.id);
  assert.equal(res.body.name, name);
  assert.equal(res.body.description, 'changed');
  assert.deepEqual(res.body.query, query);
  assert.deepEqual(res.body.viz, { type: 'kpi' });
  assert.ok(new Date(res.body.updated_at) >= new Date(c.updated_at));
  const again = await api('GET', `/api/charts/${c.id}`);
  assert.equal(again.body.name, name);
});

test('DELETE /api/charts/:id deletes a chart', async (t) => {
  const c = await objects(t).chart();
  const res = await api('DELETE', `/api/charts/${c.id}`);
  assert.equal(res.status, 204);
  assert.equal((await api('GET', `/api/charts/${c.id}`)).status, 404);
});

test('a chart without a name or a query is refused with 400', async (t) => {
  const o = objects(t);
  // Every body that can carry a name carries an apitest- name; the others are about the missing name itself.
  for (const body of [{ query: QUERY }, { name: '', query: QUERY }, { name: uniqueName('noquery') },
    { name: uniqueName('emptyquery'), query: '' }, {}]) {
    const res = await api('POST', '/api/charts', body);
    o.adoptChart(res); // if the server wrongly created it, it is still deleted after the test
    assert.equal(res.status, 400, JSON.stringify(body));
    assert.match(res.body.error, /is required$/);
  }
});

test('PUT without a name or a query is refused with 400 and changes nothing', async (t) => {
  const c = await objects(t).chart();
  for (const body of [{ query: QUERY }, { name: uniqueName('noquery') }]) {
    const res = await api('PUT', `/api/charts/${c.id}`, body);
    assert.equal(res.status, 400, JSON.stringify(body));
  }
  assert.equal((await api('GET', `/api/charts/${c.id}`)).body.name, c.name);
});

test('bad chart ids are refused with 400', async () => {
  for (const bad of ['abc', '0', '-1', '1.5', '1e3x']) {
    for (const [method, body] of [['GET'], ['PUT', { name: uniqueName('badid'), query: QUERY }], ['DELETE']]) {
      const res = await api(method, `/api/charts/${bad}`, body);
      assert.equal(res.status, 400, `${method} /api/charts/${bad}`);
      assert.deepEqual(res.body, { error: 'bad id' });
    }
  }
});

test('a chart the test deleted is missing: GET and PUT answer 404', async (t) => {
  const gone = await deletedChartId(t);
  assert.equal((await api('GET', `/api/charts/${gone}`)).status, 404);
  const put = await api('PUT', `/api/charts/${gone}`, { name: uniqueName('ghost'), query: QUERY });
  assert.equal(put.status, 404);
  assert.deepEqual(put.body, { error: 'Not found' });
});
