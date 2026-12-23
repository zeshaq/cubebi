// sqlConditions (web/client/src/components/dashboard/sqlFilters.js): the `add` array for POST
// /cubejs-api/v1/sql-filters, in the shape tests/api/cube-sql-routes.test.mjs posts: { member, operator, values? }.
// Controls are dashboard `filter` widgets as in dashboardQuery.js: { id, member, also?, operator, values, exclude? }.
// `values` is a Map of control id to the reader's chosen values (an empty entry disables the control).
// There is no query to gate members against, so every member a control names applies, unless excluded for the tile.
// Node's built-in test runner, no dependency: node --test 'tests/web/*.test.mjs'

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sqlConditions } from '../../web/client/src/components/dashboard/sqlFilters.js';

const control = (over = {}) => ({ id: 'f-country', type: 'filter', member: 'sales.country', operator: 'equals', values: ['Germany'], ...over });

/** Frozen through and through: a function that changes its input throws. */
function frozen(value) {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const v of value instanceof Map ? value.values() : Object.values(value)) frozen(v);
  }
  return value;
}

test('a control gives the sql-filters shape, in control order then also order', () => {
  assert.deepEqual(sqlConditions([control()], undefined, 'tile-1'),
    [{ member: 'sales.country', operator: 'equals', values: ['Germany'] }]);
  assert.deepEqual(sqlConditions([control({ also: ['orders.country', 'sales.channel'] })], undefined, 'tile-1'), [
    { member: 'sales.country', operator: 'equals', values: ['Germany'] },
    { member: 'orders.country', operator: 'equals', values: ['Germany'] },
    { member: 'sales.channel', operator: 'equals', values: ['Germany'] },
  ]);
  // The example shape from tests/api/cube-sql-routes.test.mjs.
  assert.deepEqual(sqlConditions(
    [control({ id: 'f-channel', member: 'sales.channel', values: ['web'] })], undefined, 'tile-1'),
    [{ member: 'sales.channel', operator: 'equals', values: ['web'] }]);
});

test('an override replaces the stored values, and an empty override disables the control', () => {
  const controls = [control(), control({ id: 'f-channel', member: 'sales.channel', values: ['Web'] })];
  const values = new Map([['f-country', ['France', 'Spain']], ['f-channel', []]]);
  assert.deepEqual(sqlConditions(controls, values, 'tile-1'),
    [{ member: 'sales.country', operator: 'equals', values: ['France', 'Spain'] }]);
  // No entry: the stored values are used. An entry for an unknown id changes nothing.
  assert.deepEqual(sqlConditions(controls, new Map([['gone', ['x']]]), 'tile-1'), [
    { member: 'sales.country', operator: 'equals', values: ['Germany'] },
    { member: 'sales.channel', operator: 'equals', values: ['Web'] },
  ]);
  // An override supplies values to a control stored with none.
  assert.deepEqual(sqlConditions([control({ values: [] })], new Map([['f-country', ['France']]]), 'tile-1'),
    [{ member: 'sales.country', operator: 'equals', values: ['France'] }]);
  // A stored filter with no values applies nothing.
  assert.deepEqual(sqlConditions([control({ values: [] })], undefined, 'tile-1'), []);
  assert.deepEqual(sqlConditions([], undefined, 'tile-1'), []);
  assert.deepEqual(sqlConditions(undefined, undefined, 'tile-1'), []);
});

test('a control does not reach the widgets its exclude names, even with an override', () => {
  const controls = [control({ exclude: ['tile-2'] })];
  assert.deepEqual(sqlConditions(controls, new Map([['f-country', ['France']]]), 'tile-2'), []);
  assert.deepEqual(sqlConditions(controls, undefined, 'tile-1'),
    [{ member: 'sales.country', operator: 'equals', values: ['Germany'] }]);
  assert.deepEqual(sqlConditions([control({ exclude: [] })], undefined, 'tile-2'),
    [{ member: 'sales.country', operator: 'equals', values: ['Germany'] }], 'an empty exclude reaches every widget');
});

test('unary operators carry no values, and an explicit empty override disables them', () => {
  for (const operator of ['set', 'notSet', 'measureFilter']) {
    const unary = control({ operator, values: [] });
    assert.deepEqual(sqlConditions([unary], undefined, 'tile-1'),
      [{ member: 'sales.country', operator }], `${operator} applies with stored empty values`);
    assert.deepEqual(sqlConditions([unary], new Map([['f-country', []]]), 'tile-1'), [],
      `${operator} is disabled by an explicit empty override`);
    // Values stored on a unary control never reach the filter.
    assert.deepEqual(sqlConditions([control({ operator, values: ['Germany'] })], undefined, 'tile-1'),
      [{ member: 'sales.country', operator }]);
  }
  assert.deepEqual(sqlConditions([control({ operator: 'notSet', values: [], also: ['orders.country'] })], undefined, 'tile-1'), [
    { member: 'sales.country', operator: 'notSet' },
    { member: 'orders.country', operator: 'notSet' },
  ]);
});

test('a single relative date range expands to a date pair, an absolute pair passes through', () => {
  const iso = /^\d{4}-\d{2}-\d{2}$/;
  for (const operator of ['inDateRange', 'notInDateRange']) {
    const [only] = sqlConditions(
      [control({ member: 'sales.ordered_at', operator, values: ['last 7 days'] })], undefined, 'tile-1');
    assert.equal(only.member, 'sales.ordered_at');
    assert.equal(only.operator, operator);
    assert.equal(only.values.length, 2, `${operator} expands to a pair`);
    assert.ok(iso.test(only.values[0]) && iso.test(only.values[1]), 'ISO dates');
    assert.ok(only.values[0] < only.values[1], 'start before end');
  }
  assert.deepEqual(sqlConditions(
    [control({ member: 'sales.ordered_at', operator: 'inDateRange', values: ['2026-01-01', '2026-01-31'] })],
    undefined, 'tile-1'),
    [{ member: 'sales.ordered_at', operator: 'inDateRange', values: ['2026-01-01', '2026-01-31'] }]);
  // A single value that is not a named range is kept as it is.
  assert.deepEqual(sqlConditions(
    [control({ member: 'sales.ordered_at', operator: 'inDateRange', values: ['2026-01-01'] })], undefined, 'tile-1'),
    [{ member: 'sales.ordered_at', operator: 'inDateRange', values: ['2026-01-01'] }]);
  // The operator comes from the control, whatever the override holds.
  assert.deepEqual(sqlConditions(
    [control({ operator: 'inDateRange', values: ['2026-01-01', '2026-01-31'] })],
    new Map([['f-country', ['2026-02-01', '2026-02-28']]]), 'tile-1'),
    [{ member: 'sales.country', operator: 'inDateRange', values: ['2026-02-01', '2026-02-28'] }]);
});

test('controls and overrides are left as they are, and returned values are copies', () => {
  const controls = frozen([control({ also: ['orders.country'], exclude: ['tile-9'] })]);
  const values = frozen(new Map([['f-country', ['France']]]));
  const out = sqlConditions(controls, values, 'tile-1');
  assert.deepEqual(out, [
    { member: 'sales.country', operator: 'equals', values: ['France'] },
    { member: 'orders.country', operator: 'equals', values: ['France'] },
  ]);
  assert.notEqual(out[0].values, values.get('f-country'), 'the override values are copied, not shared');
  assert.deepEqual(controls[0].values, ['Germany'], 'the stored values are untouched');
});
