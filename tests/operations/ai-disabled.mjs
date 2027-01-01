// Disposable PostgreSQL in test-worker.sh or verify.sh --ai-copy. No agent configured.
import assert from 'node:assert/strict';
import { once } from 'node:events';
import express from 'express';
import pg from 'pg';
import { registerAi } from './dist/routes/ai.js';
import { registerThreads } from './dist/routes/threads.js';
import { requirePermission, ROUTE_TABLE } from './dist/permissions.js';
import { finalErrorHandler } from './dist/errors.js';

const pool = new pg.Pool({ connectionString: process.env.APP_DB_URL });
const counts = async () => (await pool.query(`
  SELECT (SELECT count(*) FROM chat_threads) AS threads,
         (SELECT count(*) FROM chat_messages) AS messages,
         (SELECT count(*) FROM model_calls) AS usage,
         (SELECT count(*) FROM audit_log) AS audit
`)).rows[0];

const app = express();
app.use(express.json());
app.use((req, res, next) => {
  const role = req.headers.user === 'admin' ? 'admin' : 'viewer';
  res.locals.session = {
    userSub: 'ai-disabled-' + role, username: 'fixture', viewAs: null, claims: { roles: [role] },
  };
  next();
});
app.use(requirePermission(ROUTE_TABLE, () => {}));
registerThreads(app, pool, {});
registerAi(app, pool, {});
app.use(finalErrorHandler);

const server = app.listen(0, '127.0.0.1');
const client = globalThis.fetch;
let dispatches = 0;
globalThis.fetch = async () => {
  dispatches++;
  throw new Error('Unexpected agent request');
};
try {
  await once(server, 'listening');
  const base = 'http://127.0.0.1:' + server.address().port + '/api';
  const send = async (user, path, status, body) => {
    const method = body === undefined ? 'GET' : 'POST';
    const response = await client(base + path, {
      method, headers: { user, 'content-type': 'application/json' }, body: JSON.stringify(body), redirect: 'error',
    });
    assert.equal(response.status, status, `${user} ${method} ${path}`);
    if (status === 200) return response.json();
    const error = await response.text();
    if (status === 503) assert.match(error, /AI is disabled/);
  };

  const before = await counts();
  const thread = '/threads/00000000-0000-4000-8000-000000000001';
  for (const user of ['viewer', 'admin']) {
    const status = await send(user, '/chat/status', 200);
    assert.equal(status.enabled, false);
    assert.equal(Object.hasOwn(status, 'aiProvider'), false);
    await send(user, '/chat/menu', 503);
    await send(user, '/threads', 503);
    await send(user, '/threads', 503, { title: 'Disabled' });
    await send(user, thread + '/messages', 503, { text: 'Show revenue' });
    await send(user, thread + '/run', 503, { text: 'Show revenue' });
  }
  assert.deepEqual(await send('admin', '/admin/ai', 200), { enabled: false });
  await send('admin', '/admin/ai/check', 503, {});
  await send('viewer', '/admin/ai', 403);
  await send('viewer', '/admin/ai/check', 403, {});
  assert.equal(dispatches, 0);
  assert.deepEqual(await counts(), before);
  console.log('Disabled AI refused requests without writes or agent calls.');
} finally {
  globalThis.fetch = client;
  server.close();
  await pool.end();
}
