import assert from 'node:assert/strict';
import test from 'node:test';
import { reconcileDraft } from '../../web/client/src/pages/modelReconcile.js';

function checkBothWays(base, local, latest, expected) {
  assert.equal(reconcileDraft(base, local, latest), expected);
  assert.equal(reconcileDraft(base, latest, local), expected);
}

test('adjacent title and description replacements retain whitespace and newline style after normalization', () => {
  const base = 'views:\r\n  - name: orders\r\n    title: Old\r\n    description: Before\r\n\r\n';
  checkBothWays(base, base.replace('Old', 'Sales'), base.replace('Before', '"A: B"  '),
    'views:\n  - name: orders\n    title: Sales\n    description: "A: B"  \n\n');
});

test('shared edits appear once alongside independent replacements without a final newline', () => {
  checkBothWays('title: A\n\ndescription: B\n\nname: C',
    'title: X\n\ndescription: Y\n\nname: C',
    'title: A\n\ndescription: Y\n\nname: Z',
    'title: X\n\ndescription: Y\n\nname: Z');
});

test('unchanged and identical sides preserve empty text, insertions and final newlines', () => {
  checkBothWays('', '', '', '');
  checkBothWays('', '', '\r\n', '\n');
  checkBothWays('a\n', 'a\r\n', '', '');
  checkBothWays('a', 'a\r\nb\r\n', 'a\nb\n', 'a\nb\n');
  checkBothWays('a\n', 'a\n', 'a', 'a');
  checkBothWays('a', 'a', 'a\r', 'a\r');
});

test('one conflicting replacement blocks the entire suggestion', () => {
  checkBothWays('a\nb\nc', 'x\ny\nc', 'a\nz\nw', null);
  checkBothWays('', 'title: A', 'title: B', null);
});

test('concurrent structural changes and newline edits need manual review', () => {
  const base = 'title: A\ndescription: B';
  const local = 'title: X\ndescription: B';
  for (const latest of [base + '\n', base + '\nname: C', 'title: A', '',
    'title: A\nname: C', 'title: A\n  description: B', 'title: A\n']) {
    checkBothWays(base, local, latest, null);
  }
  checkBothWays('a\nb', 'a\nx\nb', 'a\ny\nb', null);
  checkBothWays('a\nb\n', 'x\nb\n', 'a\nb', null);
});

test('moves and repeated lines cannot silently discard or duplicate an edit', () => {
  checkBothWays('a\nb\nc', 'b\na\nc', 'a\nb\nx', null);
  checkBothWays('a\nb\nc', 'b\nx\nc', 'a\nb\ny', null);
  checkBothWays('a\nb\na', 'x\nb\na', 'a\nb\ny', null);
  checkBothWays('a\nb\nc', 'x\nb\nc', 'a\nb\nx', null);
  checkBothWays('a\nb\nc', 'b\nb\nc', 'a\nb\nx', null);
});

test('oversized comparisons never suggest a truncated or simplified merge', () => {
  const lines = Array.from({ length: 8000 }, (_, i) => `k${i}: a`);
  const base = lines.join('\n');
  const local = base.replace('k0: a', 'k0: b').replace('k7999: a', 'k7999: b');
  const latest = base.replace('k4000: a', 'k4000: c');
  checkBothWays(base, local, latest, null);
  checkBothWays(base, local, local, local);
  checkBothWays(base, base, latest, latest);
});
