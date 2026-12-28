import { test } from 'node:test';
import assert from 'node:assert/strict';
import { switchOptions } from '../../web/client/src/components/dashboard/switchOptions.js';
import { applySwitchers } from '../../web/client/src/components/dashboard/switchQuery.js';
import { rankingQuery } from '../../web/client/src/components/result/plan.js';
import { resultOptions } from '../../web/client/src/components/result/options.js';

const renamed = new Map([
  ['sales.revenue', 'sales.units'],
  ['sales.channel', 'sales.region'],
]);

const fullOptions = () => ({
  series: [
    { id: ['Online', 'sales.revenue'], name: 'Web shop', slot: 1 },
    { id: [null, 'sales.cost'], name: 'Costs' },
  ],
  seriesOrder: [1, 0],
  category: { title: 'Channel' },
  value: { title: 'Revenue', decimals: 0 },
  labels: 'all',
  stack: 'normal',
  referenceLines: [{ value: 100, label: 'Target' }],
  combo: { lines: ['sales.revenue', 'sales.cost'] },
  kpi: { compare: 'previous' },
  table: {
    v: 1,
    columns: [
      { member: 'sales.channel', width: 180 },
      { member: 'sales.revenue', show: 'bar' },
      { member: 'sales.cost' },
    ],
    rules: [
      { member: 'sales.revenue', kind: 'scale' },
      { member: 'sales.cost', kind: 'compare', operator: 'gt', value: 5, tone: 'warn' },
    ],
    freeze: 1,
    pageSize: 50,
    pivot: ['sales.channel'],
    totals: { row: true, column: false, subtotals: 1 },
  },
});

test('Top N follows both bindings even without a chart options section', () => {
  const topN = Object.freeze({ n: 4, by: 'sales.channel', measure: 'sales.revenue', other: true });
  const viz = Object.freeze({ type: 'bar', result: Object.freeze({ topN, compare: 'year' }) });
  const next = switchOptions(viz, renamed);
  assert.deepEqual(next, { type: 'bar', result: { compare: 'year',
    topN: { ...topN, by: 'sales.region', measure: 'sales.units' } } });
  assert.equal(switchOptions(next, renamed), next);
});

test('successive choices and reset derive ranking, query and display from the saved report', () => {
  const measures = ['sales.revenue', 'sales.units', 'sales.profit'];
  const cubes = [{ measures: measures.map(name => ({ name })) }];
  const widget = { id: 'metric', type: 'field-switcher', members: measures, default: 'sales.units' };
  const query = { measures: ['sales.revenue'], dimensions: ['sales.channel'], order: { 'sales.revenue': 'desc' } };
  const viz = { type: 'combo', options: fullOptions(), result: {
    topN: { n: 5, by: 'sales.channel', measure: 'sales.revenue', other: false },
  } };
  const before = structuredClone({ query, viz });
  for (const choice of ['sales.units', 'sales.profit', 'sales.units', null]) {
    const expected = choice ?? 'sales.revenue';
    const out = applySwitchers(query, 'tile-1', [widget], new Map([['metric', choice]]), cubes, undefined, viz);
    const effective = switchOptions(viz, out.renamed);
    const rank = rankingQuery(out.query, resultOptions(effective).topN);
    assert.deepEqual(out.query.order, { [expected]: 'desc' });
    assert.deepEqual(rank.measures, [expected]);
    assert.deepEqual(rank.order, [[expected, 'desc'], ['sales.channel', 'asc']]);
    assert.equal(rank.filters[0].member, expected);
    assert.equal(effective.options.combo.lines[0], expected);
    assert.equal(effective.options.series[0].id.at(-1), expected);
    if (!choice) assert.equal(effective, viz);
  }
  assert.deepEqual({ query, viz }, before);
});

test('retargets table columns, pivot and rules, keeping other fields', () => {
  const options = fullOptions();
  const result = switchOptions(options, renamed);
  assert.notEqual(result, options);
  assert.deepEqual(result.table.columns, [
    { member: 'sales.region', width: 180 },
    { member: 'sales.units', show: 'bar' },
    { member: 'sales.cost' },
  ]);
  assert.deepEqual(result.table.pivot, ['sales.region']);
  assert.deepEqual(result.table.rules, [
    { member: 'sales.units', kind: 'scale' },
    { member: 'sales.cost', kind: 'compare', operator: 'gt', value: 5, tone: 'warn' },
  ]);
  assert.equal(result.table.v, 1);
  assert.equal(result.table.freeze, 1);
  assert.equal(result.table.pageSize, 50);
  assert.deepEqual(result.table.totals, { row: true, column: false, subtotals: 1 });
  assert.equal(result.table.rules[1], options.table.rules[1]);
  assert.equal(result.table.columns[2], options.table.columns[2]);
  assert.notEqual(result.table, options.table);
});

test('retargets only the measure, the last element, of a chart series id', () => {
  const options = fullOptions();
  const result = switchOptions(options, renamed);
  assert.deepEqual(result.series, [
    { id: ['Online', 'sales.units'], name: 'Web shop', slot: 1 },
    { id: [null, 'sales.cost'], name: 'Costs' },
  ]);
  assert.equal(result.series[1], options.series[1]);
  assert.equal(result.seriesOrder, options.seriesOrder);
  assert.equal(result.category, options.category);
  assert.equal(result.value, options.value);
  assert.equal(result.kpi, options.kpi);
});

test('a dimension value that looks like a member is not retargeted', () => {
  const options = { series: [{ id: ['sales.revenue', 'sales.revenue'], name: 'x' }, { id: ['sales.revenue'], name: 'y' }] };
  assert.deepEqual(switchOptions(options, renamed).series, [
    { id: ['sales.revenue', 'sales.units'], name: 'x' },
    { id: ['sales.units'], name: 'y' },
  ]);
});

test('retargets combo lines and leaves the rest of the options alone', () => {
  const options = fullOptions();
  const result = switchOptions(options, renamed);
  assert.deepEqual(result.combo, { lines: ['sales.units', 'sales.cost'] });
  assert.equal(result.labels, 'all');
  assert.equal(result.stack, 'normal');
  assert.equal(result.referenceLines, options.referenceLines);
});

test('no change returns the same object', () => {
  const options = fullOptions();
  assert.equal(switchOptions(options, new Map()), options);
  assert.equal(switchOptions(options, new Map([['sales.cost', 'sales.cost']])), options);
  assert.equal(switchOptions(options, new Map([['sales.missing', 'sales.units']])), options);
  assert.equal(switchOptions(options, new Map([['sales.revenue', '']])), options);
  assert.equal(switchOptions(options, new Map([['sales.revenue', 42]])), options);
  assert.equal(switchOptions(options, null), options);
  assert.equal(switchOptions(options, undefined), options);
  assert.equal(switchOptions(options, 'sales.revenue'), options);
  const empty = {};
  assert.equal(switchOptions(empty, renamed), empty);
  assert.equal(switchOptions(null, renamed), null);
  assert.equal(switchOptions(undefined, renamed), undefined);
  assert.equal(switchOptions('options', renamed), 'options');
  assert.equal(switchOptions([], renamed).length, 0);
});

test('untouched sections keep their identity when another section changes', () => {
  const options = { combo: { lines: ['sales.revenue'] }, table: { v: 1, pivot: ['sales.cost'] } };
  const result = switchOptions(options, renamed);
  assert.deepEqual(result.combo, { lines: ['sales.units'] });
  assert.equal(result.table, options.table);
  assert.notEqual(result, options);
});

test('never mutates the input, including when it is frozen', () => {
  const options = fullOptions();
  const before = structuredClone(options);
  const result = switchOptions(options, renamed);
  assert.deepEqual(options, before);
  result.table.columns[0].member = 'mutated';
  result.series[0].id[1] = 'mutated';
  assert.deepEqual(options, before);

  const deepFreeze = (value) => {
    if (value && typeof value === 'object') {
      Object.values(value).forEach(deepFreeze);
      Object.freeze(value);
    }
    return value;
  };
  const frozen = deepFreeze(fullOptions());
  assert.deepEqual(switchOptions(frozen, renamed).table.pivot, ['sales.region']);
});

test('renames are single-step and duplicates are kept for the readers to settle', () => {
  const options = { table: { columns: [{ member: 'a.x' }, { member: 'a.y' }] } };
  const result = switchOptions(options, new Map([['a.x', 'a.y'], ['a.y', 'a.z']]));
  assert.deepEqual(result.table.columns, [{ member: 'a.y' }, { member: 'a.z' }]);
  const dup = switchOptions(options, new Map([['a.x', 'a.y']]));
  assert.deepEqual(dup.table.columns, [{ member: 'a.y' }, { member: 'a.y' }]);
});

test('malformed sections are left as they are', () => {
  const options = {
    series: 'nope',
    combo: { lines: 'sales.revenue' },
    table: { columns: [null, 42, { member: 7 }, { member: 'sales.revenue' }], pivot: 'sales.channel', rules: [null] },
  };
  const result = switchOptions(options, renamed);
  assert.equal(result.series, 'nope');
  assert.equal(result.combo, options.combo);
  assert.deepEqual(result.table.columns, [null, 42, { member: 7 }, { member: 'sales.units' }]);
  assert.equal(result.table.pivot, 'sales.channel');
  assert.equal(result.table.rules, options.table.rules);
});

test('accepts a plain object rename table as well as a Map', () => {
  const options = { table: { pivot: ['sales.channel'] } };
  assert.deepEqual(switchOptions(options, { 'sales.channel': 'sales.region' }).table.pivot, ['sales.region']);
  assert.equal(switchOptions(options, {}), options);
});

test('a default table without an explicit type rebinds its columns and ranking together', () => {
  const viz = { options: { table: { columns: [{ member: 'sales.revenue' }] } },
    result: { topN: { measure: 'sales.revenue', by: 'sales.channel', n: 3, other: false } } };
  const next = switchOptions(viz, renamed);
  assert.equal(next.options.table.columns[0].member, 'sales.units');
  assert.equal(next.result.topN.measure, 'sales.units');
  assert.equal(next.result.topN.by, 'sales.region');
  assert.equal(viz.result.topN.measure, 'sales.revenue');
});
