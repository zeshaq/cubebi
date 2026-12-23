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
  assert.equal(tile(rows).period, 'Jun 2026 so far');
  assert.equal(tile(rows).delta, 50);
  assert.equal(tile(rows, { period: 'complete' }).value, 4);
  assert.equal(tile(rows, { compare: 'year' }).delta, 100);
  assert.equal(tile(rows, { compare: 'none' }).delta, undefined);
  assert.equal(tile(rows, {}, '', ['region']).series, undefined);
});

test('missing months, masked values and zero denominators never create false changes', () => {
  const gap = tile([['2026-04-01', 10], ['2026-06-01', 12]]);
  assert.deepEqual(gap.series.slice(-3), [10, null, 12]);
  assert.match(gap.note, /May 2026/);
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
