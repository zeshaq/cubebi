// Dashboard content files (task 2.9.1, F1 and F4): export a published dashboard, apply it as a copy, and refuse a bad file.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { BASE, api, objects, QUERY, useSession } from './lib.mjs';

useSession();

const UID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const FILE_TYPE = { 'Content-Type': 'application/vnd.cubebi.dashboard+json' };
const applyCopy = (text) => api('POST', '/api/content/apply?mode=copy', text, FILE_TYPE);

test('an exported F1 file restores deleted content as private unpublished copies', async (t) => {
  const o = objects(t);
  const d = await o.dashboard({ everyone: null, description: 'made by the API tests' });
  const c = await o.report({ everyone: null, description: 'made by the API tests', viz: { type: 'table' } });
  await o.tile(d.id, c.id);
  const me = (await api('GET', '/api/me')).body;

  const path = `/api/dashboards/${d.id}`;
  const revision = (await api('GET', path + '/draft')).body.revision;
  const change = { method: 'PUT', path, body: { name: 'draft only', description: '', date_range: null } };
  assert.equal((await api('PUT', path + '/draft', { revision, change })).status, 200);

  const exported = await api('GET', `/api/dashboards/${d.id}/export`);
  assert.equal(exported.status, 200);
  assert.match(exported.headers.get('cache-control') ?? '', /no-store/);
  const file = exported.body;
  assert.match(exported.headers.get('content-disposition') ?? '', /dashboard.json/);
  assert.ok(!JSON.stringify(file).includes(me.sub));
  assert.ok(!JSON.stringify(file).includes('owner_sub'));
  assert.ok(!JSON.stringify(file).includes('folder_id'));
  assert.deepEqual(Object.keys(file), ['format', 'formatVersion', 'dashboard', 'reports']);
  assert.equal(file.format, 'cubebi-dashboard');
  assert.equal(file.formatVersion, 1);
  assert.deepEqual(Object.keys(file.dashboard), ['uid', 'document']);
  assert.match(file.dashboard.uid, UID);
  assert.equal(file.dashboard.document.formatVersion, 1);
  assert.equal(file.dashboard.document.title, d.name);
  assert.equal(file.dashboard.document.description, d.description);
  assert.deepEqual(file.dashboard.document.settings, { crossFilter: false, dateRange: null, timeZone: null });
  assert.equal(file.dashboard.document.widgets.length, 1);
  assert.equal(file.dashboard.document.widgets[0].id, 'chart-1');
  assert.equal(file.dashboard.document.widgets[0].report, c.uid);
  assert.equal(file.reports.length, 1);
  assert.deepEqual(Object.keys(file.reports[0]), ['uid', 'name', 'description', 'queryKind', 'query', 'viz']);
  assert.deepEqual(file.reports[0], {
    uid: c.uid, name: c.name, description: c.description, queryKind: 'json', query: QUERY, viz: { type: 'table' },
  });

  const update = await api('POST', '/api/content/apply?mode=update', file);
  assert.equal(update.status, 400);
  assert.equal((await api('GET', path + '/draft')).body.name, 'draft only');
  // Prove the file is self-contained, including the report definition.
  assert.equal((await api('DELETE', path)).status, 204);
  assert.equal((await api('DELETE', '/api/reports/' + c.id)).status, 204);
  assert.equal((await api('GET', path)).status, 404);
  assert.equal((await api('GET', '/api/reports/' + c.id)).status, 404);
  const applied = await applyCopy(file);
  o.adoptDashboard(applied);
  assert.equal(applied.status, 201);
  assert.deepEqual(Object.keys(applied.body), ['id']);
  assert.ok(Number.isInteger(applied.body.id) && applied.body.id > 0 && applied.body.id !== d.id);

  const draft = await api('GET', `/api/dashboards/${applied.body.id}/draft`);
  if (draft.status === 200 && Array.isArray(draft.body.items)) {
    for (const item of draft.body.items) {
      if (item.report && Number.isInteger(item.report.id)) o.adoptReport({ status: 201, body: { id: item.report.id } });
    }
  }
  assert.equal(draft.status, 200);
  assert.equal(draft.body.id, applied.body.id);
  assert.equal(draft.body.name, d.name);
  assert.equal(draft.body.description, d.description);
  assert.equal(draft.body.published_version, 0);
  assert.equal(draft.body.unpublished, true);
  assert.equal(draft.body.folder_id, null);
  assert.equal(draft.body.access, 'full');
  assert.equal(draft.body.everyone_access, null);
  assert.equal(draft.body.owner_sub, me.sub);
  assert.equal(draft.body.items.length, 1);
  const copy = draft.body.items[0].report;
  assert.ok(copy, 'the copied dashboard shows its copied report');
  assert.notEqual(copy.id, c.id);
  assert.match(copy.uid, UID);
  assert.notEqual(copy.uid, c.uid);
  assert.equal(copy.name, c.name);
  assert.equal(copy.description, c.description);
  assert.deepEqual(copy.query, QUERY);
  assert.deepEqual(copy.viz, { type: 'table' });
  assert.equal(copy.folder_id, null);
  assert.equal(copy.access, 'full');
  assert.equal(copy.everyone_access, null);
  assert.equal(copy.owner_sub, me.sub);
  const imported = `/api/dashboards/${applied.body.id}`;
  assert.equal((await api('GET', imported + '/export')).status, 409);
  assert.equal((await api('POST', imported + '/publish', { revision: draft.body.revision })).status, 200);
  const roundTrip = await api('GET', imported + '/export');
  assert.equal(roundTrip.status, 200);
  assert.notEqual(roundTrip.body.dashboard.uid, file.dashboard.uid);
  assert.equal(roundTrip.body.dashboard.document.widgets[0].report, copy.uid);
  assert.equal(roundTrip.body.reports[0].uid, copy.uid);
  const expected = structuredClone(file);
  expected.dashboard.uid = roundTrip.body.dashboard.uid;
  expected.reports[0].uid = copy.uid;
  expected.dashboard.document.widgets[0].report = copy.uid;
  assert.deepEqual(roundTrip.body, expected);
});

test('apply as a copy refuses invalid file content with 400 and creates nothing', async (t) => {
  const o = objects(t);
  for (const text of ['not json', '{"format":"cubebi-dashboard","formatVersion":1}']) {
    const res = await applyCopy(text);
    o.adoptDashboard(res);
    assert.equal(res.status, 400, text);
    assert.equal(typeof res.body.error, 'string');
    assert.ok(res.body.error.length > 0);
  }
});

test('a browser approval allows one cookie-free private copy through the proxy', async (t) => {
  const o = objects(t);
  const d = await o.dashboard({ everyone: null });
  const file = (await api('GET', '/api/dashboards/' + d.id + '/export')).body;
  const body = JSON.stringify(file);
  const hash = value => createHash('sha256').update(value).digest('hex');
  const verifier = randomBytes(32).toString('hex');
  const digest = hash(body);
  const approval = await api('POST', '/api/content/approve', { challenge: hash(verifier + ':' + digest) });
  assert.equal(approval.status, 200);
  assert.equal(approval.headers.get('cache-control'), 'no-store');
  const authorization = 'Content ' + approval.body.code + '.' + verifier + '.' + digest;
  const submit = () => fetch(BASE + '/api/content/apply?mode=copy', {
    method: 'POST', redirect: 'error', headers: { ...FILE_TYPE, authorization }, body,
  });
  const first = await submit();
  const copy = await first.json();
  o.adoptDashboard({ status: first.status, body: copy });
  assert.equal(first.status, 201);
  assert.notEqual(copy.id, d.id);
  assert.equal((await submit()).status, 401);
});
