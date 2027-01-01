import assert from 'node:assert/strict';
import type pg from 'pg';
import { test, vi } from 'vitest';
import { ACTOR_NAME_MAX } from '../src/audit.js';
import { HttpError } from '../src/errors.js';
import { approveReaders, displayReaders } from '../src/jobs/dashboardReaders.js';
import { PEOPLE_SQL } from '../src/routes/people.js';

const owner = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const first = { sub: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', username: 'River' };
const second = { sub: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc', username: 'Sky' };
const previous = { id: 7, readers: [first.sub] };
const people = Array.from({ length: 20 }, (_, i) => ({
  sub: `dddddddd-dddd-4ddd-8ddd-${String(i).padStart(12, '0')}`,
  username: `Reader ${i}`,
}));

function directory(rows: unknown[] = []) {
  const query = vi.fn().mockResolvedValue({ rows });
  return { db: { query } as unknown as pg.PoolClient, query };
}

test('display resolves current names in stored order and exposes only subjects and names', async () => {
  const { db, query } = directory([
    { ...first, username: 'New name', email: 'private@example.test', access: false, optedOut: true },
  ]);
  const ids = [second.sub, first.sub];
  assert.deepEqual(await displayReaders(db, owner, ids, false), { readers: [] });
  assert.deepEqual(await displayReaders(db, owner, [], true), { readers: [] });
  assert.equal(query.mock.calls.length, 0);
  assert.deepEqual(await displayReaders(db, owner, ids, true), {
    readers: [
      { sub: second.sub, username: null },
      { sub: first.sub, username: 'New name' },
    ],
  });
  assert.deepEqual(query.mock.calls, [[PEOPLE_SQL.names, [ids]]]);
});

test('PUT checks each exact local name and returns only subjects, up to 19 additional readers', async () => {
  const { db, query } = directory();
  const readers = people.slice(0, 19);
  for (const person of readers) query.mockResolvedValueOnce({ rows: [person] });
  assert.deepEqual(
    await approveReaders(db, owner, true, previous, 'PUT', { readerId: 7, email: true, readers }),
    readers.map(({ sub }) => sub),
  );
  assert.deepEqual(
    query.mock.calls,
    readers.map(({ username }) => [PEOPLE_SQL.lookup, [username]]),
  );
});

test('a missing, renamed or reassigned name gets the same refusal', async () => {
  for (const rows of [[], [{ ...first, username: 'river' }], [{ ...first, sub: second.sub }]]) {
    const { db, query } = directory(rows);
    await assert.rejects(
      approveReaders(db, owner, true, undefined, 'PUT', { readers: [first] }),
      new HttpError(400, 'Invalid dashboard reader'),
    );
    assert.deepEqual(query.mock.calls, [[PEOPLE_SQL.lookup, [first.username]]]);
  }
});

test('PUT refuses malformed or unsupported recipients before looking up even the first reader', async () => {
  const { db, query } = directory();
  for (const readers of [
    null,
    first,
    [first, null],
    [first, 'somebody@example.test'],
    [first, { sub: second.sub }],
    [first, { username: second.username }],
    [first, { ...second, sub: owner }],
    [first, { ...second, sub: first.sub }],
    [first, { ...second, username: first.username }],
    [first, { ...second, sub: second.sub.toUpperCase() }],
    [first, { ...second, sub: 'invalid' }],
    [first, { ...second, username: 1 }],
    [first, { ...second, username: '  ' }],
    [first, { ...second, username: 'a\0b' }],
    [first, { ...second, username: 'a'.repeat(ACTOR_NAME_MAX + 1) }],
    [first, { ...second, email: 'other@example.test' }],
    [first, { ...second, address: 'other@example.test' }],
    [first, { ...second, group: 'team' }],
    people,
  ])
    await assert.rejects(approveReaders(db, owner, true, undefined, 'PUT', { readers }), HttpError);
  for (const body of [{ email: 'other@example.test' }, { group: 'team' }, { address: 'other@example.test' }])
    await assert.rejects(approveReaders(db, owner, true, undefined, 'PUT', body), HttpError);
  assert.equal(query.mock.calls.length, 0);
});

test('only a current approval can be sent, replaced or removed', async () => {
  const { db, query } = directory();
  const stale = new HttpError(409, 'Refresh and review the current dashboard readers');
  for (const method of ['PUT', 'POST'] as const) {
    const fields = method === 'PUT' ? { readers: [] } : {};
    await assert.rejects(approveReaders(db, owner, true, previous, method, fields), stale);
    for (const readerId of [6, '7', null, 0, -1, 7.5, true])
      await assert.rejects(approveReaders(db, owner, true, previous, method, { ...fields, readerId }), stale);
    for (const old of [undefined, { id: 7, readers: [] }]) {
      await assert.rejects(approveReaders(db, owner, true, old, method, { readerId: 7 }), stale);
      assert.deepEqual(await approveReaders(db, owner, false, old, method, {}), []);
    }
  }
  await assert.rejects(approveReaders(db, owner, true, previous, 'PUT', { readerId: 7 }), stale);
  assert.equal(query.mock.calls.length, 0);
});

test('POST reuses the stored subjects and refuses pasted recipients', async () => {
  const { db, query } = directory();
  assert.deepEqual(await approveReaders(db, owner, true, previous, 'POST', { readerId: 7 }), [first.sub]);
  for (const extra of [{ readers: [] }, { readers: [second] }, { email: 'other@example.test' }, { group: 'team' }])
    await assert.rejects(approveReaders(db, owner, true, previous, 'POST', { readerId: 7, ...extra }), HttpError);
  assert.equal(query.mock.calls.length, 0);
});

test('after losing permission the owner can still explicitly remove all readers', async () => {
  const { db, query } = directory();
  const denied = new HttpError(403, 'Cannot name dashboard readers');
  await assert.rejects(approveReaders(db, owner, false, undefined, 'PUT', { readers: [first] }), denied);
  await assert.rejects(approveReaders(db, owner, false, previous, 'PUT', { readerId: 7, readers: [second] }), denied);
  await assert.rejects(approveReaders(db, owner, false, previous, 'POST', { readerId: 7 }), denied);
  assert.deepEqual(await approveReaders(db, owner, false, previous, 'PUT', { readerId: 7, readers: [] }), []);
  assert.equal(query.mock.calls.length, 0);
});
