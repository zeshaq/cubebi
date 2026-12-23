import { test } from 'node:test';
import assert from 'node:assert/strict';
import combo, { comboLines } from '../../web/client/src/components/charts/types/combo.js';
import funnel from '../../web/client/src/components/charts/types/funnel.js';
import { describe } from '../../web/client/src/components/charts/shape.js';
import { CHART } from '../../web/client/src/tokens.js';

const measures = ['v.total', 'v.paid', 'v.closed'];
function sample(data, names = measures, dimensions = ['v.stage'], meta = {}) {
  const query = { measures: names, dimensions };
  const resultSet = {
    annotation: () => ({ measures: meta }),
    rawData: () => data,
    pivot: () => data.map((row) => ({
      xValues: [row['v.stage']], yValuesArray: names.map((m) => [[m], row[m]]),
    })),
  };
  return { resultSet, shape: describe(resultSet, query), pal: CHART.light };
}

test('combo preserves a column and a line across query edits', () => {
  for (const lines of [undefined, [], measures, 'v.paid', ['missing']]) {
    assert.deepEqual(comboLines(measures, { combo: { lines } }), ['v.closed']);
  }
  assert.deepEqual(comboLines(measures, { combo: { lines: ['missing', 'v.paid', 'v.paid'] } }), ['v.paid']);
  const data = sample([{ 'v.stage': 'New', 'v.total': '-2', 'v.paid': '0', 'v.closed': null }]);
  const { option } = combo.build(data);
  assert.equal(option.yAxis.type, 'value');
  assert.deepEqual(option.series.map((s) => [s.name, s.type, s.data[0]]), [
    ['v.closed', 'line', null], ['v.paid', 'bar', 0], ['v.total', 'bar', -2],
  ]);
  assert.ok(combo.build(sample([])).problem);
  assert.ok(combo.problem(sample([], Array(9).fill('v.total')).shape));
  assert.ok(combo.problem(sample([], measures, ['v.stage', 'v.region']).shape));
});

test('a shared scale refuses different units or different currencies', () => {
  const usd = { format: 'currency' };
  for (const other of [{}, { ...usd, currency: 'EUR' }]) {
    const meta = { 'v.total': usd, 'v.paid': other };
    for (const type of [combo, funnel]) {
      const { shape } = sample([], measures.slice(0, 2), type === combo ? ['v.stage'] : [], meta);
      assert.ok(type.problem(shape));
    }
  }
});

test('funnel keeps stage order, skips invalid percentages and escapes labels', () => {
  const rows = [0, 8, 10, null].map((v, i) => ({ 'v.stage': '<img onerror>' + i, 'v.total': v }));
  const { option } = funnel.build(sample(rows, ['v.total']));
  assert.deepEqual(option.series[1].data.map((s) => s.value), [0, 8, 10, null]);
  const tooltip = (dataIndex) => option.tooltip.formatter({ dataIndex });
  assert.doesNotMatch(tooltip(1), /%|Infinity|<img/);
  assert.match(tooltip(2), /125.0%/);
  assert.match(tooltip(2), /&lt;img onerror&gt;/);
  assert.ok(funnel.build(sample([{ 'v.total': -1 }], ['v.total'])).problem);
  assert.ok(funnel.build(sample([{ 'v.total': null }], ['v.total'])).problem);
  const long = funnel.build(sample(Array(21).fill(rows[1]), ['v.total']));
  assert.equal(long.option.series[1].data.length, 20);
  assert.equal(long.notes.length, 1);
  const total = funnel.build(sample([{ 'v.total': 5, 'v.paid': 3, 'v.closed': 1 }], measures, []));
  assert.deepEqual(total.option.series[1].data.map((s) => s.value), [5, 3, 1]);
});

test('funnel labels empty and missing stage values', () => {
  const rows = [{ 'v.stage': '', 'v.total': 5 }, { 'v.stage': null, 'v.total': 3 }];
  const { option } = funnel.build(sample(rows, ['v.total']));
  assert.deepEqual(option.yAxis[0].data, ['[Empty string]', '∅']);
  assert.deepEqual(option.series[1].data.map((s) => s.value), [5, 3]);
});
