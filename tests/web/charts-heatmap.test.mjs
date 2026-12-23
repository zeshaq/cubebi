import { test } from 'node:test';
import assert from 'node:assert/strict';
import heatmap from '../../web/client/src/components/charts/types/heatmap.js';
import { describe } from '../../web/client/src/components/charts/shape.js';
import { CHART } from '../../web/client/src/tokens.js';

function sample(values, dimensions = ['v.region', 'v.group']) {
  const query = { measures: ['v.total'], dimensions };
  const resultSet = {
    annotation: () => ({ measures: {} }),
    rawData: () => values.flatMap((column, i) => column.map((value, j) => ({
      'v.region': String(i), 'v.group': '<img>' + j, 'v.total': value,
    }))),
    pivot: () => values.map((column, i) => ({
      xValues: [String(i)], yValuesArray: column.map((value, j) => [['<img>' + j, 'v.total'], value]),
    })),
  };
  return { resultSet, shape: describe(resultSet, query), pal: CHART.light };
}

test('heatmap represents real zero with a fill and missing data with a separate dash', () => {
  const { option } = heatmap.build(sample([[-3, 0], [9, null]]));
  assert.equal(option.visualMap.min, -9);
  assert.equal(option.visualMap.max, 9);
  assert.deepEqual(option.visualMap.inRange.color, CHART.light.diverging);
  assert.ok(option.series[0].data.some((d) => d.value[2] === 0));
  assert.deepEqual(option.series[1].data, [[1, 1]]);
  assert.deepEqual(option.series[1].symbolSize, [6, 2]);
  assert.match(option.tooltip.formatter({ value: [1, 1] }), /&lt;img&gt;1/);
  assert.ok(heatmap.build(sample([[null]])).problem);
  assert.ok(heatmap.build(sample([])).problem);
  for (const dims of [['v.region'], ['v.a', 'v.b', 'v.c']]) assert.ok(heatmap.problem(sample([], dims).shape));
});

test('heatmap preserves row order, limits grid size, and explains the cut', () => {
  const { option, notes } = heatmap.build(sample(Array.from({ length: 61 }, () => Array(41).fill(1))));
  assert.equal(option.series[0].data.length, 60 * 40);
  assert.equal(option.yAxis.data[2], '<img>2');
  assert.equal(notes.length, 1);
});

test('heatmap widens a single repeated value to a neutral fill', () => {
  const { option } = heatmap.build(sample([[4, 4]]));
  assert.equal(option.visualMap.min, 4);
  assert.equal(option.visualMap.max, 5);
  assert.deepEqual(option.visualMap.inRange.color, [CHART.light.ramp[6], CHART.light.ramp[6]]);
  assert.equal(option.series.length, 1);
  assert.deepEqual(option.series[0].data.map((d) => d.value), [[0, 0, 4], [0, 1, 4]]);
});
