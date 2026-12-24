import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseRowLimit } from '../src/rowLimit.js';

test('defaults to 100 for empty or undefined', () => {
  assert.equal(parseRowLimit(''), 100);
  assert.equal(parseRowLimit(undefined), 100);
});

test('accepts canonical integers from 1 to 100', () => {
  for (const [raw, expected] of [['1', 1], ['9', 9], ['10', 10], ['42', 42], ['99', 99], ['100', 100]] as const)
    assert.equal(parseRowLimit(raw), expected);
});

test('rejects non-canonical, out-of-range and non-numeric values without echoing raw', () => {
  const invalid = ['0', '101', '-1', '+1', '01', '001', '1.0', '1.5', '1e2', '0x10', ' 1', '1 ', '\t1', '1\n', ' ', 'abc', 'NaN', 'Infinity', '١٢', '１２', '1_0', 'secret-98765'];
  for (const raw of invalid) {
    let caught: unknown;
    try { parseRowLimit(raw); } catch (error) { caught = error; }
    if (!(caught instanceof Error)) assert.fail('expected a generic Error');
    assert.equal(caught.constructor, Error);
    assert.match(caught.message, /CUBEBI_AI_ROW_CAP/);
    assert.equal(caught.message, 'CUBEBI_AI_ROW_CAP: expected an integer from 1 to 100');
  }
});
