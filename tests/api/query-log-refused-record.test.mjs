// Invalid member names must be stripped before jsonb storage without losing adjacent records.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { api, useSession } from './lib.mjs';

// Signed in for the whole file (plan 1.3 package 3): api() sends the session's cookie, CSRF token and Origin.
useSession();

const FLUSH_WAIT_MS = 20_000; // Cube's logger posts every 2 seconds; allow for a busy host

// The query-log rows whose request id ends with the caller's id (the proxy prepends its own UUID; Cube may append
// "-span-N"), as in tests/api/cube-proxy.test.mjs. (scripts/verify.sh no longer goes through the proxy.)
async function rowsFor(callerId) {
  const res = await api('GET', '/api/query-log?limit=1000');
  assert.equal(res.status, 200);
  const suffix = new RegExp(`-${callerId}(-span-[0-9]+)?$`);
  return res.body.filter((r) => suffix.test(r.request_id || ''));
}

const load = (query, callerId) =>
  api('GET', `/cubejs-api/v1/load?query=${encodeURIComponent(JSON.stringify(query))}`, undefined, {
    'x-request-id': callerId,
  });

test('redaction removes a NUL member and preserves the batch', async () => {
  const run = `apitest-qlog-${randomUUID().slice(0, 8)}`;
  const ids = { before: `${run}-a`, bad: `${run}-b`, after: `${run}-c` };
  // Three requests in one flush window, the middle one with a NUL escape in a member name. The other two name a
  // member that does not exist, so Cube answers them at once too (an error row each).
  const answers = await Promise.all([
    load({ measures: ['sales.apitest_no_such_member_a'] }, ids.before),
    load({ measures: ['sales.rev\u0000x'] }, ids.bad),
    load({ measures: ['sales.apitest_no_such_member_c'] }, ids.after),
  ]);
  for (const res of answers) assert.equal(res.status, 400, 'Cube refuses each of the three queries');

  const deadline = Date.now() + FLUSH_WAIT_MS;
  let before = [];
  let after = [];
  while (Date.now() < deadline) {
    before = await rowsFor(ids.before);
    after = await rowsFor(ids.after);
    if (before.length && after.length) break;
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
  assert.equal(before.length, 1, 'the request before the refused one is in the query log');
  assert.equal(after.length, 1, 'the request after the refused one is in the query log');
  assert.equal(before[0].status, 'error');
  assert.equal(after[0].status, 'error');
  const invalid = await rowsFor(ids.bad);
  assert.equal(invalid.length, 1);
  assert.deepEqual(invalid[0].query, {});
  assert.equal(invalid[0].error, '[redacted]');
});
