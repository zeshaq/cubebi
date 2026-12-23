import { test } from 'node:test';
import assert from 'node:assert/strict';

const MODULE = new URL('../../web/client/src/components/result/periods.js', import.meta.url).href;
const { earlierRange } = await import(MODULE);

const range = (args) => earlierRange(args);

test('previous: a whole quarter moves by three months, ended', () => {
  assert.deepEqual(
    range({ stored: 'this quarter', resolved: ['2026-10-01', '2026-12-31'], granularity: 'month', compare: 'previous', today: '2026-12-31' }),
    { from: '2026-07-01', to: '2026-09-30', upTo: null },
  );
});

test('previous: this quarter on 22 December is capped to 22 September', () => {
  assert.deepEqual(
    range({ stored: 'this quarter', resolved: ['2026-10-01', '2026-12-31'], granularity: 'month', compare: 'previous', today: '2026-12-22' }),
    { from: '2026-07-01', to: '2026-09-22', upTo: '2026-12-22' },
  );
});

test('previous: this month on the 22nd is capped to the 22nd of last month', () => {
  assert.deepEqual(
    range({ stored: 'this month', resolved: ['2026-12-01', '2026-12-31'], granularity: 'day', compare: 'previous', today: '2026-12-22' }),
    { from: '2026-11-01', to: '2026-11-22', upTo: '2026-12-22' },
  );
});

test('previous: whole months keep the leap day, forward and back', () => {
  assert.deepEqual(
    range({ resolved: ['2028-02-01', '2028-02-29'], granularity: 'month', compare: 'previous', today: '2028-02-29' }),
    { from: '2028-01-01', to: '2028-01-31', upTo: null },
  );
  assert.deepEqual(
    range({ resolved: ['2029-02-01', '2029-02-28'], granularity: 'month', compare: 'previous', today: '2029-02-28' }),
    { from: '2029-01-01', to: '2029-01-31', upTo: null },
  );
  assert.deepEqual(
    range({ resolved: ['2028-03-01', '2028-03-31'], granularity: 'month', compare: 'previous', today: '2028-03-31' }),
    { from: '2028-02-01', to: '2028-02-29', upTo: null },
  );
});

test('previous: last 30 days moves by its length in days', () => {
  assert.deepEqual(
    range({ stored: 'last 30 days', resolved: ['2026-11-02', '2026-12-01'], granularity: 'day', compare: 'previous', today: '2026-12-01' }),
    { from: '2026-10-03', to: '2026-11-01', upTo: null },
  );
});

test('previous: stored words naming days beat a whole-month resolved range', () => {
  assert.deepEqual(
    range({ stored: 'last 30 days', resolved: ['2026-11-01', '2026-11-30'], granularity: 'day', compare: 'previous', today: '2026-11-30' }),
    { from: '2026-10-02', to: '2026-10-31', upTo: null },
  );
});

test('previous: a custom month moves by a month and caps at today', () => {
  assert.deepEqual(
    range({ stored: ['2026-12-01', '2026-12-31'], resolved: ['2026-12-01', '2026-12-31'], granularity: 'day', compare: 'previous', today: '2026-12-22' }),
    { from: '2026-11-01', to: '2026-11-22', upTo: '2026-12-22' },
  );
});

test('previous: a week moves by seven days, Monday to Sunday', () => {
  assert.deepEqual(
    range({ resolved: ['2026-11-30', '2026-12-06'], granularity: 'week', compare: 'previous', today: '2026-12-06' }),
    { from: '2026-11-23', to: '2026-11-29', upTo: null },
  );
});

test('previous: Cube timestamps resolve to whole days', () => {
  assert.deepEqual(
    range({ stored: 'this quarter', resolved: ['2026-10-01T00:00:00.000', '2026-12-31T23:59:59.999'], granularity: 'month', compare: 'previous', today: '2026-12-31T00:00:00.000' }),
    { from: '2026-07-01', to: '2026-09-30', upTo: null },
  );
});

test('year: the same dates a year earlier', () => {
  assert.deepEqual(
    range({ resolved: ['2026-12-01', '2026-12-31'], granularity: 'day', compare: 'year', today: '2026-12-31' }),
    { from: '2025-12-01', to: '2025-12-31', upTo: null },
  );
  assert.deepEqual(
    range({ stored: 'last 30 days', resolved: ['2026-11-02', '2026-12-01'], granularity: 'day', compare: 'year', today: '2026-12-01' }),
    { from: '2025-11-02', to: '2025-12-01', upTo: null },
  );
});

test('year: a whole month stays whole, so February 2029 meets all of February 2028', () => {
  assert.deepEqual(
    range({ resolved: ['2029-02-01', '2029-02-28'], granularity: 'month', compare: 'year', today: '2029-02-28' }),
    { from: '2028-02-01', to: '2028-02-29', upTo: null },
  );
  assert.deepEqual(
    range({ resolved: ['2026-10-01', '2026-12-31'], granularity: 'month', compare: 'year', today: '2026-12-31' }),
    { from: '2025-10-01', to: '2025-12-31', upTo: null },
  );
});

test('year: 29 February by day becomes 28 February', () => {
  assert.deepEqual(
    range({ resolved: ['2028-02-29', '2028-02-29'], granularity: 'day', compare: 'year', today: '2028-02-29' }),
    { from: '2027-02-28', to: '2027-02-28', upTo: null },
  );
});

test('year: a partial February caps at today a year earlier', () => {
  assert.deepEqual(
    range({ resolved: ['2029-02-01', '2029-02-28'], granularity: 'month', compare: 'year', today: '2029-02-15' }),
    { from: '2028-02-01', to: '2028-02-15', upTo: '2029-02-15' },
  );
});

test('year: grouped by week goes 364 days earlier, keeping Monday on Monday', () => {
  assert.deepEqual(
    range({ resolved: ['2026-11-30', '2026-12-06'], granularity: 'week', compare: 'year', today: '2026-12-06' }),
    { from: '2025-12-01', to: '2025-12-07', upTo: null },
  );
  assert.deepEqual(
    range({ resolved: ['2026-11-30', '2026-12-06'], granularity: 'week', compare: 'year', today: '2026-12-03' }),
    { from: '2025-12-01', to: '2025-12-04', upTo: '2026-12-03' },
  );
});

test('year: stored words naming weeks go 364 days earlier even by day', () => {
  assert.deepEqual(
    range({ stored: 'last 2 weeks', resolved: ['2026-11-30', '2026-12-13'], granularity: 'day', compare: 'year', today: '2026-12-13' }),
    { from: '2025-12-01', to: '2025-12-14', upTo: null },
  );
});

test('year: a partial range caps at today a year earlier', () => {
  assert.deepEqual(
    range({ resolved: ['2026-11-15', '2026-12-31'], granularity: 'day', compare: 'year', today: '2026-12-22' }),
    { from: '2025-11-15', to: '2025-12-22', upTo: '2026-12-22' },
  );
});

test('refused: future, sub-day, malformed, unknown granularity or compare', () => {
  assert.deepEqual(
    range({ resolved: ['2027-01-01', '2027-01-31'], granularity: 'month', compare: 'previous', today: '2026-12-31' }),
    { reason: 'future-range' },
  );
  assert.deepEqual(
    range({ stored: 'last 24 hours', resolved: ['2026-12-01', '2026-12-01'], granularity: 'day', compare: 'previous', today: '2026-12-01' }),
    { reason: 'not-whole-days' },
  );
  assert.deepEqual(
    range({ resolved: ['2026-12-01T12:00:00.000', '2026-12-01T12:00:00.000'], granularity: 'day', compare: 'previous', today: '2026-12-01' }),
    { reason: 'not-whole-days' },
  );
  assert.deepEqual(
    range({ resolved: ['2026-12-31', '2026-12-01'], granularity: 'day', compare: 'previous', today: '2026-12-31' }),
    { reason: 'invalid-range' },
  );
  assert.deepEqual(
    range({ resolved: ['2026-02-29', '2026-03-01'], granularity: 'day', compare: 'previous', today: '2026-03-01' }),
    { reason: 'invalid-range' },
  );
  assert.deepEqual(range({ granularity: 'day', compare: 'previous', today: '2026-12-01' }), { reason: 'no-range' });
  assert.deepEqual(range({ resolved: [], granularity: 'day', compare: 'previous', today: '2026-12-01' }), { reason: 'no-range' });
  assert.deepEqual(
    range({ resolved: ['2026-12-01', '2026-12-01'], granularity: 'hour', compare: 'previous', today: '2026-12-01' }),
    { reason: 'unknown-granularity' },
  );
  assert.deepEqual(
    range({ resolved: ['2026-12-01', '2026-12-01'], granularity: 'day', compare: 'prev', today: '2026-12-01' }),
    { reason: 'unknown-compare' },
  );
  assert.deepEqual(range(), { reason: 'no-range' });
  assert.deepEqual(range(null), { reason: 'no-range' });
});

test('a rolling 28 days matching February stays 28 days in the prior leap year', () => {
  assert.equal(range({ stored: 'last 28 days', resolved: ['2025-02-01', '2025-02-28'], granularity: 'day',
    compare: 'year', today: '2025-03-02' }).to, '2024-02-28');
});
