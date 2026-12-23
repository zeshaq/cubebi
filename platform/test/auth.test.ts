// The sign-in routes (src/routes/auth.ts; plan 1.3 package 2 steps 4 to 9 and their acceptance list), through the
// whole Express application on a free port, with a stand-in Keycloak (the library's custom fetch), a stand-in store
// with SQL's semantics, and a clock the test moves. Every value is made up.
import { randomBytes } from 'node:crypto';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import type pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { auditLog, type AuditLog } from '../src/audit.js';
import { isAllowedAuthLine, WITHHELD_LINE } from '../src/authLog.js';
import { loadConfig } from '../src/config.js';
import { newToken, sessionIdHash } from '../src/cookies.js';
import { Oidc } from '../src/oidc.js';
import { Sealer } from '../src/seal.js';
import { STORE_UNAVAILABLE } from '../src/session.js';
import { signinCookieName, SIGNIN_LIMITS, type SigninState } from '../src/signinCookies.js';
import {
  ADDRESSES,
  ALICE,
  CLIENT_SECRET,
  ENDPOINTS,
  FakeKeycloak,
  hang,
  jsonAnswer,
  nowSeconds,
} from './helpers/keycloak.js';
import { failingPool, RecordingAudit } from './helpers/audit.js';
import { FakeClock, MemoryStore, settle } from './helpers/memory.js';

const PUBLIC = 'http://127.0.0.1:18550';
const HOST = '127.0.0.1:18550';
const SESSION_KEY = randomBytes(32);
const sealer = new Sealer(SESSION_KEY);
const config = loadConfig({
  CUBEJS_API_SECRET: 'made-up-cube-secret-for-unit-tests',
  APP_DB_URL: 'postgres://bi_app:made-up@db:5432/bi_app',
  CUBEBI_PUBLIC_URL: PUBLIC,
  CUBEBI_SESSION_KEY: SESSION_KEY.toString('hex'),
  KEYCLOAK_PUBLIC_URL: `${PUBLIC}/auth`,
  KEYCLOAK_URL: 'http://keycloak:8080/auth',
  KEYCLOAK_ADMIN_URL: 'http://127.0.0.1:18556/auth',
  KEYCLOAK_DIRECTORY_CLIENT_SECRET: 'made-up-directory-client-for-unit-tests',
  KEYCLOAK_PLATFORM_CLIENT_SECRET: CLIENT_SECRET,
});

let kc: FakeKeycloak;
let clock: FakeClock;
let store: MemoryStore;
let server: http.Server;
let port = 0;
/** Every line the routes and the middleware wrote in this file, for the allow-list test at the end. */
const allLines: string[] = [];
let lines: string[] = [];
/** The audit log's after-the-fact records of this test (plan 1.7 package 1); a test may swap in another writer. */
let audit: RecordingAudit;
let auditNow: Pick<AuditLog, 'after'>;

beforeAll(async () => {
  // One server; each test swaps the parts through these mutable holders.
  const app = createApp(config, {} as pg.Pool, {
    oidc: new Proxy({} as Oidc, { get: (_t, p: string) => (oidcNow as unknown as Record<string, unknown>)[p] }),
    store: new Proxy({} as MemoryStore, {
      get: (_t, p: string) => {
        const v = (store as unknown as Record<string, unknown>)[p];
        return typeof v === 'function' ? (v as (...a: unknown[]) => unknown).bind(store) : v;
      },
    }),
    sealer,
    clock: { now: () => clock.now(), sleep: (ms) => clock.sleep(ms) },
    log: (l) => {
      lines.push(l);
      allLines.push(l);
    },
    audit: { after: (input) => auditNow.after(input) },
  });
  server = app.listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  port = (server.address() as AddressInfo).port;
});
afterAll(() => new Promise<void>((r) => server.close(() => r())));

let oidcNow: Oidc;
beforeEach(() => {
  kc = new FakeKeycloak();
  oidcNow = new Oidc(ADDRESSES, CLIENT_SECRET, { fetch: kc.fetch });
  clock = new FakeClock();
  clock.t = Date.now();
  store = new MemoryStore(clock);
  lines = [];
  audit = new RecordingAudit();
  auditNow = audit;
});

interface Answer {
  status: number;
  headers: http.IncomingHttpHeaders;
  body: string;
  location: string;
  setCookies: string[];
}

function send(method: string, path: string, headers: Record<string, string> = {}): Promise<Answer> {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, method, path, headers: { host: HOST, ...headers } }, (res) => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', (c: string) => (body += c));
      res.on('end', () =>
        resolve({
          status: res.statusCode ?? 0,
          headers: res.headers,
          body,
          location: String(res.headers.location ?? ''),
          setCookies: res.headers['set-cookie'] ?? [],
        }),
      );
    });
    req.on('error', reject);
    req.end();
  });
}

/** A browser's cookies for the app's host (name and path), as Set-Cookie leaves them. */
class Jar {
  cookies = new Map<string, { name: string; value: string; path: string }>();
  take(setCookies: string[]): void {
    for (const sc of setCookies) {
      const [pair, ...attrs] = sc.split(';').map((x) => x.trim());
      const eq = (pair ?? '').indexOf('=');
      const name = (pair ?? '').slice(0, eq);
      const value = (pair ?? '').slice(eq + 1);
      const path = attrs.find((a) => a.startsWith('Path='))?.slice(5) ?? '/';
      const maxAge = attrs.find((a) => a.startsWith('Max-Age='))?.slice(8);
      const key = `${name}|${path}`;
      if (maxAge === '0') this.cookies.delete(key);
      else this.cookies.set(key, { name, value, path });
    }
  }
  header(path: string): string {
    return [...this.cookies.values()]
      .filter((c) => path.startsWith(c.path))
      .map((c) => `${c.name}=${c.value}`)
      .join('; ');
  }
  get(name: string): string | undefined {
    return [...this.cookies.values()].find((c) => c.name === name)?.value;
  }
  names(prefix = ''): string[] {
    return [...this.cookies.values()].map((c) => c.name).filter((n) => n.startsWith(prefix));
  }
  set(name: string, value: string, path = '/api/auth'): void {
    this.cookies.set(`${name}|${path}`, { name, value, path });
  }
  async go(method: string, path: string, headers: Record<string, string> = {}): Promise<Answer> {
    const cookie = this.header(path.split('?')[0] ?? path);
    const a = await send(method, path, { ...(cookie ? { cookie } : {}), ...headers });
    this.take(a.setCookies);
    return a;
  }
}

/** Keycloak's part of a sign-in: a code for the authorization URL's nonce and challenge, and the callback's path. */
function keycloakCallback(authUrl: string, authTime = nowSeconds(), extra: Record<string, string | null> = {}): string {
  const u = new URL(authUrl);
  expect(u.origin + u.pathname).toBe(ENDPOINTS.authorization);
  const code = kc.issueCode(
    ALICE,
    u.searchParams.get('nonce') ?? '',
    u.searchParams.get('code_challenge') ?? '',
    authTime,
  );
  const q = new URLSearchParams({
    state: u.searchParams.get('state') ?? '',
    session_state: 'made-up',
    iss: ENDPOINTS.issuer,
    code,
  });
  for (const [k, v] of Object.entries(extra)) {
    if (v === null) q.delete(k);
    else q.set(k, v);
  }
  return `/api/auth/callback?${q.toString()}`;
}

async function signIn(jar: Jar, returnTo?: string, authTime?: number): Promise<Answer> {
  const login = await jar.go(
    'GET',
    `/api/auth/login${returnTo === undefined ? '' : `?return_to=${encodeURIComponent(returnTo)}`}`,
  );
  expect(login.status).toBe(302);
  return jar.go('GET', keycloakCallback(login.location, authTime));
}

const attrs = (sc: string): string[] =>
  sc
    .split(';')
    .slice(1)
    .map((x) => x.trim());
const cookieNamed = (a: Answer, name: string): string | undefined => a.setCookies.find((c) => c.startsWith(`${name}=`));

async function me(jar: Jar): Promise<Answer> {
  return jar.go('GET', '/api/me');
}
const meJson = async (jar: Jar): Promise<Record<string, unknown>> =>
  JSON.parse((await me(jar)).body) as Record<string, unknown>;

describe('GET /api/auth/login (step 4)', () => {
  it('302 to the authorization endpoint with exactly the parameters, a sealed sign-in cookie, nothing written', async () => {
    const jar = new Jar();
    const a = await jar.go('GET', '/api/auth/login');
    expect(a.status).toBe(302);
    expect(a.headers['cache-control']).toBe('no-store');
    const u = new URL(a.location);
    expect(u.origin + u.pathname).toBe(`${PUBLIC}/auth/realms/cubebi/protocol/openid-connect/auth`);
    expect([...u.searchParams.keys()].sort()).toEqual(
      [
        'client_id',
        'code_challenge',
        'code_challenge_method',
        'max_age',
        'nonce',
        'redirect_uri',
        'response_type',
        'scope',
        'state',
      ].sort(),
    );
    expect(u.searchParams.get('code_challenge')).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(u.searchParams.get('state')).toMatch(/^[A-Za-z0-9_-]{43,}$/);
    expect(u.searchParams.get('nonce')).toMatch(/^[A-Za-z0-9_-]{43,}$/);
    expect(u.searchParams.get('max_age')).toBe('36000');
    const state = u.searchParams.get('state') ?? '';
    const name = signinCookieName(state);
    const sc = cookieNamed(a, name) ?? '';
    expect(name).toMatch(/^cubebi_signin_[0-9a-f]{8}$/);
    expect(attrs(sc)).toEqual(['HttpOnly', 'Secure', 'SameSite=Lax', 'Path=/api/auth', 'Max-Age=600']);
    expect(sc).not.toContain(state);
    expect(a.setCookies.length).toBe(1);
    expect(store.calls).toEqual([]);
    const b = new URL((await new Jar().go('GET', '/api/auth/login')).location);
    expect(b.searchParams.get('state')).not.toBe(state);
    expect(b.searchParams.get('code_challenge')).not.toBe(u.searchParams.get('code_challenge'));
  });

  it('on another name the proxy accepts: 302 to the same path and query on the one address, nothing set', async () => {
    for (const host of ['localhost:18550', 'LOCALHOST:18550', '[::1]:18550', '127.0.0.1', '127.0.0.1:18551']) {
      const a = await send('GET', '/api/auth/login?return_to=%23%2Fdashboards%2F3&x=1', { host });
      expect(a.status, host).toBe(302);
      expect(a.location).toBe(`${PUBLIC}/api/auth/login?return_to=%23%2Fdashboards%2F3&x=1`);
      expect(a.setCookies).toEqual([]);
    }
  });

  it('six sign-ins started in one browser leave at most four sign-in cookies (S10)', async () => {
    const jar = new Jar();
    for (let i = 0; i < 6; i++) {
      await jar.go('GET', '/api/auth/login');
      await clock.advance(1000);
    }
    expect(jar.names('cubebi_signin_').length).toBe(4);
  });

  it('drops sign-in cookies that do not open or are older than 10 minutes', async () => {
    const jar = new Jar();
    await jar.go('GET', '/api/auth/login');
    const old = jar.names('cubebi_signin_')[0] ?? '';
    await clock.advance(SIGNIN_LIMITS.maxAgeMs);
    jar.set('cubebi_signin_0000abcd', 'made-up-not-sealed');
    const a = await jar.go('GET', '/api/auth/login');
    expect(
      a.setCookies
        .filter((c) => c.endsWith('Max-Age=0'))
        .map((c) => c.split('=')[0])
        .sort(),
    ).toEqual([old, 'cubebi_signin_0000abcd'].sort());
    expect(jar.names('cubebi_signin_').length).toBe(1);
  });

  it('with a valid session already (any unexpired row, no check): 302 to the return address, sets nothing', async () => {
    const jar = new Jar();
    await signIn(jar);
    store.checkedAgo(sessionIdHash(jar.get('cubebi_session') ?? ''), 300);
    kc.onRefresh = () => hang();
    const a = await jar.go('GET', '/api/auth/login?return_to=%23%2Freports');
    expect(a.status).toBe(302);
    expect(a.location).toBe(`${PUBLIC}/#/reports`);
    expect(a.setCookies).toEqual([]);
    expect(kc.requests.filter((r) => r.form.get('grant_type') === 'refresh_token')).toEqual([]);
  });

  it('a failure of the store answers the sign-in page with failed, logged by code', async () => {
    const jar = new Jar();
    await signIn(jar);
    store.failing = true;
    const a = await jar.go('GET', '/api/auth/login');
    expect(a.location).toBe(`${PUBLIC}/#/sign-in?error=failed`);
    expect(lines).toEqual(['session store failed: 57P01']);
  });

  it('only on its exact path: case-sensitive and strict (no trailing slash)', async () => {
    for (const p of ['/API/AUTH/LOGIN', '/api/auth/Login', '/api/auth/login/']) {
      expect((await send('GET', p)).status, p).toBe(401);
    }
  });
});

describe('the return address (step 5)', () => {
  it.each([
    'https://evil.example',
    '//evil.example',
    '/\\evil.example',
    'javascript:alert(1)',
    '%2F%2Fevil.example',
    '#/x?y=//evil',
    `#/${'a'.repeat(201)}`,
    '',
  ])('%j ends at #/dashboards', async (value) => {
    const jar = new Jar();
    const a = await signIn(jar, value);
    expect(a.location).toBe(`${PUBLIC}/#/dashboards`);
  });

  it.each(['#/dashboards/3', `#/${'a'.repeat(200)}`, '#/'])('%j is kept', async (value) => {
    const a = await signIn(new Jar(), value);
    expect(a.location).toBe(`${PUBLIC}/${value}`);
  });

  it('the address comes from the sign-in cookie, never from the callback query', async () => {
    const jar = new Jar();
    const login = await jar.go('GET', '/api/auth/login?return_to=%23%2Fdashboards%2F3');
    const a = await jar.go('GET', `${keycloakCallback(login.location)}&return_to=%23%2Fother`);
    expect(a.location).toBe(`${PUBLIC}/#/dashboards/3`);
  });
});

describe('GET /api/auth/callback (step 6)', () => {
  it('success: the session cookie, the sign-in cookie removed, a row, and /api/me', async () => {
    const jar = new Jar();
    const login = await jar.go('GET', '/api/auth/login');
    const signinName = jar.names('cubebi_signin_')[0] ?? '';
    const a = await jar.go('GET', keycloakCallback(login.location));
    expect(a.status).toBe(302);
    expect(a.headers['cache-control']).toBe('no-store');
    expect(a.location).toBe(`${PUBLIC}/#/dashboards`);
    const sc = cookieNamed(a, 'cubebi_session') ?? '';
    const value = jar.get('cubebi_session') ?? '';
    expect(value).toMatch(/^[A-Za-z0-9_-]{43}$/);
    const at = attrs(sc);
    expect(at.slice(0, 4)).toEqual(['HttpOnly', 'Secure', 'SameSite=Strict', 'Path=/']);
    const maxAge = Number(at[4]?.replace('Max-Age=', ''));
    expect(maxAge).toBeGreaterThan(35900);
    expect(maxAge).toBeLessThanOrEqual(36000);
    expect(sc).not.toMatch(/Domain/i);
    expect(cookieNamed(a, signinName)).toMatch(/Max-Age=0$/);
    expect(jar.names('cubebi_signin_')).toEqual([]);
    expect(store.locks).toEqual([ALICE.sub]);
    const row = store.get(sessionIdHash(value));
    expect(row?.row.userSub).toBe(ALICE.sub);
    // At rest: the row is keyed by the cookie's SHA-256; no column holds the cookie, a JWT or the client secret.
    const text = JSON.stringify({ ...row?.row, refreshEnc: row?.row.refreshEnc.toString('base64') });
    expect(text).not.toContain(value);
    expect(text).not.toMatch(/eyJ[A-Za-z0-9_-]*\.[A-Za-z0-9_-]*\./);
    expect(text).not.toContain(CLIENT_SECRET);
    expect(text).not.toContain('made-up-refresh-');
    const m = await me(jar);
    expect(m.status).toBe(200);
    expect(m.headers['cache-control']).toBe('no-store');
    const body = JSON.parse(m.body) as Record<string, unknown>;
    expect(body).toEqual({
      sub: ALICE.sub,
      username: ALICE.username,
      displayName: ALICE.name,
      email: ALICE.email,
      groups: ['finance'],
      roles: ['viewer'],
      role: 'viewer',
      realRole: 'viewer',
      permissions: ['content.read', 'cube.cancel', 'cube.meta', 'cube.query', 'signed-in'],
      viewAs: null,
      country: ALICE.country,
      linkHosts: [],
      timeZones: ['UTC'],
      csrfToken: row?.row.csrfToken,
    });
    expect(String(body.csrfToken)).toMatch(/^[A-Za-z0-9_-]{43}$/);
  });

  it('expires_at is never later than auth_time + 10 hours (the Max-Age follows it)', async () => {
    const jar = new Jar();
    const authTime = nowSeconds() - 3600;
    const a = await signIn(jar, undefined, authTime);
    const row = store.get(sessionIdHash(jar.get('cubebi_session') ?? ''));
    expect(row?.expiresAt).toBe(authTime * 1000 + 36_000_000);
    const maxAge = Number(attrs(cookieNamed(a, 'cubebi_session') ?? '')[4]?.replace('Max-Age=', ''));
    expect(maxAge).toBeLessThanOrEqual(36000 - 3600);
  });

  it('a session cookie sent before sign-in is replaced and its row deleted (no fixation)', async () => {
    const jar = new Jar();
    await signIn(jar);
    const old = jar.get('cubebi_session') ?? '';
    // A new sign-in in the same browser, its callback arriving with the old cookie (as after a login in another tab).
    const other = new Jar();
    const login = await other.go('GET', '/api/auth/login');
    other.set('cubebi_session', old, '/');
    const a = await other.go('GET', keycloakCallback(login.location));
    expect(a.status).toBe(302);
    expect(other.get('cubebi_session')).not.toBe(old);
    expect(store.get(sessionIdHash(old))).toBeUndefined();
    expect((await me(jar)).status).toBe(401);
    expect((await me(other)).status).toBe(200);
  });

  it('a failure of the store at the end: no session, the sign-in cookie expired, the marker kept, failed, logged by code (G1 note 6)', async () => {
    // Signed out first, so a marker is set (it must be left as it is).
    const jar = new Jar();
    await signIn(jar, undefined, nowSeconds() - 30);
    const csrf = String((await meJson(jar)).csrfToken);
    expect((await jar.go('POST', '/api/auth/logout', { 'x-csrf-token': csrf, origin: PUBLIC })).status).toBe(200);
    const t = Math.floor(clock.now() / 1000);
    const login = await jar.go('GET', '/api/auth/login');
    const signinName = jar.names('cubebi_signin_')[0] ?? '';
    expect(signinName).not.toBe('');
    // A code whose auth_time passes the marker, so only the store's failure refuses it.
    const path = keycloakCallback(login.location, t + 1);
    store.failing = true;
    lines = [];
    const a = await jar.go('GET', path);
    expect(a.status).toBe(302);
    expect(a.headers['cache-control']).toBe('no-store');
    expect(a.location).toBe(`${PUBLIC}/#/sign-in?error=failed`);
    expect(a.setCookies).toEqual([`${signinName}=; HttpOnly; Secure; SameSite=Lax; Path=/api/auth; Max-Age=0`]);
    expect(cookieNamed(a, 'cubebi_session')).toBeUndefined();
    expect(cookieNamed(a, 'cubebi_signed_out')).toBeUndefined();
    expect(jar.names('cubebi_signin_')).toEqual([]);
    expect(jar.get('cubebi_signed_out')).toBeDefined();
    expect(lines).toEqual(['session store failed: 57P01']);
  });

  describe('refusals: no session, the sign-in cookie removed, the sign-in page with a fixed code', () => {
    const refused = (a: Answer, code: string): void => {
      expect(a.status).toBe(302);
      expect(a.location).toBe(`${PUBLIC}/#/sign-in?error=${code}`);
      expect(cookieNamed(a, 'cubebi_session')).toBeUndefined();
      expect(a.headers['cache-control']).toBe('no-store');
      expect(store.rows.size).toBe(0);
    };

    it.each([
      ['missing', 'missing'],
      ['null', 'null'],
      ['empty', ''],
      ['blank', '   '],
    ])('a %s sid is refused with no session row', async (_label, sid) => {
      const jar = new Jar();
      kc.claims = (claims) => {
        if (sid === 'missing') delete claims.sid;
        else claims.sid = sid === 'null' ? null : sid;
      };
      const login = await jar.go('GET', '/api/auth/login');
      refused(await jar.go('GET', keycloakCallback(login.location)), 'failed');
      expect(lines).toEqual(['sign-in failed: failed (no_sid)']);
      // Keycloak vouched for the person: the failure is an audit record with the redeemed subject (plan 1.7 package 1).
      expect(audit.short()).toEqual([`sign-in-failed ${ALICE.sub} ${ALICE.username} - {"reason":"no_sid"}`]);
    });

    it('no sign-in cookie (a callback URL opened in another browser), or made-up code and state', async () => {
      const login = await new Jar().go('GET', '/api/auth/login');
      refused(await new Jar().go('GET', keycloakCallback(login.location)), 'state');
      refused(await new Jar().go('GET', '/api/auth/callback?code=made-up&state=made-up'), 'state');
      refused(await new Jar().go('GET', '/api/auth/callback'), 'state');
    });

    it('the state changed', async () => {
      const jar = new Jar();
      const login = await jar.go('GET', '/api/auth/login');
      refused(
        await jar.go('GET', keycloakCallback(login.location, undefined, { state: 'made-up-other-state' })),
        'state',
      );
    });

    it("sign-in B's sealed value under sign-in A's cookie name (it does not open: the name is bound into it)", async () => {
      const jar = new Jar();
      const loginA = await jar.go('GET', '/api/auth/login');
      await jar.go('GET', '/api/auth/login');
      const [nameA, nameB] = [signinCookieName(new URL(loginA.location).searchParams.get('state') ?? ''), ''];
      const b = jar.names('cubebi_signin_').find((n) => n !== nameA) ?? nameB;
      jar.set(nameA, jar.get(b) ?? '');
      refused(await jar.go('GET', keycloakCallback(loginA.location)), 'state');
    });

    it("a sign-in cookie under A's name that opens but holds B's state: the inner comparison refuses", async () => {
      const jar = new Jar();
      const loginA = await jar.go('GET', '/api/auth/login');
      const stateA = new URL(loginA.location).searchParams.get('state') ?? '';
      const nameA = signinCookieName(stateA);
      const forged: SigninState = {
        state: 'made-up-state-of-b-0123456789012345678901234',
        nonce: 'n',
        verifier: 'v',
        return_to: '#/dashboards',
        issued_at: clock.now(),
        min_auth_time: null,
        retried: false,
      };
      jar.set(nameA, sealer.sealText('signin-cookie', JSON.stringify(forged), nameA));
      refused(await jar.go('GET', keycloakCallback(loginA.location)), 'state');
      expect(lines).toEqual(['sign-in failed: state (other_state)']);
    });

    it('a tampered sign-in cookie', async () => {
      const jar = new Jar();
      const login = await jar.go('GET', '/api/auth/login');
      const name = jar.names('cubebi_signin_')[0] ?? '';
      const v = jar.get(name) ?? '';
      jar.set(name, (v[0] === 'A' ? 'B' : 'A') + v.slice(1));
      refused(await jar.go('GET', keycloakCallback(login.location)), 'state');
    });

    it('two cookies with the sign-in name (one set by something else for this host)', async () => {
      const jar = new Jar();
      const login = await jar.go('GET', '/api/auth/login');
      const name = jar.names('cubebi_signin_')[0] ?? '';
      jar.set(name, jar.get(name) ?? '', '/api');
      refused(await jar.go('GET', keycloakCallback(login.location)), 'state');
    });

    it('older than 10 minutes (the clock moved)', async () => {
      const jar = new Jar();
      const login = await jar.go('GET', '/api/auth/login');
      await clock.advance(SIGNIN_LIMITS.maxAgeMs);
      refused(await jar.go('GET', keycloakCallback(login.location)), 'expired');
    });

    it('iss changed or missing: refused, the code not redeemed', async () => {
      for (const iss of ['http://127.0.0.1:18550/auth/realms/master', null]) {
        const jar = new Jar();
        const login = await jar.go('GET', '/api/auth/login');
        refused(await jar.go('GET', keycloakCallback(login.location, undefined, { iss })), 'failed');
      }
      expect(kc.requests.filter((r) => r.url === ENDPOINTS.token)).toEqual([]);
    });

    it('error=access_denied: the sign-in page with denied', async () => {
      const jar = new Jar();
      const login = await jar.go('GET', '/api/auth/login');
      const state = new URL(login.location).searchParams.get('state') ?? '';
      const q = new URLSearchParams({ error: 'access_denied', state, iss: ENDPOINTS.issuer });
      refused(await jar.go('GET', `/api/auth/callback?${q.toString()}`), 'denied');
    });

    it('code replay: the same callback twice with the sign-in cookie kept: the second refused, no second session', async () => {
      const jar = new Jar();
      const login = await jar.go('GET', '/api/auth/login');
      const name = jar.names('cubebi_signin_')[0] ?? '';
      const kept = jar.get(name) ?? '';
      const cb = keycloakCallback(login.location);
      expect((await jar.go('GET', cb)).location).toBe(`${PUBLIC}/#/dashboards`);
      const replay = new Jar();
      replay.set(name, kept);
      const a = await replay.go('GET', cb);
      expect(a.location).toBe(`${PUBLIC}/#/sign-in?error=failed`);
      expect(cookieNamed(a, 'cubebi_session')).toBeUndefined();
      expect(store.rows.size).toBe(1);
      expect(lines).toContain('sign-in failed: failed (invalid_grant)');
    });

    it("A's code with B's state and cookie: refused at the token endpoint (B's verifier does not match A's challenge)", async () => {
      const jar = new Jar();
      const loginA = await jar.go('GET', '/api/auth/login');
      const loginB = await jar.go('GET', '/api/auth/login');
      const cbA = new URL(PUBLIC + keycloakCallback(loginA.location));
      cbA.searchParams.set('state', new URL(loginB.location).searchParams.get('state') ?? '');
      refused(await jar.go('GET', cbA.pathname + cbA.search), 'failed');
    });

    it('on another name (Host localhost:port) with a valid sign-in cookie and code: refused, no cookie read or set', async () => {
      const jar = new Jar();
      const login = await jar.go('GET', '/api/auth/login');
      const cb = keycloakCallback(login.location);
      const a = await send('GET', cb, { host: 'localhost:18550', cookie: jar.header('/api/auth/callback') });
      expect(a.status).toBe(302);
      expect(a.location).toBe(`${PUBLIC}/#/sign-in?error=failed`);
      expect(a.setCookies).toEqual([]);
      expect(store.rows.size).toBe(0);
      expect(kc.requests.filter((r) => r.url === ENDPOINTS.token)).toEqual([]);
    });

    it('a failure of the store at the end answers failed, logged by code only', async () => {
      const jar = new Jar();
      const login = await jar.go('GET', '/api/auth/login');
      store.failing = true;
      const a = await jar.go('GET', keycloakCallback(login.location));
      expect(a.location).toBe(`${PUBLIC}/#/sign-in?error=failed`);
      expect(lines).toEqual(['session store failed: 57P01']);
      expect(audit.short()).toEqual([`sign-in-failed ${ALICE.sub} ${ALICE.username} - {"reason":"store"}`]);
    });
  });
});

describe('GET /api/me (step 8)', () => {
  it('401 without a cookie, with a made-up one, with two', async () => {
    const jar = new Jar();
    await signIn(jar);
    const real = jar.get('cubebi_session') ?? '';
    for (const cookie of [
      '',
      `cubebi_session=${'x'.repeat(43)}`,
      `cubebi_session=${real}; cubebi_session=${real}`,
      'cubebi_session=short',
    ]) {
      const a = await send('GET', '/api/me', cookie ? { cookie } : {});
      expect(a.status, cookie).toBe(401);
      expect(JSON.parse(a.body)).toEqual({ error: 'Not signed in' });
      expect(a.headers['cache-control']).toBe('no-store');
    }
  });

  it('an expired session: 401', async () => {
    const jar = new Jar();
    await signIn(jar);
    const row = store.get(sessionIdHash(jar.get('cubebi_session') ?? ''));
    if (row) row.expiresAt = clock.now() - 1000;
    expect((await me(jar)).status).toBe(401);
  });

  it('an idle session: 31 minutes is 401; 29 minutes is valid and moves last_seen_at forward', async () => {
    const idle = new Jar();
    await signIn(idle);
    const idleRow = store.get(sessionIdHash(idle.get('cubebi_session') ?? ''));
    if (idleRow) idleRow.lastSeenAt = clock.now() - 31 * 60_000;
    expect((await me(idle)).status).toBe(401);

    const active = new Jar();
    await signIn(active);
    const activeRow = store.get(sessionIdHash(active.get('cubebi_session') ?? ''));
    if (activeRow) activeRow.lastSeenAt = clock.now() - 29 * 60_000;
    expect((await me(active)).status).toBe(200);
    expect(activeRow?.lastSeenAt).toBe(clock.now());
  });

  it('a failure of the store: 503 with a fixed body, not the error text', async () => {
    const jar = new Jar();
    await signIn(jar);
    store.failing = true;
    const a = await me(jar);
    expect(a.status).toBe(503);
    expect(JSON.parse(a.body)).toEqual(STORE_UNAVAILABLE);
    expect(a.body).not.toContain('postgres');
  });

  it('a check after 61 s shows the new groups (a user removed from finance)', async () => {
    const jar = new Jar();
    await signIn(jar);
    expect((await meJson(jar)).groups).toEqual(['finance']);
    store.checkedAgo(sessionIdHash(jar.get('cubebi_session') ?? ''), 61);
    kc.claims = (c) => delete c.groups;
    expect((await meJson(jar)).groups).toEqual([]);
    expect(lines).toEqual(['session check ok']);
  });
  it('a legacy null-sid row can still refresh when the refreshed ID token also omits sid', async () => {
    const jar = new Jar();
    await signIn(jar);
    const hash = sessionIdHash(jar.get('cubebi_session') ?? '');
    const legacy = store.get(hash);
    if (!legacy) throw new Error('no legacy session');
    legacy.row.idpSid = null;
    store.checkedAgo(hash, 61);
    kc.claims = (claims) => delete claims.sid;
    expect((await me(jar)).status).toBe(200);
    expect(store.get(hash)?.row.idpSid).toBeNull();
    expect(lines).toEqual(['session check ok']);
  });
});

describe('POST /api/auth/logout (step 9)', () => {
  const unsafe = (jar: Jar, csrf: string, extra: Record<string, string> = {}): Promise<Answer> =>
    jar.go('POST', '/api/auth/logout', {
      'x-csrf-token': csrf,
      origin: PUBLIC,
      'sec-fetch-site': 'same-origin',
      ...extra,
    });

  it('without a session: 401', async () => {
    const a = await send('POST', '/api/auth/logout', { origin: PUBLIC });
    expect(a.status).toBe(401);
  });

  it('without the CSRF token, with another session’s, with a foreign or missing Origin, cross-site: 403; the session lives, nothing revoked', async () => {
    const jar = new Jar();
    await signIn(jar);
    const other = new Jar();
    await signIn(other);
    const csrf = String((await meJson(jar)).csrfToken);
    const otherCsrf = String((await meJson(other)).csrfToken);
    const cases: Record<string, string>[] = [
      { 'x-csrf-token': '' },
      { 'x-csrf-token': otherCsrf },
      { origin: 'http://127.0.0.1:18551' },
      { origin: 'http://localhost:18550' },
      { origin: '' },
      { 'sec-fetch-site': 'same-site' },
    ];
    for (const c of cases) {
      const headers: Record<string, string> = { 'x-csrf-token': csrf, origin: PUBLIC, ...c };
      for (const [k, v] of Object.entries(headers)) if (v === '') delete headers[k];
      const a = await jar.go('POST', '/api/auth/logout', headers);
      expect(a.status, JSON.stringify(c)).toBe(403);
      expect(JSON.parse(a.body)).toEqual({ error: 'Request refused' });
    }
    expect((await me(jar)).status).toBe(200);
    expect(kc.requests.filter((r) => r.url === ENDPOINTS.revocation)).toEqual([]);
  });

  it('with them: 200 {}, the row gone, the cookie removed, the marker set, the sign-ins in progress ended, revoked', async () => {
    const jar = new Jar();
    await signIn(jar);
    await jar.go('GET', '/api/auth/login'.replace('login', 'login')); // signed in: redirects, sets nothing
    const value = jar.get('cubebi_session') ?? '';
    const csrf = String((await meJson(jar)).csrfToken);
    // A sign-in started in another tab before the sign-out.
    jar.set('cubebi_signin_0123abcd', 'made-up-sign-in-in-progress');
    const a = await unsafe(jar, csrf);
    expect(a.status).toBe(200);
    expect(a.body).toBe('{}');
    expect(a.headers['cache-control']).toBe('no-store');
    expect(store.get(sessionIdHash(value))).toBeUndefined();
    expect(cookieNamed(a, 'cubebi_session')).toBe(
      'cubebi_session=; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=0',
    );
    const marker = cookieNamed(a, 'cubebi_signed_out') ?? '';
    expect(attrs(marker)).toEqual(['HttpOnly', 'Secure', 'SameSite=Lax', 'Path=/api/auth', 'Max-Age=36000']);
    expect(cookieNamed(a, 'cubebi_signin_0123abcd')).toMatch(/Max-Age=0$/);
    const revoke = kc.requests.filter((r) => r.url === ENDPOINTS.revocation);
    expect(revoke.length).toBe(1);
    expect(revoke[0]?.form.get('token_type_hint')).toBe('refresh_token');
    expect(revoke[0]?.form.get('token')).toMatch(/^made-up-refresh-/);
    expect(lines).toEqual(['sign-out revocation ok']);
    expect(audit.short()).toEqual([`sign-out ${ALICE.sub} ${ALICE.username} - {}`]);
    expect((await send('GET', '/api/me', { cookie: `cubebi_session=${value}` })).status).toBe(401);
  });

  it.each([
    ['hangs', 'sign-out revocation failed: timeout', () => (kc.onRevoke = (signal) => hang(signal))],
    [
      'answers 5xx',
      'sign-out revocation failed: oauth_response_is_not_conform',
      () => (kc.onRevoke = () => new Response('made-up', { status: 503 })),
    ],
    [
      'answers an OAuth error',
      'sign-out revocation failed: invalid_client',
      () => (kc.onRevoke = () => jsonAnswer(401, { error: 'invalid_client' })),
    ],
  ])(
    'a revocation that %s still signs out (200 within the 5-second limit, the marker set)',
    async (_label, line, make) => {
      const jar = new Jar();
      await signIn(jar);
      const value = jar.get('cubebi_session') ?? '';
      const csrf = String((await meJson(jar)).csrfToken);
      make();
      const pending = unsafe(jar, csrf);
      const t0 = clock.now();
      expect(await clock.runUntil(pending, 6000, 100)).toBe(true);
      const a = await pending;
      expect(clock.now() - t0).toBeLessThanOrEqual(5200);
      expect(a.status).toBe(200);
      expect(store.get(sessionIdHash(value))).toBeUndefined();
      expect(cookieNamed(a, 'cubebi_signed_out')).toBeDefined();
      expect(lines).toEqual([line]);
    },
  );

  it('a revocation that cannot be made (the stored token does not open) still signs out', async () => {
    const jar = new Jar();
    await signIn(jar);
    const value = jar.get('cubebi_session') ?? '';
    const csrf = String((await meJson(jar)).csrfToken);
    const row = store.get(sessionIdHash(value));
    if (row) row.row.refreshEnc = Buffer.concat([Buffer.from([1]), randomBytes(40)]);
    const a = await unsafe(jar, csrf);
    expect(a.status).toBe(200);
    expect(cookieNamed(a, 'cubebi_signed_out')).toBeDefined();
    expect(kc.requests.filter((r) => r.url === ENDPOINTS.revocation)).toEqual([]);
    expect(lines).toEqual(['sign-out revocation skipped: unreadable']);
  });

  it('a session overdue for its check, with the token and revocation endpoints hung: 200 within the limit, no check (pass 4 S1)', async () => {
    const jar = new Jar();
    await signIn(jar);
    const value = jar.get('cubebi_session') ?? '';
    const csrf = String((await meJson(jar)).csrfToken);
    store.checkedAgo(sessionIdHash(value), 300);
    kc.onRefresh = () => hang();
    kc.onRevoke = (signal) => hang(signal);
    const pending = unsafe(jar, csrf);
    expect(await clock.runUntil(pending, 6000, 100)).toBe(true);
    const a = await pending;
    expect(a.status).toBe(200);
    expect(store.get(sessionIdHash(value))).toBeUndefined();
    expect(cookieNamed(a, 'cubebi_session')).toMatch(/Max-Age=0$/);
    expect(cookieNamed(a, 'cubebi_signed_out')).toBeDefined();
    expect(kc.requests.filter((r) => r.form.get('grant_type') === 'refresh_token')).toEqual([]);
    expect(lines.filter((l) => l.startsWith('session check'))).toEqual([]);
  });

  it('B1: a callback paused during code redemption cannot overtake plain sign-out, even when revocation fails', async () => {
    const jar = new Jar();
    const authTime = Math.floor(clock.now() / 1000);
    const login = await jar.go('GET', '/api/auth/login');
    let codeStarted!: () => void;
    const started = new Promise<void>((resolve) => (codeStarted = resolve));
    let releaseCode!: () => void;
    const codeGate = new Promise<void>((resolve) => (releaseCode = resolve));
    kc.onCode = ({ normal }) => {
      codeStarted();
      return codeGate.then(() => normal());
    };
    const callback = jar.go('GET', keycloakCallback(login.location, authTime));
    await started;
    kc.onCode = null;

    await signIn(jar, undefined, authTime);
    const csrf = String((await meJson(jar)).csrfToken);
    kc.onRevoke = () => jsonAnswer(503, { error: 'invalid_client' });
    const signedOut = await unsafe(jar, csrf);
    expect(signedOut.status).toBe(200);
    expect(store.rows.size).toBe(0);
    expect(store.cutoffs.get(ALICE.sub)).toBe(authTime);

    releaseCode();
    const raced = await callback;
    expect(new URL(raced.location).searchParams.get('prompt')).toBe('login');
    expect(cookieNamed(raced, 'cubebi_session')).toBeUndefined();
    expect(store.rows.size).toBe(0);
    const refused = await jar.go('GET', keycloakCallback(raced.location, authTime));
    expect(refused.location).toBe(`${PUBLIC}/#/sign-in?error=failed`);
    expect(store.rows.size).toBe(0);
  });

  it('B1 reverse ordering: callback B commits immediately before plain sign-out; A/B are revoked, another sid survives', async () => {
    const jar = new Jar();
    await signIn(jar);
    const aValue = jar.get('cubebi_session') ?? '';
    const aHash = sessionIdHash(aValue);
    const a = store.get(aHash);
    if (!a) throw new Error('no session A');
    const aRefresh = [...kc.refreshTokens.keys()][0];
    if (!aRefresh) throw new Error('no refresh token A');
    const csrf = String((await meJson(jar)).csrfToken);

    const cValue = newToken();
    const cHash = sessionIdHash(cValue);
    const cRefresh = 'made-up-refresh-c-other-browser';
    await store.createExclusive(
      {
        idHash: cHash,
        userSub: ALICE.sub,
        idpSid: 'made-up-sid-c-other-browser',
        username: ALICE.username,
        displayName: ALICE.name,
        email: ALICE.email,
        claims: {},
        csrfToken: newToken(),
        refreshEnc: sealer.seal('refresh-token', Buffer.from(cRefresh), cHash),
        authTime: new Date(a.authTime),
      },
      null,
    );

    const bValue = newToken();
    const bHash = sessionIdHash(bValue);
    const bRefresh = 'made-up-refresh-b-replacement';
    const realSignOut = store.signOut.bind(store);
    store.signOut = async (idHash, userSub, idpSid) => {
      // The route has already loaded A. B wins the per-user lock, deletes A as previous and commits immediately before it.
      await store.createExclusive(
        {
          idHash: bHash,
          userSub: ALICE.sub,
          idpSid: a.row.idpSid,
          username: ALICE.username,
          displayName: ALICE.name,
          email: ALICE.email,
          claims: {},
          csrfToken: newToken(),
          refreshEnc: sealer.seal('refresh-token', Buffer.from(bRefresh), bHash),
          authTime: new Date(a.authTime),
        },
        aHash,
      );
      expect(store.get(aHash)).toBeUndefined();
      expect(store.get(bHash)).toBeDefined();
      return realSignOut(idHash, userSub, idpSid);
    };
    const out = await unsafe(jar, csrf);
    expect(out.status).toBe(200);
    expect(store.get(aHash)).toBeUndefined();
    expect(store.get(bHash)).toBeUndefined();
    const revoked = kc.requests.filter((r) => r.url === ENDPOINTS.revocation).map((r) => r.form.get('token'));
    expect(revoked).toHaveLength(2);
    expect(new Set(revoked)).toEqual(new Set([aRefresh, bRefresh]));
    expect(revoked).not.toContain(cRefresh);

    const other = new Jar();
    other.set('cubebi_session', cValue, '/');
    expect((await me(other)).status).toBe(200);
  });

  it('B1: pending/failed revocation requires prompt=login; the committed cut-off, not login start, sets the strict boundary', async () => {
    const jar = new Jar();
    await signIn(jar);
    const csrf = String((await meJson(jar)).csrfToken);
    let revocationStarted!: () => void;
    const started = new Promise<void>((resolve) => (revocationStarted = resolve));
    let releaseRevocation!: () => void;
    const revocationGate = new Promise<void>((resolve) => (releaseRevocation = resolve));
    kc.onRevoke = () => {
      revocationStarted();
      return revocationGate.then(() => jsonAnswer(503, { error: 'invalid_client' }));
    };
    const signingOut = unsafe(jar, csrf);
    await started;
    expect(store.rows.size).toBe(0);
    const cutOff = store.cutoffs.get(ALICE.sub);
    if (cutOff === undefined) throw new Error('plain sign-out recorded no cut-off');
    expect(Number.isInteger(cutOff)).toBe(true);
    await clock.advance(1000);
    const loginAt = Math.floor(clock.now() / 1000);
    expect(loginAt).toBe(cutOff + 1);
    const login = await jar.go('GET', '/api/auth/login');
    expect(new URL(login.location).searchParams.get('prompt')).toBe('login');

    const equal = await jar.go('GET', keycloakCallback(login.location, cutOff));
    expect(new URL(equal.location).searchParams.get('prompt')).toBe('login');
    expect(store.rows.size).toBe(0);
    // The fresh password's auth_time equals the later login-start second and is strictly after the committed cut-off.
    // The removed login-start floor rejects this equality; the committed cut-off alone accepts it.
    const success = await jar.go('GET', keycloakCallback(equal.location, loginAt));
    expect(success.location).toBe(`${PUBLIC}/#/dashboards`);
    expect((await me(jar)).status).toBe(200);
    releaseRevocation();
    expect((await signingOut).status).toBe(200);
  });

  it('a failure of the store: 503 with a fixed body', async () => {
    const jar = new Jar();
    await signIn(jar);
    const csrf = String((await meJson(jar)).csrfToken);
    store.failing = true;
    const a = await unsafe(jar, csrf);
    expect(a.status).toBe(503);
    expect(JSON.parse(a.body)).toEqual(STORE_UNAVAILABLE);
  });
});

describe('POST /api/auth/logout-everywhere (package 5)', () => {
  const everywhere = (jar: Jar, csrf: string, extra: Record<string, string> = {}): Promise<Answer> =>
    jar.go('POST', '/api/auth/logout-everywhere', {
      'x-csrf-token': csrf,
      origin: PUBLIC,
      'sec-fetch-site': 'same-origin',
      ...extra,
    });

  it('requires a session and CSRF; a refusal ends and revokes nothing', async () => {
    expect((await send('POST', '/api/auth/logout-everywhere')).status).toBe(401);
    const a = new Jar();
    const b = new Jar();
    await signIn(a);
    await signIn(b);
    const csrf = String((await meJson(a)).csrfToken);
    const refusals: Record<string, string>[] = [
      { origin: PUBLIC },
      { 'x-csrf-token': csrf, origin: 'http://evil.example' },
      { 'x-csrf-token': csrf, origin: PUBLIC, 'sec-fetch-site': 'cross-site' },
    ];
    for (const headers of refusals) {
      const answer = await jarAwareRequest(a, headers);
      expect(answer.status).toBe(403);
    }
    expect(store.rows.size).toBe(2);
    expect(store.cutoffs.size).toBe(0);
    expect(kc.requests.filter((r) => r.url === ENDPOINTS.revocation)).toEqual([]);

    async function jarAwareRequest(jar: Jar, headers: Record<string, string>): Promise<Answer> {
      return jar.go('POST', '/api/auth/logout-everywhere', headers);
    }
  });

  it('deletes both sessions, revokes both in parallel, and leaves a signed-out marker', async () => {
    const a = new Jar();
    const b = new Jar();
    await signIn(a);
    await signIn(b);
    const oldA = a.get('cubebi_session') ?? '';
    const oldB = b.get('cubebi_session') ?? '';
    const csrf = String((await meJson(a)).csrfToken);
    const answer = await everywhere(a, csrf);
    expect(answer.status).toBe(200);
    expect(answer.body).toBe('{}');
    expect(cookieNamed(answer, 'cubebi_session')).toMatch(/Max-Age=0$/);
    expect(cookieNamed(answer, 'cubebi_signed_out')).toMatch(/Max-Age=36000$/);
    expect(store.rows.size).toBe(0);
    expect(store.cutoffs.get(ALICE.sub)).toBe(Math.floor(clock.now() / 1000));
    expect(kc.requests.filter((r) => r.url === ENDPOINTS.revocation)).toHaveLength(2);
    expect(lines).toEqual(['sign-out revocation ok', 'sign-out revocation ok']);
    expect(audit.short()).toEqual([`sign-out-everywhere ${ALICE.sub} ${ALICE.username} - {}`]);
    expect((await send('GET', '/api/me', { cookie: `cubebi_session=${oldA}` })).status).toBe(401);
    expect((await send('GET', '/api/me', { cookie: `cubebi_session=${oldB}` })).status).toBe(401);
  });

  it('bounds two hung revocations together by five seconds and still answers 200', async () => {
    const a = new Jar();
    const b = new Jar();
    await signIn(a);
    await signIn(b);
    const csrf = String((await meJson(a)).csrfToken);
    kc.onRevoke = (signal) => hang(signal);
    const pending = everywhere(a, csrf);
    const started = clock.now();
    expect(await clock.runUntil(pending, 6000, 100)).toBe(true);
    const answer = await pending;
    expect(answer.status).toBe(200);
    expect(clock.now() - started).toBeLessThanOrEqual(5200);
    expect(lines).toEqual(['sign-out revocation failed: timeout', 'sign-out revocation failed: timeout']);
  });
});

describe('the sign-out-everywhere cut-off (package 5 step 4)', () => {
  it('refuses an auth_time equal to the cut-off, retries once with prompt=login, then fails without a row', async () => {
    const jar = new Jar();
    const cutOff = Math.floor(clock.now() / 1000);
    store.cutoffs.set(ALICE.sub, cutOff);
    const login = await jar.go('GET', '/api/auth/login');
    expect(new URL(login.location).searchParams.get('prompt')).toBeNull();
    const first = await jar.go('GET', keycloakCallback(login.location, cutOff));
    expect(new URL(first.location).searchParams.get('prompt')).toBe('login');
    expect(store.rows.size).toBe(0);
    const second = await jar.go('GET', keycloakCallback(first.location, cutOff));
    expect(second.location).toBe(`${PUBLIC}/#/sign-in?error=failed`);
    expect(store.rows.size).toBe(0);
    expect(lines).toEqual(['sign-in retried: auth_time', 'sign-in failed: failed (auth_time)']);
    // Only the final failure is a record; the retry is not.
    expect(audit.short()).toEqual([`sign-in-failed ${ALICE.sub} ${ALICE.username} - {"reason":"auth_time"}`]);
  });

  it('uses the later of the browser marker and database cut-off; a strictly later whole second succeeds', async () => {
    const jar = new Jar();
    await signIn(jar, undefined, Math.floor(clock.now() / 1000) - 30);
    const csrf = String((await meJson(jar)).csrfToken);
    await jar.go('POST', '/api/auth/logout', { 'x-csrf-token': csrf, origin: PUBLIC });
    const markerTime = Math.floor(clock.now() / 1000);
    const cutOff = markerTime + 10;
    store.cutoffs.set(ALICE.sub, cutOff);
    const login = await jar.go('GET', '/api/auth/login');
    const retry = await jar.go('GET', keycloakCallback(login.location, markerTime + 1));
    expect(new URL(retry.location).searchParams.get('prompt')).toBe('login');
    const success = await jar.go('GET', keycloakCallback(retry.location, cutOff + 1));
    expect(success.location).toBe(`${PUBLIC}/#/dashboards`);
    const row = store.get(sessionIdHash(jar.get('cubebi_session') ?? ''));
    expect(row?.authTime).toBe((cutOff + 1) * 1000);
  });
});

describe('the signed-out marker (D-1.3-k; pass 2 S1, pass 3 note 3, pass 7 S1)', () => {
  /** Signs in, then signs out; answers the time of the sign-out in seconds. */
  async function signedOut(jar: Jar): Promise<number> {
    await signIn(jar, undefined, nowSeconds() - 30);
    const csrf = String((await meJson(jar)).csrfToken);
    expect((await jar.go('POST', '/api/auth/logout', { 'x-csrf-token': csrf, origin: PUBLIC })).status).toBe(200);
    return Math.floor(clock.now() / 1000);
  }

  it('the next sign-in carries prompt=login, and the marker is not spent by starting or abandoning one', async () => {
    const jar = new Jar();
    await signedOut(jar);
    for (let i = 0; i < 2; i++) {
      const a = await jar.go('GET', '/api/auth/login');
      expect(new URL(a.location).searchParams.get('prompt')).toBe('login');
      expect(cookieNamed(a, 'cubebi_signed_out')).toBeUndefined();
    }
    expect(jar.get('cubebi_signed_out')).toBeDefined();
  });

  it('a code from a live Keycloak session (auth_time before the sign-out): refused, one retry with prompt=login, then failed; no row, the marker kept', async () => {
    const jar = new Jar();
    const t = await signedOut(jar);
    const login = await jar.go('GET', '/api/auth/login');
    const first = await jar.go('GET', keycloakCallback(login.location, t - 10));
    expect(first.status).toBe(302);
    const retry = new URL(first.location);
    expect(retry.origin + retry.pathname).toBe(ENDPOINTS.authorization);
    expect(retry.searchParams.get('prompt')).toBe('login');
    expect(store.rows.size).toBe(0);
    expect(first.setCookies.some((c) => c.startsWith('cubebi_signed_out='))).toBe(false);
    // The retry answered again from the live session (prompt removed, as a replayed URL would be).
    const second = await jar.go('GET', keycloakCallback(first.location, t));
    expect(second.location).toBe(`${PUBLIC}/#/sign-in?error=failed`);
    expect(second.setCookies.some((c) => c.startsWith('cubebi_signed_out='))).toBe(false);
    expect(store.rows.size).toBe(0);
    expect(jar.get('cubebi_signed_out')).toBeDefined();
    expect(lines.slice(-2)).toEqual(['sign-in retried: auth_time', 'sign-in failed: failed (auth_time)']);
  });

  it('signing in with the password after the sign-out works, and the marker is gone afterwards', async () => {
    const jar = new Jar();
    const t = await signedOut(jar);
    const login = await jar.go('GET', '/api/auth/login');
    const a = await jar.go('GET', keycloakCallback(login.location, t + 1));
    expect(a.location).toBe(`${PUBLIC}/#/dashboards`);
    expect(cookieNamed(a, 'cubebi_signed_out')).toMatch(/Max-Age=0$/);
    expect(jar.get('cubebi_signed_out')).toBeUndefined();
    expect((await me(jar)).status).toBe(200);
  });

  it('an auth_time equal to the sign-out time is refused (strictly later, rule 12)', async () => {
    const jar = new Jar();
    const t = await signedOut(jar);
    const login = await jar.go('GET', '/api/auth/login');
    expect(
      new URL((await jar.go('GET', keycloakCallback(login.location, t))).location).searchParams.get('prompt'),
    ).toBe('login');
  });

  it('a marker that does not open: prompt=login, replaced by one that holds now; a callback with an earlier auth_time refused', async () => {
    const jar = new Jar();
    jar.set('cubebi_signed_out', 'made-up-unreadable-marker');
    const login = await jar.go('GET', '/api/auth/login');
    expect(new URL(login.location).searchParams.get('prompt')).toBe('login');
    expect(cookieNamed(login, 'cubebi_signed_out')).toMatch(/Max-Age=36000$/);
    const a = await jar.go('GET', keycloakCallback(login.location, Math.floor(clock.now() / 1000) - 5));
    expect(new URL(a.location).searchParams.get('prompt')).toBe('login');
    expect(store.rows.size).toBe(0);
    // With the password after that request, it works.
    await clock.advance(1000);
    const b = await jar.go('GET', keycloakCallback(a.location, Math.floor(clock.now() / 1000)));
    expect(b.location).toBe(`${PUBLIC}/#/dashboards`);
  });

  it('a marker that does not open at the callback (planted after the login) counts as now: refused', async () => {
    const jar = new Jar();
    const login = await jar.go('GET', '/api/auth/login');
    jar.set('cubebi_signed_out', 'made-up-planted-marker');
    const a = await jar.go('GET', keycloakCallback(login.location, Math.floor(clock.now() / 1000)));
    expect(new URL(a.location).searchParams.get('prompt')).toBe('login');
    expect(store.rows.size).toBe(0);
  });

  it('a sign-in started before the sign-out (pass 7 S1): its cookie is ended by the sign-out; kept anyway, the marker at the callback refuses it', async () => {
    const jar = new Jar();
    const loginA = await jar.go('GET', '/api/auth/login'); // A, started and left
    const nameA = jar.names('cubebi_signin_')[0] ?? '';
    const cookieA = jar.get(nameA) ?? '';
    const t = await signedOut(jar); // signed in through B, then out
    expect(jar.names('cubebi_signin_')).toEqual([]);
    // A's URL replayed: Keycloak's session lives on (the revocation was not made), a code comes back at once.
    const cbA = keycloakCallback(loginA.location, t - 20);
    expect((await jar.go('GET', cbA)).location).toBe(`${PUBLIC}/#/sign-in?error=state`);
    // A browser that kept A's cookie anyway: the marker that comes with the callback is the floor.
    jar.set(nameA, cookieA);
    const a = await jar.go('GET', keycloakCallback(loginA.location, t - 20));
    expect(new URL(a.location).searchParams.get('prompt')).toBe('login');
    expect(store.rows.size).toBe(0);
    expect(jar.get('cubebi_signed_out')).toBeDefined();
  });

  it('two markers (one planted with another path) count as unreadable: prompt=login and now', async () => {
    const jar = new Jar();
    await signedOut(jar);
    jar.set('cubebi_signed_out', 'made-up', '/api');
    const login = await jar.go('GET', '/api/auth/login');
    expect(new URL(login.location).searchParams.get('prompt')).toBe('login');
  });
});

describe('the log (rule 3; gate P pass 7 S3)', () => {
  it('hostile values in the callback reach the log only as fixed codes', async () => {
    const jar = new Jar();
    const login = await jar.go('GET', '/api/auth/login');
    const state = new URL(login.location).searchParams.get('state') ?? '';
    const q = new URLSearchParams({
      error: 'x\nsession check ended: invalid_grant',
      error_description: 'made-up-description\nsession check ok',
      state,
      iss: ENDPOINTS.issuer,
    });
    await jar.go('GET', `/api/auth/callback?${q.toString()}`);
    const q2 = new URLSearchParams({ state: `x\nsession check ok`, code: 'made-up\n' });
    await jar.go('GET', `/api/auth/callback?${q2.toString()}`);
    expect(lines).toEqual(['sign-in failed: failed (other)', 'sign-in failed: state (no_cookie)']);
  });

  it('every line this file made the routes and the middleware write matches the allow-list', () => {
    expect(allLines.length).toBeGreaterThan(10);
    for (const l of allLines) {
      expect(isAllowedAuthLine(l), l).toBe(true);
      expect(l).not.toBe(WITHHELD_LINE);
    }
    const all = allLines.join('\n');
    for (const bad of [
      'made-up-refresh-',
      'made-up-code-',
      CLIENT_SECRET,
      SESSION_KEY.toString('hex'),
      'postgres',
      'http',
    ]) {
      expect(all).not.toContain(bad);
    }
  });
});

describe('the audit log of the sign-in routes (plan 1.7 package 1)', () => {
  it('a callback that fails before any person is known writes no record (twenty made-up ones, and the earlier refusals)', async () => {
    for (let i = 0; i < 20; i++) {
      await new Jar().go('GET', `/api/auth/callback?code=made-up-${i}&state=made-up-${i}`);
    }
    await new Jar().go('GET', '/api/auth/callback');
    // A sign-in cookie with another state, an expired sign-in, an error from Keycloak: no person yet.
    const jar = new Jar();
    const login = await jar.go('GET', '/api/auth/login');
    await jar.go('GET', keycloakCallback(login.location, undefined, { state: 'made-up-other-state' }));
    await jar.go('GET', keycloakCallback(login.location, undefined, { code: null, error: 'access_denied' }));
    await settle();
    expect(audit.records).toEqual([]);
  });

  it('a successful sign-in writes nothing after the fact (its record is in the store transaction, poolStore)', async () => {
    await signIn(new Jar());
    await settle();
    expect(audit.records).toEqual([]);
  });

  it('a failing audit write never blocks: sign-out and sign-out everywhere keep their answers and delete the sessions; logged by code only', async () => {
    auditNow = auditLog(failingPool(), (l) => lines.push(l));
    const a = new Jar();
    await signIn(a);
    const value = a.get('cubebi_session') ?? '';
    const out = await a.go('POST', '/api/auth/logout', {
      'x-csrf-token': String((await meJson(a)).csrfToken),
      origin: PUBLIC,
    });
    expect([out.status, out.body]).toEqual([200, '{}']);
    expect(store.get(sessionIdHash(value))).toBeUndefined();
    // The plain sign-out recorded the person's cut-off: the next sign-in's password is a second later.
    const b = new Jar();
    await signIn(b, undefined, Math.floor(clock.now() / 1000) + 1);
    const everywhere = await b.go('POST', '/api/auth/logout-everywhere', {
      'x-csrf-token': String((await meJson(b)).csrfToken),
      origin: PUBLIC,
    });
    expect([everywhere.status, everywhere.body]).toEqual([200, '{}']);
    expect(store.rows.size).toBe(0);
    await settle();
    expect(lines.filter((l) => l.startsWith('audit'))).toEqual([
      'audit write failed: 57P01',
      'audit write failed: 57P01',
    ]);
    for (const l of lines) {
      expect(isAllowedAuthLine(l)).toBe(true);
      expect(l).not.toContain('postgres');
    }
  });

  it('a failing audit write never changes a failed sign-in answer', async () => {
    auditNow = auditLog(failingPool(), (l) => lines.push(l));
    kc.claims = (claims) => {
      delete claims.sid;
    };
    const jar = new Jar();
    const login = await jar.go('GET', '/api/auth/login');
    const a = await jar.go('GET', keycloakCallback(login.location));
    expect(a.location).toBe(`${PUBLIC}/#/sign-in?error=failed`);
    await settle();
    expect(lines).toEqual(['sign-in failed: failed (no_sid)', 'audit write failed: 57P01']);
  });
});
