// applySwitchers (web/client/src/components/dashboard/switchQuery.js): time-grain and
// field-switcher widgets for one tile. A Map entry of null is an explicit
// "as saved per report" (the widget default is not used); a missing entry uses
// the widget's default, and a null default also means as saved. Excluded tiles
// are ignored silently. Node's built-in test runner, no dependency:
// node --test 'tests/web/*.test.mjs'

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applySwitchers } from '../../web/client/src/components/dashboard/switchQuery.js';

const cubes = [{
  name: 'sales',
  measures: [
    { name: 'sales.revenue', title: 'Revenue' },
    { name: 'sales.units', title: 'Units' },
    { name: 'sales.cost', title: 'Cost' },
  ],
  dimensions: [
    { name: 'sales.country', type: 'string', title: 'Country' },
    { name: 'sales.channel', type: 'string', title: 'Channel' },
    { name: 'sales.ordered_at', type: 'time', title: 'Order date' },
  ],
}];

const grain = (over = {}) => ({
  id: 'grain-1', type: 'time-grain', grains: ['day', 'week', 'month', 'year'], default: 'month', label: 'Group by', ...over,
});
const field = (over = {}) => ({
  id: 'field-1', type: 'field-switcher', members: ['sales.revenue', 'sales.units'], default: null, label: 'Show', ...over,
});
const query = () => ({
  measures: ['sales.revenue'],
  dimensions: ['sales.country'],
  timeDimensions: [{ dimension: 'sales.ordered_at', granularity: 'month', dateRange: ['2026-01-01', '2026-03-31'] }],
  order: { 'sales.revenue': 'desc' },
});

function frozen(value) {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const v of value instanceof Map ? value.values() : Object.values(value)) frozen(v);
  }
  return value;
}

// ---- Time grain --------------------------------------------------------------------------------------------

test('an explicit grain rewrites every grouped time dimension and keeps the rest', () => {
  const q = { ...query(), timeDimensions: [
    { dimension: 'sales.ordered_at', granularity: 'month', dateRange: ['2026-01-01', '2026-03-31'] },
    { dimension: 'sales.ordered_at', dateRange: 'last 30 days' },
  ] };
  const out = applySwitchers(q, 'tile-1', [grain()], new Map([['grain-1', 'week']]), cubes);
  assert.deepEqual(out.query.timeDimensions, [
    { dimension: 'sales.ordered_at', granularity: 'week', dateRange: ['2026-01-01', '2026-03-31'] },
    { dimension: 'sales.ordered_at', dateRange: 'last 30 days' },
  ]);
  assert.deepEqual(out.labels, ['Grouped by week']);
  assert.deepEqual(out.warnings, []);
  assert.deepEqual(out.renamed, new Map());
});

test('a missing choice uses the default; an explicit null means as saved', () => {
  const q = query();
  assert.equal(applySwitchers(q, 'tile-1', [grain({ default: 'week' })], new Map(), cubes).query.timeDimensions[0].granularity, 'week');
  assert.equal(applySwitchers(q, 'tile-1', [grain()], new Map([['grain-1', null]]), cubes).query, q,
    'explicit null beats the default');
  assert.equal(applySwitchers(q, 'tile-1', [grain({ default: null })], undefined, cubes).query, q);
  assert.equal(applySwitchers(q, 'tile-1', [grain()], new Map([['grain-1', 'month']]), cubes).query, q,
    'choosing the current grain changes nothing');
});

test('a grain that is not offered, or a tile without a grouped time field, warns and keeps the query', () => {
  const q = query();
  const bad = applySwitchers(q, 'tile-1', [grain()], new Map([['grain-1', 'hour']]), cubes);
  assert.equal(bad.query, q);
  assert.deepEqual(bad.warnings, [{ label: 'Group by', reason: 'hour is not offered by this switcher.' }]);
  const plain = { measures: ['sales.revenue'] };
  const ungrouped = applySwitchers(plain, 'tile-1', [grain()], new Map([['grain-1', 'week']]), cubes);
  assert.equal(ungrouped.query, plain);
  assert.equal(ungrouped.warnings.length, 1);
  assert.match(ungrouped.warnings[0].reason, /no grouped time field/);
});

// ---- Field switcher -----------------------------------------------------------------------------------------

test('a formula keeps its original input and order while independent switches still apply', () => {
  const q = frozen({ ...query(), measures: ['sales.revenue', 'sales.cost'],
    order: [{ id: 'sales.revenue', desc: true }, { member: 'sales.country', direction: 'asc' }] });
  const viz = frozen({ type: 'bar', result: { calculated: [
    { id: 'margin', title: 'Margin', format: 'number', formula: 'round(abs(sales . revenue - sales.cost), 2)' },
  ] } });
  const metric = field({ default: 'sales.units' });
  const group = field({ id: 'by', members: ['sales.country', 'sales.channel'], default: 'sales.channel' });
  const out = applySwitchers(q, 'tile-1', [metric, group], undefined, cubes, undefined, viz);
  assert.deepEqual(out.query.measures, q.measures);
  assert.deepEqual(out.query.order, [q.order[0], { member: 'sales.channel', direction: 'asc' }]);
  assert.deepEqual(out.renamed, new Map([['sales.country', 'sales.channel']]));
  assert.deepEqual(out.labels, ['Showing Channel']);
  assert.equal(out.warnings.length, 1);
  assert.match(out.warnings[0].reason, /calculated/);
  const alone = applySwitchers(q, 'tile-1', [metric], undefined, cubes, undefined, viz);
  assert.equal(alone.query, q);
  assert.equal(alone.renamed.size, 0);
});

test('an unrelated calculated field allows the measure and its sort to switch', () => {
  const q = frozen({ ...query(), measures: ['sales.revenue', 'sales.cost'], order: [['sales.revenue', 'desc']] });
  const viz = frozen({ type: 'table', result: { calculated: [
    { id: 'cost', title: 'sales.revenue', format: 'number', formula: 'sales.cost * 2' },
  ] } });
  const out = applySwitchers(q, 'tile-1', [field({ default: 'sales.units' })], undefined, cubes, undefined, viz);
  assert.deepEqual(out.query.measures, ['sales.units', 'sales.cost']);
  assert.deepEqual(out.query.order, [['sales.units', 'desc']]);
  assert.deepEqual(out.warnings, []);
});

test('an explicit field replaces the used measure and its order key', () => {
  const out = applySwitchers(query(), 'tile-1', [field()], new Map([['field-1', 'sales.units']]), cubes);
  assert.deepEqual(out.query.measures, ['sales.units']);
  assert.deepEqual(out.query.order, { 'sales.units': 'desc' });
  assert.deepEqual(out.query.dimensions, ['sales.country']);
  assert.deepEqual(out.renamed, new Map([['sales.revenue', 'sales.units']]));
  assert.deepEqual(out.labels, ['Showing Units']);
  assert.deepEqual(out.warnings, []);
});

test('a missing choice uses the default; an explicit null means as saved', () => {
  const q = query();
  assert.deepEqual(applySwitchers(q, 'tile-1', [field({ default: 'sales.units' })], undefined, cubes).query.measures, ['sales.units']);
  assert.equal(applySwitchers(q, 'tile-1', [field({ default: 'sales.units' })], new Map([['field-1', null]]), cubes).query, q);
  assert.equal(applySwitchers(q, 'tile-1', [field()], new Map([['field-1', 'sales.revenue']]), cubes).query, q,
    'choosing the field already shown changes nothing');
});

test('a dimension switch replaces in dimensions and in array order', () => {
  const switcher = field({ members: ['sales.country', 'sales.channel'], default: 'sales.channel' });
  const q = { dimensions: ['sales.country'], order: [['sales.country', 'asc']] };
  const out = applySwitchers(q, 'tile-1', [switcher], undefined, cubes);
  assert.deepEqual(out.query.dimensions, ['sales.channel']);
  assert.deepEqual(out.query.order, [['sales.channel', 'asc']]);
  assert.deepEqual(out.renamed, new Map([['sales.country', 'sales.channel']]));
  assert.deepEqual(out.labels, ['Showing Channel']);
});

test('unusable field choices warn and leave the query as saved', () => {
  const q = query();
  const cases = [
    [field(), new Map([['field-1', 'sales.cost']])], // not offered
    [field(), new Map([['field-1', 'sales.ghost']])], // not offered, hence unknown
    [field({ members: ['sales.revenue', 'sales.country'] }), new Map([['field-1', 'sales.country']])], // role mismatch
    [field({ members: ['sales.revenue', 'sales.ordered_at'] }), new Map([['field-1', 'sales.ordered_at']])], // time field
  ];
  for (const [switcher, choices] of cases) {
    const out = applySwitchers(q, 'tile-1', [switcher], choices, cubes);
    assert.equal(out.query, q);
    assert.equal(out.warnings.length, 1);
    assert.equal(out.warnings[0].label, 'Show');
    assert.deepEqual(out.renamed, new Map());
  }
  // A hidden member in the visible meta is unavailable even when offered.
  const hidden = [{ ...cubes[0], measures: [...cubes[0].measures, { name: 'sales.secret', title: 'Secret', public: false }] }];
  const out = applySwitchers(q, 'tile-1', [field({ members: ['sales.revenue', 'sales.secret'] })],
    new Map([['field-1', 'sales.secret']]), hidden);
  assert.equal(out.query, q);
  assert.match(out.warnings[0].reason, /not available/);
  // No offered member in the query, and both offered members in the query.
  assert.equal(applySwitchers({ measures: ['sales.cost'] }, 'tile-1', [field()], new Map([['field-1', 'sales.units']]), cubes).warnings.length, 1);
  const both = applySwitchers({ measures: ['sales.revenue', 'sales.units'] }, 'tile-1', [field()],
    new Map([['field-1', 'sales.units']]), cubes);
  assert.match(both.warnings[0].reason, /more than one/);
});

// ---- Excluded, combined, SQL, immutability -----------------------------------------------------------------

test('excluded tiles are ignored silently, even for an unoffered choice', () => {
  const q = query();
  const out = applySwitchers(q, 'tile-2',
    [grain({ exclude: ['tile-2'] }), field({ exclude: ['tile-2'] })],
    new Map([['grain-1', 'hour'], ['field-1', 'sales.cost']]), cubes);
  assert.deepEqual(out, { query: q, warnings: [], labels: [], renamed: new Map() });
  assert.equal(applySwitchers(q, 'tile-1', [grain({ exclude: ['tile-2'] })], new Map([['grain-1', 'week']]), cubes).query.timeDimensions[0].granularity, 'week');
});

test('switchers combine in order; SQL tiles take none; unknown types are ignored', () => {
  const out = applySwitchers(query(), 'tile-1', [grain(), field({ default: 'sales.units' })],
    new Map([['grain-1', 'day']]), cubes);
  assert.equal(out.query.timeDimensions[0].granularity, 'day');
  assert.deepEqual(out.query.measures, ['sales.units']);
  assert.deepEqual(out.labels, ['Grouped by day', 'Showing Units']);
  const sql = { sql: 'select 1' };
  const sqlOut = applySwitchers(sql, 'tile-1', [grain()], new Map([['grain-1', 'week']]), cubes);
  assert.equal(sqlOut.query, sql);
  assert.equal(sqlOut.warnings.length, 1);
  const ignored = query();
  assert.equal(applySwitchers(ignored, 'tile-1', [{ id: 'x', type: 'filter' }], undefined, cubes).query, ignored);
});

test('inputs are not mutated', () => {
  const q = frozen(query());
  const switchers = frozen([grain(), field({ default: 'sales.units' })]);
  const choices = frozen(new Map([['grain-1', 'week']]));
  const meta = frozen(structuredClone(cubes));
  const out = applySwitchers(q, 'tile-1', switchers, choices, meta);
  assert.notEqual(out.query, q);
  assert.notEqual(out.query.timeDimensions, q.timeDimensions);
  assert.notEqual(out.query.timeDimensions[0], q.timeDimensions[0]);
  assert.equal(q.timeDimensions[0].granularity, 'month');
  assert.deepEqual(q.measures, ['sales.revenue']);
  assert.deepEqual(q.order, { 'sales.revenue': 'desc' });
  assert.deepEqual(switchers[1].members, ['sales.revenue', 'sales.units']);
});

test('the first choice claims a field even when it leaves that field unchanged', () => {
  const members = ['sales.revenue', 'sales.units'];
  for (const order of [members, [...members].reverse()]) {
    const switches = order.map(name => ({ type: 'field-switcher', id: name, members, default: name }));
    const result = applySwitchers({ measures: ['sales.revenue'] }, 'tile-1', switches, new Map(), cubes);
    assert.deepEqual(result.query.measures, [order[0]]);
    assert.equal(result.labels.length, 1);
    assert.equal(result.warnings[0].reason, 'Overlapping field choices.');
  }
});
