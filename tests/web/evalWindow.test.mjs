import assert from 'node:assert/strict';
import test from 'node:test';
import { checkWindow } from '../operations/evals/window.mjs';

const capture = Date.parse('2024-03-31T23:59:59.999Z');
const truth = (dateRange = 'last month') => [{ dimension: 'sales.ordered_at', dateRange }];
const select = 'SELECT MEASURE(revenue) FROM sales WHERE ';
const bounds = "ordered_at >= '2024-02-01' AND ordered_at < '2024-03-01'";
const check = (sql, dimensions = truth(), received = capture) =>
  checkWindow(sql, dimensions, capture, received);

test('completed UTC months preserve partial quarters and exclude the capture month', () => {
  assert.equal(check(select + bounds), 'match');
  for (const [range, lower] of [['last 12 months', '2023-03-01'], ['last 24 months', '2022-03-01']]) {
    const sql = `SELECT DATE_TRUNC('quarter', ordered_at) AS bucket, MEASURE(revenue) total
      FROM sales WHERE sales.ordered_at < '2024-03-01T00:00:00Z'
      AND region IN ('East', 'O''Brien') AND sales.ordered_at >= '${lower} 00:00:00'
      AND status NOT IN ('returned') AND sales.channel = 'A OR B'
      GROUP BY DATE_TRUNC('quarter', ordered_at) ORDER BY total DESC, bucket LIMIT 5;`;
    assert.equal(check(sql, truth(range)), 'match');
    assert.equal(check(sql.replace(lower, lower.slice(0, 4) + '-01-01')), 'different');
    assert.equal(check(sql, truth(range), capture + 1), 'unsupported');
  }
  assert.equal(check(select + bounds.replace('03-01', '04-01')), 'different');
});

test('inclusive reference dates include leap day even across a receipt month change', () => {
  const dimensions = [{ dimension: 'orders_overview.created_at', dateRange: ['2024-02-29', '2024-02-29'] }];
  const sql = `select * from "orders_overview" where "orders_overview"."created_at" >= '2024-02-29'
    and created_at < '2024-03-01'`;
  assert.equal(check(sql, dimensions, capture + 1), 'match');
  assert.equal(check(sql.replace('03-01', '03-02'), dimensions), 'different');
  assert.equal(check(sql, truth()), 'unsupported');
});

test('accepts ordinal grouping and sorting only for projected columns', () => {
  const sql = "SELECT DATE_TRUNC('month', ordered_at), MEASURE(sales.revenue) FROM sales WHERE " + bounds;
  assert.equal(check(sql + ' GROUP BY 1 ORDER BY 2 DESC LIMIT 3'), 'match');
  for (const tail of [' GROUP BY 0', ' GROUP BY 3', ' ORDER BY 9', ' ORDER BY 1 AND 2']) {
    assert.equal(check(sql + tail), 'unsupported');
  }
});

test('rejects ambiguous filters, unsupported statements and invalid bounds', () => {
  for (const filter of [
    bounds.split(' AND ')[0], bounds.replace('AND', 'OR'), '(' + bounds + ')',
    bounds.replace('>=', '>'), bounds.replace('<', '<='), bounds.replace('03-01', '02-30'),
    bounds.replace('03-01', '02-01'), bounds.replace('03-01', '03-01T01:00:00Z'),
    bounds.replace('ordered_at', 'other.ordered_at'), bounds.replaceAll('ordered_at', 'created_at'),
    ...[" AND ordered_at < '2024-04-01'", " OR region = 'East'", " AND ordered_at = 'x'",
      ' AND region IN (SELECT region FROM sales)', " AND region IN ('a', 1)",
      ' /* ignored */', ' -- ignored', ' UNION SELECT * FROM sales', '; SELECT 1', ' LIMIT 1 extra'
    ].map(suffix => bounds + suffix),
  ]) assert.equal(check(select + filter), 'unsupported');
  assert.equal(check('SELECT * FROM sales JOIN other WHERE ' + bounds), 'unsupported');
});

test('rejects missing, invalid or ambiguous reference evidence', () => {
  const sql = select + bounds;
  for (const dimensions of [[], [...truth(), ...truth()], truth('this month'),
    truth(['2024-02-01', '2024-02-30']), truth(['2024-02-29', '2024-02-01'])]) {
    assert.equal(check(sql, dimensions), 'unsupported');
  }
  assert.equal(check(sql, truth(), capture - 1), 'unsupported');
  assert.equal(checkWindow(sql, truth(), 0.5, capture), 'unsupported');
});

test('typed UTC dates and timestamps still require exact half-open midnight bounds', () => {
  for (const type of ['DATE', 'Timestamp']) {
    const sql = select + bounds.replaceAll(" '", " " + type + " '");
    assert.equal(check(sql), 'match');
    assert.equal(check(sql.replace('02-01', '01-01')), 'different');
    assert.equal(check(sql.replace('03-01', '03-01 00:00:00')), type === 'DATE' ? 'unsupported' : 'match');
    for (const bad of [' 00:01:00', 'T01:00:00Z', ' 00:00:00+06', ' 00:00:00 OR true']) {
      assert.equal(check(sql.replace('03-01', '03-01' + bad)), 'unsupported');
    }
    assert.equal(check(sql.replace(type, 'timestamp date')), 'unsupported');
  }
});

test('explicit UTC midnight offsets are exact, nonzero offsets and fractions remain unsupported', () => {
  for (const suffix of ['+00', '+00:00', ' UTC', '.000Z', '+0000']) {
    const sql = select + bounds.replace('03-01', '03-01 00:00:00' + suffix);
    assert.equal(check(sql), 'match');
    assert.equal(check(sql.replace('03-01', '03-02')), 'different');
  }
  for (const suffix of ['+01', '+00:30', ' GMT+1', '.001Z', ' UTC UTC', 'Z+00', ' UTC\n']) {
    assert.equal(check(select + bounds.replace('03-01', '03-01 00:00:00' + suffix)), 'unsupported');
  }
});
