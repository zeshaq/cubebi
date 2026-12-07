// What the query log keeps of a query the hook leaves out (package 6, run B: finding S5 and the first notes of package
// 4's last scoped pass, docs/history/reviews/2026-12-03-g1-1.1.4-package-4-pass-3.md). Before:
//   - a query over 8 KB was stored as a placeholder with none of its content, also when the request succeeded;
//   - a query of at most 8 KB nested 3,837 levels or more passed the hook and was skipped whole by the receiver;
//   - a caller's query shaped like a placeholder was stored as given, indistinguishable from one the hook made.
// Run against a copy only (test-api.sh refuses the live address).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { api, useSession } from './lib.mjs';

// Signed in for the whole file (plan 1.3 package 3): api() sends the session's cookie, CSRF token and Origin.
useSession();

const FLUSH_WAIT_MS = 20_000; // the hook posts every 2 seconds; allow for a busy host

// The query-log rows whose request id ends with the caller's id (the proxy prepends its own UUID; Cube may append
// "-span-N"), as in tests/api/cube-proxy.test.mjs. (scripts/verify.sh no longer goes through the proxy.)
async function rowsFor(callerId) {
  const res = await api('GET', '/api/query-log?limit=1000');
  assert.equal(res.status, 200);
  const suffix = new RegExp(`-${callerId}(-span-[0-9]+)?$`);
  return res.body.filter((r) => suffix.test(r.request_id || ''));
}

// A load request by GET with the query as text in the URL; brackets, braces, colons and commas are left as they are,
// so a large query stays under Node's 16 KB header limit.
const urlText = (text) => encodeURIComponent(text).replace(/%(5B|5D|7B|7D|3A|2C)/g, (m) => decodeURIComponent(m));
const getLoad = (query, callerId) =>
  api('GET', `/cubejs-api/v1/load?query=${urlText(typeof query === 'string' ? query : JSON.stringify(query))}`, undefined, {
    'x-request-id': callerId,
  });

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

test('an oversized successful load keeps a summary without filter values; a query deeper than 100 levels and a forged placeholder are stored; the neighbours are stored', async () => {
  const run = `apitest-qlog-sum-${randomUUID().slice(0, 8)}`;
  const ids = { before: `${run}-a`, big: `${run}-b`, deep: `${run}-c`, forged: `${run}-d`, after: `${run}-e` };
  // A valid query whose filter has 900 values: over the 8192-byte bound, and still short enough for a GET.
  const marker = 'zqv';
  const big = {
    measures: ['sales.revenue'],
    dimensions: ['sales.channel'],
    timeDimensions: [{ dimension: 'sales.ordered_at', granularity: 'month', dateRange: 'last 24 months' }],
    filters: [{ member: 'sales.channel', operator: 'equals', values: Array.from({ length: 900 }, (_, i) => `${marker}${i}`) }],
    limit: 10,
  };
  assert.ok(Buffer.byteLength(JSON.stringify(big)) > 8192);
  const deepText = `{"measures":["sales.revenue"],"zz":${'['.repeat(150)}0${']'.repeat(150)}}`; // 151 levels; Cube refuses "zz"
  const forged = { omitted: true, reason: 'too large', bytes: 1, limit_bytes: 8192, measures: ['sales.revenue'] };
  const answers = await Promise.all([
    getLoad({ measures: ['sales.apitest_no_such_member_a'] }, ids.before),
    getLoad(big, ids.big),
    getLoad(deepText, ids.deep),
    getLoad(forged, ids.forged),
    getLoad({ measures: ['sales.apitest_no_such_member_e'] }, ids.after),
  ]);
  assert.deepEqual(answers.map((a) => a.status), [400, 200, 400, 400, 400]);
  const rows = await waitForRows(ids);
  for (const k of Object.keys(ids)) assert.equal(rows[k].length, 1, `the ${k} request is in the query log`);

  const b = rows.big[0];
  assert.equal(b.status, 'success');
  assert.equal(b.event, 'Load Request Success');
  // Cube passes the query to the hook after its own normalisation, so the size is not the size of what was sent.
  assert.ok(b.query.bytes > 8192, `the placeholder gives the size (${b.query.bytes} bytes)`);
  assert.deepEqual(b.query, {
    omitted: true,
    reason: 'too large',
    bytes: b.query.bytes,
    limit_bytes: 8192,
    summary: {
      measures: ['sales.revenue'],
      dimensions: ['sales.channel'],
      timeDimensions: [{ dimension: 'sales.ordered_at', granularity: 'month', dateRange: 'last 24 months' }],
      filters: [{ member: 'sales.channel', operator: 'equals' }],
      limit: 10,
    },
  });
  assert.ok(!JSON.stringify(b.query).includes(marker), 'no filter value in the stored query');

  assert.deepEqual(rows.deep[0].query, {
    omitted: true, reason: 'too deep', depth_limit: 100, summary: { measures: ['sales.revenue'] },
  });
  // A caller's query shaped like a placeholder is kept inside a wrapper whose "omitted" is false. (Cube adds its own
  // keys to a query before the hook sees it, such as "timezone", so the wrapped query is compared key by key.)
  const f = rows.forged[0].query;
  assert.deepEqual(Object.keys(f).sort(), ['omitted', 'query', 'reason']);
  assert.equal(f.omitted, false);
  assert.equal(f.reason, 'shaped like a placeholder');
  for (const [k, v] of Object.entries(forged)) assert.deepEqual(f.query[k], v, `the wrapped query keeps ${k}`);
  assert.deepEqual(rows.before[0].query.measures, ['sales.apitest_no_such_member_a']);
  assert.deepEqual(rows.after[0].query.measures, ['sales.apitest_no_such_member_e']);
});
