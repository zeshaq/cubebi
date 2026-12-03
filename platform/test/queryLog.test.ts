import { describe, expect, it } from 'vitest';
import {
  insertStatement,
  isInternalAuthorized,
  queryLogLimit,
  QUERY_LOG_COLUMNS,
  recordValues,
  refusedRecordCode,
  storeRecords,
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
      'select 1',
      12,
      true,
      'postgres',
      null,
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
    ]);
    expect(recordValues({ status: 'SUCCESS', duration_ms: Infinity, event: 'x'.repeat(150) }, now).slice(2, 9)).toEqual(
      ['error', 'x'.repeat(100), null, null, null, null, null],
    );
  });

  it('throws for a record that is not an object, as before the rewrite (the batch is answered 500)', () => {
    expect(() => recordValues(null)).toThrow(TypeError);
  });

  it('limits a listing to 1..1000, 100 by default', () => {
    expect(queryLogLimit(undefined)).toBe(100);
    expect(queryLogLimit('abc')).toBe(100);
    expect(queryLogLimit('0')).toBe(100);
    expect(queryLogLimit('-5')).toBe(1);
    expect(queryLogLimit('2')).toBe(2);
    expect(queryLogLimit('5000')).toBe(1000);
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
