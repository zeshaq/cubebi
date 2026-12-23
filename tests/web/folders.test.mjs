// The rules of Home (plan 1.6 package 2, task 1.6.2): the way to a folder, what is in it, where a thing may be moved, and
// that a move sends the new place and nothing else (web/client/src/components/folders.js).
// Node's built-in test runner, no dependency: node --test 'tests/web/*.test.mjs'

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  HOME, allFolders, destinations, failure, inFolder, pathText, pathTo, placeOf, requestFor,
} from '../../web/client/src/components/folders.js';

const node = (id, name, parent_id, ...children) => ({ id, name, parent_id, children });
// Sales (1) holds Europe (2), which holds Germany (3); a second Sales (4) holds a second Europe (5); a folder named Home (6).
const tree = [
  node(1, 'Sales', null, node(2, 'Europe', 1, node(3, 'Germany', 2))),
  node(4, 'Sales', null, node(5, 'Europe', 4)),
  node(6, 'Home', null),
];
const labels = (list) => list.map((d) => d.label);
const values = (list) => list.map((d) => d.value);

test('every folder is reached, in the order of the tree', () => {
  assert.deepEqual(allFolders(tree).map(({ folder }) => folder.id), [1, 2, 3, 4, 5, 6]);
  assert.deepEqual(allFolders([]), []);
});

test('the breadcrumbs: the folders from the root down, by a number or an address; none for a folder that is not there', () => {
  assert.equal(pathText(pathTo(tree, 3)), 'Sales / Europe / Germany');
  assert.deepEqual(pathTo(tree, '3').map((f) => f.id), [1, 2, 3]);
  for (const id of [7, '7', 'abc', '3x', '', null, undefined, '03', '3.0']) assert.equal(pathTo(tree, id), null, String(id));
});

test('Home lists what is in no folder, a folder what is in it and not what is deeper', () => {
  const rows = [{ id: 10, folder_id: null }, { id: 11, folder_id: 1 }, { id: 12, folder_id: 2 }, { id: 13 }];
  assert.deepEqual(inFolder(rows, null).map((r) => r.id), [10, 13]);
  assert.deepEqual(inFolder(rows, 1).map((r) => r.id), [11]);
  assert.deepEqual(inFolder(rows, 3), []);
});

test('Home also lists what is in a folder that the tree leaves out, once there is a tree; no folder lists it', () => {
  const rows = [{ id: 10, folder_id: null }, { id: 11, folder_id: 1 }, { id: 12, folder_id: 3 }, { id: 13, folder_id: 99 }];
  assert.deepEqual(inFolder(rows, null, tree).map((r) => r.id), [10, 13]);
  assert.deepEqual(inFolder(rows, null, []).map((r) => r.id), [10, 11, 12, 13]);
  assert.deepEqual(inFolder(rows, null, null).map((r) => r.id), [10], 'no tree: only what is in no folder');
  assert.deepEqual([inFolder(rows, 1, tree), inFolder(rows, 3, tree)].map((l) => l.map((r) => r.id)), [[11], [12]]);
});

test('the places of a report: Home and every folder; paths that read the same carry their id', () => {
  const list = destinations(tree, 'Home');
  assert.deepEqual(values(list), [HOME, '1', '2', '3', '4', '5', '6']);
  assert.deepEqual(labels(list), ['Home', 'Sales (1)', 'Sales / Europe (2)', 'Sales / Europe / Germany', 'Sales (4)', 'Sales / Europe (5)', 'Home (6)']);
  assert.equal(new Set(labels(list)).size, list.length, 'no two places read the same');
  assert.deepEqual(destinations([], 'Home'), [{ value: HOME, label: 'Home' }]);
});

test('the places of a folder leave out the folder and everything inside it', () => {
  assert.deepEqual(values(destinations(tree, 'Home', 1)), [HOME, '4', '5', '6']);
  assert.deepEqual(values(destinations(tree, 'Home', 2)), [HOME, '1', '4', '5', '6']);
  assert.deepEqual(values(destinations(tree, 'Home', 3)), [HOME, '1', '2', '4', '5', '6']);
  assert.deepEqual(labels(destinations(tree, 'Home', 4)), ['Home', 'Sales', 'Sales / Europe', 'Sales / Europe / Germany', 'Home (6)'], 'a name that is unique among the places needs no id');
});

test('where a thing is: the parent of a folder, the folder of a report or dashboard', () => {
  assert.deepEqual([placeOf('folder', tree[0]), placeOf('folder', tree[0].children[0])], [HOME, '1']);
  assert.deepEqual([placeOf('report', { folder_id: null }), placeOf('report', { folder_id: 3 }), placeOf('dashboard', {})], [HOME, '3', HOME]);
});

test('a move sends the place and nothing else, and nothing at all when the thing is there already', () => {
  const report = { id: 20, name: 'r', query: { measures: ['sales.revenue'] }, query_kind: 'json', viz: { type: 'bar' }, folder_id: 1, version: 3 };
  assert.deepEqual(requestFor({ act: 'move', kind: 'report', thing: report, place: '2' }), { method: 'PUT', path: '/api/reports/20', body: { folder_id: 2 } });
  assert.deepEqual(requestFor({ act: 'move', kind: 'report', thing: report, place: HOME }).body, { folder_id: null });
  assert.equal(requestFor({ act: 'move', kind: 'report', thing: report, place: '1' }), null);
  const dashboard = { id: 21, name: 'd', description: 'x', date_range: 'last 7 days', folder_id: null };
  assert.deepEqual(requestFor({ act: 'move', kind: 'dashboard', thing: dashboard, place: '3' }), { method: 'PUT', path: '/api/dashboards/21', body: { folder_id: 3 } });
  assert.equal(requestFor({ act: 'move', kind: 'dashboard', thing: dashboard, place: HOME }), null);
  const folder = tree[0].children[0];
  assert.deepEqual(requestFor({ act: 'move', kind: 'folder', thing: folder, place: HOME }), { method: 'PUT', path: '/api/folders/2', body: { parent_id: null } });
});

test('a create, a rename and a delete', () => {
  assert.deepEqual(requestFor({ act: 'create', kind: 'folder', folderId: null, name: ' New ' }), { method: 'POST', path: '/api/folders', body: { name: 'New', parent_id: null } }, 'a folder at the top starts private');
  assert.deepEqual(requestFor({ act: 'create', kind: 'folder', folderId: 2, name: 'New' }).body, { name: 'New', parent_id: 2 }, 'one inside a folder does not');
  assert.deepEqual(requestFor({ act: 'rename', kind: 'folder', thing: tree[0], name: 'Other' }), { method: 'PUT', path: '/api/folders/1', body: { name: 'Other' } });
  assert.equal(requestFor({ act: 'rename', kind: 'folder', thing: tree[0], name: ' Sales ' }), null);
  assert.deepEqual(requestFor({ act: 'delete', kind: 'folder', thing: tree[0] }), { method: 'DELETE', path: '/api/folders/1' });
  assert.throws(() => requestFor({ act: 'share', kind: 'folder', thing: tree[0] }), TypeError);
});

test("a failure: the server's own sentence for a conflict, with what to do for a folder that is not empty", () => {
  const texts = { emptyFirst: 'Empty it.', gone: 'Gone.', folderGone: 'No folder.', placeGone: 'No place.' };
  const source = readFileSync(new URL('../../platform/src/routes/folders.ts', import.meta.url), 'utf8');
  const occupied = 'Folder is not empty (it may hold items you cannot see)';
  assert.ok(source.includes(`'${occupied}'`), "the platform's sentence");
  assert.equal(failure('delete', { status: 409, message: occupied }, texts), `${occupied}. Empty it.`);
  for (const act of ['create', 'move']) assert.equal(failure(act, { status: 409, message: 'Too deep' }, texts), 'Too deep');
  const missing = { status: 404, message: 'Referenced item not found' };
  assert.deepEqual([failure('move', missing, texts), failure('create', missing, texts)], ['No place.', 'No folder.']);
  assert.ok(readFileSync(new URL('../../platform/src/errors.ts', import.meta.url), 'utf8').includes("'Referenced item not found'"), "the platform's text for a missing place");
  assert.equal(failure('rename', { status: 404, message: 'Not found' }, texts), 'Gone.');
  assert.equal(failure('move', { status: 500, message: 'Internal error' }, texts), 'Internal error');
  assert.equal(failure('move', { status: undefined, message: 'Failed to fetch' }, texts), 'Failed to fetch');
});

test('a move into a folder may adopt its access, even when already there', () => {
  const report = { id: 20, folder_id: 1 };
  assert.deepEqual(requestFor({ act: 'move', kind: 'report', thing: report, place: '2', accessMode: 'folder' }).body, { folder_id: 2, access: 'folder' });
  assert.deepEqual(requestFor({ act: 'move', kind: 'report', thing: report, place: '1', accessMode: 'folder' }).body, { folder_id: 1, access: 'folder' });
});
