// reportMembers (web/client/src/components/modelUsage.js, task 5.5.5): the Cube member names a report's
// Cube query directly references, for the catalogue's "where used" listing. A report is as the API stores it:
// { query_kind: 'json', query: { measures, dimensions, timeDimensions, filters, order, segments, ... } } or
// { query_kind: 'sql', query: { sql, params? } } (reportQuery.js). Only the named fields of a json query count:
// filter values, SQL text and anything outside `query` are data, not members.
// Node's built-in test runner, no dependency: node --test 'tests/web/*.test.mjs'

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { reportMembers, usageIndex } from '../../web/client/src/components/modelUsage.js';

const jsonReport = (query, over = {}) => ({ id: 1, name: 'Revenue', query_kind: 'json', query, ...over });
const members = (report) => [...reportMembers(report)].sort();

test('measures, dimensions, time dimensions and segments are members; the rest of the query is not', () => {
  const result = reportMembers(jsonReport({
    measures: ['sales.revenue', 'sales.units'],
    dimensions: ['sales.country', 'sales.channel'],
    timeDimensions: [{ dimension: 'sales.ordered_at', granularity: 'month', dateRange: 'last 12 months' }],
    segments: ['sales.vip', 'sales.big'],
    limit: 100,
    timezone: 'UTC',
  }));
  assert.ok(result instanceof Set, 'a Set');
  assert.deepEqual([...result].sort(), [
    'sales.big', 'sales.channel', 'sales.country', 'sales.ordered_at', 'sales.revenue', 'sales.units', 'sales.vip',
  ]);
});

test('order counts in object form and in Cube array form, and a member used twice is listed once', () => {
  assert.deepEqual(members(jsonReport({
    measures: ['sales.revenue'],
    order: { 'sales.revenue': 'desc', 'sales.country': 'asc' },
  })), ['sales.country', 'sales.revenue'], 'the sort member need not be a measure or dimension');
  assert.deepEqual(members(jsonReport({
    measures: ['sales.revenue'],
    order: [['sales.units', 'asc'], ['sales.channel', 'desc']],
  })), ['sales.channel', 'sales.revenue', 'sales.units']);
});

test('flat filters count by member, including the older dimension key; values are not members', () => {
  assert.deepEqual(members(jsonReport({
    filters: [
      { member: 'sales.channel', operator: 'equals', values: ['sales.country', 'orders.count', 'Web'] },
      { member: 'sales.revenue', operator: 'gt', values: [10, 'sales.units'] },
      { dimension: 'sales.region', operator: 'set' },
    ],
  })), ['sales.channel', 'sales.region', 'sales.revenue']);
});

test('nested logical filters count every leaf, however deep; group keys and values do not', () => {
  assert.deepEqual(members(jsonReport({
    measures: ['sales.revenue'],
    filters: [
      { and: [
        { member: 'sales.channel', operator: 'equals', values: ['Web'] },
        { or: [
          { member: 'sales.country', operator: 'equals', values: ['Germany'] },
          { and: [
            { member: 'sales.ordered_at', operator: 'inDateRange', values: ['2026-01-01', 'sales.units'] },
            { member: 'sales.units', operator: 'set' },
          ] },
        ] },
      ] },
      { or: [{ member: 'orders.count', operator: 'set' }] },
    ],
  })), ['orders.count', 'sales.channel', 'sales.country', 'sales.ordered_at', 'sales.revenue', 'sales.units']);
});

test('an SQL report names no members: its text and parameters are not parsed', () => {
  assert.deepEqual(members({
    id: 2,
    name: 'SQL',
    query_kind: 'sql',
    query: {
      sql: "SELECT sales.revenue, sales.country FROM sales WHERE sales.channel = 'sales.units'",
      params: [{ name: 'sales.channel', type: 'string', default: 'sales.revenue' }],
    },
  }), []);
});

test('nothing outside the query counts: not the name, not the viz', () => {
  assert.deepEqual(members(jsonReport(
    { measures: ['sales.units'] },
    { name: 'sales.revenue', viz: { type: 'table', note: 'sales.country' } },
  )), ['sales.units']);
});

test('a missing or malformed report or query names no members', () => {
  for (const report of [null, undefined, {}, { query: null }, { query: {} },
    { query_kind: 'json', query: { measures: 'sales.revenue', dimensions: null, segments: 'sales.vip',
      timeDimensions: 'sales.ordered_at', filters: {}, order: 'sales.revenue' } }]) {
    assert.deepEqual(members(report), [], JSON.stringify(report));
  }
  assert.deepEqual(members(jsonReport({
    measures: ['sales.revenue', '', 42, null],
    dimensions: [null],
    timeDimensions: [{ granularity: 'month' }, { dimension: '' }, { dimension: 42 }, null],
    filters: [null, 'sales.channel', { member: '' }, { member: 42 }, { and: 'sales.channel' }, { or: { member: 'sales.secret' } }],
    segments: [null, ''],
    order: { '': 'asc' },
  })), ['sales.revenue']);
});

test('counts a dashboard once across reports, without keeping report queries', () => {
  const board = { id: 2, name: 'Regional' };
  const query = { measures: ['sales.revenue'], filters: [{ member: 'sales.country', values: ['PRIVATE'] }] };
  const uses = usageIndex([
    { id: 3, name: 'One', query, dashboards: [board] },
    { id: 4, name: 'Two', query, dashboards: [board] },
  ]);
  const expected = { reports: [{ id: 3, name: 'One' }, { id: 4, name: 'Two' }], dashboards: [board] };
  assert.deepEqual(uses.get('sales.revenue'), expected);
  assert.deepEqual(uses.get('sales.country'), expected);
  assert.equal(uses.has('PRIVATE'), false);
});

test('a time-grain sort refers to the underlying published member', () => {
  assert.deepEqual(members(jsonReport({ order: { 'sales.ordered_at.month': 'asc' } })), ['sales.ordered_at']);
});
