// Behaviour decided when the server became the platform service (package 4 of the 1.1 plan): a null name, query or
// viz (or an empty viz) is refused with 400 (it used to answer 500); a name that is not a string is refused with 400
// (the old server stored its text form and answered 201, or 200 for a PUT); reordering the tiles of a dashboard
// that does not exist answers 404 (it used to answer 204); deleting a report or dashboard that does not exist still
// answers 204.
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
