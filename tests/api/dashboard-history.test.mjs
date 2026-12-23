// /api/dashboards/:id/draft and /versions: draft history (task 2.1.3). A dashboard made with
// draft:true is unpublished; PUT /draft replays one PUT /api/dashboards/:id change against the draft
// only, POST /publish makes the draft the published version, and POST /restore copies a version back
// into the draft without publishing it. Every write names the revision it was made from; a stale one
// is 409 and changes nothing.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { api, objects, uniqueName, useSession } from './lib.mjs';

// Signed in for the whole file (plan 1.3 package 3): api() sends the session's cookie, CSRF token and Origin.
useSession();

const getDraft = (id) => api('GET', `/api/dashboards/${id}/draft`);
const getVersions = (id) => api('GET', `/api/dashboards/${id}/versions`);
const publish = (id, revision) => api('POST', `/api/dashboards/${id}/publish`, { revision });
const restore = (id, revision, number) => api('POST', `/api/dashboards/${id}/restore`, { revision, number });
const putDraft = (id, revision, body) =>
  api('PUT', `/api/dashboards/${id}/draft`, {
    revision,
    change: { method: 'PUT', path: `/api/dashboards/${id}`, body: { description: '', date_range: null, ...body } },
  });

async function draftDashboard(t, name = uniqueName('draft')) {
  const d = await objects(t).dashboard({ name, draft: true });
  assert.equal(d.name, name);
  return d;
}

test('POST /api/dashboards with draft:true starts unpublished', async (t) => {
  const d = await draftDashboard(t);
  const res = await getDraft(d.id);
  assert.equal(res.status, 200);
  assert.equal(res.body.id, d.id);
  assert.equal(res.body.name, d.name);
  assert.ok(Number.isInteger(res.body.revision), 'the draft carries a revision');
  assert.equal(res.body.published_version, 0);
  assert.equal(res.body.unpublished, true);
  assert.equal(res.body.description, '');
  assert.equal(res.body.date_range, null);
  assert.deepEqual((await getVersions(d.id)).body, [], 'nothing is published yet');
});

test('PUT /draft changes only the draft, not the published dashboard', async (t) => {
  const d = await draftDashboard(t);
  const before = (await getDraft(d.id)).body;
  await publish(d.id, before.revision);
  const name = uniqueName('draft-edited');
  const res = await putDraft(d.id, (await getDraft(d.id)).body.revision, { name, description: 'draft only', date_range: 'last 6 months' });
  assert.equal(res.status, 200);
  assert.deepEqual([res.body.name, res.body.description, res.body.date_range], [name, 'draft only', 'last 6 months']);
  assert.ok(Number.isInteger(res.body.revision) && res.body.revision > before.revision, 'the revision moves');
  assert.deepEqual([res.body.published_version, res.body.unpublished], [1, true]);
  const published = (await api('GET', `/api/dashboards/${d.id}`)).body;
  assert.deepEqual([published.name, published.description, published.date_range], [d.name, '', null], 'the published dashboard is untouched');
  assert.deepEqual((await getDraft(d.id)).body, res.body, 'the draft reads back as saved');
});

test('malformed draft changes are refused with 400 and change nothing', async (t) => {
  const d = await draftDashboard(t);
  const before = (await getDraft(d.id)).body;
  const attempts = [
    { revision: before.revision, change: { method: 'POST', path: `/api/dashboards/${d.id}`, body: { name: uniqueName('bad') } } },
    { revision: before.revision, change: { method: 'PUT', path: `/api/dashboards/${d.id + 1}`, body: { name: uniqueName('bad') } } },
    { revision: before.revision, change: { method: 'PUT', path: `/api/dashboards/${d.id}`, body: { description: 'no name' } } },
  ];
  for (const body of attempts) {
    assert.equal((await api('PUT', `/api/dashboards/${d.id}/draft`, body)).status, 400, JSON.stringify(body));
  }
  assert.deepEqual((await getDraft(d.id)).body, before, 'a refused change leaves the draft as it was');
});

test('POST /publish publishes the draft and GET /versions lists it', async (t) => {
  const d = await draftDashboard(t);
  const edited = await putDraft(d.id, (await getDraft(d.id)).body.revision, {
    name: uniqueName('published'),
    description: 'now published',
    date_range: 'last 3 months',
  });
  const res = await publish(d.id, edited.body.revision);
  assert.equal(res.status, 200);
  assert.deepEqual(
    [res.body.published_version, res.body.unpublished, res.body.name, res.body.description, res.body.date_range],
    [1, false, edited.body.name, 'now published', 'last 3 months'],
  );
  const published = (await api('GET', `/api/dashboards/${d.id}`)).body;
  assert.deepEqual([published.name, published.description, published.date_range], [edited.body.name, 'now published', 'last 3 months']);
  const versions = await getVersions(d.id);
  assert.equal(versions.status, 200);
  assert.equal(versions.body.length, 1);
  assert.deepEqual(Object.keys(versions.body[0]).sort(), ['item_count', 'name', 'number', 'published_at', 'published_by_name']);
  assert.equal(versions.body[0].number, 1);
  assert.ok(!Number.isNaN(Date.parse(versions.body[0].published_at)), 'published_at is a time');
  assert.equal(versions.body[0].published_by_name, (await api('GET', '/api/me')).body.username);
});

test('a second edit and publish makes version 2, leaving version 1 in place', async (t) => {
  const d = await draftDashboard(t);
  const first = await publish(d.id, (await getDraft(d.id)).body.revision);
  assert.equal(first.body.published_version, 1);
  const edited = await putDraft(d.id, first.body.revision, { name: uniqueName('second'), description: 'v2' });
  const second = await publish(d.id, edited.body.revision);
  assert.equal(second.status, 200);
  assert.deepEqual([second.body.published_version, second.body.unpublished, second.body.name], [2, false, edited.body.name]);
  assert.deepEqual((await getVersions(d.id)).body.map((v) => v.number), [2, 1]);
});

test('stale revisions are refused with 409 by PUT, publish and restore, and change nothing', async (t) => {
  const d = await draftDashboard(t);
  const published = await publish(d.id, (await getDraft(d.id)).body.revision);
  const edited = await putDraft(d.id, published.body.revision, { name: uniqueName('unpublished'), description: 'stale check' });
  assert.equal(edited.status, 200);
  const stale = published.body.revision;
  assert.equal((await putDraft(d.id, stale, { name: uniqueName('stale') })).status, 409);
  assert.equal((await publish(d.id, stale)).status, 409);
  assert.equal((await restore(d.id, stale, 1)).status, 409);
  const draft = (await getDraft(d.id)).body;
  assert.deepEqual([draft.revision, draft.name, draft.published_version, draft.unpublished], [edited.body.revision, edited.body.name, 1, true]);
  assert.deepEqual((await getVersions(d.id)).body.map((v) => v.number), [1]);
  assert.equal((await api('GET', `/api/dashboards/${d.id}`)).body.name, d.name, 'the published dashboard is still version 1');
});

test('POST /restore copies a version into the draft without publishing it', async (t) => {
  const d = await draftDashboard(t);
  const first = await publish(d.id, (await getDraft(d.id)).body.revision);
  const secondName = uniqueName('restored-from');
  const second = await putDraft(d.id, first.body.revision, { name: secondName, description: 'second' });
  await publish(d.id, second.body.revision);
  const current = await putDraft(d.id, (await getDraft(d.id)).body.revision, { name: uniqueName('unsaved') });
  const res = await restore(d.id, current.body.revision, 1);
  assert.equal(res.status, 200);
  assert.deepEqual([res.body.name, res.body.description, res.body.published_version, res.body.unpublished], [d.name, '', 2, true]);
  assert.ok(res.body.revision > current.body.revision, 'the restore moves the revision');
  assert.equal((await api('GET', `/api/dashboards/${d.id}`)).body.name, secondName, 'restore does not publish');
  assert.deepEqual((await getVersions(d.id)).body.map((v) => v.number), [2, 1]);
  const republished = await publish(d.id, res.body.revision);
  assert.deepEqual([republished.body.published_version, republished.body.name], [3, d.name], 'publishing the restore makes version 3 equal to version 1');
  assert.deepEqual((await getVersions(d.id)).body.map((v) => v.number), [3, 2, 1]);
});

test('restoring the published version discards unpublished changes', async (t) => {
  const d = await draftDashboard(t);
  const published = await publish(d.id, (await getDraft(d.id)).body.revision);
  const edited = await putDraft(d.id, published.body.revision, { name: uniqueName('discarded'), description: 'to discard' });
  assert.equal(edited.body.unpublished, true);
  const res = await restore(d.id, edited.body.revision, published.body.published_version);
  assert.equal(res.status, 200);
  assert.deepEqual([res.body.name, res.body.description, res.body.published_version, res.body.unpublished], [d.name, '', 1, false]);
  assert.equal((await api('GET', `/api/dashboards/${d.id}`)).body.name, d.name);
});

test('drafts are isolated between dashboards', async (t) => {
  const a = await draftDashboard(t);
  const b = await draftDashboard(t);
  const edited = await putDraft(a.id, (await getDraft(a.id)).body.revision, { name: uniqueName('only-a') });
  await publish(a.id, edited.body.revision);
  const other = (await getDraft(b.id)).body;
  assert.deepEqual([other.name, other.published_version, other.unpublished], [b.name, 0, true]);
  assert.deepEqual((await getVersions(b.id)).body, []);
  assert.equal((await api('GET', `/api/dashboards/${b.id}`)).body.name, b.name);
});

test('deleting a draft dashboard removes its draft and versions', async (t) => {
  const d = await draftDashboard(t);
  await publish(d.id, (await getDraft(d.id)).body.revision);
  assert.equal((await api('DELETE', `/api/dashboards/${d.id}`)).status, 204);
  assert.equal((await getDraft(d.id)).status, 404);
  assert.equal((await getVersions(d.id)).status, 404);
  assert.equal((await api('GET', `/api/dashboards/${d.id}`)).status, 404);
});
