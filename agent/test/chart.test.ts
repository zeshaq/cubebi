import assert from 'node:assert/strict';
import { test } from 'node:test';
import { toChart, toChartTool } from '../src/chart.js';

const base = 'http://cube:4000';
const token = 'synthetic-developer';
const signal = new AbortController().signal;
const input = { sql: 'SELECT city, MEASURE(revenue) FROM sales GROUP BY 1' };
const measures = ['sales.revenue'];
const dimensions = ['sales.city'];
const timeDimensions = [{ dimension: 'sales.ordered_at', granularity: 'month' }];

test('the model supplies only a single SELECT and cannot replace the Cube identity or endpoint', async t => {
  assert.equal(toChartTool.name, 'to_chart');
  assert.equal(toChartTool.strict, true);
  assert.deepEqual(toChartTool.input_schema, {
    type: 'object', properties: { sql: { type: 'string' } }, required: ['sql'], additionalProperties: false,
  });
  const send = t.mock.method(globalThis, 'fetch', async () => { throw new Error(); });
  for (const invalid of [null, undefined, 'SELECT 1', [], {}, { sql: 1 }, { sql: ' ' }, { sql: 'DELETE FROM sales' },
    { sql: `SELECT city AS "city'" FROM sales WHERE __user = 'other'` },
    { sql: "SELECT city FROM sales WHERE __user = 'other'" }, { sql: 'SELECT "__USER" FROM sales' }, { ...input, token },
    { ...input, cubeUrl: base }, { ...input, cubeToken: 'forged' }, { sql: 'SELECT 1; SELECT 2' }, { sql: 'SELECT ' + 'x'.repeat(8192) }]) {
    const result = await toChart(base, token, invalid, signal);
    assert.deepEqual(Object.keys(result), ['error']);
    assert.ok('error' in result && result.error.length > 0);
  }
  assert.ok('error' in await toChart(base, '', input, signal));
  await assert.rejects(toChart(base, token, input, AbortSignal.abort()), { name: 'AbortError' });
  assert.equal(send.mock.callCount(), 0);
});

test('converted fields round-trip through Explore without losing filters, sort or limits', async t => {
  // The client modules are plain JS. Exercise the actual field editor contract without shipping it in the agent.
  const components = new URL('../../../web/client/src/components/', import.meta.url);
  const { normalize, toCubeQuery } = await import(new URL('exploreQuery.js', components).href);
  const { equivalent } = await import(new URL('explore/semanticSql.js', components).href);
  const cases = [
    [{ measures, dimensions, order: [] }, 'bar'],
    [{ measures, dimensions, filters: [{ member: 'sales.city', operator: 'equals', values: ['Paris'] }],
      order: [['sales.revenue', 'desc']], limit: 5 }, 'bar'],
    [{ measures, dimensions: [], timeDimensions, order: [['sales.ordered_at', 'asc']], limit: 10 }, 'line'],
    [{ measures, timeDimensions: [{ dimension: 'sales.ordered_at', granularity: 'day', dateRange: ['2024-02-29', '2024-03-01'] }],
      order: { 'sales.ordered_at': 'desc' } }, 'line'],
    [{ measures }, 'kpi'],
    [{ measures: ['sales.a', 'sales.b', 'sales.c', 'sales.d', 'sales.e'] }, 'table'],
    [{ dimensions }, 'table'],
    [{ measures, dimensions, timeDimensions }, 'table'],
    [{ measures: [...measures, 'sales.units'], dimensions }, 'table'],
  ] as const;
  let result: unknown;
  const send = t.mock.method(globalThis, 'fetch', async (url: URL, init: RequestInit) => {
    assert.equal(String(url), base + '/cubejs-api/v1/convert-query');
    assert.equal(init.method, 'POST');
    assert.equal(init.redirect, 'error');
    assert.equal(new Headers(init.headers).get('content-type'), 'application/json');
    assert.equal(new Headers(init.headers).get('authorization'), token);
    assert.deepEqual(JSON.parse(String(init.body)), { input: 'sql', output: 'rest', query: input.sql });
    return Response.json(result);
  });
  for (const [query, chartType] of cases) {
    result = { status: 'ok', query: { ...query, segments: [] } };
    const chart = await toChart(base, token, input, signal);
    assert.deepEqual(chart, { query, chartType });
    const edited = toCubeQuery(normalize(chart.query));
    assert.ok(equivalent({ limit: edited.limit, ...chart.query }, edited));
  }
  assert.equal(send.mock.callCount(), cases.length);
});

test('a chart cannot split a combined total just to make a filter editable', async t => {
  const sql = "SELECT city, MEASURE(revenue) FROM sales WHERE color IN ('red', 'blue') GROUP BY city";
  const filters = [{ member: 'sales.color', operator: 'equals', values: ['red', 'blue'] }];
  const send = t.mock.method(globalThis, 'fetch', async (_url: URL, init: RequestInit) => {
    assert.equal(JSON.parse(String(init.body)).query, sql);
    return Response.json({ status: 'ok', query: { measures, dimensions, filters } });
  });
  assert.match(toChartTool.description, /exact SELECT.*Preserve the filters and grouping/);
  assert.doesNotMatch(toChartTool.description, /include .*filtered dimensions/i);
  const result = await toChart(base, token, { sql }, signal);
  assert.ok('error' in result);
  assert.match(result.error, /Keep the original table.*Do not change the query/);
  assert.equal(send.mock.callCount(), 1);
});

test('unsupported or malformed Cube responses cannot drop constraints or expose upstream details', async t => {
  let next: Response;
  t.mock.method(globalThis, 'fetch', async () => next);
  const invalid = [null, {}, { measures: 'sales.revenue' }, { measures: [null] }, { measures, dimensions: ['other.name'] },
    { measures, segments: ['sales.staff'] }, { measures, order: [['sales.revenue', 'wrong']] },
    { measures, filters: [{ member: 'sales.city', operator: 'equals', values: ['Paris'] }] },
    { measures, dimensions, filters: [{ member: 'sales.city', operator: 'equals', values: [] }] },
    { measures, dimensions, filters: [{ member: 'sales.city', operator: 'set', values: ['Paris'] }] },
    { measures, timeDimensions: [{ dimension: 'sales.ordered_at', granularity: 'day', dateRange: ['2023-02-29', '2023-03-01'] }] },
    { measures, limit: 0 }, { measures, filters: [{ or: [] }] }, { measures, offset: 3 },
    { measures, timeDimensions: [{ dimension: 'sales.date', granularity: 'wrong' }] }];
  for (next of [
    ...invalid.map(query => Response.json({ status: 'ok', query })),
    Response.json({ status: 'ok', query: { measures }, error: 'private' }),
    Response.json({ status: 'failed', reason: 'private', query: { measures } }),
    new Response('private', { status: 403 }), new Response('private'),
    Response.json({ status: 'ok', query: { measures }, extra: 'x'.repeat(65536) }),
  ]) {
    const result = await toChart(base, token, input, signal);
    assert.ok('error' in result);
    assert.doesNotMatch(result.error, /private|synthetic-developer/);
  }
});

test('reject conversions that silently lose a predicate, sort or row limit', async t => {
  let query: unknown = { measures, dimensions, order: [], segments: [] };
  t.mock.method(globalThis, 'fetch', async () => Response.json({ status: 'ok', query }));
  for (const sql of [
    "SELECT city FROM sales WHERE city = 'Paris'",
    input.sql + ' ORDER BY 1',
    input.sql + ' LIMIT 5',
    input.sql + ' LIMIT 5 OFFSET 1',
    input.sql + ' HAVING count(*) > 1',
  ]) assert.ok('error' in await toChart(base, token, { sql }, signal));
  query = { measures, dimensions, order: [['sales.city', 'asc']], limit: 10,
    filters: [{ member: 'sales.city', operator: 'equals', values: ['Paris'] }] };
  const sql = "SELECT city, MEASURE(revenue) FROM sales WHERE city = 'Paris' GROUP BY 1 ORDER BY 1 LIMIT ";
  assert.ok('error' in await toChart(base, token, { sql: sql + 5 }, signal));
  assert.deepEqual(await toChart(base, token, { sql: sql + 10 }, signal), { query, chartType: 'bar' });
});

test('network failures cannot echo an address or the credential', async t => {
  t.mock.method(globalThis, 'fetch', async () => { throw new Error('Failed to reach ' + base + ' with ' + token); });
  const result = await toChart(base, token, input, signal);
  assert.ok('error' in result);
  assert.doesNotMatch(result.error, /cube:4000|synthetic-developer/);
});

test('caller cancellation also aborts the conversion request', async t => {
  const controller = new AbortController();
  t.mock.method(globalThis, 'fetch', async (_url: URL, init: RequestInit) => {
    controller.abort();
    init.signal!.throwIfAborted();
    return Response.json({});
  });
  await assert.rejects(toChart(base, token, input, controller.signal), { name: 'AbortError' });
});
