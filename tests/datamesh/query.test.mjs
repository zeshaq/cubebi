import assert from 'node:assert/strict';
import test from 'node:test';
import { validateQuery } from './query.mjs';

const time = { dimension: 'orders.day', granularity: 'month', dateRange: ['2025-01-01', '2025-03-31'] };
const filter = { member: 'orders.region', operator: 'equals', values: ['East'] };
const query = {
  measures: ['orders.count'], dimensions: ['orders.region'], filters: [filter], timeDimensions: [time],
  order: { 'orders.count': 'desc' }, limit: 12,
};

test('the fixture accepts a simple measure or an ordered, time-bound breakdown', () => {
  assert.equal(validateQuery({ measures: ['orders.count'] }), true);
  assert.equal(validateQuery(query), true);
});

test('the fixture refuses malformed or unrecognised queries, including unknown nested settings', () => {
  for (const value of [null, false, [], 'sql', {}, { measures: null }]) assert.equal(validateQuery(value), false);
  for (const patch of [
    { sql: 'unsupported' }, { measures: [] }, { measures: ['other.count'] }, { dimensions: ['orders.count'] },
    { timeDimensions: [{ ...time, dateRange: ['2025-02-30', '2025-03-01'] }] },
    { timeDimensions: [{ ...time, dateRange: [...time.dateRange].reverse() }] },
    { timeDimensions: [{ ...time, sql: 'unsupported' }] }, { timeDimensions: [{ ...time, granularity: 'hour' }] },
    { filters: [{ ...filter, member: 'other.region' }] }, { filters: [{ ...filter, operator: 'raw' }] },
    { filters: [{ ...filter, values: [null] }] }, { filters: [{ ...filter, sql: 'unsupported' }] },
    { order: { 'orders.value': 'asc' } }, { order: { 'orders.count': 'custom' } },
    { limit: 0 }, { limit: 101 }, { limit: '2' }, { limit: 1.5 },
  ]) assert.equal(validateQuery({ ...query, ...patch }), false, JSON.stringify(patch));
});
