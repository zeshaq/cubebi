// Tests of the query-log hook in cube/cube.js without Cube (fix round 2 of package 4, findings S3 and S4 of its G1
// review). The file is loaded as Cube loads it, with made-up values for the receiver's URL and token: the URL points
// at a server inside this process, which records each batch the hook posts. Run in a throwaway container on the
// pinned Node image (no network needed):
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
  // The container-log line of the deep event names the event only.
  const logLine = JSON.parse(lines.log.at(-2));
  assert.deepEqual(logLine, { message: 'User Error', logLine: 'omitted: not serialisable' });

  const records = await flushed(from); // a throw from the timer would fail this test as an uncaught exception
  assert.deepEqual(byId(records, ids.before).query, { measures: ['sales.a'] });
  assert.deepEqual(byId(records, ids.after).query, { measures: ['sales.c'] });
  assert.deepEqual(byId(records, ids.deep).query, { omitted: true, reason: 'not serialisable' });
  const bounded = lines.error.slice(errorsFrom).map((l) => JSON.parse(l));
  assert.deepEqual(bounded, [
    {
      message: 'Query log records bounded',
      queriesOmittedTooLarge: 0,
      queriesOmittedNotSerialisable: 1,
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
  assert.deepEqual(byId(records, ids.over).query, { omitted: true, reason: 'too large', bytes: 8193, limit_bytes: 8192 });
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
      sql: 'select 1', duration_ms: null, used_pre_aggregations: false, db_type: null, error: 'boom', at: undefined,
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
