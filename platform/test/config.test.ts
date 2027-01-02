import { randomBytes } from 'node:crypto';
import { inspect } from 'node:util';
import { describe, expect, it } from 'vitest';
import { ConfigError, loadConfig, parseAiProvider, parseHostList, SECRET_CONFIG_FIELDS } from '../src/config.js';

// Made-up values only; none of them is a real secret.
const SECRET = 'made-up-secret-value-for-unit-tests-0123456789';
const DB_URL = 'postgres://bi_app:made-up-db-password-0123@db:5432/bi_app';
// A made-up session key: 64 hexadecimal characters, generated for this run.
const SESSION_KEY = randomBytes(32).toString('hex');
const PUBLIC_URL = 'http://127.0.0.1:18550';
// A made-up client secret in the realm driver's shape (at least 32 of letters, digits, . _ ~ -).
const CLIENT_SECRET = `made-up-client-secret-${randomBytes(12).toString('hex')}`;
const base = {
  CUBEJS_API_SECRET: SECRET,
  APP_DB_URL: DB_URL,
  CUBEBI_PUBLIC_URL: PUBLIC_URL,
  CUBEBI_SESSION_KEY: SESSION_KEY,
  KEYCLOAK_PUBLIC_URL: `${PUBLIC_URL}/auth`,
  KEYCLOAK_URL: 'http://keycloak:8080/auth',
  KEYCLOAK_ADMIN_URL: 'http://127.0.0.1:18556/auth',
  KEYCLOAK_DIRECTORY_CLIENT_SECRET: 'made-up-directory-client-for-unit-tests',
  KEYCLOAK_PLATFORM_CLIENT_SECRET: CLIENT_SECRET,
};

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

describe('parseAiProvider', () => {
  it('defaults to Anthropic and requires explicit provider names', () => {
    expect(parseAiProvider(undefined)).toBe('anthropic');
    for (const provider of ['anthropic', 'deepseek', 'openai']) expect(parseAiProvider(provider)).toBe(provider);
  });

  it.each(['', 'OpenAI', ' openai', 'openai ', 'gpt-5.4-mini-2026-03-17', 'other'])('rejects %s', (value) => {
    expect(() => parseAiProvider(value)).toThrow(ConfigError);
  });
});

describe('loadConfig', () => {
  it('reads a complete configuration with the defaults', () => {
    const c = loadConfig(base);
    expect(c).toEqual({
      port: 8080,
      queryLogRetentionDays: 30,
      cubeUrl: 'http://cube:4000',
      extraAllowedHosts: [],
      linkHosts: [],
      timeZones: ['UTC'],
      publicUrl: PUBLIC_URL,
      keycloakPublicUrl: `${PUBLIC_URL}/auth`,
      keycloakUrl: 'http://keycloak:8080/auth',
      keycloakAdminUrl: base.KEYCLOAK_ADMIN_URL,
      // Plan 1.4 package 4: with none of the provider's keys set, exactly the values the platform held as constants.
      provider: {
        external: false,
        issuer: `${PUBLIC_URL}/auth/realms/cubebi`,
        authorizationUrl: `${PUBLIC_URL}/auth/realms/cubebi/protocol/openid-connect/auth`,
        tokenUrl: 'http://keycloak:8080/auth/realms/cubebi/protocol/openid-connect/token',
        jwksUrl: 'http://keycloak:8080/auth/realms/cubebi/protocol/openid-connect/certs',
        revocationUrl: 'http://keycloak:8080/auth/realms/cubebi/protocol/openid-connect/revoke',
        redirectUri: `${PUBLIC_URL}/api/auth/callback`,
        clientId: 'bi-platform',
        scope: 'openid',
        caCertificates: null,
        claims: { groups: 'groups', country: 'country', roles: 'roles' },
        roleNames: { viewer: 'viewer', explorer: 'explorer', developer: 'developer', admin: 'admin' },
      },
      cookiePrefix: 'cubebi',
    });
    // The secret fields are there but not enumerable (below), so toEqual does not see them.
    expect(c.cubeApiSecret).toBe(SECRET);
    expect(c.appDbUrl).toBe(DB_URL);
    expect(c.internalToken).toBe('');
    expect(c.sessionKey.equals(Buffer.from(SESSION_KEY, 'hex'))).toBe(true);
    expect(c.platformClientSecret).toBe(CLIENT_SECRET);
    // The client secret sent to the provider defaults to the Keycloak client's.
    expect(c.oidcClientSecret).toBe(CLIENT_SECRET);
    expect(c.aiAgentSecret).toBeUndefined();
    expect(c.sessionKey.length).toBe(32);
  });

  it('keeps every secret out of what a logged configuration would print (plan 1.3 package 2)', () => {
    const c = loadConfig({ ...base, CUBEBI_INTERNAL_TOKEN: 'made-up-internal-token-0123456789' });
    expect(SECRET_CONFIG_FIELDS).toEqual([
      'cubeApiSecret',
      'aiAgentSecret',
      'appDbUrl',
      'internalToken',
      'sessionKey',
      'platformClientSecret',
      'oidcClientSecret',
      'directoryClientSecret',
    ]);
    const keyBytes = Buffer.from(SESSION_KEY, 'hex');
    const printed = [
      inspect(c, { depth: 10 }),
      inspect(c, { depth: 10, showHidden: false, getters: true }),
      JSON.stringify(c),
      String(Object.entries(c)),
      `${JSON.stringify({ ...c })}`,
    ].join('\n');
    for (const secret of [
      SECRET,
      DB_URL,
      'made-up-db-password-0123',
      'made-up-internal-token-0123456789',
      SESSION_KEY,
      SESSION_KEY.toUpperCase(),
      keyBytes.toString('base64'),
      inspect(keyBytes),
      CLIENT_SECRET,
      base.KEYCLOAK_DIRECTORY_CLIENT_SECRET,
    ]) {
      expect(printed).not.toContain(secret);
    }
    for (const field of SECRET_CONFIG_FIELDS) {
      expect(Object.keys(c)).not.toContain(field);
      expect(Object.getOwnPropertyDescriptor(c, field)?.writable).toBe(false);
    }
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
    ['CUBEJS_API_SECRET', { ...base, CUBEJS_API_SECRET: undefined }],
    ['CUBEJS_API_SECRET', { ...base, CUBEJS_API_SECRET: '' }],
    ['APP_DB_URL', { ...base, APP_DB_URL: undefined }],
    ['APP_DB_URL', { ...base, APP_DB_URL: '' }],
    ['CUBEBI_PUBLIC_URL', { ...base, CUBEBI_PUBLIC_URL: undefined }],
    ['CUBEBI_PUBLIC_URL', { ...base, CUBEBI_PUBLIC_URL: '' }],
    ['CUBEBI_SESSION_KEY', { ...base, CUBEBI_SESSION_KEY: undefined }],
    ['CUBEBI_SESSION_KEY', { ...base, CUBEBI_SESSION_KEY: '' }],
    ['KEYCLOAK_PUBLIC_URL', { ...base, KEYCLOAK_PUBLIC_URL: undefined }],
    ['KEYCLOAK_PUBLIC_URL', { ...base, KEYCLOAK_PUBLIC_URL: '' }],
    ['KEYCLOAK_URL', { ...base, KEYCLOAK_URL: undefined }],
    ['KEYCLOAK_URL', { ...base, KEYCLOAK_URL: '' }],
    ['KEYCLOAK_DIRECTORY_CLIENT_SECRET', { ...base, KEYCLOAK_DIRECTORY_CLIENT_SECRET: undefined }],
    ['KEYCLOAK_DIRECTORY_CLIENT_SECRET', { ...base, KEYCLOAK_DIRECTORY_CLIENT_SECRET: '' }],
    ['KEYCLOAK_ADMIN_URL', { ...base, KEYCLOAK_ADMIN_URL: undefined }],
    ['KEYCLOAK_ADMIN_URL', { ...base, KEYCLOAK_ADMIN_URL: '' }],
    ['KEYCLOAK_PLATFORM_CLIENT_SECRET', { ...base, KEYCLOAK_PLATFORM_CLIENT_SECRET: undefined }],
    ['KEYCLOAK_PLATFORM_CLIENT_SECRET', { ...base, KEYCLOAK_PLATFORM_CLIENT_SECRET: '' }],
  ])('refuses a missing or empty %s and names it', (name, env) => {
    const e = refusal(env);
    expect(e.message).toContain(name);
    expect(e.message).toContain('required');
    expect(e.message).not.toContain(SECRET);
    expect(e.message).not.toContain(DB_URL);
    expect(e.message).not.toContain(SESSION_KEY);
    expect(e.message).not.toContain(CLIENT_SECRET);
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

describe('CUBEBI_PUBLIC_URL: exactly the shape proxy/entrypoint.sh accepts', () => {
  it.each(['http://127.0.0.1:1', 'http://127.0.0.1:18450', 'http://127.0.0.1:8080', 'http://127.0.0.1:65535'])(
    'accepts %j',
    (value) => {
      expect(loadConfig({ ...base, CUBEBI_PUBLIC_URL: value, KEYCLOAK_PUBLIC_URL: `${value}/auth` }).publicUrl).toBe(
        value,
      );
    },
  );

  it.each([
    ['https://', 'https://127.0.0.1:18450'],
    ['another scheme', 'ftp://127.0.0.1:18450'],
    ['upper-case scheme', 'HTTP://127.0.0.1:18450'],
    ['localhost (rule 6)', 'http://localhost:18450'],
    ['[::1]', 'http://[::1]:18450'],
    ['another address', 'http://127.0.0.2:18450'],
    ['another spelling of 127.0.0.1', 'http://127.1:18450'],
    ['a name', 'http://bi.example.com:18450'],
    ['no port', 'http://127.0.0.1'],
    ['an empty port', 'http://127.0.0.1:'],
    ['port 0', 'http://127.0.0.1:0'],
    ['port 80', 'http://127.0.0.1:80'],
    ['port 65536', 'http://127.0.0.1:65536'],
    ['port 99999', 'http://127.0.0.1:99999'],
    ['six digits', 'http://127.0.0.1:184500'],
    ['a leading zero', 'http://127.0.0.1:018450'],
    ['port 00', 'http://127.0.0.1:00'],
    ['a sign', 'http://127.0.0.1:+18450'],
    ['a path', 'http://127.0.0.1:18450/app'],
    ['a trailing slash', 'http://127.0.0.1:18450/'],
    ['a query', 'http://127.0.0.1:18450?x=1'],
    ['an empty query', 'http://127.0.0.1:18450?'],
    ['a fragment', 'http://127.0.0.1:18450#x'],
    ['user information', 'http://user@127.0.0.1:18450'],
    ['a trailing newline', 'http://127.0.0.1:18450\n'],
    ['a leading space', ' http://127.0.0.1:18450'],
    ['a trailing space', 'http://127.0.0.1:18450 '],
    ['no scheme', '127.0.0.1:18450'],
  ])('refuses %s', (_label, value) => {
    const e = refusal({ ...base, CUBEBI_PUBLIC_URL: value });
    expect(e.message).toContain('CUBEBI_PUBLIC_URL');
    expect(e.message).toContain('malformed');
  });
});

describe('CUBEBI_SESSION_KEY: exactly 64 hexadecimal characters', () => {
  it('accepts upper-case hexadecimal too, as the same 32 bytes', () => {
    const c = loadConfig({ ...base, CUBEBI_SESSION_KEY: SESSION_KEY.toUpperCase() });
    expect(c.sessionKey.equals(Buffer.from(SESSION_KEY, 'hex'))).toBe(true);
  });

  it.each([
    ['63 characters', () => SESSION_KEY.slice(1)],
    ['65 characters', () => `${SESSION_KEY}0`],
    ['32 characters', () => SESSION_KEY.slice(0, 32)],
    ['128 characters', () => SESSION_KEY + SESSION_KEY],
    ['a character that is not hexadecimal', () => `g${SESSION_KEY.slice(1)}`],
    ['base64 of 32 bytes', () => randomBytes(32).toString('base64')],
    ['a trailing newline', () => `${SESSION_KEY}\n`],
    ['a leading space', () => ` ${SESSION_KEY.slice(1)}`],
    ['a 0x prefix', () => `0x${SESSION_KEY.slice(2)}`],
  ])('refuses %s, without printing it', (_label, make) => {
    const value = make();
    const e = refusal({ ...base, CUBEBI_SESSION_KEY: value });
    expect(e.message).toContain('CUBEBI_SESSION_KEY');
    expect(e.message).toContain('malformed');
    expect(e.message).not.toContain(value.trim());
    expect(e.message).not.toContain(SESSION_KEY.slice(0, 16));
  });
});

describe('KEYCLOAK_PUBLIC_URL, KEYCLOAK_URL and KEYCLOAK_PLATFORM_CLIENT_SECRET (plan 1.3 package 2 step 3)', () => {
  it.each([
    ['another port', 'http://127.0.0.1:18551/auth'],
    ['localhost', 'http://localhost:18550/auth'],
    ['no /auth', PUBLIC_URL],
    ['a trailing slash', `${PUBLIC_URL}/auth/`],
    ['another path', `${PUBLIC_URL}/keycloak`],
    ['https', 'https://127.0.0.1:18550/auth'],
    ['the internal base', 'http://keycloak:8080/auth'],
  ])('KEYCLOAK_PUBLIC_URL: refuses %s (it must be CUBEBI_PUBLIC_URL followed by /auth)', (_label, value) => {
    const e = refusal({ ...base, KEYCLOAK_PUBLIC_URL: value });
    expect(e.message).toContain('KEYCLOAK_PUBLIC_URL');
    expect(e.message).toContain('malformed');
  });

  it.each(['http://keycloak:8080/auth', 'http://kc.internal:1/auth', 'http://10.246.10.5:65535/auth'])(
    'KEYCLOAK_URL: accepts %j',
    (value) => {
      expect(loadConfig({ ...base, KEYCLOAK_URL: value }).keycloakUrl).toBe(value);
    },
  );

  it.each([
    'https://keycloak:8080/auth',
    'http://keycloak/auth',
    'http://keycloak:8080',
    'http://keycloak:8080/auth/',
    'http://keycloak:0/auth',
    'http://keycloak:65536/auth',
    'http://Keycloak:8080/auth',
    'http://user@keycloak:8080/auth',
    'http://keycloak:8080/auth?x',
    ' http://keycloak:8080/auth',
  ])('KEYCLOAK_URL: refuses %j', (value) => {
    const e = refusal({ ...base, KEYCLOAK_URL: value });
    expect(e.message).toContain('KEYCLOAK_URL');
    expect(e.message).toContain('malformed');
  });

  it.each([
    ['31 characters', 'a'.repeat(31)],
    ['a space', `${'a'.repeat(32)} `],
    ['a newline', `${'a'.repeat(32)}\n`],
    ['a slash', `${'a'.repeat(32)}/`],
    ['a quote', `${'a'.repeat(32)}"`],
  ])('KEYCLOAK_PLATFORM_CLIENT_SECRET: refuses %s, without printing it', (_label, value) => {
    const e = refusal({ ...base, KEYCLOAK_PLATFORM_CLIENT_SECRET: value });
    expect(e.message).toContain('KEYCLOAK_PLATFORM_CLIENT_SECRET');
    expect(e.message).toContain('malformed');
    expect(e.message).not.toContain('a'.repeat(31));
  });
});

describe('parseHostList', () => {
  it('splits, trims, lower-cases and drops empty entries', () => {
    expect(parseHostList('')).toEqual([]);
    expect(parseHostList(' A.example ,,b.EXAMPLE,')).toEqual(['a.example', 'b.example']);
  });
});

describe('model link hosts', () => {
  it('normalizes explicit host names and retains non-default ports', () => {
    expect(loadConfig({ ...base, CUBEBI_LINK_HOSTS: 'EXAMPLE.org, reports.example.org:8443' }).linkHosts).toEqual([
      'example.org',
      'reports.example.org:8443',
    ]);
  });
  it.each([
    'localhost',
    '*.example.org',
    'a@host.example',
    '127.0.0.1',
    '10.1',
    'a.example:0',
    'bad..example',
    'site.example/path',
    'own.example',
    'foo.localhost',
    'a.example,',
    Array(51).fill('a.example').join(','),
  ])('refuses malformed or local entries %s', (value) => {
    expect(refusal({ ...base, CUBEBI_ALLOWED_HOSTS: 'own.example', CUBEBI_LINK_HOSTS: value }).message).toContain(
      'CUBEBI_LINK_HOSTS',
    );
  });
});

it('shares the operator zone list with dashboard editors and rejects unsupported names without echoing the input', () => {
  expect(loadConfig({ ...base, CUBEBI_TIME_ZONES: 'UTC,Asia/Dhaka' }).timeZones).toEqual(['UTC', 'Asia/Dhaka']);
  const load = () => loadConfig({ ...base, CUBEBI_TIME_ZONES: 'UTC,not-a-zone' });
  expect(load).toThrow(ConfigError);
  expect(load).toThrow(/^CUBEBI_TIME_ZONES requires UTC and at most 16 distinct time zone names$/);
});

it('requires an explicit AI switch and a usable private bearer credential', () => {
  const token = 'x'.repeat(32);
  const load = (AI_ENABLED: string, AI_AGENT_SECRET: string) => loadConfig({ ...base, AI_ENABLED, AI_AGENT_SECRET });
  expect(load('true', token).aiAgentSecret).toBe(token);
  expect(JSON.stringify(load('true', token))).not.toContain(token);
  for (const flag of ['false', '1', 'TRUE', ' true', 'true ', ''])
    expect(load(flag, token).aiAgentSecret).toBeUndefined();
  for (const value of ['', token.slice(1), token + ' ', token + '\n', token + 'à'])
    expect(load('true', value).aiAgentSecret).toBeUndefined();
});

describe('Chat row cap', () => {
  it('defaults to 100 when AI is on and ignores the overlay when off', () => {
    expect(loadConfig({ ...base, AI_ENABLED: 'true' }).aiMaxRows).toBe(100);
    expect(loadConfig({ ...base, AI_ENABLED: 'false', CUBEBI_AI_ROW_CAP: 'invalid' }).aiMaxRows).toBeUndefined();
  });
  it.each(['1', '17', '100'])('passes %s through unchanged', (raw) => {
    expect(loadConfig({ ...base, AI_ENABLED: 'true', CUBEBI_AI_ROW_CAP: raw }).aiMaxRows).toBe(Number(raw));
  });
  it.each(['0', '101', '-1', ' 3', '  ', '1.5', '01', '1e1', '9\n', 'bad'])('refuses %j before enabling AI', (raw) => {
    expect(refusal({ ...base, AI_ENABLED: 'true', CUBEBI_AI_ROW_CAP: raw }).message).toBe(
      'CUBEBI_AI_ROW_CAP must be an integer from 1 to 100',
    );
  });
});

describe('query history retention', () => {
  it.each(['0', '01', '1.5', '-2', '3651', ' 7'])('rejects %s', (value) => {
    expect(() => loadConfig({ ...base, CUBEBI_QUERY_LOG_RETENTION_DAYS: value })).toThrow(
      'CUBEBI_QUERY_LOG_RETENTION_DAYS',
    );
  });
  it.each([
    ['', 30],
    ['1', 1],
    ['3650', 3650],
  ] as const)('reads %s', (value, days) => {
    expect(loadConfig({ ...base, CUBEBI_QUERY_LOG_RETENTION_DAYS: value }).queryLogRetentionDays).toBe(days);
  });
});

it('accepts only supported AI providers when enabled and preserves the default', () => {
  const online = { ...base, AI_ENABLED: 'true' };
  for (const CUBEBI_AI_PROVIDER of [undefined, 'anthropic'])
    expect(loadConfig({ ...online, CUBEBI_AI_PROVIDER }).aiProvider).toBe('anthropic');
  expect(loadConfig({ ...online, CUBEBI_AI_PROVIDER: 'deepseek' }).aiProvider).toBe('deepseek');
  for (const CUBEBI_AI_PROVIDER of ['', 'private-invalid', 'DEEPSEEK', 'deepseek '])
    expect(refusal({ ...online, CUBEBI_AI_PROVIDER }).message).toBe(
      'CUBEBI_AI_PROVIDER must be anthropic, deepseek or openai',
    );
  expect(loadConfig({ ...base, CUBEBI_AI_PROVIDER: 'private-invalid' }).aiProvider).toBeUndefined();
});
