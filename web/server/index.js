import express from 'express';
import jwt from 'jsonwebtoken';
import pg from 'pg';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID, timingSafeEqual } from 'node:crypto';

const {
  PORT = 8080, CUBE_URL = 'http://cube:4000', CUBEJS_API_SECRET, APP_DB_URL, CUBEBI_INTERNAL_TOKEN,
  CUBEBI_ALLOWED_HOSTS = '',
} = process.env;
if (!CUBEJS_API_SECRET || !APP_DB_URL) {
  console.error('CUBEJS_API_SECRET and APP_DB_URL are required');
  process.exit(1);
}

const pool = new pg.Pool({ connectionString: APP_DB_URL, max: 10 });
// Without a listener, an error on an idle connection (e.g. a database restart) crashes the process.
pool.on('error', (e) => console.error('Idle database connection error:', e.message));

// Idempotent schema changes applied at startup (fresh installs get the base tables from db/init).
async function migrate() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS query_log (
      id                    bigserial PRIMARY KEY,
      at                    timestamptz NOT NULL DEFAULT now(),
      request_id            text,
      status                text NOT NULL,
      event                 text NOT NULL,
      api_type              text,
      user_sub              text,
      query                 jsonb,
      sql                   text,
      duration_ms           integer,
      used_pre_aggregations boolean NOT NULL DEFAULT false,
      db_type               text,
      error                 text
    );
    CREATE INDEX IF NOT EXISTS query_log_at_idx ON query_log (at DESC);
    CREATE INDEX IF NOT EXISTS query_log_status_idx ON query_log (status, at DESC);
  `);
}
const app = express();
app.disable('x-powered-by');

// Only answer requests addressed to a name we expect. Binding to localhost does not stop a web
// page from reaching this server through the user's browser by pointing its own domain at
// 127.0.0.1 (DNS rebinding); such a request carries the attacker's host name, so refuse it.
// `web` is this service's name inside the Compose network (used by Cube's logger hook).
const ALLOWED_HOSTS = new Set([
  'localhost', '127.0.0.1', '[::1]', 'web',
  ...CUBEBI_ALLOWED_HOSTS.split(',').map((h) => h.trim().toLowerCase()).filter(Boolean),
]);
app.use((req, res, next) => {
  const host = String(req.headers.host || '').toLowerCase().replace(/:\d+$/, '');
  if (!ALLOWED_HOSTS.has(host)) return res.status(403).json({ error: 'Host not allowed' });
  return next();
});

app.use(express.json({ limit: '1mb' }));
// Express 5 leaves req.body undefined when there is no JSON body; handlers expect an object.
app.use((req, _res, next) => {
  if (req.body === undefined || req.body === null) req.body = {};
  next();
});

// ---- Cube proxy: the browser never sees the API secret ------------------------
let cached = { token: null, exp: 0 };
function cubeToken() {
  const now = Math.floor(Date.now() / 1000);
  if (cached.token && cached.exp - now > 300) return cached.token;
  const exp = now + 3600;
  cached = { token: jwt.sign({ sub: 'cubebi-web', exp }, CUBEJS_API_SECRET), exp };
  return cached.token;
}

// Core endpoints the app may call. Anything else under /cubejs-api is refused.
const CUBE_PATHS = new Set([
  'load', 'meta', 'sql', 'dry-run',
  'cubesql', 'cubesql/params', 'convert-query', 'sql-filters',
]);
async function forwardToCube(req, res, path) {
  const qs = new URL(req.originalUrl, 'http://x').search;
  try {
    const headers = { Authorization: cubeToken(), 'Content-Type': 'application/json' };
    // The proxy mints every request id itself, so two requests can never share one: the query log keeps
    // one record per id (cube/cube.js). A valid caller-supplied x-request-id is appended as a suffix, so a
    // caller can still find its request in the query log.
    const callerId = req.get('x-request-id');
    headers['x-request-id'] = callerId && /^[\w-]{1,64}$/.test(callerId)
      ? `${randomUUID()}-${callerId}` : randomUUID();
    const upstream = await fetch(`${CUBE_URL}/cubejs-api/v1/${path}${qs}`, {
      method: req.method,
      headers,
      body: ['POST', 'PUT'].includes(req.method) ? JSON.stringify(req.body) : undefined,
    });
    const type = upstream.headers.get('content-type') || 'application/json';
    res.status(upstream.status).type(type).send(await upstream.text());
  } catch (e) {
    console.error(`Cube request failed (${req.method} ${path}):`, e.message);
    res.status(502).json({ error: 'Cube is unreachable' });
  }
}
// Cancel a long-running query (e.g. when a user leaves a dashboard). Registered BEFORE the
// general route below: that pattern also matches this path and would answer 404 first.
app.delete('/cubejs-api/v1/running-query/:id', (req, res) => {
  if (!/^[\w-]{1,200}$/.test(req.params.id)) return res.status(400).json({ error: 'bad id' });
  return forwardToCube(req, res, `running-query/${req.params.id}`);
});
app.all(['/cubejs-api/v1/:a', '/cubejs-api/v1/:a/:b'], (req, res) => {
  const path = [req.params.a, req.params.b].filter(Boolean).join('/');
  if (!CUBE_PATHS.has(path)) return res.status(404).json({ error: 'Not found' });
  return forwardToCube(req, res, path);
});

// ---- Small helpers ----------------------------------------------------------------
const wrap = (fn) => (req, res) =>
  fn(req, res).catch((e) => {
    if (e.status) return res.status(e.status).json({ error: e.message });
    // Postgres: foreign-key violation means the referenced chart or dashboard does not exist.
    if (e.code === '23503') return res.status(404).json({ error: 'Referenced item not found' });
    console.error(e);
    // Do not send internal error text (constraint names, SQL) to the client.
    return res.status(500).json({ error: 'Internal error' });
  });
const id = (v) => {
  const n = Number(v);
  if (!Number.isInteger(n) || n < 1) throw Object.assign(new Error('bad id'), { status: 400 });
  return n;
};
const need = (body, ...keys) => {
  for (const k of keys) if (body?.[k] === undefined || body[k] === '') throw Object.assign(new Error(`${k} is required`), { status: 400 });
};

// ---- Charts -------------------------------------------------------------------------
app.get('/api/charts', wrap(async (_req, res) => {
  const { rows } = await pool.query('SELECT * FROM charts ORDER BY updated_at DESC');
  res.json(rows);
}));

app.get('/api/charts/:id', wrap(async (req, res) => {
  const { rows } = await pool.query('SELECT * FROM charts WHERE id = $1', [id(req.params.id)]);
  rows[0] ? res.json(rows[0]) : res.status(404).json({ error: 'Not found' });
}));

app.post('/api/charts', wrap(async (req, res) => {
  need(req.body, 'name', 'query');
  const { name, description = '', query, viz = { type: 'table' } } = req.body;
  const { rows } = await pool.query(
    'INSERT INTO charts (name, description, query, viz) VALUES ($1,$2,$3,$4) RETURNING *',
    [name, description, query, viz],
  );
  res.status(201).json(rows[0]);
}));

app.put('/api/charts/:id', wrap(async (req, res) => {
  need(req.body, 'name', 'query');
  const { name, description = '', query, viz = { type: 'table' } } = req.body;
  const { rows } = await pool.query(
    `UPDATE charts SET name=$2, description=$3, query=$4, viz=$5, updated_at=now()
     WHERE id=$1 RETURNING *`,
    [id(req.params.id), name, description, query, viz],
  );
  rows[0] ? res.json(rows[0]) : res.status(404).json({ error: 'Not found' });
}));

app.delete('/api/charts/:id', wrap(async (req, res) => {
  await pool.query('DELETE FROM charts WHERE id = $1', [id(req.params.id)]);
  res.status(204).end();
}));

// ---- Dashboards ---------------------------------------------------------------------
app.get('/api/dashboards', wrap(async (_req, res) => {
  const { rows } = await pool.query(
    `SELECT d.*, count(i.id)::int AS item_count FROM dashboards d
     LEFT JOIN dashboard_items i ON i.dashboard_id = d.id
     GROUP BY d.id ORDER BY d.updated_at DESC`,
  );
  res.json(rows);
}));

app.get('/api/dashboards/:id', wrap(async (req, res) => {
  const did = id(req.params.id);
  const { rows } = await pool.query('SELECT * FROM dashboards WHERE id = $1', [did]);
  if (!rows[0]) return res.status(404).json({ error: 'Not found' });
  const items = await pool.query(
    `SELECT i.id, i.position, i.width, row_to_json(c) AS chart
     FROM dashboard_items i JOIN charts c ON c.id = i.chart_id
     WHERE i.dashboard_id = $1 ORDER BY i.position, i.id`,
    [did],
  );
  res.json({ ...rows[0], items: items.rows });
}));

app.post('/api/dashboards', wrap(async (req, res) => {
  need(req.body, 'name');
  const { rows } = await pool.query(
    'INSERT INTO dashboards (name, description) VALUES ($1,$2) RETURNING *',
    [req.body.name, req.body.description ?? ''],
  );
  res.status(201).json(rows[0]);
}));

app.put('/api/dashboards/:id', wrap(async (req, res) => {
  need(req.body, 'name');
  const { rows } = await pool.query(
    `UPDATE dashboards SET name=$2, description=$3, date_range=$4, updated_at=now()
     WHERE id=$1 RETURNING *`,
    [id(req.params.id), req.body.name, req.body.description ?? '', req.body.date_range || null],
  );
  rows[0] ? res.json(rows[0]) : res.status(404).json({ error: 'Not found' });
}));

app.delete('/api/dashboards/:id', wrap(async (req, res) => {
  await pool.query('DELETE FROM dashboards WHERE id = $1', [id(req.params.id)]);
  res.status(204).end();
}));

app.post('/api/dashboards/:id/items', wrap(async (req, res) => {
  need(req.body, 'chart_id');
  const did = id(req.params.id);
  const { rows } = await pool.query(
    `INSERT INTO dashboard_items (dashboard_id, chart_id, width, position)
     SELECT $1, $2, $3, coalesce(max(position) + 1, 0) FROM dashboard_items WHERE dashboard_id = $1
     RETURNING *`,
    [did, id(req.body.chart_id), req.body.width === 2 ? 2 : 1],
  );
  await pool.query('UPDATE dashboards SET updated_at = now() WHERE id = $1', [did]);
  res.status(201).json(rows[0]);
}));

app.put('/api/dashboards/:id/items/:itemId', wrap(async (req, res) => {
  const { rows } = await pool.query(
    'UPDATE dashboard_items SET width = $3 WHERE dashboard_id = $1 AND id = $2 RETURNING *',
    [id(req.params.id), id(req.params.itemId), req.body.width === 2 ? 2 : 1],
  );
  rows[0] ? res.json(rows[0]) : res.status(404).json({ error: 'Not found' });
}));

app.delete('/api/dashboards/:id/items/:itemId', wrap(async (req, res) => {
  await pool.query('DELETE FROM dashboard_items WHERE dashboard_id = $1 AND id = $2', [
    id(req.params.id), id(req.params.itemId),
  ]);
  res.status(204).end();
}));

app.put('/api/dashboards/:id/order', wrap(async (req, res) => {
  const did = id(req.params.id);
  const raw = req.body.itemIds;
  if (!Array.isArray(raw) || raw.length > 1000) {
    throw Object.assign(new Error('itemIds must be an array of at most 1000 ids'), { status: 400 });
  }
  const ids = raw.map(id);
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    for (const [pos, itemId] of ids.entries()) {
      await client.query('UPDATE dashboard_items SET position=$3 WHERE dashboard_id=$1 AND id=$2', [did, itemId, pos]);
    }
    await client.query('COMMIT');
  } catch (e) {
    await client.query('ROLLBACK');
    throw e;
  } finally {
    client.release();
  }
  res.status(204).end();
}));

app.get('/api/health', wrap(async (_req, res) => {
  await pool.query('SELECT 1');
  res.json({ ok: true });
}));

// ---- Query log ------------------------------------------------------------------------
function internalAuthorized(req) {
  const given = Buffer.from(String(req.get('X-Cubebi-Internal') || ''));
  const expected = Buffer.from(String(CUBEBI_INTERNAL_TOKEN || ''));
  return expected.length > 0 && given.length === expected.length && timingSafeEqual(given, expected);
}

// Receives batches from the logger hook in cube/cube.js.
app.post('/internal/query-log', wrap(async (req, res) => {
  if (!internalAuthorized(req)) return res.status(403).json({ error: 'Forbidden' });
  const records = Array.isArray(req.body?.records) ? req.body.records.slice(0, 500) : [];
  if (records.length) {
    const cols = ['at', 'request_id', 'status', 'event', 'api_type', 'user_sub', 'query', 'sql',
      'duration_ms', 'used_pre_aggregations', 'db_type', 'error'];
    const values = [];
    const rows = records.map((r, i) => {
      values.push(
        r.at || new Date().toISOString(), r.request_id ?? null, r.status === 'success' ? 'success' : 'error',
        String(r.event || 'unknown').slice(0, 100), r.api_type ?? null, r.user_sub ?? null,
        r.query == null ? null : JSON.stringify(r.query), r.sql ?? null,
        Number.isFinite(r.duration_ms) ? r.duration_ms : null, Boolean(r.used_pre_aggregations),
        r.db_type ?? null, r.error ?? null,
      );
      return `(${cols.map((_, j) => `$${i * cols.length + j + 1}`).join(',')})`;
    });
    await pool.query(`INSERT INTO query_log (${cols.join(',')}) VALUES ${rows.join(',')}`, values);
  }
  res.status(204).end();
}));

app.get('/api/query-log', wrap(async (req, res) => {
  const limit = Math.min(Math.max(Number(req.query.limit) || 100, 1), 1000);
  const params = [limit];
  let where = '';
  if (req.query.status === 'success' || req.query.status === 'error') {
    params.push(req.query.status);
    where = 'WHERE status = $2';
  }
  const { rows } = await pool.query(
    `SELECT id, at, request_id, status, event, api_type, user_sub, query, sql, duration_ms,
            used_pre_aggregations, db_type, error
     FROM query_log ${where} ORDER BY at DESC LIMIT $1`, params);
  res.json(rows);
}));

app.use('/api', (_req, res) => res.status(404).json({ error: 'Not found' }));
app.use((err, _req, res, _next) => res.status(err.status || 400).json({ error: err.message }));

// ---- Static client ---------------------------------------------------------------------
const dist = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'client', 'dist');
app.use(express.static(dist, {
  index: 'index.html',
  setHeaders: (res, file) => res.setHeader('Cache-Control', file.endsWith('index.html') ? 'no-cache' : 'public, max-age=31536000, immutable'),
}));

let server;
migrate()
  .then(() => {
    server = app.listen(PORT, () => console.log(`cubebi-web listening on ${PORT}`));
  })
  .catch((e) => {
    console.error('Migration failed', e);
    process.exit(1);
  });

// Node runs as PID 1 in the container and ignores SIGTERM unless handled; without this,
// `docker stop` waits ten seconds and then kills the process mid-request.
for (const signal of ['SIGTERM', 'SIGINT']) {
  process.on(signal, () => {
    setTimeout(() => process.exit(0), 5000).unref();
    if (!server) process.exit(0);
    server.close(() => pool.end().finally(() => process.exit(0)));
  });
}
