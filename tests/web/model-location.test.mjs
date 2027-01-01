import assert from 'node:assert/strict';
import test from 'node:test';
import { modelLocation } from '../../web/client/src/pages/modelLocation.js';

test('accepts only a leading, one-based server location', () => {
  assert.deepEqual(modelLocation('Line 1, column 1. Invalid title.', 'title:'), { line: 1, offset: 0 });
  for (const message of [
    null, 'Invalid YAML.', 'Error: Line 1, column 1. Invalid.',
    ' Line 1, column 1. Invalid.', 'line 1, column 1. Invalid.',
    'Line 1 column 1. Invalid.', 'Line 1, column 1: Invalid.',
    'Line 1, column 1.Invalid.', 'Line 1, column 1. ',
    'Line 0, column 1. Invalid.', 'Line 1, column 0. Invalid.',
    'Line 01, column 1. Invalid.', 'Line 1, column +1. Invalid.',
    'Line 1, column 1.5. Invalid.', 'Line 9007199254740992, column 1. Invalid.',
    'Line 1, column 9007199254740992. Invalid.',
  ]) {
    assert.equal(modelLocation(message, 'abc'), null, String(message));
  }
});

test('allows line ends and EOF without spilling into the next line', () => {
  const locate = (line, column, yaml = 'ab\n\nx\n') =>
    modelLocation(`Line ${line}, column ${column}. Missing value.`, yaml);
  assert.deepEqual(locate(1, 3), { line: 1, offset: 2 });
  assert.equal(locate(1, 4), null);
  assert.deepEqual(locate(2, 1), { line: 2, offset: 3 });
  assert.equal(locate(2, 2), null);
  assert.deepEqual(locate(4, 1), { line: 4, offset: 6 });
  assert.equal(locate(4, 2), null);
  assert.equal(locate(5, 1), null);
  assert.deepEqual(locate(1, 1, ''), { line: 1, offset: 0 });
  assert.deepEqual(locate(1, 4, 'abc'), { line: 1, offset: 3 });
  assert.equal(locate(1, 5, 'abc'), null);
});

test('maps UTF-16 columns to textarea offsets after newline normalization', () => {
  const yaml = '🧊\r\n一\r\n\t😀e\u0301!\rZ';
  assert.deepEqual(modelLocation('Line 3, column 6. Unexpected !', yaml),
    { line: 3, offset: 10 });
  assert.deepEqual(modelLocation('Line 4, column 1. Unexpected Z', yaml),
    { line: 4, offset: 12 });
  assert.equal(modelLocation('Line 1, column 4. Invalid.', yaml), null);
});
