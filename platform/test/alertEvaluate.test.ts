// Whether an alert's condition holds at one check (src/alerts/evaluate.ts).
import { describe, expect, it } from 'vitest';
import { evaluate, toNumber, type Verdict } from '../src/alerts/evaluate.js';
import {
  alertQuery,
  alertTarget,
  shift,
  startOf,
  writeLocal,
  type AlertRule,
  type Grouping,
} from '../src/alerts/target.js';

const M = 'sales.revenue';
const T = 'sales.ordered_at';
type Row = Record<string, unknown>;

/** A check of a report with a grouping: the rows as [start of the period, value]. */
function grouped(grouping: Grouping, localNow: string, rows: [string, unknown][], rule: AlertRule): Verdict {
  return evaluate({
    target: { time: { member: T, grouping } },
    measure: M,
    rule,
    localNow,
    earlier: [1, 2, 3], // must not be read
    rows: rows.map(([start, value]): Row => ({ [`${T}.${grouping}`]: `${start}T00:00:00.000`, [T]: 'x', [M]: value })),
  });
}
/** A check of a report without a grouping: the value, and those of the earlier checks. */
function single(value: unknown, earlier: number[], rule: AlertRule): Verdict {
  const rows = value === undefined ? [] : [{ [M]: value }];
  return evaluate({ target: { time: null }, measure: M, rule, rows, localNow: '2026-09-15T07:00', earlier });
}
const above = (line: number): AlertRule => ({ kind: 'level', is: 'above', line });
const below = (line: number): AlertRule => ({ kind: 'level', is: 'below', line });
const change = (percent: number, direction: 'rise' | 'fall' | 'either' = 'either'): AlertRule => ({
  kind: 'change',
  direction,
  percent,
});
const UNUSUAL: AlertRule = { kind: 'unusual' };
/** "holds", "holds-not" or the reason for no data. */
const says = (v: Verdict) => (v.answer === 'no-data' ? v.reason : v.answer);

describe('values', () => {
  it.each([
    ['1234.50', 1234.5],
    ['-0.5', -0.5],
    ['1e3', 1000],
    ['.5', 0.5],
    [7, 7],
    [0, 0],
  ])('%j is a number', (value, n) => {
    expect(toNumber(value)).toBe(n);
  });

  it.each([null, undefined, '', ' ', 'NaN', 'Infinity', '0x10', '1,5', '1e999', true, {}, [5], NaN, Infinity])(
    '%j is none',
    (value) => {
      expect(toNumber(value)).toBeNull();
    },
  );
});

describe('level', () => {
  it.each([
    [above(100), '100.01', 'holds'],
    [above(100), '100', 'holds-not'],
    [above(100), '99', 'holds-not'],
    [below(100), '99.99', 'holds'],
    [below(100), 100, 'holds-not'],
    [below(100), 0, 'holds'],
    [above(0.3), 0.1 + 0.2, 'holds-not'],
    [below(0.1 + 0.2), 0.3, 'holds-not'],
    [above(-10), '-9', 'holds'],
    [above(100), null, 'not-a-number'],
    [below(100), null, 'not-a-number'],
    [below(100), undefined, 'no-rows'],
  ])('%o with %j: %s', (rule, value, answer) => {
    expect(says(single(value, [], rule))).toBe(answer);
  });

  it('a missing period is no data, never zero, for every rule and both sides of a line', () => {
    const earlier: [string, unknown][] = ['06', '07'].map((m) => [`2026-${m}-01`, 500]);
    for (const rule of [above(100), below(100), change(10), change(10, 'fall'), UNUSUAL]) {
      expect(grouped('month', '2026-09-15T07:00', earlier, rule)).toEqual({
        answer: 'no-data',
        reason: 'no-rows',
        numbers: { period: '2026-08-01T00:00:00.000', value: null },
      });
    }
  });

  it.each([NaN, Infinity])('refuses the line %j', (line) => {
    expect(() => single(1, [], above(line))).toThrow('the line');
  });
});

describe('change', () => {
  const months = (previous: unknown, value: unknown, rule: AlertRule) =>
    grouped(
      'month',
      '2026-09-15T07:00',
      [
        ['2026-07-01', previous],
        ['2026-08-01', value],
      ],
      rule,
    );

  it('keeps the direction and finite percentage of a large change across zero', () => {
    expect(single(1e308, [-1e308], change(10, 'fall'))).toMatchObject({
      answer: 'holds-not',
      numbers: { percent: 200 },
    });
    expect(() => single(1e308, [1e-308], change(10))).toThrow('out of range');
  });

  it('gives the previous value and the percentage', () => {
    expect(months('200', '230', change(10)).numbers).toEqual({
      period: '2026-08-01T00:00:00.000',
      value: 230,
      previous: 200,
      percent: 15,
    });
    expect(months(-50, -40, change(10)).numbers.percent).toBeCloseTo(20, 9);
  });

  it.each([
    [200, 230, change(15), 'holds'],
    [200, 230, change(15.01), 'holds-not'],
    [200, 230, change(15, 'rise'), 'holds'],
    [200, 230, change(15, 'fall'), 'holds-not'],
    [200, 170, change(15, 'fall'), 'holds'],
    [200, 170, change(15, 'rise'), 'holds-not'],
    [200, 170, change(15), 'holds'],
    [-50, -40, change(20, 'rise'), 'holds'],
    [-50, -60, change(20, 'fall'), 'holds'],
    [-50, 50, change(200, 'rise'), 'holds'],
    [0.3, 0.33, change(10), 'holds'], // 10.000000000000009 or 9.99… by floating point
    [0.7, 0.77, change(10), 'holds'],
    [0.3, 0.1 + 0.2, change(1e-14), 'holds-not'],
    [5, 0, change(100, 'fall'), 'holds'],
    [0, 5, change(10), 'previous-zero'],
    [0, 0, change(10), 'previous-zero'],
    [null, 5, change(10), 'no-previous'],
    [5, null, change(10), 'not-a-number'],
  ])('%j then %j, %o: %s', (previous, value, rule, answer) => {
    expect(says(months(previous, value, rule))).toBe(answer);
  });

  it('needs exactly the period before, not an older one', () => {
    const rows: [string, unknown][] = [
      ['2026-06-01', 200],
      ['2026-08-01', 230],
    ];
    expect(says(grouped('month', '2026-09-15T07:00', rows, change(10)))).toBe('no-previous');
  });

  it('without a grouping compares with the last earlier check that gave a value', () => {
    expect(says(single(230, [], change(10)))).toBe('no-previous');
    expect(says(single(230, [230, 200], change(15)))).toBe('holds');
    expect(says(single(230, [200, 230], change(15)))).toBe('holds-not');
  });

  it.each([0, -5, NaN, Infinity])('refuses %j percent', (percent) => {
    expect(() => single(1, [1], change(percent))).toThrow('the percentage');
  });
});

describe('unusual', () => {
  it('keeps large finite medians and refuses a band that cannot be represented', () => {
    const high = [1e308, 1e308, 1e308, 1e308];
    expect(single(1e308, [...high, ...high], UNUSUAL)).toMatchObject({
      answer: 'holds-not',
      numbers: { median: 1e308, mad: 0 },
    });
    expect(() => single(0, [...high, ...high.map((x) => -x)], UNUSUAL)).toThrow('out of range');
  });

  const eight = [100, 102, 98, 101, 99, 103, 97, 100];

  it('gives the band worked out by hand', () => {
    expect(single(104.5, eight, UNUSUAL)).toEqual({
      answer: 'holds-not',
      numbers: { period: null, value: 104.5, earlier: 8, median: 100, mad: 1.5, low: 95.5, high: 104.5 },
    });
  });

  it.each([
    [104.6, eight, 'holds'],
    [95.5, eight, 'holds-not'],
    [95.4, eight, 'holds'],
    [5, Array(8).fill(5), 'holds-not'],
    [5.1, Array(8).fill(5), 'holds'],
    [0.1 + 0.2, Array(8).fill(0.3), 'holds-not'],
    [0.3, Array(8).fill(0.1 + 0.2), 'holds-not'],
    [11, [...Array<number>(7).fill(10), 50], 'holds'],
    [10, [...Array<number>(7).fill(10), 50], 'holds-not'],
    [1000, eight.slice(1), 'too-few-values'],
    [1000, [], 'too-few-values'],
    [null, eight, 'not-a-number'],
    [undefined, eight, 'no-rows'],
  ])('%j after %j: %s', (value, earlier, answer) => {
    expect(says(single(value, earlier, UNUSUAL))).toBe(answer);
  });

  it('counts how far the learning is', () => {
    expect(single(1, eight.slice(3), UNUSUAL).numbers.earlier).toBe(5);
  });

  it('looks at the last 30 earlier values only', () => {
    const old = Array<number>(30).fill(1000);
    const recent = Array<number>(30).fill(5);
    expect(single(5, [...old, ...recent], UNUSUAL)).toMatchObject({ answer: 'holds-not', numbers: { earlier: 30 } });
    expect(single(1000, [...old, ...recent], UNUSUAL).answer).toBe('holds');
  });

  it('leaves out missing and null periods, and the periods before the 30', () => {
    // The 30 days before 14 September begin on 15 August; 14 August is not looked at.
    const rows: [string, unknown][] = [
      ['2026-08-14', 1000],
      ['2026-08-15', 100],
      ['2026-08-20', null],
      ...eight.slice(1).map((v, i): [string, unknown] => [`2026-09-0${i + 1}`, v]),
      ['2026-09-14', 104.6],
    ];
    const verdict = grouped('day', '2026-09-15T07:00', rows, UNUSUAL);
    expect(verdict).toMatchObject({ answer: 'holds', numbers: { earlier: 8, median: 100, mad: 1.5 } });
  });
});

describe('periods', () => {
  it.each([
    ['month', '2026-09-15T07:00', '2026-08-01'],
    ['month', '2026-09-01T00:00', '2026-08-01'],
    ['month', '2026-08-31T23:59', '2026-07-01'],
    ['month', '2026-01-01T00:00', '2025-12-01'],
    ['month', '2026-03-31T12:00', '2026-02-01'],
    ['year', '2026-01-01T00:00', '2025-01-01'],
    ['quarter', '2026-01-01T00:00', '2025-10-01'],
    ['quarter', '2026-06-30T23:59', '2026-01-01'],
    ['week', '2026-01-01T09:00', '2025-12-22'], // a Thursday: its week began on 29 December
    ['week', '2027-01-04T00:00', '2026-12-28'], // a Monday: the week across the year's end is complete
    ['week', '2027-01-03T23:59', '2026-12-21'], // the Sunday before: it is not
    ['day', '2028-03-01T00:00', '2028-02-29'],
  ] as const)('by %s at %s reads %s', (grouping, localNow, start) => {
    // The unfinished period and one in the future are in the answer and must not be taken.
    const next = shift(Date.parse(`${start}T00:00Z`), grouping, 1);
    const after = shift(next, grouping, 1);
    const rows: [string, unknown][] = [
      [writeLocal(after).slice(0, 10), 999],
      [writeLocal(next).slice(0, 10), 999],
      [start, 50],
    ];
    expect(grouped(grouping, localNow, rows, above(100))).toEqual({
      answer: 'holds-not',
      numbers: { period: `${start}T00:00:00.000`, value: 50 },
    });
  });

  const hours = (localNow: string, starts: string[], rule: AlertRule) =>
    evaluate({
      target: { time: { member: T, grouping: 'hour' } },
      measure: M,
      rule,
      localNow,
      earlier: [],
      rows: starts.map((s, i) => ({ [`${T}.hour`]: `${s}:00:00.000`, [M]: 100 + i })),
    });

  it('hours around a clock change, on the wall clock', () => {
    // Berlin, 29 March 2026: 02:00 to 03:00 does not exist. 25 October: it occurs twice, and is one row.
    const spring = ['2026-03-29T00', '2026-03-29T01', '2026-03-29T03'];
    expect(hours('2026-03-29T01:59', spring, above(0)).numbers).toMatchObject({ value: 100 });
    expect(says(hours('2026-03-29T03:00', spring, above(0)))).toBe('no-rows');
    expect(hours('2026-03-29T04:00', spring, above(0)).numbers).toMatchObject({ value: 102 });
    expect(says(hours('2026-03-29T04:00', spring, change(1)))).toBe('no-previous');
    const autumn = ['2026-10-25T01', '2026-10-25T02', '2026-10-25T03'];
    expect(hours('2026-10-25T02:30', autumn, above(0)).numbers).toMatchObject({ value: 100 });
    expect(hours('2026-10-25T03:00', autumn, above(0)).numbers).toMatchObject({ value: 101 });
  });

  it('judges what alertQuery asks for, at every grouping', () => {
    for (const grouping of ['hour', 'day', 'week', 'month', 'quarter', 'year'] as const) {
      const query = { measures: [M], timeDimensions: [{ dimension: T, granularity: grouping }] };
      const found = alertTarget({ query_kind: 'json', query });
      if ('reason' in found) throw new Error(found.reason);
      const localNow = '2026-01-01T00:00';
      const asked = alertQuery(found.target, M, UNUSUAL, localNow).timeDimensions as { dateRange: [string, string] }[];
      const [from, to] = asked[0]?.dateRange ?? ['', ''];
      const rows: Row[] = [];
      for (let p = Date.parse(`${from}Z`); p <= Date.parse(`${to}Z`); p = shift(p, grouping, 1)) {
        expect(startOf(p, grouping)).toBe(p);
        rows.push({ [`${T}.${grouping}`]: writeLocal(p), [M]: '5' });
      }
      expect(rows).toHaveLength(31);
      const verdict = evaluate({ target: found.target, measure: M, rule: UNUSUAL, rows, localNow, earlier: [] });
      expect(verdict).toMatchObject({
        answer: 'holds-not',
        numbers: { period: rows.at(-1)?.[`${T}.${grouping}`], earlier: 30 },
      });
    }
  });

  it('does not take an answer of another shape for missing data', () => {
    const target = { time: { member: T, grouping: 'week' as const } };
    const check = (rows: Row[]) => () =>
      evaluate({ target, measure: M, rule: above(1), rows, localNow: '2026-09-15T07:00', earlier: [] });
    const monday = '2026-09-07T00:00:00.000';
    expect(check([{ [T]: monday, [M]: 1 }])).toThrow('has no period');
    expect(check([{ [`${T}.week`]: '2026-09-06T00:00:00.000', [M]: 1 }])).toThrow('does not start a period');
    expect(check([{ [`${T}.week`]: monday }])).toThrow('lacks the measure');
    const row = { [`${T}.week`]: monday, [M]: 1 };
    expect(check([row, row])).toThrow('two rows');
    const two = { target: { time: null }, rows: [{ [M]: 1 }, { [M]: 2 }] };
    expect(() => evaluate({ ...two, measure: M, rule: above(1), localNow: '2026-09-15T07:00', earlier: [] })).toThrow(
      'more than one row',
    );
  });
});
