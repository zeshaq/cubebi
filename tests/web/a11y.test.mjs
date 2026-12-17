// requireLabel, the check that an icon-only button has an accessible name (plan 2.0 package 1). Node's built-in test
// runner, no dependency: node --test 'tests/web/*.test.mjs'

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = new URL('../../', import.meta.url);
const { requireLabel, menuTriggerName } = await import(new URL('web/client/src/ui/a11y.js', root).href);
const source = (file) => readFileSync(fileURLToPath(new URL(`web/client/src/ui/${file}`, root)), 'utf8');
// Anything that would make a check depend on the build: Vite's and Node's mode flags.
const BUILD_MODE = /import\.meta\.env|process\.env|NODE_ENV|\bDEV\b|PROD/;

test('requireLabel throws without an accessible name', () => {
  for (const props of [undefined, null, {}, { label: '' }, { label: '   ' }, { label: 5 }, { 'aria-label': '' }, { title: 'Close' }]) {
    assert.throws(() => requireLabel(props), TypeError, `no throw for ${JSON.stringify(props)}`);
  }
});

test('requireLabel passes with a label, and gives the name', () => {
  assert.equal(requireLabel({ label: 'Close panel' }), 'Close panel');
  assert.equal(requireLabel({ 'aria-label': 'Move earlier' }), 'Move earlier');
  assert.equal(requireLabel({ label: '  Dismiss ' }), 'Dismiss');
  assert.equal(requireLabel({ label: 'Label wins', 'aria-label': 'Second' }), 'Label wins');
});

test('IconButton calls requireLabel with no build-mode condition', () => {
  assert.match(source('IconButton.jsx'), /const name = requireLabel\(/);
  assert.doesNotMatch(source('IconButton.jsx'), BUILD_MODE);
});

test('a menu trigger that is not plain text needs a label: menuTriggerName throws without one', () => {
  const icon = { type: 'svg', props: {} }; // what JSX gives for <Icon name="more" />
  for (const trigger of [icon, undefined, null, '', '   ', false]) {
    for (const label of [undefined, '', '  ']) {
      assert.throws(() => menuTriggerName(trigger, label), TypeError, `no throw for ${JSON.stringify(trigger)}, ${JSON.stringify(label)}`);
    }
  }
  assert.equal(menuTriggerName(icon, 'More actions'), 'More actions');
  assert.equal(menuTriggerName('', ' Account '), 'Account');
});

test('a menu trigger with visible text is named by it, and a label is passed on only when given', () => {
  assert.equal(menuTriggerName('Demo Explorer'), undefined);
  assert.equal(menuTriggerName('Demo Explorer', ''), undefined);
  assert.equal(menuTriggerName(42), undefined);
  assert.equal(menuTriggerName('Demo Explorer', 'Account'), 'Account');
});

test('Menu names its trigger through menuTriggerName, and a11y.js and Menu.jsx carry no build-mode condition', () => {
  const menu = source('Menu.jsx');
  assert.match(menu, /const triggerName = menuTriggerName\(trigger, triggerLabel\);/);
  assert.match(menu, /aria-label=\{triggerName\}/);
  assert.doesNotMatch(menu, /aria-label=\{triggerLabel\}/);
  for (const file of ['a11y.js', 'Menu.jsx', 'IconButton.jsx']) assert.doesNotMatch(source(file), BUILD_MODE, file);
  // The pattern itself catches what it is for.
  for (const line of ['if (import.meta.env.DEV) check();', "if (process.env.NODE_ENV !== 'production') check();"]) {
    assert.match(line, BUILD_MODE);
  }
});
