import { test } from 'node:test';
import assert from 'node:assert/strict';

const { cleanStyle, seriesId } = await import(new URL('../../web/client/src/components/charts/options.js', import.meta.url).href);

test('keeps valid styling, drops combo, kpi and unknown keys', () => {
  assert.deepEqual(cleanStyle({
    series: [{ id: ['Online', 'sales.revenue'], name: 'Web shop', slot: 1, extra: 1 }],
    category: { title: 'Month', extra: 1 },
    value: { title: 'Revenue', min: 0, max: 500000, decimals: 0, short: true },
    stack: 'percent',
    referenceLines: [{ value: 100000, label: 'Target' }],
    labels: 'all',
    combo: { lines: ['x'] },
    kpi: { compare: 'previous' },
    other: 1,
  }), {
    series: [{ id: ['Online', 'sales.revenue'], name: 'Web shop', slot: 1 }],
    category: { title: 'Month' },
    value: { title: 'Revenue', min: 0, max: 500000, decimals: 0, short: true },
    stack: 'percent',
    referenceLines: [{ value: 100000, label: 'Target' }],
    labels: 'all',
  });
});

test('malformed JSON and non-objects give {} without throwing', () => {
  for (const bad of ['{nope', '', null, undefined, 42, true, [], '[]', '"x"']) {
    assert.deepEqual(cleanStyle(bad), {});
  }
  assert.deepEqual(cleanStyle('{"labels":"none"}'), { labels: 'none' });
});

test('series: duplicates, bad ids, names and slots drop; first wins; cap 100', () => {
  assert.deepEqual(cleanStyle({ series: [
    { id: ['Online', 'm'], name: 'Web', slot: 1 },
    { id: ['Online', 'm'], name: 'Again', slot: 2 },
    { id: [2026, 'm'], name: 'Number id' },
    { id: [], name: 'Empty' },
    { id: ['a'], name: '' },
    { id: ['b'], name: 'Bad slot', slot: 9 },
    { id: ['c'], name: 'No slot' },
    { id: [null, 'm'], name: 'Null dim' },
  ] }), { series: [
    { id: ['Online', 'm'], name: 'Web', slot: 1 },
    { id: ['c'], name: 'No slot' },
    { id: [null, 'm'], name: 'Null dim' },
  ] });
  const many = Array.from({ length: 105 }, (_, i) => ({ id: [`s${i}`, 'm'], name: `S${i}` }));
  assert.equal(cleanStyle({ series: many }).series.length, 100);
});

test('value: min/max pair, decimals and short are validated sparsely', () => {
  assert.deepEqual(cleanStyle({ value: { title: 'V', min: 10, max: 10, decimals: 5, short: 'yes' } }), { value: { title: 'V' } });
  assert.deepEqual(cleanStyle({ value: { min: 0, decimals: 4, short: false } }), { value: { min: 0, decimals: 4, short: false } });
  assert.deepEqual(cleanStyle({ value: { min: '0', max: 5 } }), {});
  assert.deepEqual(cleanStyle({ category: { title: '' } }), {});
});

test('labels, stack and referenceLines accept only allowed values, capped at 5', () => {
  assert.deepEqual(cleanStyle({ labels: 'some', stack: 'weird' }), {});
  assert.deepEqual(cleanStyle({ labels: 'auto', stack: 'none' }), { labels: 'auto', stack: 'none' });
  const lines = Array.from({ length: 7 }, (_, i) => ({ value: i, label: `L${i}` }));
  lines.push({ value: Infinity, label: 'bad' }, { value: 1, label: 'x'.repeat(61) });
  assert.deepEqual(cleanStyle({ referenceLines: lines }).referenceLines, lines.slice(0, 5));
});

test('seriesOrder must be a unique permutation of 0..n-1 within 0..7', () => {
  assert.deepEqual(cleanStyle({ seriesOrder: [2, 0, 1] }), { seriesOrder: [2, 0, 1] });
  assert.deepEqual(cleanStyle({ seriesOrder: [0, 1, 2, 3, 4, 5, 6, 7] }), { seriesOrder: [0, 1, 2, 3, 4, 5, 6, 7] });
  for (const bad of [[0, 2], [0, 0], [0, 8], [1.5, 0], [0, '1'], [], 'x']) {
    assert.deepEqual(cleanStyle({ seriesOrder: bad }), {});
  }
});

test('seriesId converts each value with String, keeping null', () => {
  assert.deepEqual(seriesId(['Online', 'sales.revenue']), ['Online', 'sales.revenue']);
  assert.deepEqual(seriesId([2026, true, null, 'x']), ['2026', 'true', null, 'x']);
  assert.deepEqual(seriesId(null), []);
  assert.deepEqual(seriesId('m'), []);
});
