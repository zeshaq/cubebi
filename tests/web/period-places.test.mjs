import { test } from 'node:test';
import assert from 'node:assert/strict';

const MODULE = new URL('../../web/client/src/components/result/places.js', import.meta.url).href;
const { places } = await import(MODULE);

test('previous: months pair first with first, second with second', () => {
  assert.deepEqual(
    places({
      range: { from: '2026-10-01', to: '2026-12-31' },
      earlier: { from: '2026-07-01', to: '2026-09-30' },
      granularity: 'month',
      compare: 'previous',
    }),
    {
      pairs: [
        ['2026-10-01', '2026-07-01'],
        ['2026-11-01', '2026-08-01'],
        ['2026-12-01', '2026-09-01'],
      ],
      left: 0,
    },
  );
});

test('previous: a range starting inside a period starts at that period', () => {
  assert.deepEqual(
    places({
      range: { from: '2026-12-15', to: '2027-01-10' },
      earlier: { from: '2026-11-15', to: '2026-12-10' },
      granularity: 'month',
      compare: 'previous',
    }),
    { pairs: [['2026-12-01', '2026-11-01'], ['2027-01-01', '2026-12-01']], left: 0 },
  );
  assert.deepEqual(
    places({
      range: { from: '2026-12-02', to: '2026-12-13' },
      earlier: { from: '2026-11-25', to: '2026-12-06' },
      granularity: 'week',
      compare: 'previous',
    }),
    { pairs: [['2026-11-30', '2026-11-23'], ['2026-12-07', '2026-11-30']], left: 0 },
  );
});

test('previous: days, quarters and years by position', () => {
  assert.deepEqual(
    places({
      range: { from: '2026-03-01', to: '2026-03-03' },
      earlier: { from: '2026-02-26', to: '2026-02-28' },
      granularity: 'day',
      compare: 'previous',
    }),
    { pairs: [['2026-03-01', '2026-02-26'], ['2026-03-02', '2026-02-27'], ['2026-03-03', '2026-02-28']], left: 0 },
  );
  assert.deepEqual(
    places({
      range: { from: '2026-07-01', to: '2026-12-31' },
      earlier: { from: '2026-01-01', to: '2026-06-30' },
      granularity: 'quarter',
      compare: 'previous',
    }),
    { pairs: [['2026-07-01', '2026-01-01'], ['2026-10-01', '2026-04-01']], left: 0 },
  );
  assert.deepEqual(
    places({
      range: { from: '2025-06-15', to: '2026-03-01' },
      earlier: { from: '2023-06-15', to: '2024-03-01' },
      granularity: 'year',
      compare: 'previous',
    }),
    { pairs: [['2025-01-01', '2023-01-01'], ['2026-01-01', '2024-01-01']], left: 0 },
  );
});

test('previous: 30 against 31 days leaves one earlier period, and the reverse leaves a null', () => {
  assert.deepEqual(
    places({
      range: { from: '2026-11-01', to: '2026-11-30' },
      earlier: { from: '2026-10-01', to: '2026-10-31' },
      granularity: 'day',
      compare: 'previous',
    }),
    {
      pairs: Array.from({ length: 30 }, (_, i) => [
        `2026-11-${String(i + 1).padStart(2, '0')}`,
        `2026-10-${String(i + 1).padStart(2, '0')}`,
      ]),
      left: 1,
    },
  );
  const reverse = places({
    range: { from: '2026-10-01', to: '2026-10-31' },
    earlier: { from: '2026-09-01', to: '2026-09-30' },
    granularity: 'day',
    compare: 'previous',
  });
  assert.equal(reverse.pairs.length, 31);
  assert.deepEqual(reverse.pairs[0], ['2026-10-01', '2026-09-01']);
  assert.deepEqual(reverse.pairs[30], ['2026-10-31', null]);
  assert.equal(reverse.left, 0);
});

test('year: each period goes with periodBefore, for every granularity', () => {
  assert.deepEqual(
    places({
      range: { from: '2026-10-01', to: '2026-12-31' },
      earlier: { from: '2025-10-01', to: '2025-12-31' },
      granularity: 'month',
      compare: 'year',
    }),
    {
      pairs: [
        ['2026-10-01', '2025-10-01'],
        ['2026-11-01', '2025-11-01'],
        ['2026-12-01', '2025-12-01'],
      ],
      left: 0,
    },
  );
  assert.deepEqual(
    places({
      range: { from: '2026-10-01', to: '2026-12-31' },
      earlier: { from: '2025-10-01', to: '2025-12-31' },
      granularity: 'quarter',
      compare: 'year',
    }),
    { pairs: [['2026-10-01', '2025-10-01']], left: 0 },
  );
  assert.deepEqual(
    places({
      range: { from: '2027-01-04', to: '2027-01-10' },
      earlier: { from: '2026-01-05', to: '2026-01-11' },
      granularity: 'week',
      compare: 'year',
    }),
    { pairs: [['2027-01-04', '2026-01-05']], left: 0 },
  );
  assert.deepEqual(
    places({
      range: { from: '2026-12-01', to: '2026-12-02' },
      earlier: { from: '2025-12-01', to: '2025-12-02' },
      granularity: 'day',
      compare: 'year',
    }),
    { pairs: [['2026-12-01', '2025-12-01'], ['2026-12-02', '2025-12-02']], left: 0 },
  );
  assert.deepEqual(
    places({
      range: { from: '2026-06-15', to: '2026-06-15' },
      earlier: { from: '2025-06-15', to: '2025-06-15' },
      granularity: 'year',
      compare: 'year',
    }),
    { pairs: [['2026-01-01', '2025-01-01']], left: 0 },
  );
});

test('year: a target outside the earlier range is null and unused earlier periods are left', () => {
  assert.deepEqual(
    places({
      range: { from: '2026-10-01', to: '2026-12-31' },
      earlier: { from: '2025-09-01', to: '2025-11-30' },
      granularity: 'month',
      compare: 'year',
    }),
    {
      pairs: [
        ['2026-10-01', '2025-10-01'],
        ['2026-11-01', '2025-11-01'],
        ['2026-12-01', null],
      ],
      left: 1,
    },
  );
});

test('year: 29 February by day has no earlier start', () => {
  assert.deepEqual(
    places({
      range: { from: '2028-02-29', to: '2028-02-29' },
      earlier: { from: '2027-02-28', to: '2027-02-28' },
      granularity: 'day',
      compare: 'year',
    }),
    { pairs: [['2028-02-29', null]], left: 1 },
  );
});

test('Cube local text dates come out as YYYY-MM-DD', () => {
  assert.deepEqual(
    places({
      range: { from: '2026-12-01T00:00:00.000', to: '2026-12-31T00:00:00.000' },
      earlier: { from: '2026-11-01T00:00:00.000', to: '2026-11-30T00:00:00.000' },
      granularity: 'month',
      compare: 'previous',
    }),
    { pairs: [['2026-12-01', '2026-11-01']], left: 0 },
  );
});

test('no earlier range: every main period is null and nothing is left', () => {
  for (const earlier of [undefined, null, {}, { from: '2026-02-29', to: '2026-02-29' }, { from: '2026-11-30', to: '2026-11-01' }]) {
    assert.deepEqual(
      places({ range: { from: '2026-12-01', to: '2026-12-02' }, earlier, granularity: 'day', compare: 'year' }),
      { pairs: [['2026-12-01', null], ['2026-12-02', null]], left: 0 },
      String(JSON.stringify(earlier)),
    );
  }
});

test('invalid input never throws and gives no pairs', () => {
  const valid = {
    range: { from: '2026-12-01', to: '2026-12-31' },
    earlier: { from: '2026-11-01', to: '2026-11-30' },
    granularity: 'month',
    compare: 'previous',
  };
  for (const input of [
    undefined,
    null,
    'month',
    42,
    {},
    { ...valid, range: undefined },
    { ...valid, range: { from: '2026-02-29', to: '2026-12-31' } },
    { ...valid, range: { from: '2026-12-31', to: '2026-12-01' } },
    { ...valid, range: { from: '2026-12-01' } },
    { ...valid, granularity: 'hour' },
    { ...valid, granularity: undefined },
    { ...valid, compare: 'prev' },
    { ...valid, compare: undefined },
  ]) {
    assert.deepEqual(places(input), { pairs: [], left: 0 }, String(JSON.stringify(input)));
  }
});

test('cap: more than 5000 main periods gives at most 5000 pairs', () => {
  const result = places({
    range: { from: '2020-01-01', to: '2034-12-31' },
    earlier: { from: '2019-01-01', to: '2033-12-31' },
    granularity: 'day',
    compare: 'previous',
  });
  assert.equal(result.pairs.length, 5000);
  assert.deepEqual(result.pairs[0], ['2020-01-01', '2019-01-01']);
  assert.equal(result.pairs[4999][0], '2033-09-08');
  assert.equal(result.pairs[4999][1], '2032-09-08');
  assert.equal(result.left, 479);
});

test('cap: a very long month range is bounded', () => {
  const result = places({
    range: { from: '0001-01-01', to: '9999-12-31' },
    earlier: { from: '0001-01-01', to: '9999-12-31' },
    granularity: 'month',
    compare: 'previous',
  });
  assert.equal(result.pairs.length, 5000);
  assert.deepEqual(result.pairs[0], ['0001-01-01', '0001-01-01']);
  assert.equal(result.left, 119988 - 5000);
});
