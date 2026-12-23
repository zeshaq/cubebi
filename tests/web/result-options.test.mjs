import { test } from 'node:test';
import assert from 'node:assert/strict';
import { availability, resultOptions } from '../../web/client/src/components/result/options.js';

const amount = 'sales.amount', region = 'sales.region';
const members = new Map([[amount, { aggType: 'sum', type: 'number' }], [region, { type: 'string' }]]);
const q = { dimensions: [region], measures: [amount], timeDimensions: [{ dimension: 'sales.date', dateRange: 'last week' }] };
const result = { topN: { n: 5, by: region, measure: amount, other: true }, compare: 'year' };

test('malformed or unsupported result settings stay off', () => {
  assert.deepEqual(resultOptions({ result }), result);
  assert.deepEqual(resultOptions({ type: 'kpi', result }), {});
  assert.deepEqual(resultOptions({ result: { ...result, extra: true } }), {});
  for (const n of [0, -1, 2.5, 51, '5']) {
    assert.deepEqual(resultOptions({ result: { ...result, topN: { ...result.topN, n } } }), {});
  }
});

test('nested filters, offsets and unknown members block both settings', () => {
  const check = extra => availability({ ...q, ...extra }, result, members);
  assert.ok(check({}).compare.ok && check({}).topN.ok);
  for (const extra of [{ offset: 1 }, { ungrouped: true }, { filters: [{ or: [{ and: [{ dimension: amount }] }] }] },
    { filters: [{ member: 'sales.missing' }] }, { timeDimensions: [{ compareDateRange: ['last week'] }] }]) {
    assert.ok(!check(extra).compare.ok && !check(extra).topN.ok);
  }
  assert.ok(!check({ timeDimensions: [{ dateRange: ['2024-02-30', '2024-03-12'] }] }).compare.ok);
  assert.ok(!check({ timeDimensions: [] }).compare.ok);
  assert.ok(!check({ dimensions: [] }).topN.ok);
});
