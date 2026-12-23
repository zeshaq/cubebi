// Dashboard slug links: PUT /api/dashboards/:id/slug sets or clears a slug, and GET /api/dashboard-links/:slug resolves
// it to { id, name } for anyone who may view the dashboard, and 404 for everyone else. Fixtures are objects(t)
// dashboards, deleted again when the test ends, passed or failed.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BASE, api, deletedDashboardId, logout, me, objects, signIn, testUser, uniqueName, useSession } from './lib.mjs';

useSession();

const setSlug = (id, slug) => api('PUT', `/api/dashboards/${id}/slug`, { slug });
const lookup = (slug) => api('GET', `/api/dashboard-links/${slug}`);
// A slug-shaped name: apitest-link-<8 hex digits>.
const slugName = () => uniqueName('link');

/** Requests as test user 2, signed out again when the test ends. */
async function secondUser(t) {
  const { jar } = await signIn(testUser(2));
  const m = await me(jar);
  if (m.status !== 200 || typeof m.body?.csrfToken !== 'string') throw new Error(`GET /api/me for user 2 answered ${m.status}`);
  const csrf = m.body.csrfToken;
  t.after(async () => { await logout(jar, csrf).catch(() => {}); });
  return (method, path, body) => api(method, path, body, { cookie: jar.header(path), 'x-csrf-token': csrf, origin: new URL(BASE).origin });
}

test('PUT sets a slug and GET /api/dashboard-links/:slug resolves it to { id, name }', async (t) => {
  const d = await objects(t).dashboard();
  const slug = slugName();
  assert.equal((await lookup(slug)).status, 404, 'no slug yet');
  const set = await setSlug(d.id, slug);
  assert.deepEqual([set.status, set.body], [200, { slug }]);
  assert.equal((await api('GET', `/api/dashboards/${d.id}`)).body.slug, slug);
  assert.deepEqual((await setSlug(d.id, slug)).body, { slug }, 'setting the same slug again');
  const found = await lookup(slug);
  assert.equal(found.status, 200);
  assert.deepEqual(found.body, { id: d.id, name: d.name });
  const next = slugName();
  assert.deepEqual((await setSlug(d.id, next)).body, { slug: next });
  assert.equal((await lookup(slug)).status, 404, 'the old slug stops resolving');
  assert.deepEqual((await lookup(next)).body, { id: d.id, name: d.name });
});

test('PUT refuses invalid slugs with 400 and leaves the current slug unchanged', async (t) => {
  const d = await objects(t).dashboard();
  const slug = slugName();
  assert.equal((await setSlug(d.id, slug)).status, 200);
  const badStrings = ['', 'A', 'Abc', '-abc', 'abc-', 'a--b', 'a_b', 'a b', 'a.b', 'a/b', 'a'.repeat(65)];
  for (const bad of badStrings) assert.equal((await setSlug(d.id, bad)).status, 400, JSON.stringify(bad));
  for (const body of [{}, { slug: 42 }, { slug: true }, { slug: {} }, { slug: [] }]) {
    assert.equal((await api('PUT', `/api/dashboards/${d.id}/slug`, body)).status, 400, JSON.stringify(body));
  }
  assert.deepEqual((await lookup(slug)).body, { id: d.id, name: d.name }, 'the refusals changed nothing');
});

test('a slug taken by another dashboard conflicts with 409 and does not move it', async (t) => {
  const o = objects(t);
  const [first, second] = [await o.dashboard(), await o.dashboard()];
  const slug = slugName();
  assert.equal((await setSlug(first.id, slug)).status, 200);
  assert.equal((await setSlug(second.id, slug)).status, 409);
  assert.deepEqual((await lookup(slug)).body, { id: first.id, name: first.name }, 'still the first dashboard');
  const own = slugName();
  assert.equal((await setSlug(second.id, own)).status, 200, 'the second dashboard can still take a free slug');
  assert.deepEqual((await lookup(own)).body, { id: second.id, name: second.name });
});

test('null clears the slug and frees it for another dashboard', async (t) => {
  const o = objects(t);
  const [first, second, fresh] = [await o.dashboard(), await o.dashboard(), await o.dashboard()];
  const slug = slugName();
  assert.equal((await setSlug(first.id, slug)).status, 200);
  assert.deepEqual((await setSlug(first.id, null)).body, { slug: null });
  assert.equal((await lookup(slug)).status, 404, 'a cleared slug stops resolving');
  assert.equal((await setSlug(second.id, slug)).status, 200, 'the freed slug can be taken again');
  assert.deepEqual((await lookup(slug)).body, { id: second.id, name: second.name });
  assert.deepEqual((await setSlug(fresh.id, null)).body, { slug: null }, 'clearing a dashboard with no slug');
});

test('GET answers 404 for unknown and malformed slugs alike', async () => {
  for (const slug of [slugName(), 'Not-A-Slug', 'a--b', '-lead']) {
    assert.equal((await lookup(slug)).status, 404, slug);
  }
});

test('a view-only person may look up a slug but may not set it; a person with no access may do neither', async (t) => {
  const o = objects(t);
  const asOther = await secondUser(t);
  const viewed = await o.dashboard({ everyone: 'view' });
  const viewSlug = slugName();
  assert.equal((await setSlug(viewed.id, viewSlug)).status, 200);
  const seen = await asOther('GET', `/api/dashboard-links/${viewSlug}`);
  assert.equal(seen.status, 200, 'a viewer may look the slug up');
  assert.deepEqual(seen.body, { id: viewed.id, name: viewed.name });
  const attempted = slugName();
  assert.equal((await asOther('PUT', `/api/dashboards/${viewed.id}/slug`, { slug: attempted })).status, 403, 'setting needs edit');
  assert.equal((await lookup(attempted)).status, 404, 'the refused set took nothing');
  assert.deepEqual((await lookup(viewSlug)).body, { id: viewed.id, name: viewed.name }, 'the slug is unchanged');

  const privateOne = await o.dashboard({ everyone: null });
  const privateSlug = slugName();
  assert.equal((await setSlug(privateOne.id, privateSlug)).status, 200);
  assert.equal((await asOther('GET', `/api/dashboard-links/${privateSlug}`)).status, 404, 'no access looks exactly like no slug');
  const otherSlug = slugName();
  assert.equal((await asOther('PUT', `/api/dashboards/${privateOne.id}/slug`, { slug: otherSlug })).status, 403, 'setting needs edit');
  assert.equal((await lookup(otherSlug)).status, 404);
  assert.deepEqual((await lookup(privateSlug)).body, { id: privateOne.id, name: privateOne.name }, 'the slug is unchanged');
});

test('PUT on a missing dashboard is 404, a bad id is 400', async (t) => {
  const gone = await deletedDashboardId(t);
  assert.equal((await setSlug(gone, slugName())).status, 404);
  for (const bad of ['abc', '0', '-1', '2.5']) {
    assert.equal((await setSlug(bad, slugName())).status, 400, bad);
  }
});
