// Format of describeCheck for POST /api/reports/:id/alerts/:alertId/check
// results (platform/src/alerts/evaluate.ts). Node's built-in test runner,
// no dependency: node --test 'tests/web/*.test.mjs'

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkOutcome, describeCheck } from '../../web/client/src/components/alertResult.js';

const base = {
  checkedAt: '2026-01-15T12:00:00.000Z',
  timeZone: 'Europe/Berlin',
  numbers: { period: '2026-01-15T00:00:00.000', value: 42 },
};

test('history outcomes need no historical numbers', () => {
  for (const [answer, fired, expected] of [
    ['holds', true, 'New match'],
    ['holds', false, 'Still matching'],
    ['holds-not', false, 'Not matching'],
    ['no-data', false, 'No data'],
  ]) {
    assert.equal(checkOutcome({ checkedAt: base.checkedAt, answer, fired }), expected);
  }
});

test('matching levels show the distance on either side without subtraction noise', () => {
  assert.deepEqual(describeCheck({ answer: 'holds', fired: true, numbers: { value: 0.3 } },
    { kind: 'level', is: 'above', line: 0.1 }), ['New match', 'Value 0.3', '0.2 above the threshold']);
  assert.deepEqual(describeCheck({ answer: 'holds', numbers: { value: -0 } },
    { kind: 'level', is: 'below', line: 1200 }), ['Still matching', 'Value 0', '1,200 below the threshold']);
});

test('unusual matches measure from the crossed edge of the range', () => {
  const numbers = { low: -1, high: 3, median: 1, mad: 1 };
  for (const [value, expected] of [[-3, '2 below the usual range'], [8, '5 above the usual range']]) {
    assert.equal(describeCheck({ answer: 'holds', numbers: { ...numbers, value } },
      { kind: 'unusual' }).at(-1), expected);
  }
});

test('change keeps its sign while excess uses the magnitude in percentage points', () => {
  for (const [direction, percent, signed, excess] of [
    ['rise', 11, '+11', '1 percentage point'],
    ['fall', -12.5, '-12.5', '2.5 percentage points'],
    ['either', -15, '-15', '5 percentage points'],
  ]) {
    assert.deepEqual(describeCheck({ answer: 'holds', numbers: { percent } },
      { kind: 'change', direction, percent: 10 }),
    ['Still matching', `Change ${signed}%`, `${excess} above the required change`]);
  }
});

test('a change within the evaluator tolerance meets the target without a spurious fraction', () => {
  for (const percent of [10, -10, 9.999999999, 10.000000001]) {
    assert.equal(describeCheck({ answer: 'holds', numbers: { percent } },
      { kind: 'change', direction: 'either', percent: 10 }).at(-1), 'Met the required change exactly');
  }
});

test('omit distances for nonmatches, missing inputs and nonfinite arithmetic', () => {
  const level = { kind: 'level', is: 'above', line: 1 };
  for (const [answer, numbers, rule] of [
    ['holds-not', { value: 0 }, level],
    ['no-data', { value: 2 }, level],
    ['holds', { value: null }, level],
    ['holds', { value: Number.MAX_VALUE }, { ...level, line: -Number.MAX_VALUE }],
    ['holds', { value: 4, low: 1, high: Infinity }, { kind: 'unusual' }],
    ['holds', { percent: null }, { kind: 'change', direction: 'fall', percent: 5 }],
  ]) {
    assert.deepEqual(describeCheck({ answer, numbers }, rule), describeCheck({ answer, numbers }));
  }
});

test('new and continuing matches preserve the reporting period and integer precision', () => {
  assert.deepEqual(describeCheck({ ...base, answer: 'holds', fired: true }),
    ['New match', 'Period starting 2026-01-15 00:00 (Europe/Berlin)', 'Value 42']);
  assert.deepEqual(describeCheck({ answer: 'holds', fired: false, numbers: { value: 1234567890123 } }),
    ['Still matching', 'Value 1,234,567,890,123']);
});

test('signed changes distinguish zero from an absent observation', () => {
  assert.deepEqual(describeCheck({ answer: 'holds-not', numbers: { previous: 8, value: 9, percent: 12.5 } }),
    ['Not matching', 'Value 9', 'Previous 8', 'Change +12.5%']);
  assert.deepEqual(describeCheck({ answer: 'no-data', reason: 'previous-zero', numbers: { previous: 0 } }),
    ['No data', 'Previous 0', 'A percentage change from zero is undefined.']);
  assert.deepEqual(describeCheck({ answer: 'no-data', reason: 'no-rows', numbers: { value: null } }),
    ['No data', 'No rows for this check.']);
});

test('show the sample size during warmup and the range even when deviation is zero', () => {
  assert.deepEqual(describeCheck({ answer: 'no-data', reason: 'too-few-values', numbers: { earlier: 1 } }),
    ['No data', '1 earlier value', 'At least 8 earlier values are needed.']);
  assert.deepEqual(describeCheck({ answer: 'holds-not', numbers: { low: 5, high: 5, median: 5, mad: 0, earlier: 8 } }),
    ['Not matching', 'Usual range 5 to 5', 'Median 5 · MAD 0', '8 earlier values']);
});
