import express from 'express';
import jwt from 'jsonwebtoken';
import pg from 'pg';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const { PORT = 8080, CUBE_URL = 'http://cube:4000', CUBEJS_API_SECRET, APP_DB_URL } = process.env;
if (!CUBEJS_API_SECRET || !APP_DB_URL) {
  console.error('CUBEJS_API_SECRET and APP_DB_URL are required');
  process.exit(1);
}

const pool = new pg.Pool({ connectionString: APP_DB_URL, max: 10 });
const app = express();
app.disable('x-powered-by');
app.use(express.json({ limit: '1mb' }));

// ---- Cube proxy: the browser never sees the API secret ------------------------
let cached = { token: null, exp: 0 };
function cubeToken() {
  const now = Math.floor(Date.now() / 1000);
  if (cached.token && cached.exp - now > 300) return cached.token;
  const exp = now + 3600;
  cached = { token: jwt.sign({ sub: 'cubebi-web', exp }, CUBEJS_API_SECRET), exp };
  return cached.token;
}

const CUBE_PATHS = new Set(['load', 'meta', 'sql', 'dry-run']);
app.all('/cubejs-api/v1/:endpoint', async (req, res) => {
  if (!CUBE_PATHS.has(req.params.endpoint)) return res.status(404).json({ error: 'Not found' });
  const qs = new URL(req.originalUrl, 'http://x').search;
  try {
    const upstream = await fetch(`${CUBE_URL}/cubejs-api/v1/${req.params.endpoint}${qs}`, {
      method: req.method,
      headers: { Authorization: cubeToken(), 'Content-Type': 'application/json' },
      body: req.method === 'POST' ? JSON.stringify(req.body) : undefined,
    });
    res.status(upstream.status).type('application/json').send(await upstream.text());
  } catch (e) {
    res.status(502).json({ error: `Cube unreachable: ${e.message}` });
  }
});

// ---- Small helpers ----------------------------------------------------------------
const wrap = (fn) => (req, res) =>
  fn(req, res).catch((e) => {
    if (!e.status) console.error(e);
    res.status(e.status || 500).json({ error: e.message });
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
  const ids = (req.body.itemIds ?? []).map(id);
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

app.use('/api', (_req, res) => res.status(404).json({ error: 'Not found' }));
app.use((err, _req, res, _next) => res.status(err.status || 400).json({ error: err.message }));

// ---- Static client ---------------------------------------------------------------------
const dist = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'client', 'dist');
app.use(express.static(dist, {
  index: 'index.html',
  setHeaders: (res, file) => res.setHeader('Cache-Control', file.endsWith('index.html') ? 'no-cache' : 'public, max-age=31536000, immutable'),
}));

app.listen(PORT, () => console.log(`cubebi-web listening on ${PORT}`));
