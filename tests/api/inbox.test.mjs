// The core set already supplies users 1 and 13. Keep the maker's and reader's sessions separate.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { api, BASE, logout, me, objects, signIn, testUser, useSession } from './lib.mjs';

useSession();

test('a share is a private, access-checked, coalesced inbox entry', async (t) => {
  const report = await objects(t).report({ everyone: null });
  const { jar } = await signIn(testUser(13));
  const { sub, csrfToken } = (await me(jar)).body;
  t.after(() => logout(jar, csrfToken));
  const reader = (method, path, body, csrf = true) => api(method, '/api/inbox' + path, body, {
    cookie: jar.header(new URL(BASE + '/api/inbox' + path).pathname),
    'x-csrf-token': csrf ? csrfToken : undefined,
  });
  const share = async (level) => {
    const a = await api('PUT', '/api/reports/' + report.id + '/grants', { principal_type: 'user', principal: sub, level });
    assert.equal(a.status, 200);
  };
  const list = async () => {
    const a = await reader('GET', '');
    assert.equal(a.status, 200);
    assert.match(a.headers.get('cache-control'), /no-store/);
    return a.body.items;
  };
  await share('view');
  const first = (await list())[0];
  assert.deepEqual(first.object, { id: report.id, name: report.name, kind: 'report' });
  assert.equal(first.count, 1);
  assert.equal(first.readAt, null);
  // A shared report never gives its reader access to a scheduled answer.
  const unavailable = await reader('GET', '/' + first.id + '/answer');
  assert.equal(unavailable.status, 404);
  assert.match(unavailable.headers.get('cache-control'), /no-store/);
  assert.deepEqual(unavailable.body, { error: 'Not found' });
  // A direct grant is never a dashboard subscription and cannot be left as one.
  const leave = '/' + first.id + '/leave';
  assert.equal((await reader('POST', leave, {}, false)).status, 403);
  const unrelated = await reader('POST', leave, {});
  assert.equal(unrelated.status, 404);
  assert.match(unrelated.headers.get('cache-control'), /no-store/);
  assert.deepEqual(unrelated.body, { error: 'Not found' });
  await share('edit');
  assert.deepEqual((await list())[0], first);
  await share(null);
  const redacted = (await list())[0];
  assert.equal(redacted.object, null);
  assert.ok(!JSON.stringify(redacted).includes(report.name));
  await share('view');
  const again = (await list())[0];
  assert.equal(again.count, 2);
  assert.ok(again.id > first.id);
  assert.equal((await reader('GET', '?before=0')).status, 400);
  assert.equal((await reader('POST', '/read', { ids: [again.id] }, false)).status, 403);
  assert.equal((await api('POST', '/api/inbox/read', { ids: [again.id] })).status, 204);
  assert.equal((await reader('POST', '/read', { through: first.id })).status, 204);
  assert.equal((await list())[0].readAt, null);
  assert.equal((await reader('POST', '/read', { ids: [again.id] })).status, 204);
  assert.ok((await list())[0].readAt);
  assert.equal((await reader('GET', '/unread')).body.count, 0);
});
