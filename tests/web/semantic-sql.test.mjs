import { test } from 'node:test';
import assert from 'node:assert/strict';

const { asSql, equivalent } = await import(new URL('../../web/client/src/components/explore/semanticSql.js', import.meta.url).href);

const base = {
  measures: ['sales.revenue', 'sales.units'],
  dimensions: ['sales.channel'],
  timeDimensions: [{ dimension: 'sales.ordered_at', granularity: 'month', dateRange: ['2026-01-01', '2026-12-31'] }],
  filters: [{ member: 'sales.channel', operator: 'equals', values: ['Web'] }],
  order: { 'sales.revenue': 'desc' },
  limit: 100,
};

test('asSql builds the safe subset', () => {
  assert.equal(asSql(base),
    "SELECT channel, DATE_TRUNC('month', ordered_at) AS ordered_at_month, MEASURE(revenue) AS revenue, MEASURE(units) AS units FROM sales WHERE ordered_at >= '2026-01-01' AND ordered_at < '2027-01-01' AND channel = 'Web' GROUP BY 1, 2 ORDER BY 3 DESC LIMIT 100");
  assert.equal(asSql({ measures: ['sales.revenue'] }), 'SELECT MEASURE(revenue) AS revenue FROM sales');
  assert.equal(asSql({ measures: ['sales.revenue'], dimensions: ['sales.channel'], order: [['sales.channel', 'asc'], ['sales.revenue', 'desc']] }),
    'SELECT channel, MEASURE(revenue) AS revenue FROM sales GROUP BY 1 ORDER BY 1 ASC, 2 DESC');
});

test('asSql renders filters as quoted literals only', () => {
  const q = { measures: ['sales.revenue'], dimensions: ['sales.channel'], filters: [
    { member: 'sales.channel', operator: 'notEquals', values: ["O'Brien", 'Web'] },
    { member: 'sales.channel', operator: 'contains', values: ['10%_'] },
    { member: 'sales.channel', operator: 'notSet' },
  ] };
  assert.equal(asSql(q),
    "SELECT channel, MEASURE(revenue) AS revenue FROM sales WHERE (channel NOT IN ('O''Brien', 'Web') OR channel IS NULL) AND channel ILIKE '%10\\%\\_%' ESCAPE '\\' AND channel IS NULL GROUP BY 1");
  assert.equal(asSql({ measures: ['sales.revenue'], dimensions: ['sales.units'], filters: [{ member: 'sales.units', operator: 'gte', values: [5] }] }),
    'SELECT units, MEASURE(revenue) AS revenue FROM sales WHERE units >= 5 GROUP BY 1');
});

test('asSql returns null outside the safe subset', () => {
  for (const q of [
    null, [], 'x', {}, { measures: [] }, { measures: ['sales.revenue', 'orders.count'] },
    { measures: ['sales.revenue'], dimensions: ['sales.channel; DROP'] }, { measures: ['__user.revenue'] },
    { measures: ['sales.revenue'], segments: ['sales.vip'] }, { measures: ['sales.revenue'], params: [] },
    { measures: ['sales.revenue'], ungrouped: true }, { measures: ['sales.revenue'], limit: 0 },
    { measures: ['sales.revenue'], limit: 1.5 }, { measures: ['sales.revenue'], limit: '100' },
    { measures: ['sales.revenue'], filters: [{ member: 'sales.revenue', operator: 'gt', values: [1] }] },
    { measures: ['sales.revenue'], filters: [{ or: [{ member: 'sales.channel', operator: 'equals', values: ['Web'] }] }] },
    { measures: ['sales.revenue'], filters: [{ member: 'sales.channel', operator: 'equals', values: [] }] },
    { measures: ['sales.revenue'], filters: [{ member: 'sales.channel', operator: 'equals', values: [{ x: 1 }] }] },
    { measures: ['sales.revenue'], filters: [{ member: 'sales.channel', operator: 'gt', values: ['1; DROP'] }] },
    { measures: ['sales.revenue'], timeDimensions: [{ dimension: 'sales.ordered_at', granularity: 'month', dateRange: 'last 12 months' }] },
    { measures: ['sales.revenue'], timeDimensions: [{ dimension: 'sales.ordered_at', granularity: 'month', dateRange: ['2026-02-30', '2026-03-01'] }] },
    { measures: ['sales.revenue'], timeDimensions: [{ dimension: 'sales.ordered_at', dateRange: ['2026-01-01', '2026-02-01'] }] },
    { measures: ['sales.revenue'], order: { 'sales.channel': 'desc' } },
  ]) assert.equal(asSql(q), null, JSON.stringify(q));
  assert.equal(asSql(base).includes(':'), false);
});

test('equivalent checks roundtrip JSON queries conservatively', () => {
  assert.equal(equivalent(base, JSON.parse(JSON.stringify(base))), true);
  assert.equal(equivalent({ measures: ['sales.revenue'], order: { 'sales.revenue': 'desc' } },
    { measures: ['sales.revenue'], order: [['sales.revenue', 'desc']] }), true);
  assert.equal(equivalent({ measures: ['sales.revenue'], dimensions: ['sales.channel'], filters: [{ member: 'sales.channel', operator: 'equals', values: ['Web', 'Retail'] }] },
    { measures: ['sales.revenue'], dimensions: ['sales.channel'], filters: [{ member: 'sales.channel', operator: 'equals', values: ['Retail', 'Web'] }] }), true);
  assert.equal(equivalent(base, { ...base, limit: 101 }), false);
  assert.equal(equivalent(base, { ...base, measures: ['sales.units', 'sales.revenue'] }), false);
  assert.equal(equivalent({ measures: ['sales.revenue'], segments: [] }, { measures: ['sales.revenue'] }), false);
  assert.equal(equivalent(null, base), false);
  assert.equal(equivalent(base, null), false);
});

test('SQL date-only ends include leap day and negated comparisons preserve nulls', () => {
  const query = { ...base, timeDimensions: [{ ...base.timeDimensions[0], dateRange: ['2024-02-01', '2024-02-29'] }] };
  assert.match(asSql(query), /ordered_at < '2024-03-01'/);
  for (const [operator, expected] of [['notEquals', "channel <> 'Web'"], ['notContains', "channel NOT ILIKE '%Web%'"]]) {
    const sql = asSql({ ...query, filters: [{ member: 'sales.channel', operator, values: ['Web'] }] });
    assert.ok(sql.includes('(' + expected) && sql.includes(' OR channel IS NULL)'));
  }
});
