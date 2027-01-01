import { test } from 'vitest';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import type pg from 'pg';
import { HttpError } from '../src/errors.js';
import { withRenderLock } from '../src/renderLock.js';

function renderPool(fault?: 'connect' | 'acquire' | 'unlock' | 'unconfirmed' | 'lost') {
  const clients: EventEmitter[] = [];
  const queries: { sql: string; keys: number[] }[] = [];
  const releases: boolean[] = [];
  let owner: EventEmitter | undefined;
  const pool = {
    connect() {
      if (fault === 'connect') return Promise.reject(Error('private connection details'));
      const client = new EventEmitter();
      clients.push(client);
      return Promise.resolve(
        Object.assign(client, {
          query(sql: string, keys: number[]) {
            queries.push({ sql, keys: [...keys] });
            if (sql.includes('pg_try_advisory_lock')) {
              if (fault === 'acquire') return Promise.reject(Error('private query details'));
              const locked = !owner;
              if (locked) owner = client;
              return Promise.resolve({ rows: [{ locked }] });
            }
            if (!sql.includes('pg_advisory_unlock')) throw Error('Unexpected statement');
            if (fault === 'unlock') return Promise.reject(Error('private query details'));
            if (fault === 'lost') client.emit('error', Error('private connection details'));
            const unlocked = client === owner && fault !== 'unconfirmed';
            if (unlocked) owner = undefined;
            return Promise.resolve({ rows: [{ unlocked }] });
          },
          release(discard: boolean) {
            releases.push(discard);
            if (discard && client === owner) owner = undefined;
          },
        }),
      );
    },
  } as unknown as pg.Pool;
  return { pool, clients, queries, releases };
}

test('a competing caller gets busy without running or unlocking the active render', async () => {
  const { pool, clients, queries, releases } = renderPool();
  const file = await withRenderLock(pool, async () => {
    assert.equal(clients.length, 1);
    assert.deepEqual(releases, []);
    await assert.rejects(
      withRenderLock(pool, () => assert.fail('busy caller issued a ticket')),
      new HttpError(503, 'Renderer busy'),
    );
    assert.deepEqual(releases, [false]);
    assert.equal(queries.length, 2);
    return 'file';
  });
  assert.equal(file, 'file');
  assert.deepEqual(releases, [false, false]);
  assert.equal(queries.length, 3);
  assert.match(queries[0]!.sql, /pg_try_advisory_lock/);
  assert.match(queries[1]!.sql, /pg_try_advisory_lock/);
  assert.match(queries[2]!.sql, /pg_advisory_unlock/);
  assert.equal(queries[0]!.keys.length, 2);
  for (const query of queries) assert.deepEqual(query.keys, queries[0]!.keys);
  for (const client of clients) assert.equal(client.listenerCount('error'), 0);
  assert.equal(await withRenderLock(pool, () => Promise.resolve('next')), 'next');
});

test('a refused render attempts unlock and preserves the access error even if cleanup fails', async () => {
  for (const fault of [undefined, 'unlock'] as const) {
    const { pool, clients, queries, releases } = renderPool(fault);
    const refused = new HttpError(403, 'Download no longer available');
    await assert.rejects(
      withRenderLock(pool, () => Promise.reject(refused)),
      (error: unknown) => error === refused,
    );
    assert.match(queries[1]!.sql, /pg_advisory_unlock/);
    assert.deepEqual(releases, [fault === 'unlock']);
    assert.equal(clients[0]!.listenerCount('error'), 0);
  }
});

test('connection and acquisition failures do not run the job or reveal database errors', async () => {
  for (const fault of ['connect', 'acquire'] as const) {
    const { pool, clients, releases } = renderPool(fault);
    await assert.rejects(
      withRenderLock(pool, () => assert.fail('unexpected render')),
      new HttpError(503, 'Renderer unavailable'),
    );
    assert.deepEqual(releases, fault === 'connect' ? [] : [true]);
    for (const client of clients) assert.equal(client.listenerCount('error'), 0);
  }
});

test('a lost session during rendering discards both the file and the connection', async () => {
  const { pool, clients, releases } = renderPool();
  await assert.rejects(
    withRenderLock(pool, (lost) => {
      assert.equal(lost.aborted, false);
      clients[0]!.emit('error', Error('private connection details'));
      assert.equal(lost.aborted, true);
      assert.deepEqual(releases, []);
      return Promise.resolve('private file');
    }),
    new HttpError(503, 'Renderer unavailable'),
  );
  assert.deepEqual(releases, [true]);
  assert.equal(clients[0]!.listenerCount('error'), 0);
});

test('failed or unverified unlock never returns a file or reuses the client', async () => {
  for (const fault of ['unlock', 'unconfirmed', 'lost'] as const) {
    const { pool, clients, releases } = renderPool(fault);
    await assert.rejects(
      withRenderLock(pool, () => Promise.resolve('private file')),
      new HttpError(503, 'Renderer unavailable'),
    );
    assert.deepEqual(releases, [true]);
    assert.equal(clients[0]!.listenerCount('error'), 0);
  }
});
