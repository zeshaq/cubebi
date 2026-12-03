import { describe, expect, it } from 'vitest';
import { ConfigError, loadConfig, parseHostList } from '../src/config.js';

// Made-up values only; none of them is a real secret.
const SECRET = 'made-up-secret-value-for-unit-tests-0123456789';
const DB_URL = 'postgres://bi_app:made-up-db-password-0123@db:5432/bi_app';
const base = { CUBEJS_API_SECRET: SECRET, APP_DB_URL: DB_URL };

/** The ConfigError thrown by loadConfig for env, or a failed expectation. */
function refusal(env: Record<string, string | undefined>): ConfigError {
  try {
    loadConfig(env);
  } catch (e) {
    expect(e).toBeInstanceOf(ConfigError);
    return e as ConfigError;
  }
  throw new Error('loadConfig accepted the configuration');
}

describe('loadConfig', () => {
  it('reads a complete configuration with the defaults', () => {
    const c = loadConfig(base);
    expect(c).toEqual({
      port: 8080,
      cubeUrl: 'http://cube:4000',
      cubeApiSecret: SECRET,
      appDbUrl: DB_URL,
      internalToken: '',
      extraAllowedHosts: [],
    });
  });

  it('reads every variable when set', () => {
    const c = loadConfig({
      ...base,
      PORT: '9090',
      CUBE_URL: 'https://cube.internal:4443',
      CUBEBI_INTERNAL_TOKEN: 'made-up-token',
      CUBEBI_ALLOWED_HOSTS: ' BI.Example.com, ,other.example ',
      APP_DB_URL: 'postgresql://u:p@host/db',
    });
    expect(c.port).toBe(9090);
    expect(c.cubeUrl).toBe('https://cube.internal:4443');
    expect(c.internalToken).toBe('made-up-token');
    expect(c.extraAllowedHosts).toEqual(['bi.example.com', 'other.example']);
    expect(c.appDbUrl).toBe('postgresql://u:p@host/db');
  });

  it.each([
    ['CUBEJS_API_SECRET', { APP_DB_URL: DB_URL }],
    ['CUBEJS_API_SECRET', { ...base, CUBEJS_API_SECRET: '' }],
    ['APP_DB_URL', { CUBEJS_API_SECRET: SECRET }],
    ['APP_DB_URL', { ...base, APP_DB_URL: '' }],
  ])('refuses a missing or empty %s and names it', (name, env) => {
    const e = refusal(env);
    expect(e.message).toContain(name);
    expect(e.message).toContain('required');
    expect(e.message).not.toContain(SECRET);
    expect(e.message).not.toContain(DB_URL);
  });

  it.each([
    'not a url',
    'made-up-db-password-0123',
    'mysql://bi_app:made-up-db-password-0123@db:3306/bi_app',
    'postgres://bi_app:made-up-db-password-0123@db:5432',
    'postgres://bi_app:made-up-db-password-0123@db:5432/',
    'postgres:///bi_app',
    'http://bi_app:made-up-db-password-0123@db/bi_app',
  ])('refuses a malformed APP_DB_URL (%#) without printing it', (value) => {
    const e = refusal({ ...base, APP_DB_URL: value });
    expect(e.message).toContain('APP_DB_URL');
    expect(e.message).toContain('malformed');
    expect(e.message).not.toContain(value);
    expect(e.message).not.toContain('made-up-db-password-0123');
    expect(e.message).not.toContain(SECRET);
  });

  it.each(['0', '65536', 'abc', '80a', '-1', '1.5', ''])('refuses PORT=%j', (value) => {
    const e = refusal({ ...base, PORT: value });
    expect(e.message).toContain('PORT');
  });

  it.each(['cube:4000', 'ftp://cube', 'not a url', ''])('refuses CUBE_URL=%j', (value) => {
    const e = refusal({ ...base, CUBE_URL: value });
    expect(e.message).toContain('CUBE_URL');
    expect(e.message).not.toContain(SECRET);
  });
});

describe('parseHostList', () => {
  it('splits, trims, lower-cases and drops empty entries', () => {
    expect(parseHostList('')).toEqual([]);
    expect(parseHostList(' A.example ,,b.EXAMPLE,')).toEqual(['a.example', 'b.example']);
  });
});
