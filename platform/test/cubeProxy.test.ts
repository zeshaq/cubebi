import jwt from 'jsonwebtoken';
import { describe, expect, it } from 'vitest';
import {
  CALLER_REQUEST_ID,
  CUBE_TOKEN_SUBJECT,
  CubeTokenCache,
  isAllowedCubePath,
  mintRequestId,
  RUNNING_QUERY_ID,
} from '../src/cubeProxy.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

describe('request ids', () => {
  it('mints a fresh UUID when the caller sends none', () => {
    const a = mintRequestId(undefined);
    const b = mintRequestId(undefined);
    expect(a).toMatch(UUID);
    expect(b).toMatch(UUID);
    expect(a).not.toBe(b);
  });

  it('appends a valid caller id to a fresh UUID', () => {
    const id = mintRequestId('my-request_1');
    expect(id).toMatch(/^[0-9a-f-]{36}-my-request_1$/);
    expect(id.slice(0, 36)).toMatch(UUID);
    expect(mintRequestId('x', () => 'u')).toBe('u-x');
    expect(mintRequestId('a'.repeat(64), () => 'u')).toBe(`u-${'a'.repeat(64)}`);
  });

  it.each(['', 'a'.repeat(65), 'bad id', 'bad.id', 'a/b', 'a\nb', 'é', 'a,b', 'a;drop'])(
    'drops a caller id that does not match the pattern (%#)',
    (caller) => {
      expect(CALLER_REQUEST_ID.test(caller)).toBe(false);
      expect(mintRequestId(caller, () => 'u')).toBe('u');
    },
  );
});

describe('the Cube endpoint allow-list', () => {
  it.each(['load', 'meta', 'sql', 'dry-run', 'cubesql', 'cubesql/params', 'convert-query', 'sql-filters'])(
    'allows %s',
    (p) => {
      expect(isAllowedCubePath(p)).toBe(true);
    },
  );

  it.each([
    'run-scheduled-refresh',
    'pre-aggregations/jobs',
    'context',
    'cubesql/other',
    'running-query',
    'running-query/abc',
    'LOAD',
    'load/',
    '',
  ])('refuses %j', (p) => {
    expect(isAllowedCubePath(p)).toBe(false);
  });

  it('accepts a query-cancel id of word characters and dashes, at most 200', () => {
    expect(RUNNING_QUERY_ID.test('abc-123_x')).toBe(true);
    expect(RUNNING_QUERY_ID.test('a'.repeat(200))).toBe(true);
    for (const bad of ['', 'a'.repeat(201), 'bad.id', 'bad id', ';drop', 'a/b']) {
      expect(RUNNING_QUERY_ID.test(bad)).toBe(false);
    }
  });
});

describe('the Cube token', () => {
  const secret = 'made-up-secret-for-unit-tests-only-0123456789';

  it('is signed with the secret, for the service subject, valid for an hour', () => {
    const token = new CubeTokenCache(secret, () => 1_000_000).get();
    const claims = jwt.verify(token, secret, { clockTimestamp: 1_000_000 }) as jwt.JwtPayload;
    expect(claims.sub).toBe(CUBE_TOKEN_SUBJECT);
    expect(claims.exp).toBe(1_000_000 + 3600);
    expect(() => jwt.verify(token, 'another-secret', { clockTimestamp: 1_000_000 })).toThrow();
  });

  it('is reused while more than five minutes are left, then renewed', () => {
    let now = 1_000_000;
    const cache = new CubeTokenCache(secret, () => now);
    const first = cache.get();
    now += 3600 - 301;
    expect(cache.get()).toBe(first);
    now += 1;
    const second = cache.get();
    expect(second).not.toBe(first);
    expect((jwt.decode(second) as jwt.JwtPayload).exp).toBe(now + 3600);
  });
});
