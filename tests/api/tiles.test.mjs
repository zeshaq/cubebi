// Tiles: add, change width, reorder, remove; and the refusals (missing dashboard or report, bad ids, itemIds).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { api, objects, deletedReportId, deletedDashboardId, useSession } from './lib.mjs';

// Signed in for the whole file (plan 1.3 package 3): api() sends the session's cookie, CSRF token and Origin.
useSession();

const tileIds = async (dashboardId) =>
  (await api('GET', `/api/dashboards/${dashboardId}`)).body.items.map((i) => i.id);

test('POST /api/dashboards/:id/items adds tiles at the end, width 1 unless 2', async (t) => {
  const o = objects(t);
  const d = await o.dashboard();
  const c = await o.report();
  const a = await o.tile(d.id, c.id);
  const b = await o.tile(d.id, c.id, 2);
  const x = await o.tile(d.id, c.id, 3);
  assert.equal(a.dashboard_id, d.id);
  assert.equal(a.report_id, c.id);
  assert.deepEqual([a.width, b.width, x.width], [1, 2, 1]);
  assert.deepEqual([a.position, b.position, x.position], [0, 1, 2]);
  assert.deepEqual(await tileIds(d.id), [a.id, b.id, x.id]);
});

test('PUT /api/dashboards/:id/items/:itemId changes the width', async (t) => {
  const o = objects(t);
  const d = await o.dashboard();
  const tile = await o.tile(d.id, (await o.report()).id);
  const wide = await api('PUT', `/api/dashboards/${d.id}/items/${tile.id}`, { width: 2 });
  assert.equal(wide.status, 200);
  assert.equal(wide.body.width, 2);
  const narrow = await api('PUT', `/api/dashboards/${d.id}/items/${tile.id}`, { width: 1 });
  assert.equal(narrow.body.width, 1);
});

test('PUT /api/dashboards/:id/order reorders the tiles', async (t) => {
  const o = objects(t);
  const d = await o.dashboard();
  const c = await o.report();
  const ids = [];
  for (let i = 0; i < 3; i += 1) ids.push((await o.tile(d.id, c.id)).id);
  const reversed = [...ids].reverse();
  const res = await api('PUT', `/api/dashboards/${d.id}/order`, { itemIds: reversed });
  assert.equal(res.status, 204);
  assert.deepEqual(await tileIds(d.id), reversed);
  assert.equal((await api('PUT', `/api/dashboards/${d.id}/order`, { itemIds: [] })).status, 204);
  assert.deepEqual(await tileIds(d.id), reversed);
});

test('DELETE /api/dashboards/:id/items/:itemId removes a tile', async (t) => {
  const o = objects(t);
  const d = await o.dashboard();
  const c = await o.report();
  const a = await o.tile(d.id, c.id);
  const b = await o.tile(d.id, c.id);
  assert.equal((await api('DELETE', `/api/dashboards/${d.id}/items/${a.id}`)).status, 204);
  assert.deepEqual(await tileIds(d.id), [b.id]);
  assert.equal((await api('GET', `/api/reports/${c.id}`)).status, 200, 'the report stays');
});

test('a tile on a dashboard the test deleted is refused with 404', async (t) => {
  const gone = await deletedDashboardId(t);
  const c = await objects(t).report();
  const res = await api('POST', `/api/dashboards/${gone}/items`, { report_id: c.id });
  assert.equal(res.status, 404);
  assert.deepEqual(res.body, { error: 'Referenced item not found' });
});

test('a tile for a report the test deleted is refused with 404', async (t) => {
  const d = await objects(t).dashboard();
  const gone = await deletedReportId(t);
  const res = await api('POST', `/api/dashboards/${d.id}/items`, { report_id: gone });
  assert.equal(res.status, 404);
  assert.deepEqual(await tileIds(d.id), []);
});

test('a tile without a report_id or with bad ids is refused with 400', async (t) => {
  const o = objects(t);
  const d = await o.dashboard();
  const c = await o.report();
  assert.deepEqual((await api('POST', `/api/dashboards/${d.id}/items`, {})).body, { error: 'report_id is required' });
  for (const [path, body] of [
    [`/api/dashboards/${d.id}/items`, { report_id: 'abc' }],
    [`/api/dashboards/${d.id}/items`, { report_id: 0 }],
    ['/api/dashboards/abc/items', { report_id: c.id }],
  ]) {
    const res = await api('POST', path, body);
    assert.equal(res.status, 400, `${path} ${JSON.stringify(body)}`);
  }
  const tile = await o.tile(d.id, c.id);
  for (const path of [`/api/dashboards/${d.id}/items/abc`, `/api/dashboards/0/items/${tile.id}`]) {
    assert.equal((await api('PUT', path, { width: 2 })).status, 400, `PUT ${path}`);
    assert.equal((await api('DELETE', path)).status, 400, `DELETE ${path}`);
  }
});

test('changing a tile the test removed, or one on another dashboard, answers 404', async (t) => {
  const o = objects(t);
  const d = await o.dashboard();
  const other = await o.dashboard();
  const c = await o.report();
  const tile = await o.tile(d.id, c.id);
  const res = await api('PUT', `/api/dashboards/${other.id}/items/${tile.id}`, { width: 2 });
  assert.equal(res.status, 404, 'a tile of another dashboard');
  assert.equal((await api('DELETE', `/api/dashboards/${d.id}/items/${tile.id}`)).status, 204);
  const gone = await api('PUT', `/api/dashboards/${d.id}/items/${tile.id}`, { width: 2 });
  assert.equal(gone.status, 404);
  assert.deepEqual(gone.body, { error: 'Not found' });
});

test('itemIds that is not an array, is too long or holds bad ids is refused with 400', async (t) => {
  const o = objects(t);
  const d = await o.dashboard();
  const c = await o.report();
  const a = await o.tile(d.id, c.id);
  const b = await o.tile(d.id, c.id);
  const tooLong = Array.from({ length: 1001 }, () => a.id);
  for (const body of [{}, { itemIds: 'x' }, { itemIds: { 0: a.id } }, { itemIds: a.id }, { itemIds: null },
    { itemIds: tooLong }]) {
    const res = await api('PUT', `/api/dashboards/${d.id}/order`, body);
    assert.equal(res.status, 400, JSON.stringify(body).slice(0, 60));
    assert.deepEqual(res.body, { error: 'itemIds must be an array of at most 1000 ids' });
  }
  for (const itemIds of [[b.id, 'abc'], [b.id, 0], [b.id, 1.5]]) {
    const res = await api('PUT', `/api/dashboards/${d.id}/order`, { itemIds });
    assert.equal(res.status, 400, JSON.stringify(itemIds));
  }
  assert.deepEqual(await tileIds(d.id), [a.id, b.id], 'a refused reorder changes nothing');
  assert.equal((await api('PUT', '/api/dashboards/abc/order', { itemIds: [a.id] })).status, 400);
});
