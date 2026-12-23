// Default deny, strict routing and CSRF on every platform route (plan 1.3 package 4). Writes use apitest- objects and
// the whole script's content hash proves that refused requests changed nothing. Cookies and CSRF tokens are never printed.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BASE, Jar, QUERY, api, browse, logout, me, objects, signIn, testUser, uniqueName, useSession } from './lib.mjs';

useSession();
const ORIGIN = new URL(BASE).origin;
const MADE_UP = `cubebi_session=${'x'.repeat(43)}`;

const HARMLESS = [
  ['GET', '/api/admin/people'], ['GET', '/api/admin/people/00000000-0000-0000-0000-000000000000'],
  ['GET', '/api/admin/groups'], ['GET', '/api/admin/groups/00000000-0000-0000-0000-000000000000'],
  ['GET', '/api/reports/0/grants'], ['PUT', '/api/reports/0/grants', {}],
      ['GET', '/api/dashboards/0/grants'], ['PUT', '/api/dashboards/0/grants', {}],
      ['GET', '/api/folders/0/grants'], ['PUT', '/api/folders/0/grants', {}],
      ['GET', '/api/people'],
      ['GET', '/api/reports'], ['GET', '/api/reports/0'], ['POST', '/api/reports', {}],
  ['PUT', '/api/reports/0', {}], ['DELETE', '/api/reports/0'],
  ['GET', '/api/folders'], ['POST', '/api/folders', {}], ['PUT', '/api/folders/0', {}], ['DELETE', '/api/folders/0'],
  ['GET', '/api/dashboards'], ['GET', '/api/dashboards/0'], ['POST', '/api/dashboards', {}],
  ['PUT', '/api/dashboards/0', {}], ['DELETE', '/api/dashboards/0'],
  ['POST', '/api/dashboards/0/items', {}], ['PUT', '/api/dashboards/0/items/0', {}],
  ['DELETE', '/api/dashboards/0/items/0'], ['PUT', '/api/dashboards/0/order', {}],
  ['GET', '/api/dashboard-links/verify-no-such-slug'], ['PUT', '/api/dashboards/0/slug', {}],
  ['GET', '/api/dashboards/0/presets'], ['POST', '/api/dashboards/0/presets', {}],
  ['PUT', '/api/dashboards/0/presets/0', {}], ['DELETE', '/api/dashboards/0/presets/0'],
  ['GET', '/api/query-log'], ['GET', '/cubejs-api/v1/meta'], ['GET', '/cubejs-api/v1/load'],
  ['DELETE', '/cubejs-api/v1/running-query/verify-no-such-query'],
];
const SPELLINGS = ['/Api/Reports', '/API/REPORTS/0', '/api/reports/', '/Api/Folders', '/API/FOLDERS/0', '/api/folders/', '/Cubejs-Api/v1/meta', '/api/auth/callback/x', '/api/health/x', '/API/me'];

async function raw(method, path, { jar, cookie, csrf, origin, site, body, contentType = 'application/json' } = {}) {
  const headers = {};
  if (cookie !== undefined) headers.cookie = cookie;
  else if (jar) {
    const value = jar.header(new URL(BASE + path).pathname);
    if (value) headers.cookie = value;
  }
  if (csrf !== undefined) headers['x-csrf-token'] = csrf;
  if (origin !== undefined) headers.origin = origin;
  if (site !== undefined) headers['sec-fetch-site'] = site;
  if (body !== undefined) {
    headers['content-type'] = contentType;
    body = typeof body === 'string' ? body : JSON.stringify(body);
  }
  const res = await fetch(BASE + path, { method, headers, body, signal: AbortSignal.timeout(30_000) });
  const text = await res.text();
  let parsed = text || null;
  if (text && (res.headers.get('content-type') || '').includes('json')) parsed = JSON.parse(text);
  return { status: res.status, body: parsed };
}

async function signedJar(user = testUser(1)) {
  const jar = (await signIn(user)).jar;
  const current = await me(jar);
  assert.equal(current.status, 200);
  return { jar, csrf: current.body.csrfToken };
}

test('every listed route: 401 without a cookie, with a made-up one, and with a deleted session', async () => {
  const deleted = (await signIn(testUser(2))).jar;
  const csrf = (await me(deleted)).body.csrfToken;
  const oldCookie = deleted.get('cubebi_session');
  assert.equal((await logout(deleted, csrf)).status, 200);
  const variants = [
    ['none', { cookie: '' }],
    ['made-up', { cookie: MADE_UP }],
    ['deleted', { cookie: `cubebi_session=${oldCookie}` }],
  ];
  for (const [method, path, body] of HARMLESS) {
    for (const [label, options] of variants) {
      const answer = await raw(method, path, { ...options, body });
      assert.equal(answer.status, 401, `${label}: ${method} ${path}`);
      assert.deepEqual(answer.body, { error: 'Not signed in' });
    }
  }
});

test('strict and case-sensitive spellings: 401 without a session, 404 with one, including DELETE of a real report\'s and a real folder\'s id', async (t) => {
  const o = objects(t);
  const report = await o.report();
  const folder = await o.folder();
  const real = [`/API/REPORTS/${report.id}`, `/API/FOLDERS/${folder.id}`];
  const signed = await signedJar();
  for (const path of [...SPELLINGS, ...real]) {
    const method = real.includes(path) ? 'DELETE' : 'GET';
    for (const cookie of ['', MADE_UP]) {
      assert.equal((await raw(method, path, { cookie })).status, 401, `${method} ${path}`);
    }
    const answer = await raw(method, path, { jar: signed.jar, csrf: signed.csrf, origin: ORIGIN });
    assert.equal(answer.status, 404, `${method} ${path}`);
  }
  assert.equal((await api('GET', `/api/reports/${report.id}`)).status, 200, 'the uppercase DELETE removed nothing');
  assert.equal((await api('PUT', `/api/folders/${folder.id}`, { name: folder.name })).status, 200, 'nor the folder');
});

test('unauthenticated malformed and 2 MB JSON bodies are 401 before express.json', async () => {
  for (const body of ['{malformed', `{"x":"${'a'.repeat(2 * 1024 * 1024)}"}`]) {
    const answer = await raw('POST', '/api/reports', { cookie: '', body });
    assert.equal(answer.status, 401);
    assert.deepEqual(answer.body, { error: 'Not signed in' });
  }
});

test('every unsafe route: missing, wrong or another session CSRF token, bad Origin and cross-site are 403', async () => {
  const signed = await signedJar();
  const other = await signedJar(testUser(2));
  const variants = [
    ['no token', { origin: ORIGIN }],
    ['wrong token', { csrf: 'x'.repeat(signed.csrf.length), origin: ORIGIN }],
    ['another session token', { csrf: other.csrf, origin: ORIGIN }],
    ['no Origin', { csrf: signed.csrf }],
    ['foreign Origin', { csrf: signed.csrf, origin: 'http://evil.example' }],
    ['another loopback port', { csrf: signed.csrf, origin: 'http://127.0.0.1:1' }],
    ['Sec-Fetch-Site cross-site', { csrf: signed.csrf, origin: ORIGIN, site: 'cross-site' }],
  ];
  for (const [method, path, body] of HARMLESS.filter(([method]) => method !== 'GET')) {
    for (const [label, options] of variants) {
      const answer = await raw(method, path, { jar: signed.jar, ...options, body: body ?? {} });
      assert.equal(answer.status, 403, `${label}: ${method} ${path}`);
      assert.deepEqual(answer.body, { error: 'Request refused' });
    }
  }
  for (const method of ['PATCH', 'POST']) {
    const answer = await raw(method, '/cubejs-api/v1/load', { jar: signed.jar, origin: 'http://evil.example', body: {} });
    assert.equal(answer.status, 403);
  }
});

test('a cross-site form POST with the session cookie is 403; GET needs no CSRF headers', async () => {
  const signed = await signedJar();
  const form = await raw('POST', '/api/reports', {
    jar: signed.jar,
    csrf: signed.csrf,
    origin: 'http://evil.example',
    site: 'cross-site',
    body: `name=${encodeURIComponent(uniqueName('form'))}`,
    contentType: 'application/x-www-form-urlencoded',
  });
  if (form.body && Number.isInteger(form.body.id)) await api('DELETE', `/api/reports/${form.body.id}`);
  assert.equal(form.status, 403);
  const get = await raw('GET', '/api/reports', { jar: signed.jar });
  assert.equal(get.status, 200);
});

test('the same unsafe routes pass CSRF and keep their normal behavior', async (t) => {
  const o = objects(t);
  const report = await o.report({ viz: { type: 'line' } });
  assert.equal((await api('PUT', `/api/reports/${report.id}`, { query_kind: 'json', name: report.name, query: report.query, viz: report.viz })).status, 200);
  const dashboard = await o.dashboard({ description: 'apitest-description' });
  assert.equal((await api('PUT', `/api/dashboards/${dashboard.id}`, { name: dashboard.name, description: dashboard.description })).status, 200);
  const tile = await o.tile(dashboard.id, report.id, 1);
  assert.equal((await api('PUT', `/api/dashboards/${dashboard.id}/items/${tile.id}`, { width: 2 })).status, 200);
  assert.equal((await api('PUT', `/api/dashboards/${dashboard.id}/order`, { itemIds: [tile.id] })).status, 204);
  const folder = await o.folder();
  assert.equal((await api('PUT', `/api/folders/${folder.id}`, { name: uniqueName('renamed') })).status, 200);
  assert.equal((await api('DELETE', `/api/folders/${folder.id}`)).status, 204);
  assert.equal((await api('DELETE', `/api/dashboards/${dashboard.id}/items/${tile.id}`)).status, 204);
  const cube = await api('POST', '/cubejs-api/v1/load', { query: QUERY });
  assert.equal(cube.status, 200);
  for (const [method, path] of [['PATCH', '/cubejs-api/v1/load'], ['DELETE', '/cubejs-api/v1/running-query/verify-no-such-query']]) {
    const signed = await signedJar();
    const answer = await raw(method, path, { jar: signed.jar, csrf: signed.csrf, origin: ORIGIN, body: method === 'PATCH' ? { query: QUERY } : undefined });
    assert.ok(![401, 403].includes(answer.status), `${method} reached the Cube handler`);
  }
});
