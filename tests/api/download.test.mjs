// Refusal checks for interactive downloads, including on stacks without the renderer overlay.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { api, BASE, deletedDashboardId, deletedReportId, logout, me, objects, signIn, testUser, useSession } from './lib.mjs';

useSession();

const pathFor = (kind, id) => `/api/${kind}/${id}/download`;
const bad400 = (res, label) => {
  assert.equal(res.status, 400, label);
  assert.equal(typeof res.body?.error, 'string', label);
};

test('invalid download bodies are refused with 400 for both kinds', async (t) => {
  const o = objects(t);
  const targets = [['dashboards', (await o.dashboard()).id], ['reports', (await o.report()).id]];
  const bodies = [
    {}, { format: null }, { format: '' }, { format: 'PNG' }, { format: 'Pdf' }, { format: 'jpg' }, { format: 'csv' },
    { format: 'https://example.com/report.png' }, { format: 5 }, { format: true }, { format: [] }, { format: {} },
    { format: 'png', tile: null }, { format: 'png', tile: 0 }, { format: 'png', tile: -1 }, { format: 'png', tile: 1.5 },
    { format: 'png', tile: 2147483648 }, { format: 'png', tile: '1' }, { format: 'png', tile: true },
    { format: 'png', tile: [] }, { format: 'png', tile: 'https://example.com/tile/1' },
    { format: 'pdf', search: null }, { format: 'pdf', search: 5 }, { format: 'pdf', search: true },
    { format: 'pdf', search: [] }, { format: 'pdf', search: {} },
    { format: 'png', url: 'https://example.com/report.png' }, { format: 'png', href: 'https://example.com/' },
    { format: 'png', path: '/print.html' }, { format: 'png', ticket: 'x' }, { format: 'png', query: {} }, { format: 'png', id: 1 },
  ];
  for (const [kind, id] of targets) {
    for (const body of bodies) bad400(await api('POST', pathFor(kind, id), body), `${kind} ${JSON.stringify(body)}`);
    bad400(await api('POST', pathFor(kind, id)), `${kind} no body`);
    bad400(await api('POST', pathFor(kind, id), '[]'), `${kind} array body`);
    bad400(await api('POST', pathFor(kind, id), '{"format": '), `${kind} malformed JSON`);
  }
});

test('bad ids are refused with 400, also above what the database can hold', async () => {
  for (const kind of ['dashboards', 'reports']) {
    for (const bad of ['abc', '0', '-1', '1.5', '2147483648']) {
      const res = await api('POST', pathFor(kind, bad), { format: 'png' });
      assert.equal(res.status, 400, `${kind}/${bad}`);
      assert.deepEqual(res.body, { error: 'bad id' });
    }
  }
});

test('a deleted object is missing: 404 with a valid body, for both kinds', async (t) => {
  const gone = { dashboards: await deletedDashboardId(t), reports: await deletedReportId(t) };
  for (const [kind, id] of Object.entries(gone)) {
    const res = await api('POST', pathFor(kind, id), { format: 'pdf' });
    assert.deepEqual([res.status, res.body], [404, { error: 'Not found' }], kind);
  }
  for (const kind of ['dashboards', 'reports']) {
    const res = await api('POST', pathFor(kind, 2147483647), { format: 'png' });
    assert.deepEqual([res.status, res.body], [404, { error: 'Not found' }], `${kind} largest id`);
  }
});

test('only POST downloads: a signed-in GET is 404', async (t) => {
  const o = objects(t);
  for (const [kind, id] of [['dashboards', (await o.dashboard()).id], ['reports', (await o.report()).id]]) {
    const res = await api('GET', pathFor(kind, id));
    assert.deepEqual([res.status, res.body], [404, { error: 'Not found' }], kind);
  }
});

test('the download endpoints need a session: 401 without one', async () => {
  for (const kind of ['dashboards', 'reports']) {
    const res = await fetch(BASE + pathFor(kind, 1), {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ format: 'png' }),
    });
    assert.equal(res.status, 401, kind);
    assert.deepEqual(await res.json(), { error: 'Not signed in' });
  }
});

test('a Viewer is refused a download of a visible dashboard tile and report (403, the fixed body)', async (t) => {
  const o = objects(t);
  const d = await o.dashboard();
  const c = await o.report();
  const tile = await o.tile(d.id, c.id);
  const { jar } = await signIn(testUser(12));
  const csrf = (await me(jar)).body.csrfToken;
  t.after(() => logout(jar, csrf));
  const asViewer = (path, body) => api('POST', path, body, {
    cookie: jar.header(new URL(BASE + path).pathname), 'x-csrf-token': csrf, origin: new URL(BASE).origin,
  });
  for (const [path, body] of [
    [pathFor('dashboards', d.id), { format: 'png', tile: tile.id, search: 'web' }],
    [pathFor('reports', c.id), { format: 'pdf' }],
  ]) {
    const res = await asViewer(path, body);
    assert.deepEqual([res.status, res.body], [403, { error: 'Not allowed for your role' }], path);
    assert.match(res.headers.get('cache-control'), /no-store/);
  }
});
