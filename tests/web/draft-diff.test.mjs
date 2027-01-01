import assert from 'node:assert/strict';
import test from 'node:test';
import { draftDiff } from '../../web/client/src/pages/draftDiff.js';

function checkDiff(left, right, simplified = false) {
  const diff = draftDiff(left.join('\n'), right.join('\n'));
  const { lines, added, removed } = diff;
  assert.equal(diff.simplified, simplified);
  assert.deepEqual(lines.filter(l => l.kind !== 'add').map(l => l.text), left);
  assert.deepEqual(lines.filter(l => l.kind !== 'remove').map(l => l.text), right);
  assert.equal(added, lines.filter(l => l.kind === 'add').length);
  assert.equal(removed, lines.filter(l => l.kind === 'remove').length);
  return diff;
}

test('empty and equal drafts normalize CRLF and ignore one final newline', () => {
  assert.deepEqual(draftDiff('', ''), { lines: [], added: 0, removed: 0, simplified: false });
  const source = ['name: orders', '', '  id: 1'];
  const equal = checkDiff(source, source);
  assert.equal(equal.added + equal.removed, 0);
  assert.deepEqual(draftDiff(source.join('\r\n') + '\r\n', source.join('\n')), equal);
  assert.deepEqual(draftDiff('a\n', 'a\n\n').lines, [
    { kind: 'same', text: 'a' },
    { kind: 'add', text: '' },
  ]);
});

test('disjoint replacements retain repeated keys, indentation and literal text', () => {
  const left = ['items:', '  - id: 1', '    name: old', '  - id: 2', '    name: old', 'end: true'];
  const right = ['items:', '  - id: 1', '    name: <b>', '  - id: 2', '      name: old', 'end: true'];
  const diff = checkDiff(left, right);
  assert.deepEqual(diff.lines.map(l => l.kind), [
    'same', 'same', 'remove', 'add', 'same', 'remove', 'add', 'same',
  ]);
  assert.deepEqual(checkDiff(left, right), diff);
});

test('ties favor deletion while preserving the longest common subsequence', () => {
  const diff = checkDiff(['a', 'b', 'a'], ['b', 'a', 'b']);
  assert.deepEqual(diff.lines.map(l => l.kind), ['remove', 'same', 'same', 'add']);
});

test('large one-sided edits and small changes between long common ends stay exact', () => {
  const edge = Array(16000).fill('x');
  assert.equal(checkDiff([], edge).added, edge.length);
  assert.equal(checkDiff(edge, []).removed, edge.length);
  const diff = checkDiff([...edge, 'old', ...edge], [...edge, 'new', ...edge]);
  assert.equal(diff.added, 1);
  assert.equal(diff.removed, 1);
});

test('near 64 KiB per side falls back to replacing only the oversized middle', () => {
  const middle = Array(32760).fill('x');
  const left = ['top', 'a', ...middle, 'b', 'end'];
  const right = ['top', 'c', ...middle, 'd', 'end'];
  const { lines, added, removed } = checkDiff(left, right, true);
  assert.equal(removed, middle.length + 2);
  assert.equal(added, removed);
  assert.equal(lines[0].kind, 'same');
  assert.equal(lines[removed].kind, 'remove');
  assert.equal(lines[removed + 1].kind, 'add');
  assert.equal(lines.at(-1).kind, 'same');
});
