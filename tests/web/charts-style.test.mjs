import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CHART } from '../../web/client/src/tokens.js';
import { describe } from '../../web/client/src/components/charts/shape.js';
import { whatToDraw } from '../../web/client/src/components/charts/registryRules.js';
import { markOfPoint } from '../../web/client/src/components/interaction/marks.js';
import stacked from '../../web/client/src/components/charts/types/stacked.js';
import area from '../../web/client/src/components/charts/types/area.js';
import combo from '../../web/client/src/components/charts/types/combo.js';
import line from '../../web/client/src/components/charts/types/line.js';

function draw(type, options, amounts = [1, 3]) {
  const measures = amounts.map((_, i) => 'v.m' + i);
  const query = { measures, dimensions: ['v.city'] };
  const row = Object.fromEntries(measures.map((key, i) => [key, amounts[i]]));
  const resultSet = {
    seriesNames: () => measures.map(key => ({ key, yValues: [key] })),
    chartPivot: () => [{ ...row, xValues: ['Dhaka'], x: 'Dhaka' }],
    annotation: () => ({ measures: {} }),
    rawData: () => [{ ...row, 'v.city': 'Dhaka' }],
    pivot: () => [{ xValues: ['Dhaka'], yValuesArray: measures.map(key => [[key], row[key] ?? NaN]) }],
  };
  return whatToDraw({ type, options, resultSet, query, shape: describe(resultSet, query), pal: CHART.light });
}

const order = { seriesOrder: [1, 0], series: [{ id: ['v.m1'], name: '<b>Renamed</b>', slot: 2 }] };

test('display order, labels and the original identity of a clicked mark stay together', () => {
  const chart = draw(stacked, { ...order, stack: 'percent', labels: 'all' });
  const [first, second] = chart.option.series;
  assert.deepEqual([first.name, first.data, second.data], ['<b>Renamed</b>', [75], [25]]);
  assert.equal(first.label.show, true);
  assert.match(first.label.formatter({ value: 75 }), /%/);
  assert.equal(chart.option.yAxis.max, 100);
  assert.deepEqual(markOfPoint(chart.points, 0, 0), {
    view: 'v', measure: 'v.m1', value: 3, parts: [{ member: 'v.city', value: 'Dhaka', grain: null }],
  });
  const html = chart.option.tooltip.formatter({ seriesIndex: 0, dataIndex: 0, seriesName: first.name, value: 75 });
  assert.match(html, /75[^%]*% · 3/);
  assert.doesNotMatch(html, /<b>Renamed/);
});

test('shares use every series, including ones beyond the palette limit', () => {
  const chart = draw(area, { stack: 'percent' }, Array(10).fill(1));
  assert.equal(chart.option.series.length, 8);
  assert.equal(chart.option.series[0].data[0], 10);
  assert.ok(chart.notes.length > 0);
});

test('a missing value prevents a share but still leaves a gap', () => {
  const chart = draw(stacked, { stack: 'percent' }, [null, 2]);
  assert.deepEqual(chart.option.series.map(s => s.data), [[null], [2]]);
  assert.ok(chart.notes.length > 0);
  assert.notEqual(chart.option.yAxis.max, 100);
});

test('turn off stacking and data labels or turn stacking on for an area', () => {
  assert.equal(draw(stacked, { stack: 'none' }).option.series[0].stack, undefined);
  assert.equal(draw(area, { stack: 'normal' }).option.series[0].stack, 'total');
  const one = draw(line, { labels: 'none', stack: 'percent' }, [11]).option.series[0];
  assert.equal(one.endLabel.show, false);
  assert.equal(one.stack, undefined);
  assert.deepEqual(one.data, [11]);
});

test('combo series styles move with their measures and stale order entries disappear', () => {
  const chart = draw(combo, { ...order, combo: { lines: ['v.m1'] } });
  assert.deepEqual(chart.option.series.map(s => [s.name, s.type]), [['<b>Renamed</b>', 'line'], ['v.m0', 'bar']]);
  const single = draw(line, order, [1]).option.series;
  assert.deepEqual(single.map(s => s.name), ['v.m0']);
});

test('a renamed series keeps its color after its display position changes', () => {
  const { option } = draw(stacked, order);
  assert.deepEqual(option.color, [CHART.light.series[1], CHART.light.series[0]]);
  const duplicate = draw(stacked, { series: [{ id: ['v.m1'], name: 'v.m0', slot: 1 }] });
  assert.deepEqual(duplicate.option.series.map(s => s.name), ['v.m0', 'v.m0 (2)']);
  assert.equal(new Set(duplicate.option.color).size, 2);
});
