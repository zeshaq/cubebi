import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dashboardNavigation, readWithBackoff } from '../../web/client/src/readBackoff.js';

const limit = (after = '1') => new Response(null, { status: 429, headers: { 'Retry-After': after } });
const url = '/cubejs-api/v1/load?query=example';
const get = { method: 'GET' };
const current = () => true;
const cold = () => Response.json({ error: 'Error: No pre-aggregation partitions were built yet for the pre-aggregation serving this query' }, { status: 400 });

test('simultaneous reads share one short retry and sustained limits postpone it until two quiet seconds', async t => {
  const { readWithBackoff: read } = await import('../../web/client/src/readBackoff.js?burst');
  let now = 0;
  t.mock.getter(globalThis, 'performance', () => ({ now: () => now }));
  t.mock.method(Math, 'random', () => 0.5);

  async function firstRetry(path) {
    const replies = [limit('2'), new Response()];
    const waits = [];
    await read(path, get, undefined, current, () => replies.shift(), ms => waits.push(ms));
    return waits;
  }

  assert.deepEqual(await Promise.all([firstRetry(url), firstRetry('/api/dashboards')]), [[2750], [4500]]);
  for (let i = 0; i < 3; i++) {
    now += 1999;
    assert.deepEqual(await firstRetry(url), [4500]);
  }
  now += 2000;
  assert.deepEqual(await Promise.all([firstRetry(url), firstRetry('/api/dashboards')]), [[2750], [4500]]);
});

test('cancelling an overlapping wait leaves a long traffic wait counted until it settles', async t => {
  const { readWithBackoff: read } = await import('../../web/client/src/readBackoff.js?overlap');
  let now = 0;
  t.mock.getter(globalThis, 'performance', () => ({ now: () => now }));
  t.mock.method(Math, 'random', () => 0.5);

  function retry(wait, signal, after = '1') {
    const replies = [limit(after), new Response()];
    return read(url, get, signal, current, () => replies.shift(), wait);
  }

  let release;
  const held = new Promise(resolve => { release = resolve; });
  const waits = [];
  const long = retry(ms => { waits.push(ms); return held; }, undefined, '3');
  const controller = new AbortController();
  const cancelled = retry(undefined, controller.signal);
  await Promise.resolve();
  assert.deepEqual(waits, [3750]);
  controller.abort();
  await assert.rejects(cancelled, { name: 'AbortError' });

  now = 2500;
  await retry(ms => waits.push(ms));
  assert.deepEqual(waits, [3750, 3500]);
  now = 3750;
  release();
  await long;
  now = 4500;
  await retry(ms => waits.push(ms));
  assert.deepEqual(waits, [3750, 3500, 1750]);
});

test('a second retry keeps its three-second spread and restarts the quiet period', async t => {
  const { readWithBackoff: read } = await import('../../web/client/src/readBackoff.js?second');
  let now = 0;
  t.mock.getter(globalThis, 'performance', () => ({ now: () => now }));
  t.mock.method(Math, 'random', () => 0.5);
  const waits = [];
  const wait = ms => waits.push(ms);
  const replies = [limit(), limit('3'), new Response(), limit(), new Response()];
  const send = () => {
    // A slow response can put the second limit beyond the quiet threshold.
    if (replies.length === 4) now = 2500;
    return replies.shift();
  };
  await read(url, get, undefined, current, send, wait);
  assert.deepEqual(waits, [1750, 4500]);
  now = 4499;
  await read(url, get, undefined, current, send, wait);
  assert.deepEqual(waits, [1750, 4500, 3500]);
});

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

test('the model read before the first tile recovers from traffic limits and a Cube restart', async () => {
  const meta = '/cubejs-api/v1/meta';
  for (const status of [200, 401, 403]) {
    const end = new Response(null, { status });
    const replies = [limit(), new Response(null, { status: 502 }), end];
    const waits = [];
    const result = await readWithBackoff(meta, get, undefined, current, () => replies.shift(), ms => waits.push(ms));
    assert.equal(result, end);
    assert.equal(waits.length, 2);
    assert.equal(waits[1], 1000);
  }
});

test('model recovery excludes query errors, alternate routes and non-GET requests', async () => {
  const meta = '/cubejs-api/v1/meta';
  for (const [path, method, response] of [
    [meta, 'GET', cold()], [meta, 'POST', limit()], [meta + '?extended=true', 'GET', limit()],
    [meta + 'data', 'GET', limit()],
  ]) {
    assert.equal(await readWithBackoff(path, { method }, undefined, current, () => response, assert.fail), response);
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
    assert.deepEqual(delays, end === 502 ? [1000, 2000, 4000, 8000, 15000, 15000, 15000, 15000, 15000] : [1000, 2000]);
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

test('traffic limits during a Cube restart preserve the remaining startup waits', async () => {
  for (const status of [200, 401, 403]) {
    const end = new Response(null, { status });
    const replies = [limit(), new Response(null, { status: 502 }), limit(), cold(), end];
    const waits = [];
    const result = await readWithBackoff(url, get, undefined, current, () => replies.shift(), ms => waits.push(ms));
    assert.equal(result, end);
    assert.equal(waits.length, 4);
    assert.equal(waits[1], 1000);
    assert.equal(waits[3], 2000);
  }
});

test('interleaving traffic and startup errors cannot reset either retry limit', async () => {
  for (const replies of [
    [limit(), cold(), limit(), cold(), limit()],
    [...Array.from({ length: 9 }, cold), limit(), cold()],
  ]) {
    const last = replies.at(-1);
    const result = await readWithBackoff(url, get, undefined, current, () => replies.shift(), () => {});
    assert.equal(result, last);
  }
});

test('a traffic retry does not extend Cube startup handling to dashboard metadata', async () => {
  const gateway = new Response(null, { status: 502 });
  const replies = [limit(), gateway];
  const result = await readWithBackoff('/api/dashboards', get, undefined, current, () => replies.shift(), () => {});
  assert.equal(result, gateway);
});

test('an unpublished rollup can follow a gateway restart, other query errors are left intact', async () => {
  const replies = [new Response(null, { status: 502 }), ...Array.from({ length: 6 }, cold), new Response('complete')];
  const waits = [];
  const r = await readWithBackoff(url, get, undefined, current, () => replies.shift(), ms => waits.push(ms));
  assert.equal(await r.text(), 'complete');
  assert.equal(waits.reduce((a, b) => a + b), 60000);
  for (const body of ['bad input', '{"error":"unknown member"}', '{"error":null}']) {
    const error = new Response(body, { status: 400 });
    const res = await readWithBackoff(url, get, undefined, current, () => error, assert.fail);
    assert.equal(await res.text(), body);
  }
  const refused = await readWithBackoff(url, get, undefined, current, cold, () => {});
  assert.equal(refused.status, 400);
  assert.match((await refused.json()).error, /No pre-aggregation partitions/);
});

test('dashboard navigation spaces fresh reads only for the remainder of a busy interval', async t => {
  let now = 100;
  t.mock.getter(globalThis, 'performance', () => ({ now: () => now }));
  const waits = [], calls = [];
  const { navigate } = dashboardNavigation(ms => { waits.push(ms); now += ms; });
  const read = async (hint, status = 200) => {
    calls.push(now);
    now += 300;
    return new Response(null, { status, headers: { 'X-CubeBI-Read-Pressure': hint } });
  };
  for (const hint of ['no', 'busy', 'unexpected', 'busy']) await navigate(() => read(hint), undefined, current);
  assert.deepEqual(calls, [100, 400, 3800, 7200]);
  assert.deepEqual(waits, [3100, 3100]);
  now += 5000;
  assert.equal((await navigate(() => read('busy', 403), undefined, current)).status, 403);
  await navigate(() => read('busy'), undefined, current);
  await dashboardNavigation(ms => waits.push(ms)).navigate(() => read('busy'), undefined, current);
  assert.deepEqual(waits, [3100, 3100]);
});

test('a cancelled, superseded or changed session sends no delayed navigation read', async () => {
  const busy = () => new Response(null, { headers: { 'X-CubeBI-Read-Pressure': 'busy' } });
  for (const reason of ['cancel', 'session', 'supersede']) {
    const controller = new AbortController();
    const pending = [];
    const { navigate } = dashboardNavigation(() => new Promise(done => pending.push(done)));
    let same = true;
    await navigate(busy, undefined, current);
    const first = navigate(() => assert.fail('stale request'), controller.signal, () => same);
    let second;
    if (reason === 'cancel') controller.abort();
    if (reason === 'session') same = false;
    if (reason === 'supersede') second = navigate(busy, undefined, current);
    for (const done of pending) done();
    await assert.rejects(first, reason === 'session'
      ? { name: 'Error', message: 'Your session changed. Try again.' }
      : { name: 'AbortError' });
    if (second) assert.ok((await second).ok);
  }
});

test('an older dashboard response cannot overwrite a newer pacing decision', async () => {
  const waits = [];
  const { navigate } = dashboardNavigation(ms => waits.push(ms));
  let finish;
  const stale = navigate(() => new Promise(done => { finish = done; }), undefined, current);
  await navigate(() => new Response(), undefined, current);
  finish(new Response(null, { headers: { 'X-CubeBI-Read-Pressure': 'busy' } }));
  await stale;
  await navigate(() => new Response(), undefined, current);
  assert.deepEqual(waits, []);
});

test('a first or last tile limited after pacing honors Retry-After with bounded extra jitter', async t => {
  let now;
  t.mock.getter(globalThis, 'performance', () => ({ now: () => now }));
  t.mock.method(Math, 'random', () => 0.999);
  for (const index of [0, 6]) {
    const isolated = await import(`../../web/client/src/readBackoff.js?combined=${index}`);
    now = 0;
    const waits = [];
    const wait = ms => { waits.push(ms); now += ms; };
    const { navigate, tile } = isolated.dashboardNavigation(wait);
    await navigate(() => new Response(null, { headers: { 'X-CubeBI-Read-Pressure': 'busy' } }), undefined, current);
    now += 100;
    await navigate(() => new Response(), undefined, current, true);
    assert.deepEqual(waits, [2300]);
    now += 200; // descriptor response and tile setup
    for (let i = 0; i < index; i++) await tile(() => new Response(), undefined, current);
    const replies = [limit(), new Response()];
    const send = () => { now += 100; return replies.shift(); };
    await tile(() => isolated.readWithBackoff(url, get, undefined, current, send, wait), undefined, current);
    assert.equal(waits.at(-1), 1249);
    assert.equal(now, index === 0 ? 4049 : 4849);
    now += 2000;
    replies.push(limit('3'), new Response());
    await isolated.readWithBackoff(url, get, undefined, current, send, wait);
    assert.equal(waits.at(-1), 4498);
  }
});

test('finish abandoned response streams but preserve the terminal error and the last reply of an old session', async () => {
  const limited = () => new Response('slow down', { status: 429, headers: { 'Retry-After': '1' } });
  const replaced = limited();
  const terminal = new Response('role refusal', { status: 403 });
  const replies = [replaced, terminal];
  const result = await readWithBackoff(url, get, undefined, current, () => replies.shift(), () => {});
  assert.equal(replaced.bodyUsed, true);
  assert.equal(result.status, 403);
  assert.equal(await result.text(), 'role refusal');

  let active = true;
  const old = limited();
  const last = await readWithBackoff(url, get, undefined, () => active, () => old, () => { active = false; });
  assert.equal(await last.text(), 'slow down');

  const dropped = limited();
  const controller = new AbortController();
  await assert.rejects(readWithBackoff(url, get, controller.signal, current, () => dropped, () => controller.abort()),
    { name: 'AbortError' });
  assert.equal(dropped.bodyUsed, true);
});

test('stop draining a discarded response at the size or time bound', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  for (const size of [8192, 0]) {
    let cancelled = false;
    const body = new ReadableStream({
      start(c) { if (size) c.enqueue(new Uint8Array(size)); },
      cancel() { cancelled = true; },
    });
    const replies = [new Response(body, { status: 502 }), new Response()];
    const result = await readWithBackoff(url, get, undefined, current, () => replies.shift(), () => {});
    assert.equal(result.status, 200);
    assert.equal(cancelled, size > 0);
    t.mock.timers.tick(2000);
    assert.equal(cancelled, true);
  }
});

test('an advised detail uses the last second for tiles, preserving the next deadline and leaving idle pages alone', async t => {
  let now = 0;
  t.mock.getter(globalThis, 'performance', () => ({ now: () => now }));
  const delays = [];
  const { navigate, tile } = dashboardNavigation(ms => delays.push(ms));
  await navigate(() => new Response(null, { headers: { 'X-CubeBI-Read-Pressure': 'busy' } }), undefined, current);
  now = 200;
  await navigate(() => { now = 2500; return new Response(); }, undefined, current, true);
  assert.deepEqual(delays, [2200]);
  let calls = 0;
  await Promise.all(Array.from({ length: 10 }, () => tile(() => ++calls, undefined, current)));
  assert.equal(calls, 10);
  assert.deepEqual(delays.splice(1), [150, 300, 450, 600, 750, 900, 900, 900, 900]);
  now = 3400;
  await tile(() => ++calls, undefined, current);
  assert.equal(calls, 11);
  now = 4500;
  await navigate(() => { now = 6900; return new Response(); }, undefined, current);
  await navigate(() => new Response(), undefined, current);
  assert.deepEqual(delays, [2200, 2300]);
});

test('a waiting tile checks the page, the request and the session again before sending', async t => {
  let now = 0;
  t.mock.getter(globalThis, 'performance', () => ({ now: () => now }));
  for (const reason of ['page', 'tile', 'session', 'next']) {
    now = 0;
    const page = new AbortController();
    const query = new AbortController();
    let waiting = false, finish, active = true;
    const { navigate, tile } = dashboardNavigation(ms => {
      if (waiting) return new Promise(resolve => { finish = resolve; });
      now += ms;
    });
    await navigate(() => new Response(null, { headers: { 'X-CubeBI-Read-Pressure': 'busy' } }), undefined, current);
    await navigate(() => new Response(), page.signal, current, true);
    await tile(() => new Response(), undefined, current);
    waiting = true;
    const pending = tile(() => assert.fail('outdated tile'), query.signal, () => active);
    if (reason === 'page') page.abort();
    if (reason === 'tile') query.abort();
    if (reason === 'session') active = false;
    if (reason === 'next') {
      now += 10000;
      await navigate(() => new Response(), undefined, current);
    }
    finish();
    await assert.rejects(pending, reason === 'session'
      ? { name: 'Error', message: 'Your session changed. Try again.' }
      : { name: 'AbortError' });
  }
});
