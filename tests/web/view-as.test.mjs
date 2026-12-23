// "View as" for admins, the client's pure parts (plan 1.4 package 9, task 1.4.6): the body the panel sends, the banner's
// sentence, who gets the entry, whose page asks again, and when a page loads again, is held back or stays.
// Node's built-in test runner, no dependency: node --test 'tests/web/*.test.mjs'
//
// CUBEBI_VIEW_AS_MODULE names another copy of the module, for the negative controls (a deliberately broken copy). The line
// "view-as.test.mjs tests <file>" in the output says which one was tested.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = new URL('../../', import.meta.url);
const file = process.env.CUBEBI_VIEW_AS_MODULE
  ? pathToFileURL(process.env.CUBEBI_VIEW_AS_MODULE).href
  : new URL('web/client/src/components/viewAs.js', root).href;
console.log(`view-as.test.mjs tests ${fileURLToPath(file)}${process.env.CUBEBI_VIEW_AS_MODULE ? ' (CUBEBI_VIEW_AS_MODULE is set)' : ''}`);
const { ROLES, HOLD_MS, contextBody, contextSentence, offersViewAs, asksAgain, differs, reloadHeld, pageStep } = await import(file);

// Answers of GET /api/me, as platform/src/routes/auth.ts gives them (only the keys read here, and the two that must not be).
const own = (role, sub = 'sub-a') => ({ sub, role, realRole: role, permissions: ['content.read'], groups: ['all-countries'], viewAs: null });
const under = (viewAs, sub = 'sub-a') => ({ ...own('admin', sub), role: viewAs.role, viewAs });
const VIEWER_DE = { role: 'viewer', groups: [], country: 'Germany' };
// What the server shows for a stored context that fails its own validator (platform/src/viewAs.ts, FAIL_CLOSED_CONTEXT).
const FAIL_CLOSED = { role: 'viewer', groups: [], country: null };

test('the roles of the panel: the four, Viewer first', () => {
  assert.deepEqual(ROLES, [
    { id: 'viewer', label: 'Viewer' }, { id: 'explorer', label: 'Explorer' }, { id: 'developer', label: 'Developer' }, { id: 'admin', label: 'Admin' },
  ]);
});

test('the body: groups one per line, trimmed, empty lines dropped; an empty country is null', () => {
  assert.deepEqual(contextBody({ role: 'viewer', groups: '', country: '' }), { role: 'viewer', groups: [], country: null });
  assert.deepEqual(contextBody({ role: 'explorer', groups: '  finance \n\n\t\nsales\r\nnorth west\r', country: '  Germany ' }),
    { role: 'explorer', groups: ['finance', 'sales', 'north west'], country: 'Germany' });
  assert.deepEqual(contextBody({ role: 'viewer', groups: ' \n ', country: '   ' }), { role: 'viewer', groups: [], country: null });
});

test('the body: what the server refuses is sent as typed (no rule of the server is repeated)', () => {
  assert.deepEqual(contextBody({ role: 'viewer', groups: '<b>\na\na', country: '-x' }), { role: 'viewer', groups: ['<b>', 'a', 'a'], country: '-x' });
  const many = Array.from({ length: 25 }, (_, i) => `g${i}`);
  assert.deepEqual(contextBody({ role: 'viewer', groups: many.join('\n'), country: '' }).groups, many);
});

test('the sentence: role, groups and country; "no groups" and "no country" spelled out', () => {
  assert.equal(contextSentence(under({ role: 'explorer', groups: ['finance', 'sales'], country: 'Germany' })),
    'Viewing as: Explorer · groups: finance, sales · country: Germany');
  assert.equal(contextSentence(under(VIEWER_DE)), 'Viewing as: Viewer · no groups · country: Germany');
  assert.equal(contextSentence(under({ role: 'developer', groups: ['finance'], country: null })), 'Viewing as: Developer · groups: finance · no country');
});

test('the sentence of a context whose role is Admin, and of the fail-closed one', () => {
  assert.equal(contextSentence(under({ role: 'admin', groups: [], country: 'France' })), 'Viewing as: Admin · no groups · country: France');
  assert.equal(contextSentence(under(FAIL_CLOSED)), 'Viewing as: Viewer · no groups · no country');
});

test('no sentence without a context, whatever the role: it is read from viewAs, never from role', () => {
  for (const role of ['viewer', 'explorer', 'developer', 'admin']) assert.equal(contextSentence(own(role)), '', role);
  assert.equal(contextSentence({ ...own('admin'), role: 'viewer', groups: ['finance'] }), '');
  assert.equal(contextSentence({ ...under(VIEWER_DE), role: 'admin' }), 'Viewing as: Viewer · no groups · country: Germany');
  assert.equal(contextSentence(null), '');
});

test('the sentence of a role this client does not know: the name itself, never an inherited property', () => {
  assert.equal(contextSentence(under({ role: 'constructor', groups: [], country: null })), 'Viewing as: constructor · no groups · no country');
});

test('the entry: only for a person whose own role is admin, and not under a context', () => {
  assert.equal(offersViewAs(own('admin')), true);
  for (const role of ['viewer', 'explorer', 'developer']) assert.equal(offersViewAs(own(role)), false, role);
  for (const context of [VIEWER_DE, FAIL_CLOSED, { role: 'admin', groups: [], country: null }]) {
    assert.equal(offersViewAs(under(context)), false, `an admin under ${JSON.stringify(context)}`);
  }
  assert.equal(offersViewAs(null), false);
  assert.equal(offersViewAs({}), false);
});

test('the entry never reads role, roles or permissions', () => {
  assert.equal(offersViewAs({ ...own('viewer'), role: 'admin', roles: ['admin'], permissions: ['admin'] }), false);
  assert.equal(offersViewAs({ ...own('admin'), role: 'viewer', roles: [], permissions: [] }), true);
});

test('who asks again: an admin, and anyone while a context is shown; nobody else', () => {
  assert.equal(asksAgain(own('admin')), true);
  assert.equal(asksAgain(under(VIEWER_DE)), true);
  assert.equal(asksAgain({ ...own('viewer'), viewAs: VIEWER_DE }), true);
  for (const role of ['viewer', 'explorer', 'developer']) assert.equal(asksAgain(own(role)), false, role);
  assert.equal(asksAgain(null), false);
});

test('two answers differ in the subject, either role or the context, and in nothing else', () => {
  const a = under({ role: 'viewer', groups: ['finance'], country: 'Germany' });
  assert.equal(differs(a, structuredClone(a)), false);
  assert.equal(differs(a, { ...a, csrfToken: 'another', expiresAt: 'later', permissions: [], groups: [], displayName: 'X' }), false);
  assert.equal(differs(a, { ...a, sub: 'sub-b' }), true);
  assert.equal(differs(a, { ...a, role: 'explorer' }), true);
  assert.equal(differs(a, { ...a, realRole: 'viewer' }), true);
  assert.equal(differs(a, { ...a, viewAs: null }), true);
  for (const change of [{ role: 'admin' }, { groups: [] }, { groups: ['finance', 'sales'] }, { country: null }]) {
    assert.equal(differs(a, { ...a, viewAs: { ...a.viewAs, ...change } }), true, JSON.stringify(change));
  }
  assert.equal(differs(own('admin'), under({ role: 'admin', groups: [], country: null })), true, 'a context of role Admin');
});

test('the hold: under 10 seconds, over, with unsaved changes, with no time kept', () => {
  const now = 1_000_000;
  assert.equal(HOLD_MS, 10_000);
  assert.deepEqual(reloadHeld({ now, last: now, unsaved: false }), { wait: 10_000 });
  assert.deepEqual(reloadHeld({ now, last: now - 9_999, unsaved: false }), { wait: 1 });
  assert.equal(reloadHeld({ now, last: now - 10_000, unsaved: false }), null);
  assert.equal(reloadHeld({ now, last: now - 60_000, unsaved: false }), null);
  assert.deepEqual(reloadHeld({ now, last: now - 60_000, unsaved: true }), { wait: 0 });
  assert.deepEqual(reloadHeld({ now, last: now - 4_000, unsaved: true }), { wait: 6_000 });
  assert.equal(reloadHeld({ now, last: null, unsaved: false }), null);
  assert.deepEqual(reloadHeld({ now, last: null, unsaved: true }), { wait: 0 });
  assert.equal(reloadHeld({ now, last: now + 3_600_000, unsaved: false }), null, 'a clock that was set back');
});

test('the step of a page: load, hold, and none when the answer is the drawn one', () => {
  const now = 1_000_000;
  const admin = own('admin');
  const viewed = under(VIEWER_DE);
  const step = (o) => pageStep({ drawn: admin, latest: viewed, now, last: null, unsaved: false, ...o });
  assert.deepEqual(step({}), { step: 'load', wait: 0 });
  assert.deepEqual(step({ last: now - 4_000 }), { step: 'hold', wait: 6_000 });
  assert.deepEqual(step({ unsaved: true }), { step: 'hold', wait: 0 });
  assert.deepEqual(step({ last: now - 10_000 }), { step: 'load', wait: 0 });
  assert.deepEqual(step({ latest: structuredClone(admin), unsaved: true }), { step: 'none', wait: 0 });
});

test('the time is over and the answer is the drawn one again: no load', () => {
  const now = 1_000_000;
  const admin = own('admin');
  assert.deepEqual(pageStep({ drawn: admin, latest: under(VIEWER_DE), now, last: now - 4_000, unsaved: false }), { step: 'hold', wait: 6_000 });
  assert.deepEqual(pageStep({ drawn: admin, latest: structuredClone(admin), now: now + 6_000, last: now - 4_000, unsaved: false }), { step: 'none', wait: 0 });
});

test('the step when leaving a context: load, held like entering', () => {
  const now = 1_000_000;
  assert.deepEqual(pageStep({ drawn: under(VIEWER_DE), latest: own('admin'), now, last: null, unsaved: false }), { step: 'load', wait: 0 });
  assert.deepEqual(pageStep({ drawn: under(VIEWER_DE), latest: own('admin'), now, last: now - 4_000, unsaved: false }), { step: 'hold', wait: 6_000 });
});
