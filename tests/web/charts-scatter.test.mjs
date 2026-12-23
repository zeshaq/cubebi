// Scatter (plan 2.6 package 5): one point per row, the first measure across and the second up. Behaviour and
// refusals only: no exact wording of a sentence, and no ECharts shape beyond what the plan fixes. The type under
// test is web/client/src/components/charts/types/scatter.js, loaded as it is, with `describe` from shape.js.
// Node's built-in test runner, no dependency: node --test 'tests/web/*.test.mjs'

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const { describe } = await import(new URL('../../web/client/src/components/charts/shape.js', import.meta.url).href);
const scatter = (await import(new URL('../../web/client/src/components/charts/types/scatter.js', import.meta.url).href)).default;
const palettes = JSON.parse(readFileSync(new URL('fixtures/charts/palettes.json', import.meta.url), 'utf8'));
const pal = palettes.light;

// ---- Mock answers, in Cube's shape ------------------------------------------------------------------------------------

const ANNOTATION = {
  measures: {
    'sales.revenue': { title: 'Sales Revenue', shortTitle: 'Revenue', type: 'number', format: 'currency' },
    'sales.units': { title: 'Sales Units sold', shortTitle: 'Units sold', type: 'number' },
    'sales.gross_margin': { title: 'Sales Gross margin', shortTitle: 'Gross margin', type: 'number', format: 'percent' },
  },
  dimensions: {
    'sales.product': { title: 'Sales Product', shortTitle: 'Product', type: 'string' },
    'sales.channel': { title: 'Sales Channel', shortTitle: 'Channel', type: 'string' },
    'sales.category': { title: 'Sales Category', shortTitle: 'Category', type: 'string' },
  },
  segments: {},
  timeDimensions: { 'sales.ordered_at': { title: 'Sales Ordered at', shortTitle: 'Ordered at', type: 'time' } },
};

const makeQuery = ({ measures = ['sales.revenue', 'sales.units'], dimensions = ['sales.product'], timeDimensions = [] } = {}) =>
  ({ measures, dimensions, timeDimensions, limit: 500 });

const resultSetOf = (rows, annotation = ANNOTATION) => ({
  annotation: () => annotation,
  rawData: () => rows,
});

const draw = (rows, query = makeQuery(), palette = pal, options = {}) => {
  const resultSet = resultSetOf(rows);
  return scatter.build({ resultSet, query, shape: describe(resultSet, query), options, pal: palette });
};
const problemOf = (query, options) => {
  const resultSet = resultSetOf([]);
  return scatter.problem(describe(resultSet, query), options);
};
const ok = (rows, query, palette, options) => {
  const drawn = draw(rows, query, palette, options);
  assert.equal(typeof drawn.problem, 'undefined', 'expected a drawing, got a problem');
  assert.ok(drawn.option && typeof drawn.option === 'object', 'expected an option');
  assert.equal(typeof drawn.name, 'string');
  assert.ok(Array.isArray(drawn.notes));
  return drawn;
};

// ---- Reading an option without fixing its point shape -----------------------------------------------------------------

/** The [x, y] of a point, whether it is written as [x, y] or as { value: [x, y] } (and the like). */
function xyOf(entry) {
  const value = Array.isArray(entry) ? entry : entry?.value;
  if (Array.isArray(value)) return value.slice(0, 2).map(Number);
  if (value && typeof value === 'object') return [Number(value[0]), Number(value[1])];
  return null;
}
function pointsOf(option) {
  const points = [];
  option.series.forEach((series, seriesIndex) => (series.data || []).forEach((entry, dataIndex) => {
    points.push({ entry, series, seriesIndex, dataIndex, xy: xyOf(entry) });
  }));
  return points;
}
const effectiveColor = (option, point) => point.entry?.itemStyle?.color ?? point.series.itemStyle?.color
  ?? option.color?.[point.seriesIndex] ?? point.series.color;
const finitePoints = (option) => {
  const points = pointsOf(option);
  assert.ok(points.length, 'no points drawn');
  for (const point of points) assert.ok(point.xy && point.xy.every(Number.isFinite), `a point that is not two numbers: ${JSON.stringify(point.entry)}`);
  return points;
};
/** The tooltip text for a drawn point, from the entry as drawn, with the fallbacks ECharts hands a formatter. */
function tooltipFor(option, point) {
  const formatter = option.tooltip?.formatter;
  assert.equal(typeof formatter, 'function', 'the tooltip has no formatter');
  const param = { marker: '(m)', seriesName: point.series.name, name: point.entry?.name ?? '', value: point.xy, data: point.entry, dataIndex: point.dataIndex, seriesIndex: point.seriesIndex };
  const asText = (out) => (typeof out === 'string' ? out : '');
  const single = asText(formatter(param));
  return /./.test(single) ? single : asText(formatter([param]));
}
const hasNote = (notes, pattern) => notes.some((note) => typeof note === 'string' && pattern.test(note));

const basic = [
  { 'sales.product': 'Atlas', 'sales.revenue': '1200', 'sales.units': '42' },
  { 'sales.product': 'Birch', 'sales.revenue': 3400.5, 'sales.units': 18 },
  { 'sales.product': 'Cedar', 'sales.revenue': '860', 'sales.units': 0 },
];

// ---- The type itself ---------------------------------------------------------------------------------------------------

test('the type: scatter, order 90, no common controls, problem and build', () => {
  assert.equal(scatter.id, 'scatter');
  assert.equal(scatter.order, 90);
  assert.deepEqual(scatter.uses, []);
  assert.equal(typeof scatter.label, 'string');
  assert.ok(scatter.label.length);
  assert.equal(typeof scatter.problem, 'function');
  assert.equal(typeof scatter.build, 'function');
});

test('problem: exactly two measures, and a dimension or a grouped time', () => {
  for (const measures of [[], ['sales.revenue'], ['sales.revenue', 'sales.units', 'sales.gross_margin']]) {
    assert.equal(typeof problemOf(makeQuery({ measures })), 'string', `${measures.length} measures`);
    assert.ok(problemOf(makeQuery({ measures })).length);
  }
  assert.equal(typeof problemOf(makeQuery({ dimensions: [] })), 'string', 'no dimension and no time');
  assert.equal(typeof problemOf(makeQuery({ dimensions: [], timeDimensions: [{ dimension: 'sales.ordered_at' }] })), 'string', 'an ungrouped time is no category');
  assert.equal(problemOf(makeQuery()), null, 'two measures and a dimension');
  assert.equal(problemOf(makeQuery(), {}), null, 'the options do not change it');
  assert.equal(problemOf(makeQuery({ dimensions: [], timeDimensions: [{ dimension: 'sales.ordered_at', granularity: 'month' }] })), null, 'a grouped time stands for a dimension');
  assert.equal(problemOf(makeQuery({ timeDimensions: [{ dimension: 'sales.ordered_at', granularity: 'month' }] })), null, 'dimension and grouped time together');
});

// ---- One point per row, on its own axes ---------------------------------------------------------------------------------

test('one point per row, first measure across and second up, as numbers, in result order', () => {
  const drawn = ok(basic);
  assert.ok(drawn.option.series.every((s) => s.type === 'scatter'));
  assert.deepEqual(pointsOf(drawn.option).map((p) => p.xy), [[1200, 42], [3400.5, 18], [860, 0]]);
  assert.deepEqual(drawn.notes, []);
});

test('each axis has its own measure: title and format, and need not start at zero', () => {
  const { option } = ok(basic);
  assert.equal(option.xAxis.type, 'value');
  assert.equal(option.yAxis.type, 'value');
  assert.match(option.xAxis.name, /Revenue/);
  assert.match(option.yAxis.name, /Units sold/);
  assert.equal(option.xAxis.scale, true);
  assert.equal(option.yAxis.scale, true);
  assert.equal(typeof option.xAxis.axisLabel?.formatter, 'function');
  assert.equal(typeof option.yAxis.axisLabel?.formatter, 'function');
  assert.match(option.xAxis.axisLabel.formatter(1200), /\$/, 'the across axis formats as currency');
  assert.doesNotMatch(option.yAxis.axisLabel.formatter(1200), /\$/, 'the up axis formats as a plain number');
  assert.doesNotMatch(option.yAxis.axisLabel.formatter(1200), /undefined|NaN/);
});

test('an axis title falls back to the title, then the measure key, when there is no short title', () => {
  const annotation = structuredClone(ANNOTATION);
  delete annotation.measures['sales.units'].shortTitle;
  const resultSet = resultSetOf(basic, annotation);
  const drawn = scatter.build({ resultSet, query: makeQuery(), shape: describe(resultSet, makeQuery()), options: {}, pal });
  assert.match(drawn.option.yAxis.name, /Units sold/);
});

test('points are 9 px with a 2 px surface ring, in either palette', () => {
  for (const palette of [pal, palettes.dark]) {
    const { option } = ok(basic, makeQuery(), palette);
    for (const series of option.series) {
      assert.equal(series.symbolSize, 9);
      assert.equal(series.itemStyle?.borderColor, palette.surface);
      assert.equal(series.itemStyle?.borderWidth, 2);
    }
  }
});

test('negative values draw on both axes, in both signs', () => {
  const rows = [
    { 'sales.product': 'Atlas', 'sales.revenue': -120, 'sales.units': -4 },
    { 'sales.product': 'Birch', 'sales.revenue': 900, 'sales.units': -2 },
    { 'sales.product': 'Cedar', 'sales.revenue': -30, 'sales.units': 7 },
  ];
  assert.deepEqual(pointsOf(ok(rows).option).map((p) => p.xy), [[-120, -4], [900, -2], [-30, 7]]);
});

test('one row is one point', () => {
  const drawn = ok([basic[0]]);
  assert.deepEqual(pointsOf(drawn.option).map((p) => p.xy), [[1200, 42]]);
  assert.equal(typeof drawn.name, 'string');
});

test('a grouped time alone gives the points, and the tooltip names its period', () => {
  const query = makeQuery({ dimensions: [], timeDimensions: [{ dimension: 'sales.ordered_at', granularity: 'month' }] });
  const rows = [
    { 'sales.ordered_at.month': '2026-01-01T00:00:00.000', 'sales.ordered_at': '2026-01-01T00:00:00.000', 'sales.revenue': '1200', 'sales.units': '42' },
    { 'sales.ordered_at.month': '2026-02-01T00:00:00.000', 'sales.ordered_at': '2026-02-01T00:00:00.000', 'sales.revenue': '900', 'sales.units': '11' },
  ];
  const drawn = ok(rows, query);
  assert.deepEqual(pointsOf(drawn.option).map((p) => p.xy), [[1200, 42], [900, 11]]);
  assert.match(tooltipFor(drawn.option, finitePoints(drawn.option)[0]), /Jan 2026|2026-01-01/);
});

test('the drawing name holds the type and the titles, never a value of the data', () => {
  const { name } = ok(basic);
  assert.match(name, /scatter/i);
  assert.match(name, /Revenue/);
  assert.match(name, /Units sold/);
  assert.doesNotMatch(name, /Atlas|Birch|Cedar|1200|3400/);
});

// ---- Colour from the last dimension --------------------------------------------------------------------------------------

const byChannel = (channels) => channels.map(([channel, revenue, units], i) => ({
  'sales.product': ['Atlas', 'Birch', 'Cedar', 'Dune'][i], 'sales.channel': channel, 'sales.revenue': revenue, 'sales.units': units,
}));

test('one dimension: every point has the first colour and no legend', () => {
  const { option } = ok(basic);
  const points = finitePoints(option);
  assert.ok(points.every((p) => effectiveColor(option, p) === pal.series[0]));
  assert.notEqual(option.legend?.show, true);
});

test('two dimensions, at most three values of the last: one colour each, with a legend', () => {
  const rows = byChannel([['Online', 1200, 42], ['Store', 900, 11], ['Online', 2400, 30]]);
  const { option } = ok(rows, makeQuery({ dimensions: ['sales.product', 'sales.channel'] }));
  assert.notEqual(option.legend?.show, false, 'a legend for the colours');
  const points = finitePoints(option);
  const colors = new Set(points.map((p) => effectiveColor(option, p)));
  assert.deepEqual([...colors].sort(), [pal.series[0], pal.series[1]].sort(), 'one colour per value, from the first ones');
  if (option.series.length > 1) {
    assert.deepEqual(new Set(option.series.map((s) => s.name)), new Set(['Online', 'Store']), 'a series per value of the last dimension');
  }
  // Three values take the third colour too.
  const three = ok(byChannel([['Online', 1, 1], ['Store', 2, 2], ['Retail', 3, 3]]), makeQuery({ dimensions: ['sales.product', 'sales.channel'] }));
  assert.deepEqual(new Set(finitePoints(three.option).map((p) => effectiveColor(three.option, p))), new Set(pal.series.slice(0, 3)));
});

test('a value keeps its colour when the rows arrive in another order', () => {
  const query = makeQuery({ dimensions: ['sales.product', 'sales.channel'] });
  const rows = byChannel([['Online', 1200, 42], ['Store', 900, 11], ['Online', 2400, 30], ['Store', 500, 9]]);
  const colourByName = (option) => option.series.length > 1
    ? Object.fromEntries(option.series.map((s, i) => [s.name, s.itemStyle?.color ?? option.color?.[i]])) : null;
  const forward = colourByName(ok(rows, query).option);
  if (forward) assert.deepEqual(colourByName(ok([...rows].reverse(), query).option), forward);
});

test('more than three values of the last dimension: the first colour for all, and a note says why', () => {
  const rows = byChannel([['Online', 1, 1], ['Store', 2, 2], ['Retail', 3, 3], ['Kiosk', 4, 4]]);
  const drawn = ok(rows, makeQuery({ dimensions: ['sales.product', 'sales.channel'] }));
  const points = finitePoints(drawn.option);
  assert.ok(points.every((p) => effectiveColor(drawn.option, p) === pal.series[0]));
  assert.ok(hasNote(drawn.notes, /colou?r/i), `no note about the colour: ${JSON.stringify(drawn.notes)}`);
});

// ---- The tooltip --------------------------------------------------------------------------------------------------------

test('the tooltip names every dimension value and both measures, formatted', () => {
  const rows = [{ 'sales.product': 'Atlas', 'sales.channel': 'Online', 'sales.revenue': '1200', 'sales.units': '42' }];
  const drawn = ok(rows, makeQuery({ dimensions: ['sales.product', 'sales.channel'] }));
  const text = tooltipFor(drawn.option, finitePoints(drawn.option)[0]);
  assert.match(text, /Atlas/);
  assert.match(text, /Online/);
  assert.match(text, /Revenue/);
  assert.match(text, /Units sold/);
  assert.match(text, /\$1,200/);
  assert.match(text, /\b42\b/);
});

test('the tooltip escapes markup in a dimension value', () => {
  const rows = [{ 'sales.product': '<img src=x onerror="boom()">', 'sales.revenue': 10, 'sales.units': 3 }];
  const text = tooltipFor(ok(rows).option, finitePoints(ok(rows).option)[0]);
  assert.doesNotMatch(text, /<img/);
  assert.match(text, /&lt;img/);
});

test('a null dimension value still draws its point, and the tooltip does not say null or undefined', () => {
  const rows = [
    { 'sales.product': null, 'sales.revenue': 10, 'sales.units': 3 },
    { 'sales.product': 'Birch', 'sales.revenue': 20, 'sales.units': 4 },
  ];
  const drawn = ok(rows);
  assert.deepEqual(pointsOf(drawn.option).map((p) => p.xy), [[10, 3], [20, 4]]);
  assert.doesNotMatch(tooltipFor(drawn.option, finitePoints(drawn.option)[0]), /undefined/);
});

// ---- Missing values and the cap ------------------------------------------------------------------------------------------

test('a row with a missing value is left out, counted in a note, and zero is not missing', () => {
  const rows = [
    { 'sales.product': 'Atlas', 'sales.revenue': '1200', 'sales.units': '42' },
    { 'sales.product': 'Birch', 'sales.revenue': null, 'sales.units': '18' },
    { 'sales.product': 'Cedar', 'sales.revenue': '900' },
    { 'sales.product': 'Dune', 'sales.revenue': 'abc', 'sales.units': '5' },
    { 'sales.product': 'Elm', 'sales.revenue': 0, 'sales.units': 0 },
  ];
  const drawn = ok(rows);
  assert.deepEqual(pointsOf(drawn.option).map((p) => p.xy), [[1200, 42], [0, 0]]);
  assert.ok(hasNote(drawn.notes, /(missing|omit|skip|left out|no value|incomplete)/i), `no note counting the left-out rows: ${JSON.stringify(drawn.notes)}`);
  assert.ok(drawn.notes.some((n) => /\b3\b/.test(n)), `the note does not count the three left out: ${JSON.stringify(drawn.notes)}`);
});

test('no row, or no complete point: a problem, not an option', () => {
  for (const rows of [
    [],
    [{ 'sales.product': 'Atlas', 'sales.revenue': null, 'sales.units': null }],
    [{ 'sales.product': 'Atlas', 'sales.revenue': '1200' }, { 'sales.product': 'Birch', 'sales.units': '4' }],
    [{ 'sales.product': 'Atlas', 'sales.revenue': '', 'sales.units': 'not a number' }],
  ]) {
    const drawn = draw(rows);
    assert.equal(typeof drawn.problem, 'string', JSON.stringify(rows));
    assert.ok(drawn.problem.length);
    assert.equal('option' in drawn, false);
  }
});

test('at most 2,000 points, the first of the result', () => {
  const rows = Array.from({ length: 2001 }, (_, i) => ({ 'sales.product': `P${i}`, 'sales.revenue': i, 'sales.units': i * 2 }));
  const points = finitePoints(ok(rows).option);
  assert.equal(points.length, 2000);
  assert.deepEqual(points[0].xy, [0, 0]);
  assert.deepEqual(points[1999].xy, [1999, 3998]);
});

test('swapped measures swap the axes: first across, second up', () => {
  const drawn = ok(basic, makeQuery({ measures: ['sales.units', 'sales.revenue'] }));
  assert.deepEqual(pointsOf(drawn.option).map((p) => p.xy), [[42, 1200], [18, 3400.5], [0, 860]]);
  assert.match(drawn.option.xAxis.name, /Units sold/);
  assert.match(drawn.option.yAxis.name, /Revenue/);
});
