// Drill scope beyond the single-click cases of interaction-drill.test.mjs: a split whose result is split again, drill
// members a role may not see, and filters a dashboard query carries that a drill must leave out.
// Node's built-in test runner, no dependency: node --test 'tests/web/*.test.mjs'

import { test } from 'node:test';
import assert from 'node:assert/strict';

const FOLDER = new URL('../../web/client/src/components/interaction/', import.meta.url);
const { DETAIL_LIMIT, detailQuery, timeQuery } = await import(new URL('drill.js', FOLDER).href);

/** Frozen through and through: a function that changes its input throws. */
function frozen(value) {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    Object.values(value).forEach(frozen);
  }
  return value;
}

const field = (name, type = 'string') => ({ name, type });
const part = (member, value, grain = null) => ({ member, grain, value });
const markOf = (measure, ...parts) => ({ view: 'shop', parts, measure, value: '5' });
const is = (member, value) => ({ member, operator: 'equals', values: [value] });
const behind = (measure) => ({ member: measure, operator: 'measureFilter' });
const by = (dimension, granularity, dateRange) => ({ dimension, ...(granularity ? { granularity } : {}), ...(dateRange ? { dateRange } : {}) });
const YEAR = ['2025-11-01T00:00:00.000', '2026-10-31T23:59:59.999'];

const MODEL = frozen([{
  name: 'shop',
  measures: [
    { name: 'shop.revenue', drillMembersGrouped: { measures: ['shop.orders', 'shop.revenue'], dimensions: ['shop.id', 'shop.placed_at'] } },
    { name: 'shop.orders' },
  ],
  dimensions: [field('shop.placed_at', 'time'), field('shop.channel'), field('shop.country'), field('shop.id', 'number')],
}]);

/** Both queries, asked with frozen input. */
const rows = (query, answered, mark, meta = MODEL) => detailQuery(frozen({ query, answered, mark, meta }));
const split = (query, answered, mark, grain, meta = MODEL) => timeQuery(frozen({ query, answered, mark, meta, grain }));

test('a split can be split again: year to quarter to month to day to hour, filters kept throughout', () => {
  const country = is('shop.country', 'Germany');
  const first = split(
    { measures: ['shop.revenue'], dimensions: ['shop.channel'], filters: [country], timeDimensions: [by('shop.placed_at', 'year', 'last 12 months')] },
    [by('shop.placed_at', 'year', YEAR)],
    markOf('shop.revenue', part('shop.placed_at', '2026-01-01T00:00:00.000', 'year'), part('shop.channel', 'Web')),
    'quarter');
  // The dashboard answers only to 31 October, so the 2026 year narrows to that, and the channel joins the filter.
  assert.deepEqual(first, {
    query: {
      measures: ['shop.revenue'], dimensions: [], timeDimensions: [by('shop.placed_at', 'quarter', ['2026-01-01', '2026-10-31'])],
      filters: [country, is('shop.channel', 'Web')],
    },
    leftOut: [],
  });

  const second = split(first.query, [by('shop.placed_at', 'quarter', ['2026-01-01T00:00:00.000', '2026-10-31T23:59:59.999'])],
    markOf('shop.revenue', part('shop.placed_at', '2026-07-01T00:00:00.000', 'quarter')), 'month');
  assert.deepEqual(second, {
    query: {
      measures: ['shop.revenue'], dimensions: [], timeDimensions: [by('shop.placed_at', 'month', ['2026-07-01', '2026-09-30'])],
      filters: [country, is('shop.channel', 'Web')],
    },
    leftOut: [],
  });

  const third = split(second.query, [by('shop.placed_at', 'month', ['2026-07-01T00:00:00.000', '2026-09-30T23:59:59.999'])],
    markOf('shop.revenue', part('shop.placed_at', '2026-09-01T00:00:00.000', 'month')), 'day');
  assert.deepEqual(third, {
    query: {
      measures: ['shop.revenue'], dimensions: [], timeDimensions: [by('shop.placed_at', 'day', ['2026-09-01', '2026-09-30'])],
      filters: [country, is('shop.channel', 'Web')],
    },
    leftOut: [],
  });

  const fourth = split(third.query, [by('shop.placed_at', 'day', ['2026-09-01T00:00:00.000', '2026-09-30T23:59:59.999'])],
    markOf('shop.revenue', part('shop.placed_at', '2026-09-14T00:00:00.000', 'day')), 'hour');
  assert.deepEqual(fourth, {
    query: {
      measures: ['shop.revenue'], dimensions: [], timeDimensions: [by('shop.placed_at', 'hour', ['2026-09-14', '2026-09-14'])],
      filters: [country, is('shop.channel', 'Web')],
    },
    leftOut: [],
  });
});

test('role-hidden drill members: the rows keep only what the role sees, in order, and a split needs none', () => {
  const roleModel = frozen([{
    name: 'shop',
    measures: [
      { name: 'shop.revenue', drillMembersGrouped: { measures: ['shop.profit_hidden', 'shop.orders', 'shop.secret_total'], dimensions: ['shop.customer_email', 'shop.region', 'shop.internal_note'] } },
      { name: 'shop.orders' },
      { name: 'shop.profit', drillMembersGrouped: { measures: ['shop.secret_total'], dimensions: ['shop.customer_email'] } },
    ],
    dimensions: [field('shop.placed_at', 'time'), field('shop.channel'), field('shop.country'), field('shop.region')],
  }]);
  const query = { measures: ['shop.revenue'], dimensions: ['shop.channel'], filters: [is('shop.country', 'Germany')], timeDimensions: [by('shop.placed_at', 'month', 'last 12 months')] };
  const answered = [by('shop.placed_at', 'month', YEAR)];
  const mark = markOf('shop.revenue', part('shop.placed_at', '2026-10-01T00:00:00.000', 'month'), part('shop.channel', 'Web'));
  const made = rows(query, answered, mark, roleModel);
  assert.deepEqual(made, {
    query: {
      measures: ['shop.orders'], dimensions: ['shop.region'], timeDimensions: [by('shop.placed_at', null, ['2026-10-01', '2026-10-31'])],
      filters: [is('shop.country', 'Germany'), is('shop.channel', 'Web'), behind('shop.revenue')], limit: DETAIL_LIMIT,
    },
    leftOut: [],
  });
  assert.doesNotMatch(JSON.stringify(made.query), /profit_hidden|secret_total|customer_email|internal_note/);

  // Every drill member of this one is hidden: the rows refuse, but splitting its period does not ask for drill members.
  assert.deepEqual(rows(query, answered, markOf('shop.profit', mark.parts[0]), roleModel), { reason: 'drill-members-hidden' });
  assert.deepEqual(split(query, answered, markOf('shop.profit', mark.parts[0]), 'day', roleModel), {
    query: {
      measures: ['shop.profit'], dimensions: [], timeDimensions: [by('shop.placed_at', 'day', ['2026-10-01', '2026-10-31'])],
      filters: [is('shop.country', 'Germany')],
    },
    leftOut: [],
  });
});

test('filter omission: measure filters and groups holding one go, dimension filters stay, leftOut names each once', () => {
  const kept = [
    is('shop.country', 'Germany'),
    { and: [{ member: 'shop.category', operator: 'set' }, is('shop.status', 'completed')] },
  ];
  const query = {
    measures: ['shop.revenue', 'shop.orders'], dimensions: ['shop.channel'], timeDimensions: [by('shop.placed_at', 'month', 'last 12 months')],
    filters: [
      kept[0],
      { member: 'shop.revenue', operator: 'gt', values: ['1000'] },
      { or: [is('shop.channel', 'Web'), { member: 'shop.orders', operator: 'gt', values: ['2'] }] },
      kept[1],
      { member: 'shop.revenue', operator: 'lt', values: ['9999'] },
    ],
  };
  const answered = [by('shop.placed_at', 'month', YEAR)];
  const mark = markOf('shop.revenue', part('shop.placed_at', '2026-10-01T00:00:00.000', 'month'));
  const october = by('shop.placed_at', null, ['2026-10-01', '2026-10-31']);
  assert.deepEqual(rows(query, answered, mark), {
    query: {
      measures: ['shop.orders', 'shop.revenue'], dimensions: ['shop.id', 'shop.placed_at'], timeDimensions: [october],
      filters: [...kept, behind('shop.revenue')], limit: DETAIL_LIMIT,
    },
    leftOut: ['shop.revenue', 'shop.channel', 'shop.orders'],
  });
  const splitResult = split(query, answered, mark, 'day');
  assert.deepEqual(splitResult, {
    query: { measures: ['shop.revenue'], dimensions: [], timeDimensions: [by('shop.placed_at', 'day', ['2026-10-01', '2026-10-31'])], filters: kept },
    leftOut: ['shop.revenue', 'shop.channel', 'shop.orders'],
  });
  assert.doesNotMatch(JSON.stringify(splitResult.query.filters), /"gt"|"lt"/, 'no measure comparison survives');
});

test('a dashboard range cuts a clicked week that straddles its start, and a bar without a period keeps the range', () => {
  const range = ['2026-10-01T00:00:00.000', '2026-10-31T23:59:59.999'];
  const query = { measures: ['shop.revenue'], dimensions: ['shop.channel'], timeDimensions: [by('shop.placed_at', 'week', range)] };
  const answered = [by('shop.placed_at', 'week', range)];
  const straddle = markOf('shop.revenue', part('shop.placed_at', '2026-09-28T00:00:00.000', 'week'), part('shop.channel', 'Web'));
  assert.deepEqual(rows(query, answered, straddle), {
    query: {
      measures: ['shop.orders', 'shop.revenue'], dimensions: ['shop.id', 'shop.placed_at'], timeDimensions: [by('shop.placed_at', null, ['2026-10-01', '2026-10-04'])],
      filters: [is('shop.channel', 'Web'), behind('shop.revenue')], limit: DETAIL_LIMIT,
    },
    leftOut: [],
  });
  assert.deepEqual(split(query, answered, straddle, 'day').query.timeDimensions, [by('shop.placed_at', 'day', ['2026-10-01', '2026-10-04'])]);
  assert.deepEqual(rows(query, answered, markOf('shop.revenue', part('shop.channel', 'Web'))).query.timeDimensions,
    [by('shop.placed_at', null, ['2026-10-01', '2026-10-31'])], 'the range alone, never widened to all time');
  const before = markOf('shop.revenue', part('shop.placed_at', '2026-09-21T00:00:00.000', 'week'));
  assert.deepEqual(rows(query, answered, before), { reason: 'outside-range' });
  assert.deepEqual(split(query, answered, before, 'day'), { reason: 'outside-range' });
});
