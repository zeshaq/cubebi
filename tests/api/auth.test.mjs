// Sign-in, GET /api/me and sign-out through the copy's proxy and the copy's Keycloak (plan 1.3 package 2, step 12 and
// its acceptance list), with the test users scripts/test-api.sh created for this run. The cases that need psql or
// kcadm.sh (the session row, Keycloak's sessions, the platform's log, the check after time is set back) are in
// tests/api/sessions.mjs, which scripts/test-api.sh runs after these.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { BASE, Jar, atKeycloak, browse, logout, me, rawRequest, signIn, startLogin, testUser } from './lib.mjs';

const U1 = testUser(1);
const ORIGIN = new URL(BASE).origin;
const attrs = (sc) => sc.split(';').slice(1).map((x) => x.trim());
const cookieNamed = (r, name) => r.setCookies.find((c) => c.startsWith(`${name}=`));
// A failed assertion prints its actual value, so a session cookie, a CSRF token or a Set-Cookie that could hold one is
// asserted as a boolean with a fixed message, never compared directly (G1 of package 2, note 5).
const setsCookie = (r, name) => cookieNamed(r, name) !== undefined;
const isToken43 = (v) => typeof v === 'string' && /^[A-Za-z0-9_-]{43}$/.test(v);
const nameFor = (state) => `cubebi_signin_${createHash('sha256').update(state).digest('hex').slice(0, 8)}`;
const stateOf = (location) => new URL(location).searchParams.get('state');

test('the login route: 302 to Keycloak with PKCE S256 and the sealed sign-in cookie (HttpOnly, Secure, SameSite=Lax, Path=/api/auth, Max-Age=600)', async () => {
  const jar = new Jar();
  const r = await startLogin(jar);
  assert.equal(r.status, 302);
  assert.equal(r.headers.get('cache-control'), 'no-store');
  const u = new URL(r.location);
  assert.equal(u.origin + u.pathname, `${BASE}/auth/realms/cubebi/protocol/openid-connect/auth`);
  assert.equal(u.searchParams.get('code_challenge_method'), 'S256');
  assert.equal(u.searchParams.get('redirect_uri'), `${BASE}/api/auth/callback`);
  assert.equal(u.searchParams.get('max_age'), '36000');
  assert.equal(u.searchParams.get('prompt'), null);
  const sc = cookieNamed(r, nameFor(stateOf(r.location)));
  assert.ok(sc, 'the sign-in cookie is named for the state');
  assert.deepEqual(attrs(sc), ['HttpOnly', 'Secure', 'SameSite=Lax', 'Path=/api/auth', 'Max-Age=600']);
  assert.ok(!sc.includes(stateOf(r.location)), 'the cookie does not hold the state in clear');
});

test('a whole sign-in: back in the app with the session cookie (HttpOnly, Secure, SameSite=Strict, Path=/), and GET /api/me', async () => {
  const jar = new Jar();
  const { answer } = await signIn(U1, { jar });
  assert.equal(answer.location, `${BASE}/#/dashboards`);
  assert.equal(answer.headers.get('cache-control'), 'no-store');
  const sc = cookieNamed(answer, 'cubebi_session');
  const a = attrs(sc);
  assert.deepEqual(a.slice(0, 4), ['HttpOnly', 'Secure', 'SameSite=Strict', 'Path=/']);
  assert.match(a[4], /^Max-Age=\d+$/);
  assert.ok(Number(a[4].slice(8)) > 35000 && Number(a[4].slice(8)) <= 36000, a[4]);
  assert.ok(!/domain/i.test(sc));
  assert.ok(isToken43(jar.get('cubebi_session')), 'the session cookie is 43 base64url characters');
  assert.deepEqual(jar.names('cubebi_signin_'), [], 'the sign-in cookie is removed');
  const m = await me(jar);
  assert.equal(m.status, 200);
  assert.equal(m.headers.get('cache-control'), 'no-store');
  assert.equal(m.body.username, U1.name);
  assert.match(m.body.sub, /^[0-9a-f-]{36}$/);
  assert.ok(isToken43(m.body.csrfToken), 'the CSRF token is 43 base64url characters');
  // Plan 1.4 package 8: realRole (the session's own role) and viewAs (a view-as context, or null) since 1.4.6.
  assert.deepEqual(Object.keys(m.body).sort(),
    ['country', 'csrfToken', 'displayName', 'email', 'groups', 'linkHosts', 'permissions', 'realRole', 'role', 'roles', 'sub', 'timeZones', 'username', 'viewAs']);
  assert.deepEqual([m.body.realRole, m.body.viewAs], ['developer', null]);
  // Plan 1.5 package 1: test user 1 holds developer (scripts/test-api.sh), its effective role and its permissions.
  assert.deepEqual([m.body.roles, m.body.role], [['developer'], 'developer']);
  assert.deepEqual(m.body.permissions, ['content.download', 'content.read', 'content.write', 'cube.cancel', 'cube.meta', 'cube.meta-extended',
    'cube.query', 'cube.semantic-sql', 'cube.sql', 'query-log.read', 'signed-in']);
});

test('the return address: hostile values end at #/dashboards; a hash route is kept (Keycloak answers from its session)', async () => {
  const jar = (await signIn(U1)).jar;
  const back = async (value) => {
    jar.delete('cubebi_session');
    const login = await startLogin(jar, value);
    const kc = await atKeycloak(jar, login.location, U1);
    assert.equal(kc.form, null, 'no form: Keycloak answers from its live session');
    return (await browse(jar, kc.callback)).location;
  };
  for (const v of ['https://evil.example', '//evil.example', '/\\evil.example', 'javascript:alert(1)', '%2F%2Fevil.example',
    '#/x?y=//evil', `#/${'a'.repeat(201)}`]) {
    assert.equal(await back(v), `${BASE}/#/dashboards`, JSON.stringify(v));
  }
  assert.equal(await back('#/dashboards/3'), `${BASE}/#/dashboards/3`);
});

test('six sign-ins started in one browser leave at most four sign-in cookies; a login with a session redirects and sets none', async () => {
  const jar = new Jar();
  for (let i = 0; i < 6; i++) await startLogin(jar);
  assert.ok(jar.names('cubebi_signin_').length <= 4, `${jar.names('cubebi_signin_').length} sign-in cookies`);
  const signed = (await signIn(U1)).jar;
  const r = await startLogin(signed, '#/reports');
  assert.equal(r.status, 302);
  assert.equal(r.location, `${BASE}/#/reports`);
  assert.equal(r.setCookies.length, 0, 'no cookie is set');
});

test('the callback refuses: no sign-in cookie, the state changed, another sign-in\'s value under its name, a tampered or doubled cookie', async () => {
  const refused = (r, code = 'state') => {
    assert.equal(r.status, 302);
    assert.equal(r.location, `${BASE}/#/sign-in?error=${code}`);
    assert.equal(setsCookie(r, 'cubebi_session'), false, 'no session cookie is set');
  };
  // No sign-in cookie: the callback URL opened in another browser.
  let jar = new Jar();
  let login = await startLogin(jar);
  let kc = await atKeycloak(jar, login.location, U1);
  refused(await browse(new Jar(), kc.callback));
  // The state changed.
  jar = new Jar();
  login = await startLogin(jar);
  kc = await atKeycloak(jar, login.location, U1);
  const changed = new URL(kc.callback, BASE);
  changed.searchParams.set('state', `${changed.searchParams.get('state')}x`);
  refused(await browse(jar, changed.pathname + changed.search));
  // B's sealed value under A's cookie name.
  jar = new Jar();
  const loginA = await startLogin(jar);
  await startLogin(jar);
  const nameA = nameFor(stateOf(loginA.location));
  const nameB = jar.names('cubebi_signin_').find((n) => n !== nameA);
  jar.set(nameA, jar.get(nameB));
  kc = await atKeycloak(jar, loginA.location, U1);
  refused(await browse(jar, kc.callback));
  // A tampered cookie.
  jar = new Jar();
  login = await startLogin(jar);
  const name = nameFor(stateOf(login.location));
  const v = jar.get(name);
  jar.set(name, (v[0] === 'A' ? 'B' : 'A') + v.slice(1));
  kc = await atKeycloak(jar, login.location, U1);
  refused(await browse(jar, kc.callback));
  // Two cookies with the sign-in's name.
  jar = new Jar();
  login = await startLogin(jar);
  const n2 = nameFor(stateOf(login.location));
  kc = await atKeycloak(jar, login.location, U1);
  const r = await browse(jar, kc.callback, { headers: { cookie: `${n2}=${jar.get(n2)}; ${n2}=${jar.get(n2)}` } });
  refused(r);
});

test('the callback refuses iss changed or missing, and answers access_denied with denied', async () => {
  for (const iss of ['http://127.0.0.1:1/auth/realms/cubebi', null]) {
    const jar = new Jar();
    const login = await startLogin(jar);
    const kc = await atKeycloak(jar, login.location, U1);
    const u = new URL(kc.callback, BASE);
    if (iss) u.searchParams.set('iss', iss);
    else u.searchParams.delete('iss');
    const r = await browse(jar, u.pathname + u.search);
    assert.equal(r.location, `${BASE}/#/sign-in?error=failed`, String(iss));
    assert.equal(jar.get('cubebi_session') !== undefined, false, 'no session cookie');
  }
  const jar = new Jar();
  const login = await startLogin(jar);
  const q = new URLSearchParams({ error: 'access_denied', state: stateOf(login.location), iss: `${BASE}/auth/realms/cubebi` });
  const r = await browse(jar, `/api/auth/callback?${q}`);
  assert.equal(r.location, `${BASE}/#/sign-in?error=denied`);
});

test("A's code with B's state and cookie: Keycloak refuses (B's verifier does not match A's challenge)", async () => {
  const jar = new Jar();
  const loginA = await startLogin(jar);
  const loginB = await startLogin(jar);
  const kc = await atKeycloak(jar, loginA.location, U1);
  const u = new URL(kc.callback, BASE);
  u.searchParams.set('state', stateOf(loginB.location));
  const r = await browse(jar, u.pathname + u.search);
  assert.equal(r.location, `${BASE}/#/sign-in?error=failed`);
  assert.equal(jar.get('cubebi_session') !== undefined, false, 'no session cookie');
});

test('the callback on another name (Host localhost:<port>, sent to 127.0.0.1) with a valid cookie and code: refused, nothing set', async () => {
  const jar = new Jar();
  const login = await startLogin(jar);
  const kc = await atKeycloak(jar, login.location, U1);
  const port = new URL(BASE).port;
  const r = await rawRequest('GET', kc.callback, { Host: `localhost:${port}`, Cookie: jar.header('/api/auth/callback') });
  assert.equal(r.status, 302);
  assert.equal(r.headers.location, `${BASE}/#/sign-in?error=failed`);
  assert.equal(r.headers['set-cookie'] === undefined, true, 'no cookie is set');
  // The code was not spent: the real callback still works.
  assert.equal((await browse(jar, kc.callback)).location, `${BASE}/#/dashboards`);
});

test('the login route on another name: 302 to the one address, nothing set', async () => {
  const port = new URL(BASE).port;
  const r = await rawRequest('GET', '/api/auth/login?return_to=%23%2Freports', { Host: `localhost:${port}` });
  assert.equal(r.status, 302);
  assert.equal(r.headers.location, `${BASE}/api/auth/login?return_to=%23%2Freports`);
  assert.equal(r.headers['set-cookie'] === undefined, true, 'no cookie is set');
});

test('GET /api/me: 401 without a cookie, with a made-up one, with two', async () => {
  const { jar } = await signIn(U1);
  const real = jar.get('cubebi_session');
  const cases = [['none', undefined], ['made-up', `cubebi_session=${'x'.repeat(43)}`], ['two', `cubebi_session=${real}; cubebi_session=${real}`]];
  for (const [label, cookie] of cases) {
    const r = await browse(new Jar(), '/api/me', { headers: cookie ? { cookie } : {} });
    assert.equal(r.status, 401, label);
    assert.deepEqual(JSON.parse(r.body), { error: 'Not signed in' });
  }
});

test('a session cookie sent before sign-in is replaced, and the old session no longer works (no fixation)', async () => {
  const first = (await signIn(U1)).jar;
  const old = first.get('cubebi_session');
  const jar = new Jar();
  const login = await startLogin(jar);
  const kc = await atKeycloak(jar, login.location, U1);
  jar.set('cubebi_session', old, '/');
  const r = await browse(jar, kc.callback);
  assert.equal(r.status, 302);
  assert.ok(isToken43(jar.get('cubebi_session')) && jar.get('cubebi_session') !== old, 'a new session cookie replaced the old one');
  assert.equal((await me(first)).status, 401);
  assert.equal((await me(jar)).status, 200);
});

test('sign-out: 403 without the CSRF token, with another session\'s, with a foreign or missing Origin; then 200 {} and the cookie removed, the marker set', async () => {
  const { jar } = await signIn(U1);
  const other = (await signIn(U1)).jar;
  const csrf = (await me(jar)).body.csrfToken;
  const otherCsrf = (await me(other)).body.csrfToken;
  // Each case has a fixed label, so a failure never prints a CSRF token (G1 of package 2, pass 2 note 2).
  for (const [label, h] of [['no CSRF token', { 'x-csrf-token': undefined }], ["another session's CSRF token", { 'x-csrf-token': otherCsrf }],
    ['Origin http://127.0.0.1:1', { origin: 'http://127.0.0.1:1' }], ['Origin localhost:<port>', { origin: 'http://localhost:' + new URL(BASE).port }],
    ['no Origin', { origin: undefined }], ['Sec-Fetch-Site cross-site', { 'sec-fetch-site': 'cross-site' }]]) {
    const r = await logout(jar, csrf, h);
    assert.equal(r.status, 403, label);
    assert.deepEqual(JSON.parse(r.body), { error: 'Request refused' });
  }
  assert.equal((await me(jar)).status, 200, 'the session still works');
  const old = jar.get('cubebi_session');
  const r = await logout(jar, csrf);
  assert.equal(r.status, 200);
  assert.equal(r.body, '{}');
  assert.ok(cookieNamed(r, 'cubebi_session') === 'cubebi_session=; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=0',
    'the session cookie is removed (an empty value, Max-Age=0, the same flags)');
  assert.deepEqual(attrs(cookieNamed(r, 'cubebi_signed_out')), ['HttpOnly', 'Secure', 'SameSite=Lax', 'Path=/api/auth', 'Max-Age=36000']);
  const again = await browse(new Jar(), '/api/me', { headers: { cookie: `cubebi_session=${old}` } });
  assert.equal(again.status, 401);
  assert.equal((await me(other)).status, 200, 'the other session lives');
  // Without a session: 401.
  assert.equal((await logout(new Jar(), csrf)).status, 401);
});
