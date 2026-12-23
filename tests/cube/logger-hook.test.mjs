// Tests of the query-log hook in cube/cube.js without Cube (fix round 2 of package 4, findings S3 and S4 of its G1
// review; package 6, run B: the summary in a placeholder, the depth bound, a forged placeholder, the log line). The file is loaded as Cube loads it, with made-up values for the receiver's URL and token: the URL points
// at a server inside this process, which records each batch the hook posts. Run in a throwaway container on the
// pinned Node image (no network needed), named cubebi-hooktest in slot 0 and cubebi-hooktestN in slot N (plan 1.1
// package 8, the slot table of scripts/slots.sh):
//
//   docker run --rm --name cubebi-hooktest --network none --user "$(id -u):$(id -g)" \
//     -v "$PWD/cube:/w/cube:ro" -v "$PWD/tests/cube:/w/tests/cube:ro" -w /w <pinned node image> \
//     node --test 'tests/cube/*.test.mjs'
//
// Not covered here: which events and parameters Cube itself passes to the hook, and the stack depth at which
// JSON.stringify gives up inside Cube's own call stack (Node 24 in Cube's image). The API test
// tests/api/query-log-bounded.test.mjs covers those on a copy of the stack.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const BODY_LIMIT = 1024 * 1024; // the receiver's express.json limit ('1mb')
const FLUSH_MS = 2000;

// ---- A receiver that records what the hook posts -------------------------------------------------------------
const batches = [];
let answer = 204;
const server = http.createServer((req, res) => {
  const chunks = [];
  req.on('data', (c) => chunks.push(c));
  req.on('end', () => {
    const raw = Buffer.concat(chunks);
    batches.push({ bytes: raw.length, token: req.headers['x-cubebi-internal'], body: JSON.parse(raw.toString()) });
    res.statusCode = answer;
    res.end();
  });
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
after(() => server.close());

// ---- Console lines, kept instead of printed ------------------------------------------------------------------
const lines = { log: [], error: [] };
console.log = (s) => lines.log.push(String(s));
console.error = (s) => lines.error.push(String(s));

process.env.CUBEBI_QUERY_LOG_URL = `http://127.0.0.1:${server.address().port}/internal/query-log`;
process.env.CUBEBI_INTERNAL_TOKEN = 'made-up-token-for-the-hook-test';
process.env.CUBEJS_LOG_LEVEL = 'warn';
const cubeJs = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'cube', 'cube.js');
const { logger } = createRequire(import.meta.url)(cubeJs);

// ---- Helpers --------------------------------------------------------------------------------------------------
let seq = 0;
const id = (what) => `hooktest-${what}-${++seq}`;
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
/** A value nested `depth` arrays deep, built without recursion. */
function nested(depth) {
  let v = 0;
  for (let i = 0; i < depth; i++) v = [v];
  return v;
}
/** Waits for the next flush and returns the records the hook posted since `from` (an index into batches). */
async function flushed(from) {
  await wait(FLUSH_MS + 700);
  return batches.slice(from).flatMap((b) => b.body.records);
}
const byId = (records, requestId) => records.find((r) => r.request_id === requestId);
const fail = (requestId, query) => logger('User Error', { requestId, query, error: 'Error: "zz" is not allowed' });

// ---- Tests ----------------------------------------------------------------------------------------------------
test('a query nested too deep to serialise neither throws nor stops the timer; it is stored as a placeholder', async () => {
  const from = batches.length;
  const errorsFrom = lines.error.length;
  const ids = { before: id('before'), deep: id('deep'), after: id('after') };
  fail(ids.before, { measures: ['sales.a'] });
  assert.doesNotThrow(() => fail(ids.deep, { measures: ['sales.b'], zz: nested(200_000) }));
  fail(ids.after, { measures: ['sales.c'] });
  // The container-log line of the deep event holds the placeholder (with its summary) in place of the query.
  const deepPlaceholder = { omitted: true, reason: 'too deep', depth_limit: 100, summary: { measures: ['sales.b'] } };
  const logLine = JSON.parse(lines.log.at(-2));
  assert.deepEqual(logLine, {
    message: 'User Error', requestId: ids.deep, query: deepPlaceholder, error: 'Error: "zz" is not allowed',
  });

  const records = await flushed(from); // a throw from the timer would fail this test as an uncaught exception
  assert.deepEqual(byId(records, ids.before).query, { measures: ['sales.a'] });
  assert.deepEqual(byId(records, ids.after).query, { measures: ['sales.c'] });
  assert.deepEqual(byId(records, ids.deep).query, deepPlaceholder);
  const bounded = lines.error.slice(errorsFrom).map((l) => JSON.parse(l));
  assert.deepEqual(bounded, [
    {
      message: 'Query log records bounded',
      queriesOmittedTooLarge: 0,
      queriesOmittedTooDeep: 1,
      queriesOmittedNotSerialisable: 0,
      recordsDroppedNotSerialisable: 0,
    },
  ]);
});

test('a query whose JSON text is over 8192 bytes is replaced by a placeholder with its size; one at 8192 is kept', async () => {
  const from = batches.length;
  const errorsFrom = lines.error.length;
  const base = { measures: ['sales.a'], zz: '' };
  const fill = 8192 - JSON.stringify(base).length;
  const exact = { ...base, zz: 'x'.repeat(fill) };
  const over = { ...base, zz: 'x'.repeat(fill + 1) };
  const multiByte = { ...base, zz: 'é'.repeat(Math.ceil(fill / 2) + 1) }; // under 8192 characters, over 8192 bytes
  const ids = { exact: id('exact'), over: id('over'), multiByte: id('multibyte') };
  fail(ids.exact, exact);
  fail(ids.over, over);
  fail(ids.multiByte, multiByte);
  const records = await flushed(from);
  assert.deepEqual(byId(records, ids.exact).query, exact);
  assert.deepEqual(byId(records, ids.over).query, {
    omitted: true, reason: 'too large', bytes: 8193, limit_bytes: 8192, summary: { measures: ['sales.a'] },
  });
  const mb = byId(records, ids.multiByte).query;
  assert.equal(mb.reason, 'too large');
  assert.equal(mb.bytes, Buffer.byteLength(JSON.stringify(multiByte)));
  const line = lines.error.slice(errorsFrom).join('\n');
  assert.match(line, /"queriesOmittedTooLarge":2/);
  assert.doesNotMatch(line, /xxxx|éé/, 'the log line holds no query content');
});

test('a full batch with every field at its bound stays under 800 KB, far below the 1 MB body limit', async (t) => {
  const from = batches.length;
  // Characters that JSON writes as six bytes each (\u0001), the worst case for every text field.
  const worst = (n) => '\u0001'.repeat(n);
  const query = { measures: ['sales.a'], zz: '' };
  query.zz = 'x'.repeat(8192 - JSON.stringify(query).length); // exactly at the bound
  assert.equal(Buffer.byteLength(JSON.stringify(query)), 8192);
  for (let i = 0; i < 50; i++) {
    const requestId = `hooktest-full-${i}-${worst(10_000)}`;
    logger('Load Request SQL', { requestId, sqlQuery: { sql: [worst(1_000_000)] } });
    logger('Missing cache for', { requestId, primaryQuery: true });
    logger('Performing query', { requestId, queryKey: ['select 1', [], []], timeInQueue: 2147483647 });
    logger('Internal Server Error', {
      requestId,
      apiType: worst(10_000),
      securityContext: { sub: worst(10_000) },
      query,
      duration: 1e300,
      dbType: [worst(10_000), worst(10_000)],
      error: worst(1_000_000),
    });
  }
  await wait(500); // the 50th record sends the batch at once
  const sent = batches.slice(from);
  assert.equal(sent.length, 1, 'one batch of 50');
  assert.equal(sent[0].body.records.length, 50);
  t.diagnostic(`full batch: ${sent[0].bytes} bytes`);
  assert.ok(sent[0].bytes < 800_000, `batch is ${sent[0].bytes} bytes`);
  assert.ok(sent[0].bytes < BODY_LIMIT);
  const r = sent[0].body.records[0];
  const bytes = (v) => Buffer.byteLength(JSON.stringify(v));
  assert.ok(bytes(r.request_id) <= 256 && r.request_id.endsWith(' [truncated]'));
  assert.ok(bytes(r.user_sub) <= 256);
  assert.ok(bytes(r.api_type) <= 64);
  assert.ok(bytes(r.db_type) <= 128);
  assert.ok(bytes(r.sql) <= 4096 && r.sql.endsWith(' [truncated]'));
  assert.ok(bytes(r.error) <= 2048 && r.error.endsWith(' [truncated]'));
  assert.deepEqual(r.query, query);
  assert.equal(r.status, 'error');
  assert.equal(r.event, 'Internal Server Error');
  assert.equal(r.cache_hit, false);
  assert.equal(r.queue_wait_ms, 2147483647);
});

test('cut text never splits a surrogate pair', async () => {
  const from = batches.length;
  const requestId = id('emoji');
  logger('Internal Server Error', { requestId, error: 'a' + '\u{1F600}'.repeat(5000) });
  const r = byId(await flushed(from), requestId);
  assert.ok(Buffer.byteLength(JSON.stringify(r.error)) <= 2048);
  assert.doesNotMatch(r.error, /[\uD800-\uDBFF](?![\uDC00-\uDFFF])/, 'no lone high surrogate');
  assert.ok(r.error.endsWith(' [truncated]'));
});

test('short text and ordinary queries are kept as they are; the error still wins over a later success', async () => {
  const from = batches.length;
  const requestId = id('plain');
  const query = { measures: ['sales.revenue'], dimensions: ['sales.channel'] };
  logger('Load Request SQL', { requestId, sqlQuery: { sql: ['select 1'] } });
  logger('User Error', { requestId, query, error: 'boom', apiType: 'rest', securityContext: { sub: 'u1', x: 1 }, token: 't' });
  logger('Load Request Success', { requestId, query, duration: 5 });
  const r = byId(await flushed(from), requestId);
  assert.deepEqual(
    { ...r, at: undefined },
    {
      request_id: requestId, status: 'error', event: 'User Error', api_type: 'rest', user_sub: 'u1', query,
      sql: 'select 1', duration_ms: null, queue_wait_ms: null, cache_hit: null, used_pre_aggregations: false,
      db_type: null, error: 'boom', at: undefined,
    },
  );
  assert.ok(!lines.log.some((l) => l.includes('securityContext') || l.includes('"token"')));
});

test('a receiver that answers with an error or cannot be reached never makes the hook throw', async () => {
  answer = 500;
  fail(id('refused'), { measures: ['sales.a'] });
  await wait(FLUSH_MS + 700);
  answer = 204;
  assert.ok(lines.error.some((l) => l.includes('"receiver answered HTTP 500"')));
  assert.ok(batches.every((b) => b.token === 'made-up-token-for-the-hook-test'));
});

// ---- The summary in a placeholder, the depth bound, a forged placeholder, the log line (package 6, run B) ----------
// Finding S5 and the first two notes of package 4's last scoped pass (docs/history/reviews/
// 2026-12-03-g1-1.1.4-package-4-pass-3.md).
const PLACEHOLDER_BYTES = 4096;
const LOG_LINE_BYTES = 16384;
const jsonLen = (v) => Buffer.byteLength(JSON.stringify(v));

/** Sends each query as a failing request in one flush window and returns what was stored for each, in order. */
async function storedQueries(queries) {
  const from = batches.length;
  const ids = queries.map(() => id('q'));
  queries.forEach((q, i) => assert.doesNotThrow(() => fail(ids[i], q)));
  const records = await flushed(from);
  return ids.map((requestId) => {
    const r = byId(records, requestId);
    assert.ok(r, `record ${requestId} was sent`);
    return r.query;
  });
}

/** Pads a query past the 8192-byte bound with a key the summary does not read. */
const oversized = (q) => ({ ...q, zz: 'p'.repeat(9000) });

test('an oversized query keeps a summary: member names, operators, granularity, date range, limit and order, never a filter value', async () => {
  const secret = 'apitest-filter-value-must-not-appear';
  const rest = oversized({
    measures: ['sales.revenue', 'sales.count'],
    dimensions: ['sales.channel'],
    segments: ['sales.big_orders'],
    timeDimensions: [
      { dimension: 'sales.created_at', granularity: 'month', dateRange: 'last 24 months' },
      { dimension: 'sales.shipped_at', dateRange: ['2025-01-01', '2025-12-31'] },
    ],
    filters: [
      { member: 'sales.channel', operator: 'equals', values: Array.from({ length: 900 }, (_, i) => `${secret}-${i}`) },
      { or: [{ dimension: 'sales.status', operator: 'notEquals', values: [secret] }, { and: [{ member: 'sales.region', operator: 'set' }] }] },
    ],
    limit: 100,
    order: { 'sales.revenue': 'desc', 'sales.channel': 'asc' },
  });
  const orderArray = oversized({ measures: ['sales.count'], order: [['sales.count', 'desc'], ['sales.channel', 'asc']] });
  const sqlApi = { sql: `SELECT channel, MEASURE(revenue) FROM sales WHERE channel IN (${`'${secret}',`.repeat(400)}'x') GROUP BY 1` };
  const multi = [oversized({ measures: ['sales.a'] }), { measures: ['sales.b'], dimensions: ['sales.c'] }];
  const [r, o, s, m] = await storedQueries([rest, orderArray, sqlApi, multi]);
  assert.deepEqual(r, {
    omitted: true,
    reason: 'too large',
    bytes: jsonLen(rest),
    limit_bytes: 8192,
    summary: {
      measures: ['sales.revenue', 'sales.count'],
      dimensions: ['sales.channel'],
      segments: ['sales.big_orders'],
      timeDimensions: [
        { dimension: 'sales.created_at', granularity: 'month', dateRange: 'last 24 months' },
        { dimension: 'sales.shipped_at', dateRange: ['2025-01-01', '2025-12-31'] },
      ],
      filters: [
        { member: 'sales.channel', operator: 'equals' },
        { member: 'sales.status', operator: 'notEquals' },
        { member: 'sales.region', operator: 'set' },
      ],
      limit: 100,
      order: ['sales.revenue', 'sales.channel'],
    },
  });
  assert.deepEqual(o.summary, { measures: ['sales.count'], order: ['sales.count', 'sales.channel'] });
  // The SQL API has no structured query: a bounded prefix of the statement, marked as cut.
  assert.equal(s.reason, 'too large');
  assert.ok(s.summary.sql.startsWith('SELECT channel, MEASURE(revenue) FROM sales WHERE channel IN ('));
  assert.ok(s.summary.sql.endsWith(' [truncated]') && jsonLen(s.summary.sql) <= 2048);
  assert.equal(s.summary.truncated, true);
  assert.deepEqual(m.summary, { queries: [{ measures: ['sales.a'] }, { measures: ['sales.b'], dimensions: ['sales.c'] }] });
  for (const q of [r, o, m]) assert.ok(!JSON.stringify(q).includes(secret), 'no filter value in the summary');
  for (const q of [r, o, s, m]) assert.ok(jsonLen(q) <= PLACEHOLDER_BYTES);
});

test('the summary is capped in count and length, with markers, and the whole placeholder stays within 4096 bytes', async () => {
  const many = (prefix, n) => Array.from({ length: n }, (_, i) => `${prefix}.m${i}`);
  const longName = `sales.${'n'.repeat(500)}`;
  const capped = oversized({
    measures: many('sales', 30),
    dimensions: [longName, 'sales.channel'],
    timeDimensions: [{ dimension: 'sales.created_at', granularity: 'month', dateRange: 'd'.repeat(200) }],
    filters: Array.from({ length: 25 }, (_, i) => ({ member: `sales.f${i}`, operator: 'equals', values: ['v'] })),
  });
  // Characters JSON writes as six bytes each, in every list at its count cap: the caps shrink until it fits.
  const w = (n) => '\u0001'.repeat(n);
  const fifty = (f) => Array.from({ length: 50 }, (_, i) => f(i));
  const worst = {
    measures: fifty(() => w(500)),
    dimensions: fifty(() => w(500)),
    segments: fifty(() => w(500)),
    timeDimensions: fifty(() => ({ dimension: w(500), granularity: w(10), dateRange: [w(10), w(10)] })),
    filters: fifty(() => ({ member: w(500), operator: w(10), values: [w(10)] })),
    limit: -1.7976931348623157e308,
    order: Object.fromEntries(fifty((i) => [`${w(400)}${i}`, 'asc'])),
    sql: w(100_000),
  };
  const worstMulti = fifty(() => worst);
  const [c, x, xm] = await storedQueries([capped, worst, worstMulti]);
  assert.equal(c.summary.measures.length, 10);
  assert.deepEqual(c.summary.measures, many('sales', 10));
  assert.equal(c.summary.more.measures, 20);
  assert.equal(c.summary.filters.length, 10);
  assert.equal(c.summary.more.filters, 15);
  assert.ok(c.summary.dimensions[0].endsWith(' [truncated]') && jsonLen(c.summary.dimensions[0]) <= 128);
  assert.equal(c.summary.dimensions[1], 'sales.channel');
  assert.deepEqual(c.summary.timeDimensions, [{ dimension: 'sales.created_at', granularity: 'month' }], 'a long date range is left out');
  assert.equal(c.summary.truncated, true);
  for (const q of [c, x, xm]) {
    assert.equal(q.reason, 'too large');
    assert.ok(q.summary, 'a summary was kept');
    assert.equal(q.summary.truncated, true);
    assert.ok(jsonLen(q) <= PLACEHOLDER_BYTES, `placeholder is ${jsonLen(q)} bytes`);
  }
  assert.equal(xm.summary.more.queries, 49);
});

test('hostile query shapes never make the hook throw; where the summary cannot be built the placeholder is the plain one', async () => {
  const circular = { measures: ['sales.a'] };
  circular.self = circular;
  const throwingGetter = { get measures() { throw new Error('getter'); }, zz: 'p'.repeat(9000) };
  const throwingToJSON = { measures: ['sales.a'], toJSON() { throw new Error('toJSON'); } };
  const deepToJSON = { measures: ['sales.a'], toJSON: () => ({ measures: ['sales.a'], zz: nested(150) }) };
  const proxy = new Proxy({}, { get() { throw new Error('get'); }, ownKeys() { throw new Error('keys'); }, has() { throw new Error('has'); } });
  const revoked = Proxy.revocable({}, {});
  revoked.revoke();
  const surrogates = oversized({ measures: ['sales.\uD800a', 'sales.b\uDC00', 'sales.\u0000c', 'sales.\u{1F600}'] });
  const getterEverywhere = new Proxy({ measures: ['x'] }, { get: () => ({ get or() { throw new Error('deep'); } }) });
  const results = await storedQueries([
    circular, throwingGetter, throwingToJSON, deepToJSON, proxy, revoked.proxy,
    { measures: ['sales.a'], big: 10n }, surrogates, getterEverywhere, { measures: ['sales.a'], zz: nested(200_000) },
  ]);
  const [circ, getter, toJSON, deep, prox, rev, bigint, sur, everywhere, veryDeep] = results;
  assert.deepEqual(circ, { omitted: true, reason: 'not serialisable', summary: { measures: ['sales.a'] } });
  assert.deepEqual(getter, { omitted: true, reason: 'not serialisable' }, 'the summary would throw: the plain placeholder');
  assert.deepEqual(toJSON, { omitted: true, reason: 'not serialisable', summary: { measures: ['sales.a'] } });
  assert.deepEqual(deep, { omitted: true, reason: 'too deep', depth_limit: 100, summary: { measures: ['sales.a'] } });
  assert.deepEqual(prox, { omitted: true, reason: 'not serialisable' });
  assert.deepEqual(rev, { omitted: true, reason: 'not serialisable' });
  assert.deepEqual(bigint, { omitted: true, reason: 'not serialisable', summary: { measures: ['sales.a'] } });
  // Lone surrogates and NUL, which Postgres jsonb refuses, become U+FFFD in the summary; a valid pair is kept.
  assert.deepEqual(sur.summary.measures, ['sales.�a', 'sales.b�', 'sales.�c', 'sales.\u{1F600}']);
  assert.equal(everywhere.omitted, true);
  assert.equal(veryDeep.reason, 'too deep');
  for (const q of results) {
    assert.equal(q.omitted, true);
    assert.ok(jsonLen(q) <= PLACEHOLDER_BYTES);
    assert.doesNotMatch(JSON.stringify(q), /\\ud[89a-f]|\\u0000/i, 'nothing Postgres jsonb refuses');
  }
});

test('a query nested more than 100 levels is stored as a placeholder ("too deep"); one at 100 levels is kept', async () => {
  const at = (levels) => ({ measures: ['sales.a'], zz: nested(levels - 2) }); // the object, the array of zz, ...
  const ok = { measures: ['sales.a'], zz: nested(99) }; // 1 (object) + 99 arrays = 100 levels
  const over = { measures: ['sales.a'], zz: nested(100) }; // 101 levels
  const filters = { measures: ['sales.a'], filters: [] };
  let f = filters.filters;
  for (let i = 0; i < 60; i++) { const next = []; f.push({ or: next }); f = next; } // 2 + 2 * 60 levels
  f.push({ member: 'sales.channel', operator: 'equals', values: ['v'] });
  const [a, b, c, d] = await storedQueries([ok, over, filters, at(4_050)]);
  assert.deepEqual(a, ok);
  assert.deepEqual(b, { omitted: true, reason: 'too deep', depth_limit: 100, summary: { measures: ['sales.a'] } });
  // Nested and/or filters are followed 8 levels deep, then marked as cut.
  assert.deepEqual(c, { omitted: true, reason: 'too deep', depth_limit: 100, summary: { measures: ['sales.a'], filters: [], truncated: true } });
  assert.equal(d.reason, 'too deep', 'a query between the two Node limits is no longer passed on whole');
});

test('a caller query shaped like a placeholder is stored inside a wrapper that cannot be mistaken for one', async () => {
  const forged = { omitted: true, reason: 'too large', bytes: 99999, limit_bytes: 8192 };
  const forgedFalse = { omitted: false, measures: ['sales.a'] };
  const forgedLarge = { omitted: true, zz: 'p'.repeat(8192 - 30) }; // fits as itself, not with the wrapper
  const inherited = Object.create({ omitted: true });
  inherited.measures = ['sales.a']; // an inherited key is not written by JSON.stringify: an ordinary query
  const [a, b, c, d] = await storedQueries([forged, forgedFalse, forgedLarge, inherited]);
  assert.deepEqual(a, { omitted: false, reason: 'shaped like a placeholder', query: forged });
  assert.deepEqual(b, { omitted: false, reason: 'shaped like a placeholder', query: forgedFalse });
  assert.equal(c.omitted, true);
  assert.equal(c.reason, 'too large');
  assert.ok(c.bytes > 8192);
  assert.deepEqual(d, { measures: ['sales.a'] });
});

test('a full batch of 50 records with the largest placeholder and every other field at its bound stays under 800 KB', async (t) => {
  const from = batches.length;
  const w = (n) => '\u0001'.repeat(n);
  const fifty = (f) => Array.from({ length: 50 }, (_, i) => f(i));
  const query = {
    measures: fifty(() => w(500)), dimensions: fifty(() => w(500)), segments: fifty(() => w(500)),
    timeDimensions: fifty(() => ({ dimension: w(500), granularity: w(10), dateRange: [w(10), w(10)] })),
    filters: fifty(() => ({ member: w(500), operator: w(10) })), order: fifty(() => [w(500), 'asc']), sql: w(100_000),
  };
  for (let i = 0; i < 50; i++) {
    const requestId = `hooktest-fullph-${i}-${w(10_000)}`;
    logger('Load Request SQL', { requestId, sqlQuery: { sql: [w(1_000_000)] } });
    logger('Missing cache for', { requestId, primaryQuery: true });
    logger('Performing query', { requestId, queryKey: ['select 1', [], []], timeInQueue: 2147483647 });
    logger('Internal Server Error', {
      requestId, apiType: w(10_000), securityContext: { sub: w(10_000) }, query, duration: 1e300,
      dbType: [w(10_000)], error: w(1_000_000),
    });
  }
  await wait(500);
  const sent = batches.slice(from);
  assert.equal(sent.length, 1, 'one batch of 50');
  assert.equal(sent[0].body.records.length, 50);
  t.diagnostic(`full batch of placeholders: ${sent[0].bytes} bytes; one placeholder: ${jsonLen(sent[0].body.records[0].query)} bytes`);
  assert.ok(sent[0].bytes < 800_000, `batch is ${sent[0].bytes} bytes`);
  for (const r of sent[0].body.records) {
    assert.equal(r.query.reason, 'too large');
    assert.ok(r.query.summary);
    assert.ok(jsonLen(r.query) <= PLACEHOLDER_BYTES);
  }
});

test('the container-log line is bounded: the query is replaced by its placeholder, and a fallback line keeps the request id and the error', async () => {
  const secret = 'apitest-log-value-must-not-appear';
  const query = oversized({ measures: ['sales.revenue'], filters: [{ member: 'sales.channel', operator: 'equals', values: [secret] }] });
  const at = lines.log.length;
  const ids = { big: id('logbig'), bigint: id('logbigint'), longError: id('loglong'), ok: id('logok') };
  logger('User Error', { requestId: ids.big, query, error: 'Error: boom', securityContext: { sub: 'u1' }, token: 'made-up' });
  logger('User Error', { requestId: ids.bigint, query: { measures: ['sales.a'] }, error: 'Error: x', extra: 5n });
  logger('User Error', { requestId: ids.longError, query: { measures: ['sales.a'] }, error: 'e'.repeat(100_000), extra: 'x'.repeat(100_000) });
  logger('User Error', { requestId: ids.ok, query: { measures: ['sales.a'] }, error: 'Error: ok', duration: 3 });
  const [big, bigint, longError, ok] = lines.log.slice(at).map((l) => {
    assert.ok(Buffer.byteLength(l) <= LOG_LINE_BYTES, `log line is ${Buffer.byteLength(l)} bytes`);
    assert.ok(!l.includes('securityContext') && !l.includes('made-up') && !l.includes('"token"'));
    return JSON.parse(l);
  });
  assert.equal(big.requestId, ids.big);
  assert.equal(big.query.reason, 'too large');
  assert.deepEqual(big.query.summary, { measures: ['sales.revenue'], filters: [{ member: 'sales.channel', operator: 'equals' }] });
  assert.ok(!JSON.stringify(big).includes(secret), 'no filter value in the log line');
  assert.deepEqual(bigint, {
    message: 'User Error', requestId: ids.bigint, error: 'Error: x', logLine: 'other fields omitted: not serialisable',
  });
  assert.equal(longError.requestId, ids.longError);
  assert.ok(longError.error.endsWith(' [truncated]') && jsonLen(longError.error) <= 2048);
  assert.deepEqual(longError.query, { measures: ['sales.a'] });
  assert.equal(longError.logLine, 'other fields omitted: over 16384 bytes');
  assert.equal(longError.extra, undefined);
  assert.deepEqual(ok, { message: 'User Error', requestId: ids.ok, query: { measures: ['sales.a'] }, error: 'Error: ok', duration: 3 });
  await wait(FLUSH_MS + 700); // let these records go before the next test
});

// ---- Queue wait, cache hit and pre-aggregation use (task 5.1.1) ---------------------------------------------
test('query metrics join only primary signals by request, for REST and SQL', async () => {
  const secret = 'low-level-raw-must-not-be-retained';
  const from = batches.length;
  const rest = id('rest-signals');
  const sql = id('sql-signals');
  const mixed = id('mixed');
  const failed = id('failed');
  const orphan = id('orphan');
  for (const requestId of [rest, sql, mixed, failed, orphan]) {
    logger('Load Request SQL', { requestId, sqlQuery: { sql: ['select 1'], preAggregations: [{ preAggregationId: secret }] } });
    logger('Missing cache for', { requestId, cacheKey: secret }); // refresh key
    logger('Missing cache for', { requestId, primaryQuery: true, renewCycle: true });
    logger('Performing query', { requestId, queryKey: [secret, [], [], 'invalidate'], timeInQueue: 999 });
    logger('Performing query', { requestId, queryKey: [secret, []], preAggregationId: secret, timeInQueue: 888 });
  }
  logger('Using cache for', { requestId: rest, primaryQuery: true, cacheKey: secret, securityContext: { sub: secret }, token: secret });
  logger('Performing query', { requestId: sql, queryKey: [secret, []], timeInQueue: 0 });
  logger('Executing SQL', { requestId: sql, primaryQuery: true, queryKey: [secret, []] });
  logger('Missing cache for', { requestId: mixed, primaryQuery: true });
  for (const timeInQueue of [13, 6, 1.5, 2147483648, '15']) {
    logger('Performing query', { requestId: mixed, queryKey: [secret, [], []], timeInQueue });
  }
  logger('Using cache for', { requestId: mixed, primaryQuery: true });
  logger('Load Request Success', { requestId: mixed, apiType: 'rest', queriesWithPreAggregations: 1 });
  logger('Load Request Success', { requestId: sql, apiType: 'sql' });
  logger('Load Request Success', { requestId: rest, apiType: 'rest', queriesWithPreAggregations: 0 });
  logger('User Error', { requestId: failed });
  const records = await flushed(from);
  assert.equal(records.length, 4, 'the orphan gets no record');
  assert.ok(!JSON.stringify(records).includes(secret));
  const signal = (requestId) => {
    const r = byId(records, requestId);
    return [r.queue_wait_ms, r.cache_hit, r.used_pre_aggregations];
  };
  assert.deepEqual(signal(rest), [null, true, false]);
  assert.deepEqual(signal(sql), [0, false, true]);
  assert.deepEqual(signal(mixed), [13, false, true]);
  assert.deepEqual(signal(failed), [null, null, false]);
});
