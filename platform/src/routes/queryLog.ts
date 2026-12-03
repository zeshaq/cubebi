// The query log: POST /internal/query-log receives batches from the logger hook in cube/cube.js; GET /api/query-log
// lists them.
import { timingSafeEqual } from 'node:crypto';
import type { Express } from 'express';
import type pg from 'pg';
import { wrap } from '../errors.js';
import type { Body } from '../validate.js';

/**
 * Whether the X-Cubebi-Internal header carries the internal token. Constant-time for tokens of the right length; a
 * missing token, an empty expected token or a token of another length is refused without comparing. Never throws.
 */
export function isInternalAuthorized(given: string | undefined, expected: string): boolean {
  const g = Buffer.from(String(given || ''));
  const e = Buffer.from(String(expected || ''));
  return e.length > 0 && g.length === e.length && timingSafeEqual(g, e);
}

/** At most this many records are stored from one batch; the rest are dropped. */
export const MAX_RECORDS = 500;

export const QUERY_LOG_COLUMNS = [
  'at',
  'request_id',
  'status',
  'event',
  'api_type',
  'user_sub',
  'query',
  'sql',
  'duration_ms',
  'used_pre_aggregations',
  'db_type',
  'error',
] as const;

/** One record of a batch as the values of QUERY_LOG_COLUMNS, in order. A record that is not an object throws. */
export function recordValues(record: unknown, now: () => string = () => new Date().toISOString()): unknown[] {
  const r = record as Record<string, unknown>;
  return [
    r.at || now(),
    r.request_id ?? null,
    r.status === 'success' ? 'success' : 'error',
    // An event that is not a string is stored as String() makes it ("[object Object]"), as before the rewrite.
    // eslint-disable-next-line @typescript-eslint/no-base-to-string
    String(r.event || 'unknown').slice(0, 100),
    r.api_type ?? null,
    r.user_sub ?? null,
    r.query == null ? null : JSON.stringify(r.query),
    r.sql ?? null,
    Number.isFinite(r.duration_ms) ? r.duration_ms : null,
    Boolean(r.used_pre_aggregations),
    r.db_type ?? null,
    r.error ?? null,
  ];
}

/** GET /api/query-log?limit: 100 when absent or not a number, else clamped to 1..1000. */
export function queryLogLimit(raw: unknown): number {
  return Math.min(Math.max(Number(raw) || 100, 1), 1000);
}

export function registerQueryLog(app: Express, pool: pg.Pool, internalToken: string): void {
  app.post(
    '/internal/query-log',
    wrap(async (req, res) => {
      if (!isInternalAuthorized(req.get('X-Cubebi-Internal'), internalToken)) {
        res.status(403).json({ error: 'Forbidden' });
        return;
      }
      const body = req.body as Body | undefined;
      const records = Array.isArray(body?.records) ? (body.records as unknown[]).slice(0, MAX_RECORDS) : [];
      if (records.length) {
        const cols = QUERY_LOG_COLUMNS;
        const values: unknown[] = [];
        const rows = records.map((r, i) => {
          values.push(...recordValues(r));
          return `(${cols.map((_, j) => `$${i * cols.length + j + 1}`).join(',')})`;
        });
        await pool.query(`INSERT INTO query_log (${cols.join(',')}) VALUES ${rows.join(',')}`, values);
      }
      res.status(204).end();
    }),
  );

  app.get(
    '/api/query-log',
    wrap(async (req, res) => {
      const limit = queryLogLimit(req.query.limit);
      const params: unknown[] = [limit];
      let where = '';
      if (req.query.status === 'success' || req.query.status === 'error') {
        params.push(req.query.status);
        where = 'WHERE status = $2';
      }
      const { rows } = await pool.query(
        `SELECT id, at, request_id, status, event, api_type, user_sub, query, sql, duration_ms,
                used_pre_aggregations, db_type, error
         FROM query_log ${where} ORDER BY at DESC LIMIT $1`,
        params,
      );
      res.json(rows);
    }),
  );
}
