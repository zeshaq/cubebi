import assert from 'node:assert/strict';
import test from 'node:test';
import { previewChoices, previewSelection } from '../../web/client/src/pages/draftQuery.js';

const count = { draft: 'sales.count', live: 'sales.count' };
const total = { draft: 'sales.total', live: 'sales.revenue' };
const town = { draft: 'sales.town', live: 'sales.city_alias' };
const members = [count, total, town];
const sales = {
  name: 'sales',
  measures: [{ name: count.live }, { name: total.live }, { name: 'sales.cost' }],
  dimensions: [{ name: town.live, type: 'string' }],
};

test('only mapped members from the selected public view are eligible on both sides', () => {
  const outside = { draft: 'orders.count', live: 'orders.count' };
  const view = { ...sales, measures: [...sales.measures, { name: outside.live }] };
  const orders = { name: 'orders', measures: [{ name: 'sales.missing' }] };
  const pairs = [...members, outside,
    { draft: 'orders.total', live: total.live },
    { draft: 'sales.other', live: outside.live },
    { draft: 'sales.missing', live: 'sales.missing' }];
  assert.deepEqual(previewChoices('sales', pairs, [orders, view]), {
    measures: [count, total], dimensions: [town],
  });
  for (const cubes of [[], [orders], [{ ...sales, public: false }]]) {
    assert.deepEqual(previewChoices('sales', pairs, cubes), { measures: [], dimensions: [] });
  }
});

test('excludes private, hidden, non-queryable, synthetic and time fields', () => {
  const view = {
    ...sales,
    measures: [{ name: count.live, public: false }, { name: total.live, queryable: false }],
    dimensions: [
      { name: town.live, isVisible: false },
      { name: 'sales.date', type: 'time' },
      { name: 'sales.synthetic', synthetic: true },
    ],
  };
  const pairs = [...members, ...view.dimensions.slice(1).map(({ name }) => ({ draft: name, live: name }))];
  assert.deepEqual(previewChoices('sales', pairs, [view]), { measures: [], dimensions: [] });
});

test('ungrouped selection uses exactly the chosen live measure', () => {
  const choices = previewChoices('sales', members, [sales]);
  assert.deepEqual(previewSelection(choices, total.draft), {
    columns: [total],
    query: { measures: ['sales.revenue'], dimensions: [], timezone: 'UTC', limit: 10 },
  });
  assert.equal(previewSelection(choices, total.live), null);
  assert.equal(previewSelection(choices, town.draft), null);
  assert.equal(previewSelection(choices, count.draft, total.draft), null);
});

test('restoring a removed dimension uses its original live alias for grouping and ordering', () => {
  const removed = previewChoices('sales', [count, total], [sales]);
  assert.deepEqual(removed.dimensions, []);
  assert.equal(previewSelection(removed, count.draft, town.draft), null);
  const restored = previewChoices('sales', members, [sales]);
  assert.deepEqual(previewSelection(restored, count.draft, town.draft), {
    columns: [town, count],
    query: {
      measures: ['sales.count'], dimensions: ['sales.city_alias'],
      order: { 'sales.city_alias': 'asc' }, timezone: 'UTC', limit: 10,
    },
  });
});
