// What the client knows of content permissions (plan 1.6 package 3, task 1.6.3, ADR 0041):
// web/client/src/components/sharing/contentAccess.js, and that no file outside that folder reads an answer's access.
// Node's built-in test runner, no dependency: node --test 'tests/web/*.test.mjs'

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import {
  CONTENT_REFUSAL, createBody, hasReport, isContentRefusal, mayEdit, mayManage, mayShare,
} from '../../web/client/src/components/sharing/contentAccess.js';

import { destinations } from '../../web/client/src/components/folders.js';

const SRC = new URL('../../web/client/src/', import.meta.url);
const SHARING = 'components/sharing/';

test('a create at the top level is private by default and ignores invalid choices', () => {
  assert.deepEqual(createBody({ name: 'r', query: {}, viz: null }), { name: 'r', query: {}, viz: null });
  assert.deepEqual(createBody({ name: 'f', parent_id: null }), { name: 'f', parent_id: null });
  assert.deepEqual(createBody({ name: 'd', folder_id: null }), { name: 'd', folder_id: null });
  for (const inside of [{ name: 'f', parent_id: 4 }, { name: 'd', folder_id: 4 }]) assert.deepEqual(createBody(inside), inside);
  for (const choice of ['private', 'invalid', null]) assert.deepEqual(createBody({ name: 'd' }, choice), { name: 'd' });
  assert.deepEqual(createBody({ name: 'd' }, 'full'), { name: 'd', everyone: 'full' });
  const body = { name: 'r' };
  createBody(body);
  assert.deepEqual(body, { name: 'r' }, 'the body given is not changed');
});

test("the content refusal is the platform's text, and no other refusal is taken for it", () => {
  assert.equal(CONTENT_REFUSAL, 'Not allowed for this content');
  assert.ok(readFileSync(new URL('../../platform/src/errors.ts', import.meta.url), 'utf8').includes(`'${CONTENT_REFUSAL}'`), "the platform's sentence");
  assert.equal(isContentRefusal(CONTENT_REFUSAL), true);
  for (const text of ['Not allowed for your role', 'Not found', 'Invalid CSRF token', '', null, undefined]) assert.equal(isContentRefusal(text), false, String(text));
});

test('a tile has its report unless the server left it out', () => {
  assert.equal(hasReport({ id: 1, report: { id: 2 } }), true);
  for (const item of [{ id: 1, report: null }, { id: 1 }, null, undefined]) assert.equal(hasReport(item), false);
});

/** The names of an answer about access that a text of the client reads: only components/sharing/ may. */
function accessRead(text) {
  return ['access', 'everyone_access', 'shared_with_me', 'reports_not_shared']
    .filter((name) => (name === 'access' ? /\.access\b|\[\s*['"`]access['"`]|\{[^{}=]*\baccess\b[^{}]*\}\s*=/ : new RegExp(`\\b${name}\\b`)).test(text));
}

test('no file outside components/sharing/ reads the access of an answer', () => {
  const files = readdirSync(SRC, { recursive: true }).filter((f) => /\.jsx?$/.test(f)).sort();
  assert.ok(files.includes('components/folders.js') && files.includes('pages/Home.jsx') && files.some((f) => f.startsWith(SHARING)), 'the files are found');
  const found = files.filter((f) => !f.startsWith(SHARING)).flatMap((f) => accessRead(readFileSync(new URL(f, SRC), 'utf8')).map((name) => `${f}: ${name}`));
  assert.deepEqual(found, []);
});

test('the search of the test above finds what it must', () => {
  assert.deepEqual(accessRead("if (report.access === 'full') share();"), ['access']);
  assert.deepEqual(accessRead("report['access']"), ['access']);
  assert.deepEqual(accessRead('const { name, access } = report;'), ['access']);
  assert.deepEqual(accessRead('row.everyone_access; row.shared_with_me; answer.reports_not_shared'), ['everyone_access', 'shared_with_me', 'reports_not_shared']);
  assert.deepEqual(accessRead('// the no-access state, accessible names, accessToken'), []);
});

test('every create of the app takes its body from createBody()', () => {
  const read = (f) => readFileSync(new URL(f, SRC), 'utf8');
  const creates = readdirSync(SRC, { recursive: true }).filter((f) => /\.jsx?$/.test(f))
    .flatMap((f) => [...read(f).matchAll(/api\.post\(\s*['"`]\/api\/(reports|dashboards|folders)['"`]\s*,\s*([^\n]*)/g)].map((m) => [f, m[1], m[2].startsWith('createBody(')]));
  assert.deepEqual(creates.sort(), [['components/ChatActions.jsx', 'reports', true], ['components/WorkbookAction.jsx', 'reports', true], ['components/explore/SqlWorkspace.jsx', 'reports', true], ['pages/Dashboards.jsx', 'dashboards', true], ['pages/Explore.jsx', 'reports', true]]);
  assert.match(read('components/folders.js'), /path: PATHS\.folder, body: createBody\(/);
});

test('edit and full access allow editing, but only full allows moving or deleting', () => {
  for (const [access, edit, manage] of [
    ['view', false, false],
    ['edit', true, false],
    ['full', true, true],
    [null, false, false],
    [undefined, false, false],
    ['unknown', false, false],
  ]) {
    assert.equal(mayEdit({ access }), edit, String(access));
    assert.equal(mayManage({ access }), manage, String(access));
    assert.equal(mayShare({ access }, true), manage, String(access));
    assert.equal(mayShare({ access }, false), false, String(access));
  }
  for (const missing of [null, undefined, {}]) {
    assert.equal(mayEdit(missing), false);
    assert.equal(mayManage(missing), false);
  }
});

test('the move picker offers only folders with edit or full access, including children of view-only folders', () => {
  const tree = [
    { id: 1, name: 'Parent', access: 'view', children: [
      { id: 2, name: 'Editable', access: 'edit', children: [] },
    ] },
    { id: 3, name: 'Full', access: 'full', children: [] },
  ];
  assert.deepEqual(destinations(tree, 'Home', null, mayEdit).map(({ value }) => value), ['home', '2', '3']);
  assert.deepEqual(destinations(tree, 'Home', 1, mayEdit).map(({ value }) => value), ['home', '3']);
});

test('mayShare refuses a missing item even when sharing is allowed', () => {
  for (const missing of [null, undefined, {}]) assert.equal(mayShare(missing, true), false);
  assert.equal(mayShare({ access: 'full' }), false);
});
