// Shared helpers for the API tests (Node's built-in test runner, no dependencies).
//
// The tests write: every object they create is named with the prefix `apitest-` and deleted again, also when a test
// fails. Run them through ./scripts/test-api.sh, which allows only a throwaway copy's address (unless the owner asked
// for CUBEBI_TESTS_ALLOW_LIVE=1) and compares the stack's saved content before and after. The same allow-list is
// repeated here, so running `node --test` by hand cannot reach the live stack by accident.
import http from 'node:http';
import { randomBytes, randomUUID } from 'node:crypto';
import { after, before } from 'node:test';

// Only 127.0.0.1, never localhost: the one address (plan 1.3 package 0, rule 6 of that plan). A copy's ports depend on
// the slot (plan 1.1 package 8): slot N's copy is on 18550+10N to 18559+10N (1855x in slot 0 to 1864x in slot 9), and
// test-api.sh passes CUBEBI_SLOT; another slot's ports, or no slot, are refused. This file cannot source scripts/slots.sh,
// so it has the list of slots itself; the self-test of that script fails when the two differ (plan 1.1 package 12).
const SLOTS = '0 1 2 3 4 5 6 7 8 9'.split(' ');
const LIVE_URL = /^http:\/\/127\.0\.0\.1:18450$/;

function baseUrl() {
  const raw = process.env.CUBEBI_URL;
  if (!raw) throw new Error('CUBEBI_URL is not set; run the tests through ./scripts/test-api.sh');
  const slot = process.env.CUBEBI_SLOT;
  if (!SLOTS.includes(slot)) {
    throw new Error(`CUBEBI_SLOT ${JSON.stringify(slot ?? null)} is not one of ${SLOTS.join(' ')}; run the tests through ./scripts/test-api.sh`);
  }
  const copyUrl = new RegExp(`^http://127\\.0\\.0\\.1:${1855 + Number(slot)}[0-9]$`);
  const url = raw.replace(/\/$/, '');
  if (copyUrl.test(url)) return url;
  if (LIVE_URL.test(url) && process.env.CUBEBI_TESTS_ALLOW_LIVE === '1') return url;
  throw new Error(
    `CUBEBI_URL ${JSON.stringify(raw)} is not slot ${slot}'s copy's address (http://127.0.0.1:${1855 + Number(slot)}x); refusing to run`,
  );
}

export const BASE = baseUrl();
export const PREFIX = 'apitest-';
export const TIMEOUT_MS = 30_000;

// A name for one test object: apitest-<what>-<random>.
export const uniqueName = (what) => `${PREFIX}${what}-${randomUUID().slice(0, 8)}`;

// A minimal valid report query against the public views.
export const QUERY = { measures: ['sales.revenue'], dimensions: ['sales.channel'] };

// ---- The session of a test file (plan 1.3 package 3, step 1) ---------------------------------------------------
// Every test file that calls a route through api() signs in once, before its first test, as one of the apitest-user-…
// users scripts/test-api.sh created for this run (useSession() below), and signs out again after its last test. api()
// then sends the session cookie, the session's CSRF token (X-CSRF-Token, read from GET /api/me) and the app's Origin
// on every request, so the tests keep passing once package 4 puts every route behind a session and the CSRF check.
// The cookie and the token stay in this process's memory; nothing is written anywhere, and no assertion prints them.
let fileSession = null; // { jar, csrfToken } while the file is signed in

/**
 * Signs this test file in before its first test and out after its last one (node:test's before and after hooks), as
 * test user n (default 1). Call it once, at the top level of a test file, before the tests.
 */
export function useSession(n = 1) {
  before(async () => {
    const { jar } = await signIn(testUser(n));
    const m = await me(jar);
    if (m.status !== 200 || !m.body || typeof m.body.csrfToken !== 'string') {
      throw new Error(`GET /api/me after the sign-in answered ${m.status}`);
    }
    fileSession = { jar, csrfToken: m.body.csrfToken };
  });
  after(async () => {
    const s = fileSession;
    fileSession = null;
    if (!s) return;
    const r = await logout(s.jar, s.csrfToken);
    if (r.status !== 200) throw new Error(`signing the test file out answered ${r.status}`);
  });
}

// api(method, path, body?, headers?): one request with fetch, in the file's session (useSession). Returns { status,
// body } with body parsed as JSON when the answer is JSON, as text otherwise, and null when empty. A header the
// caller gives wins over the session's; one given as undefined is not sent.
export async function api(method, path, body, headers = {}) {
  if (!fileSession) throw new Error('api() needs a session: call useSession() at the top of the test file');
  const init = {
    method,
    headers: {
      cookie: fileSession.jar.header(new URL(BASE + path).pathname),
      'x-csrf-token': fileSession.csrfToken,
      origin: new URL(BASE).origin,
      ...headers,
    },
    signal: AbortSignal.timeout(TIMEOUT_MS),
  };
  for (const [k, v] of Object.entries(init.headers)) if (v === undefined) delete init.headers[k];
  if (body !== undefined) {
    init.headers['Content-Type'] ??= 'application/json';
    init.body = typeof body === 'string' ? body : JSON.stringify(body);
  }
  const res = await fetch(BASE + path, init);
  const text = await res.text();
  let parsed = text || null;
  if (text && (res.headers.get('content-type') || '').includes('json')) parsed = JSON.parse(text);
  return { status: res.status, body: parsed, headers: res.headers };
}

// rawRequest(method, path, headers): node:http, for headers fetch will not send as given (Host). Returns { status,
// body, headers }.
export function rawRequest(method, path, headers = {}) {
  const url = new URL(BASE + path);
  return new Promise((resolve, reject) => {
    const req = http.request({
      host: url.hostname, port: url.port, method, path: url.pathname + url.search, headers, timeout: TIMEOUT_MS,
    }, (res) => {
      let data = '';
      res.setEncoding('utf8');
      res.on('data', (c) => { data += c; });
      res.on('end', () => {
        let body = data || null;
        if (data && (res.headers['content-type'] || '').includes('json')) body = JSON.parse(data);
        resolve({ status: res.statusCode, body, headers: res.headers });
      });
    });
    req.on('timeout', () => req.destroy(new Error('request timed out')));
    req.on('error', reject);
    req.end();
  });
}

// A random string of the given length that is not a real token: 'x' never occurs in the hex tokens init-env.sh
// generates, so the first character makes sure of it.
export const fakeToken = (length) =>
  ('x' + randomBytes(length).toString('base64url')).slice(0, length);

// objects(t): creates test objects and deletes them when the test ends, passed or failed (t.after). Dashboards go
// first (their tiles go with them), then reports, then folders (removeFolders), which must be empty. adoptReport(res),
// adoptDashboard(res) and adoptFolder(res) register an object that a refusal test's POST created although it should not
// have (the server answered 2xx with an id), so it is deleted too; call them before asserting on the answer.
export function objects(t) {
  const reports = [];
  const dashboards = [];
  const folders = [];
  t.after(async () => {
    for (const id of dashboards) await api('DELETE', `/api/dashboards/${id}`).catch(() => {});
    for (const id of reports) await api('DELETE', `/api/reports/${id}`).catch(() => {});
    await removeFolders(folders, api).catch(() => {});
  });
  const adopt = (list, res) => {
    if (res && res.status >= 200 && res.status < 300 && res.body && Number.isInteger(res.body.id)) list.push(res.body.id);
  };
  return {
    adoptReport(res) { adopt(reports, res); },
    adoptDashboard(res) { adopt(dashboards, res); },
    adoptFolder(res) { adopt(folders, res); },
    async report(fields = {}) {
      const res = await api('POST', '/api/reports', { name: uniqueName('report'), query: QUERY, everyone: 'full', ...fields });
      if (res.status !== 201) throw new Error(`creating a report answered ${res.status}: ${JSON.stringify(res.body)}`);
      reports.push(res.body.id);
      return res.body;
    },
    async dashboard(fields = {}) {
      const res = await api('POST', '/api/dashboards', { name: uniqueName('dashboard'), everyone: 'full', ...fields });
      if (res.status !== 201) throw new Error(`creating a dashboard answered ${res.status}: ${JSON.stringify(res.body)}`);
      dashboards.push(res.body.id);
      return res.body;
    },
    async folder(fields = {}) {
      const res = await api('POST', '/api/folders', { name: uniqueName('folder'), ...(fields.parent_id == null ? { everyone: 'full' } : {}), ...fields });
      if (res.status !== 201) throw new Error(`creating a folder answered ${res.status}: ${JSON.stringify(res.body)}`);
      folders.push(res.body.id);
      return res.body;
    },
    async tile(dashboardId, reportId, width) {
      const body = { report_id: reportId };
      if (width !== undefined) body.width = width;
      const res = await api('POST', `/api/dashboards/${dashboardId}/items`, body);
      if (res.status !== 201) throw new Error(`adding a tile answered ${res.status}: ${JSON.stringify(res.body)}`);
      return res.body;
    },
  };
}

/** Every folder of a tree (GET /api/folders), each one after the folders inside it. */
export const leavesFirst = (tree) => tree.flatMap((f) => [...leavesFirst(f.children), f]);

/**
 * Deletes the folders of these ids, the innermost first, by the tree as it is now (a test may have moved them). Without the
 * tree (the server answers 500 when it holds a circle) the newest goes first, again and again while one more can be deleted.
 * What is left is said on stderr. send(method, path) answers { status, body } or, in the coprocess programs, { status, json }.
 */
export async function removeFolders(ids, send) {
  const mine = new Set(ids);
  if (!mine.size) return;
  const answer = await send('GET', '/api/folders').catch(() => null);
  const tree = answer?.status === 200 ? answer.body ?? answer.json : null;
  let left = Array.isArray(tree) ? leavesFirst(tree).map((f) => f.id).filter((id) => mine.has(id)) : [...mine].reverse();
  for (let before = Infinity; left.length && left.length < before;) {
    before = left.length;
    const kept = [];
    for (const id of left) {
      const deleted = await send('DELETE', `/api/folders/${id}`).catch(() => null);
      if (deleted?.status !== 204) kept.push(id);
    }
    left = kept;
  }
  if (left.length) process.stderr.write(`  removeFolders: ${left.length} test folder(s) could not be deleted (id ${left.join(', ')})\n`);
}

// Rule 4 of the 1.1 plan: a "missing" object is one this test created and deleted itself.
export async function deletedReportId(t) {
  const c = await objects(t).report();
  const res = await api('DELETE', `/api/reports/${c.id}`);
  if (res.status !== 204) throw new Error(`deleting a report answered ${res.status}`);
  return c.id;
}
export async function deletedDashboardId(t) {
  const d = await objects(t).dashboard();
  const res = await api('DELETE', `/api/dashboards/${d.id}`);
  if (res.status !== 204) throw new Error(`deleting a dashboard answered ${res.status}`);
  return d.id;
}
export async function deletedFolderId(t) {
  const f = await objects(t).folder();
  const res = await api('DELETE', `/api/folders/${f.id}`);
  if (res.status !== 204) throw new Error(`deleting a folder answered ${res.status}`);
  return f.id;
}

// ---- Sign-in (plan 1.3 package 2, step 12) -----------------------------------------------------------------------
// The tests sign in only through the standard flow (rule 6 of plan 1.3), as a browser does: the app's login route, then
// Keycloak's login page through the copy's proxy, a form post with the user's name and password, Keycloak's redirect
// to the callback, and the callback's redirect into the app. The users are the apitest-user-… users scripts/test-api.sh
// creates for this run and deletes again; their names and passwords come only from the environment
// (APITEST_USER_<n>, APITEST_PASSWORD_<n>, passed by name). Cookies stay in a Jar in memory: none is written anywhere.

/** A test user made by scripts/test-api.sh: { name, password }. */
export function testUser(n) {
  const name = process.env[`APITEST_USER_${n}`];
  const password = process.env[`APITEST_PASSWORD_${n}`];
  if (!name || !/^apitest-user-[0-9a-f]{8}$/.test(name) || !password) {
    throw new Error(`APITEST_USER_${n} / APITEST_PASSWORD_${n} are not set; run the tests through ./scripts/test-api.sh`);
  }
  return { name, password };
}

/** A browser's cookies for the copy's address, by name and path; Set-Cookie with Max-Age=0 removes one. */
export class Jar {
  constructor() { this.cookies = new Map(); }
  take(setCookies) {
    for (const sc of setCookies) {
      const [pair, ...attrs] = sc.split(';').map((x) => x.trim());
      const eq = pair.indexOf('=');
      if (eq <= 0) continue;
      const name = pair.slice(0, eq);
      const value = pair.slice(eq + 1);
      const path = (attrs.find((a) => /^path=/i.test(a)) || 'Path=/').slice(5) || '/';
      const maxAge = (attrs.find((a) => /^max-age=/i.test(a)) || '').slice(8);
      const expires = (attrs.find((a) => /^expires=/i.test(a)) || '').slice(8);
      const key = `${name}|${path}`;
      if (maxAge === '0' || (maxAge.startsWith('-')) || (expires && Date.parse(expires) < Date.now())) this.cookies.delete(key);
      else this.cookies.set(key, { name, value, path });
    }
  }
  header(path) {
    return [...this.cookies.values()]
      .filter((c) => path === c.path || path.startsWith(c.path.endsWith('/') ? c.path : `${c.path}/`))
      .map((c) => `${c.name}=${c.value}`).join('; ');
  }
  get(name) { return [...this.cookies.values()].find((c) => c.name === name)?.value; }
  names(prefix = '') { return [...this.cookies.values()].map((c) => c.name).filter((n) => n.startsWith(prefix)); }
  set(name, value, path = '/api/auth') { this.cookies.set(`${name}|${path}`, { name, value, path }); }
  delete(name) { for (const [k, c] of this.cookies) if (c.name === name) this.cookies.delete(k); }
  copy() { const j = new Jar(); for (const [k, c] of this.cookies) j.cookies.set(k, { ...c }); return j; }
}

/**
 * One request in a jar, never following a redirect. url is a path on BASE or an absolute URL on BASE's origin (the
 * tests never leave the copy). Returns { status, location, body, setCookies, headers }.
 */
export async function browse(jar, url, { method = 'GET', headers = {}, form } = {}) {
  const u = new URL(url, BASE);
  if (u.origin !== new URL(BASE).origin) throw new Error(`refusing to leave the copy: ${u.origin}`);
  const h = { ...headers };
  const cookie = jar.header(u.pathname);
  // A Cookie header the caller gives is sent as it is (a test that sends two cookies of one name).
  if (cookie && h.cookie === undefined) h.cookie = cookie;
  let body;
  if (form) {
    h['content-type'] = 'application/x-www-form-urlencoded';
    body = new URLSearchParams(form).toString();
  }
  const res = await fetch(u, { method, headers: h, body, redirect: 'manual', signal: AbortSignal.timeout(TIMEOUT_MS) });
  const setCookies = res.headers.getSetCookie();
  jar.take(setCookies);
  return { status: res.status, location: res.headers.get('location') || '', body: await res.text(), setCookies, headers: res.headers };
}

const decodeEntities = (s) => s.replace(/&amp;/g, '&').replace(/&#x3D;/g, '=').replace(/&#61;/g, '=').replace(/&quot;/g, '"');
/** The action of Keycloak's login form, and whether it asks for a user name (the full form) or only a password. */
export function loginForm(html) {
  for (const m of html.matchAll(/<form\b[^>]*>/g)) {
    if (!m[0].includes('id="kc-form-login"')) continue;
    const a = m[0].match(/\baction="([^"]+)"/);
    return { action: a ? decodeEntities(a[1]) : null, asksUsername: /<input[^>]*name="username"/.test(html) };
  }
  return null;
}

/** Starts a sign-in in the jar: GET /api/auth/login; returns the answer (its location is Keycloak's URL). */
export function startLogin(jar, returnTo) {
  return browse(jar, `/api/auth/login${returnTo === undefined ? '' : `?return_to=${encodeURIComponent(returnTo)}`}`);
}

/**
 * Keycloak's part of a sign-in: opens the authorization URL in the jar and, when Keycloak shows its form (the full one
 * or its re-authentication page), posts the user's password (and name, when the form asks for it). Returns
 * { callback, form }: the callback path Keycloak redirected to (with code, state and iss) without following it, and
 * whether the form asked for a user name (null when Keycloak answered at once from a live session).
 */
export async function atKeycloak(jar, authUrl, user) {
  let r = await browse(jar, authUrl);
  let form = null;
  for (let i = 0; i < 6; i++) {
    if (r.status === 302 || r.status === 303) {
      const loc = new URL(r.location, BASE);
      if (loc.pathname === '/api/auth/callback') return { callback: loc.pathname + loc.search, form };
      r = await browse(jar, loc.href);
      continue;
    }
    const f = loginForm(r.body);
    if (!f || !f.action || form !== null) throw new Error(`Keycloak answered ${r.status} without a login form to fill`);
    form = { asksUsername: f.asksUsername };
    const fields = { password: user.password, credentialId: '' };
    if (f.asksUsername) fields.username = user.name;
    r = await browse(jar, f.action, { method: 'POST', form: fields });
  }
  throw new Error('Keycloak did not redirect to the callback');
}

/** Waits for the next whole second before a password sign-in following a sign-out cut-off (rule 12). */
export const nextSecond = () => new Promise((resolve) => setTimeout(resolve, 1000 - (Date.now() % 1000) + 100));

function isPromptLoginRetry(answer) {
  if (answer.status !== 302 || !answer.location) return false;
  const url = new URL(answer.location, BASE);
  return url.origin === BASE && url.pathname === '/auth/realms/cubebi/protocol/openid-connect/auth' &&
    url.searchParams.get('prompt') === 'login';
}

/** A whole sign-in in the jar (new by default); returns { jar, answer } where answer is the callback's. */
export async function signIn(user, { jar = new Jar(), returnTo } = {}) {
  const login = await startLogin(jar, returnTo);
  if (login.status !== 302) throw new Error(`GET /api/auth/login answered ${login.status}`);
  let kc = await atKeycloak(jar, login.location, user);
  let answer = await browse(jar, kc.callback);
  // A sign-out by another test file, even an already-finished sequential one, can make this callback's auth_time equal
  // the user's new cut-off. Follow only the expected prompt=login authorization redirect, once, after the next whole
  // second. Any second refusal, error or unexpected redirect fails below; there is no loop.
  if (!jar.get('cubebi_session') && isPromptLoginRetry(answer)) {
    await nextSecond();
    kc = await atKeycloak(jar, answer.location, user);
    answer = await browse(jar, kc.callback);
  }
  if (answer.status !== 302 || !jar.get('cubebi_session')) throw new Error(`the callback answered ${answer.status} ${answer.location}`);
  return { jar, answer };
}

/** GET /api/me in the jar: { status, body } with body parsed. */
export async function me(jar) {
  const r = await browse(jar, '/api/me');
  return { status: r.status, body: r.body ? JSON.parse(r.body) : null, headers: r.headers };
}

/** POST /api/auth/logout in the jar, with the CSRF token and Origin unless overridden. */
export function logout(jar, csrfToken, headers = {}) {
  const h = { 'x-csrf-token': csrfToken, origin: BASE, ...headers };
  for (const [k, v] of Object.entries(h)) if (v === undefined) delete h[k];
  return browse(jar, '/api/auth/logout', { method: 'POST', headers: h });
}

/** POST /api/auth/logout-everywhere in the jar, with the same session and CSRF rules. */
export function logoutEverywhere(jar, csrfToken, headers = {}) {
  const h = { 'x-csrf-token': csrfToken, origin: BASE, ...headers };
  for (const [k, v] of Object.entries(h)) if (v === undefined) delete h[k];
  return browse(jar, '/api/auth/logout-everywhere', { method: 'POST', headers: h });
}
