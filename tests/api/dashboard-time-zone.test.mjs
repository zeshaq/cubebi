import { test } from 'node:test';
import assert from 'node:assert/strict';
import { api, objects, useSession } from './lib.mjs';

useSession();

const zoneOf = (layout) => ('timeZone' in layout ? layout.timeZone : null);
const getLayout = async (id) => (await api('GET', `/api/dashboards/${id}`)).body.layout;
const putLayout = (id, layout) => api('PUT', `/api/dashboards/${id}`, { layout });
const getDraft = (id) => api('GET', `/api/dashboards/${id}/draft`);
const getVersions = (id) => api('GET', `/api/dashboards/${id}/versions`);
const publish = (id, revision) => api('POST', `/api/dashboards/${id}/publish`, { revision });
const restore = (id, revision, number) => api('POST', `/api/dashboards/${id}/restore`, { revision, number });
const putDraftLayout = (id, revision, layout) =>
  api('PUT', `/api/dashboards/${id}/draft`, {
    revision,
    change: { method: 'PUT', path: `/api/dashboards/${id}`, body: { layout } },
  });
const draftRevision = async (id) => (await getDraft(id)).body.revision;

async function setZone(id, timeZone) {
  const layout = await getLayout(id);
  layout.timeZone = timeZone;
  const res = await putLayout(id, layout);
  assert.equal(res.status, 200);
  return res;
}

async function setDraftZone(id, timeZone) {
  const layout = (await getDraft(id)).body.layout;
  layout.timeZone = timeZone;
  const res = await putDraftLayout(id, await draftRevision(id), layout);
  assert.equal(res.status, 200);
  return res;
}

test('a new dashboard has no time zone', async (t) => {
  const d = await objects(t).dashboard();
  assert.equal(zoneOf(await getLayout(d.id)), null);
});

test('PUT /api/dashboards/:id with layout.timeZone UTC persists it', async (t) => {
  const d = await objects(t).dashboard();
  const before = await getLayout(d.id);
  await setZone(d.id, 'UTC');
  const after = await getLayout(d.id);
  assert.equal(zoneOf(after), 'UTC');
  assert.deepEqual(after.widgets, before.widgets);
  assert.equal(after.crossFilter, before.crossFilter);
});

test('PUT layout without timeZone leaves the time zone unchanged', async (t) => {
  const d = await objects(t).dashboard();
  await setZone(d.id, 'UTC');
  const layout = await getLayout(d.id);
  delete layout.timeZone;
  assert.equal((await putLayout(d.id, layout)).status, 200);
  assert.equal(zoneOf(await getLayout(d.id)), 'UTC');
});

test('PUT layout with timeZone null removes the time zone', async (t) => {
  const d = await objects(t).dashboard();
  await setZone(d.id, 'UTC');
  await setZone(d.id, null);
  assert.equal(zoneOf(await getLayout(d.id)), null);
});

test('an invalid layout timeZone is refused with 400 and changes nothing', async (t) => {
  const d = await objects(t).dashboard();
  await setZone(d.id, 'UTC');
  const layout = await getLayout(d.id);
  layout.timeZone = 'Not/AZone';
  assert.equal((await putLayout(d.id, layout)).status, 400);
  assert.equal(zoneOf(await getLayout(d.id)), 'UTC');
});

test('a draft time zone stays unpublished until publish, and restore brings it back', async (t) => {
  const d = await objects(t).dashboard({ draft: true });
  assert.equal(zoneOf((await getDraft(d.id)).body.layout), null);

  const edited = await setDraftZone(d.id, 'UTC');
  assert.equal(zoneOf(edited.body.layout), 'UTC');
  assert.equal(edited.body.published_version, 0);
  assert.equal(edited.body.unpublished, true);

  const first = await publish(d.id, edited.body.revision);
  assert.equal(first.status, 200);
  assert.deepEqual([first.body.published_version, first.body.unpublished], [1, false]);
  assert.equal(zoneOf(await getLayout(d.id)), 'UTC');

  const cleared = await setDraftZone(d.id, null);
  assert.equal(zoneOf(cleared.body.layout), null);
  assert.equal(zoneOf(await getLayout(d.id)), 'UTC', 'the published dashboard keeps version 1');

  const second = await publish(d.id, cleared.body.revision);
  assert.equal(second.body.published_version, 2);
  assert.equal(zoneOf(await getLayout(d.id)), null);

  const restored = await restore(d.id, await draftRevision(d.id), 1);
  assert.equal(restored.status, 200);
  assert.equal(zoneOf(restored.body.layout), 'UTC');
  assert.equal(restored.body.unpublished, true);
  assert.equal(zoneOf(await getLayout(d.id)), null, 'restore does not publish');

  const third = await publish(d.id, restored.body.revision);
  assert.equal(third.body.published_version, 3);
  assert.equal(zoneOf(await getLayout(d.id)), 'UTC');
  assert.deepEqual((await getVersions(d.id)).body.map((v) => v.number), [3, 2, 1]);
});

test('a draft layout refuses an invalid timeZone and omission leaves the draft time zone', async (t) => {
  const d = await objects(t).dashboard({ draft: true });
  await setDraftZone(d.id, 'UTC');

  const invalid = (await getDraft(d.id)).body.layout;
  invalid.timeZone = 'Not/AZone';
  assert.equal((await putDraftLayout(d.id, await draftRevision(d.id), invalid)).status, 400);
  assert.equal(zoneOf((await getDraft(d.id)).body.layout), 'UTC');

  const omitted = (await getDraft(d.id)).body.layout;
  delete omitted.timeZone;
  assert.equal((await putDraftLayout(d.id, await draftRevision(d.id), omitted)).status, 200);
  assert.equal(zoneOf((await getDraft(d.id)).body.layout), 'UTC');
});
