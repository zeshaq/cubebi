import assert from 'node:assert/strict';
import test from 'node:test';
import { createIdentity } from './identity.mjs';
import { createMeasures, origin } from './measures.mjs';
import { exchange, signIn } from './client.mjs';

const count = { measures: ['orders.count'] };

async function setup(options) {
  const idp = createIdentity();
  const service = createMeasures({ consume: idp.consume, ...options });
  const access = new Map();
  for (const sub of ['reader-a', 'reader-b', 'reader-c']) access.set(sub, (await signIn(idp, sub)).tokens.access_token);
  async function fresh(sub) {
    const issued = await exchange(idp, access.get(sub));
    assert.equal(issued.status, 200);
    return (await issued.json()).access_token;
  }
  async function call(token, path = '/load', query = count, id = 'demo') {
    const response = await service(origin + path, {
      method: path === '/meta' ? 'GET' : 'POST',
      headers: { authorization: 'Bearer ' + token, 'x-request-id': id, 'content-type': 'application/json' },
      body: path === '/load' ? JSON.stringify(query) : undefined,
    });
    assert.equal(response.headers.get('cache-control'), 'no-store');
    assert.equal(response.headers.get('connection'), 'close');
    return response;
  }
  return { call, fresh, access };
}

test('every call needs a fresh service token, including metadata, invalid queries and refusals', async () => {
  const { call, fresh, access } = await setup();
  assert.equal((await call(access.get('reader-a'))).status, 401);
  for (const [sub, path, query, status] of [
    ['reader-a', '/meta', null, 200],
    ['reader-a', '/load', count, 200],
    ['reader-a', '/load', { sql: 'unsupported' }, 400],
    ['reader-a', '/cancel', null, 404],
    ['reader-b', '/load', { measures: ['orders.value'] }, 403],
    ['reader-c', '/meta', null, 403],
    ['reader-c', '/load', count, 403],
  ]) {
    const token = await fresh(sub);
    assert.equal((await call(token, path, query)).status, status);
    assert.equal((await call(token)).status, 401);
  }
});

test('the same query as different people has different results and metadata', async () => {
  const { call, fresh } = await setup();
  for (const [sub, expected, names] of [
    ['reader-a', '19', ['orders.count', 'orders.value']],
    ['reader-b', '7', ['orders.count']],
    ['reader-a', '19', ['orders.count', 'orders.value']],
  ]) {
    const meta = await call(await fresh(sub), '/meta');
    assert.deepEqual((await meta.json()).measures, names);
    const load = await call(await fresh(sub));
    assert.deepEqual(await load.json(), { data: [{ 'orders.count': expected }] });
  }
});

test('capacity is per person, a 429 consumes its token, and a fresh retry works after completion', async () => {
  const started = Promise.withResolvers(), finish = Promise.withResolvers();
  const { call, fresh } = await setup({
    concurrency: 1,
    onLoad: ({ id }) => {
      if (id === 'held') {
        started.resolve();
        return finish.promise;
      }
    },
  });
  const pending = call(await fresh('reader-a'), '/load', count, 'held');
  await started.promise;
  const token = await fresh('reader-a');
  const busy = await call(token);
  assert.equal(busy.status, 429);
  assert.equal(busy.headers.has('retry-after'), false);
  assert.equal((await call(token)).status, 401);
  assert.equal((await call(await fresh('reader-b'))).status, 200);
  finish.resolve();
  assert.equal((await pending).status, 200);
  assert.equal((await call(await fresh('reader-a'))).status, 200);
});

test('only the owner may cancel an in-flight load, releasing its slot without returning data', async () => {
  const started = Promise.withResolvers(), hold = Promise.withResolvers();
  const { call, fresh } = await setup({
    onLoad: ({ id }) => {
      if (id === 'held') {
        started.resolve();
        return hold.promise;
      }
    },
  });
  const pending = call(await fresh('reader-a'), '/load', count, 'held');
  await started.promise;
  assert.equal((await call(await fresh('reader-b'), '/cancel', null, 'held')).status, 404);
  const token = await fresh('reader-a');
  assert.equal((await call(token, '/cancel', null, 'held')).status, 200);
  assert.equal((await call(token)).status, 401);
  const result = await pending;
  assert.equal(result.status, 409);
  assert.deepEqual(await result.json(), { error: 'cancelled' });
  assert.equal((await call(await fresh('reader-a'))).status, 200);
  hold.resolve();
});
