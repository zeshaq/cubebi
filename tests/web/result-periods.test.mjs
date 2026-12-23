import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';

const MODULE = new URL('../../web/client/src/components/result/periods.js', import.meta.url).href;
const { todayIn, periodRange, periodBefore } = await import(MODULE);

const at = (...args) => new Date(Date.UTC(...args));

test('todayIn: no zone is UTC, on both sides of midnight', () => {
  for (const zone of [undefined, null, 'UTC']) {
    assert.equal(todayIn(zone, at(2026, 11, 1, 23, 59, 59, 999)), '2026-12-01', String(zone));
    assert.equal(todayIn(zone, at(2026, 11, 2, 0, 0, 0, 0)), '2026-12-02', String(zone));
    assert.equal(todayIn(zone, at(2026, 11, 2, 12, 0, 0, 0)), '2026-12-02', String(zone));
  }
  assert.equal(todayIn('UTC', at(2026, 0, 1, 0, 0, 0, 0)), '2026-01-01');
  assert.equal(todayIn('UTC', at(2027, 0, 1, 0, 0, 0, 0)), '2027-01-01');
});

test('todayIn: a zone ahead of UTC has turned while UTC has not, and the reverse behind it', () => {
  assert.equal(todayIn('Asia/Dhaka', at(2026, 11, 1, 17, 59, 59, 999)), '2026-12-01');
  assert.equal(todayIn('Asia/Dhaka', at(2026, 11, 1, 18, 0, 0, 0)), '2026-12-02');
  assert.equal(todayIn('Pacific/Kiritimati', at(2026, 11, 1, 9, 59, 59, 999)), '2026-12-01');
  assert.equal(todayIn('Pacific/Kiritimati', at(2026, 11, 1, 10, 0, 0, 0)), '2026-12-02');
  assert.equal(todayIn('Australia/Sydney', at(2026, 11, 1, 12, 59, 59, 999)), '2026-12-01');
  assert.equal(todayIn('Australia/Sydney', at(2026, 11, 1, 13, 0, 0, 0)), '2026-12-02');
  assert.equal(todayIn('America/New_York', at(2026, 11, 2, 4, 59, 59, 999)), '2026-12-01');
  assert.equal(todayIn('America/New_York', at(2026, 11, 2, 5, 0, 0, 0)), '2026-12-02');
  assert.equal(todayIn('America/New_York', at(2026, 6, 2, 3, 59, 59, 999)), '2026-07-01');
  assert.equal(todayIn('America/New_York', at(2026, 6, 2, 4, 0, 0, 0)), '2026-07-02');
  assert.equal(todayIn('Europe/London', at(2026, 6, 2, 22, 59, 59, 999)), '2026-07-02');
  assert.equal(todayIn('Europe/London', at(2026, 6, 2, 23, 0, 0, 0)), '2026-07-03');
  assert.equal(todayIn('Europe/London', at(2026, 11, 2, 23, 59, 59, 999)), '2026-12-02');
  assert.equal(todayIn('Europe/London', at(2026, 11, 3, 0, 0, 0, 0)), '2026-12-03');
});

test('todayIn: the day a zone changes its clock', () => {
  assert.equal(todayIn('America/New_York', at(2026, 2, 8, 6, 59, 59, 999)), '2026-03-08');
  assert.equal(todayIn('America/New_York', at(2026, 2, 8, 7, 0, 0, 0)), '2026-03-08');
  assert.equal(todayIn('America/New_York', at(2026, 10, 1, 3, 59, 59, 999)), '2026-10-31');
  assert.equal(todayIn('America/New_York', at(2026, 10, 1, 4, 0, 0, 0)), '2026-11-01');
  assert.equal(todayIn('America/New_York', at(2026, 10, 1, 5, 59, 59, 999)), '2026-11-01');
  assert.equal(todayIn('America/New_York', at(2026, 10, 1, 6, 0, 0, 0)), '2026-11-01');
  assert.equal(todayIn('Europe/London', at(2026, 2, 29, 0, 59, 59, 999)), '2026-03-29');
  assert.equal(todayIn('Europe/London', at(2026, 2, 29, 1, 0, 0, 0)), '2026-03-29');
  assert.equal(todayIn('Europe/London', at(2026, 9, 25, 0, 59, 59, 999)), '2026-10-25');
  assert.equal(todayIn('Europe/London', at(2026, 9, 25, 1, 0, 0, 0)), '2026-10-25');
});

test('todayIn: no day for a now that is not a Date, an invalid Date, or an unknown zone', () => {
  for (const now of [undefined, null, '2026-12-01', 1764547200000, {}, [], new Date('not a date')]) {
    assert.equal(todayIn('UTC', now), null, String(now));
  }
  assert.equal(todayIn('Mars/Olympus_Mons', at(2026, 11, 1, 12, 0, 0, 0)), null);
  assert.equal(todayIn('UTC ', at(2026, 11, 1, 12, 0, 0, 0)), null);
});

test('periodRange: every granularity, from the first day, a day inside, and the last day', () => {
  const cases = [
    ['2026-12-01', 'day', { from: '2026-12-01', to: '2026-12-01' }],
    ['2028-02-29', 'day', { from: '2028-02-29', to: '2028-02-29' }],
    ['2026-12-01T00:00:00.000', 'day', { from: '2026-12-01', to: '2026-12-01' }],
    ['2026-12-01', 'week', { from: '2026-11-30', to: '2026-12-06' }],
    ['2026-12-02', 'week', { from: '2026-11-30', to: '2026-12-06' }],
    ['2026-12-06', 'week', { from: '2026-11-30', to: '2026-12-06' }],
    ['2026-12-28', 'week', { from: '2026-12-28', to: '2027-01-03' }],
    ['2027-01-03', 'week', { from: '2026-12-28', to: '2027-01-03' }],
    ['2026-01-01', 'week', { from: '2025-12-29', to: '2026-01-04' }],
    ['2026-01-04', 'week', { from: '2025-12-29', to: '2026-01-04' }],
    ['2026-03-08', 'week', { from: '2026-03-02', to: '2026-03-08' }],
    ['2026-11-01', 'week', { from: '2026-10-26', to: '2026-11-01' }],
    ['2026-12-15', 'month', { from: '2026-12-01', to: '2026-12-31' }],
    ['2026-12-31', 'month', { from: '2026-12-01', to: '2026-12-31' }],
    ['2026-12-15T00:00:00.000', 'month', { from: '2026-12-01', to: '2026-12-31' }],
    ['2026-04-30', 'month', { from: '2026-04-01', to: '2026-04-30' }],
    ['2026-02-15', 'month', { from: '2026-02-01', to: '2026-02-28' }],
    ['2028-02-15', 'month', { from: '2028-02-01', to: '2028-02-29' }],
    ['2028-02-29', 'month', { from: '2028-02-01', to: '2028-02-29' }],
    ['2000-02-15', 'month', { from: '2000-02-01', to: '2000-02-29' }],
    ['2100-02-15', 'month', { from: '2100-02-01', to: '2100-02-28' }],
    ['2026-01-15', 'quarter', { from: '2026-01-01', to: '2026-03-31' }],
    ['2026-03-31', 'quarter', { from: '2026-01-01', to: '2026-03-31' }],
    ['2028-02-29', 'quarter', { from: '2028-01-01', to: '2028-03-31' }],
    ['2026-06-30', 'quarter', { from: '2026-04-01', to: '2026-06-30' }],
    ['2026-07-01', 'quarter', { from: '2026-07-01', to: '2026-09-30' }],
    ['2026-09-30', 'quarter', { from: '2026-07-01', to: '2026-09-30' }],
    ['2026-12-15', 'quarter', { from: '2026-10-01', to: '2026-12-31' }],
    ['2026-10-01', 'quarter', { from: '2026-10-01', to: '2026-12-31' }],
    ['2026-06-15', 'year', { from: '2026-01-01', to: '2026-12-31' }],
    ['2028-02-29', 'year', { from: '2028-01-01', to: '2028-12-31' }],
    ['2026-01-01', 'year', { from: '2026-01-01', to: '2026-12-31' }],
    ['2026-12-31', 'year', { from: '2026-01-01', to: '2026-12-31' }],
  ];
  for (const [start, granularity, wanted] of cases) {
    assert.deepEqual(periodRange(start, granularity), wanted, `${granularity} ${start}`);
  }
});

const NOT_A_DATE = [
  '2026-02-29', '2026-02-30', '2026-04-31', '2026-13-01', '2026-00-01', '2026-12-00', '2026-12-32',
  '2026-1-01', '26-12-01', '2026/12/01', '2026-12', '2026', '', ' ', 'November 1, 2026',
  '2026-12-01T00:00:00.000Z', '2026-12-01T13:00:00.000', '2026-12-01T00:00:00.001', '2026-12-01T00:00',
  null, undefined, 20261201, Number.NaN, true, {}, [], at(2026, 11, 1),
];
const NOT_A_GRANULARITY = ['hour', 'minute', 'second', 'fiscal_month', 'Month', 'DAY', '', null, undefined, 0, 'constructor', '__proto__', 'toString'];

test('periodRange: a start that is no date, or an unknown granularity, is null, never a throw', () => {
  for (const start of NOT_A_DATE) {
    for (const granularity of ['day', 'week', 'month', 'quarter', 'year']) {
      assert.equal(periodRange(start, granularity), null, `${granularity} ${String(start)}`);
    }
  }
  for (const granularity of NOT_A_GRANULARITY) {
    assert.equal(periodRange('2026-12-01', granularity), null, String(granularity));
    assert.equal(periodRange('2026-12-01T00:00:00.000', granularity), null, String(granularity));
  }
  assert.equal(periodRange(), null);
  assert.equal(periodRange('2026-12-01'), null);
});

test('periodBefore: previous, by granularity', () => {
  const cases = [
    ['2026-03-01', 'day', '2026-02-28'],
    ['2028-03-01', 'day', '2028-02-29'],
    ['2026-01-01', 'day', '2025-12-31'],
    ['2028-02-29', 'day', '2028-02-28'],
    ['2027-01-01', 'day', '2026-12-31'],
    ['2026-12-28', 'week', '2026-12-21'],
    ['2027-01-04', 'week', '2026-12-28'],
    ['2026-01-05', 'week', '2025-12-29'],
    ['2026-01-01', 'month', '2025-12-01'],
    ['2026-03-01', 'month', '2026-02-01'],
    ['2026-12-01', 'month', '2026-11-01'],
    ['2028-02-01', 'month', '2028-01-01'],
    ['2026-01-01', 'quarter', '2025-10-01'],
    ['2026-04-01', 'quarter', '2026-01-01'],
    ['2026-07-01', 'quarter', '2026-04-01'],
    ['2026-10-01', 'quarter', '2026-07-01'],
    ['2026-01-01', 'year', '2025-01-01'],
    ['2028-01-01', 'year', '2027-01-01'],
    ['2026-12-01T00:00:00.000', 'month', '2026-11-01'],
    ['2026-12-28T00:00:00.000', 'week', '2026-12-21'],
  ];
  for (const [start, granularity, wanted] of cases) {
    assert.equal(periodBefore(start, granularity, 'previous'), wanted, `${granularity} previous ${start}`);
  }
});

test('periodBefore: a year before, by granularity', () => {
  const cases = [
    ['2026-12-01', 'day', '2025-12-01'],
    ['2026-01-01', 'day', '2025-01-01'],
    ['2028-02-28', 'day', '2027-02-28'],
    ['2028-03-01', 'day', '2027-03-01'],
    ['2027-01-04', 'week', '2026-01-05'],
    ['2028-01-03', 'week', '2027-01-04'],
    ['2029-01-01', 'week', '2028-01-03'],
    ['2026-12-28', 'week', '2025-12-29'],
    ['2026-12-01', 'month', '2025-12-01'],
    ['2026-01-01', 'month', '2025-01-01'],
    ['2028-02-01', 'month', '2027-02-01'],
    ['2026-10-01', 'quarter', '2025-10-01'],
    ['2026-04-01', 'quarter', '2025-04-01'],
    ['2026-01-01', 'quarter', '2025-01-01'],
    ['2026-01-01', 'year', '2025-01-01'],
    ['2028-01-01', 'year', '2027-01-01'],
    ['2026-12-28T00:00:00.000', 'week', '2025-12-29'],
  ];
  for (const [start, granularity, wanted] of cases) {
    assert.equal(periodBefore(start, granularity, 'year'), wanted, `${granularity} year ${start}`);
  }
});

test('periodBefore: a year before 29 February by day has no start', () => {
  for (const start of ['2028-02-29', '2024-02-29', '2000-02-29']) {
    assert.equal(periodBefore(start, 'day', 'year'), null, start);
    assert.equal(periodBefore(`${start}T00:00:00.000`, 'day', 'year'), null, start);
  }
});

const NOT_A_COMPARE = ['prev', 'year_ago', 'previous_year', 'same', 'none', '', null, undefined, 'Previous', 'YEAR', 'constructor', '__proto__'];

test('periodBefore: a start that is no date, an unknown granularity, or an unknown compare is null, never a throw', () => {
  for (const start of NOT_A_DATE) {
    assert.equal(periodBefore(start, 'day', 'previous'), null, String(start));
    assert.equal(periodBefore(start, 'month', 'year'), null, String(start));
  }
  for (const granularity of NOT_A_GRANULARITY) {
    assert.equal(periodBefore('2026-12-01', granularity, 'previous'), null, String(granularity));
    assert.equal(periodBefore('2026-12-01', granularity, 'year'), null, String(granularity));
  }
  for (const compare of NOT_A_COMPARE) {
    assert.equal(periodBefore('2026-12-01', 'month', compare), null, String(compare));
  }
  assert.equal(periodBefore(), null);
  assert.equal(periodBefore('2026-12-01'), null);
  assert.equal(periodBefore('2026-12-01', 'month'), null);
});

test('a period has ended when todayIn is after its to, as texts', () => {
  const november = periodRange('2026-11-15', 'month');
  assert.equal(november.to, '2026-11-30');
  assert.equal(todayIn('UTC', at(2026, 10, 30, 12, 0, 0, 0)) > november.to, false);
  assert.equal(todayIn('UTC', at(2026, 10, 30, 23, 59, 59, 999)) > november.to, false);
  assert.equal(todayIn('UTC', at(2026, 10, 30, 23, 59, 59, 999)), '2026-11-30');
  assert.equal(todayIn('UTC', at(2026, 11, 1, 0, 0, 0, 0)) > november.to, true);
  assert.equal(todayIn('America/New_York', at(2026, 11, 1, 4, 59, 59, 999)) > november.to, false);
  assert.equal(todayIn('America/New_York', at(2026, 11, 1, 5, 0, 0, 0)) > november.to, true);
});

test('no result depends on the time zone of the machine', () => {
  const program = `
    const { todayIn, periodRange, periodBefore } = await import(${JSON.stringify(MODULE)});
    const out = [];
    for (let i = 0; i < 1096; i += 1) {
      const d = new Date(Date.UTC(2026, 0, 1 + i)).toISOString().slice(0, 10);
      for (const g of ['day', 'week', 'month', 'quarter', 'year']) out.push(periodRange(d, g));
      out.push(periodBefore(d, 'day', 'previous'), periodBefore(d, 'day', 'year'));
      out.push(periodBefore(d, 'week', 'year'), periodBefore(d, 'month', 'previous'));
    }
    for (const ms of [Date.UTC(2026, 2, 8, 6, 59, 59, 999), Date.UTC(2026, 10, 1, 5, 59, 59, 999), Date.UTC(2026, 11, 1, 18, 0, 0, 0)]) {
      for (const zone of [undefined, 'UTC', 'America/New_York', 'Asia/Dhaka', 'Pacific/Kiritimati']) out.push(todayIn(zone, new Date(ms)));
    }
    const offsets = ['2026-01-15T12:00', '2026-07-15T12:00'].map((x) => new Date(x).getTimezoneOffset());
    console.log(JSON.stringify({ offsets, out }));`;
  const run = (TZ) => {
    const child = spawnSync(process.execPath, ['--input-type=module', '-e', program], { env: { ...process.env, TZ }, encoding: 'utf8' });
    assert.equal(child.status, 0, child.stderr);
    return JSON.parse(child.stdout);
  };
  const [utc, newYork, dhaka] = ['UTC', 'America/New_York', 'Asia/Dhaka'].map(run);
  assert.deepEqual([utc.offsets, newYork.offsets, dhaka.offsets], [[0, 0], [300, 240], [-360, -360]]);
  assert.equal(utc.out.length, 1096 * 9 + 15);
  assert.deepEqual(newYork.out, utc.out);
  assert.deepEqual(dhaka.out, utc.out);
});

test('periodBefore: a start inside a period compares from that period start', () => {
  assert.equal(periodBefore('2026-12-15', 'month', 'previous'), '2026-11-01');
  assert.equal(periodBefore('2026-12-15', 'month', 'year'), '2025-12-01');
  assert.equal(periodBefore('2026-12-15', 'quarter', 'previous'), '2026-07-01');
  assert.equal(periodBefore('2026-12-15', 'week', 'previous'), '2026-12-07');
  assert.equal(periodBefore('2026-12-15', 'year', 'previous'), '2025-01-01');
});
