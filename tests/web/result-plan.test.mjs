// rankingQuery, rankedQuery and earlierQuery of web/client/src/components/result/plan.js (plan 2.7, package 1,
// step 3). Node's built-in test runner, no dependency:
//   node --test 'tests/web/*.test.mjs'

import { test } from 'node:test';
import assert from 'node:assert/strict';

const { rankingQuery, rankedQuery, earlierQuery } = await import(
  new URL('../../web/client/src/components/result/plan.js', import.meta.url).href);

const TOP = { n: 3, by: 'sales.channel', measure: 'sales.revenue', other: true };
const BASE_FILTER = { member: 'sales.country', operator: 'equals', values: ['DE'] };

function baseQuery(over = {}) {
  return {
    measures: ['sales.revenue', 'sales.gross_margin'],
    dimensions: ['sales.channel', 'sales.country'],
    timeDimensions: [{
      dimension: 'sales.ordered_at',
      granularity: 'month',
      dateRange: ['2026-10-01T00:00:00.000', '2026-12-31T23:59:59.999'],
    }],
    filters: [structuredClone(BASE_FILTER)],
    segments: ['sales.active'],
    timezone: 'Europe/Berlin',
    order: { 'sales.revenue': 'desc', 'sales.channel': 'asc' },
    limit: 100,
    ...over,
  };
}

function deepFreeze(value) {
  if (value && typeof value === 'object') {
    for (const child of Object.values(value)) deepFreeze(child);
    Object.freeze(value);
  }
  return value;
}

function frozenQuery(over) {
  return deepFreeze(baseQuery(over));
}

const snapshot = (value) => JSON.stringify(value);

test('rankingQuery: only by and the ranked measure, range without grouping, measure set, order, limit n', () => {
  const query = frozenQuery();
  const before = snapshot(query);
  const out = rankingQuery(query, TOP);
  assert.deepEqual(out.measures, ['sales.revenue']);
  assert.deepEqual(out.dimensions, ['sales.channel']);
  assert.deepEqual(out.timeDimensions, [{
    dimension: 'sales.ordered_at',
    dateRange: ['2026-10-01T00:00:00.000', '2026-12-31T23:59:59.999'],
  }]);
  assert.deepEqual(out.filters, [BASE_FILTER, { member: 'sales.revenue', operator: 'set' }]);
  assert.deepEqual(out.order, [['sales.revenue', 'desc'], ['sales.channel', 'asc']]);
  assert.equal(out.limit, 3);
  assert.deepEqual(out.segments, ['sales.active']);
  assert.equal(out.timezone, 'Europe/Berlin');
  assert.equal(snapshot(query), before, 'input unchanged');
  assert.notEqual(out, query);
  assert.notEqual(out.timeDimensions[0], query.timeDimensions[0]);
  assert.notEqual(out.filters[0], query.filters[0]);
});

test('rankingQuery: a relative date range is kept as words, and no filters gains one entry', () => {
  const query = frozenQuery({
    timeDimensions: [{ dimension: 'sales.ordered_at', granularity: 'month', dateRange: 'this quarter' }],
    filters: undefined,
  });
  const out = rankingQuery(query, TOP);
  assert.deepEqual(out.timeDimensions, [{ dimension: 'sales.ordered_at', dateRange: 'this quarter' }]);
  assert.deepEqual(out.filters, [{ member: 'sales.revenue', operator: 'set' }]);
});

test('rankingQuery: a query without time dimensions gains none', () => {
  const out = rankingQuery(frozenQuery({ timeDimensions: undefined }), TOP);
  assert.equal(out.timeDimensions, undefined);
  assert.equal(out.limit, 3);
});

test('rankedQuery main: the report query narrowed to the ranked values, limit 5000', () => {
  const query = frozenQuery();
  const before = snapshot(query);
  const out = rankedQuery(query, TOP, ['Web', 'Store']);
  assert.deepEqual(out.measures, query.measures);
  assert.deepEqual(out.dimensions, query.dimensions);
  assert.deepEqual(out.timeDimensions, query.timeDimensions);
  assert.deepEqual(out.filters, [
    BASE_FILTER,
    { member: 'sales.channel', operator: 'equals', values: ['Web', 'Store'] },
  ]);
  assert.deepEqual(out.order, query.order, 'main keeps the order, including by');
  assert.equal(out.limit, 5000);
  assert.deepEqual(out.segments, ['sales.active']);
  assert.equal(out.timezone, 'Europe/Berlin');
  assert.equal(snapshot(query), before, 'input unchanged');
});

test('rankedQuery main: a NULL among the ranked values is matched with notSet', () => {
  const out = rankedQuery(frozenQuery(), TOP, ['Web', null]);
  assert.deepEqual(out.filters.at(-1), {
    or: [
      { member: 'sales.channel', operator: 'equals', values: ['Web'] },
      { member: 'sales.channel', operator: 'notSet' },
    ],
  });
  assert.equal(out.limit, 5000);
});

test('rankedQuery main: NULL as the only ranked value is notSet alone', () => {
  const out = rankedQuery(frozenQuery(), TOP, [null]);
  assert.deepEqual(out.filters.at(-1), { member: 'sales.channel', operator: 'notSet' });
});

test('rankedQuery main: no ranked values matches nothing, with an empty equals', () => {
  const out = rankedQuery(frozenQuery(), TOP, []);
  assert.deepEqual(out.filters.at(-1), { member: 'sales.channel', operator: 'equals', values: [] });
});

test('rankedQuery Other: notEquals with notSet, so a NULL group falls to Other', () => {
  const out = rankedQuery(frozenQuery(), TOP, ['Web', 'Store'], true);
  assert.deepEqual(out.dimensions, ["sales.country"]);
  assert.deepEqual(out.filters.at(-1), {
    or: [
      { member: 'sales.channel', operator: 'notEquals', values: ['Web', 'Store'] },
      { member: 'sales.channel', operator: 'notSet' },
    ],
  });
  assert.equal(out.limit, 5000);
});

test('rankedQuery Other: a NULL among the ranked values keeps Other to set values', () => {
  const out = rankedQuery(frozenQuery(), TOP, ['Web', null], true);
  assert.deepEqual(out.filters.at(-1), {
    and: [
      { member: 'sales.channel', operator: 'notEquals', values: ['Web'] },
      { member: 'sales.channel', operator: 'set' },
    ],
  });
});

test('rankedQuery Other: NULL as the only ranked value is set alone', () => {
  const out = rankedQuery(frozenQuery(), TOP, [null], true);
  assert.deepEqual(out.filters.at(-1), { member: 'sales.channel', operator: 'set' });
});

test('rankedQuery Other: no ranked values restricts nothing', () => {
  const out = rankedQuery(frozenQuery(), TOP, [], true);
  assert.deepEqual(out.filters, [BASE_FILTER]);
  assert.equal(out.limit, 5000);
});

test('rankedQuery Other: an order that names by goes, in object form', () => {
  const out = rankedQuery(frozenQuery(), TOP, ['Web'], true);
  assert.deepEqual(out.order, { 'sales.revenue': 'desc' });
  const only = rankedQuery(frozenQuery({ order: { 'sales.channel': 'asc' } }), TOP, ['Web'], true);
  assert.equal('order' in only, false);
});

test('rankedQuery Other: an order that names by goes, in array form', () => {
  const out = rankedQuery(frozenQuery({
    order: [['sales.revenue', 'desc'], ['sales.channel', 'asc'], ['sales.country', 'desc']],
  }), TOP, ['Web'], true);
  assert.deepEqual(out.order, [['sales.revenue', 'desc'], ['sales.country', 'desc']]);
  const only = rankedQuery(frozenQuery({ order: [['sales.channel', 'asc']] }), TOP, ['Web'], true);
  assert.equal('order' in only, false);
});

test('rankedQuery: numbers and booleans keep their type in the filter values', () => {
  const top = { n: 2, by: 'sales.score', measure: 'sales.revenue', other: true };
  const out = rankedQuery(frozenQuery(), top, [5, 2.5, true, null]);
  assert.deepEqual(out.filters.at(-1), {
    or: [
      { member: 'sales.score', operator: 'equals', values: [5, 2.5, true] },
      { member: 'sales.score', operator: 'notSet' },
    ],
  });
});

test('earlierQuery: the range is replaced, grouping kept, limit 5000, the rest kept', () => {
  const query = frozenQuery();
  const before = snapshot(query);
  const out = earlierQuery(query, { from: '2026-07-01', to: '2026-09-30' });
  assert.deepEqual(out.timeDimensions, [{
    dimension: 'sales.ordered_at',
    granularity: 'month',
    dateRange: ['2026-07-01', '2026-09-30'],
  }]);
  assert.equal(out.limit, 5000);
  assert.deepEqual(out.filters, [BASE_FILTER]);
  assert.deepEqual(out.order, query.order);
  assert.deepEqual(out.measures, query.measures);
  assert.equal(snapshot(query), before, 'input unchanged');
});

test('earlierQuery: a relative range is replaced too, and a dimension without a range is left alone', () => {
  const query = frozenQuery({
    timeDimensions: [
      { dimension: 'sales.ordered_at', granularity: 'month', dateRange: 'this quarter' },
      { dimension: 'sales.shipped_at' },
    ],
  });
  const out = earlierQuery(query, { from: '2026-07-01', to: '2026-09-30' });
  assert.deepEqual(out.timeDimensions, [
    { dimension: 'sales.ordered_at', granularity: 'month', dateRange: ['2026-07-01', '2026-09-30'] },
    { dimension: 'sales.shipped_at' },
  ]);
});

test('earlierQuery: a ranked query keeps its filter and order through the earlier range', () => {
  const main = rankedQuery(frozenQuery(), TOP, ['Web']);
  const out = earlierQuery(deepFreeze(main), { from: '2026-07-01', to: '2026-09-30' });
  assert.deepEqual(out.timeDimensions[0].dateRange, ['2026-07-01', '2026-09-30']);
  assert.deepEqual(out.filters.at(-1), { member: 'sales.channel', operator: 'equals', values: ['Web'] });
  assert.equal(out.limit, 5000);
});

test('no output shares state with its input', () => {
  const query = frozenQuery();
  const out = rankingQuery(query, TOP);
  out.filters[0].values.push('FR');
  out.timeDimensions[0].dateRange.push('x');
  out.measures.push('sales.other');
  assert.deepEqual(query.filters[0].values, ['DE']);
  assert.equal(query.timeDimensions[0].dateRange.length, 2);
  assert.equal(query.measures.length, 2);
});
