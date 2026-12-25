import { test } from 'node:test';
import assert from 'node:assert/strict';
import { idle, queryKey, stateForQuery } from '../../web/client/src/components/queryState.js';

const month = { dimension: 'sales.ordered_at', granularity: 'month', dateRange: 'last 90 days' };
const query = { measures: ['sales.revenue'], timeDimensions: [month] };
const key = queryKey('json', query, { type: 'line' });
const answer = Object.freeze({ ...idle, key, query, resultSet: { rows: [42] }, loadedAt: 123 });

test('a changed request hides rows, freshness and status even before its effect runs', () => {
  for (const next of [
    queryKey('json', { ...query, measures: ['sales.units'] }, { type: 'line' }),
    queryKey('json', { ...query, timeDimensions: [{ ...month, granularity: 'quarter' }] }, { type: 'line' }),
    queryKey('json', { ...query, timeDimensions: [{ ...month, dateRange: 'last 30 days' }] }, { type: 'line' }),
    queryKey('json', query, { type: 'line', result: { compare: 'previous' } }),
    queryKey('json', query, { type: 'kpi' }),
  ]) {
    assert.deepEqual(stateForQuery(answer, next), { ...idle, key: next, loading: true });
    const failed = { ...idle, key, error: 'Earlier query failed', reference: 'old' };
    assert.deepEqual(stateForQuery(failed, next), { ...idle, key: next, loading: true });
  }
});

test('a refresh of the same query keeps the last result, and a disabled query clears it', () => {
  const same = queryKey('json', structuredClone(query), { type: 'line' });
  const refreshing = { ...answer, loading: true };
  assert.equal(stateForQuery(refreshing, same), refreshing);
  assert.equal(stateForQuery(answer, null), idle);
});

test('SQL parameters, rewritten SQL and time zones belong to the request', () => {
  const report = { sql: 'SELECT channel FROM sales WHERE channel = :name', params: ['Web'], timezone: 'UTC' };
  const sqlKey = queryKey('sql', report);
  const sqlAnswer = { ...answer, query: report, key: sqlKey };
  for (const change of [{ params: ['Store'] }, { sql: report.sql + ' LIMIT 1' }, { timezone: 'Asia/Dhaka' }]) {
    const next = queryKey('sql', { ...report, ...change });
    assert.deepEqual(stateForQuery(sqlAnswer, next), { ...idle, key: next, loading: true });
  }
  assert.equal(stateForQuery(sqlAnswer, null), idle);
});
