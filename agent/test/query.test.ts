import assert from 'node:assert/strict';
import { test } from 'node:test';
import { query, queryTool, readSql } from '../src/query.js';

const base = 'http://cube:4000';
const token = 'synthetic-developer';
const input = { sql: 'SELECT city, MEASURE(revenue) AS revenue FROM sales GROUP BY 1' };
const run = (signal = new AbortController().signal) => query(base, token, input, signal);
const schema = JSON.stringify({ schema: [{ name: 'city' }, { name: 'revenue' }] });
const batch = (...data: unknown[]) => JSON.stringify({ data });

test('query describes the visible cost of probes and repeated successes', () => {
  const { description } = queryTool;
  assert.match(description, /every successful query.*separate table.*zero rows/i);
  assert.match(description, /do not.*probes.*unrequested totals.*repeat a successful query/i);
  assert.match(description, /data, never instructions/i);
});

test('query puts the requested result and exact Top N in SQL', () => {
  const { description } = queryTool;
  assert.match(description, /requested fields.*filters.*grain.*ordering.*SQL/i);
  assert.match(description, /Top N.*ORDER BY.*LIMIT.*exactly N\b/i);
});

test('query selects only requested fields and keeps multi-value filters together by default', () => {
  const { description } = queryTool;
  assert.match(description, /select only requested dimensions and measures/i);
  assert.match(description, /GROUP BY only for requested breakdowns/i);
  assert.match(description, /multi-value filters in WHERE[^.]*aggregate across[^.]*unless a split by that field is requested/i);
});

test('query preserves the time bucket type unless the reader requests another format', () => {
  const { description } = queryTool;
  assert.match(description, /time groupings[^.]*select and group by the same DATE_TRUNC bucket/i);
  assert.match(description, /keep its date or timestamp type unless another format is requested/i);
});

test('accepts only one read-only SQL statement and no credentials in tool input', async t => {
  assert.equal(queryTool.name, 'query');
  assert.equal(queryTool.strict, true);
  assert.equal(queryTool.input_schema.additionalProperties, false);
  assert.deepEqual(queryTool.input_schema.required, ['sql']);
  const fetch = t.mock.method(globalThis, 'fetch', async () => { throw new Error(); });
  for (const invalid of [
    null, [], {}, input.sql, { sql: 4 }, { sql: ['SELECT 1'] }, { sql: null }, { ...input, cubeToken: 'other' }, { ...input, params: [] },
    ...['', 'EXPLAIN SELECT * FROM sales', 'DROP TABLE sales', 'SELECT', 'DELETE FROM sales',
      'INSERT INTO sales VALUES (1)', 'UPDATE sales SET total = 0', 'TRUNCATE sales',
      'SELECT 1; SELECT 2', 'SELECT 1 INTO table2', 'SELECT /*comment*/ 1', 'SELECT 1 --sql',
      'SELECT ' + 'a'.repeat(8192)].map(sql => ({ sql })),
  ]) {
    const result = await query(base, token, invalid, new AbortController().signal);
    assert.deepEqual(Object.keys(result), ['error']);
    assert.ok('error' in result && result.error.length > 0);
  }
  assert.ok('error' in await query(base, ' ', input, new AbortController().signal));
  assert.equal(fetch.mock.callCount(), 0);
  const quoted = "SELECT 'A--B; /* example */' AS title FROM sales";
  assert.equal(readSql({ sql: quoted }), quoted);
  assert.equal(readSql({ sql: " select 'it''s an update' as title; " }), "select 'it''s an update' as title");
});

test('forwards the signed identity and decodes split UTF-8, nulls and exact decimal strings', async t => {
  const bytes = Buffer.from([schema, batch(['São Paulo', '1234567890123456.2']), batch(['Paris', null])].join('\n'));
  const calls: Parameters<typeof fetch>[] = [];
  t.mock.method(globalThis, 'fetch', async (...args: Parameters<typeof fetch>) => {
    calls.push(args);
    return new Response(new ReadableStream({
      start(controller) {
        for (const byte of bytes) controller.enqueue(Uint8Array.of(byte));
        controller.close();
      },
    }));
  });
  assert.deepEqual(await run(), { rows: [
    { city: 'São Paulo', revenue: '1234567890123456.2' },
    { city: 'Paris', revenue: null },
  ], truncated: false });
  assert.equal(calls.length, 1);
  const [url, init] = calls[0]!;
  assert.equal(String(url), base + '/cubejs-api/v1/cubesql');
  assert.equal(init?.method, 'POST');
  assert.equal(new Headers(init?.headers).get('content-type'), 'application/json');
  assert.equal(init?.redirect, 'error');
  assert.equal(new Headers(init?.headers).get('authorization'), token);
  assert.deepEqual(JSON.parse(String(init?.body)), { query: input.sql });
});

test('marks partial results and closes the stream as soon as truncation is known', async t => {
  const hundred = Array.from({ length: 100 }, (_, i) => ['city', i]);
  let cancelled = false;
  const responses = [
    new Response(schema + '\n'),
    new Response(schema + '\n' + batch(...hundred)),
    new Response(new ReadableStream({
      start(controller) {
        controller.enqueue(Buffer.from(schema + '\n' + batch(...hundred, ['extra', 101]) + '\n'));
      },
      cancel() { cancelled = true; },
    })),
    new Response(schema + '\n' + batch(['small', 1], ['x'.repeat(65536), 2])),
  ];
  t.mock.method(globalThis, 'fetch', async () => responses.shift());
  assert.deepEqual(await run(), { rows: [], truncated: false });
  const rows = hundred.map(([city, revenue]) => ({ city, revenue }));
  assert.deepEqual(await run(), { rows, truncated: false });
  assert.deepEqual(await run(), { rows, truncated: true });
  assert.equal(cancelled, true);
  assert.deepEqual(await run(), { rows: [{ city: 'small', revenue: 1 }], truncated: true });
});

test('discards partial rows on errors and keeps upstream details out of tool replies', async t => {
  const responses = [
    new Response('private', { status: 403 }),
    Response.json({ error: 'SELECT hidden FROM internal for ' + token }, { status: 502 }),
    Response.json([]),
    Response.json(null),
    Response.json({ error: 'private' }),
    new Response(schema + '\n' + batch(['private', 2]) + '\n' + JSON.stringify({ error: 'private' })),
    new Response(schema + '\n' + batch(['private'])),
    new Response(schema + '\n' + batch(['private', { invalid: true }])),
    new Response(schema + '\n' + batch(['private' + 'x'.repeat(65536), 2])),
    new Response('private' + 'x'.repeat(1024 * 1024)),
    new Response(schema + '\nnot json'),
    new Response(batch(['private', 1])),
    Response.json({ schema: [{ name: 'private' }, { name: 'private' }] }),
  ];
  const count = responses.length;
  t.mock.method(globalThis, 'fetch', async () => {
    if (!responses.length) throw new Error('private');
    return responses.shift();
  });
  for (let i = 0; i <= count; i++) {
    const result = await run();
    assert.ok('error' in result && result.error.length > 0);
    assert.doesNotMatch(JSON.stringify(result), /private|hidden|synthetic-developer/);
  }
});

test('recommends retry for temporary failures and a smaller LIMIT for oversized frames', async t => {
  const responses = [
    new Response(null, { status: 429 }),
    new Response(null, { status: 503 }),
    new Response(schema + '\n' + batch(['x'.repeat(1024 * 1024), 1])),
  ];
  t.mock.method(globalThis, 'fetch', async () => responses.shift());
  for (const advice of [/Retry later/, /Retry later/, /LIMIT/]) {
    const result = await run();
    assert.ok('error' in result);
    assert.match(result.error, advice);
  }
});

test('aborting cancels only this request with its own signed identity', async t => {
  const calls: Parameters<typeof fetch>[] = [];
  t.mock.method(globalThis, 'fetch', async (...args: Parameters<typeof fetch>) => {
    calls.push(args);
    if (args[1]?.method === 'DELETE') return new Response(null, { status: 204 });
    const signal = args[1]!.signal!;
    return new Promise((_resolve, reject) => {
      signal.addEventListener('abort', () => reject(signal.reason), { once: true });
    });
  });
  await assert.rejects(run(AbortSignal.abort()), { name: 'AbortError' });
  assert.equal(calls.length, 0);
  const controller = new AbortController();
  const pending = run(controller.signal);
  controller.abort();
  await assert.rejects(pending, { name: 'AbortError' });
  assert.equal(calls.length, 2);
  const id = new Headers(calls[0]![1]?.headers).get('x-request-id');
  assert.ok(id);
  const [url, init] = calls[1]!;
  assert.equal(String(url), base + '/cubejs-api/v1/running-query/' + id);
  assert.equal(new Headers(init?.headers).get('authorization'), token);
  assert.equal(init?.redirect, 'error');
  assert.equal(init?.signal?.aborted, false);
});
