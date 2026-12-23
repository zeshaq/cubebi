import { test } from 'node:test';
import assert from 'node:assert/strict';
import { messages } from '../../scripts/client-strings.mjs';

test('extracts client copy without executing source or reading comments and imports', () => {
  const input = [
    "import panel from './panel.jsx'; // Ignore me",
    "throw Error('Stop');",
    'const title = n => `Select ${n} rows`;',
    'const view = <button aria-label="Select all">Select {enabled ? "now" : "later"}</button>;',
  ].join('\n');
  const entries = messages('fixture.jsx', input);
  assert.deepEqual(entries.map(({ kind, text, line }) => [kind, text, line]), [
    ['literal', 'Stop', 2], ['template', 'Select {0} rows', 3], ['aria-label', 'Select all', 4],
    ['markup', 'Select', 4], ['literal', 'now', 4], ['literal', 'later', 4],
  ]);
});

test('unparseable markup cannot silently drop strings', () => {
  assert.throws(() => messages('incomplete.jsx', 'const x = <div>oops'), /incomplete.jsx/);
});
