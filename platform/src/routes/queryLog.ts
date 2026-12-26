// The query log: POST /internal/query-log receives batches from the logger hook in cube/cube.js; GET /api/query-log
// lists them (the query-log.read permission: Developer and above, src/permissions.ts). A record whose values cannot be
// built, or that Postgres refuses, is skipped and counted in the log; the rest of its batch is stored.
// Each listed row also carries username: the name in its subject's latest sign-in record of audit_log (kept forever, while
// a session row goes at sign-out), or null without one (plan 1.7 package 2). Nothing else of audit_log is in the answer.
import { timingSafeEqual } from 'node:crypto';
import type { Express } from 'express';
import type pg from 'pg';
import { wrap } from '../errors.js';
import { PATHS } from '../permissions.js';
import { queryFilters, queryUsername } from '../queryFilters.js';
import { redactedQueryJson, redactedText } from '../queryRedaction.js';
import { wholeNumber, type Body } from '../validate.js';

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
  'queue_wait_ms',
  'cache_hit',
] as const;

/**
 * One record of a batch as the values of QUERY_LOG_COLUMNS, in order. Throws for a record whose values cannot be built:
 * `null`, or a `query` that JSON.stringify cannot serialise (nested deeper than the stack allows). buildRows catches
 * that per record.
 */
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
    redactedQueryJson(r.query),
    redactedText(r.sql),
    Number.isFinite(r.duration_ms) ? r.duration_ms : null,
    Boolean(r.used_pre_aggregations),
    r.db_type ?? null,
    redactedText(r.error),
    typeof r.queue_wait_ms === 'number' &&
    Number.isInteger(r.queue_wait_ms) &&
    r.queue_wait_ms >= 0 &&
    r.queue_wait_ms <= 2147483647
      ? r.queue_wait_ms
      : null,
    typeof r.cache_hit === 'boolean' ? r.cache_hit : null,
  ];
}

/** The code under which a record whose values cannot be built is counted, beside the SQLSTATE codes. */
export const UNBUILDABLE = 'unbuildable';

/**
 * The values of each record of a batch (recordValues). A record whose values cannot be built is skipped and counted
 * instead of failing the batch, as a record Postgres refuses is. Never throws.
 */
export function buildRows(
  records: unknown[],
  now: () => string = () => new Date().toISOString(),
): { rows: unknown[][]; unbuildable: number } {
  const rows: unknown[][] = [];
  let unbuildable = 0;
  for (const r of records) {
    try {
      rows.push(recordValues(r, now));
    } catch {
      unbuildable++;
    }
  }
  return { rows, unbuildable };
}

/** A query function as pg's pool.query is used here: SQL text and parameters. */
export type QueryFn = (text: string, values: unknown[]) => Promise<unknown>;

/** One multi-row INSERT of the given records (each the values of QUERY_LOG_COLUMNS, in order). */
export function insertStatement(rows: unknown[][]): { text: string; values: unknown[] } {
  const cols = QUERY_LOG_COLUMNS;
  const values: unknown[] = [];
  const tuples = rows.map((row, i) => {
    values.push(...row);
    return `(${cols.map((_, j) => `$${i * cols.length + j + 1}`).join(',')})`;
  });
  return { text: `INSERT INTO query_log (${cols.join(',')}) VALUES ${tuples.join(',')}`, values };
}

/**
 * The SQLSTATE of an error Postgres raised because of a record's values: class 22 (data exception, such as a NUL
 * escape in jsonb, an unreadable timestamp or a fractional integer) or 23 (integrity constraint violation).
 * Anything else (no connection, a missing table, a timeout) gives undefined: not the record's fault.
 */
export function refusedRecordCode(e: unknown): string | undefined {
  const code = typeof e === 'object' && e !== null ? (e as { code?: unknown }).code : undefined;
  return typeof code === 'string' && /^2[23][0-9A-Z]{3}$/.test(code) ? code : undefined;
}

export interface StoreResult {
  stored: number;
  skipped: number;
  /** The distinct SQLSTATE codes of the skipped records, sorted. */
  codes: string[];
}

/**
 * Stores a batch with one multi-row INSERT. If Postgres refuses it because of a record's values, the records are
 * inserted one by one and each record Postgres refuses is skipped, so one bad record cannot take the others with
 * it. Any other database error is thrown (the batch is answered 500, as before).
 */
export async function storeRecords(query: QueryFn, rows: unknown[][]): Promise<StoreResult> {
  if (!rows.length) return { stored: 0, skipped: 0, codes: [] };
  try {
    const { text, values } = insertStatement(rows);
    await query(text, values);
    return { stored: rows.length, skipped: 0, codes: [] };
  } catch (e) {
    if (!refusedRecordCode(e)) throw e;
  }
  let stored = 0;
  const codes = new Set<string>();
  for (const row of rows) {
    try {
      const { text, values } = insertStatement([row]);
      await query(text, values);
      stored++;
    } catch (e) {
      const code = refusedRecordCode(e);
      if (!code) throw e;
      codes.add(code);
    }
  }
  return { stored, skipped: rows.length - stored, codes: [...codes].sort() };
}

/** GET /api/query-log?limit: 100 when absent, 0 or not a number, 400 for a fraction, else clamped to 1..1000. */
export function queryLogLimit(raw: unknown): number {
  return Math.min(Math.max(wholeNumber(raw, 'limit') || 100, 1), 1000);
}

export function registerQueryLog(app: Express, pool: pg.Pool, internalToken: string, retentionDays = 30): void {
  app.post(
    '/internal/query-log',
    wrap(async (req, res) => {
      if (!isInternalAuthorized(req.get('X-Cubebi-Internal'), internalToken)) {
        res.status(403).json({ error: 'Forbidden' });
        return;
      }
      const body = req.body as Body | undefined;
      const records = Array.isArray(body?.records) ? (body.records as unknown[]).slice(0, MAX_RECORDS) : [];
      const { rows, unbuildable } = buildRows(records);
      const result = await storeRecords((text, values) => pool.query(text, values), rows);
      const skipped = result.skipped + unbuildable;
      if (skipped) {
        // Counts and codes only: never a record's content, which may hold a caller's query.
        console.error(
          JSON.stringify({
            message: 'Query log records skipped',
            skipped,
            stored: result.stored,
            codes: unbuildable ? [...result.codes, UNBUILDABLE].sort() : result.codes,
          }),
        );
      }
      // 204 also when every record was skipped: the batch was delivered and handled; only the records' content was
      // refused, and an error answer would let any caller make Cube log "records dropped" for nothing.
      res.status(204).end();
    }),
  );

  app.get(
    PATHS.queryLog,
    wrap(async (req, res) => {
      const limit = queryLogLimit(req.query.limit);
      const params: unknown[] = [limit];
      const filters = queryFilters(req.query, params);
      const cutoff = '$' + params.push(retentionDays);
      const where = `${filters ? filters + ' AND' : 'WHERE'} q.at >= now() - ${cutoff}::int * interval '24 hours'`;
      const { rows } = await pool.query(
        `SELECT q.id, q.at, q.request_id, q.status, q.event, q.api_type, q.user_sub, q.query, q.sql, q.duration_ms,
                q.used_pre_aggregations, q.db_type, q.error,
                q.queue_wait_ms, q.cache_hit, ${queryUsername} AS username
         FROM query_log q ${where} ORDER BY q.at DESC, q.id DESC LIMIT $1`,
        params,
      );
      res.set('Cache-Control', 'no-store').json(rows); // the rows name people (username)
    }),
  );
}
