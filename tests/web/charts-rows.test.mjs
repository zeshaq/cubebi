// The rows a chart draws (plan 2.6 package 1, S3 rule 9; ADR 0053): pivotRows on recorded answers of the real Cube client
// (fixtures/charts/, see charts-registry.test.mjs). A value that is not there is not zero: a null that Cube sent stays null;
// a row, or a measure's key in its row, that is absent is null too, except on a grouped time axis for a measure whose
// annotation says `adds: true`, where it is 0.
// Node's built-in test runner, no dependency: node --test 'tests/web/*.test.mjs'

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';

const { describe, pivotRows } = await import(new URL('../../web/client/src/components/charts/shape.js', import.meta.url).href);
const folder = new URL('fixtures/charts/', import.meta.url);
const readJson = (name) => JSON.parse(readFileSync(new URL(`${name}.json`, folder), 'utf8'));

/** pivotRows of a recorded answer, with `adds` in every measure's annotation (left out when undefined). */
function rowsOf(r, adds) {
  const measures = Object.fromEntries(Object.entries(r.annotation.measures).map(([k, m]) => [k, adds === undefined ? m : { ...m, adds }]));
  const forbidden = (name) => () => { throw new Error(`${name} turns a missing value into 0`); };
  const resultSet = {
    annotation: () => ({ ...r.annotation, measures }),
    rawData: () => r.rawData,
    pivot: ({ fillWithValue, ...config }) => {
      assert.deepEqual(config, r.pivotConfig, 'the pivot asked for');
      if (!Number.isNaN(fillWithValue)) return r.pivot;
      return r.pivotNaN.map((p) => ({ ...p, yValuesArray: p.yValuesArray.map(([y, v]) => [y, v === 'NaN' ? NaN : v]) }));
    },
    chartPivot: forbidden('chartPivot'), tablePivot: forbidden('tablePivot'),
  };
  return pivotRows(resultSet, describe(resultSet, r.query));
}
const data = (rows) => Object.fromEntries(rows.series.map((s) => [s.name, s.data]));

test('a null that Cube sent is null on a time axis and on another one, whatever adds says, and sent says so', () => {
  for (const adds of [undefined, false, true]) {
    const time = rowsOf(readJson('sent-null'), adds);
    assert.deepEqual(data(time), { 'Gross margin': [40, null, 90], Revenue: [100, 200, 300] });
    assert.equal(time.sent(1, 0), true);
    const other = rowsOf(readJson('null'), adds);
    assert.deepEqual(data(other), { Revenue: [5200, null, 1800] });
    assert.equal(other.sent(1, 0), true);
  }
});

test('an absent period is 0 only with adds: true, and sent says that it is absent', () => {
  const r = readJson('absent-period');
  assert.deepEqual(data(rowsOf(r, true)), { Revenue: [100, 0, 300, 400] });
  assert.deepEqual(data(rowsOf(r, false)), { Revenue: [100, null, 300, 400] });
  assert.deepEqual(data(rowsOf(r)), { Revenue: [100, null, 300, 400] });
  for (const adds of [undefined, false, true]) assert.deepEqual([0, 1, 2, 3].map((i) => rowsOf(r, adds).sent(i, 0)), [true, false, true, true]);
});

test('a pair without a row on an axis that is no time axis is null, also with adds: true', () => {
  for (const adds of [undefined, false, true]) {
    const rows = rowsOf(readJson('absent-pair'), adds);
    assert.deepEqual(data(rows), { Online: [500, 900], Store: [250, null] });
    assert.deepEqual([rows.sent(1, 0), rows.sent(1, 1)], [true, false]);
  }
});

test('a row that lacks the measure\'s key is absent for that measure, like no row at all', () => {
  const r = readJson('missing-key');
  assert.deepEqual(data(rowsOf(r, true)), { Revenue: [100, 0, 300], 'Units sold': [4, 6, 9] });
  for (const adds of [undefined, false]) assert.deepEqual(data(rowsOf(r, adds)), { Revenue: [100, null, 300], 'Units sold': [4, 6, 9] });
  for (const adds of [undefined, false, true]) {
    assert.deepEqual([rowsOf(r, adds).sent(1, 0), rowsOf(r, adds).sent(1, 1)], [false, true]);
    const other = rowsOf(readJson('missing-key-category'), adds);
    assert.deepEqual(data(other), { Revenue: [100, null], 'Units sold': [4, 6] });
    assert.deepEqual([other.sent(1, 0), other.sent(1, 1)], [false, true]);
  }
});

test('on a time axis with a series dimension, the month that one series lacks follows the rule for that series only', () => {
  const r = readJson('series-lacks-month');
  assert.deepEqual(data(rowsOf(r, true)), { Online: [100, 200, 300], Store: [10, 0, 30] });
  for (const adds of [undefined, false]) assert.deepEqual(data(rowsOf(r, adds)), { Online: [100, 200, 300], Store: [10, null, 30] });
  for (const adds of [undefined, false, true]) assert.deepEqual([rowsOf(r, adds).sent(1, 0), rowsOf(r, adds).sent(1, 1)], [true, false]);
});

test('adds counts per measure', () => {
  const r = readJson('missing-key');
  const annotation = structuredClone(r.annotation);
  annotation.measures['sales.units'].adds = true;
  assert.deepEqual(data(rowsOf({ ...r, annotation })), { Revenue: [100, null, 300], 'Units sold': [4, 6, 9] });
});

test('every other recorded answer: today\'s categories, series, order and numbers', () => {
  const names = readdirSync(folder).filter((f) => f !== 'palettes.json').map((f) => f.replace(/\.json$/, ''));
  for (const name of names) {
    const r = readJson(name);
    const rows = rowsOf(r);
    const bar = r.drawn.light.bar.option;
    assert.deepEqual(rows.categories.map((c) => c.label), bar.xAxis.data, `${name}: the categories`);
    assert.deepEqual(rows.categories.map((c) => c.values), r.chartPivot.map((p) => p.xValues), `${name}: their raw values`);
    assert.deepEqual(rows.series.slice(0, 8).map((s) => s.name), bar.series.map((s) => s.name), `${name}: the series`);
    assert.equal(rows.series.length, r.seriesNames.length, `${name}: all series, not only those with a colour`);
    rows.series.slice(0, 8).forEach((s, i) => s.data.forEach((v, c) => {
      if (v !== null) assert.equal(v, bar.series[i].data[c], `${name}: ${s.name}, ${c}`);
      else assert.equal(bar.series[i].data[c], 0, `${name}: ${s.name}, ${c}: only a made-up zero may go`);
    }));
  }
});

test('two grouped times, the raw key of the ungrouped time, texts and empty answers', () => {
  // The client puts the second grouped time on the category axis too, so a row is found by both.
  const query = { measures: ['a.n'], timeDimensions: [{ dimension: 'a.x', granularity: 'month' }, { dimension: 'a.y', granularity: 'year' }] };
  const annotation = { measures: { 'a.n': { shortTitle: 'N' } }, dimensions: {} };
  const month = '2026-01-01T00:00:00.000';
  const pivoted = (value) => [{ xValues: [month, month], yValuesArray: [[['a.n'], value]] }];
  const rows = (rawData, value) => {
    const resultSet = { annotation: () => annotation, rawData: () => rawData, pivot: () => pivoted(value) };
    return pivotRows(resultSet, describe(resultSet, query));
  };
  const sentNull = rows([{ 'a.x.month': month, 'a.y.year': month, 'a.n': null }], NaN);
  assert.deepEqual([sentNull.series[0].data, sentNull.sent(0, 0)], [[null], true]);
  // An answer may name a grouped time by its dimension alone; the client reads that too.
  assert.equal(rows([{ 'a.x': month, 'a.y': month, 'a.n': null }], NaN).sent(0, 0), true);
  for (const [value, wanted] of [['12.5', 12.5], ['abc', null], ['', null], ['Infinity', null], [0, 0], ['0', 0], [true, null]]) {
    assert.deepEqual(rows([{ 'a.x.month': month, 'a.y.year': month, 'a.n': value }], value).series[0].data, [wanted], String(value));
  }
  const nothing = { annotation: () => annotation, rawData: () => [], pivot: () => [] };
  const empty = pivotRows(nothing, describe(nothing, query));
  assert.deepEqual([empty.categories, empty.series], [[], []]);
});

test('an absent period on two grouped times is 0 only with adds: true', () => {
  const query = { measures: ['a.n'], timeDimensions: [{ dimension: 'a.x', granularity: 'month' }, { dimension: 'a.y', granularity: 'year' }] };
  const month = '2026-01-01T00:00:00.000';
  const absent = (adds) => {
    const rs = { annotation: () => ({ measures: { 'a.n': { shortTitle: 'N', adds } }, dimensions: {} }), rawData: () => [], pivot: () => [{ xValues: [month, month], yValuesArray: [[['a.n'], NaN]] }] }; return pivotRows(rs, describe(rs, query)); };
  assert.deepEqual([absent(true).series[0].data, absent(true).sent(0, 0)], [[0], false]);
  assert.deepEqual([absent(false).series[0].data, absent(false).sent(0, 0)], [[null], false]);
});
