import { describe, expect, it } from 'vitest';
import { isInternalAuthorized, queryLogLimit, QUERY_LOG_COLUMNS, recordValues } from '../src/routes/queryLog.js';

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
