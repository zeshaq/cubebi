// The periods of a grouping and their parts (plan 2.4 package 1, C5): both ends of every grouping, the cut with a report's
// date range, and that the parts of a period cover it without gap or overlap, in three time zones.
// Node's built-in test runner, no dependency: node --test 'tests/web/*.test.mjs'

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';

const MODULE = new URL('../../web/client/src/components/interaction/timeBuckets.js', import.meta.url).href;
const { bucketOf, finerGrains, intersect, isAbsoluteRange, isKnownGrain, isMoment } = await import(MODULE);

const GRAINS = ['year', 'quarter', 'month', 'week', 'day', 'hour', 'minute'];

test('both ends of every grouping, from the answer\'s form and from a pick\'s', () => {
  const cases = [
    ['year', '2026-01-01', ['2026-01-01', '2026-12-31']],
    ['quarter', '2026-01-01', ['2026-01-01', '2026-03-31']],
    ['quarter', '2026-04-01', ['2026-04-01', '2026-06-30']],
    ['quarter', '2026-07-01', ['2026-07-01', '2026-09-30']],
    ['quarter', '2026-10-01', ['2026-10-01', '2026-12-31']],
    ['month', '2026-11-01', ['2026-11-01', '2026-11-30']],
    ['month', '2026-12-01', ['2026-12-01', '2026-12-31']],
    ['month', '2028-02-01', ['2028-02-01', '2028-02-29']],
    ['month', '2026-02-01', ['2026-02-01', '2026-02-28']],
    ['month', '2100-02-01', ['2100-02-01', '2100-02-28']],
    ['week', '2026-12-28', ['2026-12-28', '2027-01-03']],
    ['day', '2028-02-29', ['2028-02-29', '2028-02-29']],
  ];
  for (const [grain, value, ends] of cases) {
    assert.deepEqual(bucketOf(value, grain), ends, `${grain} ${value}`);
    assert.deepEqual(bucketOf(`${value}T00:00:00.000`, grain), ends, `${grain} ${value} as answered`);
  }
  for (const value of ['2026-10-14T13:00', '2026-10-14T13:00:00.000']) {
    assert.deepEqual(bucketOf(value, 'hour'), ['2026-10-14T13:00:00.000', '2026-10-14T13:59:59.999']);
  }
  for (const value of ['2026-10-14T13:07', '2026-10-14T13:07:00.000']) {
    assert.deepEqual(bucketOf(value, 'minute'), ['2026-10-14T13:07:00.000', '2026-10-14T13:07:59.999']);
  }
  assert.deepEqual(bucketOf('2026-12-31T23:00', 'hour'), ['2026-12-31T23:00:00.000', '2026-12-31T23:59:59.999']);
});

test('no period: a value that is not the start of one, an unknown grouping, no date at all', () => {
  const none = [
    ['2026-02-01', 'year'], ['2026-02-01', 'quarter'], ['2026-11-02', 'month'], ['2026-12-29', 'week'], ['2026-12-27', 'week'],
    ['2026-11-01T01:00:00.000', 'day'], ['2026-11-01T00:00:00.001', 'month'], ['2026-10-14T13:07', 'hour'], ['2026-10-14T13:07:21.000', 'minute'],
    ['2026-10-14', 'hour'], ['2026-10-14', 'minute'],
    ['2026-02-30', 'day'], ['2026-13-01', 'month'], ['2026-10-14T24:00', 'hour'], ['0050-13-01', 'month'],
    ['2026-11-01T00:00:00.000Z', 'month'], ['2026-11', 'month'], ['November', 'month'], ['', 'day'], [null, 'day'], [undefined, 'day'], [20261101, 'day'],
    ['2026-11-01', 'fiscal_month'], ['2026-11-01T00:00:00.000', 'second'], ['2026-11-01', null], ['2026-11-01', 'constructor'], ['2026-11-01', '__proto__'],
  ];
  for (const [value, grain] of none) assert.equal(bucketOf(value, grain), null, `${value} ${grain}`);
  assert.deepEqual(GRAINS.filter(isKnownGrain), GRAINS);
  assert.equal(isKnownGrain('toString'), false);
});

test('the next groupings, and week from nothing longer', () => {
  assert.deepEqual(Object.fromEntries(GRAINS.map((g) => [g, finerGrains(g)])), {
    year: ['quarter', 'month', 'day'], quarter: ['month', 'day'], month: ['day'], week: ['day'], day: ['hour'], hour: ['minute'], minute: [],
  });
  assert.deepEqual(finerGrains('fiscal_month'), []);
  assert.deepEqual(finerGrains('constructor'), []);
  finerGrains('year').pop();
  assert.equal(finerGrains('year').length, 3, 'a caller cannot change the list');
});

test('a moment is told by the form of Cube\'s answer', () => {
  assert.equal(isMoment('2026-10-14T13:07:21.000'), true);
  for (const value of ['2026-10-14', '2026-10-14T13:07', '2026-02-30T00:00:00.000', '10.00', '', null, 5]) assert.equal(isMoment(value), false, String(value));
});

test('a period cut to a range: inside, across an edge, only touching, missed', () => {
  const month = Object.freeze(['2026-10-01', '2026-10-31']);
  const cut = (...range) => intersect(Object.freeze(range), month);
  assert.deepEqual(cut('2026-01-01', '2026-12-31'), ['2026-10-01', '2026-10-31']);
  assert.deepEqual(cut('2026-01-01T00:00:00.000', '2026-12-31T23:59:59.999'), ['2026-10-01', '2026-10-31'], 'as Cube answers it');
  assert.deepEqual(cut('2026-10-12', '2026-12-31'), ['2026-10-12', '2026-10-31'], 'begins inside');
  assert.deepEqual(cut('2026-01-01', '2026-10-12'), ['2026-10-01', '2026-10-12'], 'ends inside');
  assert.deepEqual(cut('2026-10-12', '2026-10-13'), ['2026-10-12', '2026-10-13'], 'both');
  assert.deepEqual(cut('2026-01-01', '2026-10-01'), ['2026-10-01', '2026-10-01'], 'touches the first day');
  assert.deepEqual(cut('2026-10-31', '2026-12-31'), ['2026-10-31', '2026-10-31'], 'touches the last day');
  assert.deepEqual(cut('2026-01-01T00:00:00.000', '2026-10-01T00:00:00.000'), ['2026-10-01T00:00:00.000', '2026-10-01T00:00:00.000'], 'touches one moment');
  assert.equal(cut('2026-01-01', '2026-09-30'), null, 'the day before');
  assert.equal(cut('2026-01-01T00:00:00.000', '2026-09-30T23:59:59.999'), null);
  assert.equal(cut('2026-11-01', '2026-12-31'), null, 'the day after');
  assert.deepEqual(cut('2026-10-12T08:30:00.000', '2026-12-31T23:59:59.999'), ['2026-10-12T08:30:00.000', '2026-10-31T23:59:59.999'], 'a time inside');
  assert.deepEqual(intersect(['2026-10-14', '2026-10-14'], ['2026-10-14T13:00:00.000', '2026-10-14T13:59:59.999']),
    ['2026-10-14T13:00:00.000', '2026-10-14T13:59:59.999'], 'an hour of a day');
});

test('a range that only Cube can read is no range here, and cutting with it is refused aloud', () => {
  for (const range of ['last 12 months', ['last month'], ['2026-10-01'], ['2026-10-01', 'today'], ['2026-02-30', '2026-03-01'], null, undefined, []]) {
    assert.equal(isAbsoluteRange(range), false);
    assert.throws(() => intersect(range, ['2026-10-01', '2026-10-31']), TypeError);
  }
  assert.equal(isAbsoluteRange(['2026-10-01', '2026-10-31T23:59:59.999']), true);
});

// ---- The parts of a period cover it ----------------------------------------------------------------------------------

/** A small generator with a fixed seed, so that a failure can be run again. */
function random(seed) {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const begin = (end) => (end.length === 10 ? `${end}T00:00:00.000` : end);
const finish = (end) => (end.length === 10 ? `${end}T23:59:59.999` : end);
const after = (end) => new Date(Date.parse(`${finish(end)}Z`) + 1).toISOString().slice(0, 23);

/** Null when the parts of `finer` that follow each other from the start fill the period exactly, else what is wrong. */
function gap(value, grain, finer) {
  const [first, last] = bucketOf(value, grain);
  let at = begin(first);
  for (let n = 0; n < 400; n += 1) {
    const part = bucketOf(at, finer);
    if (!part) return `no ${finer} begins at ${at}`;
    if (begin(part[0]) !== at) return `the ${finer} of ${at} begins at ${part[0]}`;
    if (finish(part[1]) === finish(last)) return null;
    if (finish(part[1]) > finish(last)) return `the ${finer} of ${at} ends after ${last}`;
    at = after(part[1]);
  }
  return 'no end';
}

/** A start of a period of `grain`, some time between 2000 and 2060. */
function start(next, grain) {
  const at = new Date(Date.UTC(2000, 0, 1) + Math.floor(next() * 60 * 365.25 * 1440) * 60_000);
  if (grain !== 'minute') at.setUTCMinutes(0);
  if (!['minute', 'hour'].includes(grain)) at.setUTCHours(0);
  if (grain === 'week') at.setUTCDate(at.getUTCDate() - ((at.getUTCDay() + 6) % 7));
  if (['month', 'quarter', 'year'].includes(grain)) at.setUTCDate(1);
  if (grain === 'quarter') at.setUTCMonth(Math.floor(at.getUTCMonth() / 3) * 3);
  if (grain === 'year') at.setUTCMonth(0);
  return at.toISOString().slice(0, 23);
}

test('the parts of a period cover it without gap or overlap (6,000 generated)', (t) => {
  const seed = 20261223;
  t.diagnostic(`seed ${seed}`);
  const next = random(seed);
  const pairs = GRAINS.flatMap((g) => finerGrains(g).map((f) => [g, f]));
  assert.equal(pairs.length, 9);
  for (let n = 0; n < 6000; n += 1) {
    const [grain, finer] = pairs[n % pairs.length];
    const value = start(next, grain);
    assert.equal(gap(value, grain, finer), null, `${grain} ${value} by ${finer}`);
  }
});

test('control: the weeks of a month do not cover it, which is why week is not offered', () => {
  const next = random(7);
  const months = Array.from({ length: 200 }, () => start(next, 'month'));
  const uncovered = months.filter((value) => gap(value, 'month', 'week') !== null);
  // Only a February of 28 days that begins on a Monday is made of whole weeks.
  assert.ok(uncovered.length >= 195, `${uncovered.length} of 200`);
  assert.equal(gap('2026-10-01', 'month', 'week'), 'no week begins at 2026-10-01T00:00:00.000');
  assert.equal(gap('2026-06-01', 'month', 'week'), 'the week of 2026-06-29T00:00:00.000 ends after 2026-06-30');
});

test('no result depends on the time zone of the machine, on daylight-saving days either', () => {
  // Every hour around the four changes of New York's clock in 2026 and 2027, every day of two years, and what they make.
  const program = `
    const { bucketOf, intersect } = await import(${JSON.stringify(MODULE)});
    const out = [];
    const hours = ['2026-03-08', '2026-11-01', '2027-03-14', '2027-11-07'];
    for (const d of hours) for (let h = 0; h < 24; h += 1) out.push(bucketOf(d + 'T' + String(h).padStart(2, '0') + ':00', 'hour'));
    for (let i = 0; i < 730; i += 1) {
      const d = new Date(Date.UTC(2026, 0, 1 + i)).toISOString().slice(0, 23);
      for (const g of ['year', 'quarter', 'month', 'week', 'day']) out.push(bucketOf(d, g));
      out.push(intersect([d, d.slice(0, 10)], ['2026-03-08', '2027-11-07']));
    }
    const offsets = ['2026-01-15T12:00', '2026-07-15T12:00'].map((x) => new Date(x).getTimezoneOffset());
    console.log(JSON.stringify({ offsets, out }));`;
  const run = (TZ) => {
    const child = spawnSync(process.execPath, ['--input-type=module', '-e', program], { env: { ...process.env, TZ }, encoding: 'utf8' });
    assert.equal(child.status, 0, child.stderr);
    return JSON.parse(child.stdout);
  };
  const [utc, newYork, dhaka] = ['UTC', 'America/New_York', 'Asia/Dhaka'].map(run);
  // The zones were really in force.
  assert.deepEqual([utc.offsets, newYork.offsets, dhaka.offsets], [[0, 0], [300, 240], [-360, -360]]);
  assert.equal(utc.out.length, 96 + 730 * 6);
  assert.ok(utc.out.slice(0, 96).every(Boolean));
  assert.deepEqual(newYork.out, utc.out);
  assert.deepEqual(dhaka.out, utc.out);
});

test('a February in a century year divisible by 400 is a leap February', () => {
  assert.deepEqual(bucketOf('2000-02-01', 'month'), ['2000-02-01', '2000-02-29']);
  assert.deepEqual(bucketOf('1900-02-01', 'month'), ['1900-02-01', '1900-02-28']);
});
