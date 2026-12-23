// totalQuery (web/client/src/components/table/totals.js): the coarser query that gives a table's totals.
// Node's built-in test runner, no dependency: node --test 'tests/web/*.test.mjs'

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { totalQuery as buildTotal } from '../../web/client/src/components/table/totals.js';

const totalQuery = (query, answered, keep) =>
  buildTotal(query, answered, keep, new Set(['sales.country', 'sales.channel']));

/** Frozen through and through: a function that changes its input throws. */
function frozen(value) {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    Object.values(value).forEach(frozen);
  }
  return value;
}

const by = (dimension, granularity, dateRange) => ({
  dimension,
  ...(granularity ? { granularity } : {}),
  ...(dateRange !== undefined ? { dateRange } : {}),
});
const is = (member, value) => ({ member, operator: 'equals', values: [value] });
const YEAR = ['2025-11-01T00:00:00.000', '2026-10-31T23:59:59.999'];

const sent = () => ({
  measures: ['sales.revenue', 'sales.units'],
  dimensions: ['sales.channel', 'sales.country'],
  timeDimensions: [by('sales.ordered_at', 'month', 'last 12 months')],
  filters: [is('sales.country', 'Germany'), { or: [is('sales.channel', 'Web'), is('sales.channel', 'Store')] }],
  segments: ['sales.business'],
  timezone: 'Asia/Dhaka',
  order: { 'sales.revenue': 'desc' },
  limit: 500,
});
const answered = () => [by('sales.ordered_at', 'month', YEAR)];

test('a grand total keeps only the measures and the anchored date range', () => {
  assert.deepEqual(totalQuery(frozen(sent()), frozen(answered()), []), {
    query: {
      measures: ['sales.revenue', 'sales.units'],
      dimensions: [],
      timeDimensions: [by('sales.ordered_at', null, YEAR)],
      filters: sent().filters,
      segments: ['sales.business'],
      timezone: 'Asia/Dhaka',
      limit: 10000,
    },
  });
});

test('a subtotal keeps the grouped keys named, in the query\'s order', () => {
  const { query } = totalQuery(sent(), answered(), ['sales.channel', 'sales.ordered_at.month']);
  assert.deepEqual(query.dimensions, ['sales.channel']);
  assert.deepEqual(query.timeDimensions, [by('sales.ordered_at', 'month', YEAR)]);
  assert.equal(query.limit, 10000);
  assert.ok(!('order' in query) && !('offset' in query));
  const { query: onlyTime } = totalQuery(sent(), answered(), ['sales.ordered_at.month']);
  assert.deepEqual(onlyTime.dimensions, []);
  assert.deepEqual(onlyTime.timeDimensions, [by('sales.ordered_at', 'month', YEAR)]);
  const { query: onlyChannel } = totalQuery(sent(), answered(), ['sales.channel']);
  assert.deepEqual(onlyChannel.dimensions, ['sales.channel']);
  assert.deepEqual(onlyChannel.timeDimensions, [by('sales.ordered_at', null, YEAR)], 'the date stays, the grouping goes');
});

test('keep names that the query does not have invent nothing', () => {
  const { query } = totalQuery(sent(), answered(), ['sales.region', 'sales.ordered_at.day']);
  assert.deepEqual(query.dimensions, []);
  assert.deepEqual(query.timeDimensions, [by('sales.ordered_at', null, YEAR)]);
});

test('an absolute date range is kept as sent and needs no answer', () => {
  const query = { measures: ['sales.revenue'], dimensions: ['sales.channel'], timeDimensions: [by('sales.ordered_at', 'day', ['2026-01-01', '2026-01-31'])] };
  assert.deepEqual(totalQuery(query, [], []).query.timeDimensions, [by('sales.ordered_at', null, ['2026-01-01', '2026-01-31'])]);
  assert.deepEqual(totalQuery(query, undefined, ['sales.ordered_at.day']).query.timeDimensions,
    [by('sales.ordered_at', 'day', ['2026-01-01', '2026-01-31'])]);
});

test('a relative range is anchored to the answer of the same field and granularity', () => {
  const query = { measures: ['sales.revenue'], timeDimensions: [by('sales.ordered_at', 'month', 'last 12 months'), by('sales.shipped_at', null, 'this year')] };
  const answer = [by('sales.ordered_at', 'week', YEAR), by('sales.ordered_at', 'month', YEAR), by('sales.shipped_at', null, ['2026-01-01', '2026-12-31'])];
  assert.deepEqual(totalQuery(query, answer, []).query.timeDimensions,
    [by('sales.ordered_at', null, YEAR), by('sales.shipped_at', null, ['2026-01-01', '2026-12-31'])]);
});

test('a grouped time field with no date range goes when its grouping goes', () => {
  const query = { measures: ['sales.revenue'], dimensions: ['sales.channel'], timeDimensions: [by('sales.ordered_at', 'month')] };
  assert.deepEqual(totalQuery(query, [], []).query, {
    measures: ['sales.revenue'], dimensions: [], timeDimensions: [], limit: 10000,
  });
  assert.deepEqual(totalQuery(query, [], ['sales.ordered_at.month']).query.timeDimensions, [by('sales.ordered_at', 'month')]);
});

test('an ungrouped time dimension keeps its date range and a bare one goes', () => {
  const query = { measures: ['sales.revenue'], timeDimensions: [by('sales.ordered_at', null, ['2026-01-01', '2026-06-30']), by('sales.shipped_at')] };
  assert.deepEqual(totalQuery(query, [], []).query.timeDimensions, [by('sales.ordered_at', null, ['2026-01-01', '2026-06-30'])]);
});

test('the output is new and the input is left as it is', () => {
  const query = frozen(sent());
  const { query: out } = totalQuery(query, frozen(answered()), ['sales.channel']);
  assert.notEqual(out, query);
  assert.notEqual(out.filters, query.filters);
  assert.notEqual(out.filters[1], query.filters[1]);
  assert.notEqual(out.measures, query.measures);
  assert.deepEqual(query, sent(), 'frozen input still produces the query, untouched');
});

test('no reader access filter is added: only the sent query\'s filters come along', () => {
  const query = { measures: ['sales.revenue'], dimensions: ['sales.channel'], timeDimensions: [by('sales.ordered_at', 'month', 'last 12 months')] };
  const { query: out } = totalQuery(query, answered(), []);
  assert.ok(!('filters' in out), 'a query with no filters gets none');
  assert.doesNotMatch(JSON.stringify(out), /country/);
  const { query: withFilter } = totalQuery({ ...query, filters: [is('sales.channel', 'Web')] }, answered(), []);
  assert.deepEqual(withFilter.filters, [is('sales.channel', 'Web')]);
});

test('refusals give a readable error and no query', () => {
  const cases = [
    [{ sql: 'SELECT 1' }, [], []],
    [{ measures: ['sales.revenue'], offset: 5 }, [], []],
    [{ measures: ['sales.revenue'], offset: 0 }, [], []],
    [{ measures: ['sales.revenue'], ungrouped: true }, [], []],
    [{ measures: ['sales.revenue'], timeDimensions: [{ dimension: 'sales.ordered_at', granularity: 'month', compareDateRange: ['this month', 'last month'] }] }, [], []],
    [{ measures: ['sales.revenue'], filters: [is('sales.revenue', '5')] }, [], []],
    [{ measures: ['sales.revenue'], filters: [{ member: 'sales.revenue', operator: 'gt', values: ['1'] }] }, [], []],
    [{ measures: ['sales.revenue'], filters: [{ or: [{ and: [{ member: 'sales.revenue', operator: 'gt', values: ['1'] }] }] }] }, [], []],
    [{ measures: ['sales.revenue'], filters: [{ dimension: 'sales.revenue', operator: 'gt', values: ['1'] }] }, [], []],
    [{ measures: ['sales.revenue'], filters: [{ member: 'sales.revenue', operator: 'measureFilter' }] }, [], []],
    [{ measures: ['sales.revenue'], timeDimensions: [by('sales.ordered_at', 'month', 'last 12 months')] }, [], []],
    [{ measures: ['sales.revenue'], timeDimensions: [by('sales.ordered_at', 'month', 'last 12 months')] }, [by('sales.ordered_at', 'month', 'last 12 months')], []],
    [{ measures: ['sales.revenue'], timeDimensions: [by('sales.ordered_at', 'month', 'last 12 months')] }, [by('sales.ordered_at', 'week', YEAR)], []],
    [{ measures: ['sales.revenue'], timeDimensions: [by('sales.ordered_at', 'month', 'last 12 months')] }, undefined, []],
    [null, [], []],
    [{}, [], []],
    [{ measures: [] }, [], []],
    [{ measures: ['sales.revenue'], timeDimensions: [by('sales.ordered_at', 'month', ['2026-02-30', '2026-03-01'])] }, [], []],
    [{ measures: ['sales.revenue'], filters: [{}] }, [], []],
  ];
  for (const [query, answer, keep] of cases) {
    const out = totalQuery(frozen(query), frozen(answer), keep);
    assert.equal(typeof out.error, 'string', JSON.stringify(query));
    assert.ok(out.error.length > 0);
    assert.ok(!('query' in out), JSON.stringify(query));
  }
});

test('refusal messages name the cause', () => {
  assert.match(totalQuery({ sql: 'SELECT 1' }, [], []).error, /SQL/);
  assert.match(totalQuery({ measures: ['m'], offset: 1 }, [], []).error, /offset/);
  assert.match(totalQuery({ measures: ['m'], filters: [{ member: 'm', operator: 'gt', values: ['1'] }] }, [], []).error, /measure/);
  assert.match(totalQuery({ measures: ['m'], timeDimensions: [{ dimension: 't', compareDateRange: ['a', 'b'] }] }, [], []).error, /compar/);
});
