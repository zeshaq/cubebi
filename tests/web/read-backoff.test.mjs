import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readWithBackoff } from '../../web/client/src/readBackoff.js';

const limit = (after = '1') => new Response(null, { status: 429, headers: { 'Retry-After': after } });
const url = '/cubejs-api/v1/load?query=example';
const get = { method: 'GET' };
const current = () => true;

test('only known read routes resume after the server delay, with bounded jitter', async () => {
  for (const [path, method] of [[url, 'GET'], ['/cubejs-api/v1/load', 'POST'], ['/cubejs-api/v1/cubesql', 'POST'],
    ['/api/dashboards', 'GET'], ['/api/dashboards/a-b', 'GET']]) {
    const replies = [limit(), limit('3'), new Response()];
    const waits = [];
    const res = await readWithBackoff(path, { method }, undefined, current, () => replies.shift(), ms => waits.push(ms));
    assert.equal(res.status, 200);
    assert.equal(waits.length, 2);
    assert.ok(waits[0] >= 1000 && waits[0] < 6000);
    assert.ok(waits[1] >= 3000 && waits[1] < 6000);
  }
});

test('persistent limits stop at two retries and later permission refusals surface immediately', async () => {
  for (const status of [429, 401, 403, 503]) {
    let calls = 0;
    const res = await readWithBackoff(url, get, undefined, current, () => {
      calls++;
      return calls === 1 || status === 429 ? limit() : new Response(null, { status });
    }, () => {});
    assert.equal(res.status, status);
    assert.equal(calls, status === 429 ? 3 : 2);
  }
});

test('writes, sign-in, unrelated reads and invalid or long delays are never replayed', async () => {
  for (const [path, method] of [['/api/dashboards', 'POST'], ['/api/dashboards/1', 'PUT'],
    ['/api/dashboards/1', 'DELETE'], ['/api/auth/login', 'GET'], ['/api/dashboards/1/draft', 'GET'],
    ['/cubejs-api/v1/loadMore', 'GET'], ['/cubejs-api/v1/running-query/a', 'DELETE']]) {
    const response = limit();
    assert.equal(await readWithBackoff(path, { method }, undefined, current, () => response, assert.fail), response);
  }
  for (const response of [limit('0'), limit('4'), limit('-1'), limit('1.5'), new Response(null, { status: 429 }),
    new Response(null, { status: 403, headers: { 'Retry-After': '1' } })]) {
    assert.equal(await readWithBackoff(url, get, undefined, current, () => response, assert.fail), response);
  }
});

test('session changes or cancellation while waiting prevent a second request', async () => {
  let active = true;
  const response = limit();
  let calls = 0;
  const send = () => { calls++; return response; };
  assert.equal(await readWithBackoff(url, get, undefined, () => active, send, () => { active = false; }), response);
  assert.equal(calls, 1);
  const controller = new AbortController();
  const pending = readWithBackoff(url, get, controller.signal, current, send);
  await Promise.resolve();
  controller.abort();
  await assert.rejects(pending, { name: 'AbortError' });
  assert.equal(calls, 2);
});

test('cold Cube reads resume automatically, with bounded waits and session checks', async () => {
  const unavailable = () => new Response(null, { status: 502 });
  for (const end of [200, 401, 403, 502]) {
    let calls = 0;
    const delays = [];
    const res = await readWithBackoff(url, get, undefined, current,
      () => ++calls < 3 ? unavailable() : new Response(null, { status: end }), ms => delays.push(ms));
    assert.equal(res.status, end);
    assert.deepEqual(delays, end === 502 ? [1000, 2000, 4000, 8000, 15000] : [1000, 2000]);
  }
  const result = unavailable();
  let active = true;
  let calls = 0;
  const send = () => { calls++; return result; };
  assert.equal(await readWithBackoff(url, get, undefined, () => active, send, () => { active = false; }), result);
  assert.equal(calls, 1);
  for (const path of ['/api/reports/1/alerts/2/check', '/api/reports/1/delivery/now', '/api/dashboards']) {
    assert.equal(await readWithBackoff(path, { method: 'POST' }, undefined, current, send, assert.fail), result);
  }
});
