// Format of describeCheck for POST /api/reports/:id/alerts/:alertId/check
// results (platform/src/alerts/evaluate.ts). Node's built-in test runner,
// no dependency: node --test 'tests/web/*.test.mjs'

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { describeCheck } from '../../web/client/src/components/alertResult.js';

const base = {
  checkedAt: '2026-01-15T12:00:00.000Z',
  timeZone: 'Europe/Berlin',
  numbers: { period: '2026-01-15T00:00:00.000', value: 42 },
};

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
