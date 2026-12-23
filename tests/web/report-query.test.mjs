// A report's query by its kind (plan 1.6 package 1, task 1.6.1): who may run it, where it opens, and the answer of
// Semantic SQL as the table view reads it (web/client/src/components/reportQuery.js).
// Node's built-in test runner, no dependency: node --test 'tests/web/*.test.mjs'

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  SQL_PERMISSION, isSqlReport, mayRun, reportHref, sqlReady, sqlResultSet,
} from '../../web/client/src/components/reportQuery.js';

const json = { id: 7, query_kind: 'json', query: { measures: ['sales.revenue'] } };
const sql = { id: 8, query_kind: 'sql', query: { sql: 'SELECT 1' } };
const holds = (...names) => (p) => names.includes(p);

test('an sql report needs the permission the platform names for cubesql; a json one needs none', () => {
  assert.equal(mayRun(json, holds()), true);
  assert.equal(mayRun(sql, holds('content.read', 'content.write', 'cube.query')), false);
  assert.equal(mayRun(sql, holds(SQL_PERMISSION)), true);
  assert.deepEqual([isSqlReport(json), isSqlReport(sql), isSqlReport(null)], [false, true, false]);
  const source = readFileSync(new URL('../../platform/src/permissions.ts', import.meta.url), 'utf8');
  assert.ok(source.includes(`['cubesql', '${SQL_PERMISSION}']`), 'the platform names the same permission');
});

test('a report opens in Explore for a writer; an sql one, and every one for a reader, on its own page', () => {
  assert.deepEqual([reportHref(json, true), reportHref(json, false)], ['#/explore/7', '#/reports/7']);
  assert.deepEqual([reportHref(sql, true), reportHref(sql, false)], ['#/reports/8', '#/reports/8']);
});

test('an sql query can be run only when it holds a text', () => {
  assert.equal(sqlReady(sql.query), true);
  for (const q of [null, undefined, {}, { sql: '' }, { sql: '  \n' }, { sql: 5 }]) assert.equal(sqlReady(q), false);
});

test('an answer becomes columns and rows: types, two columns of one name, nulls and booleans', () => {
  const rs = sqlResultSet({
    schema: [{ name: 'country', column_type: 'String' }, { name: 'n', column_type: 'Int64' }, { name: 'n', column_type: 'Double', format: 'currency' }, { name: 'open', column_type: 'Boolean' }],
    data: [['Germany', '5', 1.5, false], [null, null, 0, true]],
    lastRefreshTime: '2026-12-21T10:00:00.000Z',
  });
  const columns = rs.tableColumns();
  assert.deepEqual(columns.map((c) => [c.title, c.type, c.dataIndex]), [['country', 'string', '0'], ['n', 'number', '1'], ['n', 'number', '2'], ['open', 'string', '3']]);
  assert.equal(new Set(columns.map((c) => c.key)).size, 4, 'every key is its own');
  assert.deepEqual(rs.tablePivot(), [{ 0: 'Germany', 1: '5', 2: 1.5, 3: 'false' }, { 0: null, 1: null, 2: 0, 3: 'true' }]);
  assert.equal(rs.loadResponse.lastRefreshTime, '2026-12-21T10:00:00.000Z');
  assert.deepEqual(columns.map((c) => rs.annotation().measures[c.key].format), [undefined, undefined, 'currency', undefined], 'the format Cube names');
});

test('a time column is shown by day, or by minute when a value holds a time of day', () => {
  const grouping = (...values) => sqlResultSet({ schema: [{ name: 't', column_type: 'Timestamp' }], data: values.map((v) => [v]) })
    .tableColumns()[0].key.split('.').pop();
  assert.equal(grouping('2026-07-01T00:00:00.000', null, '2026-08-01', '2026-07-01T00:00:00.000Z'), 'day');
  assert.equal(grouping('2026-07-01T00:00:00.000', '2026-07-01T09:30:00.000'), 'minute');
});

test('an answer without rows, or without anything, is an empty table', () => {
  for (const answer of [{ schema: [{ name: 'n', column_type: 'Int64' }], data: [] }, {}, null]) assert.deepEqual(sqlResultSet(answer).rawData(), []);
});

test('a time written with a space still groups by day at midnight, by minute otherwise', () => {
  const grouping = (...values) => sqlResultSet({ schema: [{ name: 't', column_type: 'Timestamp' }], data: values.map((v) => [v]) })
    .tableColumns()[0].key.split('.').pop();
  assert.equal(grouping('2026-07-01 00:00:00'), 'day');
  assert.equal(grouping('2026-07-01 09:30:00'), 'minute');
});
