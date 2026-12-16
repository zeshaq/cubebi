// requireLabel, the check that an icon-only button has an accessible name (plan 2.0 package 1). Node's built-in test
// runner, no dependency: node --test 'tests/web/*.test.mjs'

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = new URL('../../', import.meta.url);
const { requireLabel } = await import(new URL('web/client/src/ui/a11y.js', root).href);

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
  const source = readFileSync(fileURLToPath(new URL('web/client/src/ui/IconButton.jsx', root)), 'utf8');
  assert.match(source, /const name = requireLabel\(/);
  assert.doesNotMatch(source, /import\.meta\.env|process\.env|NODE_ENV|\bDEV\b|PROD/);
});
