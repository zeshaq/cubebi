import assert from 'node:assert/strict';
import test from 'node:test';
import { limits } from './query.mjs';
import { createIdentity } from './identity.mjs';
import { createMeasures, origin } from './measures.mjs';
import { exchange, signIn } from './client.mjs';

const count = { measures: ['orders.count'] };

async function setup(options) {
  const idp = createIdentity();
  const service = createMeasures({ consume: token => idp.consume(token) || options?.other?.consume(token), ...options });
  const access = new Map();
  for (const sub of ['reader-a', 'reader-b', 'reader-c', 'reader-d', 'reader-e']) access.set(sub, (await signIn(idp, sub)).tokens.access_token);
  async function fresh(sub) {
    const issued = await exchange(idp, access.get(sub));
    assert.equal(issued.status, 200);
    return (await issued.json()).access_token;
  }
  async function call(token, path = '/load', query = count, id = 'demo') {
    const part = path === '/cancel' ? '/running-query/' + id : path;
    const response = await service(origin + '/cubejs-api/v1' + part, {
      method: path === '/meta' ? 'GET' : path === '/cancel' ? 'DELETE' : 'POST',
      headers: { authorization: 'Bearer ' + token, 'x-request-id': id, 'content-type': 'application/json' },
      body: path === '/load' ? JSON.stringify({ query }) : undefined,
    });
    assert.equal(response.headers.get('cache-control'), 'no-store');
    assert.equal(response.headers.get('connection'), 'close');
    return response;
  }
  return { call, fresh, access, service };
}

test('every call needs a fresh service token, including metadata, invalid queries and refusals', async () => {
  const { call, fresh, access } = await setup();
  assert.equal((await call(access.get('reader-a'))).status, 401);
  for (const [sub, path, query, status] of [
    ['reader-a', '/meta', null, 200],
    ['reader-a', '/load', count, 200],
    ['reader-a', '/load', { sql: 'unsupported' }, 400],
    ['reader-a', '/cancel', null, 404],
    ['reader-b', '/load', { measures: ['orders.value'] }, 400],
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
    assert.deepEqual((await meta.json()).cubes[0].measures.map(m => m.name), names);
    const load = await call(await fresh(sub));
    assert.deepEqual(await load.json(), { query: { ...count, limit: limits.rows }, data: [{ 'orders.count': expected }], annotation: {} });
  }
});

test('a dashboard shares its running allowance between tiles and metadata, releasing slots on completion', async () => {
  const started = Promise.withResolvers(), finish = Promise.withResolvers();
  let reads = 0;
  const { call, fresh } = await setup({
    onRead: ({ sub }) => {
      if (sub === 'reader-a') {
        if (++reads === limits.perPerson) started.resolve();
        return finish.promise;
      }
    },
  });
  const pending = Array.from({ length: limits.perPerson }, async (_, n) =>
    call(await fresh('reader-a'), n === 0 ? '/meta' : '/load', count, 'tile-' + n));
  await started.promise;
  for (const path of ['/load', '/meta']) {
    const token = await fresh('reader-a');
    const busy = await call(token, path);
    assert.equal(busy.status, 429);
    assert.equal(busy.headers.has('retry-after'), false);
    assert.equal((await call(token)).status, 401);
  }
  assert.equal((await call(await fresh('reader-b'))).status, 200);
  finish.resolve();
  for (const answer of await Promise.all(pending)) assert.equal(answer.status, 200);
  assert.equal((await call(await fresh('reader-a'))).status, 200);
});

test('concurrent dashboards also respect shared capacity across people', async () => {
  const started = Promise.withResolvers(), finish = Promise.withResolvers();
  let reads = 0;
  const { call, fresh } = await setup({
    onRead: () => {
      if (++reads === limits.total) started.resolve();
      return finish.promise;
    },
  });
  const people = ['reader-a', 'reader-b', 'reader-d', 'reader-e'];
  const pending = Array.from({ length: limits.total }, async (_, n) =>
    call(await fresh(people[n % people.length]), '/load', count, 'chart-' + n));
  await started.promise;
  const busy = await call(await fresh('reader-e'), '/meta');
  assert.equal(busy.status, 429);
  finish.resolve();
  for (const answer of await Promise.all(pending)) assert.equal(answer.status, 200);
  assert.equal((await call(await fresh('reader-e'), '/meta')).status, 200);
});

test('only the owner may cancel an in-flight load, releasing its slot without returning data', async () => {
  const started = Promise.withResolvers(), hold = Promise.withResolvers();
  const other = createIdentity({ clientId: 'other-demo-client' });
  const { call, fresh } = await setup({
    other, onRead: ({ id }) => {
      if (id === 'held') {
        started.resolve();
        return hold.promise;
      }
    },
  });
  const pending = call(await fresh('reader-a'), '/load', count, 'held');
  await started.promise;
  const second = await signIn(other, 'reader-a');
  const tokenFromOtherApp = (await (await exchange(other, second.tokens.access_token)).json()).access_token;
  assert.equal((await call(tokenFromOtherApp, '/cancel', null, 'held')).status, 404);
  assert.equal((await call(await fresh('reader-a'), '/load', count, 'held')).status, 409);
  assert.equal((await call(await fresh('reader-b'), '/cancel', null, 'held')).status, 404);
  const token = await fresh('reader-a');
  assert.equal((await call(token, '/cancel', null, 'held')).status, 200);
  assert.equal((await call(token)).status, 401);
  const result = await pending;
  assert.equal(result.status, 409);
  assert.deepEqual(Object.keys(await result.json()), ['refused']);
  assert.equal((await call(await fresh('reader-a'))).status, 200);
  hold.resolve();
});

test('the REST surface accepts a single query, keeps the cache decision private and rejects other routes', async () => {
  const { service, fresh } = await setup();
  const encoded = encodeURIComponent(JSON.stringify(count));
  for (const [method, path, status, body, id] of [
    ['GET', '/meta?extended=true', 400],
    ['POST', '/meta', 405],
    ['POST', '/sql', 404],
    ['GET', '/load', 400],
    ['GET', '/load?query=' + encoded, 200],
    ['GET', '/load?query=' + encoded + '&query=' + encoded, 400],
    ['POST', '/load', 200, { query: JSON.stringify(count) }],
    ['POST', '/load', 400, count],
    ['POST', '/load', 400, { query: count, cache: 'no-cache' }],
    ['POST', '/load', 400, { query: [count] }],
    ['POST', '/load', 400, { query: count }, 'invalid id'],
    ['POST', '/load', 400, { query: count }, 'x'.repeat(129)],
    ['POST', '/load', 200, { query: count }, 'x'.repeat(128)],
  ]) {
    const headers = { authorization: 'Bearer ' + await fresh('reader-a'), 'content-type': 'application/json' };
    if (id) headers['x-request-id'] = id;
    const answer = await service(origin + '/cubejs-api/v1' + path, { method, headers, body: JSON.stringify(body) });
    assert.equal(answer.status, status, method + ' ' + path);
  }
});

test('an unlisted member has the same refusal as an unknown one in every reference position', async () => {
  const { call, fresh } = await setup();
  for (const member of ['orders.value', 'orders.unknown']) {
    for (const patch of [
      { measures: [member] }, { dimensions: [member] }, { order: [[member, 'desc']] },
      { timeDimensions: [{ dimension: member }] }, { filters: [{ and: [{ member, operator: 'set' }] }] },
    ]) {
      const response = await call(await fresh('reader-b'), '/load', { ...count, ...patch });
      assert.equal(response.status, 400);
      assert.deepEqual(Object.keys(await response.json()), ['refused']);
    }
  }
});

test('the request body limit counts encoded bytes, including non-ASCII filter values', async () => {
  const { service, fresh } = await setup();
  const body = JSON.stringify({ query: { ...count, filters: [
    { member: 'orders.region', operator: 'equals', values: ['É'] },
  ] } });
  for (const excess of [0, 1]) {
    const response = await service(origin + '/cubejs-api/v1/load', {
      method: 'POST',
      headers: { authorization: 'Bearer ' + await fresh('reader-a'), 'content-type': 'application/json' },
      body: body + ' '.repeat(limits.bytes - Buffer.byteLength(body) + excess),
    });
    assert.equal(response.status, excess ? 400 : 200);
  }
});
