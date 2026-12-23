// What a click stands for (plan 2.4 package 1, C1): the mark of every kind of point, cell and figure that exists today,
// written out in full, and the marks that can only be copied.
// The client library cannot be loaded here (no install), so `rows` and `series` are written by hand in the form of its
// chartPivot() and seriesNames(); package 5 repeats these cases on recorded answers of the real library.
// Node's built-in test runner, no dependency: node --test 'tests/web/*.test.mjs'

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const FOLDER = new URL('../../web/client/src/components/interaction/', import.meta.url);
const { markOfPoint, markOfCell, markOfNumber, isDrawnWhole, otherMark, sameMark } = await import(new URL('marks.js', FOLDER).href);
const { pickOf } = await import(new URL('filters.js', FOLDER).href);
const { detailQuery, timeQuery } = await import(new URL('drill.js', FOLDER).href);

/** Frozen through and through: a function that changes its input throws. */
function frozen(value) {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    Object.values(value).forEach(frozen);
  }
  return value;
}

const OCT = '2026-10-01T00:00:00.000';
const NOV = '2026-11-01T00:00:00.000';
const month = (value) => ({ member: 'sales.ordered_at', grain: 'month', value });
const of = (member, value) => ({ member: `sales.${member}`, grain: null, value });
const mark = (parts, measure, value) => ({ view: 'sales', parts, measure, value });
const copied = (measure, value) => ({ view: measure ? 'sales' : null, parts: [], measure, value, copyOnly: true });
const byMonth = [{ dimension: 'sales.ordered_at', granularity: 'month', dateRange: 'last 12 months' }];

// Revenue and units by month and channel, as the library pivots it: the month on the axis, the rest in the series.
const LINES = frozen({
  query: { measures: ['sales.revenue', 'sales.units'], dimensions: ['sales.channel'], timeDimensions: byMonth },
  pivot: { x: ['sales.ordered_at.month'], y: ['sales.channel', 'measures'] },
  rows: [
    { x: OCT, xValues: [OCT], 'Web,sales.revenue': 100.5, 'Web,sales.units': 10, 'sales.revenue': 7 },
    { x: NOV, xValues: [NOV], 'Web,sales.revenue': 0, 'Web,sales.units': 0, 'sales.revenue': null },
  ],
  series: [
    { key: 'Web,sales.revenue', yValues: ['Web', 'sales.revenue'] },
    { key: 'Web,sales.units', yValues: ['Web', 'sales.units'] },
    { key: 'sales.revenue', yValues: [null, 'sales.revenue'] },
  ],
});

// One series by category: a column chart, a bar chart, a donut.
const CATEGORIES = frozen({
  query: { measures: ['sales.revenue'], dimensions: ['sales.category'], timeDimensions: [] },
  pivot: { x: ['sales.category'], y: ['measures'] },
  rows: [
    { x: 'Toys', xValues: ['Toys'], 'sales.revenue': 5 },
    { x: 'Other', xValues: ['Other'], 'sales.revenue': 4 },
    { x: '∅', xValues: [null], 'sales.revenue': 3 },
    { x: '[Empty string]', xValues: [''], 'sales.revenue': 2 },
  ],
  series: [{ key: 'sales.revenue', yValues: ['sales.revenue'] }],
});

test('a line, an area and a stacked column: the period and the values of the series', () => {
  assert.deepEqual(markOfPoint(LINES, 0, 0), mark([month(OCT), of('channel', 'Web')], 'sales.revenue', 100.5));
  assert.deepEqual(markOfPoint(LINES, 0, 1), mark([month(OCT), of('channel', 'Web')], 'sales.units', 10), 'the second measure');
  assert.deepEqual(markOfPoint(LINES, 1, 2), mark([month(NOV), of('channel', null)], 'sales.revenue', null), 'a null in the series');
});

test('a period without data, filled in by the library, is a mark like any other', () => {
  assert.deepEqual(markOfPoint(LINES, 1, 0), mark([month(NOV), of('channel', 'Web')], 'sales.revenue', 0));
  const nan = { ...LINES, rows: [{ xValues: [NOV], 'Web,sales.revenue': NaN }] };
  assert.equal(markOfPoint(nan, 0, 0).value, null, 'a filled place that a chart marks with NaN has no value');
});

test('a column, a bar and a donut: the category; null and the empty text side by side', () => {
  assert.deepEqual(markOfPoint(CATEGORIES, 0, 0), mark([of('category', 'Toys')], 'sales.revenue', 5));
  assert.deepEqual(markOfPoint(CATEGORIES, 2, 0), mark([of('category', null)], 'sales.revenue', 3));
  assert.deepEqual(markOfPoint(CATEGORIES, 3, 0), mark([of('category', '')], 'sales.revenue', 2));
  assert.equal(sameMark(markOfPoint(CATEGORIES, 2, 0), markOfPoint(CATEGORIES, 3, 0)), false);
});

test('a second and a third dimension stand in the series', () => {
  const chart = frozen({
    query: { measures: ['sales.revenue'], dimensions: ['sales.category', 'sales.channel', 'sales.country'] },
    pivot: { x: ['sales.category'], y: ['sales.channel', 'sales.country', 'measures'] },
    rows: [{ xValues: ['Toys'], 'Web,Germany,sales.revenue': 5 }],
    series: [{ key: 'Web,Germany,sales.revenue', yValues: ['Web', 'Germany', 'sales.revenue'] }],
  });
  assert.deepEqual(markOfPoint(chart, 0, 0),
    mark([of('category', 'Toys'), of('channel', 'Web'), of('country', 'Germany')], 'sales.revenue', 5));
});

test('a donut sorted by size: the place is the one in the lists handed in', () => {
  const sorted = { ...CATEGORIES, rows: [...CATEGORIES.rows].reverse() };
  assert.deepEqual(markOfPoint(sorted, 0, 0), mark([of('category', '')], 'sales.revenue', 2));
  assert.equal(markOfPoint(CATEGORIES, 9, 0), null, 'no such row');
  assert.equal(markOfPoint(CATEGORIES, 0, 9), null, 'no such series');
});

test('the donut\'s "Other" slice can only be copied, a category called "Other" is a value', () => {
  assert.deepEqual(otherMark('sales.revenue', 12), copied('sales.revenue', 12));
  const real = markOfPoint(CATEGORIES, 1, 0);
  assert.deepEqual(real, mark([of('category', 'Other')], 'sales.revenue', 4));
  assert.equal(sameMark(real, otherMark('sales.revenue', 4)), false);
  assert.deepEqual(pickOf(real), { not: false, parts: [of('category', 'Other')] });
  assert.deepEqual(pickOf(otherMark('sales.revenue', 12)), { reason: 'not-a-value' });
});

const ROW = frozen({
  'sales.ordered_at.month': OCT, 'sales.ordered_at': OCT, 'sales.channel': 'Web', 'sales.discount_rate': '10.00',
  'sales.revenue': '12345.60', 'sales.cost': null, 'sales.revenue~change': 20,
});
const TABLE = frozen({ measures: ['sales.revenue', 'sales.cost'], dimensions: ['sales.channel', 'sales.discount_rate'], timeDimensions: byMonth });
const WHOLE_ROW = [month(OCT), of('channel', 'Web'), of('discount_rate', '10.00')];

test('a table: a dimension\'s or a period\'s cell is that field, a measure\'s cell the whole row', () => {
  assert.deepEqual(markOfCell(TABLE, 'sales.channel', ROW), mark([of('channel', 'Web')], null, 'Web'));
  assert.deepEqual(markOfCell(TABLE, 'sales.ordered_at.month', ROW), mark([month(OCT)], null, OCT));
  assert.deepEqual(markOfCell(TABLE, 'sales.revenue', ROW), mark(WHOLE_ROW, 'sales.revenue', '12345.60'), 'the raw text, not a number');
  assert.deepEqual(markOfCell(TABLE, 'sales.cost', ROW), mark(WHOLE_ROW, 'sales.cost', null), 'a masked measure is null');
  assert.deepEqual(markOfCell(TABLE, 'sales.channel', {}), mark([of('channel', null)], null, null), 'a key that is not there is null');
});

test('a dimension that is a number is a dimension: the answer\'s text as the value, and no measure', () => {
  const cell = markOfCell(TABLE, 'sales.discount_rate', ROW);
  assert.deepEqual(cell, mark([of('discount_rate', '10.00')], null, '10.00'));
  const chart = frozen({
    query: { measures: ['sales.revenue'], dimensions: ['sales.discount_rate'] },
    pivot: { x: ['sales.discount_rate'], y: ['measures'] },
    rows: [{ xValues: ['10.00'], 'sales.revenue': 5 }],
    series: [{ key: 'sales.revenue', yValues: ['sales.revenue'] }],
  });
  assert.deepEqual(markOfPoint(chart, 0, 0), mark([of('discount_rate', '10.00')], 'sales.revenue', 5), 'as a category');
  assert.deepEqual(detailQuery({ query: TABLE, answered: [], mark: cell, meta: [] }), { reason: 'no-measure' });
});

test('a table groups one field by month and by week, and shows a moment without a grouping', () => {
  const query = frozen({
    measures: ['sales.revenue'], dimensions: ['sales.ordered_at'],
    timeDimensions: [...byMonth, { dimension: 'sales.ordered_at', granularity: 'week' }],
  });
  const row = frozen({
    'sales.ordered_at.month': OCT, 'sales.ordered_at.week': '2026-10-12T00:00:00.000', 'sales.ordered_at': '2026-10-14T13:07:21.000', 'sales.revenue': '5',
  });
  const moment = of('ordered_at', '2026-10-14T13:07:21.000');
  assert.deepEqual(markOfCell(query, 'sales.revenue', row),
    mark([month(OCT), { member: 'sales.ordered_at', grain: 'week', value: '2026-10-12T00:00:00.000' }, moment], 'sales.revenue', '5'));
  assert.deepEqual(markOfCell(query, 'sales.ordered_at', row), mark([moment], null, '2026-10-14T13:07:21.000'));
  assert.deepEqual(pickOf(markOfCell(query, 'sales.ordered_at', row)), { reason: 'time-not-grouped' });
});

test('a column that is no field of the query can only be copied', () => {
  assert.deepEqual(markOfCell(TABLE, 'sales.revenue~change', ROW), copied(null, 20));
  assert.deepEqual(markOfCell(undefined, 'total', { total: 0 }), copied(null, 0), 'Semantic SQL');
});

test('an "earlier period" figure can only be copied: it stands on the row of the current period', () => {
  const PREVIOUS = 'sales.revenue~previous';
  // The query is the one that was sent; the series, the column and the figure were added to its answer (plan 2.7).
  const query = frozen({ measures: ['sales.revenue'], dimensions: ['sales.channel'], timeDimensions: byMonth });
  const chart = frozen({
    query, pivot: LINES.pivot,
    rows: [{ xValues: [OCT], 'Web,sales.revenue': 100, [`Web,${PREVIOUS}`]: 80 }],
    series: [{ key: 'Web,sales.revenue', yValues: ['Web', 'sales.revenue'] }, { key: `Web,${PREVIOUS}`, yValues: ['Web', PREVIOUS] }],
  });
  const row = frozen({ 'sales.ordered_at.month': OCT, 'sales.channel': 'Web', 'sales.revenue': '100', [PREVIOUS]: '80' });
  const cases = [
    ['markOfPoint', markOfPoint(chart, 0, 1), copied(PREVIOUS, 80)],
    ['markOfNumber', markOfNumber(query, PREVIOUS, row), copied(PREVIOUS, '80')],
    ['markOfCell', markOfCell(query, PREVIOUS, row), copied(null, '80')],
  ];
  for (const [name, made, wanted] of cases) {
    assert.deepEqual(made, wanted, name);
    assert.deepEqual(pickOf(made), { reason: 'not-a-value' }, name);
  }
  // Control: the current period's figure beside it is a value.
  assert.deepEqual(markOfPoint(chart, 0, 0), mark([month(OCT), of('channel', 'Web')], 'sales.revenue', 100));
});

test('no row, no mark: an empty answer does not stand for the rows without a value', () => {
  for (const none of [undefined, null]) {
    assert.equal(markOfNumber(TABLE, 'sales.revenue', none), null, 'markOfNumber');
    assert.equal(markOfCell(TABLE, 'sales.revenue', none), null, 'markOfCell, a measure');
    assert.equal(markOfCell(TABLE, 'sales.channel', none), null, 'markOfCell, a dimension');
    assert.equal(markOfCell(TABLE, 'sales.revenue~change', none), null, 'markOfCell, a column worked out');
  }
  assert.deepEqual(pickOf(markOfNumber(TABLE, 'sales.revenue', undefined)), { reason: 'not-a-value' });
});

test('a number: the values of the row it comes from; without a grouping it is a total, not a lump', () => {
  assert.deepEqual(markOfNumber(TABLE, 'sales.revenue', ROW), mark(WHOLE_ROW, 'sales.revenue', '12345.60'));
  const total = markOfNumber(frozen({ measures: ['sales.revenue'], timeDimensions: [{ dimension: 'sales.ordered_at', dateRange: 'this year' }] }), 'sales.revenue', ROW);
  assert.deepEqual(total, mark([], 'sales.revenue', '12345.60'));
  assert.equal(sameMark(total, otherMark('sales.revenue', '12345.60')), false);
  assert.deepEqual(pickOf(total), { reason: 'no-part' });
});

test('a chart that cannot say what it shows gives marks that can only be copied', () => {
  const two = frozen({ ...LINES.query, timeDimensions: [...byMonth, { dimension: 'sales.shipped_at', granularity: 'month' }] });
  const compared = frozen({ ...LINES.query, timeDimensions: [{ dimension: 'sales.ordered_at', granularity: 'month', compareDateRange: ['this month', 'last month'] }] });
  assert.equal(isDrawnWhole(LINES.query), true);
  assert.equal(isDrawnWhole({}), true);
  assert.equal(isDrawnWhole({ timeDimensions: [...byMonth, { dimension: 'sales.shipped_at', dateRange: 'this year' }] }), true, 'the second is only a range');
  for (const query of [two, compared]) {
    assert.equal(isDrawnWhole(query), false);
    assert.deepEqual(markOfPoint({ ...LINES, query }, 0, 0), copied('sales.revenue', 100.5));
    assert.deepEqual(markOfNumber(query, 'sales.revenue', ROW), copied('sales.revenue', '12345.60'));
  }
  // A table shows both time fields, so there the first case is a mark.
  assert.equal(markOfCell(two, 'sales.revenue', { ...ROW, 'sales.shipped_at.month': NOV }).parts.length, 3);
  assert.deepEqual(markOfCell(compared, 'sales.revenue', ROW), copied('sales.revenue', '12345.60'));
  assert.deepEqual(markOfCell(compared, 'sales.channel', ROW), copied(null, 'Web'));
});

test('Explore\'s "Other" is told by the label its answer names, each way', () => {
  const others = frozen({ 'sales.category': 'Other' });
  const args = { answered: [], meta: [{ measures: [{ name: 'sales.revenue', drillMembersGrouped: { measures: ['sales.revenue'], dimensions: [] } }], dimensions: [] }] };
  const row = frozen({ 'sales.category': 'Other', 'sales.channel': 'Web', 'sales.revenue': '4' });
  const query = frozen({ ...CATEGORIES.query, dimensions: ['sales.category', 'sales.channel'] });
  const lumps = [
    markOfPoint({ ...CATEGORIES, others }, 1, 0), markOfCell(query, 'sales.category', row, others),
    markOfCell(query, 'sales.revenue', row, others), markOfNumber(query, 'sales.revenue', row, others),
  ];
  for (const lump of lumps) {
    assert.equal(lump.copyOnly, true);
    assert.deepEqual(lump.parts, []);
    assert.deepEqual(pickOf(lump), { reason: 'not-a-value' });
    assert.deepEqual(detailQuery({ ...args, query, mark: lump }), { reason: 'not-a-value' });
    assert.deepEqual(timeQuery({ ...args, query, mark: lump, grain: 'day' }), { reason: 'not-a-value' });
  }
  // The lump keeps what can be copied, and another field of its row is still a value.
  assert.equal(lumps[2].value, '4');
  assert.deepEqual(markOfCell(query, 'sales.channel', row, others), mark([of('channel', 'Web')], null, 'Web'));
  // A real category "Other": no label, or the label that says there is one.
  for (const none of [undefined, {}, { 'sales.category': undefined }, { 'sales.category': 'Other (all remaining)' }, { 'sales.channel': 'Other' }]) {
    const real = markOfCell(query, 'sales.revenue', row, none);
    assert.deepEqual(real, mark([of('category', 'Other'), of('channel', 'Web')], 'sales.revenue', '4'));
    assert.equal(pickOf(real).parts.length, 2);
    assert.ok(detailQuery({ ...args, query, mark: real }).query);
  }
  // A null is no lump, even where a label is missing.
  assert.equal(markOfCell(query, 'sales.category', { 'sales.category': null }, { 'sales.category': null }).copyOnly, undefined);
});

test('two marks are the same by their members and values, whatever the order', () => {
  const a = mark([month(OCT), of('channel', 'Web')], 'sales.revenue', '1');
  assert.equal(sameMark(a, mark([of('channel', 'Web'), month(OCT)], 'sales.revenue', '2')), true, 'another figure after a reload');
  assert.equal(sameMark(a, mark([month(OCT), of('channel', 'Mail')], 'sales.revenue', '1')), false);
  assert.equal(sameMark(a, mark([month(OCT)], 'sales.revenue', '1')), false, 'one part less');
  assert.equal(sameMark(a, mark([month(OCT), month(OCT)], 'sales.revenue', '1')), false, 'one part twice');
  assert.equal(sameMark(a, mark(a.parts, 'sales.units', '1')), false, 'another measure');
  assert.equal(sameMark(a, mark([{ ...month(OCT), grain: 'quarter' }, of('channel', 'Web')], 'sales.revenue', '1')), false, 'another grouping');
  assert.equal(sameMark(mark([of('channel', null)], null, null), mark([of('channel', '')], null, '')), false, 'null and the empty text');
  assert.equal(sameMark(mark([of('channel', null)], null, null), mark([of('channel', 'null')], null, 'null')), false);
  assert.equal(sameMark(mark([of('discount_rate', '10')], null, '10'), mark([of('discount_rate', 10)], null, 10)), true);
  assert.equal(sameMark(otherMark('sales.revenue', 5), otherMark('sales.revenue', 5)), true);
  assert.equal(sameMark(otherMark('sales.revenue', 5), otherMark('sales.revenue', 6)), false, 'the figure is all it has');
  assert.equal(sameMark(a, null), false);
});

test('the modules import nothing but each other', () => {
  const names = ['marks', 'timeBuckets', 'filters', 'drill'];
  for (const name of names) {
    const code = readFileSync(new URL(`${name}.js`, FOLDER), 'utf8');
    const from = [...code.matchAll(/\bfrom\s+'([^']+)'|\bimport\s*\(?\s*'([^']+)'/g)].map((m) => m[1] ?? m[2]);
    for (const path of from) assert.ok(names.some((n) => path === `./${n}.js`), `${name}.js imports ${path}`);
  }
});

test('a negative place is no such row or series, like one past the end', () => {
  assert.equal(markOfPoint(CATEGORIES, -1, 0), null, 'no such row');
  assert.equal(markOfPoint(CATEGORIES, 0, -1), null, 'no such series');
});
