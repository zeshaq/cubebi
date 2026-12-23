// Which reports an alert can watch, and the query of a check (src/alerts/target.ts).
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { alertQuery, alertTarget, type AlertRule, type AlertTarget, type TargetReason } from '../src/alerts/target.js';

const REVENUE = 'sales.revenue';
const DAY = 'sales.ordered_at';
const LEVEL: AlertRule = { kind: 'level', is: 'above', line: 100 };
const CHANGE: AlertRule = { kind: 'change', direction: 'either', percent: 10 };
const UNUSUAL: AlertRule = { kind: 'unusual' };

const read = (query: unknown, query_kind = 'json') => alertTarget({ query_kind, query });
function accepted(query: unknown): AlertTarget {
  const found = read(query);
  if ('reason' in found) throw new Error(`refused: ${found.reason}`);
  return found.target;
}
const monthly = { measures: [REVENUE], timeDimensions: [{ dimension: DAY, granularity: 'month' }] };
const rangeOf = (query: Record<string, unknown>) =>
  (query.timeDimensions as { dateRange?: unknown }[] | undefined)?.[0]?.dateRange;

describe('alertTarget', () => {
  const td = { dimension: DAY, granularity: 'month' };
  const refusals: [TargetReason, string, unknown, string?][] = [
    ['sql', 'a Semantic SQL report', { sql: 'SELECT 1' }, 'sql'],
    ['sql', 'SQL in a report that says json', { sql: 'SELECT 1' }],
    ['sql', 'a kind this module does not know', monthly, 'other'],
    ['several-queries', 'several queries', [monthly, monthly]],
    ['several-queries', 'one query in an array', [monthly]],
    ['split', 'a dimension', { ...monthly, dimensions: ['sales.channel'] }],
    ['split', 'a time field written as a dimension', { measures: [REVENUE], dimensions: [`${DAY}.month`] }],
    ['split', 'dimensions that are no list', { ...monthly, dimensions: 'sales.channel' }],
    ['several-times', 'two time fields', { ...monthly, timeDimensions: [td, { dimension: 'sales.shipped_at' }] }],
    [
      'compare',
      'a comparison',
      { ...monthly, timeDimensions: [{ ...td, compareDateRange: ['this month', 'last month'] }] },
    ],
    ['ungrouped', 'raw rows', { ...monthly, ungrouped: true }],
    ['grouping', 'minutes', { ...monthly, timeDimensions: [{ dimension: DAY, granularity: 'minute' }] }],
    ['grouping', "a model's own grouping", { ...monthly, timeDimensions: [{ dimension: DAY, granularity: 'fiscal' }] }],
    ['grouping', 'an empty grouping', { ...monthly, timeDimensions: [{ dimension: DAY, granularity: '' }] }],
    ['grouping', 'a null entry in the time fields', { ...monthly, timeDimensions: [null] }],
    ['grouping', 'a time field without a name', { ...monthly, timeDimensions: [{ granularity: 'month' }] }],
    ['grouping', 'a time field that is no list', { ...monthly, timeDimensions: td }],
    ['no-measure', 'no measure', { timeDimensions: [td] }],
    ['no-measure', 'an empty list of measures', { ...monthly, measures: [] }],
    ['no-measure', 'a member expression', { ...monthly, measures: [{ expression: 'x', name: 'y' }, '{"expr":1}'] }],
    ['no-measure', 'no query at all', null],
    ['no-measure', 'a text', 'sales'],
  ];
  it.each(refusals)('%s: %s', (reason, _what, query, kind) => {
    expect(read(query, kind)).toEqual({ reason });
  });

  it('gives the measures, the time field with its grouping, and the time zone', () => {
    const query = { ...monthly, measures: [REVENUE, 'sales.units', REVENUE], timezone: 'Europe/Berlin' };
    expect(accepted(query)).toEqual({
      measures: [REVENUE, 'sales.units'],
      time: { member: DAY, grouping: 'month' },
      timeZone: 'Europe/Berlin',
      query,
    });
  });

  it.each([{}, { timeDimensions: [] }, { timeDimensions: [{ dimension: DAY }] }, { ungrouped: false, dimensions: [] }])(
    'has no grouping, and UTC, with %j',
    (more) => {
      expect(accepted({ measures: [REVENUE], ...more })).toMatchObject({ time: null, timeZone: 'UTC' });
    },
  );

  // Read from the script itself, so that a demo report that changes is looked at here again.
  it('answers for each demo report of scripts/seed-demo.sh', () => {
    const script = readFileSync(new URL('../../scripts/seed-demo.sh', import.meta.url), 'utf8');
    const reports = [...script.matchAll(/INTO public\.reports [^;]*?VALUES \('([^']+)'[^;$]*\$j\$(\{.*?\})\$j\$/gs)];
    const answers = reports.map(([, name, query]) => {
      const found = read(JSON.parse(query ?? ''));
      return [name, 'reason' in found ? found.reason : found.target.measures];
    });
    expect(answers).toEqual([
      ['Monthly headline', [REVENUE, 'sales.gross_margin', 'sales.units']],
      ['Revenue by channel', 'split'],
      ['Revenue by category', 'split'],
      ['Orders by channel', 'split'],
      ['Quarterly revenue by segment', 'split'],
      ['Return rate by country', 'split'],
      ['Top products', 'split'],
    ]);
  });
});

describe('alertQuery', () => {
  const at = '2026-09-15T07:00';
  const filters = [
    { member: 'sales.channel', operator: 'equals', values: ['Online', null, ''] },
    { dimension: 'sales.country', operator: 'notEquals', values: ['DE'] },
    { member: DAY, operator: 'inDateRange', values: ['last 24 months'] },
    { member: 'sales.units', operator: 'gt', values: ['5'] },
    {
      or: [
        { member: 'sales.segment', operator: 'set' },
        { and: [{ member: 'sales.category', operator: 'contains', values: ['a'] }, { or: [] }] },
      ],
    },
  ];
  const segments = ['sales.returning', 'sales.domestic'];
  const own = { filters, segments, timezone: 'Asia/Kathmandu', joinHints: [['sales', 'orders']], unknown: { a: [1] } };

  it('keeps filters, segments, time zone and every other key whole, for every shape, rule and grouping', () => {
    const times = [
      undefined,
      [],
      [{ dimension: DAY }],
      [{ dimension: DAY, dateRange: 'last 12 months' }],
      ...['hour', 'day', 'week', 'month', 'quarter', 'year'].map((granularity) => [
        { dimension: DAY, granularity, dateRange: 'this year' },
      ]),
    ];
    for (const timeDimensions of times) {
      const query = { ...own, measures: [REVENUE, 'sales.units'], ...(timeDimensions && { timeDimensions }) };
      const before = JSON.stringify(query);
      for (const rule of [LEVEL, CHANGE, UNUSUAL]) {
        const out = alertQuery(accepted(query), REVENUE, rule, at);
        expect(out).toMatchObject({ measures: [REVENUE] });
        const { measures: _m, timeDimensions: _t, order: _o, ...rest } = out;
        expect(rest).toStrictEqual(own);
      }
      expect(JSON.stringify(query)).toBe(before);
    }
  });

  it('does not share the filters with the report', () => {
    const query = { ...own, ...monthly };
    const out = alertQuery(accepted(query), REVENUE, LEVEL, at);
    (out.filters as unknown[]).pop();
    expect(query.filters).toHaveLength(5);
  });

  it("drops the report's order, limit, offset, total and response format", () => {
    const table = { order: { [REVENUE]: 'desc' }, limit: 1, offset: 3, total: true, responseFormat: 'compact' };
    expect(alertQuery(accepted({ ...monthly, ...table }), REVENUE, CHANGE, at)).toStrictEqual({
      measures: [REVENUE],
      timeDimensions: [
        { dimension: DAY, granularity: 'month', dateRange: ['2026-07-01T00:00:00.000', '2026-08-31T23:59:59.999'] },
      ],
      order: { [DAY]: 'asc' },
      timezone: 'UTC',
    });
    expect(alertQuery(accepted({ measures: [REVENUE], ...table }), REVENUE, CHANGE, at)).toStrictEqual({
      measures: [REVENUE],
      timezone: 'UTC',
    });
  });

  it.each([5, 0, false, null])('leaves the time zone %j, which is no text, to Cube', (timezone) => {
    expect(alertQuery(accepted({ ...monthly, timezone }), REVENUE, LEVEL, at).timezone).toBe(timezone);
  });

  it.each([{}, { timezone: '' }])('asks in UTC with %j', (more) => {
    expect(alertQuery(accepted({ ...monthly, ...more }), REVENUE, LEVEL, at).timezone).toBe('UTC');
  });

  it.each([
    ['hour', LEVEL, '2026-09-15T06:00:00.000', '2026-09-15T06:59:59.999'],
    ['hour', UNUSUAL, '2026-09-14T00:00:00.000', '2026-09-15T06:59:59.999'],
    ['day', LEVEL, '2026-09-14T00:00:00.000', '2026-09-14T23:59:59.999'],
    ['day', UNUSUAL, '2026-08-15T00:00:00.000', '2026-09-14T23:59:59.999'],
    ['week', LEVEL, '2026-09-07T00:00:00.000', '2026-09-13T23:59:59.999'],
    ['week', CHANGE, '2026-08-31T00:00:00.000', '2026-09-13T23:59:59.999'],
    ['month', LEVEL, '2026-08-01T00:00:00.000', '2026-08-31T23:59:59.999'],
    ['month', UNUSUAL, '2024-02-01T00:00:00.000', '2026-08-31T23:59:59.999'],
    ['quarter', CHANGE, '2026-01-01T00:00:00.000', '2026-06-30T23:59:59.999'],
    ['year', UNUSUAL, '1995-01-01T00:00:00.000', '2025-12-31T23:59:59.999'],
  ] as const)('by %s, %o: the last complete periods from %s', (granularity, rule, from, to) => {
    // Whatever range the report shows, also one that ended long ago or that this module cannot read.
    for (const dateRange of [undefined, 'last 7 days', 'from 7 days ago to now', ['2020-01-01', '2020-12-31']]) {
      const td = { dimension: DAY, granularity, ...(dateRange && { dateRange }) };
      const out = alertQuery(accepted({ measures: [REVENUE], timeDimensions: [td] }), REVENUE, rule, at);
      expect(out.timeDimensions).toStrictEqual([{ dimension: DAY, granularity, dateRange: [from, to] }]);
    }
  });

  it.each([
    ['last 12 months'],
    ['Last 7 days'],
    ['from 7 days ago to now'],
    [['2026-01-01', '2026-03-31']],
    [['2026-01-01']],
    [undefined],
  ])("without a grouping: the report's own date range %j, word for word", (dateRange) => {
    const timeDimensions = [{ dimension: DAY, ...(dateRange && { dateRange }) }];
    for (const rule of [LEVEL, CHANGE, UNUSUAL]) {
      const out = alertQuery(accepted({ measures: [REVENUE], timeDimensions, limit: 5 }), REVENUE, rule, at);
      expect(out).toStrictEqual({ measures: [REVENUE], timeDimensions, timezone: 'UTC' });
    }
  });

  it('counts the periods from the planned time it is given, not from the present', () => {
    expect(rangeOf(alertQuery(accepted(monthly), REVENUE, LEVEL, '2020-03-01T00:00'))).toEqual([
      '2020-02-01T00:00:00.000',
      '2020-02-29T23:59:59.999',
    ]);
  });

  it('refuses a measure the report does not have', () => {
    expect(() => alertQuery(accepted(monthly), 'sales.gross_margin', LEVEL, at)).toThrow('not one of the report');
  });

  it.each(['2026-09-15T07:00Z', '2026-09-15T07:00+02:00', '2026-09-15', '2026-02-30T07:00', '2026-09-15T24:00', ''])(
    'refuses the time %j: a moment, a date, or none',
    (text) => {
      expect(() => alertQuery(accepted(monthly), REVENUE, LEVEL, text)).toThrow('not a local time');
    },
  );
});
