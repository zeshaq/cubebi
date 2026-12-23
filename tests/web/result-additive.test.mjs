import { test } from 'node:test';
import assert from 'node:assert/strict';

const { membersOf, addsUp, canFill } = await import(new URL('../../web/client/src/components/result/additive.js', import.meta.url).href);

const CUBES = [
  {
    name: 'sales',
    measures: [
      { name: 'sales.revenue', aggType: 'sum', type: 'number', title: 'Revenue', format: 'currency' },
      { name: 'sales.orders', aggType: 'count', type: 'number' },
      { name: 'sales.customers', aggType: 'count_distinct', type: 'number' },
      { name: 'sales.avg_order', aggType: 'avg', type: 'number' },
      { name: 'sales.margin', aggType: 'number', type: 'number' },
      { name: 'sales.cumulative_revenue', aggType: 'sum', type: 'number', cumulative: true },
      { name: 'sales.max_revenue', aggType: 'max', type: 'number' },
    ],
    dimensions: [
      { name: 'sales.channel', type: 'string' },
      { name: 'sales.ordered_at', type: 'time' },
    ],
    segments: [{ name: 'sales.online', type: 'string' }],
  },
  {
    name: 'orders',
    measures: [{ name: 'orders.count', aggType: 'count', type: 'number' }],
    dimensions: [{ name: 'orders.status', type: 'string' }],
  },
];

test('membersOf: Map from loadMeta cubes, full metadata kept', () => {
  const members = membersOf(CUBES);
  assert.ok(members instanceof Map);
  assert.equal(members.size, 12);
  assert.equal(members.get('sales.revenue'), CUBES[0].measures[0]);
  assert.deepEqual(members.get('sales.revenue'), { name: 'sales.revenue', aggType: 'sum', type: 'number', title: 'Revenue', format: 'currency' });
  assert.equal(members.get('sales.channel'), CUBES[0].dimensions[0]);
  assert.equal(members.get('sales.online'), CUBES[0].segments[0]);
  assert.equal(members.get('orders.count'), CUBES[1].measures[0]);
  assert.equal(members.get('sales.missing'), undefined);
});

test('membersOf: { cubes } wrapper, bad input is an empty Map, never throws', () => {
  assert.equal(membersOf({ cubes: CUBES }).get('sales.revenue'), CUBES[0].measures[0]);
  for (const bad of [undefined, null, 'sales', 42, {}, { cubes: 'no' }, [null, 42, 'x', { measures: 'no' }]]) {
    const members = membersOf(bad);
    assert.ok(members instanceof Map, String(bad));
    assert.equal(members.size, 0, String(bad));
  }
  assert.equal(membersOf([{ measures: [{ aggType: 'sum' }, { name: '' }, { name: 7 }, null] }]).size, 0);
  assert.equal(membersOf([{ measures: [{ name: 'a.b', aggType: 'sum' }] }, { measures: [{ name: 'a.b', aggType: 'avg' }] }]).get('a.b').aggType, 'sum');
});

test('addsUp: only count and sum, not cumulative', () => {
  const members = membersOf(CUBES);
  assert.equal(addsUp(members.get('sales.revenue')), true);
  assert.equal(addsUp(members.get('sales.orders')), true);
  assert.equal(addsUp(members.get('orders.count')), true);
  for (const name of ['sales.customers', 'sales.avg_order', 'sales.margin', 'sales.cumulative_revenue', 'sales.max_revenue']) {
    assert.equal(addsUp(members.get(name)), false, name);
  }
  assert.equal(addsUp({ name: 'x.count', aggType: 'count', cumulative: true }), false);
  assert.equal(addsUp({ name: 'x.sum', aggType: 'sum', cumulative: false }), true);
  assert.equal(addsUp({ name: 'x.min', aggType: 'min' }), false);
  assert.equal(addsUp({ name: 'x.none' }), false);
  for (const bad of [undefined, null, 'sales.revenue', 42, true, []]) assert.equal(addsUp(bad), false, String(bad));
  assert.equal(addsUp({ name: 'x.sum', type: 'sum' }), false);
  assert.equal(addsUp({ name: 'x.number', type: 'number' }), false);
  assert.equal(addsUp({ name: 'x.avg', aggType: 'avg', type: 'sum' }), false);
});

const BASE = { measures: ['sales.revenue'], dimensions: ['sales.channel'], timeDimensions: [{ dimension: 'sales.ordered_at', granularity: 'month', dateRange: ['2026-10-01', '2026-12-31'] }] };

test('canFill: additive measure on a plain query', () => {
  const members = membersOf(CUBES);
  assert.equal(canFill(BASE, members, 'sales.revenue'), true);
  assert.equal(canFill({ ...BASE, measures: ['sales.orders'] }, members, 'sales.orders'), true);
  assert.equal(canFill(BASE, { 'sales.revenue': { name: 'sales.revenue', aggType: 'sum' } }, 'sales.revenue'), true);
});

test('canFill: non-additive or unknown measure cannot fill', () => {
  const members = membersOf(CUBES);
  for (const name of ['sales.customers', 'sales.avg_order', 'sales.margin', 'sales.cumulative_revenue', 'sales.missing', '', undefined, null, 42]) {
    assert.equal(canFill(BASE, members, name), false, String(name));
  }
  assert.equal(canFill(BASE, undefined, 'sales.revenue'), false);
  assert.equal(canFill(BASE, null, 'sales.revenue'), false);
  for (const bad of [undefined, null, 'query', 42, []]) assert.equal(canFill(bad, members, 'sales.revenue'), false, String(bad));
});

test('canFill: a filter on a measure blocks, however deep; a dimension filter does not', () => {
  const members = membersOf(CUBES);
  const onMeasure = { member: 'sales.revenue', operator: 'gt', values: ['100'] };
  const onDimension = { member: 'sales.channel', operator: 'equals', values: ['Web'] };
  assert.equal(canFill({ ...BASE, filters: [onDimension] }, members, 'sales.revenue'), true);
  assert.equal(canFill({ ...BASE, filters: [onMeasure] }, members, 'sales.revenue'), false);
  assert.equal(canFill({ ...BASE, filters: [{ and: [{ or: [{ and: [onMeasure] }] }] }] }, members, 'sales.revenue'), false);
  assert.equal(canFill({ ...BASE, filters: [{ or: [onDimension, { and: [onDimension] }] }] }, members, 'sales.revenue'), true);
  assert.equal(canFill({ ...BASE, filters: [{ dimension: 'sales.channel', operator: 'equals', values: ['Web'] }] }, members, 'sales.revenue'), true);
  assert.equal(canFill({ ...BASE, filters: [{ dimension: 'sales.revenue', operator: 'gt', values: ['100'] }] }, members, 'sales.revenue'), false);
  assert.equal(canFill({ ...BASE, filters: [{ member: 'sales.ordered_at', operator: 'inDateRange', values: ['2026-10-01', '2026-12-31'] }] }, members, 'sales.revenue'), true);
});

test('canFill: unreadable or unknown filter members block', () => {
  const members = membersOf(CUBES);
  assert.equal(canFill({ ...BASE, filters: [{ member: 'sales.unknown', operator: 'equals', values: ['x'] }] }, members, 'sales.revenue'), false);
  assert.equal(canFill({ ...BASE, filters: [{ operator: 'equals', values: ['x'] }] }, members, 'sales.revenue'), false);
  assert.equal(canFill({ ...BASE, filters: [{ and: 'no' }] }, members, 'sales.revenue'), false);
  assert.equal(canFill({ ...BASE, filters: [null] }, members, 'sales.revenue'), false);
  assert.equal(canFill({ ...BASE, filters: 'no' }, members, 'sales.revenue'), false);
});

test('canFill: offset above 0 and ungrouped block, offset 0 does not', () => {
  const members = membersOf(CUBES);
  assert.equal(canFill({ ...BASE, offset: 0 }, members, 'sales.revenue'), true);
  assert.equal(canFill({ ...BASE, offset: 10 }, members, 'sales.revenue'), false);
  assert.equal(canFill({ ...BASE, offset: 1 }, members, 'sales.revenue'), false);
  assert.equal(canFill({ ...BASE, ungrouped: true }, members, 'sales.revenue'), false);
  assert.equal(canFill({ ...BASE, ungrouped: false }, members, 'sales.revenue'), true);
});

test('canFill: does not mutate its arguments', () => {
  const members = membersOf(CUBES);
  const query = { ...BASE, filters: [{ member: 'sales.channel', operator: 'equals', values: ['Web'] }] };
  const before = JSON.stringify(query);
  assert.equal(canFill(query, members, 'sales.revenue'), true);
  assert.equal(JSON.stringify(query), before);
  assert.equal(members.size, 12);
});
