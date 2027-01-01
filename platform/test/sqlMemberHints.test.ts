import assert from 'node:assert/strict';
import { test } from 'vitest';
import { sqlMemberHints } from '../src/sqlMemberHints.js';

const removed = [
  'sales.revenue',
  'sales.channel',
  'sales.product',
  'sales.channel',
  'sales.city',
  'sales.web',
  'sales.count',
  'sales.measure',
  'orders_overview.channel',
] as const;

test('returns sorted unique removed members from a single view', () => {
  assert.deepEqual(
    sqlMemberHints('SELECT channel, MEASURE(revenue) FROM sales WHERE product=:city GROUP BY channel', removed),
    ['sales.channel', 'sales.product', 'sales.revenue'],
  );
  assert.deepEqual(
    sqlMemberHints("SELECT channel, MEASURE(revenue) FROM sales WHERE channel = 'web' GROUP BY 1", removed),
    ['sales.channel', 'sales.revenue'],
  );
});

test('resolves unquoted names, view qualifiers and both kinds of table alias', () => {
  for (const sql of [
    'SELECT SALES.Channel FROM Sales;',
    'SELECT S.channel FROM sales AS s',
    'SELECT s.channel FROM sales S',
    'SELECT "s"."channel" FROM "sales" "s"',
  ]) {
    assert.deepEqual(sqlMemberHints(sql, removed), ['sales.channel']);
  }
  assert.deepEqual(sqlMemberHints('SELECT o.channel, revenue FROM orders_overview o', removed), [
    'orders_overview.channel',
  ]);
  assert.deepEqual(sqlMemberHints('SELECT sales.channel FROM unrelated', removed), []);
  assert.deepEqual(sqlMemberHints('SELECT other.channel FROM sales', removed), []);
});

test('quoted names preserve case and escaped quotes', () => {
  const sql = 'SELECT "A"."Channel", "A"."a""b", "a".city FROM "Sales" AS "A"';
  assert.deepEqual(sqlMemberHints(sql, [...removed, 'Sales.Channel', 'Sales.city', 'Sales.a"b']), [
    'Sales.Channel',
    'Sales.a"b',
  ]);
  assert.deepEqual(sqlMemberHints('SELECT "Channel" FROM sales', removed), []);
});

test('ignores comments, strings, parameters, field aliases and function names', () => {
  const sql = `SELECT count(*) AS "revenue", COUNT(channel) product, 'it''s web' city
    FROM /* FROM orders_overview */ sales -- sales.web
    WHERE channel = :city AND channel <> 'sales.revenue'
    ORDER BY "revenue", product`;
  assert.deepEqual(sqlMemberHints(sql, removed), ['sales.channel']);
  assert.deepEqual(sqlMemberHints('SELECT unknown, COUNT(*) FROM sales', removed), []);
});

test('uses fields in WHERE even when a SELECT alias shadows the name in ORDER BY', () => {
  assert.deepEqual(sqlMemberHints('SELECT channel AS city FROM sales WHERE city IS NULL ORDER BY city', removed), [
    'sales.channel',
    'sales.city',
  ]);
  assert.deepEqual(sqlMemberHints('SELECT channel AS city FROM sales ORDER BY city', removed), ['sales.channel']);
  assert.deepEqual(sqlMemberHints('SELECT product FROM sales WHERE city = :channel', removed), [
    'sales.city',
    'sales.product',
  ]);
  assert.deepEqual(sqlMemberHints('SELECT /* channel /* hidden */ revenue */ city FROM sales', removed), []);
});

test('declines ambiguous or unsupported query shapes', () => {
  for (const sql of [
    'SELECT channel FROM sales, orders_overview',
    'SELECT channel FROM sales s LEFT JOIN orders_overview o ON s.channel=o.channel',
    'SELECT channel FROM sales WHERE channel IN (SELECT channel FROM orders_overview)',
    'WITH s AS (SELECT channel FROM sales) SELECT channel FROM s',
    'SELECT channel FROM sales UNION SELECT channel FROM orders_overview',
    'SELECT channel FROM sales; SELECT product FROM sales',
    'SELECT channel FROM public.sales',
  ])
    assert.deepEqual(sqlMemberHints(sql, removed), [], sql);
});

test('rejects invalid and oversized input', () => {
  const sql = 'SELECT channel FROM sales';
  for (const input of [
    null,
    undefined,
    12,
    { sql },
    '',
    'SELECT channel',
    'DELETE FROM sales WHERE channel = :city',
    sql + " WHERE channel = 'web",
    sql + ' /*',
    sql + ' WHERE (channel',
    sql + ' "alias',
    sql.padEnd(8193),
  ])
    assert.deepEqual(sqlMemberHints(input, removed), []);
  assert.deepEqual(sqlMemberHints(sql.padEnd(8192), removed), ['sales.channel']);
});
