// /api/folders (plan 1.6 package 2, task 1.6.2, ADR 0040): the tree, making, renaming and moving folders, what a move and a
// delete refuse, and changes sent at the same moment. Filing a report or dashboard is in reports.test.mjs and
// dashboards.test.mjs. The database's own proof of the lock is a case of scripts/test-migrations.sh.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { api, deletedFolderId, objects, uniqueName, useSession } from './lib.mjs';

// Signed in for the whole file (plan 1.3 package 3): api() sends the session's cookie, CSRF token and Origin.
useSession();

const TOO_DEEP = { error: 'Folders can be at most 10 levels deep' };
const OWN_BRANCH = { error: 'A folder cannot be moved into itself or a folder inside it' };
const NOT_EMPTY = { error: 'Folder is not empty (it may hold items you cannot see)' };
const NO_PARENT = { error: 'Referenced item not found' };

const flat = (tree) => tree.flatMap((f) => [f, ...flat(f.children)]);
const tree = async () => {
  const res = await api('GET', '/api/folders');
  assert.equal(res.status, 200);
  assert.ok(Array.isArray(res.body));
  return res.body;
};
/** The folder as the tree holds it now: its row without the children, and the ids of the children in their order. */
const stored = async (id) => {
  const found = flat(await tree()).filter((f) => f.id === id);
  assert.ok(found.length <= 1, 'a folder is in the tree once');
  if (!found.length) return null;
  const { children, ...row } = found[0];
  return { row, children: children.map((f) => f.id) };
};
const change = (id, body) => api('PUT', `/api/folders/${id}`, body);
const remove = (id) => api('DELETE', `/api/folders/${id}`);
/** A chain of folders, each inside the one before it. */
async function chain(o, length, parentId = null) {
  const list = [];
  for (let i = 0; i < length; i += 1) list.push(await o.folder({ parent_id: i ? list[i - 1].id : parentId }));
  return list;
}

test('POST makes a folder at the root or inside another, and GET answers the tree', async (t) => {
  const o = objects(t);
  const name = uniqueName('folder');
  const top = await o.folder({ name: `  ${name}  ` });
  assert.ok(Number.isInteger(top.id) && top.id > 0);
  assert.deepEqual([top.name, top.parent_id], [name, null], 'the name is trimmed, and the place is the root');
  assert.equal(top.owner_sub, (await api('GET', '/api/me')).body.sub, 'its creator is the person who made it');
  assert.ok(top.created_at && top.updated_at);
  assert.deepEqual([top.access, top.everyone_access], ['full', 'full'], 'it is open to everyone (content.mjs has the rules)');
  const second = await o.folder({ name: `${name}-b`, parent_id: top.id });
  const first = await o.folder({ name: `${name}-a`, parent_id: top.id });
  const inner = await o.folder({ parent_id: first.id });
  const root = (await tree()).find((f) => f.id === top.id);
  assert.ok(root, 'a folder without a parent is a root of the tree');
  assert.deepEqual(root.children.map((f) => f.id), [first.id, second.id], 'children by name');
  assert.deepEqual(root.children[0].children, [{ ...inner, children: [] }], 'the whole row, and an empty list for a leaf');
});

test('the order is by name without regard to capitals, letter by letter: digits first, accented letters last', async (t) => {
  const o = objects(t);
  const top = await o.folder();
  const name = uniqueName('order');
  const words = ['10', '9', 'apple', 'Bob', 'bob', 'Zebra', 'éa', 'Émile'];
  for (const word of ['Zebra', 'Émile', 'éa', 'bob', 'apple', '9', 'Bob', '10']) await o.folder({ name: `${name} ${word}`, parent_id: top.id });
  const root = (await tree()).find((f) => f.id === top.id);
  assert.deepEqual(root.children.map((f) => f.name), words.map((word) => `${name} ${word}`));
});

test('two folders may have the same name in the same place, at Home and in a folder', async (t) => {
  const o = objects(t);
  const name = uniqueName('twice');
  const inside = await o.folder();
  for (const parent_id of [null, inside.id]) {
    const a = await o.folder({ name, parent_id });
    const b = await o.folder({ name, parent_id });
    assert.notEqual(a.id, b.id);
    const twins = flat(await tree()).filter((f) => f.name === name && f.parent_id === parent_id);
    assert.deepEqual(twins.map((f) => f.id), [a.id, b.id], 'both are in the tree, by id');
  }
});

test('PUT renames, moves with everything inside, moves back to the root, and keeps what it does not name', async (t) => {
  const o = objects(t);
  const [a, b, c] = await chain(o, 3);
  const other = await o.folder();
  const name = uniqueName('renamed');
  const renamed = await change(b.id, { name });
  assert.equal(renamed.status, 200);
  assert.deepEqual([renamed.body.name, renamed.body.parent_id, renamed.body.owner_sub], [name, a.id, b.owner_sub]);
  assert.ok(new Date(renamed.body.updated_at) >= new Date(b.updated_at));
  const moved = await change(b.id, { parent_id: other.id });
  assert.deepEqual([moved.status, moved.body.parent_id, moved.body.name], [200, other.id, name]);
  assert.deepEqual([(await stored(a.id)).children, (await stored(other.id)).children, (await stored(b.id)).children], [[], [b.id], [c.id]], 'the branch went as a whole');
  const both = await change(b.id, { name: b.name, parent_id: null });
  assert.deepEqual([both.status, both.body.name, both.body.parent_id], [200, b.name, null]);
  assert.ok((await tree()).some((f) => f.id === b.id), 'it is a root of the tree again');
});

test('a body that is not a folder is refused with 400 and changes nothing', async (t) => {
  const o = objects(t);
  const f = await o.folder();
  const before = await stored(f.id);
  const name = uniqueName('bad');
  const bad = [
    { name: '' }, { name: '   ' }, { name: '\u0085' }, { name: 5 }, { name: ['x'] }, { name: null }, { name: `${name}\0` },
    { name, parent_id: 0 }, { name, parent_id: -1 }, { name, parent_id: 1.5 }, { name, parent_id: 2147483648 },
    { name, parent_id: String(f.id) }, { name, parent_id: true }, { name, parent_id: [f.id] }, { name, parent_id: {} },
    { name, owner_sub: 'someone' }, { name, id: f.id },
  ];
  for (const body of bad) {
    const post = await api('POST', '/api/folders', body);
    o.adoptFolder(post); // if the server wrongly created it, it is still deleted after the test
    assert.equal(post.status, 400, `POST ${JSON.stringify(body)}`);
    assert.equal((await change(f.id, body)).status, 400, `PUT ${JSON.stringify(body)}`);
  }
  for (const body of [{}, { parent_id: null }]) {
    const post = await api('POST', '/api/folders', body);
    o.adoptFolder(post);
    assert.deepEqual([post.status, post.body], [400, { error: 'name is required' }], `POST ${JSON.stringify(body)}`);
  }
  assert.deepEqual((await change(f.id, {})).body, { error: 'name or parent_id is required' });
  assert.deepEqual(await stored(f.id), before);
});

test('a name of 200 characters is accepted, one of 201 refused; characters, not bytes', async (t) => {
  const o = objects(t);
  const name = uniqueName('long');
  const long = name + 'é'.repeat(200 - name.length);
  const f = await o.folder({ name: long });
  assert.equal(f.name, long);
  const post = await api('POST', '/api/folders', { name: `${long}é` });
  o.adoptFolder(post);
  assert.deepEqual([post.status, post.body], [400, { error: 'name must be at most 200 characters' }]);
  assert.equal((await change(f.id, { name: `${long}é` })).status, 400);
  assert.equal((await stored(f.id)).row.name, long);
});

test('bad folder ids are refused with 400, also one above what the database can hold', async () => {
  for (const bad of ['abc', '0', '-1', '1.5', '1e3', '+1', '0x1', '2147483648', '99999999999999999999']) {
    for (const [method, body] of [['PUT', { name: uniqueName('badid') }], ['DELETE']]) {
      const res = await api(method, `/api/folders/${bad}`, body);
      assert.deepEqual([res.status, res.body], [400, { error: 'bad id' }], `${method} /api/folders/${bad}`);
    }
  }
});

test('a folder the test deleted is missing: PUT 404, DELETE 204, and nothing can be put into it (404)', async (t) => {
  const o = objects(t);
  const gone = await deletedFolderId(t);
  const put = await change(gone, { name: uniqueName('ghost') });
  assert.deepEqual([put.status, put.body], [404, { error: 'Not found' }]);
  assert.equal((await change(gone, { parent_id: null })).status, 404);
  assert.equal((await remove(gone)).status, 204);
  const post = await api('POST', '/api/folders', { name: uniqueName('orphan'), parent_id: gone });
  o.adoptFolder(post);
  assert.deepEqual([post.status, post.body], [404, NO_PARENT]);
  const f = await o.folder();
  const before = await stored(f.id);
  const move = await change(f.id, { name: uniqueName('orphan'), parent_id: gone });
  assert.deepEqual([move.status, move.body], [404, NO_PARENT]);
  assert.deepEqual(await stored(f.id), before, 'neither the place nor the name changed');
  assert.equal((await api('GET', `/api/folders/${f.id}`)).status, 404, 'there is no route that reads one folder');
});

test('a folder cannot go into itself or into its own branch (409), and nothing changes', async (t) => {
  const o = objects(t);
  const [a, b, c] = await chain(o, 3);
  const before = [await stored(a.id), await stored(b.id), await stored(c.id)];
  for (const target of [a, b, c]) {
    const res = await change(a.id, { name: uniqueName('loop'), parent_id: target.id });
    assert.deepEqual([res.status, res.body], [409, OWN_BRANCH]);
  }
  assert.deepEqual([await stored(a.id), await stored(b.id), await stored(c.id)], before);
});

test('ten levels are the limit, for a new folder and for a moved branch (409)', async (t) => {
  const o = objects(t);
  const levels = await chain(o, 10); // the tenth is accepted
  const deeper = await api('POST', '/api/folders', { name: uniqueName('level-11'), parent_id: levels[9].id });
  o.adoptFolder(deeper);
  assert.deepEqual([deeper.status, deeper.body], [409, TOO_DEEP]);
  assert.deepEqual((await stored(levels[9].id)).children, []);
  const branch = await chain(o, 3);
  const before = await stored(branch[0].id);
  const over = await change(branch[0].id, { parent_id: levels[7].id });
  assert.deepEqual([over.status, over.body], [409, TOO_DEEP], 'three levels below the eighth');
  assert.deepEqual(await stored(branch[0].id), before);
  const fits = await change(branch[0].id, { parent_id: levels[6].id });
  assert.deepEqual([fits.status, fits.body.parent_id], [200, levels[6].id], 'three levels below the seventh end at the tenth');
});

test('only an empty folder is deleted: a folder, a report or a dashboard in it each refuse it alone (409)', async (t) => {
  const o = objects(t);
  for (const [what, make, path] of [
    ['a folder', (id) => o.folder({ parent_id: id }), 'folders'],
    ['a report', async (id) => (await api('PUT', `/api/reports/${(await o.report()).id}`, { folder_id: id })).body, 'reports'],
    ['a dashboard', async (id) => (await api('PUT', `/api/dashboards/${(await o.dashboard()).id}`, { folder_id: id })).body, 'dashboards'],
  ]) {
    const f = await o.folder();
    const inside = await make(f.id);
    assert.equal(what === 'a folder' ? inside.parent_id : inside.folder_id, f.id, `${what} is in the folder`);
    const before = await stored(f.id);
    const refused = await remove(f.id);
    assert.deepEqual([refused.status, refused.body], [409, NOT_EMPTY], what);
    assert.deepEqual(await stored(f.id), before, `${what}: the folder is as it was`);
    if (path !== 'folders') assert.deepEqual((await api('GET', `/api/${path}/${inside.id}`)).body.folder_id, f.id, `${what} is still in it`);
    assert.equal((await api('DELETE', `/api/${path}/${inside.id}`)).status, 204);
    assert.equal((await remove(f.id)).status, 204, `${what}: emptied, it is deleted`);
    assert.equal(await stored(f.id), null);
    assert.equal((await remove(f.id)).status, 204, 'a second delete answers the same');
  }
});

test('two opposite moves at the same moment: one is made, the other refused, and both folders stay in the tree', async (t) => {
  const o = objects(t);
  for (let round = 0; round < 5; round += 1) {
    const a = await o.folder();
    const b = await o.folder();
    const answers = await Promise.all([change(a.id, { parent_id: b.id }), change(b.id, { parent_id: a.id })]);
    assert.deepEqual(answers.map((r) => r.status).sort(), [200, 409]);
    const [inner, outer] = answers[0].status === 200 ? [a, b] : [b, a];
    assert.deepEqual(answers.find((r) => r.status === 409).body, OWN_BRANCH);
    assert.deepEqual([(await stored(inner.id)).row.parent_id, (await stored(outer.id)).row.parent_id], [outer.id, null]);
  }
});

test('filing a report while the folder is deleted: the folder stays with it, or is gone and the report unfiled', async (t) => {
  const o = objects(t);
  const report = await o.report();
  for (let round = 0; round < 8; round += 1) {
    const f = await o.folder();
    const [filed, deleted] = await Promise.all([api('PUT', `/api/reports/${report.id}`, { folder_id: f.id }), remove(f.id)]);
    assert.ok(['200/409', '404/204'].includes(`${filed.status}/${deleted.status}`), `the answers ${filed.status}/${deleted.status}`);
    const place = (await api('GET', `/api/reports/${report.id}`)).body.folder_id;
    assert.deepEqual([place, (await stored(f.id))?.row.id ?? null], filed.status === 200 ? [f.id, f.id] : [null, null]);
    assert.equal((await api('PUT', `/api/reports/${report.id}`, { folder_id: null })).status, 200);
  }
});

test('a workbook holds only reports, orders current membership and refuses stale changes', async t => {
  const o = objects(t);
  const parent = await o.folder();
  const book = await o.folder({ workbook: true, parent_id: parent.id });
  assert.equal(book.workbook, true);
  const nested = await api('POST', '/api/folders', { name: uniqueName('nested'), parent_id: book.id });
  o.adoptFolder(nested);
  assert.equal(nested.status, 409);
  const board = await o.dashboard();
  assert.equal((await api('PUT', '/api/dashboards/' + board.id, { folder_id: book.id })).status, 409);
  const ids = [(await o.report()).id, (await o.report()).id];
  for (const id of ids) assert.equal((await api('PUT', '/api/reports/' + id, { folder_id: book.id })).status, 200);
  assert.equal((await remove(book.id)).status, 409);
  assert.equal((await change(book.id, { tabs: [ids[0], ids[0]] })).status, 400);
  assert.equal((await change(book.id, { tabs: [ids[1], ids[0]] })).status, 200);
  assert.deepEqual((await stored(book.id)).row.tabs, [ids[1], ids[0]]);
  assert.equal((await api('PUT', '/api/reports/' + ids[1], { folder_id: null })).status, 200);
  assert.equal((await change(book.id, { tabs: ids })).status, 409);
  const { row } = await stored(book.id);
  assert.deepEqual(row.tabs, [ids[0]]);
  assert.ok(!('workbook_tabs' in row));
});
