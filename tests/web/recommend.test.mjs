// The suggested chart type (plan 2.6 package 9): recommend({ query, shape, rows, limit, has }) answers
// { type, reason } or null. Shape is built with describe from shape.js, rows are raw Cube rows. The reason's
// exact words are not asserted, only that it is a non-empty string. Type ids are the registry's: number is
// `kpi`, column is `bar`, bar is `hbar`.
// Node's built-in test runner, no dependency: node --test 'tests/web/*.test.mjs'

import { test } from 'node:test';
import assert from 'node:assert/strict';

const charts = new URL('../../web/client/src/components/charts/', import.meta.url);
const { describe } = await import(new URL('shape.js', charts).href);
const { recommend } = await import(new URL('recommend.js', charts).href);

const REV = 'sales.revenue';
const UNITS = 'sales.units';
const RATE = 'sales.rate';
const MARGIN = 'sales.margin';
const COST = 'sales.cost';
const SCORE = 'sales.score';
const CHANNEL = 'sales.channel';
const CATEGORY = 'sales.category';

// Measure annotations, by unit (see unitOf in shape.js).
const NUM = {};
const USD = { format: 'currency' };
const EUR = { format: 'currency', currency: 'EUR' };
const PCT = { format: 'percent' };
const FRAC = { format: { value: '.1~%' } };

const ALL = ['table', 'kpi', 'line', 'bar', 'hbar', 'stacked', 'scatter', 'heatmap', 'pie', 'area'];
const hasAll = (id) => ALL.includes(id);
const hasExcept = (...ids) => (id) => ALL.includes(id) && !ids.includes(id);
const hasOnly = (...ids) => (id) => ids.includes(id);

const shapeOf = (query, ann = {}) => describe({ annotation: () => ({ measures: ann, dimensions: {} }) }, query);

/** recommend over a shape built with describe, with the measures' annotations handed in as `ann`. */
function ask({ query, rows, ann = {}, limit = 1000, has = hasAll }) {
  return recommend({ query, shape: shapeOf(query, ann), rows, limit, has });
}

function expectType(answer, type, label = '') {
  assert.ok(answer && typeof answer === 'object', `${label}expected ${type}, got ${answer}`);
  assert.deepEqual(Object.keys(answer).sort(), ['reason', 'type'], label);
  assert.equal(answer.type, type, label);
  assert.equal(typeof answer.reason, 'string', label);
  assert.ok(answer.reason.length > 0, label);
}

const byTime = (measures, dims = []) => ({
  measures, dimensions: dims,
  timeDimensions: [{ dimension: 'sales.ordered_at', granularity: 'month' }],
});
const byDims = (measures, dims) => ({ measures, dimensions: dims });

const period = (i) => `${2026 + Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, '0')}-01T00:00:00.000`;
const many = (n, prefix = 'V') => Array.from({ length: n }, (_, i) => `${prefix}${i + 1}`);

/** Rows for a grouped time alone, with both raw keys Cube sends for the time. */
const timeRows = (count, measure, value = 10) => Array.from({ length: count }, (_, i) => ({
  'sales.ordered_at.month': period(i), 'sales.ordered_at': period(i), [measure]: String(value),
}));
const dimRows = (dim, values, measure, value = 1) => values.map((v) => ({ [dim]: v, [measure]: String(value) }));
/** Rows for a grouped time and one dimension: every dimension value in every period. */
const timeDimRows = (dim, values, measure, periods = 2) => Array.from({ length: periods }, (_, p) => values.map((v) => ({
  'sales.ordered_at.month': period(p), 'sales.ordered_at': period(p), [dim]: v, [measure]: '10',
}))).flat();
/** Rows for two dimensions, one measure: the full cross of the two value lists. */
const twoDimRows = (d1, aValues, d2, bValues, measure, value = () => 1) => aValues.flatMap((a) => bValues.map((b) => {
  const v = value(a, b);
  return { [d1]: a, [d2]: b, [measure]: v === null ? null : String(v) };
}));

test('no row, or a result as long as the limit, is no suggestion', () => {
  const query = byTime([REV]);
  assert.equal(ask({ query, rows: [], ann: { [REV]: USD } }), null, 'no row');
  assert.equal(ask({ query, rows: timeRows(3, REV), ann: { [REV]: USD }, limit: 3 }), null, 'as many rows as the limit');
  assert.equal(ask({ query, rows: timeRows(4, REV), ann: { [REV]: USD }, limit: 3 }), null, 'more rows than the limit');
  expectType(ask({ query, rows: timeRows(2, REV), ann: { [REV]: USD }, limit: 3 }), 'line', 'just under the limit: ');
  expectType(ask({ query, rows: timeRows(2, REV), ann: { [REV]: USD }, limit: undefined }), 'line', 'no limit given: ');
  assert.equal(ask({
    query: byDims([], [CHANNEL]), rows: dimRows(CHANNEL, ['Online', 'Store'], REV), limit: 2,
  }), null, 'a cut result is no suggestion even when the next rule would be the table');
});

test('no measure, or more than two categories, is a table', () => {
  expectType(ask({ query: byDims([], [CHANNEL]), rows: [{ [CHANNEL]: 'Online' }] }), 'table', 'no measure: ');
  expectType(ask({ query: { dimensions: [CHANNEL] }, rows: [{ [CHANNEL]: 'Online' }] }), 'table', 'no measures key: ');
  expectType(ask({
    query: byDims([REV], [CHANNEL, CATEGORY, 'sales.region']),
    rows: [{ [CHANNEL]: 'Online', [CATEGORY]: 'A', 'sales.region': 'North', [REV]: '1' }], ann: { [REV]: NUM },
  }), 'table', 'three dimensions: ');
  expectType(ask({
    query: byTime([REV], [CHANNEL, CATEGORY]), rows: timeDimRows(CHANNEL, ['Online'], REV), ann: { [REV]: NUM },
  }), 'table', 'two dimensions and a grouped time: ');
  expectType(ask({
    query: {
      measures: [REV], dimensions: [CHANNEL],
      timeDimensions: [
        { dimension: 'sales.ordered_at', granularity: 'month' },
        { dimension: 'sales.created_at', granularity: 'year' },
      ],
    },
    rows: [{ [CHANNEL]: 'Online', [REV]: '1' }], ann: { [REV]: NUM },
  }), 'table', 'one dimension and two grouped times: ');
  assert.equal(ask({
    query: byDims([REV], [CHANNEL, CATEGORY, 'sales.region']),
    rows: [{ [CHANNEL]: 'Online', [CATEGORY]: 'A', 'sales.region': 'North', [REV]: '1' }],
    has: hasExcept('table'),
  }), null, 'the table unknown: nothing fits');
});

test('no category, one to four measures, is a number', () => {
  expectType(ask({ query: byDims([REV], []), rows: [{ [REV]: '10' }], ann: { [REV]: USD } }), 'kpi', 'one measure: ');
  expectType(ask({
    query: byDims([REV, UNITS, RATE, MARGIN], []),
    rows: [{ [REV]: '1', [UNITS]: '2', [RATE]: '3', [MARGIN]: '4' }],
    ann: { [REV]: USD, [UNITS]: NUM, [RATE]: PCT, [MARGIN]: EUR },
  }), 'kpi', 'four measures of mixed units: ');
  expectType(ask({
    query: byDims([REV, UNITS, RATE, MARGIN, COST], []),
    rows: [{ [REV]: '1', [UNITS]: '2', [RATE]: '3', [MARGIN]: '4', [COST]: '5' }],
    ann: { [REV]: USD, [UNITS]: NUM, [RATE]: PCT, [MARGIN]: EUR, [COST]: NUM },
  }), 'table', 'five measures: ');
  expectType(ask({
    query: { measures: [REV], dimensions: [], timeDimensions: [{ dimension: 'sales.ordered_at' }] },
    rows: [{ 'sales.ordered_at': '2026-01-01T00:00:00.000', [REV]: '10' }], ann: { [REV]: USD },
  }), 'kpi', 'an ungrouped time is no category: ');
  expectType(ask({ query: { measures: [REV] }, rows: [{ [REV]: '10' }], ann: { [REV]: USD } }), 'kpi', 'no dimensions or timeDimensions keys: ');
  expectType(ask({
    query: byDims([REV], []), rows: [{ [REV]: '10' }], ann: { [REV]: USD }, has: hasExcept('kpi'),
  }), 'table', 'the number unknown: the fallback: ');
});

test('a grouped time alone, measures of one unit, is a line', () => {
  expectType(ask({ query: byTime([REV]), rows: timeRows(3, REV), ann: { [REV]: USD } }), 'line', 'one measure: ');
  expectType(ask({
    query: byTime([REV, UNITS, MARGIN]), rows: timeRows(3, REV),
    ann: { [REV]: USD, [UNITS]: USD, [MARGIN]: USD },
  }), 'line', 'three measures, all currency USD: ');
  expectType(ask({
    query: byTime([REV, UNITS]), rows: timeRows(3, REV), ann: { [REV]: NUM, [UNITS]: NUM },
  }), 'line', 'two measures, both plain numbers: ');
  expectType(ask({
    query: byTime([REV, UNITS, RATE, MARGIN, COST]), rows: timeRows(3, REV),
    ann: { [REV]: NUM, [UNITS]: NUM, [RATE]: NUM, [MARGIN]: NUM, [COST]: NUM },
  }), 'line', 'five measures of one unit: ');
  expectType(ask({
    query: byTime([REV, UNITS]), rows: timeRows(3, REV), ann: { [REV]: USD, [UNITS]: EUR },
  }), 'kpi', 'USD and EUR are different units: ');
  expectType(ask({
    query: byTime([REV]), rows: timeRows(3, REV), ann: { [REV]: USD }, has: hasExcept('line'),
  }), 'table', 'the line unknown: the fallback: ');
});

test('a grouped time alone, measures of different units, at most four, is a number', () => {
  expectType(ask({
    query: byTime([REV, UNITS]), rows: timeRows(3, REV), ann: { [REV]: USD, [UNITS]: NUM },
  }), 'kpi', 'currency and number: ');
  expectType(ask({
    query: byTime([REV, UNITS, RATE, MARGIN]), rows: timeRows(3, REV),
    ann: { [REV]: USD, [UNITS]: EUR, [RATE]: NUM, [MARGIN]: PCT },
  }), 'kpi', 'four measures of different units: ');
  expectType(ask({
    query: byTime([REV, UNITS, RATE, MARGIN, COST]), rows: timeRows(3, REV),
    ann: { [REV]: USD, [UNITS]: EUR, [RATE]: NUM, [MARGIN]: PCT, [COST]: FRAC },
  }), 'table', 'five measures of different units: ');
  expectType(ask({
    query: byTime([RATE, MARGIN]), rows: timeRows(3, RATE), ann: { [RATE]: PCT, [MARGIN]: FRAC },
  }), 'kpi', 'percent and fraction are different units: ');
  expectType(ask({
    query: byTime([REV, UNITS]), rows: timeRows(3, REV), ann: { [REV]: USD, [UNITS]: NUM }, has: hasExcept('kpi'),
  }), 'table', 'the number unknown: the fallback: ');
});

test('a grouped time and one dimension, one measure: eight, forty, more', () => {
  const td = (values, periods = 2, has = hasAll) => ask({
    query: byTime([REV], [CHANNEL]), rows: timeDimRows(CHANNEL, values, REV, periods), ann: { [REV]: USD }, has,
  });
  expectType(td(many(8)), 'line', 'eight dimension values: ');
  expectType(td(many(9)), 'heatmap', 'nine dimension values: ');
  expectType(td(many(40)), 'heatmap', 'forty dimension values: ');
  expectType(td(many(41)), 'table', 'forty-one dimension values: ');
  expectType(td(many(8), 20), 'line', 'eight values in twenty periods: the count is of values, not rows: ');
  expectType(ask({
    query: byTime([REV, UNITS], [CHANNEL]),
    rows: many(3).flatMap((v) => [0, 1].map((p) => ({
      'sales.ordered_at.month': period(p), 'sales.ordered_at': period(p), [CHANNEL]: v, [REV]: '1', [UNITS]: '2',
    }))),
    ann: { [REV]: USD, [UNITS]: NUM },
  }), 'table', 'two measures: ');
  expectType(td(many(5), 2, hasExcept('line')), 'heatmap', 'after line, heatmap fits: ');
  expectType(td(many(20), 2, hasExcept('heatmap')), 'table', 'the heatmap unknown: the fallback: ');
});

test('one dimension, two measures of different units, at least ten rows, is a scatter', () => {
  const scatter = (values, ann, has = hasAll) => ask({
    query: byDims([REV, UNITS], [CHANNEL]),
    rows: values.map((v) => ({ [CHANNEL]: v, [REV]: '10', [UNITS]: '2' })), ann, has,
  });
  expectType(scatter(many(10), { [REV]: USD, [UNITS]: NUM }), 'scatter', 'ten rows: ');
  expectType(scatter(many(9), { [REV]: USD, [UNITS]: NUM }), 'table', 'nine rows: ');
  expectType(scatter(['A', 'B', 'C', 'A', 'B', 'C', 'A', 'B', 'C', 'A'], { [REV]: USD, [UNITS]: NUM }), 'scatter', 'ten rows over three values: the count is of rows: ');
  expectType(scatter(many(10), { [REV]: USD, [UNITS]: EUR }), 'scatter', 'USD and EUR: ');
  expectType(scatter(many(10), { [REV]: NUM, [UNITS]: NUM }), 'bar', 'one unit: the column rule, not a scatter: ');
  expectType(scatter(many(5), { [REV]: USD, [UNITS]: NUM }), 'table', 'different units below ten rows, and not one unit: ');
  expectType(scatter(many(10), { [REV]: USD, [UNITS]: NUM }, hasExcept('scatter')), 'table', 'the scatter unknown: the fallback: ');
});

test('one dimension, one unit: twelve short names, thirty, more', () => {
  const oneDim = (values, measures = [REV], ann = { [REV]: NUM }, has = hasAll) => ask({
    query: byDims(measures, [CHANNEL]),
    rows: values.map((v) => Object.fromEntries([[CHANNEL, v], ...measures.map((m) => [m, '1'])])),
    ann, has,
  });
  expectType(oneDim(many(12)), 'bar', 'twelve short values: ');
  expectType(oneDim(Array.from({ length: 12 }, (_, i) => String.fromCharCode(65 + i).repeat(16))), 'bar', 'twelve values of sixteen characters: ');
  expectType(oneDim(Array.from({ length: 12 }, (_, i) => String.fromCharCode(65 + i).repeat(17))), 'hbar', 'twelve values of seventeen characters: ');
  const mixed = (shortLen, longLen) => [
    ...Array.from({ length: 6 }, (_, i) => String.fromCharCode(65 + i).repeat(shortLen)),
    ...Array.from({ length: 6 }, (_, i) => String.fromCharCode(97 + i).repeat(longLen)),
  ];
  expectType(oneDim(mixed(10, 22)), 'bar', 'names averaging sixteen characters: ');
  expectType(oneDim(mixed(10, 23)), 'hbar', 'names averaging more than sixteen characters: ');
  expectType(oneDim(many(13)), 'hbar', 'thirteen values: ');
  expectType(oneDim(many(30)), 'hbar', 'thirty values: ');
  expectType(oneDim(many(31)), 'table', 'thirty-one values: ');
  expectType(oneDim(many(5), [REV, UNITS], { [REV]: NUM, [UNITS]: NUM }), 'bar', 'two measures of one unit: ');
  expectType(oneDim(many(5), [REV], { [REV]: NUM }, hasExcept('bar')), 'hbar', 'after column, bar fits: ');
});

test('two dimensions, one measure: twelve by eight, sixty by forty, more', () => {
  const two = (a, b, ann = { [REV]: NUM }, value = () => 1, has = hasAll) => ask({
    query: byDims([REV], [CATEGORY, CHANNEL]),
    rows: twoDimRows(CATEGORY, many(a, 'A'), CHANNEL, many(b, 'B'), REV, value),
    ann, limit: 10000, has,
  });
  expectType(two(12, 8), 'stacked', 'twelve by eight: ');
  expectType(two(12, 8, { [REV]: NUM }, (a, b) => (a === 'A1' && b === 'B1' ? 0 : 1)), 'stacked', 'a zero is not a negative value: ');
  expectType(two(12, 8, { [REV]: NUM }, (a, b) => (a === 'A1' && b === 'B1' ? null : 1)), 'stacked', 'a sent null is not a negative value: ');
  expectType(two(12, 8, { [REV]: USD }), 'stacked', 'currency is neither percent nor fraction: ');
  expectType(two(12, 8, { [REV]: NUM }, (a, b) => (a === 'A1' && b === 'B1' ? -1 : 1)), 'heatmap', 'one negative value: ');
  expectType(two(12, 8, { [REV]: PCT }), 'heatmap', 'percent: ');
  expectType(two(12, 8, { [REV]: FRAC }), 'heatmap', 'fraction: ');
  expectType(two(9, 9), 'heatmap', 'nine by nine: the second dimension over eight: ');
  expectType(two(13, 8), 'heatmap', 'thirteen by eight: the first dimension over twelve: ');
  expectType(two(8, 12), 'heatmap', 'eight by twelve: the second dimension over eight: ');
  expectType(two(60, 40), 'heatmap', 'sixty by forty: ');
  expectType(two(61, 40), 'table', 'sixty-one by forty: ');
  expectType(two(60, 41), 'table', 'sixty by forty-one: ');
  expectType(two(40, 60), 'table', 'forty by sixty: the second dimension over forty: ');
  expectType(ask({
    query: byDims([REV, UNITS], [CATEGORY, CHANNEL]),
    rows: twoDimRows(CATEGORY, many(3, 'A'), CHANNEL, many(2, 'B'), REV).map((row) => ({ ...row, [UNITS]: '2' })),
    ann: { [REV]: NUM, [UNITS]: NUM },
  }), 'table', 'two measures: ');
  expectType(two(12, 8, { [REV]: NUM }, () => 1, hasExcept('stacked')), 'heatmap', 'after stacked, heatmap fits: ');
});

test('anything else is a table, and the answer is never a pie', () => {
  expectType(ask({
    query: {
      measures: [REV], dimensions: [],
      timeDimensions: [
        { dimension: 'sales.ordered_at', granularity: 'month' },
        { dimension: 'sales.created_at', granularity: 'year' },
      ],
    },
    rows: [{ [REV]: '1' }], ann: { [REV]: NUM },
  }), 'table', 'two grouped times alone: ');
  expectType(ask({
    query: byDims([REV, UNITS, RATE], [CHANNEL]),
    rows: many(20).map((v) => ({ [CHANNEL]: v, [REV]: '1', [UNITS]: '2', [RATE]: '3' })),
    ann: { [REV]: USD, [UNITS]: NUM, [RATE]: PCT },
  }), 'table', 'one dimension and three measures: ');
  expectType(ask({
    query: byTime([REV]), rows: timeRows(3, REV), ann: { [REV]: USD }, has: hasOnly('table'),
  }), 'table', 'only the table known: ');
  assert.equal(ask({
    query: byDims([REV, UNITS], [CATEGORY, CHANNEL]),
    rows: twoDimRows(CATEGORY, many(3, 'A'), CHANNEL, many(2, 'B'), REV),
    ann: { [REV]: NUM, [UNITS]: NUM }, has: hasOnly('line'),
  }), null, 'neither the fitting rule nor the table is known');
  assert.equal(ask({
    query: byTime([REV]), rows: timeRows(3, REV), ann: { [REV]: USD }, has: () => false,
  }), null, 'no type known');
  expectType(ask({
    query: byDims([REV], [CHANNEL]), rows: dimRows(CHANNEL, many(4), REV), ann: { [REV]: NUM }, has: hasAll,
  }), 'bar', 'a donut shape is a column, even when pie is known: ');
});

test('a missing or half-built query answers null and throws nothing', () => {
  assert.equal(recommend(), null, 'no argument');
  assert.equal(recommend({}), null, 'an empty argument');
  assert.equal(recommend({ query: null, shape: null, rows: null, limit: 10, has: hasAll }), null, 'null query, shape and rows');
  const query = byTime([REV]);
  const rows = timeRows(3, REV);
  assert.equal(recommend({ query, rows, limit: 10, has: hasAll }), null, 'no shape');
  assert.equal(recommend({ query, shape: shapeOf(query, { [REV]: USD }), limit: 10, has: hasAll }), null, 'no rows');
  assert.equal(recommend({ query, shape: shapeOf(query, { [REV]: USD }), rows: 'nope', limit: 10, has: hasAll }), null, 'rows that are not a list');
  assert.equal(recommend({ query, shape: shapeOf(query, { [REV]: USD }), rows, limit: 10 }), null, 'no has: no type is known');
});

test('one dimension counts distinct values, not rows', () => {
  expectType(ask({
    query: byDims([REV], [CHANNEL]),
    rows: dimRows(CHANNEL, [...many(30), 'V1'], REV), ann: { [REV]: NUM },
  }), 'hbar', 'thirty-one rows over thirty values: ');
});
