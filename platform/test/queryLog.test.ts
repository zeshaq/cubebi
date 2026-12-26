import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import express from 'express';
import type pg from 'pg';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { finalErrorHandler, HttpError } from '../src/errors.js';
import {
  buildRows,
  insertStatement,
  isInternalAuthorized,
  queryLogLimit,
  QUERY_LOG_COLUMNS,
  recordValues,
  refusedRecordCode,
  registerQueryLog,
  storeRecords,
  UNBUILDABLE,
} from '../src/routes/queryLog.js';

const TOKEN = 'made-up-internal-token-0123456789abcdef';

describe('the internal token check', () => {
  it('accepts the exact token', () => {
    expect(isInternalAuthorized(TOKEN, TOKEN)).toBe(true);
  });

  it.each([
    ['no token', undefined],
    ['an empty token', ''],
    ['a wrong token of the same length', 'x'.repeat(TOKEN.length)],
    ['the token with one character changed', TOKEN.slice(0, -1) + 'g'],
    ['a wrong token of another length', 'x'],
    ['a longer token that starts with the right one', TOKEN + 'x'],
    ['a shorter prefix of the right one', TOKEN.slice(0, -1)],
  ])('refuses %s without throwing', (_what, given) => {
    expect(() => isInternalAuthorized(given, TOKEN)).not.toThrow();
    expect(isInternalAuthorized(given, TOKEN)).toBe(false);
  });

  it('refuses everything when no token is configured', () => {
    expect(isInternalAuthorized('', '')).toBe(false);
    expect(isInternalAuthorized(undefined, '')).toBe(false);
    expect(isInternalAuthorized('anything', '')).toBe(false);
  });

  it('compares bytes, so a multi-byte character of the same string length is refused', () => {
    expect(() => isInternalAuthorized('é'.repeat(TOKEN.length), TOKEN)).not.toThrow();
    expect(isInternalAuthorized('é'.repeat(TOKEN.length), TOKEN)).toBe(false);
  });
});

/** A value nested `depth` arrays deep, built without recursion. */
function nested(depth: number): unknown {
  let v: unknown = 'leaf';
  for (let i = 0; i < depth; i++) v = [v];
  return v;
}

/** The JSON text of {"records":[...]} with one record whose query is nested `depth` arrays deep, built as text. */
function batchWithDeepQuery(before: object, depth: number, after: object): string {
  const deep = `{"request_id":"deep","status":"error","query":{"zz":${'['.repeat(depth)}0${']'.repeat(depth)}}}`;
  return `{"records":[${JSON.stringify(before)},${deep},${JSON.stringify(after)}]}`;
}

describe('query-log records', () => {
  const now = () => '2026-12-03T00:00:00.000Z';

  it('maps a record to the columns in order', () => {
    const values = recordValues(
      {
        at: '2026-12-01T10:00:00Z',
        request_id: 'r1',
        status: 'success',
        event: 'Load Request Success',
        api_type: 'rest',
        user_sub: 's',
        query: { measures: ['sales.revenue'] },
        sql: 'select 1',
        duration_ms: 12,
        used_pre_aggregations: true,
        db_type: 'postgres',
        error: null,
        queue_wait_ms: 0,
        cache_hit: false,
      },
      now,
    );
    expect(values).toHaveLength(QUERY_LOG_COLUMNS.length);
    expect(values).toEqual([
      '2026-12-01T10:00:00Z',
      'r1',
      'success',
      'Load Request Success',
      'rest',
      's',
      '{"measures":["sales.revenue"]}',
      '[redacted]',
      12,
      true,
      'postgres',
      null,
      0,
      false,
    ]);
  });

  it('fills defaults for an empty record, and any status but success is an error', () => {
    expect(recordValues({}, now)).toEqual([
      now(),
      null,
      'error',
      'unknown',
      null,
      null,
      null,
      null,
      null,
      false,
      null,
      null,
      null,
      null,
    ]);
    expect(recordValues({ status: 'SUCCESS', duration_ms: Infinity, event: 'x'.repeat(150) }, now).slice(2, 9)).toEqual(
      ['error', 'x'.repeat(100), null, null, null, null, null],
    );
  });

  it('appends queue_wait_ms then cache_hit, validating each independently', () => {
    expect(recordValues({ queue_wait_ms: 42, cache_hit: true }, now).slice(12)).toEqual([42, true]);
    expect(recordValues({ queue_wait_ms: -1, cache_hit: false }, now).slice(12)).toEqual([null, false]);
    expect(recordValues({ queue_wait_ms: 0, cache_hit: 'true' }, now).slice(12)).toEqual([0, null]);
  });

  it.each([
    [0, 0],
    [1, 1],
    [2147483647, 2147483647],
    [-1, null],
    [1.5, null],
    [2147483648, null],
    [Number.NaN, null],
    [Infinity, null],
    [-Infinity, null],
    ['12', null],
    [true, null],
    [null, null],
    [undefined, null],
    [[], null],
    [{}, null],
  ])('keeps queue_wait_ms %s as %s at index 12', (given, expected) => {
    expect(recordValues({ queue_wait_ms: given }, now)[12]).toBe(expected);
  });

  it.each([
    [true, true],
    [false, false],
    [0, null],
    [1, null],
    ['true', null],
    ['false', null],
    [null, null],
    [undefined, null],
    [[], null],
    [{}, null],
  ])('keeps cache_hit %s as %s at index 13', (given, expected) => {
    expect(recordValues({ cache_hit: given }, now)[13]).toBe(expected);
  });

  it('throws for a record whose values cannot be built (buildRows catches it per record)', () => {
    expect(() => recordValues(null)).toThrow(TypeError);
    expect(() => recordValues({ query: nested(100_000) })).toThrow(RangeError);
  });

  it('limits a listing to 1..1000, 100 by default', () => {
    expect(queryLogLimit(undefined)).toBe(100);
    expect(queryLogLimit('abc')).toBe(100);
    expect(queryLogLimit('0')).toBe(100);
    expect(queryLogLimit('-5')).toBe(1);
    expect(queryLogLimit('2')).toBe(2);
    expect(queryLogLimit('5000')).toBe(1000);
    expect(queryLogLimit('Infinity')).toBe(1000);
  });

  it.each(['1.5', '0.5', '-5.5', '5000.5'])('refuses the limit %s, which is not whole, with 400', (raw) => {
    expect(() => queryLogLimit(raw)).toThrow(new HttpError(400, 'limit must be a whole number'));
  });
});

describe('storing a query-log batch', () => {
  /** An error as pg raises it, with only a SQLSTATE code. */
  const pgError = (code: string) => Object.assign(new Error(`database error ${code}`), { code });
  const row = (marker: string) => recordValues({ at: '2026-12-03T00:00:00Z', request_id: marker, status: 'success' });

  /** A fake query function: refuses any INSERT whose values hold a marker in `refuse` with that marker's error. */
  function fakeQuery(refuse: Record<string, Error> = {}) {
    const calls: { text: string; values: unknown[] }[] = [];
    const query = (text: string, values: unknown[]) => {
      calls.push({ text, values });
      for (const [marker, error] of Object.entries(refuse)) {
        if (values.includes(marker)) return Promise.reject(error);
      }
      return Promise.resolve({ rowCount: values.length / QUERY_LOG_COLUMNS.length });
    };
    return { query, calls };
  }

  it('builds one multi-row INSERT with numbered parameters in column order', () => {
    const { text, values } = insertStatement([row('a'), row('b')]);
    const n = QUERY_LOG_COLUMNS.length;
    const params = (from: number) => Array.from({ length: n }, (_, j) => `$${from + j}`).join(',');
    expect(text).toBe(
      `INSERT INTO query_log (${QUERY_LOG_COLUMNS.join(',')}) VALUES (${params(1)}),(${params(n + 1)})`,
    );
    expect(values).toEqual([...row('a'), ...row('b')]);
  });

  it.each([
    ['22P05', 'a NUL escape in jsonb'],
    ['22007', 'an unreadable timestamp'],
    ['22P02', 'a fractional integer'],
    ['22003', 'a number out of range'],
    ['23502', 'a not-null violation'],
  ])('treats SQLSTATE %s (%s) as a refused record', (code) => {
    expect(refusedRecordCode(pgError(code))).toBe(code);
  });

  it.each([
    ['a lost connection', pgError('08006')],
    ['a missing table', pgError('42P01')],
    ['a cancelled statement', pgError('57014')],
    ['an error without a code', new Error('connect ECONNREFUSED')],
    ['a code that is not a string', { code: 22 }],
    ['a longer code that starts with 22', pgError('22P05x')],
    ['null', null],
    ['a string', '22P05'],
  ])('does not treat %s as a refused record', (_what, e) => {
    expect(refusedRecordCode(e)).toBeUndefined();
  });

  it('stores a good batch with one statement', async () => {
    const { query, calls } = fakeQuery();
    expect(await storeRecords(query, [row('a'), row('b'), row('c')])).toEqual({ stored: 3, skipped: 0, codes: [] });
    expect(calls).toHaveLength(1);
  });

  it('does nothing for an empty batch', async () => {
    const { query, calls } = fakeQuery();
    expect(await storeRecords(query, [])).toEqual({ stored: 0, skipped: 0, codes: [] });
    expect(calls).toHaveLength(0);
  });

  it('skips only the record Postgres refuses and stores the others one by one', async () => {
    const { query, calls } = fakeQuery({ bad: pgError('22P05') });
    expect(await storeRecords(query, [row('good-1'), row('bad'), row('good-2')])).toEqual({
      stored: 2,
      skipped: 1,
      codes: ['22P05'],
    });
    // The batch first, then each record on its own.
    expect(calls.map((c) => c.values.length / QUERY_LOG_COLUMNS.length)).toEqual([3, 1, 1, 1]);
    expect(calls.slice(1).map((c) => c.values[1])).toEqual(['good-1', 'bad', 'good-2']);
  });

  it('reports every distinct code once, sorted, when every record is refused', async () => {
    const { query } = fakeQuery({ x: pgError('22P05'), y: pgError('22007'), z: pgError('22P05') });
    expect(await storeRecords(query, [row('x'), row('y'), row('z')])).toEqual({
      stored: 0,
      skipped: 3,
      codes: ['22007', '22P05'],
    });
  });

  it('throws an error that is not about a record, without retrying record by record', async () => {
    const down = pgError('08006');
    const { query, calls } = fakeQuery({ a: down });
    await expect(storeRecords(query, [row('a'), row('b')])).rejects.toBe(down);
    expect(calls).toHaveLength(1);
  });

  it('throws such an error when it comes during the record-by-record retry', async () => {
    const down = pgError('57P01');
    const { query } = fakeQuery({ bad: pgError('22P05'), late: down });
    await expect(storeRecords(query, [row('bad'), row('late'), row('never')])).rejects.toBe(down);
  });
});

describe('building the rows of a batch (fix round 2, finding S4)', () => {
  const now = () => '2026-12-03T00:00:00.000Z';

  it('builds every record that can be built and counts the others, without throwing', () => {
    const records = [
      { request_id: 'a', status: 'success', query: { measures: ['sales.revenue'] } },
      null,
      { request_id: 'deep', query: nested(100_000) },
      undefined,
      { request_id: 'b' },
    ];
    let result: ReturnType<typeof buildRows> | undefined;
    expect(() => (result = buildRows(records, now))).not.toThrow();
    expect(result?.unbuildable).toBe(3);
    expect(result?.rows.map((r) => r[1])).toEqual(['a', 'b']);
    expect(result?.rows[0]).toEqual(recordValues(records[0], now));
  });

  it('still builds a record that is a number, a string or an array (as before)', () => {
    const { rows, unbuildable } = buildRows([5, true, 'text', []], now);
    expect(unbuildable).toBe(0);
    // A number or a boolean is a row of defaults.
    expect(rows[0]).toEqual(recordValues({}, now));
    expect(rows[1]).toEqual(recordValues({}, now));
    // A string or an array has a method named `at`, which becomes the row's `at`: pg sends the function's text,
    // which Postgres refuses as a timestamp (SQLSTATE 22007), so storeRecords skips that record.
    expect(typeof rows[2]?.[0]).toBe('function');
    expect(typeof rows[3]?.[0]).toBe('function');
  });

  it('builds nothing from an empty batch', () => {
    expect(buildRows([], now)).toEqual({ rows: [], unbuildable: 0 });
  });
});

describe('POST /internal/query-log (fix round 2, finding S4)', () => {
  const servers: Server[] = [];
  afterEach(() => {
    vi.restoreAllMocks();
    for (const s of servers.splice(0)) s.close();
  });

  /** The receiver on a free local port with a fake pool; returns its URL and the values each INSERT was sent. */
  async function receiver(refuse: (values: unknown[]) => Error | undefined = () => undefined) {
    const inserts: unknown[][] = [];
    const pool = {
      query: (text: string, values: unknown[]) => {
        if (!text.startsWith('INSERT')) return Promise.resolve({ rows: [] });
        const error = refuse(values);
        if (error) return Promise.reject(error);
        inserts.push(values);
        return Promise.resolve({ rowCount: values.length / QUERY_LOG_COLUMNS.length });
      },
    } as unknown as pg.Pool;
    const app = express();
    app.use(express.json({ limit: '1mb' }));
    registerQueryLog(app, pool, TOKEN);
    app.use(finalErrorHandler);
    const server = await new Promise<Server>((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    servers.push(server);
    const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/internal/query-log`;
    return { url, inserts };
  }

  const post = (url: string, body: string, token = TOKEN) =>
    fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Cubebi-Internal': token }, body });

  /** The request ids among the values of the INSERTs (column 2 of each row). */
  const storedIds = (inserts: unknown[][]) =>
    inserts.flatMap((v) => v.filter((_, i) => i % QUERY_LOG_COLUMNS.length === 1));

  it('redacts the three sensitive fields before the batch INSERT and every retry', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    const attempts: unknown[][] = [];
    const refusal = Object.assign(new Error('refused'), { code: '22007' });
    const { url, inserts } = await receiver((values) => {
      attempts.push(values);
      return values.includes('bad') ? refusal : undefined;
    });
    const records = [
      {
        request_id: 'ok',
        query: { measures: ['sales.total'], filters: [{ values: ['private filter'] }] },
        sql: "select 'private sql'",
        error: 'private error',
      },
      { request_id: 'bad', query: 'private query', sql: ['private sql'], error: { message: 'private error' } },
    ];
    expect((await post(url, JSON.stringify({ records }))).status).toBe(204);
    expect(storedIds(inserts)).toEqual(['ok']);
    expect(storedIds(attempts)).toEqual(['ok', 'bad', 'ok', 'bad']);
    expect(attempts[0]).toEqual(attempts.slice(1).flat());
    expect(attempts[1]?.[6]).toBe('{"measures":["sales.total"],"filters":1}');
    expect(attempts[2]?.[6]).toBe('{}');
    for (const values of attempts.slice(1)) {
      expect(values[7]).toBe('[redacted]');
      expect(values[11]).toBe('[redacted]');
    }
    expect(JSON.stringify([attempts, errors.mock.calls])).not.toContain('private');
  });

  it('stores the other records of a batch with a query nested too deep to serialise, and logs a count only', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { url, inserts } = await receiver();
    const res = await post(url, batchWithDeepQuery({ request_id: 'before' }, 20_000, { request_id: 'after' }));
    expect(res.status).toBe(204);
    expect(storedIds(inserts)).toEqual(['before', 'after']);
    expect(errors).toHaveBeenCalledTimes(1);
    expect(JSON.parse(String(errors.mock.calls[0]?.[0]))).toEqual({
      message: 'Query log records skipped',
      skipped: 1,
      stored: 2,
      codes: [UNBUILDABLE],
    });
  });

  it('skips a null record and stores the rest (a null record used to fail its batch with 500)', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const { url, inserts } = await receiver();
    const res = await post(url, JSON.stringify({ records: [{ request_id: 'a' }, null, { request_id: 'b' }] }));
    expect(res.status).toBe(204);
    expect(storedIds(inserts)).toEqual(['a', 'b']);
  });

  it('counts an unbuildable record and a refused one in one line, codes sorted', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    const refusal = Object.assign(new Error('refused'), { code: '22P05' });
    const { url, inserts } = await receiver((values) => (values.includes('nul') ? refusal : undefined));
    const res = await post(url, batchWithDeepQuery({ request_id: 'nul' }, 20_000, { request_id: 'ok' }));
    expect(res.status).toBe(204);
    expect(storedIds(inserts)).toEqual(['ok']);
    const line = String(errors.mock.calls.at(-1)?.[0]);
    expect(JSON.parse(line)).toEqual({
      message: 'Query log records skipped',
      skipped: 2,
      stored: 1,
      codes: ['22P05', UNBUILDABLE],
    });
    expect(line).not.toContain('zz');
  });

  it('answers 204 when every record is unbuildable, and stores nothing', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const { url, inserts } = await receiver();
    const res = await post(url, JSON.stringify({ records: [null, null] }));
    expect(res.status).toBe(204);
    expect(inserts).toHaveLength(0);
  });

  it('still checks the token first, and stores a good batch with one INSERT and no log line', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { url, inserts } = await receiver();
    expect((await post(url, JSON.stringify({ records: [null] }), 'x' + TOKEN.slice(1))).status).toBe(403);
    expect((await post(url, JSON.stringify({ records: [{ request_id: 'a' }, { request_id: 'b' }] }))).status).toBe(204);
    expect(inserts).toHaveLength(1);
    expect(storedIds(inserts)).toEqual(['a', 'b']);
    expect(errors).not.toHaveBeenCalled();
  });

  it('answers 500 as before when the database fails for another reason', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const down = Object.assign(new Error('connection lost'), { code: '08006' });
    const { url } = await receiver(() => down);
    expect((await post(url, JSON.stringify({ records: [{ request_id: 'a' }] }))).status).toBe(500);
  });
});

describe('GET /api/query-log, with a stand-in database (plan 1.7 package 2)', () => {
  const COLUMNS = [
    'id',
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
  ];

  it('answers the query metrics and username from the latest sign-in record', async () => {
    const asked: Array<{ text: string; values: unknown[] }> = [];
    const rows = [
      { ...Object.fromEntries(COLUMNS.map((c) => [c, c])), username: 'apitest-unit' },
      { ...Object.fromEntries(COLUMNS.map((c) => [c, c])), username: null },
    ];
    const pool = {
      query: (text: string, values: unknown[]) => {
        asked.push({ text: text.replace(/\s+/g, ' '), values });
        return Promise.resolve({ rows });
      },
    } as unknown as pg.Pool;
    const app = express();
    registerQueryLog(app, pool, TOKEN);
    const server = await new Promise<Server>((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    try {
      const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/query-log`;
      const res = await fetch(`${url}?limit=2&status=error`);
      expect(res.status).toBe(200);
      expect(res.headers.get('cache-control')).toBe('no-store');
      expect(await res.json()).toEqual(rows);
      const fraction = await fetch(`${url}?limit=1.5`); // answered before the database is asked (see `asked` below)
      expect([fraction.status, await fraction.json()]).toEqual([400, { error: 'limit must be a whole number' }]);
    } finally {
      server.close();
    }
    const subquery =
      "(SELECT a.actor_name FROM audit_log a WHERE a.actor_sub = q.user_sub AND a.action = 'sign-in' " +
      'ORDER BY a.at DESC, a.id DESC LIMIT 1) AS username';
    expect(asked).toEqual([
      {
        text:
          `SELECT ${COLUMNS.map((c) => `q.${c}`).join(', ')}, ${subquery} ` +
          "FROM query_log q WHERE q.status = $2 AND q.at >= now() - $3::int * interval '24 hours' ORDER BY q.at DESC, q.id DESC LIMIT $1",
        values: [2, 'error', 30],
      },
    ]);
  });
});
