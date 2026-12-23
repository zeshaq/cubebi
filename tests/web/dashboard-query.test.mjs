// filterQuery (web/client/src/components/dashboardQuery.js): the query a dashboard chart runs with the dashboard's
// filter widgets and the other charts' picks applied. A control is a dashboard `filter` widget (schema
// dashboard-v1): { id, member, also?, operator, values, exclude? }. `values` is a Map of control id to the
// override values chosen on the dashboard (an empty array disables the control); `cross` is a Map of chart id
// to picks, as in interaction/filters.js crossExtra. New filters go after the query's own, in control order
// then cross order, and only for members whose cube (the part before the first '.') the query uses in its
// measures, dimensions or timeDimensions.
// Node's built-in test runner, no dependency: node --test 'tests/web/*.test.mjs'

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { filterQuery } from '../../web/client/src/components/dashboardQuery.js';

const control = (over = {}) => ({ id: 'f-country', type: 'filter', member: 'sales.country', operator: 'equals', values: ['Germany'], ...over });
const pick = (member, value, not = false, grain = null) => ({ not, parts: [{ member, grain, value }] });
const baseQuery = () => ({ measures: ['sales.revenue'], dimensions: ['sales.country'], limit: 100 });

/** Frozen through and through: a function that changes its input throws. */
function frozen(value) {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const v of value instanceof Map ? value.values() : Object.values(value)) frozen(v);
  }
  return value;
}

// ---- Controls -------------------------------------------------------------------------------------------------------

test('a control appends its filter after the query\'s own, keeping the rest of the query', () => {
  const existing = { member: 'sales.channel', operator: 'equals', values: ['Web'] };
  const query = { ...baseQuery(), filters: [existing], order: { 'sales.revenue': 'desc' } };
  const out = filterQuery(query, 'tile-1', [control()], new Map(), new Map());
  assert.deepEqual(out, {
    ...query,
    filters: [existing, { member: 'sales.country', operator: 'equals', values: ['Germany'] }],
  });
  assert.equal(out.filters[0], existing, 'the query\'s own filter is kept as it is');
});

test('a query without filters gets a filters array; nothing to apply reuses the original', () => {
  const query = baseQuery();
  assert.deepEqual(filterQuery(query, 'tile-1', [control()], undefined, undefined).filters,
    [{ member: 'sales.country', operator: 'equals', values: ['Germany'] }]);
  const copy = filterQuery(query, 'tile-1', [], undefined, undefined);
  assert.deepEqual(copy, query);
  assert.equal(copy, query);
  assert.equal(copy.filters, undefined, 'no filter is invented');
});

test('an override replaces the stored values, and an empty override disables the control', () => {
  const controls = [control(), control({ id: 'f-channel', member: 'sales.channel', values: ['Web'] })];
  const values = new Map([['f-country', ['France', 'Spain']], ['f-channel', []]]);
  const out = filterQuery(baseQuery(), 'tile-1', controls, values, undefined);
  assert.deepEqual(out.filters, [{ member: 'sales.country', operator: 'equals', values: ['France', 'Spain'] }]);
  // No entry: the stored values are used. An entry for an unknown id changes nothing.
  assert.deepEqual(filterQuery(baseQuery(), 'tile-1', controls, new Map([['gone', ['x']]]), undefined).filters, [
    { member: 'sales.country', operator: 'equals', values: ['Germany'] },
    { member: 'sales.channel', operator: 'equals', values: ['Web'] },
  ]);
  // The operator comes from the control, whatever the override holds.
  assert.deepEqual(filterQuery(baseQuery(), 'tile-1',
    [control({ operator: 'inDateRange', values: ['2026-01-01', '2026-01-31'] })],
    new Map([['f-country', ['2026-02-01', '2026-02-28']]]), undefined).filters,
    [{ member: 'sales.country', operator: 'inDateRange', values: ['2026-02-01', '2026-02-28'] }]);
  // A stored filter with no values applies nothing.
  assert.equal(filterQuery(baseQuery(), 'tile-1', [control({ values: [] })], undefined, undefined).filters, undefined);
});

test('a control does not reach the widgets its exclude names, even with an override', () => {
  const controls = [control({ exclude: ['tile-2'] })];
  assert.equal(filterQuery(baseQuery(), 'tile-2', controls, new Map([['f-country', ['France']]]), undefined).filters, undefined);
  assert.deepEqual(filterQuery(baseQuery(), 'tile-1', controls, undefined, undefined).filters,
    [{ member: 'sales.country', operator: 'equals', values: ['Germany'] }]);
  assert.deepEqual(filterQuery(baseQuery(), 'tile-2', [control({ exclude: [] })], undefined, undefined).filters,
    [{ member: 'sales.country', operator: 'equals', values: ['Germany'] }], 'an empty exclude reaches every widget');
});

// ---- Only cubes the query uses --------------------------------------------------------------------------------------

test('only members of cubes in the measures, dimensions or timeDimensions apply', () => {
  const query = {
    measures: ['sales.revenue'],
    dimensions: ['sales.country'],
    timeDimensions: [{ dimension: 'orders.ordered_at', granularity: 'month' }],
  };
  const controls = [
    control(), // sales: in measures and dimensions
    control({ id: 'f-order', member: 'orders.country', values: ['DE'] }), // orders: only a time dimension
    control({ id: 'f-other', member: 'other.country', values: ['x'] }), // other: nowhere in the query
  ];
  assert.deepEqual(filterQuery(query, 'tile-1', controls, undefined, undefined).filters, [
    { member: 'sales.country', operator: 'equals', values: ['Germany'] },
    { member: 'orders.country', operator: 'equals', values: ['DE'] },
  ]);
});

test('also members apply only when their own cube is used, after the primary member', () => {
  const query = { measures: ['sales.revenue'], dimensions: ['orders.country'] };
  const withAlso = control({ also: ['orders.country', 'other.country'] });
  assert.deepEqual(filterQuery(query, 'tile-1', [withAlso], undefined, undefined).filters, [
    { member: 'sales.country', operator: 'equals', values: ['Germany'] },
    { member: 'orders.country', operator: 'equals', values: ['Germany'] },
  ]);
  // A primary member of an unused cube still lets a matching also member through.
  assert.deepEqual(filterQuery(query, 'tile-1',
    [control({ member: 'other.country', also: ['orders.country'] })], undefined, undefined).filters,
    [{ member: 'orders.country', operator: 'equals', values: ['Germany'] }]);
  // A member with no cube applies nothing.
  assert.equal(filterQuery(query, 'tile-1', [control({ member: 'country' })], undefined, undefined).filters, undefined);
});

// ---- Cross-filter picks ----------------------------------------------------------------------------------------------

test('cross picks from the other charts apply, the chart\'s own never do', () => {
  const cross = new Map([
    ['tile-1', [pick('sales.channel', 'Web')]],
    ['tile-2', [pick('sales.channel', 'Store')]],
    ['tile-3', [pick('sales.country', 'Germany', true)]],
    ['empty', []],
  ]);
  const out = filterQuery(baseQuery(), 'tile-1', [control()], undefined, cross);
  assert.deepEqual(out.filters, [
    { member: 'sales.country', operator: 'equals', values: ['Germany'] },
    { member: 'sales.channel', operator: 'equals', values: ['Store'] },
    { member: 'sales.country', operator: 'notEquals', values: ['Germany'] },
  ]);
  // From another chart's point of view, tile-1's pick is the other's.
  assert.deepEqual(filterQuery(baseQuery(), 'tile-2', [], undefined, cross).filters,
    [{ member: 'sales.channel', operator: 'equals', values: ['Web'] },
     { member: 'sales.country', operator: 'notEquals', values: ['Germany'] }]);
});

test('cross picks that cannot be read apply nothing, as crossExtra leaves them out', () => {
  const cross = new Map([['tile-2', [pick('sales.ordered_at', '2026-11-02', false, 'month')]]]);
  assert.equal(filterQuery(baseQuery(), 'tile-1', [], undefined, cross).filters, undefined);
  assert.equal(filterQuery(baseQuery(), 'tile-1', [], undefined, undefined).filters, undefined);
});

// ---- No mutation -----------------------------------------------------------------------------------------------------

test('the query, controls, overrides and picks are left as they are', () => {
  const query = frozen({ ...baseQuery(), filters: [{ member: 'sales.channel', operator: 'equals', values: ['Web'] }] });
  const controls = frozen([control({ also: ['orders.country'], exclude: ['tile-9'] })]);
  const values = frozen(new Map([['f-country', ['France']]]));
  const cross = frozen(new Map([['tile-2', [pick('sales.channel', 'Store')]]]));
  const out = filterQuery(query, 'tile-1', controls, values, cross);
  assert.deepEqual(out.filters, [
    { member: 'sales.channel', operator: 'equals', values: ['Web'] },
    { member: 'sales.country', operator: 'equals', values: ['France'] },
    { member: 'sales.channel', operator: 'equals', values: ['Store'] },
  ], 'frozen inputs still produce the filters');
  assert.notEqual(out, query);
  assert.notEqual(out.filters, query.filters, 'a new filters array');
  assert.notEqual(out.filters[1].values, values.get('f-country'), 'the override values are copied, not shared');
  assert.deepEqual(query.filters, [{ member: 'sales.channel', operator: 'equals', values: ['Web'] }]);
  assert.deepEqual(controls[0].values, ['Germany'], 'the stored values are untouched');
});

test('an override supplies values to a control stored with none', () => {
  const out = filterQuery(baseQuery(), 'tile-1', [control({ values: [] })],
    new Map([['f-country', ['France']]]), undefined);
  assert.deepEqual(out.filters, [{ member: 'sales.country', operator: 'equals', values: ['France'] }]);
});
