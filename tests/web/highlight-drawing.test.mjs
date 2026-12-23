// highlightDrawing (web/client/src/components/charts/highlight.js): a filtered drawing over its baseline.
// Node's built-in test runner, no dependency: node --test 'tests/web/*.test.mjs'
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const charts = new URL('../../web/client/src/components/charts/', import.meta.url);
const { whatToDraw } = await import(new URL('registryRules.js', charts).href);
const { describe } = await import(new URL('shape.js', charts).href);
const { highlightDrawing } = await import(new URL('highlight.js', charts).href);
const pal = JSON.parse(readFileSync(new URL('fixtures/charts/palettes.json', import.meta.url), 'utf8')).light;
const load = async (id) => (await import(new URL(`types/${id}.js`, charts).href)).default;
const line = await load('line');
const bar = await load('bar');
const stacked = await load('stacked');
const pie = await load('pie');

const ANNOTATION = {
  measures: { 'sales.revenue': { title: 'Sales Revenue', shortTitle: 'Revenue', type: 'number', format: 'currency' } },
  dimensions: {
    'sales.category': { title: 'Sales Category', shortTitle: 'Category', type: 'string' },
    'sales.channel': { title: 'Sales Channel', shortTitle: 'Channel', type: 'string' },
  },
  segments: {}, timeDimensions: {},
};
const QUERY = { measures: ['sales.revenue'], dimensions: ['sales.category', 'sales.channel'], timeDimensions: [], limit: 500 };
const resultSetOf = ({ chartPivot, seriesNames }) => ({
  annotation: () => ANNOTATION,
  chartPivot: () => chartPivot,
  seriesNames: () => seriesNames,
  rawData: () => [],
  tablePivot: () => [],
});
const draw = (type, r) => {
  const resultSet = resultSetOf(r);
  return whatToDraw({ type, resultSet, query: QUERY, shape: describe(resultSet, QUERY), options: {}, pal, height: 300 });
};
const seriesOf = (...channels) => channels.map((channel) => ({
  title: `${channel}, Sales Revenue`, shortTitle: `${channel}, Revenue`,
  key: `${channel},sales.revenue`, yValues: [channel, 'sales.revenue'],
}));
const row = (xValues, values) => ({ x: xValues[0] ?? '∅', xValues, ...values });

const BASE = {
  chartPivot: [
    row(['Books'], { 'Online,sales.revenue': 500, 'Store,sales.revenue': 250 }),
    row(['Toys'], { 'Online,sales.revenue': 900, 'Store,sales.revenue': 0 }),
    row([null], { 'Online,sales.revenue': 100, 'Store,sales.revenue': 40 }),
    row([''], { 'Online,sales.revenue': 70, 'Store,sales.revenue': 30 }),
  ],
  seriesNames: seriesOf('Online', 'Store'),
};

test('bar: base dimmed, matching subset overlaid at full opacity, aligned by xValues and yValues', () => {
  const base = draw(bar, BASE);
  // Rows reversed, only the null group and Books present, only Online present.
  const subset = draw(bar, {
    chartPivot: [
      row([null], { 'Online,sales.revenue': 60 }),
      row(['Books'], { 'Online,sales.revenue': 200 }),
    ],
    seriesNames: seriesOf('Online'),
  });
  const before = base.option.series.map((s) => ({ ...s, data: [...s.data] }));
  const out = highlightDrawing(base, subset);
  assert.ok(out);
  assert.notEqual(out, base);
  assert.notEqual(out.option, base.option);
  assert.equal(out.name, base.name);
  assert.equal(out.points, base.points);
  assert.equal(out.option.series.length, 2);
  const [online, store] = out.option.series;
  assert.deepEqual(online.data.map(d => d.selected), [200, 0, 60, 0]);
  assert.equal(online.data[0].itemStyle.color.colorStops[1].offset, 0.4);
  assert.equal(store.data[0].itemStyle.opacity, 0.25);
  const tip = out.option.tooltip.formatter([{ seriesIndex: 0, seriesName: 'Online', data: online.data[0], value: 500 }]);
  assert.match(tip, /Selected.*200.*Total.*500/);
  assert.deepEqual(base.option.series.map((s) => ({ ...s, data: [...s.data] })), before, 'the baseline is unchanged');
  assert.equal(base.option.series.length, 2);
  assert.notEqual(out.option.series[0], base.option.series[0]);
});

test('missing series: only the matching series is overlaid, and it is matched by yValues, not by place', () => {
  const base = draw(bar, BASE);
  // Store is the first series of the subset drawing, the second of the baseline.
  const subset = draw(bar, {
    chartPivot: [row(['Toys'], { 'Store,sales.revenue': 0 }), row(['Books'], { 'Store,sales.revenue': 9 })],
    seriesNames: seriesOf('Store'),
  });
  const out = highlightDrawing(base, subset);
  assert.ok(out);
  assert.deepEqual(out.option.series[1].data.map(d => d.selected), [9, 0, 0, 0]);
  assert.equal(out.option.series[0].data[0].itemStyle.opacity, 0.25);
});

test('a subset series with no baseline counterpart, and extra groups, fall back to filtering', () => {
  const base = draw(bar, BASE);
  const subset = draw(bar, {
    chartPivot: [
      row(['New'], { 'Kiosk,sales.revenue': 1, 'Online,sales.revenue': 3 }),
      row(['Books'], { 'Kiosk,sales.revenue': 1, 'Online,sales.revenue': 4 }),
    ],
    seriesNames: seriesOf('Kiosk', 'Online'),
  });
  const out = highlightDrawing(base, subset);
  assert.equal(out, null);
});

test('null xValues and yValues stay apart from empty strings', () => {
  const rawSeries = [
    { title: '∅, Sales Revenue', shortTitle: '∅, Revenue', key: '∅,sales.revenue', yValues: [null, 'sales.revenue'] },
    { title: ', Sales Revenue', shortTitle: ', Revenue', key: ',sales.revenue', yValues: ['', 'sales.revenue'] },
  ];
  const base = draw(bar, {
    chartPivot: [row(['Books'], { '∅,sales.revenue': 11, ',sales.revenue': 22 })],
    seriesNames: rawSeries,
  });
  const subset = draw(bar, {
    chartPivot: [row(['Books'], { ',sales.revenue': 5 })],
    seriesNames: [rawSeries[1]],
  });
  const out = highlightDrawing(base, subset);
  assert.ok(out);
  assert.equal(out.option.series[1].data[0].selected, 5);
  assert.equal(out.option.series[0].data[0].selected, 0);
});

test('stacked bars preserve the full geometry of each segment', () => {
  const base = draw(stacked, BASE);
  const subset = draw(stacked, {
    chartPivot: [row(['Books'], { 'Online,sales.revenue': 200, 'Store,sales.revenue': 90 })],
    seriesNames: seriesOf('Online', 'Store'),
  });
  const out = highlightDrawing(base, subset);
  assert.ok(out);
  assert.ok(out.option.series.slice(0, 2).every((s) => s.stack === 'total'));
  assert.equal(out.option.series.length, 2);
  assert.deepEqual(out.option.series.map(s => s.data[0].value), [500, 250]);
  assert.deepEqual(out.option.series.map(s => s.data[0].selected), [200, 90]);
});

test('unsupported drawings answer null', () => {
  const base = draw(bar, BASE);
  const subset = draw(bar, BASE);
  assert.equal(highlightDrawing({ text: 'Nope.' }, subset), null);
  assert.equal(highlightDrawing(base, { text: 'Nope.' }), null);
  assert.equal(highlightDrawing({ view: 'Table', props: {} }, subset), null);
  assert.equal(highlightDrawing(base, { option: { series: [] } }), null);
  assert.equal(highlightDrawing(draw(pie, BASE), subset), null);
  assert.equal(highlightDrawing(base, draw(pie, BASE)), null);
  assert.equal(highlightDrawing(null, subset), null);
  assert.equal(highlightDrawing(base, null), null);
  // An empty filtered result has nothing to highlight.
  assert.equal(highlightDrawing(base, draw(bar, { chartPivot: [], seriesNames: [] })), null);
  // A filtered result whose series match no baseline series.
  assert.equal(highlightDrawing(base, draw(bar, {
    chartPivot: [row(['Books'], { 'Kiosk,sales.revenue': 1 })], seriesNames: seriesOf('Kiosk'),
  })), null);
  // A line over a bar baseline is not the same chart.
  assert.equal(highlightDrawing(base, draw(line, BASE)), null);
});
