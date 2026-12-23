// /api/dashboards: create, list, read, update, delete, filing a dashboard in a folder, and the refusals.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { api, objects, uniqueName, deletedDashboardId, deletedFolderId, useSession } from './lib.mjs';

// Signed in for the whole file (plan 1.3 package 3): api() sends the session's cookie, CSRF token and Origin.
useSession();

test('POST /api/dashboards creates a dashboard', async (t) => {
  const name = uniqueName('dashboard');
  const d = await objects(t).dashboard({ name, description: 'made by the API tests' });
  assert.ok(Number.isInteger(d.id) && d.id > 0);
  assert.equal(d.name, name);
  assert.equal(d.description, 'made by the API tests');
  assert.equal(d.date_range, null);
  assert.equal(d.owner_sub, (await api('GET', '/api/me')).body.sub, 'the owner is the person who made it');
  assert.deepEqual([d.access, d.everyone_access], ['full', 'full'], 'it is open to everyone (content.mjs has the rules)');
});

test('GET /api/dashboards lists a dashboard with its tile count', async (t) => {
  const o = objects(t);
  const d = await o.dashboard();
  const c = await o.report();
  await o.tile(d.id, c.id);
  await o.tile(d.id, c.id, 2);
  const list = await api('GET', '/api/dashboards');
  assert.equal(list.status, 200);
  const row = list.body.find((r) => r.id === d.id);
  assert.ok(row, 'the new dashboard is listed');
  assert.equal(row.item_count, 2);
});

test('GET /api/dashboards/:id reads a dashboard with its tiles and their reports', async (t) => {
  const o = objects(t);
  const d = await o.dashboard();
  const c = await o.report();
  const tile = await o.tile(d.id, c.id, 2);
  const res = await api('GET', `/api/dashboards/${d.id}`);
  assert.equal(res.status, 200);
  assert.equal(res.body.name, d.name);
  assert.equal(res.body.items.length, 1);
  assert.equal(res.body.items[0].id, tile.id);
  assert.equal(res.body.items[0].width, 2);
  assert.equal(res.body.items[0].report.id, c.id);
  assert.equal(res.body.items[0].report.name, c.name);
});

test('PUT /api/dashboards/:id updates name, description and date range', async (t) => {
  const d = await objects(t).dashboard();
  const name = uniqueName('renamed');
  const res = await api('PUT', `/api/dashboards/${d.id}`, { name, description: 'changed', date_range: 'last 6 months' });
  assert.equal(res.status, 200);
  assert.equal(res.body.name, name);
  assert.equal(res.body.description, 'changed');
  assert.equal(res.body.date_range, 'last 6 months');
  const cleared = await api('PUT', `/api/dashboards/${d.id}`, { name });
  assert.equal(cleared.status, 200);
  assert.equal(cleared.body.date_range, null);
  assert.equal(cleared.body.description, '');
});

test('DELETE /api/dashboards/:id deletes a dashboard and its tiles, not its reports', async (t) => {
  const o = objects(t);
  const d = await o.dashboard();
  const c = await o.report();
  await o.tile(d.id, c.id);
  assert.equal((await api('DELETE', `/api/dashboards/${d.id}`)).status, 204);
  assert.equal((await api('GET', `/api/dashboards/${d.id}`)).status, 404);
  assert.equal((await api('GET', `/api/reports/${c.id}`)).status, 200);
});

test('a dashboard without a name is refused with 400', async (t) => {
  const o = objects(t);
  // None of these bodies can carry an apitest- name: each is about the missing name.
  for (const body of [{}, { name: '' }, { description: 'no name' }]) {
    const res = await api('POST', '/api/dashboards', body);
    o.adoptDashboard(res); // if the server wrongly created it, it is still deleted after the test
    assert.equal(res.status, 400, JSON.stringify(body));
    assert.deepEqual(res.body, { error: 'name is required' });
  }
  const d = await o.dashboard();
  assert.equal((await api('PUT', `/api/dashboards/${d.id}`, { description: 'x' })).status, 400);
});

test('bad dashboard ids are refused with 400', async () => {
  for (const bad of ['abc', '0', '-2', '2.5']) {
    for (const [method, body] of [['GET'], ['PUT', { name: uniqueName('badid') }], ['DELETE']]) {
      const res = await api(method, `/api/dashboards/${bad}`, body);
      assert.equal(res.status, 400, `${method} /api/dashboards/${bad}`);
      assert.deepEqual(res.body, { error: 'bad id' });
    }
  }
});

test('a dashboard the test deleted is missing: GET and PUT answer 404', async (t) => {
  const gone = await deletedDashboardId(t);
  assert.equal((await api('GET', `/api/dashboards/${gone}`)).status, 404);
  const put = await api('PUT', `/api/dashboards/${gone}`, { name: uniqueName('ghost') });
  assert.equal(put.status, 404);
  assert.deepEqual(put.body, { error: 'Not found' });
});

test('a body with only folder_id files a dashboard; its tiles, and where their reports are, stay as they were', async (t) => {
  const o = objects(t);
  const [f, elsewhere] = [await o.folder(), await o.folder()];
  const d = await o.dashboard({ description: 'made by the API tests' });
  assert.equal(d.folder_id, null, 'a new dashboard is in no folder');
  const c = await o.report();
  await o.tile(d.id, c.id, 2);
  assert.equal((await api('PUT', `/api/reports/${c.id}`, { folder_id: elsewhere.id })).status, 200);
  const put = (body) => api('PUT', `/api/dashboards/${d.id}`, body);
  const read = async () => (await api('GET', `/api/dashboards/${d.id}`)).body;
  const save = { name: d.name, description: d.description, date_range: 'last 6 months' };
  assert.equal((await put(save)).body.folder_id, null);
  const before = await read();
  const filed = await put({ folder_id: f.id });
  assert.deepEqual([filed.status, filed.body.folder_id, filed.body.description, filed.body.date_range], [200, f.id, d.description, 'last 6 months']);
  const after = await read();
  assert.deepEqual({ ...after, folder_id: null, updated_at: null }, { ...before, updated_at: null }, 'only its place changed');
  assert.deepEqual([after.folder_id, after.items[0].report.folder_id], [f.id, elsewhere.id], 'the tile opens a report filed elsewhere');
  assert.equal((await api('GET', '/api/dashboards')).body.find((r) => r.id === d.id).folder_id, f.id, 'the list says the place');
  // An ordinary save, which names no folder, leaves the dashboard where it is; one that names it moves it.
  const saved = await put({ ...save, date_range: 'last 7 days' });
  assert.deepEqual([saved.status, saved.body.folder_id, saved.body.date_range], [200, f.id, 'last 7 days']);
  assert.deepEqual([(await put({ ...save, folder_id: null })).body.folder_id, (await put({ ...save, folder_id: f.id })).body.folder_id], [null, f.id]);
  assert.equal((await put({ folder_id: null })).body.folder_id, null);
});

test('a folder that is not there is 404 and one that is no id 400; neither changes the dashboard', async (t) => {
  const o = objects(t);
  const d = await o.dashboard();
  const before = (await api('GET', `/api/dashboards/${d.id}`)).body;
  const gone = await deletedFolderId(t);
  for (const body of [{ folder_id: gone }, { name: uniqueName('lost'), description: 'x', folder_id: gone }]) {
    const res = await api('PUT', `/api/dashboards/${d.id}`, body);
    assert.deepEqual([res.status, res.body], [404, { error: 'Referenced item not found' }]);
  }
  for (const folder_id of [0, -1, 1.5, 2147483648, '1', false, [], {}]) {
    for (const body of [{ folder_id }, { name: d.name, folder_id }]) {
      const res = await api('PUT', `/api/dashboards/${d.id}`, body);
      assert.deepEqual([res.status, res.body], [400, { error: 'folder_id must be null or a positive integer' }], JSON.stringify(folder_id));
    }
  }
  assert.deepEqual((await api('GET', `/api/dashboards/${d.id}`)).body, before);
  const missing = await deletedDashboardId(t);
  assert.equal((await api('PUT', `/api/dashboards/${missing}`, { folder_id: null })).status, 404);
});
