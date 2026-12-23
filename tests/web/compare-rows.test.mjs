import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compareRows } from '../../web/client/src/components/result/compareRows.js';

const MONTH_QUERY = {
  measures: ['sales.revenue', 'sales.gross_margin'],
  dimensions: ['sales.channel'],
  timeDimensions: [{ dimension: 'sales.ordered_at', granularity: 'month', dateRange: ['2026-10-01', '2026-12-31'] }],
};

test('grouped month: earlier values land on the mapped period, by channel', () => {
  const rows = [
    { 'sales.ordered_at.month': '2026-10-01T00:00:00.000', 'sales.ordered_at': '2026-10-01T00:00:00.000', 'sales.channel': 'Web', 'sales.revenue': '120', 'sales.gross_margin': null },
    { 'sales.ordered_at.month': '2026-12-01T00:00:00.000', 'sales.ordered_at': '2026-12-01T00:00:00.000', 'sales.channel': 'Web', 'sales.revenue': '90', 'sales.gross_margin': null },
    { 'sales.ordered_at.month': '2026-12-01T00:00:00.000', 'sales.ordered_at': '2026-12-01T00:00:00.000', 'sales.channel': 'Other', 'sales.revenue': '30', 'sales.gross_margin': null },
  ];
  const earlier = [
    { 'sales.ordered_at.month': '2026-07-01T00:00:00.000', 'sales.ordered_at': '2026-07-01T00:00:00.000', 'sales.channel': 'Web', 'sales.revenue': '100', 'sales.gross_margin': null },
    { 'sales.ordered_at.month': '2026-09-01T00:00:00.000', 'sales.ordered_at': '2026-09-01T00:00:00.000', 'sales.channel': 'Web', 'sales.revenue': '0', 'sales.gross_margin': null },
    { 'sales.ordered_at.month': '2026-09-01T00:00:00.000', 'sales.ordered_at': '2026-09-01T00:00:00.000', 'sales.channel': 'Other', 'sales.revenue': '40', 'sales.gross_margin': null },
  ];
  const out = compareRows({ rows, earlier, query: MONTH_QUERY, pairs: [['2026-10-01', '2026-07-01'], ['2026-12-01', '2026-09-01']] });
  assert.equal(out[0]['sales.revenue~previous'], '100');
  assert.equal(out[0]['sales.gross_margin~previous'], null);
  assert.equal(out[1]['sales.revenue~previous'], '0');
  assert.equal(out[2]['sales.revenue~previous'], '40');
  assert.notEqual(out[0], rows[0]);
  assert.equal(Object.hasOwn(rows[0], 'sales.revenue~previous'), false);
  assert.equal(out[0]['sales.revenue'], '120');
});

test('unmapped period, null pair and missing earlier group give null', () => {
  const rows = [
    { 'sales.ordered_at.month': '2026-11-01T00:00:00.000', 'sales.channel': 'Web', 'sales.revenue': '1' },
    { 'sales.ordered_at.month': '2026-10-01T00:00:00.000', 'sales.channel': 'Web', 'sales.revenue': '1' },
    { 'sales.ordered_at.month': '2026-12-01T00:00:00.000', 'sales.channel': 'Web', 'sales.revenue': '1' },
  ];
  const earlier = [
    { 'sales.ordered_at.month': '2026-09-01T00:00:00.000', 'sales.channel': 'Web', 'sales.revenue': '9' },
  ];
  const out = compareRows({
    rows, earlier, query: MONTH_QUERY,
    pairs: [['2026-10-01', '2026-07-01'], ['2026-11-01', null], ['2026-12-01', '2026-09-01']],
  });
  // 2026-12-01 maps to 2026-09-01 but the earlier row has no gross_margin key.
  assert.equal(out[2]['sales.revenue~previous'], '9');
  assert.equal(out[2]['sales.gross_margin~previous'], null);
  for (const i of [0, 1]) {
    assert.equal(out[i]['sales.revenue~previous'], null, String(i));
    assert.equal(out[i]['sales.gross_margin~previous'], null, String(i));
  }
});

test('raw time key is used when the grouped key is absent', () => {
  const rows = [{ 'sales.ordered_at': '2026-10-01T00:00:00.000', 'sales.channel': 'Web', 'sales.revenue': '120' }];
  const earlier = [{ 'sales.ordered_at': '2026-07-01T00:00:00.000', 'sales.channel': 'Web', 'sales.revenue': '100' }];
  const out = compareRows({ rows, earlier, query: MONTH_QUERY, pairs: [['2026-10-01', '2026-07-01']] });
  assert.equal(out[0]['sales.revenue~previous'], '100');
});

test('no grouping: match on dimensions only, ignoring the time value', () => {
  const query = {
    measures: ['sales.revenue'],
    dimensions: ['sales.channel'],
    timeDimensions: [{ dimension: 'sales.ordered_at', dateRange: ['2026-10-01', '2026-12-31'] }],
  };
  const rows = [{ 'sales.ordered_at': '2026-10-01T00:00:00.000', 'sales.channel': 'Web', 'sales.revenue': '120' }];
  const earlier = [{ 'sales.ordered_at': '2026-07-01T00:00:00.000', 'sales.channel': 'Web', 'sales.revenue': '100' }];
  const out = compareRows({ rows, earlier, query, pairs: [] });
  assert.equal(out[0]['sales.revenue~previous'], '100');
});

test('numeric dimensions normalize, but string "05" is not "5"', () => {
  const query = {
    measures: ['sales.revenue'],
    dimensions: ['sales.store_id'],
    timeDimensions: [{ dimension: 'sales.ordered_at', granularity: 'month' }],
  };
  const pairs = [['2026-10-01', '2026-07-01']];
  const current = (id) => ({ 'sales.ordered_at.month': '2026-10-01T00:00:00.000', 'sales.store_id': id, 'sales.revenue': '1' });
  const previous = (id, revenue) => ({ 'sales.ordered_at.month': '2026-07-01T00:00:00.000', 'sales.store_id': id, 'sales.revenue': revenue });
  const cases = [
    [5, '5.0', 'a'],
    ['5', 5, 'b'],
    [5.5, '5.50', 'c'],
    ['05', '05', 'd'],
    [true, 'true', 'e'],
  ];
  for (const [currentId, earlierId, revenue] of cases) {
    const [out] = compareRows({ rows: [current(currentId)], earlier: [previous(earlierId, revenue)], query, pairs });
    assert.equal(out['sales.revenue~previous'], revenue, `${String(currentId)} vs ${String(earlierId)}`);
  }
  for (const [currentId, earlierId] of [['05', '5'], ['5', '05'], [5, '05'], ['05', 5]]) {
    const [out] = compareRows({ rows: [current(currentId)], earlier: [previous(earlierId, 'x')], query, pairs });
    assert.equal(out['sales.revenue~previous'], null, `${String(currentId)} vs ${String(earlierId)}`);
  }
});

test('no earlier rows, and a measure absent from the earlier row, give null', () => {
  const rows = [{ 'sales.ordered_at.month': '2026-10-01T00:00:00.000', 'sales.channel': 'Web', 'sales.revenue': '120' }];
  const pairs = [['2026-10-01', '2026-07-01']];
  assert.deepEqual(
    compareRows({ rows, earlier: [], query: MONTH_QUERY, pairs }).map((r) => r['sales.revenue~previous']),
    [null],
  );
  const earlier = [{ 'sales.ordered_at.month': '2026-07-01T00:00:00.000', 'sales.channel': 'Web' }];
  assert.deepEqual(
    compareRows({ rows, earlier, query: MONTH_QUERY, pairs }).map((r) => [r['sales.revenue~previous'], r['sales.gross_margin~previous']]),
    [[null, null]],
  );
});

test('inputs are cloned, not mutated', () => {
  const rows = [{ 'sales.ordered_at.month': '2026-10-01T00:00:00.000', 'sales.channel': 'Web', 'sales.revenue': '120' }];
  const snapshot = JSON.stringify(rows);
  const out = compareRows({ rows, earlier: [], query: MONTH_QUERY, pairs: [] });
  assert.equal(JSON.stringify(rows), snapshot);
  assert.notEqual(out[0], rows[0]);
  assert.deepEqual(out[0], { ...rows[0], 'sales.revenue~previous': null, 'sales.gross_margin~previous': null });
});

test('numeric-looking string codes retain their identity across periods', () => {
  const query = { measures: ['sales.units'], dimensions: ['sales.code'] };
  const members = new Map([['sales.code', { type: 'string' }]]);
  const rows = ['1.1', '1.10'].map((code, i) => ({ 'sales.code': code, 'sales.units': i + 1 }));
  const result = compareRows({ query, members, rows, earlier: rows.slice().reverse() });
  assert.deepEqual(result.map(r => r['sales.units~previous']), [1, 2]);
});
