import { test } from 'node:test';
import assert from 'node:assert/strict';
import { requestFor, HOME } from '../../web/client/src/components/folders.js';
import { createBody } from '../../web/client/src/components/sharing/contentAccess.js';
import { creationChoice, createOptions, moveWarnings, needsNarrow, sharedEntries, grantBody } from '../../web/client/src/components/sharing/sharing.js';

test('new content is private by default. A non-admin context cannot retain ownership', () => {
  for (const role of ['viewer', 'explorer', 'developer', 'admin']) {
    const me = { role, viewAs: { role } };
    assert.equal(creationChoice(me, 'private'), role === 'admin' ? 'private' : 'full');
    assert.equal(creationChoice(me, 'view'), role === 'admin' ? 'view' : 'full');
    assert.equal(creationChoice({ role }, 'full'), 'private');
    assert.equal(createOptions(me).forced?.id ?? null, role === 'admin' ? null : 'full');
    assert.deepEqual(createOptions(me).options.map((o) => o.id), role === 'admin' ? ['private', 'view'] : []);
    assert.equal(createOptions({ role, viewAs: null }).options[0].id, 'private');
    assert.deepEqual(createOptions(me, { inFolder: true }).options, []);
  }
  assert.deepEqual(createBody({ name: 'r' }, 'view'), { name: 'r', everyone: 'view' });
  assert.deepEqual(createBody({ name: 'f', parent_id: 2 }, 'full'), { name: 'f', parent_id: 2 });
});

test('adopting a folder may change grants in place, never at Home', () => {
  const move = { act: 'move', kind: 'report', thing: { id: 7, folder_id: 2 }, place: '2', accessMode: 'folder' };
  assert.deepEqual(requestFor(move).body, { folder_id: 2, access: 'folder' });
  assert.deepEqual(requestFor({ ...move, place: HOME }).body, { folder_id: null });
  assert.equal(requestFor({ ...move, accessMode: 'keep' }), null);
});

test('a destination only warns about possible gains when everyone does not already have full access', () => {
  const item = (everyone_access) => ({ everyone_access });
  const gains = 'The owner of this folder and people with access to it will get access to this';
  const keeps = 'Everyone will still be able to open this';
  assert.deepEqual(moveWarnings(item(null), item('view'), 'keep'), [gains, 'Everyone will be able to open this']);
  assert.deepEqual(moveWarnings(item(null), item(null), 'folder'), [gains]);
  assert.deepEqual(moveWarnings(item('full'), item(null), 'keep'), [keeps]);
  assert.deepEqual(moveWarnings(item('full'), item(null), 'folder'), []);
  assert.deepEqual(moveWarnings(item('edit'), null, 'keep'), [keeps]);
});

test('narrowing compares only the same inherited principal and does not warn for a removal', () => {
  const principal = { principal_type: 'group', principal: 'sales' };
  const inherited = [{ ...principal, level: 'edit' }];
  for (const level of ['view', 'edit', 'full', null]) {
    assert.equal(needsNarrow(inherited, principal, level), level === 'view');
  }
  assert.equal(needsNarrow(inherited, { ...principal, principal_type: 'user' }, 'view'), false);
});

test('shared folders appear once, direct shared reports appear even under a folder', () => {
  const item = { id: 1, shared_with_me: true, access: 'view' };
  const folders = [{ id: 2, children: [{ ...item, children: [{ id: 3, children: [] }] }] }];
  const rows = sharedEntries({ folders, reports: [{ ...item, folder_id: 1 }], dashboards: [{ id: 4 }] });
  assert.deepEqual(rows.map(({ kind }) => kind).sort(), ['folder', 'report']);
});

test('grant bodies send only the principal, level and explicit confirmation', () => {
  const existing = { principal_type: 'everyone', principal: 'stale', level: 'view', reports_not_shared: { hidden: 2 } };
  assert.deepEqual(grantBody({ ...existing, narrow: true }), { principal_type: 'everyone', principal: null, level: 'view', narrow: true });
  assert.ok(!grantBody(existing).narrow);
});

test('narrowing also applies below a full inherited level, not only below edit', () => {
  const principal = { principal_type: 'group', principal: 'sales' };
  assert.equal(needsNarrow([{ ...principal, level: 'full' }], principal, 'edit'), true);
  assert.equal(needsNarrow([{ ...principal, level: 'full' }], principal, 'full'), false);
  assert.equal(needsNarrow([{ ...principal, level: 'view' }], principal, 'edit'), false);
});
