// Behaviour decided when the server became the platform service (package 4 of the 1.1 plan): a null name, query or
// viz (or an empty viz) is refused with 400 (it used to answer 500); a name that is not a string is refused with 400
// (the old server stored its text form and answered 201, or 200 for a PUT); reordering the tiles of a dashboard
// that does not exist answers 404 (it used to answer 204); deleting a report or dashboard that does not exist still
// answers 204. An id above what a serial column holds is refused with 400 wherever a dashboard's route takes one (it used
// to answer 500; task 1.1.14; a report's own path is in reports.test.mjs).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { api, objects, uniqueName, deletedReportId, deletedDashboardId, QUERY, useSession } from './lib.mjs';

// Signed in for the whole file (plan 1.3 package 3): api() sends the session's cookie, CSRF token and Origin.
useSession();

test('a report with a null or non-string name, or a null query or viz, is refused with 400', async (t) => {
  const o = objects(t);
  // Bodies about the name itself cannot carry an apitest- name; every other body does.
  const bodies = [
    { name: null, query: QUERY },
    { name: 5, query: QUERY },
    { name: true, query: QUERY },
    { name: ['apitest-array'], query: QUERY },
    { name: { n: 'apitest-object' }, query: QUERY },
    { name: uniqueName('nullquery'), query: null },
    { name: uniqueName('nullviz'), query: QUERY, viz: null },
    { name: uniqueName('emptyviz'), query: QUERY, viz: '' },
  ];
  for (const body of bodies) {
    const res = await api('POST', '/api/reports', body);
    o.adoptReport(res); // if the server wrongly created it, it is still deleted after the test
    assert.equal(res.status, 400, `POST ${JSON.stringify(body)}`);
    assert.equal(typeof res.body.error, 'string');
  }
  const c = await o.report({ viz: { type: 'line' } });
  for (const body of bodies) {
    const res = await api('PUT', `/api/reports/${c.id}`, body);
    assert.equal(res.status, 400, `PUT ${JSON.stringify(body)}`);
  }
  const after = await api('GET', `/api/reports/${c.id}`);
  assert.equal(after.body.name, c.name, 'a refused PUT changes nothing');
  assert.deepEqual(after.body.viz, { type: 'line' });
});

test('a dashboard with a null or non-string name is refused with 400', async (t) => {
  const o = objects(t);
  const bodies = [{ name: null }, { name: 7 }, { name: false }, { name: ['apitest-array'] }, { name: {} }];
  for (const body of bodies) {
    const res = await api('POST', '/api/dashboards', body);
    o.adoptDashboard(res);
    assert.equal(res.status, 400, `POST ${JSON.stringify(body)}`);
    assert.equal(typeof res.body.error, 'string');
  }
  const d = await o.dashboard();
  for (const body of bodies) {
    const res = await api('PUT', `/api/dashboards/${d.id}`, body);
    assert.equal(res.status, 400, `PUT ${JSON.stringify(body)}`);
  }
  assert.equal((await api('GET', `/api/dashboards/${d.id}`)).body.name, d.name, 'a refused PUT changes nothing');
});

test('an id above 2147483647 is refused with 400 as a dashboard, a tile, a report_id and in itemIds, and changes nothing', async (t) => {
  const o = objects(t);
  const d = await o.dashboard();
  const c = await o.report();
  const tile = await o.tile(d.id, c.id);
  const before = (await api('GET', `/api/dashboards/${d.id}`)).body;
  const above = 2147483648;
  for (const [method, path, body] of [
    ['GET', `/api/dashboards/${above}`],
    ['PUT', `/api/dashboards/${above}`, { name: uniqueName('badid') }],
    ['PUT', `/api/dashboards/${above}`, { folder_id: null }],
    ['DELETE', `/api/dashboards/${above}`],
    ['POST', `/api/dashboards/${above}/items`, { report_id: c.id }],
    ['POST', `/api/dashboards/${d.id}/items`, { report_id: above }],
    ['POST', `/api/dashboards/${d.id}/items`, { report_id: String(above) }],
    ['PUT', `/api/dashboards/${above}/items/${tile.id}`, { width: 2 }],
    ['PUT', `/api/dashboards/${d.id}/items/${above}`, { width: 2 }],
    ['DELETE', `/api/dashboards/${above}/items/${tile.id}`],
    ['DELETE', `/api/dashboards/${d.id}/items/${above}`],
    ['PUT', `/api/dashboards/${above}/order`, { itemIds: [tile.id] }],
    ['PUT', `/api/dashboards/${d.id}/order`, { itemIds: [tile.id, above] }],
  ]) {
    const res = await api(method, path, body);
    assert.deepEqual([res.status, res.body], [400, { error: 'bad id' }], `${method} ${path} ${JSON.stringify(body)}`);
  }
  assert.deepEqual((await api('GET', `/api/dashboards/${d.id}`)).body, before);
});

test('reordering the tiles of a dashboard the test deleted answers 404', async (t) => {
  const o = objects(t);
  const d = await o.dashboard();
  const c = await o.report();
  const tile = await o.tile(d.id, c.id);
  assert.equal((await api('DELETE', `/api/dashboards/${d.id}`)).status, 204);
  for (const itemIds of [[tile.id], []]) {
    const res = await api('PUT', `/api/dashboards/${d.id}/order`, { itemIds });
    assert.equal(res.status, 404, JSON.stringify(itemIds));
    assert.deepEqual(res.body, { error: 'Not found' });
  }
  const gone = await deletedDashboardId(t);
  assert.equal((await api('PUT', `/api/dashboards/${gone}/order`, { itemIds: [] })).status, 404);
  // The checks of the body still come first: a bad itemIds is 400 whether or not the dashboard exists.
  assert.equal((await api('PUT', `/api/dashboards/${gone}/order`, { itemIds: 'x' })).status, 400);
});

test('deleting a report or a dashboard the test deleted answers 204 again', async (t) => {
  const report = await deletedReportId(t);
  const dashboard = await deletedDashboardId(t);
  const c = await api('DELETE', `/api/reports/${report}`);
  assert.equal(c.status, 204);
  assert.equal(c.body, null);
  const d = await api('DELETE', `/api/dashboards/${dashboard}`);
  assert.equal(d.status, 204);
  assert.equal(d.body, null);
});
