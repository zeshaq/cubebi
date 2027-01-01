import assert from 'node:assert/strict';
import test from 'node:test';
import { previewChoices, previewSelection } from '../../web/client/src/pages/draftQuery.js';

const count = { draft: 'sales.count', live: 'sales.count' };
const total = { draft: 'sales.total', live: 'sales.revenue' };
const town = { draft: 'sales.town', live: 'sales.city_alias' };
const purchased = { draft: 'sales.purchased', live: 'sales.created_at' };
const dateField = { name: purchased.live, type: 'time' };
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

test('excludes private, hidden, non-queryable and synthetic fields and time measures', () => {
  const view = {
    ...sales,
    measures: [{ name: count.live, public: false }, { name: total.live, queryable: false }, dateField],
    dimensions: [
      { name: town.live, isVisible: false },
      { name: 'sales.synthetic', synthetic: true },
    ],
  };
  const pairs = [...members, purchased, { draft: 'sales.synthetic', live: 'sales.synthetic' }];
  assert.deepEqual(previewChoices('sales', pairs, [view]), { measures: [], dimensions: [] });
});

test('time grouping requires a mapped, visible and queryable dimension in the current view', () => {
  const view = { ...sales, dimensions: [dateField] };
  const pairs = [...members, purchased];
  for (const flag of [{ public: false }, { visible: false }, { isVisible: false },
    { queryable: false }, { synthetic: true }]) {
    const choices = previewChoices('sales', pairs, [{ ...view, dimensions: [{ ...dateField, ...flag }] }]);
    assert.deepEqual(choices.dimensions, []);
    assert.equal(previewSelection(choices, count.draft, purchased.draft), null);
  }
  assert.deepEqual(previewChoices('sales', members, [view]).dimensions, []);
  const other = { ...view, name: 'orders' };
  assert.deepEqual(previewChoices('sales', pairs, [other, sales]).dimensions, [town]);
  const outside = { draft: 'orders.purchased', live: purchased.live };
  assert.deepEqual(previewChoices('sales', [outside], [view]).dimensions, []);
});

test('renamed time grouping orders by the live field and reads its qualified bucket', () => {
  const view = { ...sales, dimensions: [...sales.dimensions, dateField] };
  const choices = previewChoices('sales', [...members, purchased], [view]);
  assert.deepEqual(choices.measures, [count, total]);
  assert.deepEqual(choices.dimensions, [town, { ...purchased, time: true }]);
  const select = interval => previewSelection(choices, total.draft, purchased.draft, interval);
  assert.deepEqual(select(), select('month'));
  for (const granularity of ['day', 'week', 'month', 'quarter', 'year']) {
    assert.deepEqual(select(granularity), {
      columns: [{
        draft: `sales.purchased (${granularity})`,
        live: `sales.created_at.${granularity}`,
        granularity,
      }, total],
      query: {
        measures: ['sales.revenue'], dimensions: [],
        timeDimensions: [{ dimension: 'sales.created_at', granularity }],
        order: { 'sales.created_at': 'desc' }, timezone: 'UTC', limit: 10,
      },
    });
  }
  for (const invalid of ['hour', 'minute', '', 'MONTH', null, ['month']]) {
    assert.equal(select(invalid), null);
  }
  assert.equal(previewSelection(choices, purchased.draft), null);
  assert.equal(previewSelection(choices, total.draft, purchased.live), null);
  assert.equal(previewSelection(choices, total.draft, 'sales.created_at.month'), null);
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
