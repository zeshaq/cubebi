// Mapping composition: viewModel (web/client/src/components/dashboard/viewState.js) resolves a
// control's `defaultFrom` on a copy, then filterQuery (web/client/src/components/dashboardQuery.js)
// maps the resulting controls onto a saved query — honouring `exclude`, expanding `also` aliases,
// expanding relative date names, and appending after the query's own filters without mutating
// the layout, the controls, the overrides or the query. No new APIs: only the existing exports.
// Node's built-in test runner, no dependency: node --test 'tests/web/*.test.mjs'

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { filterQuery } from '../../web/client/src/components/dashboardQuery.js';
import { viewModel } from '../../web/client/src/components/dashboard/viewState.js';

const meta = [{
  measures: [{ name: 'sales.revenue', aggType: 'sum' }],
  dimensions: [
    { name: 'sales.country', type: 'string' },
    { name: 'sales.channel', type: 'string' },
    { name: 'sales.date', type: 'time' },
    { name: 'orders.country', type: 'string' },
    { name: 'orders.date', type: 'time' },
  ],
}];

const filterWidget = (over = {}) => ({
  type: 'filter', id: 'f-country', member: 'sales.country', operator: 'equals', values: ['Germany'], ...over,
});
const dashboardWith = (widgets) => ({ items: [], layout: { widgets, crossFilter: false } });
const salesQuery = () => ({ measures: ['sales.revenue'], dimensions: ['sales.country'], limit: 100 });
const bothCubesQuery = () => ({
  measures: ['sales.revenue'],
  dimensions: ['orders.country'],
  timeDimensions: [{ dimension: 'sales.date', granularity: 'month' }],
});

/** Frozen through and through: a function that changes its input throws. */
function frozen(value) {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const v of value instanceof Map ? value.values() : Object.values(value)) frozen(v);
  }
  return value;
}

const isoDay = (date) => date.toISOString().slice(0, 10);
const shifted = (year, month, day, amount) => isoDay(new Date(Date.UTC(year, month, day + amount)));

// ---- exclude -----------------------------------------------------------------------------------------------------------

test('exclude from a saved layout reaches neither the named widget nor its also aliases, even with an override', () => {
  const dashboard = dashboardWith([
    { id: 'grid-1', type: 'grid', widgets: [filterWidget({ also: ['orders.country'], exclude: ['tile-2'] })] },
    { id: 'tile-1', type: 'chart' },
    { id: 'tile-2', type: 'chart' },
  ]);
  const model = viewModel(dashboard, meta);
  const query = bothCubesQuery();
  const override = new Map([['f-country', ['France']]]);
  assert.equal(filterQuery(query, 'tile-2', model.controls, override, undefined), query,
    'the named widget gets nothing, not even an override');
  assert.deepEqual(filterQuery(query, 'tile-1', model.controls, override, undefined).filters, [
    { member: 'sales.country', operator: 'equals', values: ['France'] },
    { member: 'orders.country', operator: 'equals', values: ['France'] },
  ], 'other widgets get the primary member and its alias');
});

// ---- also aliases -------------------------------------------------------------------------------------------------------

test('also aliases apply in order, only for cubes the saved query uses', () => {
  const query = { measures: ['sales.revenue'], dimensions: ['orders.country'] };
  const model = viewModel(dashboardWith([filterWidget({ also: ['orders.country', 'other.country'] })]), meta);
  assert.deepEqual(filterQuery(query, 'tile-1', model.controls, undefined, undefined).filters, [
    { member: 'sales.country', operator: 'equals', values: ['Germany'] },
    { member: 'orders.country', operator: 'equals', values: ['Germany'] },
  ], 'primary first, then each matching alias; unused cubes stay out');

  const primaryUnused = viewModel(dashboardWith([
    filterWidget({ member: 'other.country', also: ['orders.country'] }),
  ]), meta);
  assert.deepEqual(filterQuery(query, 'tile-1', primaryUnused.controls, undefined, undefined).filters,
    [{ member: 'orders.country', operator: 'equals', values: ['Germany'] }],
    'an unused primary member still lets a matching alias through');
});

test('an alias whose cube appears only in a time dimension still applies', () => {
  const query = {
    measures: ['sales.revenue'],
    timeDimensions: [{ dimension: 'orders.date', granularity: 'day' }],
  };
  const model = viewModel(dashboardWith([filterWidget({ also: ['orders.country'] })]), meta);
  assert.deepEqual(filterQuery(query, 'tile-1', model.controls, undefined, undefined).filters, [
    { member: 'sales.country', operator: 'equals', values: ['Germany'] },
    { member: 'orders.country', operator: 'equals', values: ['Germany'] },
  ]);
});

// ---- defaultFrom, resolved by viewModel ----------------------------------------------------------------------------------

test('defaultFrom is resolved by viewModel before filterQuery maps it, and never writes back to the layout', () => {
  const stored = filterWidget({ values: [], defaultFrom: 'country', also: ['orders.country'] });
  const dashboard = dashboardWith([stored, { id: 'tile-1', type: 'chart' }]);
  const query = bothCubesQuery();

  const model = viewModel(dashboard, meta, 'France');
  assert.deepEqual(model.controls[0].values, ['France']);
  assert.deepEqual(stored.values, [], 'the stored widget keeps its empty values');
  assert.deepEqual(filterQuery(query, 'tile-1', model.controls, undefined, undefined).filters, [
    { member: 'sales.country', operator: 'equals', values: ['France'] },
    { member: 'orders.country', operator: 'equals', values: ['France'] },
  ], 'the resolved default reaches the primary member and its alias');

  assert.equal(filterQuery(query, 'tile-1', viewModel(dashboard, meta, null).controls, undefined, undefined), query,
    'no reader country: the control stays empty and nothing is appended');

  assert.deepEqual(
    filterQuery(query, 'tile-1', model.controls, new Map([['f-country', ['Spain']]]), undefined).filters,
    [
      { member: 'sales.country', operator: 'equals', values: ['Spain'] },
      { member: 'orders.country', operator: 'equals', values: ['Spain'] },
    ], 'an explicit choice replaces the resolved default');
  assert.equal(
    filterQuery(query, 'tile-1', model.controls, new Map([['f-country', []]]), undefined), query,
    'an empty explicit choice disables the control despite the resolved default');
});

// ---- relative dates ------------------------------------------------------------------------------------------------------

test('relative date names expand to a pair for inDateRange and notInDateRange; explicit pairs stay verbatim', () => {
  const query = {
    measures: ['sales.revenue'],
    dimensions: ['sales.country'],
    timeDimensions: [{ dimension: 'sales.date', granularity: 'month' }],
  };
  const now = new Date();
  const year = now.getUTCFullYear();
  const month = now.getUTCMonth();
  const day = now.getUTCDate();
  const dateControl = (over = {}) => ({
    id: 'f-date', type: 'filter', member: 'sales.date', operator: 'inDateRange', values: ['this year'], ...over,
  });

  assert.deepEqual(filterQuery(query, 'tile-1', [dateControl()], undefined, undefined).filters,
    [{ member: 'sales.date', operator: 'inDateRange', values: [`${year}-01-01`, `${year}-12-31`] }]);

  assert.deepEqual(filterQuery(query, 'tile-1',
    [dateControl({ operator: 'notInDateRange', values: ['2026-01-01', '2026-01-31'] })],
    new Map([['f-date', ['last 30 days']]]), undefined).filters,
    [{ member: 'sales.date', operator: 'notInDateRange', values: [shifted(year, month, day, -30), shifted(year, month, day, -1)] }],
    'a relative override expands the same way as a stored one');

  assert.deepEqual(filterQuery(query, 'tile-1',
    [dateControl({ values: ['2026-01-01', '2026-01-31'] })], undefined, undefined).filters,
    [{ member: 'sales.date', operator: 'inDateRange', values: ['2026-01-01', '2026-01-31'] }],
    'two stored dates are already a pair');

  assert.deepEqual(filterQuery(query, 'tile-1',
    [filterWidget({ operator: 'equals', values: ['last 7 days'] })], undefined, undefined).filters,
    [{ member: 'sales.country', operator: 'equals', values: ['last 7 days'] }],
    'a relative name under another operator is an ordinary value');
});

test('relative expansion reaches also aliases with the same pair', () => {
  const query = {
    measures: ['sales.revenue'],
    timeDimensions: [
      { dimension: 'sales.date', granularity: 'month' },
      { dimension: 'orders.date', granularity: 'month' },
    ],
  };
  const now = new Date();
  const previousFirst = isoDay(new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1)));
  const previousLast = isoDay(new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 0)));
  const out = filterQuery(query, 'tile-1', [{
    id: 'f-date', type: 'filter', member: 'sales.date', operator: 'inDateRange', values: ['last month'],
    also: ['orders.date'],
  }], undefined, undefined);
  assert.deepEqual(out.filters, [
    { member: 'sales.date', operator: 'inDateRange', values: [previousFirst, previousLast] },
    { member: 'orders.date', operator: 'inDateRange', values: [previousFirst, previousLast] },
  ]);
});

// ---- saved query filters --------------------------------------------------------------------------------------------------

test('saved query filters stay first and untouched, with control filters appended in control order', () => {
  const saved = { member: 'sales.country', operator: 'equals', values: ['Germany'] };
  const grouped = {
    or: [
      { member: 'sales.channel', operator: 'equals', values: ['Web'] },
      { member: 'sales.channel', operator: 'notSet' },
    ],
  };
  const query = { ...salesQuery(), filters: [saved, grouped], order: { 'sales.revenue': 'desc' } };
  const controls = [
    filterWidget({ values: ['France'] }),
    filterWidget({ id: 'f-channel', member: 'sales.channel', operator: 'notEquals', values: ['Store'] }),
  ];
  const out = filterQuery(query, 'tile-1', controls, undefined, undefined);
  assert.deepEqual(out, {
    ...query,
    filters: [
      saved,
      grouped,
      { member: 'sales.country', operator: 'equals', values: ['France'] },
      { member: 'sales.channel', operator: 'notEquals', values: ['Store'] },
    ],
  }, 'the saved filter on the same member is neither replaced nor deduplicated');
  assert.equal(out.filters[0], saved, 'saved filters are kept as they are');
  assert.equal(out.filters[1], grouped);
  assert.equal(out.order, query.order, 'the rest of the query is shared, not rebuilt');
  assert.notEqual(out.filters, query.filters, 'a new filters array');
});

test('nothing to apply returns the saved query itself, and an SQL report takes no Cube filters', () => {
  const query = { ...salesQuery(), filters: [{ member: 'sales.country', operator: 'equals', values: ['Germany'] }] };
  assert.equal(filterQuery(query, 'tile-1', [filterWidget({ member: 'other.country' })], undefined, undefined), query);
  assert.equal(filterQuery(query, 'tile-1', [], undefined, undefined), query);
  const sqlQuery = { sql: 'select 1' };
  assert.equal(filterQuery(sqlQuery, 'tile-1', [filterWidget()], undefined, undefined), sqlQuery);
});

// ---- immutability ----------------------------------------------------------------------------------------------------------

test('the layout, query, resolved controls and overrides are left as they are', () => {
  const dashboard = frozen(dashboardWith([
    filterWidget({ values: [], defaultFrom: 'country', also: ['orders.country'] }),
  ]));
  const query = frozen({
    ...bothCubesQuery(),
    filters: [{ member: 'sales.channel', operator: 'equals', values: ['Web'] }],
  });
  const model = viewModel(dashboard, meta, 'France');
  const controls = frozen(model.controls);
  const values = frozen(new Map([['f-country', ['Spain']]]));
  const out = filterQuery(query, 'tile-1', controls, values, frozen(new Map()));
  assert.deepEqual(out.filters, [
    { member: 'sales.channel', operator: 'equals', values: ['Web'] },
    { member: 'sales.country', operator: 'equals', values: ['Spain'] },
    { member: 'orders.country', operator: 'equals', values: ['Spain'] },
  ]);
  assert.notEqual(out, query);
  assert.notEqual(out.filters, query.filters);
  assert.notEqual(out.filters[1].values, values.get('f-country'), 'override values are copied, not shared');
  assert.notEqual(out.filters[1].values, out.filters[2].values, 'each alias gets its own copy');
  assert.deepEqual(query.filters, [{ member: 'sales.channel', operator: 'equals', values: ['Web'] }]);
  assert.deepEqual(controls[0].values, ['France'], 'the resolved control is untouched');
  assert.deepEqual(dashboard.layout.widgets[0].values, [], 'the stored layout is untouched');
});

test('expanding a relative date does not change the control that holds the name', () => {
  const dateControl = frozen({
    id: 'f-date', type: 'filter', member: 'sales.date', operator: 'inDateRange', values: ['this year'],
  });
  const query = frozen({
    measures: ['sales.revenue'],
    timeDimensions: [{ dimension: 'sales.date', granularity: 'month' }],
  });
  const out = filterQuery(query, 'tile-1', [dateControl], undefined, undefined);
  assert.equal(out.filters[0].values.length, 2);
  assert.notEqual(out.filters[0].values, dateControl.values);
  assert.deepEqual(dateControl.values, ['this year']);
});
