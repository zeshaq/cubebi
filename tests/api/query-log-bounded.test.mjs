// What the query-log hook in cube/cube.js keeps of a caller's query is bounded, and nothing a caller sends can make
// the hook throw (fix round 2 of package 4, findings S3 and S4 of its G1 review). Before the fix:
//   - a GET whose query is nested about 4,600 levels deep made JSON.stringify throw in the hook's timer, which
//     stopped the Cube API process (the container restarted) and lost the other records of that window;
//   - a query nested about 4,050 levels deep was posted by Cube (Node 24) but could not be serialised again by the
//     receiver (Node 22), which answered the whole batch 500, so Cube dropped every record of the window;
//   - two queries of 600 KB in one window made the batch larger than the receiver's 1 MB body limit (413), with the
//     same result.
// Run these against a copy only (test-api.sh refuses the live address): on a stack without the fix the first test
// stops that stack's Cube.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { api, useSession } from './lib.mjs';

// Signed in for the whole file (plan 1.3 package 3): api() sends the session's cookie, CSRF token and Origin.
useSession();

const FLUSH_MS = 2_000; // Cube's logger posts every 2 seconds
const FLUSH_WAIT_MS = 20_000; // allow for a busy host

// The query-log rows whose request id ends with the caller's id (the proxy prepends its own UUID; Cube may append
// "-span-N"), as in tests/api/cube-proxy.test.mjs. (scripts/verify.sh no longer goes through the proxy.)
async function rowsFor(callerId) {
  const res = await api('GET', '/api/query-log?limit=1000');
  assert.equal(res.status, 200);
  const suffix = new RegExp(`-${callerId}(-span-[0-9]+)?$`);
  return res.body.filter((r) => suffix.test(r.request_id || ''));
}

// A load request by GET with the query as text in the URL. Brackets, braces, colons and commas are left as they are,
// so a deep query stays under Node's 16 KB header limit (as a caller would send it).
const urlText = (text) => encodeURIComponent(text).replace(/%(5B|5D|7B|7D|3A|2C)/g, (m) => decodeURIComponent(m));
const getLoad = (queryText, callerId) =>
  api('GET', `/cubejs-api/v1/load?query=${urlText(queryText)}`, undefined, { 'x-request-id': callerId });
const postLoad = (query, callerId) => api('POST', '/cubejs-api/v1/load', { query }, { 'x-request-id': callerId });

// A query naming a member that does not exist (Cube answers 400 at once) with a key nested `depth` arrays deep.
const deepQueryText = (member, depth) => `{"measures":["${member}"],"zz":${'['.repeat(depth)}0${']'.repeat(depth)}}`;

// Waits until every id in `ids` has a row (or the deadline passes) and returns the rows by id.
async function waitForRows(ids) {
  const deadline = Date.now() + FLUSH_WAIT_MS;
  let found = {};
  while (Date.now() < deadline) {
    found = {};
    for (const [k, v] of Object.entries(ids)) found[k] = await rowsFor(v);
    if (Object.values(found).every((rows) => rows.length)) break;
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
  return found;
}

// Asks Cube for its meta data every half second for `ms` milliseconds and returns every status seen. A Cube process
// that stopped answers 502 through the proxy until its container has restarted, which takes several seconds.
async function metaStatuses(ms) {
  const statuses = [];
  const end = Date.now() + ms;
  while (Date.now() < end) {
    statuses.push((await api('GET', '/cubejs-api/v1/meta').catch(() => ({ status: 'no answer' }))).status);
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  return statuses;
}

// Sends `middle` between two ordinary failing requests, all at once (one flush window), then requires that Cube
// answers throughout more than two flush intervals and that the two ordinary records are in the query log.
async function between(middle, tag) {
  const run = `apitest-qlog-${tag}-${randomUUID().slice(0, 8)}`;
  const ids = { before: `${run}-a`, middle: `${run}-b`, after: `${run}-c` };
  const answers = await Promise.all([
    getLoad(JSON.stringify({ measures: ['sales.apitest_no_such_member_a'] }), ids.before),
    middle(ids.middle),
    getLoad(JSON.stringify({ measures: ['sales.apitest_no_such_member_c'] }), ids.after),
  ]);
  assert.equal(answers[0].status, 400);
  assert.equal(answers[2].status, 400);
  const statuses = await metaStatuses(2 * FLUSH_MS + 1_500);
  assert.ok(
    statuses.length >= 5 && statuses.every((s) => s === 200),
    `Cube answers meta throughout two flush intervals (statuses: ${statuses.join(',')})`,
  );
  const rows = await waitForRows({ before: ids.before, after: ids.after });
  assert.equal(rows.before.length, 1, 'the request before the deep one is in the query log');
  assert.equal(rows.after.length, 1, 'the request after the deep one is in the query log');
  return { answer: answers[1], ids };
}

test('a query nested 4,600 levels deep does not stop Cube; if the hook sees it, it is stored as a placeholder', async () => {
  const { answer, ids } = await between((id) => getLoad(deepQueryText('sales.apitest_deep_a', 4_600), id), 'deep');
  // 400 when the hook receives the query. Cube 1.8.35 first copies every event's parameters with a recursive
  // function of its own (log redaction); when that gives up on the depth, Cube answers 500 and the hook sees only an
  // Internal Server Error without the query, which is harmless. Which of the two happens depends on the state of
  // Cube's JIT, so both are accepted. (Before the fix the answer was 500 either way.)
  assert.ok([400, 500].includes(answer.status), `Cube answers the deep query (${answer.status})`);
  const [row] = (await waitForRows({ middle: ids.middle })).middle;
  assert.ok(row, 'the deep request is in the query log');
  if (row.query !== null) {
    assert.equal(row.query.omitted, true, 'its query is replaced by a placeholder');
    // Since package 6 the hook stores a query nested more than 100 levels as "too deep", before it serialises it.
    assert.equal(row.query.reason, 'too deep');
  }
});

test('a query nested 4,050 levels deep (between the two Node limits) is stored, and does not cost its neighbours their records', async () => {
  const { answer, ids } = await between((id) => getLoad(deepQueryText('sales.apitest_deep_b', 4_050), id), 'deep2');
  // 400; or 500 when Cube's own log redaction gives up on the depth (see the test above).
  assert.ok([400, 500].includes(answer.status), `Cube answers the deep query (${answer.status})`);
  // Before package 6 the receiver skipped this record whole ("unbuildable"); the hook now stores it as "too deep".
  const [row] = (await waitForRows({ middle: ids.middle })).middle;
  assert.ok(row, 'the deep request is in the query log');
  if (row.query !== null) {
    assert.equal(row.query.omitted, true);
    assert.equal(row.query.reason, 'too deep');
  }
});

test('two queries of 600 KB in one window are stored as placeholders; nothing is dropped', async () => {
  const big = (letter) => ({ measures: [`sales.apitest_big_${letter}`], zz: letter.repeat(600_000) });
  const run = `apitest-qlog-big-${randomUUID().slice(0, 8)}`;
  const ids = { before: `${run}-a`, big1: `${run}-b`, big2: `${run}-c`, after: `${run}-d` };
  const answers = await Promise.all([
    getLoad(JSON.stringify({ measures: ['sales.apitest_no_such_member_a'] }), ids.before),
    postLoad(big('x'), ids.big1),
    postLoad(big('y'), ids.big2),
    getLoad(JSON.stringify({ measures: ['sales.apitest_no_such_member_d'] }), ids.after),
  ]);
  for (const res of answers) assert.equal(res.status, 400);
  const rows = await waitForRows(ids);
  for (const k of Object.keys(ids)) assert.equal(rows[k].length, 1, `the ${k} request is in the query log`);
  for (const k of ['big1', 'big2']) {
    const q = rows[k][0].query;
    assert.deepEqual(Object.keys(q).sort(), ['bytes', 'limit_bytes', 'omitted', 'reason', 'summary']);
    assert.deepEqual(q.summary, { measures: [`sales.apitest_big_${k === 'big1' ? 'x' : 'y'}`] });
    assert.equal(q.omitted, true);
    assert.equal(q.reason, 'too large');
    assert.equal(q.limit_bytes, 8192);
    assert.ok(q.bytes > 600_000, `the placeholder gives the size (${q.bytes} bytes)`);
  }
});
