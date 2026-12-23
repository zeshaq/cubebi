import { randomBytes } from 'node:crypto';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import type pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import { newToken, sessionIdHash } from '../src/cookies.js';
import type { Oidc } from '../src/oidc.js';
import { Sealer } from '../src/seal.js';
import { PUBLIC_ROUTES } from '../src/session.js';
import { RecordingAudit } from './helpers/audit.js';
import { FakeClock, MemoryStore } from './helpers/memory.js';
import { walkRouter } from './helpers/router.js';

const PUBLIC = 'http://127.0.0.1:18550';
const SESSION_KEY = randomBytes(32);
const sealer = new Sealer(SESSION_KEY);
const config = loadConfig({
  CUBEJS_API_SECRET: 'made-up-cube-secret-for-access-control-tests',
  APP_DB_URL: 'postgres://bi_app:made-up@db:5432/bi_app',
  CUBEBI_PUBLIC_URL: PUBLIC,
  CUBEBI_SESSION_KEY: SESSION_KEY.toString('hex'),
  KEYCLOAK_PUBLIC_URL: `${PUBLIC}/auth`,
  KEYCLOAK_URL: 'http://keycloak:8080/auth',
  KEYCLOAK_ADMIN_URL: 'http://127.0.0.1:18556/auth',
  KEYCLOAK_DIRECTORY_CLIENT_SECRET: 'made-up-directory-client-for-unit-tests',
  KEYCLOAK_PLATFORM_CLIENT_SECRET: 'made-up-client-secret-0123456789abcdef0123456789',
});

let server: http.Server;
let port: number;
let clock: FakeClock;
let store: MemoryStore;
let refreshCalls = 0;
const oidc = {
  authorizationUrl: () => `${PUBLIC}/auth/realms/cubebi/protocol/openid-connect/auth?state=made-up`,
  redeem: () => Promise.reject(new Error('not called by these tests')),
  refresh: () => {
    refreshCalls++;
    return Promise.reject(new Error('not called by these tests'));
  },
  revoke: () => Promise.resolve(),
} as unknown as Oidc;
const query = vi.fn(() => Promise.resolve({ rows: [] }));
const pool = { query } as unknown as pg.Pool;
// The audit log's after-the-fact records (plan 1.7 package 1) go here, so that `query` counts only the database's
// content: a refusal must not reach it.
const audit = new RecordingAudit();

beforeAll(async () => {
  const app = createApp(config, pool, {
    oidc,
    store: new Proxy({} as MemoryStore, {
      get: (_target, property: string) => {
        const value = (store as unknown as Record<string, unknown>)[property];
        return typeof value === 'function' ? (value as (...args: unknown[]) => unknown).bind(store) : value;
      },
    }),
    sealer,
    clock: { now: () => clock.now(), sleep: (ms) => clock.sleep(ms) },
    log: () => {},
    audit,
  });
  server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  port = (server.address() as AddressInfo).port;
});

afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())));
beforeEach(() => {
  clock = new FakeClock();
  store = new MemoryStore(clock);
  refreshCalls = 0;
  audit.records = [];
  vi.clearAllMocks();
});

interface Answer {
  status: number;
  body: string;
  headers: http.IncomingHttpHeaders;
}
function send(method: string, path: string, headers: Record<string, string> = {}, body?: string): Promise<Answer> {
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        host: '127.0.0.1',
        port,
        method,
        path,
        headers: {
          host: '127.0.0.1:18550',
          ...headers,
          ...(body === undefined ? {} : { 'content-length': String(Buffer.byteLength(body)) }),
        },
      },
      (res) => {
        let text = '';
        res.on('data', (chunk: Buffer) => {
          text += chunk.toString();
        });
        res.on('end', () => resolve({ status: res.statusCode ?? 0, body: text, headers: res.headers }));
      },
    );
    req.on('error', (error) => reject(new Error(`${method} ${path}: ${error.message}`)));
    req.end(body);
  });
}

async function signedCookie(): Promise<{ value: string; csrf: string; hash: Buffer }> {
  const value = newToken();
  const csrf = newToken();
  const hash = sessionIdHash(value);
  await store.createExclusive(
    {
      idHash: hash,
      userSub: 'made-up-user-sub',
      idpSid: 'made-up-idp-session',
      username: 'apitest-unit-user',
      displayName: 'API Test',
      email: '',
      claims: { groups: [], roles: [], country: 'France' },
      csrfToken: csrf,
      refreshEnc: sealer.seal('refresh-token', Buffer.from('made-up-refresh-token'), hash),
      authTime: new Date(clock.now()),
    },
    null,
  );
  return { value, csrf, hash };
}

function authHeaders(session: { value: string; csrf: string }): Record<string, string> {
  return {
    cookie: `cubebi_session=${session.value}`,
    'x-csrf-token': session.csrf,
    origin: PUBLIC,
    'sec-fetch-site': 'same-origin',
  };
}

function concretePath(path: string): string {
  return path.replace(':itemId', '0').replace(':id', '0').replace(':a/:b', 'cubesql/params').replace(':a', 'load');
}

const HARMLESS: Array<[string, string]> = [
  ['GET', '/api/me'],
  ['GET', '/api/people'],
  ['GET', '/api/reports/0/grants'],
  ['PUT', '/api/reports/0/grants'],
  ['GET', '/api/dashboards/0/grants'],
  ['PUT', '/api/dashboards/0/grants'],
  ['GET', '/api/folders/0/grants'],
  ['PUT', '/api/folders/0/grants'],
  ['GET', '/api/reports'],
  ['GET', '/api/reports/0'],
  ['POST', '/api/reports'],
  ['PUT', '/api/reports/0'],
  ['DELETE', '/api/reports/0'],
  ['GET', '/api/folders'],
  ['POST', '/api/folders'],
  ['PUT', '/api/folders/0'],
  ['DELETE', '/api/folders/0'],
  ['GET', '/api/dashboards'],
  ['POST', '/api/dashboards'],
  ['GET', '/api/dashboards/0'],
  ['PUT', '/api/dashboards/0'],
  ['DELETE', '/api/dashboards/0'],
  ['POST', '/api/dashboards/0/items'],
  ['PUT', '/api/dashboards/0/items/0'],
  ['DELETE', '/api/dashboards/0/items/0'],
  ['PUT', '/api/dashboards/0/order'],
  ['GET', '/api/query-log'],
  ['GET', '/cubejs-api/v1/meta'],
  ['GET', '/cubejs-api/v1/load'],
  ['DELETE', '/cubejs-api/v1/running-query/verify-no-such-query'],
];

describe('default deny and the Express router', () => {
  it('has exactly the four public method-and-path pairs', () => {
    expect([...PUBLIC_ROUTES].sort()).toEqual([
      'GET /api/auth/callback',
      'GET /api/auth/login',
      'GET /api/health',
      'POST /internal/query-log',
    ]);
  });

  it('walks every registered route: only those four are public, and every other route answers 401 without a session', async () => {
    const app = createApp(config, pool, { oidc, store, sealer, clock, log: () => {}, audit });
    const routes = walkRouter(app);
    expect(routes.length).toBeGreaterThanOrEqual(15);
    const discovered: string[] = [];
    for (const route of routes) {
      for (const path of route.paths) {
        const concrete = concretePath(path);
        const methods = (route.methods.includes('_ALL') ? ['GET', 'POST', 'PATCH', 'DELETE'] : route.methods).filter(
          (method) => ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'].includes(method),
        );
        for (const method of methods) {
          const key = `${method} ${concrete}`;
          if (PUBLIC_ROUTES.has(key)) {
            discovered.push(key);
            continue;
          }
          const answer = await send(
            method,
            concrete,
            method === 'GET' ? {} : { 'content-type': 'application/json' },
            method === 'GET' ? undefined : '{}',
          );
          expect(answer.status, key).toBe(401);
          expect(JSON.parse(answer.body), key).toEqual({ error: 'Not signed in' });
        }
      }
    }
    expect(discovered.sort()).toEqual([...PUBLIC_ROUTES].sort());
  });

  it.each(HARMLESS)('%s %s is 401 with a made-up session too, before the JSON parser', async (method, path) => {
    const answer = await send(
      method,
      path,
      {
        cookie: `cubebi_session=${'x'.repeat(43)}`,
        ...(method === 'GET' ? {} : { 'content-type': 'application/json' }),
      },
      method === 'GET' ? undefined : '{malformed',
    );
    expect(answer.status).toBe(401);
    expect(answer.body).toBe('{"error":"Not signed in"}');
  });

  it('an unauthenticated 2 MB body is 401, not 413', async () => {
    expect(
      (
        await send(
          'POST',
          '/api/reports',
          { 'content-type': 'application/json' },
          `{"x":"${'a'.repeat(2 * 1024 * 1024)}"}`,
        )
      ).status,
    ).toBe(401);
  });

  it.each([
    '/Api/Reports',
    '/API/REPORTS/0',
    '/api/reports/',
    '/API/FOLDERS',
    '/Api/Folders/0',
    '/api/folders/',
    '/Cubejs-Api/v1/meta',
    '/api/auth/callback/x',
    '/api/health/x',
    '/API/me',
  ])('%s is 401 without a session and 404 with one (strict, case-sensitive routing)', async (path) => {
    expect((await send('GET', path)).status).toBe(401);
    const session = await signedCookie();
    expect((await send('GET', path, authHeaders(session))).status).toBe(404);
  });
});

describe('the order of the gates (plan 1.5 package 1): session, CSRF, then role', () => {
  it('a Viewer write: 401 without a session, 403 "Request refused" with a bad CSRF token, then 403 by role', async () => {
    const session = await signedCookie(); // claims.roles is [], a Viewer (D-1.5-a)
    const body = '{"name":"apitest-unit","query":{}}';
    const json = { 'content-type': 'application/json' };
    const none = await send('POST', '/api/reports', json, body);
    expect([none.status, none.body]).toEqual([401, '{"error":"Not signed in"}']);
    const badCsrf = await send('POST', '/api/reports', { ...authHeaders(session), ...json, 'x-csrf-token': 'x' }, body);
    expect([badCsrf.status, badCsrf.body]).toEqual([403, '{"error":"Request refused"}']);
    const byRole = await send('POST', '/api/reports', { ...authHeaders(session), ...json }, body);
    expect([byRole.status, byRole.body, byRole.headers['cache-control']]).toEqual([
      403,
      '{"error":"Not allowed for your role"}',
      'no-store',
    ]);
    expect(query).not.toHaveBeenCalled();
    // Only the refusal by role is an audit record (plan 1.7 package 1): no record without a session or for a CSRF refusal.
    expect(audit.short()).toEqual(['refused made-up-user-sub apitest-unit-user POST /api/reports {"role":"viewer"}']);
  });

  it('a Viewer read of an unmatched path is the gate 404, and of the query log 403 by role', async () => {
    const session = await signedCookie();
    const unknown = await send('GET', '/api/unknown', authHeaders(session));
    expect([unknown.status, unknown.body]).toEqual([404, '{"error":"Not found"}']);
    const log = await send('GET', '/api/query-log', authHeaders(session));
    expect([log.status, log.body]).toEqual([403, '{"error":"Not allowed for your role"}']);
    expect(query).not.toHaveBeenCalled();
  });
});

describe('CSRF on every unsafe route', () => {
  it.each(HARMLESS.filter(([method]) => method !== 'GET'))(
    '%s %s: 403 for every bad CSRF combination, before its handler',
    async (method, path) => {
      const session = await signedCookie();
      const good = authHeaders(session);
      const cases = [
        { ...good, 'x-csrf-token': undefined },
        { ...good, 'x-csrf-token': 'x'.repeat(session.csrf.length) },
        { ...good, origin: undefined },
        { ...good, origin: 'http://evil.example' },
        { ...good, origin: 'http://127.0.0.1:1' },
        { ...good, 'sec-fetch-site': 'cross-site' },
      ];
      for (const headers of cases) {
        const clean = Object.fromEntries(
          Object.entries(headers).filter((entry): entry is [string, string] => typeof entry[1] === 'string'),
        );
        const answer = await send(method, path, { ...clean, 'content-type': 'application/json' }, '{}');
        expect(answer.status).toBe(403);
        expect(answer.body).toBe('{"error":"Request refused"}');
      }
    },
  );

  it('a PATCH and a POST to a Cube route are refused the same way', async () => {
    const session = await signedCookie();
    for (const method of ['PATCH', 'POST']) {
      const answer = await send(method, '/cubejs-api/v1/load', { cookie: `cubebi_session=${session.value}` }, '{}');
      expect(answer.status).toBe(403);
    }
  });

  it('POST /internal/query-log keeps its own token check and needs neither a session nor CSRF', async () => {
    const answer = await send('POST', '/internal/query-log', { 'content-type': 'application/json' }, '{"records":[]}');
    expect(answer.status).toBe(403);
  });

  it('an overdue sign-out loads the row without a Keycloak check, but still requires CSRF', async () => {
    const session = await signedCookie();
    store.checkedAgo(session.hash, 90);
    const refused = await send('POST', '/api/auth/logout', { cookie: `cubebi_session=${session.value}` });
    expect(refused.status).toBe(403);
    const answer = await send('POST', '/api/auth/logout', authHeaders(session));
    expect(answer.status).toBe(200);
    expect(refreshCalls).toBe(0);
  });
});
