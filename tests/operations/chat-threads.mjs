// Disposable PostgreSQL in test-worker.sh. Synthetic sessions, real routes and constraints.
import assert from 'node:assert/strict';
import { once } from 'node:events';
import express from 'express';
import pg from 'pg';
import { appendMessage } from './dist/chatStore.js';
import { registerThreads } from './dist/routes/threads.js';
import { requirePermission, ROUTE_TABLE } from './dist/permissions.js';
import { finalErrorHandler } from './dist/errors.js';

const pool = new pg.Pool({ connectionString: process.env.APP_DB_URL });
const app = express();
app.use(express.json());
app.use((req, res, next) => {
  res.locals.session = { userSub: req.headers.user, claims: { roles: [req.headers.user === 'other' ? 'admin' : 'viewer'] } };
  next();
});
app.use(requirePermission(ROUTE_TABLE, () => {}));
registerThreads(app, pool, { aiAgentSecret: 'fixture' });
app.use(finalErrorHandler);
const server = app.listen(0, '127.0.0.1');
try {
  await once(server, 'listening');
  const base = 'http://127.0.0.1:' + server.address().port + '/api/threads';
  const send = async (method, suffix, body, status, user = 'owner') => {
    const answer = await fetch(base + suffix, {
      method, headers: { user, 'content-type': 'application/json' }, body: JSON.stringify(body),
    });
    assert.equal(answer.status, status, method + ' ' + suffix);
    if (status !== 204) return answer.json();
  };
  const thread = await send('POST', '', { title: ' Test ' }, 201);
  assert.equal(thread.title, 'Test');
  const path = '/' + thread.id;
  assert.deepEqual((await send('GET', path, undefined, 200)).messages, []);
  assert.equal((await send('GET', '', undefined, 200)).items[0].id, thread.id);
  assert.equal((await send('PUT', path, { title: 'Renamed' }, 200)).title, 'Renamed');
  assert.deepEqual((await send('GET', '', undefined, 200, 'other')).items, []);
  await send('GET', path, undefined, 404, 'other');
  await send('PUT', path, { title: 'Mine' }, 404, 'other');
  await send('POST', path + '/messages', { text: 'Mine' }, 404, 'other');
  await send('DELETE', path, undefined, 404, 'other');
  await send('POST', path + '/messages', { text: 'Show revenue' }, 201);
  const append = (kind, payload) => appendMessage(pool, 'owner', thread.id, { kind, payload });
  await append('tool_call', { callId: 'a', name: 'list_views', input: {} });
  await append('tool_result', { callId: 'a', result: { views: [] }, isError: false });
  await append('assistant', { text: 'No views available' });
  await Promise.all(Array.from({ length: 47 }, (_, i) => append('user', { text: String(i) })));
  const first = await send('GET', path, undefined, 200);
  assert.equal(first.thread.title, 'Renamed');
  assert.equal(first.messages.length, 50);
  assert.deepEqual(first.messages.slice(0, 4).map(m => m.kind), ['user','tool_call','tool_result','assistant']);
  assert.deepEqual(first.messages[2].payload, { callId: 'a', result: { views: [] }, isError: false });
  assert.equal(first.next, first.messages[49].id);
  const last = await send('GET', path + '?after=' + first.next, undefined, 200);
  assert.equal(last.messages.length, 1);
  assert.ok(BigInt(last.messages[0].id) > BigInt(first.next));
  assert.equal(last.next, null);
  const feedbackPath = index => path + '/messages/' + first.messages[index].id + '/feedback';
  const feedback = { vote:'up', reason:'Matched the view' };
  const context = {role:'viewer',groups:[],country:null};
  await pool.query("UPDATE chat_threads SET access_context=$2 WHERE id=$1",[thread.id,JSON.stringify(context)]);
  await send('PUT', feedbackPath(3), feedback, 404, 'other');
  for (const index of [0,1,2]) await send('PUT',feedbackPath(index),feedback,404);
  for (const body of [{}, {vote:'up'}, {...feedback,other:1}, {...feedback,vote:true}, {...feedback,reason:'   '},
      {...feedback,reason:'x'.repeat(501)}, {...feedback,reason:'\uD800'}]) {
    await send('PUT',feedbackPath(3),body,400);
  }
  await send('PUT',feedbackPath(3),feedback,204);
  assert.deepEqual((await send('GET',path,undefined,200)).messages[3].feedback,feedback);
  const correction = {vote:'down',reason:'No views listed'};
  await send('PUT',feedbackPath(3),correction,204);
  assert.deepEqual((await send('GET',path,undefined,200)).messages[3].feedback,correction);
  await pool.query("UPDATE chat_threads SET access_context=$2 WHERE id=$1",[thread.id,JSON.stringify({...context,country:'FR'})]);
  await send('PUT',feedbackPath(3),feedback,404);
  await send('GET',path,undefined,404);
  await send('DELETE', path, undefined, 204);
  assert.equal((await pool.query('SELECT 1 FROM chat_feedback WHERE message_id=$1',[first.messages[3].id])).rowCount,0);
  assert.equal(await append('assistant', { text: 'late reply' }), null);
  assert.equal((await pool.query('SELECT * FROM chat_messages WHERE thread_id=$1', [thread.id])).rowCount, 0);
  await pool.query(`INSERT INTO chat_threads(owner_sub,title)
    SELECT 'owner', 'Thread ' || n FROM generate_series(1,51) n`);
  const threads = await send('GET', '', undefined, 200);
  assert.equal(threads.items.length, 50);
  assert.equal(threads.next, 50);
  const tail = await send('GET', '?offset=' + threads.next, undefined, 200);
  assert.equal(tail.items.length, 1);
  assert.equal(tail.next, null);
  assert.ok(!threads.items.some(t => t.id === tail.items[0].id));
  console.log('Private chat, tool history, concurrent pagination and cascading deletion passed.');
} finally {
  server.close();
  await pool.end();
}
