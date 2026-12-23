import { test } from 'node:test';
import assert from 'node:assert/strict';
import { canHighlight, completeAnswer } from '../../web/client/src/components/interaction/highlightRules.js';
import { highlightPie } from '../../web/client/src/components/charts/highlightPie.js';

const types = new Map([['v.count', 'count'], ['v.total', 'sum'], ['v.rate', 'number']]);
const query = { measures: ['v.count'], limit: 2 };

test('only additive and untruncated results can form a highlighted share', () => {
  assert.ok(canHighlight('pie', query, types));
  assert.ok(canHighlight('bar', { measures: ['v.total'] }, types));
  assert.ok(!canHighlight('pie', { measures: ['v.rate'] }, types));
  assert.ok(!canHighlight('bar', { ...query, filters: [{ or: [{ member: 'v.total' }] }] }, types));
  assert.ok(!canHighlight('bar', { ...query, offset: 1 }, types));
  const answer = (...values) => ({ query: () => query, rawData: () => values.map(v => ({ 'v.count': v })) });
  assert.ok(completeAnswer(query, answer(0)));
  for (const data of [answer(1, 2), answer(null), answer(-3)]) assert.ok(!completeAnswer(query, data));
});

test('donut matches on raw keys after sorting and refuses ambiguous or outsize values', () => {
  const ring = pairs => ({
    option: { series: [{ data: pairs.map(([name, value]) => ({ name, value })) }] },
    points: { rows: pairs.map(([key]) => ({ xValues: [key] })), series: [{ meta: {} }] },
  });
  const full = ring([['x', 10], ['y', 9]]);
  const selected = highlightPie(full, ring([['y', 8], ['x', 1]]));
  assert.deepEqual(selected.option.series[1].data.map(d => d.value), [1, 9, 8, 1]);
  assert.equal(highlightPie(full, ring([['x', 11]])), null);
  assert.equal(highlightPie(full, ring([['x', 1], ['x', 2]])), null);
  assert.equal(highlightPie(full, ring([['z', 2]])), null);
});
