// The session cases that need the database or Keycloak's administration (plan 1.3 package 2 and package 5's idle,
// sign-out-everywhere and cut-off acceptance lists): run by scripts/test-api.sh after the Node tests, never by `node --test` (the name does not end in
// .test.mjs). Everything that holds a secret of the sign-in stays in this process: the session cookies, the codes and
// the users' passwords (from the environment, passed by name). What needs psql or kcadm.sh is asked of
// scripts/test-api.sh, which runs this script as a coprocess: a line "@ask <operation> <arguments>" on stdout, one line
// "ok <answer>" or "error <why>" back on stdin. The arguments are a session's id_hash (the SHA-256 of its cookie, which
// opens nothing), a test user's name, or a number. The results go to stderr; the last line on stdout is
// "@done <passed> <failed>".
import { createHash } from 'node:crypto';
import readline from 'node:readline';
import { BASE, Jar, atKeycloak, browse, logout, logoutEverywhere, me, nextSecond, signIn, startLogin, testUser } from './lib.mjs';

const U1 = testUser(1);
const U2 = testUser(2);
const U3 = testUser(3);
const U4 = testUser(4);

const replies = readline.createInterface({ input: process.stdin })[Symbol.asyncIterator]();
async function ask(...args) {
  process.stdout.write(`@ask ${args.join(' ')}\n`);
  const { value, done } = await replies.next();
  if (done) throw new Error('scripts/test-api.sh stopped answering');
  if (!value.startsWith('ok')) throw new Error(`@ask ${args[0]}: ${value}`);
  return value.slice(3);
}

let passed = 0;
let failed = 0;
function check(label, got, want) {
  const g = JSON.stringify(got);
  const w = JSON.stringify(want);
  if (g === w) { passed++; process.stderr.write(`  PASS  ${label}\n`); }
  else { failed++; process.stderr.write(`  FAIL  ${label} (wanted ${w}, got ${g})\n`); }
}
const section = (s) => process.stderr.write(`${s}\n`);

const hashOf = (jar) => createHash('sha256').update(jar.get('cubebi_session') ?? '').digest('hex');
const setback = (jar, seconds) => ask('setback', hashOf(jar), seconds);
const row = async (hex) => {
  const a = await ask('row', hex);
  return a === 'none' ? null : JSON.parse(Buffer.from(a, 'base64').toString('utf8'));
};
/** Whether a session row exists (a failure prints this boolean, never the row: G1 of package 2, note 5). */
const hasRow = async (hex) => (await row(hex)) !== null;
const rowsOf = async (user) => Number(await ask('count', user.name));
const kcSessions = async (user) => Number(await ask('kcsessions', user.name));
const mark = () => ask('mark');
const logSince = async (m) => Buffer.from(await ask('log', m), 'base64').toString('utf8');
const lines = (text, line) => text.split('\n').filter((l) => l.trim() === line).length;
const withoutPrompt = (url) => { const u = new URL(url); u.searchParams.delete('prompt'); return u.href; };
const promptOf = (url) => new URL(url).searchParams.get('prompt');
const cookieNamed = (r, name) => r.setCookies.find((c) => c.startsWith(`${name}=`));
/** Whether an answer sets (or expires) a cookie of that name: a boolean, so a failure never prints a cookie's value. */
const setsCookie = (r, name) => cookieNamed(r, name) !== undefined;
/** Whether a jar holds a cookie of that name (a boolean, for the same reason). */
const holds = (jar, name) => jar.get(name) !== undefined;

async function direct(method, path, { cookie = '', csrf, origin, body } = {}) {
  const headers = {};
  if (cookie) headers.cookie = cookie;
  if (csrf !== undefined) headers['x-csrf-token'] = csrf;
  if (origin !== undefined) headers.origin = origin;
  if (body !== undefined) headers['content-type'] = 'application/json';
  const encoded = Buffer.from(JSON.stringify({ method, path, headers, body: body === undefined ? undefined : JSON.stringify(body) })).toString('base64');
  const answer = JSON.parse(await ask('direct', encoded));
  return { status: answer.status, body: answer.body };
}

async function withoutSession(method, path, cookie, body) {
  const headers = { cookie };
  if (body !== undefined) headers['content-type'] = 'application/json';
  const response = await fetch(BASE + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: response.status, body: await response.text() };
}

async function main() {
  // scripts/test-api.sh starts this script right after the Node tests, whose last test file signs test user 1 out in
  // its after hook (useSession in lib.mjs). That plain sign-out records the user's whole-second cut-off, and a callback
  // whose auth_time falls in the same second is refused with a prompt=login retry. The first case below signs in
  // through the separate steps (not signIn, which retries once), so it starts after the next whole second. Without
  // this wait, CI's stack job (run 48512868489) reached that callback in the same second as the sign-out.
  await nextSecond();

  section('Sessions at rest, and the log');
  {
    const jar = new Jar();
    const login = await startLogin(jar);
    const kc = await atKeycloak(jar, login.location, U1);
    const code = new URL(kc.callback, BASE).searchParams.get('code');
    const callback = await browse(jar, kc.callback);
    const cookie = jar.get('cubebi_session');
    // Without a session cookie nothing below can be checked: stop with what the callback answered (its status, and
    // the path, hash and prompt of its redirect; never the redirect's other parameters or a cookie).
    if (cookie === undefined) {
      const to = callback.location ? new URL(callback.location, BASE) : null;
      throw new Error(`the first sign-in set no session cookie: the callback answered ${callback.status}` +
        (to ? ` to ${to.pathname}${to.hash} (prompt=${to.searchParams.get('prompt')})` : ''));
    }
    const r = await row(hashOf(jar));
    check("the row's id_hash is the SHA-256 of the cookie", r?.id_hash, createHash('sha256').update(cookie).digest('hex'));
    const text = JSON.stringify(r);
    check('no column holds the cookie value or a JWT', [text.includes(cookie), /eyJ[A-Za-z0-9_-]*\.[A-Za-z0-9_-]*\./.test(text)], [false, false]);
    check('no column holds the client secret, and none a JWT (scanned by test-api.sh, compared in memory)', await ask('rowscan', hashOf(jar)), '0 0');
    const log = Buffer.from(await ask('logall'), 'base64').toString('utf8');
    check("the test's cookie and code are not in the platform's log", [log.includes(cookie), log.includes(code)], [false, false]);
  }

  section('Code replay (Q9): the second callback refused; the first session ends at its next check');
  {
    const jar = new Jar();
    const login = await startLogin(jar);
    const kc = await atKeycloak(jar, login.location, U1);
    const kept = jar.copy(); // the sign-in cookie kept
    await browse(jar, kc.callback);
    const replay = await browse(kept, kc.callback);
    check('the same callback again: refused (failed), no second session', [replay.location, setsCookie(replay, 'cubebi_session')],
      [`${BASE}/#/sign-in?error=failed`, false]);
    const m = await mark();
    await setback(jar, 61);
    check('the first session at its next check: 401', (await me(jar)).status, 401);
    check('  ... its row is gone', await hasRow(hashOf(jar)), false);
    check('  ... one line "session check ended: invalid_grant"', lines(await logSince(m), 'session check ended: invalid_grant'), 1);
  }

  section('A user disabled, deleted, or whose sessions an administrator ended (Q8): 401 at the next check');
  for (const [user, op] of [[U3, 'disable'], [U4, 'delete'], [U2, 'adminlogout']]) {
    const { jar } = await signIn(user);
    check(`${op}: signed in`, (await me(jar)).status, 200);
    const m = await mark();
    await setback(jar, 61);
    await ask(op, user.name);
    check(`${op}: the next GET /api/me answers 401`, (await me(jar)).status, 401);
    check(`${op}:   ... the row is gone`, await hasRow(hashOf(jar)), false);
    check(`${op}:   ... one line "session check ended: invalid_grant"`, lines(await logSince(m), 'session check ended: invalid_grant'), 1);
  }

  section('A user removed from finance shows the new groups after a check');
  {
    await ask('group', U1.name);
    const { jar } = await signIn(U1);
    check('in finance: groups [finance]', (await me(jar)).body.groups, ['finance']);
    await ask('ungroup', U1.name);
    check('removed, before the check: still [finance]', (await me(jar)).body.groups, ['finance']);
    await setback(jar, 61);
    check('after the check: groups []', (await me(jar)).body.groups, []);
  }

  section('The check after a pause, Keycloak healthy (pass 2 B1)');
  {
    const { jar } = await signIn(U1);
    await setback(jar, 300);
    const m = await mark();
    const all = await Promise.all(Array.from({ length: 8 }, () => me(jar)));
    check('eight parallel GET /api/me five minutes after the last check: all 200', all.map((r) => r.status), Array(8).fill(200));
    check('  ... and exactly one "session check ok" line', lines(await logSince(m), 'session check ok'), 1);
  }

  section('Absolute expiry');
  {
    const { jar } = await signIn(U1);
    await ask('expire', hashOf(jar));
    check('expires_at in the past: 401', (await me(jar)).status, 401);
    check('  ... the purge statement removes the row', [Number(await ask('purge')) >= 1, await hasRow(hashOf(jar))], [true, false]);
  }

  section('Idle timeout (package 5): 31 minutes ends; 29 minutes remains active');
  {
    const idle = (await signIn(U1)).jar;
    const idleHash = hashOf(idle);
    await ask('idle', idleHash, 31 * 60);
    check('last_seen_at 31 minutes back: 401', (await me(idle)).status, 401);
    await ask('purge');
    check('  ... the idle purge removes the row', await hasRow(idleHash), false);

    const active = (await signIn(U1)).jar;
    await ask('idle', hashOf(active), 29 * 60);
    check('last_seen_at 29 minutes back: still valid', (await me(active)).status, 200);
    const activeRow = await row(hashOf(active));
    const touched = activeRow && Math.abs(Date.now() - Date.parse(activeRow.last_seen_at)) < 60_000;
    check('  ... and last_seen_at moved forward', touched, true);
  }

  section('Default deny with an expired session, and the same paths on the platform port (package 4)');
  {
    const expired = (await signIn(U1)).jar;
    const expiredCookie = `cubebi_session=${expired.get('cubebi_session')}`;
    await ask('expire', hashOf(expired));
    const harmless = [
      ['GET', '/api/dashboards/0/export'], ['POST', '/api/content/apply', {}],
      ['POST', '/api/content/approve', {}],
      ['POST', '/api/reports/0/download', {}], ['POST', '/api/dashboards/0/download', {}],
      ['GET', '/api/reports/0/grants'], ['PUT', '/api/reports/0/grants', {}],
      ['GET', '/api/dashboards/0/grants'], ['PUT', '/api/dashboards/0/grants', {}],
      ['POST', '/api/workbooks/0/duplicate', {}],
      ['GET', '/api/folders/0/grants'], ['PUT', '/api/folders/0/grants', {}],
      ['GET', '/api/people'],
      ['GET', '/api/reports'], ['GET', '/api/reports/0'], ['POST', '/api/reports', {}],
      ['PUT', '/api/reports/0', {}], ['DELETE', '/api/reports/0'], ['GET', '/api/dashboards'],
      ['GET', '/api/dashboards/0'], ['POST', '/api/dashboards', {}], ['PUT', '/api/dashboards/0', {}],
      ['DELETE', '/api/dashboards/0'], ['POST', '/api/dashboards/0/items', {}],
      ['PUT', '/api/dashboards/0/items/0', {}], ['DELETE', '/api/dashboards/0/items/0'],
      ['GET', '/api/query-performance'], ['GET', '/api/admin/jobs'],
      ['GET', '/api/chat/status'], ['GET', '/api/chat/menu'], ['DELETE', '/api/threads', {}], ['POST', '/api/threads/0/run', {}],
      ['GET', '/api/admin/model-drafts/sales'], ['PUT', '/api/admin/model-drafts/sales', {}], ['POST', '/api/admin/model-drafts/sales', {}],
      ['GET', '/api/reports/0/delivery'], ['PUT', '/api/reports/0/delivery', {}], ['DELETE', '/api/reports/0/delivery'], ['POST', '/api/reports/0/delivery/now', {}],
      ['GET', '/api/dashboards/0/delivery'], ['PUT', '/api/dashboards/0/delivery', {}], ['DELETE', '/api/dashboards/0/delivery'], ['POST', '/api/dashboards/0/delivery/now', {}],
      ['GET', '/api/admin/usage'],
      ['GET', '/api/admin/ai/usage'],
      ['GET', '/api/threads'],
      ['POST', '/api/threads', {}],
      ['GET', '/api/threads/0'],
      ['PUT', '/api/threads/0', {}],
      ['DELETE', '/api/threads/0'],
      ['POST', '/api/threads/0/messages', {}],
      ['PUT', '/api/threads/0/messages/0/feedback', {}],
      ['GET', '/api/admin/ai'], ['POST', '/api/admin/ai/check', {}],
      ['PUT', '/api/reports/0/alerts/0', {}], ['POST', '/api/reports/0/alerts/0/check', {}],
      ['PUT', '/api/dashboards/0/order', {}], ['GET', '/api/query-log'], ['GET', '/cubejs-api/v1/meta'],
      ['GET', '/cubejs-api/v1/load'], ['DELETE', '/cubejs-api/v1/running-query/verify-no-such-query'],
    ];
    const proxyStatuses = [];
    const directStatuses = [];
    for (const [method, path, body] of harmless) {
      proxyStatuses.push((await withoutSession(method, path, expiredCookie, body)).status);
      for (const cookie of ['', `cubebi_session=${'x'.repeat(43)}`, expiredCookie]) {
        const answer = await direct(method, path, { cookie, body });
        directStatuses.push(answer.status);
      }
    }
    check('an expired session: every listed proxy route 401', proxyStatuses, Array(harmless.length).fill(401));
    check('without, with a made-up and with the expired cookie: every route on the platform port 401', directStatuses, Array(harmless.length * 3).fill(401));
    const spellings = ['/Api/Reports', '/API/REPORTS/0', '/api/reports/', '/Cubejs-Api/v1/meta', '/api/auth/callback/x', '/api/health/x', '/API/me'];
    const spellingStatuses = [];
    for (const path of spellings) {
      for (const cookie of ['', expiredCookie]) spellingStatuses.push((await direct('GET', path, { cookie })).status);
    }
    check('the hostile spellings on the platform port are 401 too', spellingStatuses, Array(spellings.length * 2).fill(401));
    const valid = (await signIn(U1)).jar;
    const csrf = (await me(valid)).body.csrfToken;
    const validCookie = `cubebi_session=${valid.get('cubebi_session')}`;
    const validStatuses = [];
    for (const path of spellings) validStatuses.push((await direct('GET', path, { cookie: validCookie })).status);
    check('with a valid session the same spellings are 404 on the platform port', validStatuses, Array(spellings.length).fill(404));
    check('POST /internal/query-log needs no session but still refuses a missing internal token',
      (await direct('POST', '/internal/query-log', { body: { records: [] } })).status, 403);
    check('GET /api/health remains public on the platform port', (await direct('GET', '/api/health')).status, 200);
    await ask('purge');
  }

  section('Sign-out (D-1.3-k (d)): CSRF refusals revoke nothing; one user signed in twice, sign-out ends one');
  {
    await ask('adminlogout', U2.name);
    const a = (await signIn(U2)).jar;
    const b = (await signIn(U2)).jar;
    check("the user's Keycloak sessions: 2", await kcSessions(U2), 2);
    const csrf = (await me(a)).body.csrfToken;
    const refused = await logout(a, csrf, { 'x-csrf-token': undefined });
    check('without the CSRF token: 403, the session works, nothing revoked', [refused.status, (await me(a)).status, await kcSessions(U2)], [403, 200, 2]);
    const oldHex = hashOf(a);
    const oldCookie = a.get('cubebi_session');
    const m = await mark();
    const out = await logout(a, csrf);
    check('with it: 200 {}', [out.status, out.body], [200, '{}']);
    const oldAnswer = await browse(new Jar(), '/api/me', { headers: { cookie: `cubebi_session=${oldCookie}` } });
    check('  ... the row gone, the old cookie 401, the marker set',
      [await hasRow(oldHex), oldAnswer.status, Boolean(a.get('cubebi_signed_out'))], [false, 401, true]);
    check('  ... one line "sign-out revocation ok"', lines(await logSince(m), 'sign-out revocation ok'), 1);
    check("  ... the user's Keycloak sessions: 1 (jar A's only, Q5)", await kcSessions(U2), 1);
    const plainCutoff = Number(await ask('readcutoff', U2.name));
    check('  ... plain sign-out recorded a whole-second server cut-off', Number.isInteger(plainCutoff) && plainCutoff > 0, true);
    await setback(b, 61);
    check('jar B still works after a check', (await me(b)).status, 200);
    await nextSecond();
    const again = await startLogin(a);
    check('a new sign-in from jar A carries prompt=login', promptOf(again.location), 'login');
    const page = await browse(a, again.location);
    const full = /<input[^>]*name="username"/.test(page.body) && /id="kc-form-login"/.test(page.body);
    check("  ... and Keycloak shows its full form (a user-name field): jar A's Keycloak session is gone", full, true);
    // The cut-off is the user's (accepted by the owner, G2 pass 3 S1): jar B's session stays valid, but a new sign-in
    // that rides jar B's Keycloak session, which is from before the sign-out, is refused once and asks for the password.
    const bk = b.copy();
    bk.delete('cubebi_session');
    const rowsBefore = await rowsOf(U2);
    const fromB = await startLogin(bk);
    const bKc = await atKeycloak(bk, fromB.location, U2);
    const bFirst = await browse(bk, bKc.callback);
    check("jar B's Keycloak cookies (no platform cookie): Keycloak answers at once, and the callback refuses the old auth_time with one prompt=login retry and no new row",
      [promptOf(fromB.location), bKc.form, promptOf(new URL(bFirst.location, BASE).href), await rowsOf(U2)], [null, null, 'login', rowsBefore]);
    await nextSecond();
    const bKc2 = await atKeycloak(bk, bFirst.location, U2);
    const bSecond = await browse(bk, bKc2.callback);
    check('  ... Keycloak asks for the password, then the sign-in succeeds',
      [bKc2.form !== null, bSecond.location, (await me(bk)).status], [true, `${BASE}/#/dashboards`, 200]);
    check("  ... and jar B's own session was never ended", (await me(b)).status, 200);
  }

  section('Sign out everywhere (package 5): two browsers, CSRF refusals, another user untouched');
  {
    await ask('adminlogout', U2.name);
    await ask('clearrows', U2.name);
    const a = (await signIn(U2)).jar;
    const b = (await signIn(U2)).jar;
    const other = (await signIn(U1)).jar;
    const otherRows = await rowsOf(U1);
    const oldA = a.copy();
    const oldB = b.copy();
    const csrf = (await me(a)).body.csrfToken;
    const noCsrf = await logoutEverywhere(a, csrf, { 'x-csrf-token': undefined });
    const foreign = await logoutEverywhere(a, csrf, { origin: 'http://evil.example' });
    check('without CSRF and with a foreign Origin: 403, both sessions and Keycloak sessions remain',
      [noCsrf.status, foreign.status, (await me(a)).status, (await me(b)).status, await kcSessions(U2)],
      [403, 403, 200, 200, 2]);
    const m = await mark();
    const out = await logoutEverywhere(a, csrf);
    check('with session and CSRF: 200 {}, both rows gone, both old cookies 401',
      [out.status, out.body, await rowsOf(U2), (await me(oldA)).status, (await me(oldB)).status],
      [200, '{}', 0, 401, 401]);
    check('  ... two parallel per-session revocations, and no Keycloak session remains',
      [lines(await logSince(m), 'sign-out revocation ok'), await kcSessions(U2)], [2, 0]);
    check("  ... another user's platform session and rows are untouched",
      [(await me(other)).status, await rowsOf(U1)], [200, otherRows]);
    await nextSecond();
    const again = await startLogin(b);
    const kc = await atKeycloak(b, again.location, U2);
    const answer = await browse(b, kc.callback);
    check('jar B with its old Keycloak cookies gets the full password form, then signs in',
      [kc.form?.asksUsername, answer.location, (await me(b)).status], [true, `${BASE}/#/dashboards`, 200]);
  }

  section('The sign-out-everywhere cut-off alone (no revocation): one prompt=login retry, then the password works');
  {
    const jar = (await signIn(U2)).jar;
    jar.delete('cubebi_session');
    const base = await rowsOf(U2);
    const m = await mark();
    const cutOff = Number(await ask('cutoff', U2.name));
    const login = await startLogin(jar);
    const firstKc = await atKeycloak(jar, login.location, U2);
    check('the live Keycloak session answers without a form before the callback', firstKc.form, null);
    const first = await browse(jar, firstKc.callback);
    check('the callback refuses the old auth_time and starts one prompt=login retry, with no new row',
      [promptOf(first.location), await rowsOf(U2)], ['login', base]);
    check('  ... the direct cut-off setup made no revocation', lines(await logSince(m), 'sign-out revocation ok'), 0);
    await nextSecond();
    const secondKc = await atKeycloak(jar, first.location, U2);
    const second = await browse(jar, secondKc.callback);
    check('after the next whole second, Keycloak asks for the password and the new session succeeds',
      [secondKc.form !== null, second.location, (await me(jar)).status], [true, `${BASE}/#/dashboards`, 200]);
    check("  ... the new row's auth_time is strictly later than the cut-off", await ask('aftercutoff', hashOf(jar)), '1');
    check('  ... and the cut-off was recorded at a whole second', Number.isInteger(cutOff), true);
  }

  section('Sign-out of a session overdue for its check: no check (pass 4 S1; pass 5 S2)');
  {
    const { jar } = await signIn(U1);
    const hex = hashOf(jar);
    const csrf = (await me(jar)).body.csrfToken;
    await setback(jar, 90);
    const m = await mark();
    const out = await logout(jar, csrf);
    check('200, the row gone, the cookie removed, the marker set',
      [out.status, await hasRow(hex), cookieNamed(out, 'cubebi_session')?.endsWith('Max-Age=0') === true, setsCookie(out, 'cubebi_signed_out')],
      [200, false, true, true]);
    const log = await logSince(m);
    check('  ... and no "session check" line', log.split('\n').filter((l) => l.startsWith('session check')).length, 0);
  }

  section('The signed-out marker with the revocation not made (pass 2 S1, pass 3 note 3, pass 7 S1)');
  {
    await ask('adminlogout', U1.name);
    // Sign-in A started and left before the sign-out (pass 7 S1); then signed in through B.
    const jar = new Jar();
    const loginA = await startLogin(jar);
    const keptA = jar.copy();
    await signIn(U1, { jar });
    const csrf = (await me(jar)).body.csrfToken;
    await ask('unseal', hashOf(jar)); // the stored refresh token no longer opens: no revocation is possible
    const m = await mark();
    const out = await logout(jar, csrf);
    check('the sign-out: 200, "sign-out revocation skipped: unreadable", the marker set',
      [out.status, lines(await logSince(m), 'sign-out revocation skipped: unreadable'), Boolean(jar.get('cubebi_signed_out'))], [200, 1, true]);
    check("  ... Keycloak's session for this browser lives on", await kcSessions(U1), 1);
    check('  ... and the sign-in cookies of this browser are ended', jar.names('cubebi_signin_'), []);
    // The user's session rows now (earlier cases leave rows of their own, which end at their next check): no case
    // below may add one until the password is given again.
    const base = await rowsOf(U1);

    // (1) A sign-in started and abandoned, then another: prompt=login both times; no session without the password.
    const l1 = await startLogin(jar);
    const l2 = await startLogin(jar);
    check('(1) two sign-ins started after it carry prompt=login (the marker was not spent)', [promptOf(l1.location), promptOf(l2.location)], ['login', 'login']);
    check('(1)   ... and no session was created', await rowsOf(U1), base);

    // (2) The authorization URL replayed without prompt=login: Keycloak answers from its live session.
    const l3 = await startLogin(jar);
    const kc3 = await atKeycloak(jar, withoutPrompt(l3.location), U1);
    check('(2) without prompt=login, Keycloak answers at once (no form)', kc3.form, null);
    const cb3 = await browse(jar, kc3.callback);
    check('(2) the callback refuses (auth_time before the sign-out) and retries with prompt=login, no row',
      [new URL(cb3.location).pathname.endsWith('/protocol/openid-connect/auth'), promptOf(cb3.location), await rowsOf(U1)], [true, 'login', base]);
    check('(5) a callback that fails after the token checks sends no expiry of the marker', setsCookie(cb3, 'cubebi_signed_out'), false);
    const kc4 = await atKeycloak(jar, withoutPrompt(cb3.location), U1);
    const cb4 = await browse(jar, kc4.callback);
    check('(2) the retry refused again: the sign-in page with failed, no row, the marker kept',
      [cb4.location, await rowsOf(U1), holds(jar, 'cubebi_signed_out'), setsCookie(cb4, 'cubebi_signed_out')],
      [`${BASE}/#/sign-in?error=failed`, base, true, false]);

    // (6) Sign-in A, started before the sign-out, replayed: its cookie is gone; kept anyway, the marker refuses it.
    const kcA = await atKeycloak(jar, loginA.location, U1);
    check('(6) A replayed after the sign-out: refused (its sign-in cookie was ended by the sign-out)', (await browse(jar, kcA.callback)).location, `${BASE}/#/sign-in?error=state`);
    const nameA = keptA.names('cubebi_signin_')[0];
    jar.set(nameA, keptA.get(nameA));
    const kcA2 = await atKeycloak(jar, loginA.location, U1);
    const cbA2 = await browse(jar, kcA2.callback);
    check('(6) with its cookie kept anyway: refused by the marker that came with the callback (a retry with prompt=login), no row, the marker still set',
      [promptOf(cbA2.location), await rowsOf(U1), Boolean(jar.get('cubebi_signed_out'))], ['login', base, true]);

    // (3) The password, after the next whole second: it works, and the marker is gone.
    await nextSecond();
    const l5 = await startLogin(jar);
    const kc5 = await atKeycloak(jar, l5.location, U1);
    const cb5 = await browse(jar, kc5.callback);
    check('(3) with the password (Keycloak asks for it again): back in the app, signed in, one row more',
      [kc5.form !== null, cb5.location, (await me(jar)).status, await rowsOf(U1)], [true, `${BASE}/#/dashboards`, 200, base + 1]);
    check('(3)   ... and the marker is gone', holds(jar, 'cubebi_signed_out'), false);

    // (4) A marker that does not open, with a live Keycloak session: prompt=login, and an earlier auth_time refused.
    const n = (await signIn(U1)).jar;
    n.delete('cubebi_session');
    await nextSecond();
    n.set('cubebi_signed_out', 'made-up-marker-that-does-not-open');
    const l6 = await startLogin(n);
    check('(4) a marker that does not open: the sign-in carries prompt=login', promptOf(l6.location), 'login');
    const kc6 = await atKeycloak(n, withoutPrompt(l6.location), U1);
    const cb6 = await browse(n, kc6.callback);
    check('(4)   ... a callback whose auth_time is before that request is refused (a retry, no session cookie)',
      [promptOf(cb6.location), setsCookie(cb6, 'cubebi_session')], ['login', false]);
  }
}

try {
  await main();
} catch (e) {
  failed++;
  process.stderr.write(`  FAIL  the session cases stopped: ${e && e.message ? e.message.slice(0, 300) : e}\n`);
}
process.stdout.write(`@done ${passed} ${failed}\n`);
process.exit(0);
