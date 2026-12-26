import assert from 'node:assert/strict';
import test from 'node:test';
import { limits, validateQuery } from './query.mjs';

const time = { dimension: 'orders.day', granularity: 'month', dateRange: ['2025-01-01', '2025-03-31'] };
const filter = { member: 'orders.region', operator: 'equals', values: ['East'] };
const query = {
  measures: ['orders.count'], dimensions: ['orders.region'], filters: [filter], timeDimensions: [time],
  order: { 'orders.count': 'desc' }, limit: 12,
};

test('a single grouped query can select a measure or dimension and use dashboard controls', () => {
  for (const q of [
    { measures: ['orders.count'] }, { dimensions: ['orders.kind'] }, query,
    { ...query, order: [['orders.kind', 'asc']], offset: 5, timezone: 'Asia/Dhaka' },
    { ...query, timeDimensions: [{ ...time, dateRange: 'last 90 days', granularity: 'hour' }] },
    { ...query, filters: [{ or: [filter, { member: 'orders.kind', operator: 'notSet' }] }] },
    { ...query, filters: [{ ...filter, values: [0, false, 'East'] }] },
  ]) assert.equal(validateQuery(q), true);
});

test('the fixture refuses unsupported, malformed or unrecognised queries including nested settings', () => {
  for (const value of [null, false, [], 'sql', {}, { measures: null }, { measures: [] }]) assert.equal(validateQuery(value), false);
  for (const patch of [
    { dimensions: ['orders.count'] }, { measures: ['orders.region'] },
    { timeDimensions: [{ ...time, dimension: 'orders.count' }] },
    { timeDimensions: [{ ...time, dimension: 'orders.kind' }] },
    { sql: 'unsupported' }, { measures: ['other.count'] }, { dimensions: ['orders.region.day'] },
    { timeDimensions: [{ ...time, dateRange: 'today\n' }] },
    { timeDimensions: [{ ...time, compareDateRange: ['today'] }] },
    { timeDimensions: [{ ...time, sql: 'unsupported' }] }, { timeDimensions: [{ ...time, granularity: 'a b' }] },
    { filters: [{ ...filter, member: 'other.region' }] }, { filters: [{ ...filter, operator: 'raw' }] },
    { filters: [{ ...filter, values: [null] }] }, { filters: [{ ...filter, sql: 'unsupported' }] },
    { filters: [{ ...filter, values: ['x\t'] }] }, { filters: [{ ...filter, operator: 'set' }] },
    { filters: [{ and: [] }] }, { filters: [{ and: [filter], or: [filter] }] },
    { order: [['orders.kind', 'asc', 'x']] }, { order: { 'orders.count': 'custom' } },
    { limit: 0 }, { limit: '2' }, { limit: 1.5 }, { offset: -1 }, { timezone: 'bad zone' },
    ...['ungrouped', 'queryType', 'total', 'renewQuery', 'cache', 'cacheMode', 'joinHints', 'subqueryJoins',
      'segments', 'responseFormat', 'maskedMembers'].map(name => ({ [name]: true })),
  ]) assert.equal(validateQuery({ ...query, ...patch }), false, JSON.stringify(patch));
});

test('query budgets apply at the boundary and count groups and members together', () => {
  const nested = n => n ? { and: [nested(n - 1)] } : filter;
  for (const [max, build] of [
    [limits.rows, limit => ({ limit })],
    [limits.offset, offset => ({ offset })],
    [limits.members, n => ({ dimensions: Array(n - 2).fill('orders.region') })],
    [limits.filters, n => ({ filters: [{ or: Array(n - 1).fill(filter) }] })],
    [limits.depth, n => ({ filters: [nested(n)] })],
    [limits.values, n => ({ filters: [{ ...filter, values: Array(n).fill('x') }] })],
    [limits.text, n => ({ filters: [{ ...filter, values: ['y'.repeat(n)] }] })],
  ]) {
    assert.equal(validateQuery({ ...query, ...build(max) }), true);
    assert.equal(validateQuery({ ...query, ...build(max + 1) }), false);
  }
});
