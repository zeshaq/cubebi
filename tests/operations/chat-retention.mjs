// Disposable PostgreSQL in test-worker.sh. Synthetic threads, real purge.
import assert from 'node:assert/strict';
import pg from 'pg';
import { purgeThreads } from './dist/chatRetention.js';

const pool = new pg.Pool({ connectionString: process.env.APP_DB_URL });
try {
  const thread = async (owner, title, days) => (await pool.query(
    `INSERT INTO chat_threads(owner_sub,title,created_at,updated_at)
     VALUES ($1,$2,now()-($3||' days')::interval,now()-($3||' days')::interval) RETURNING id`,
    [owner, title, days])).rows[0].id;
  const message = async (threadId, kind, text, days) => pool.query(
    `INSERT INTO chat_messages(thread_id,kind,payload,created_at)
     VALUES ($1,$2,$3::jsonb,now()-($4||' days')::interval)`,
    [threadId, kind, JSON.stringify({ text }), days]);
  const hasThread = async id => (await pool.query('SELECT 1 FROM chat_threads WHERE id=$1', [id])).rowCount === 1;
  const messages = async id => Number((await pool.query(
    'SELECT count(*)::int AS n FROM chat_messages WHERE thread_id=$1', [id])).rows[0].n);
  const call = async (threadId, days) => (await pool.query(
    `INSERT INTO model_calls(user_sub,thread_id,route,status,started_at)
     VALUES ('retention',$1,'chat','completed',now()-($2||' days')::interval) RETURNING id`,
    [threadId, days])).rows[0].id;

  const staleEmpty = await thread('retention', 'Stale empty', 45);
  const stale = await thread('retention', 'Stale', 45);
  await message(stale, 'user', 'Old', 45);
  await message(stale, 'assistant', 'Old reply', 45);
  const otherStale = await thread('other', 'Other stale', 45);
  await message(otherStale, 'user', 'Other old', 45);
  const mid = await thread('retention', 'Mid-age', 10);
  await message(mid, 'user', 'Mid', 10);
  const mixed = await thread('retention', 'Mixed', 45);
  await message(mixed, 'user', 'Old', 45);
  await message(mixed, 'user', 'Fresh', 1);
  const fresh = await thread('retention', 'Fresh', 1);
  await message(fresh, 'user', 'Fresh', 1);
  const staleCall = await call(stale, 45);
  const freshCall = await call(fresh, 1);

  await purgeThreads(pool, 30);
  assert.equal(await hasThread(staleEmpty), false);
  assert.equal(await hasThread(stale), false);
  assert.equal(await messages(stale), 0);
  assert.equal(await hasThread(otherStale), false);
  assert.equal(await messages(otherStale), 0);
  assert.equal(await hasThread(mid), true);
  assert.equal(await messages(mid), 1);
  assert.equal(await hasThread(mixed), true);
  assert.equal(await messages(mixed), 2);
  assert.equal(await hasThread(fresh), true);
  assert.equal(await messages(fresh), 1);
  assert.deepEqual((await pool.query(`SELECT id,thread_id FROM model_calls WHERE user_sub='retention' ORDER BY started_at`)).rows,
    [{ id: staleCall, thread_id: stale }, { id: freshCall, thread_id: fresh }]);

  await purgeThreads(pool, 5);
  await purgeThreads(pool, 5);
  assert.equal(await hasThread(mid), false);
  assert.equal(await messages(mid), 0);
  assert.equal(await hasThread(mixed), true);
  assert.equal(await messages(mixed), 2);
  assert.equal(await hasThread(fresh), true);
  assert.equal(await messages(fresh), 1);
  assert.equal((await pool.query(`SELECT count(*)::int AS n FROM model_calls WHERE user_sub='retention'`)).rows[0].n, 2);
  console.log('Expired empty and stale threads purged, fresh messages and model_calls preserved.');
} finally {
  await pool.end();
}
