// shares (plan 2.6, S3): percent of the total per category, or a refusal of the whole chart.
// Node's built-in test runner, no dependency: node --test 'tests/web/*.test.mjs'

import { test } from 'node:test';
import assert from 'node:assert/strict';

const { shares } = await import(new URL('../../web/client/src/components/charts/shares.js', import.meta.url).href);

const ok = (series) => {
  const result = shares(series);
  assert.equal('reason' in result, false, JSON.stringify(result));
  assert.ok(Array.isArray(result.series));
  return result.series;
};
const refused = (series) => {
  const result = shares(series);
  assert.equal(typeof result.reason, 'string', JSON.stringify(result));
  assert.ok(result.reason.length);
  assert.equal('series' in result, false);
};

test('percent of the total per category, across all series', () => {
  assert.deepEqual(ok([
    { name: 'A', data: [1, 3], meta: {} },
    { name: 'B', data: [3, 1], meta: {} },
  ]).map((s) => s.data), [[25, 75], [75, 25]]);
  assert.deepEqual(ok([{ data: [5, 10], meta: {} }]).map((s) => s.data), [[100, 100]]);
});

test('a zero-total category is null, other categories are shares', () => {
  assert.deepEqual(ok([
    { data: [0, 1], meta: {} },
    { data: [0, 3], meta: {} },
  ]).map((s) => s.data), [[null, 25], [null, 75]]);
});

test('input is not mutated and the result is new', () => {
  const input = [{ data: [1, 3], meta: {} }, { data: [3, 1], meta: {} }];
  const result = ok(input);
  assert.deepEqual(input, [{ data: [1, 3], meta: {} }, { data: [3, 1], meta: {} }]);
  assert.notEqual(result[0], input[0]);
  assert.notEqual(result[0].data, input[0].data);
});

test('same unit, adds true or absent, is allowed', () => {
  const eur = { format: 'currency', currency: 'EUR', adds: true };
  assert.deepEqual(ok([{ data: [1], meta: eur }, { data: [3], meta: { ...eur } }])[0].data, [25]);
});

test('refuses a negative value, a missing value, different units and adds: false', () => {
  refused([{ data: [-1, 2], meta: {} }]);
  refused([{ data: [1, null], meta: {} }, { data: [1, 2], meta: {} }]);
  refused([{ data: [1], meta: { format: 'currency' } }, { data: [1], meta: {} }]);
  refused([{ data: [1], meta: { format: 'currency', currency: 'USD' } }, { data: [1], meta: { format: 'currency', currency: 'EUR' } }]);
  refused([{ data: [1], meta: { adds: false } }]);
});
