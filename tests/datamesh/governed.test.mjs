import assert from 'node:assert/strict';
import test from 'node:test';
import { GovernedClient } from '../../platform/dist/governed.js';
import { makeExchange } from '../../platform/dist/governedExchange.js';
import { signIn } from './client.mjs';
import { createIdentity } from './identity.mjs';
import { createMeasures, origin } from './measures.mjs';
import { limits } from './query.mjs';

const count = { measures: ['orders.count'] };
const watchdog = { timeout: 10_000 };

async function setup({ people, onRead, perPerson = limits.perPerson, wrapService } = {}) {
  const idp = createIdentity();
  const access = new Map();
  const exchanged = new Map();
  for (const person of people ?? ['reader-a', 'reader-b']) {
    const { tokens } = await signIn(idp, person);
    access.set(person, tokens.access_token);
    exchanged.set(tokens.access_token, 0);
  }

  const settings = { origin, audience: 'demo-service', scope: 'demo.read', perPerson };
  const exchange = makeExchange(idp.provider, idp.clientSecret, settings.audience, settings.scope,
    (url, init) => {
      const subject = new URLSearchParams(init.body).get('subject_token');
      assert.ok(exchanged.has(subject), 'exchange uses an authenticated subject token');
      exchanged.set(subject, exchanged.get(subject) + 1);
      return idp.fetch(url, init);
    });
  const service = createMeasures({ consume: idp.consume, onRead });
  const client = new GovernedClient(settings, exchange, wrapService ? wrapService(service) : service);
  return {
    read: (person, query, signal = new AbortController().signal) =>
      client.read(person, async () => access.get(person), query, signal),
    exchanges: person => exchanged.get(access.get(person)),
  };
}

function observe(pending) {
  return pending.then(result => ({ result }), error => ({ error }));
}

function assertCancelled(outcome, signal) {
  if ('error' in outcome) {
    assert.ok(outcome.error === signal.reason || outcome.error?.name === 'AbortError', 'read rejected on abort');
    return;
  }
  assert.ok(outcome.result.status >= 400, 'cancelled read did not succeed');
  assert.equal(Object.hasOwn(outcome.result.body ?? {}, 'data'), false);
}

test('governed reads isolate metadata and results for identical queries', watchdog, async () => {
  const { read, exchanges } = await setup();
  for (const [person, names, rows] of [
    ['reader-a', ['orders.count', 'orders.value'], [{ 'orders.count': '19' }]],
    ['reader-b', ['orders.count'], [{ 'orders.count': '7' }]],
    ['reader-a', ['orders.count', 'orders.value'], [{ 'orders.count': '19' }]],
  ]) {
    const [meta, load] = await Promise.all([read(person, null), read(person, count)]);
    assert.equal(meta.status, 200);
    assert.deepEqual(meta.body.cubes[0].measures.map(measure => measure.name), names);
    assert.equal(load.status, 200);
    assert.deepEqual(load.body.data, rows);
  }
  assert.equal(exchanges('reader-a'), 4);
  assert.equal(exchanges('reader-b'), 2);
});

test('a service retry exchanges again after the first token was consumed', watchdog, async () => {
  let attempts = 0;
  const { read, exchanges } = await setup({
    wrapService: service => async (url, init) => {
      const response = await service(url, init);
      if (++attempts !== 1) return response;
      assert.equal(response.status, 200);
      return Response.json({ refused: 'Request refused' }, { status: 429, headers: { 'retry-after': '0' } });
    },
  });
  const answer = await read('reader-a', count);
  assert.equal(answer.status, 200);
  assert.deepEqual(answer.body.data, [{ 'orders.count': '19' }]);
  assert.equal(attempts, 2);
  assert.equal(exchanges('reader-a'), 2);
});

test('service access denial does not retry metadata or data', watchdog, async () => {
  let attempts = 0;
  const { read, exchanges } = await setup({
    people: ['reader-c'],
    wrapService: service => async (url, init) => {
      attempts++;
      const response = await service(url, init);
      assert.equal(response.status, 403);
      response.headers.set('retry-after', '0');
      return response;
    },
  });
  for (const [index, query] of [null, count].entries()) {
    const answer = await read('reader-c', query);
    assert.equal(answer.status, 403);
    assert.equal(Object.hasOwn(answer.body ?? {}, 'data'), false);
    assert.equal(Object.hasOwn(answer.body ?? {}, 'cubes'), false);
    assert.equal(attempts, index + 1);
    assert.equal(exchanges('reader-c'), index + 1);
  }
});

test('dashboard metadata and tiles share a per-person queue and queued aborts skip exchange', watchdog, async t => {
  const started = Promise.withResolvers();
  const hold = Promise.withResolvers();
  t.after(() => hold.resolve());
  let reads = 0;
  const perPerson = 2;
  const { read, exchanges } = await setup({
    perPerson,
    onRead: ({ sub }) => {
      if (sub !== 'reader-a') return;
      if (++reads === perPerson) started.resolve();
      if (reads <= perPerson) return hold.promise;
    },
  });
  const tiles = [observe(read('reader-a', null)), observe(read('reader-a', count))];
  await started.promise;

  const abort = new AbortController();
  const cancelled = observe(read('reader-a', count, abort.signal));
  const nextTile = observe(read('reader-a', count));
  assert.equal((await read('reader-b', count)).status, 200);
  assert.equal(reads, perPerson);
  assert.equal(exchanges('reader-a'), perPerson);
  abort.abort();
  assertCancelled(await cancelled, abort.signal);
  assert.equal(exchanges('reader-a'), perPerson);

  hold.resolve();
  for (const { result } of await Promise.all([...tiles, nextTile])) assert.equal(result?.status, 200);
  assert.equal(reads, perPerson + 1);
  assert.equal(exchanges('reader-a'), perPerson + 1);
});

test('aborting an in-flight client read aborts its load transport and frees the queue', watchdog, async t => {
  const started = Promise.withResolvers();
  const hold = Promise.withResolvers();
  const firstDone = Promise.withResolvers();
  const transportAborted = Promise.withResolvers();
  t.after(() => hold.resolve());
  let loads = 0;
  const { read } = await setup({
    perPerson: 1,
    onRead: ({ meta }) => {
      if (!meta) {
        started.resolve();
        return hold.promise;
      }
    },
    wrapService: service => async (url, init) => {
      const response = service(url, init);
      if (new URL(url).pathname !== '/cubejs-api/v1/load' || ++loads !== 1) return response;
      const aborted = Promise.withResolvers();
      const onAbort = () => {
        transportAborted.resolve();
        aborted.reject(init.signal.reason);
      };
      init.signal?.addEventListener('abort', onAbort, { once: true });
      if (init.signal?.aborted) onAbort();
      void response.then(firstDone.resolve, firstDone.resolve);
      try {
        return await Promise.race([response, aborted.promise]);
      } finally {
        init.signal?.removeEventListener('abort', onAbort);
      }
    },
  });
  const abort = new AbortController();
  const pending = observe(read('reader-a', count, abort.signal));
  await started.promise;
  const next = observe(read('reader-a', null));
  abort.abort();
  await transportAborted.promise;
  assertCancelled(await pending, abort.signal);
  hold.resolve();
  await firstDone.promise;
  assert.equal((await next).result?.status, 200);
});
