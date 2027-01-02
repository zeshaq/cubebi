import { test } from 'node:test';
import assert from 'node:assert/strict';
import { numberTiles } from '../../web/client/src/components/charts/number.js';

function tile(rows, settings, format, dims = []) {
  const shape = { td: { granularity: 'month' }, xKey: 'date', grouped: ['date'], dims,
    measures: ['sales'], measureMeta: () => ({ format }) };
  return numberTiles(rows.map(([date, sales]) => ({ date, sales })), shape, settings,
    'Asia/Dhaka', new Date('2026-05-31T19:00Z'))[0];
}

test('latest month by date, business timezone, last complete month and prior year', () => {
  const rows = [['2026-06-01', 6], ['2025-06-01', 3], ['2026-05-01', 4]];
  assert.equal(tile(rows).period, 'Jun 1, 2026 so far');
  assert.equal(tile(rows).delta, undefined);
  assert.equal(tile(rows, { period: 'complete' }).value, 4);
  assert.equal(tile(rows, { compare: 'year' }).delta, undefined);
  assert.equal(tile(rows, { compare: 'none' }).delta, undefined);
  assert.equal(tile(rows, {}, '', ['region']).series, undefined);
});

test('missing months, masked values and zero denominators never create false changes', () => {
  const gap = tile([['2026-03-01', 10], ['2026-05-01', 12]]);
  assert.deepEqual(gap.series.slice(-3), [10, null, 12]);
  assert.match(gap.note, /Apr 2026/);
  for (const pair of [[null, 1], [0, 1], [1, null]]) {
    assert.equal(tile([['2026-04-01', pair[0]], ['2026-05-01', pair[1]]]).delta, undefined);
  }
});

test('percentage changes use points, including a baseline of zero', () => {
  assert.equal(tile([['2026-04-01', 0], ['2026-05-01', 5]], {}, 'percent').delta, 5);
  assert.equal(tile([['2026-04-01', 0], ['2026-05-01', 0.05]], {}, { value: '.2%' }).delta, 5);
});

test('negative baselines compare by magnitude, not sign', () => {
  assert.equal(tile([['2026-04-01', -10], ['2026-05-01', -5]]).delta, 50);
  assert.equal(tile([['2026-04-01', -10], ['2026-05-01', 5]]).delta, 150);
});

function headline(dates, { rows = [['2026-12-01', 80994], ['2027-01-01', 14300]], settings, maskedMembers } = {}) {
  const td = { dimension: 'orders.date', granularity: 'month', dateRange: 'last 7 days' };
  const shape = { td, xKey: 'date', grouped: ['date'], dims: [], measures: ['sales'], measureMeta: () => ({}) };
  return numberTiles(rows.map(([date, sales]) => ({ date, sales })), shape, settings, 'UTC',
    new Date('2027-01-02T10:00Z'), { timeDimensions: [{ ...td, dateRange: dates }], maskedMembers })[0];
}

test('a seven-day range crossing New Year labels both slices and draws no false decline', () => {
  const dates = ['2026-12-27T00:00:00.000', '2027-01-02T23:59:59.999'];
  const result = headline(dates);
  assert.equal(result.value, 14300);
  assert.equal(result.period, 'Jan 1, 2027 – Jan 2, 2027 so far');
  assert.match(result.note, /Dec 27, 2026 – Dec 31, 2026/);
  assert.equal(result.delta, undefined);
  assert.ok(result.series.every(v => v === null));
  assert.equal(headline(dates, { settings: { period: 'complete' } }).value, null);
  assert.equal(headline(dates, { settings: { compare: 'none' } }).note, undefined);
});

test('outside, absent, zero and unresolved baselines get distinct explanations', () => {
  const rows = [['2026-12-01', 100]];
  assert.match(headline(['2027-01-01', '2027-12-31'], { rows: [['2027-01-01', 100]] }).note, /Dec 2026 is outside/);
  assert.match(headline(['2026-12-04', '2026-12-10'], { rows }).note, /Nov 2026 is outside/);
  assert.match(headline(['2026-11-01', '2026-12-31'], { rows }).note, /No value available for Nov/);
  assert.match(tile([['2026-04-01', 0], ['2026-05-01', 100]]).note, /was zero/);
  assert.match(headline(undefined).note, /dates unavailable/);
});

test('complete months retain changes, including prior year, but a clipped baseline is excluded', () => {
  const rows = [['2025-12-01', 50], ['2026-11-01', 80], ['2026-12-01', 100]];
  const dates = ['2025-12-01', '2026-12-31'];
  assert.equal(headline(dates, { rows }).delta, 25);
  assert.equal(headline(dates, { rows, settings: { compare: 'year' } }).delta, 100);
  assert.equal(headline(['2026-11-05', '2026-12-31'], { rows }).delta, undefined);
  assert.equal(headline(['2026-11-01', '2026-12-15'], { rows, settings: { period: 'complete' } }).value, 80);
});

test('only explicit masking identifies restricted values, and hides history too', () => {
  for (const maskedMembers of [['sales'], [{ member: 'sales' }]]) {
    const hidden = headline(['2026-12-01', '2027-01-02'], { maskedMembers });
    assert.equal(hidden.value, null);
    assert.match(hidden.note, /Restricted/);
    assert.equal(hidden.series, undefined);
    assert.equal(hidden.delta, undefined);
  }
  assert.equal(tile([['2026-05-01', null]]).note, 'Unavailable in this view.');
  assert.equal(tile([['2026-05-01', null]], {}, '', ['region']).note, 'Unavailable in this view.');
  assert.equal(tile([['2026-05-01', 0]]).value, 0);
});
