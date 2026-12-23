// /api/reports: create, list, read, update, delete, the refusals (missing fields, bad ids, missing report, a query of the
// wrong kind), Semantic SQL reports (a Developer saves one, an Explorer is refused; plan 1.6 package 1), filing a report in a
// folder (plan 1.6 package 2), a description that is not text (task 1.1.14), and that the old /api/charts is gone.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { api, BASE, logout, me, objects, signIn, testUser, uniqueName, deletedFolderId, deletedReportId, QUERY, useSession } from './lib.mjs';

// Signed in for the whole file (plan 1.3 package 3): api() sends the session's cookie, CSRF token and Origin.
useSession();

test('POST /api/reports creates a report with defaults', async (t) => {
  const name = uniqueName('report');
  const c = await objects(t).report({ name });
  assert.ok(Number.isInteger(c.id) && c.id > 0);
  assert.equal(c.name, name);
  assert.equal(c.description, '');
  assert.deepEqual(c.query, QUERY);
  assert.deepEqual(c.viz, { type: 'table' });
  assert.equal(c.query_kind, 'json');
  assert.equal(c.version, 1);
  assert.equal(c.owner_sub, (await api('GET', '/api/me')).body.sub, 'the owner is the person who saved it');
  assert.ok(c.created_at && c.updated_at);
  assert.deepEqual([c.access, c.everyone_access], ['full', 'full'], 'it is open to everyone (content.mjs has the rules)');
});

test('GET /api/reports lists a new report and GET /api/reports/:id reads it', async (t) => {
  const c = await objects(t).report({ description: 'made by the API tests', viz: { type: 'line' } });
  const list = await api('GET', '/api/reports');
  assert.equal(list.status, 200);
  assert.ok(Array.isArray(list.body));
  assert.ok(list.body.some((r) => r.id === c.id && r.name === c.name));
  const one = await api('GET', `/api/reports/${c.id}`);
  assert.equal(one.status, 200);
  assert.deepEqual(one.body, c);
});

test('PUT /api/reports/:id replaces a report', async (t) => {
  const c = await objects(t).report();
  const name = uniqueName('renamed');
  const query = { measures: ['sales.units'] };
  const res = await api('PUT', `/api/reports/${c.id}`, { query_kind: 'json', name, description: 'changed', query, viz: { type: 'kpi' } });
  assert.equal(res.status, 200);
  assert.equal(res.body.id, c.id);
  assert.equal(res.body.name, name);
  assert.equal(res.body.description, 'changed');
  assert.deepEqual(res.body.query, query);
  assert.deepEqual(res.body.viz, { type: 'kpi' });
  assert.ok(new Date(res.body.updated_at) >= new Date(c.updated_at));
  assert.deepEqual([res.body.version, res.body.owner_sub], [2, c.owner_sub], 'one more version, the same owner');
  const again = await api('GET', `/api/reports/${c.id}`);
  assert.equal(again.body.name, name);
});

test('DELETE /api/reports/:id deletes a report', async (t) => {
  const c = await objects(t).report();
  const res = await api('DELETE', `/api/reports/${c.id}`);
  assert.equal(res.status, 204);
  assert.equal((await api('GET', `/api/reports/${c.id}`)).status, 404);
});

test('a report without a name or a query is refused with 400', async (t) => {
  const o = objects(t);
  // Every body that can carry a name carries an apitest- name; the others are about the missing name itself.
  for (const body of [{ query: QUERY }, { name: '', query: QUERY }, { name: uniqueName('noquery') },
    { name: uniqueName('emptyquery'), query: '' }, {}]) {
    const res = await api('POST', '/api/reports', body);
    o.adoptReport(res); // if the server wrongly created it, it is still deleted after the test
    assert.equal(res.status, 400, JSON.stringify(body));
    assert.match(res.body.error, /is required$/);
  }
});

test('PUT without a name or a query is refused with 400 and changes nothing', async (t) => {
  const c = await objects(t).report();
  for (const body of [{ query: QUERY }, { name: uniqueName('noquery') }]) {
    const res = await api('PUT', `/api/reports/${c.id}`, body);
    assert.equal(res.status, 400, JSON.stringify(body));
  }
  assert.equal((await api('GET', `/api/reports/${c.id}`)).body.name, c.name);
});

test('a description that is null or not text is refused with 400 on POST and PUT, and nothing is stored', async (t) => {
  const o = objects(t);
  const c = await o.report({ description: 'made by the API tests' });
  const list = async () => (await api('GET', '/api/reports')).body;
  const before = await list();
  const answers = [];
  for (const description of [null, 5, {}]) {
    const body = { name: uniqueName('baddescription'), query_kind: 'json', query: QUERY, description };
    const post = await api('POST', '/api/reports', body);
    o.adoptReport(post); // if the server wrongly created it, it is still deleted after the test
    const put = await api('PUT', `/api/reports/${c.id}`, body);
    for (const [method, res] of [['POST', post], ['PUT', put]]) answers.push([method, description, res.status, res.body.error]);
  }
  assert.deepEqual(answers, [null, 5, {}].flatMap((d) => ['POST', 'PUT'].map((m) => [m, d, 400, 'description must be a string'])));
  assert.deepEqual(await list(), before, 'a refused POST creates nothing and a refused PUT changes nothing');
});

test('bad report ids are refused with 400, also one above what the database can hold', async () => {
  for (const bad of ['abc', '0', '-1', '1.5', '1e3x', '2147483648']) {
    for (const [method, body] of [['GET'], ['PUT', { query_kind: 'json', name: uniqueName('badid'), query: QUERY }], ['PUT', { folder_id: null }], ['DELETE']]) {
      const res = await api(method, `/api/reports/${bad}`, body);
      assert.equal(res.status, 400, `${method} /api/reports/${bad}`);
      assert.deepEqual(res.body, { error: 'bad id' });
    }
  }
});

test('the largest id the database can hold is an id: 404, not 400', async () => {
  // The one literal id of these tests (plan 2.7, "API faults"): no copy has made two billion reports.
  const res = await api('GET', '/api/reports/2147483647');
  assert.deepEqual([res.status, res.body], [404, { error: 'Not found' }]);
});

test('a report the test deleted is missing: GET and PUT answer 404', async (t) => {
  const gone = await deletedReportId(t);
  assert.equal((await api('GET', `/api/reports/${gone}`)).status, 404);
  const put = await api('PUT', `/api/reports/${gone}`, { query_kind: 'json', name: uniqueName('ghost'), query: QUERY });
  assert.equal(put.status, 404);
  assert.deepEqual(put.body, { error: 'Not found' });
});

test('a query of the wrong kind is refused with 400, and a PUT must name the kind', async (t) => {
  const o = objects(t);
  const sql = 'SELECT channel, MEASURE(revenue) FROM sales GROUP BY 1';
  for (const fields of [{ query_kind: 'graphql', query: QUERY }, { query_kind: null, query: QUERY }, { query_kind: 'sql', query: QUERY },
    { query_kind: 'sql', query: sql }, { query_kind: 'sql', query: { sql: '' } }, { query_kind: 'sql', query: { sql: 5 } },
    { query_kind: 'sql', query: { sql, limit: 5 } }, { query_kind: 'sql', query: { sql: `${sql}${' '.repeat(8192)}` } }]) {
    const res = await api('POST', '/api/reports', { name: uniqueName('badkind'), ...fields });
    o.adoptReport(res);
    assert.equal(res.status, 400, JSON.stringify(fields).slice(0, 100));
  }
  const c = await o.report();
  const put = await api('PUT', `/api/reports/${c.id}`, { name: c.name, query: QUERY });
  assert.deepEqual([put.status, put.body], [400, { error: 'query_kind is required' }]);
  assert.deepEqual((await api('GET', `/api/reports/${c.id}`)).body, c, 'a refused PUT changes nothing');
});

test('a Developer saves a Semantic SQL report, and it is read back and shown on a dashboard as stored', async (t) => {
  const o = objects(t);
  const query = { sql: 'SELECT channel, MEASURE(revenue) AS revenue FROM sales GROUP BY 1' };
  const c = await o.report({ query_kind: 'sql', query });
  assert.deepEqual([c.query_kind, c.query], ['sql', query]);
  const d = await o.dashboard();
  await o.tile(d.id, c.id);
  // The tile's times are Postgres's own text (microseconds, +00:00), the report's are JavaScript's: compared as moments.
  const moments = (r) => ({ ...r, created_at: Date.parse(r.created_at), updated_at: Date.parse(r.updated_at) });
  const tile = (await api('GET', `/api/dashboards/${d.id}`)).body.items[0].report;
  assert.deepEqual(moments(tile), moments(c), 'the tile holds the whole report');
  const put = await api('PUT', `/api/reports/${c.id}`, { name: c.name, query_kind: 'sql', query: { sql: `${query.sql} LIMIT 2` } });
  assert.deepEqual([put.status, put.body.query_kind, put.body.version], [200, 'sql', 2]);
});

test('an Explorer saves a json report and is refused a Semantic SQL one (403, the fixed body)', async (t) => {
  const { jar } = await signIn(testUser(13));
  const csrf = (await me(jar)).body.csrfToken;
  t.after(() => logout(jar, csrf));
  const o = objects(t);
  const post = (body) => api('POST', '/api/reports', body, { cookie: jar.header('/api/reports'), 'x-csrf-token': csrf, origin: new URL(BASE).origin });
  const json = await post({ name: uniqueName('explorer-json'), everyone: 'full', query: QUERY });
  o.adoptReport(json);
  assert.equal(json.status, 201);
  const sql = await post({ name: uniqueName('explorer-sql'), query_kind: 'sql', query: { sql: 'SELECT 1' } });
  o.adoptReport(sql);
  assert.deepEqual([sql.status, sql.body], [403, { error: 'Not allowed for your role' }]);
  assert.match(sql.headers.get('cache-control'), /no-store/);
});

test('a body with only folder_id files a report and takes it out again, and changes nothing else', async (t) => {
  const o = objects(t);
  const c = await o.report({ description: 'made by the API tests', viz: { type: 'line' } });
  assert.equal(c.folder_id, null, 'a new report is in no folder');
  const f = await o.folder();
  const put = (body) => api('PUT', `/api/reports/${c.id}`, body);
  const but = ({ updated_at, ...rest }) => rest;
  const filed = await put({ folder_id: f.id });
  assert.equal(filed.status, 200);
  assert.deepEqual(but(filed.body), but({ ...c, folder_id: f.id, version: 2 }), 'its place and one more version');
  assert.ok(new Date(filed.body.updated_at) >= new Date(c.updated_at));
  assert.deepEqual((await api('GET', `/api/reports/${c.id}`)).body, filed.body);
  assert.equal((await api('GET', '/api/reports')).body.find((r) => r.id === c.id).folder_id, f.id, 'the list says the place');
  // An ordinary save, which names no folder, leaves the report where it is; one that names it moves it.
  const save = { name: c.name, query_kind: 'json', query: { measures: ['sales.units'] } };
  const saved = await put(save);
  assert.deepEqual([saved.status, saved.body.folder_id, saved.body.version, saved.body.query], [200, f.id, 3, save.query]);
  const out = await put({ ...save, folder_id: null });
  assert.deepEqual([out.status, out.body.folder_id, out.body.version], [200, null, 4]);
  const back = await put({ ...save, folder_id: f.id });
  assert.deepEqual([back.status, back.body.folder_id], [200, f.id]);
  const unfiled = await put({ folder_id: null });
  assert.deepEqual([unfiled.status, unfiled.body.folder_id, unfiled.body.query], [200, null, save.query]);
});

test('a folder that is not there is 404 and one that is no id 400; neither changes the report', async (t) => {
  const o = objects(t);
  const c = await o.report();
  const gone = await deletedFolderId(t);
  for (const body of [{ folder_id: gone }, { name: uniqueName('lost'), query_kind: 'json', query: { measures: ['sales.units'] }, folder_id: gone }]) {
    const res = await api('PUT', `/api/reports/${c.id}`, body);
    assert.deepEqual([res.status, res.body], [404, { error: 'Referenced item not found' }]);
  }
  for (const folder_id of [0, -1, 1.5, 2147483648, '1', true, [], {}]) {
    for (const body of [{ folder_id }, { name: c.name, query_kind: 'json', query: QUERY, folder_id }]) {
      const res = await api('PUT', `/api/reports/${c.id}`, body);
      assert.deepEqual([res.status, res.body], [400, { error: 'folder_id must be null or a positive integer' }], JSON.stringify(folder_id));
    }
  }
  assert.equal((await api('PUT', `/api/reports/${c.id}`, { folder_id: null, name: uniqueName('half') })).status, 400, 'with one more key it is a whole save');
  assert.deepEqual((await api('GET', `/api/reports/${c.id}`)).body, c);
  const missing = await deletedReportId(t);
  assert.deepEqual((await api('PUT', `/api/reports/${missing}`, { folder_id: null })).body, { error: 'Not found' });
});

test('an Explorer files a Semantic SQL report without reading its text, and is refused a save of it that also files it (403)', async (t) => {
  const o = objects(t);
  const c = await o.report({ query_kind: 'sql', query: { sql: 'SELECT channel, MEASURE(revenue) AS revenue FROM sales GROUP BY 1' } });
  const [f, other] = [await o.folder(), await o.folder()];
  const { jar } = await signIn(testUser(13));
  const csrf = (await me(jar)).body.csrfToken;
  t.after(() => logout(jar, csrf));
  const put = (body) => api('PUT', `/api/reports/${c.id}`, body, { cookie: jar.header('/api/reports'), 'x-csrf-token': csrf });
  const filed = await put({ folder_id: f.id });
  assert.deepEqual([filed.status, filed.body.folder_id, filed.body.query_kind, filed.body.query, filed.body.owner_sub], [200, f.id, 'sql', null, c.owner_sub]);
  const refused = await put({ name: c.name, query_kind: 'sql', query: c.query, folder_id: other.id });
  assert.deepEqual([refused.status, refused.body], [403, { error: 'Not allowed for your role' }]);
  assert.deepEqual((await api('GET', `/api/reports/${c.id}`)).body, { ...filed.body, query: c.query }, 'neither its place nor anything else changed, the text the Developer reads included');
});

test('the old /api/charts is gone, with no alias: 404 signed in, 401 without a session', async () => {
  for (const path of ['/api/charts', '/api/charts/0']) {
    const signed = await api('GET', path);
    assert.deepEqual([signed.status, signed.body], [404, { error: 'Not found' }], path);
    assert.equal((await fetch(BASE + path)).status, 401, `${path} without a session`);
  }
});
