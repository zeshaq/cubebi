// "View as" for admins (plan 1.4 package 8, task 1.4.6, ADR 0036): run by scripts/test-api.sh as a coprocess after the
// audit program, never by `node --test` (the name does not end in .test.mjs). It signs in as three apitest-user-… users
// that test-api.sh created for this run: user 17, the test admin (the realm role admin, country B, no group), user 12 (a
// Viewer) and user 13 (an Explorer). What needs psql or kcadm.sh is asked of test-api.sh, one line "@ask <operation>
// <arguments>" at a time: "auditmax" and "audit <user> <mark>" (the audit records, compared here and never printed),
// "row <id_hash>" (a session's row, its view_as read here), "setback <id_hash> <seconds>" (the next request checks the
// session with Keycloak), "idle <id_hash> <seconds>" (the row set idle), "unseal <id_hash>" (the row's sealed refresh
// token made unreadable, so the next check ends the session), "role <user> <role|none>" (the user's realm role),
// "failclosed <add|drop>" (the audit program's constraint that makes every audit insert fail; refused on the live
// stack, where those cases are skipped) and "hash" (the content hash).
//
// - The refusals: a Viewer's and an Explorer's start and stop are 403 with a refused record that names the real role,
//   and nothing is stored; the test admin without a CSRF token 403; each malformed body (a token-shaped name among them)
//   400 and nothing stored; a body over the size limit 413; a stop with none 409.
// - The start and the stop: 201 with the stored context, then GET /api/me (viewAs as stored, realRole admin, role and
//   permissions the context's, groups and roles the admin's own) and the session's answers are the context's; the stop
//   204, and the session answers as the admin again. The records: one view-as.start with the context, one view-as.stop
//   with the reason stopped, the test admin as actor, no object.
// - It is one session's: a second session of the test admin, open the whole time, answers as the admin's own identity
//   throughout and its GET /api/me shows no context.
// - The role gate follows it: under a viewer context a content write and sql are refused, with records naming viewer;
//   the stop still answers 204; a second start answers 409 and writes no refused record.
// - Under an explorer context (plan 1.6 package 1) a json report is saved, owned by the admin's own subject, and changing it
//   to Semantic SQL is refused with a record that names the role explorer; the report is deleted again.
// - No context without its record (pass 11, B1): with the fail-closed constraint a start answers 500 and nothing is
//   stored or applied; with a context started before it, a stop answers 500 and the context stays.
// - Role lost: with the admin role taken away under a context, the next session check ends it (exactly one view-as.stop
//   role-lost, none at two later checks); the role back does not bring it back; a check of a non-admin without a context
//   writes none.
// - Ends with the session: a sign-out writes sign-out and one view-as.stop signed-out; a check that ends the session
//   session-ended and one view-as.stop session-ended; a sign-in that replaces a row with a context one view-as.stop
//   replaced for the test admin, and one that replaces a row without a context none.
// Results go to stderr (PASS or FAIL per case); the last line on stdout is "@done <passed> <failed>". Nothing is written
// but query-log rows and the audit rows of these users, which are never deleted; cookies and CSRF tokens are never
// printed.
import { createHash } from 'node:crypto';
import readline from 'node:readline';
import { cubeViaProxy } from './access-lib.mjs';
import { BASE, logout, me, signIn, testUser, uniqueName } from './lib.mjs';

const ORIGIN = new URL(BASE).origin;
const ADMIN = testUser(17);
const VIEWER = testUser(12);
const EXPLORER = testUser(13);
const PATH = '/api/admin/view-as';
const REFUSAL = '{"error":"Not allowed for your role"}';
const CSRF_REFUSAL = '{"error":"Request refused"}';
const POLL_MS = 5_000;
const VIEWER_PERMISSIONS = ['content.read', 'cube.cancel', 'cube.meta', 'cube.query', 'signed-in'];

// ---- The coprocess protocol -------------------------------------------------------------------------------------------
const replies = readline.createInterface({ input: process.stdin })[Symbol.asyncIterator]();
let chain = Promise.resolve();
function ask(...args) {
  const p = chain.then(async () => {
    process.stdout.write(`@ask ${args.join(' ')}\n`);
    const { value, done } = await replies.next();
    if (done) throw new Error('scripts/test-api.sh stopped answering');
    if (!value.startsWith('ok')) throw new Error(`@ask ${args[0]}: ${value.slice(0, 200)}`);
    return value.slice(3);
  });
  chain = p.catch(() => {});
  return p;
}
const fromBase64 = (a) => JSON.parse(Buffer.from(a, 'base64').toString('utf8'));
const mark = async () => Number(await ask('auditmax'));
/** A test user's records after the mark: [{ id, actor_name, action, outcome, object_type, object_id, detail }]. */
const recordsOf = async (user, since) => fromBase64(await ask('audit', user.name, since));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
/** The user's records after the mark that pick() keeps, polled until there are count of them (at most 5 s). */
async function poll(user, since, pick, count = 1) {
  const until = Date.now() + POLL_MS;
  for (;;) {
    const found = pick(await recordsOf(user, since));
    if (found.length >= count || Date.now() >= until) return found;
    await sleep(250);
  }
}
const ofAction = (action, more = () => true) => (rows) => rows.filter((r) => r.action === action && more(r));
const hashOf = (jar) => createHash('sha256').update(jar.get('cubebi_session') ?? '').digest('hex');
/** The session row's view_as (null when none, or when there is no row: "none"). */
async function storedViewAs(s) {
  const a = await ask('row', hashOf(s.jar));
  if (a === 'none') return 'no row';
  return fromBase64(a).view_as ?? null;
}

let passed = 0;
let failed = 0;
function check(label, got, want) {
  const g = JSON.stringify(got);
  const w = JSON.stringify(want);
  if (g === w) { passed++; process.stderr.write(`  PASS  ${label}\n`); }
  else { failed++; process.stderr.write(`  FAIL  ${label} (wanted ${w}, got ${g})\n`); }
}
function ok(label, condition, detail) {
  if (condition) { passed++; process.stderr.write(`  PASS  ${label}\n`); }
  else { failed++; process.stderr.write(`  FAIL  ${label} (${detail})\n`); }
}
const section = (s) => process.stderr.write(`${s}\n`);

// ---- Requests ------------------------------------------------------------------------------------------------------------
/** One request through the proxy in a session: cookie, CSRF token (unless false) and Origin; a JSON body or raw text. */
async function send(s, method, path, body, { csrf = true, raw } = {}) {
  const headers = { origin: ORIGIN, cookie: s.jar.header(new URL(BASE + path).pathname) };
  if (csrf) headers['x-csrf-token'] = s.csrf;
  const init = { method, headers, signal: AbortSignal.timeout(60_000), redirect: 'manual' };
  if (body !== undefined || raw !== undefined) {
    headers['content-type'] = 'application/json';
    init.body = raw !== undefined ? raw : JSON.stringify(body);
  }
  const res = await fetch(BASE + path, init);
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* empty */ }
  return { status: res.status, text, json };
}

async function signedIn(user, jar) {
  const { jar: j } = await signIn(user, jar ? { jar } : {});
  const m = await me(j);
  if (m.status !== 200 || typeof m.body?.csrfToken !== 'string') throw new Error(`GET /api/me answered ${m.status}`);
  return { jar: j, csrf: m.body.csrfToken, admin: user === ADMIN };
}
const meOf = async (s) => (await me(s.jar)).body;

/**
 * Whose rows a session's answers are: sales by country through the proxy. own: country B only, cost masked (the test
 * admin's own identity, which a role does not change); context: more than one country, Germany among them, cost shown
 * (the contexts started here hold all-countries and finance).
 */
async function whose(s) {
  const r = await cubeViaProxy(s, 'load', JSON.stringify({ measures: ['sales.revenue', 'sales.cost'], dimensions: ['sales.country'] }));
  if (!r || typeof r.error === 'string' || !Array.isArray(r.rows)) return `error: ${String(r?.error).slice(0, 80)}`;
  const countries = [...new Set(r.rows.map((x) => x.country))].sort();
  const costs = r.rows.filter((x) => x.cost !== null && x.cost !== undefined).length;
  if (countries.length === 1 && countries[0] === 'France' && costs === 0) return 'own';
  if (countries.length > 1 && countries.includes('Germany') && costs === r.rows.length) return 'context';
  return `other: ${countries.length} countries, ${costs} cost value(s) of ${r.rows.length} rows`;
}

const CONTEXT = { role: 'viewer', groups: ['finance', 'all-countries'], country: 'Germany' };
const STORED = { role: 'viewer', groups: ['all-countries', 'finance'], country: 'Germany' };
const DEV_CONTEXT = { role: 'developer', groups: ['all-countries', 'finance'], country: null };
const startOf = (r) => [r.actor_name, r.action, r.outcome, r.object_type, r.object_id, r.detail];
const stopOf = (reason) => [ADMIN.name, 'view-as.stop', 'ok', null, null, { reason }];
/** Two records written after the fact side by side may be stored in either order: compared as a sorted list. */
const sorted = (list) => list.map((x) => JSON.stringify(x)).sort();

// ---- The program -----------------------------------------------------------------------------------------------------------
const open = new Set(); // sessions to sign out at the end
let failclosedAdded = false;

async function main() {
  const hashBefore = await ask('hash');
  section('The test admin signs in twice; the second session stays open the whole time');
  const a = await signedIn(ADMIN);
  open.add(a);
  const b = await signedIn(ADMIN);
  open.add(b);
  const second = async (label) => {
    const m = await meOf(b);
    check(`the second session ${label}: GET /api/me shows no context, and its answers are the admin's own`, [m?.viewAs, await whose(b)], [null, 'own']);
  };
  {
    const m = await meOf(a);
    check('the test admin: role and realRole admin, no context, groups none', [m.role, m.realRole, m.viewAs, m.groups], ['admin', 'admin', null, []]);
    check("its answers are its own (country B's rows, cost masked)", await whose(a), 'own');
  }
  await second('at the start');

  section('Refusals');
  const viewer = await signedIn(VIEWER);
  open.add(viewer);
  const explorer = await signedIn(EXPLORER);
  open.add(explorer);
  for (const [who, s, user, role] of [['the Viewer', viewer, VIEWER, 'viewer'], ['the Explorer', explorer, EXPLORER, 'explorer']]) {
    const since = await mark();
    const start = await send(s, 'POST', PATH, CONTEXT);
    if (start.status === 201) await send(s, 'DELETE', PATH).catch(() => {});
    const stop = await send(s, 'DELETE', PATH);
    check(`${who}: start and stop are 403 with the fixed body`, [start.status, start.text, stop.status, stop.text], [403, REFUSAL, 403, REFUSAL]);
    check(`${who}:   ... nothing is stored`, await storedViewAs(s), null);
    const refusals = await poll(user, since, ofAction('refused', (r) => r.object_id.endsWith(PATH)), 2);
    check(`${who}:   ... one refused record each, naming the entry and the real role`,
      refusals.map((r) => [r.object_id, r.detail]), [[`POST ${PATH}`, { role }], [`DELETE ${PATH}`, { role }]]);
  }
  {
    const since = await mark();
    const noCsrf = await send(a, 'POST', PATH, CONTEXT, { csrf: false });
    check('the test admin without a CSRF token: 403, the CSRF refusal', [noCsrf.status, noCsrf.text], [403, CSRF_REFUSAL]);
    const bodies = [
      ['an empty object', {}],
      ['an unknown key', { ...CONTEXT, person: 'apitest-someone' }],
      ['no country key', { role: 'viewer', groups: [] }],
      ['an unknown role', { ...CONTEXT, role: 'owner' }],
      ['groups not a list', { ...CONTEXT, groups: 'finance' }],
      ['21 groups', { ...CONTEXT, groups: Array.from({ length: 21 }, (_, i) => `apitest-g${i}`) }],
      ['a duplicate group', { ...CONTEXT, groups: ['finance', 'finance'] }],
      ['a group with markup', { ...CONTEXT, groups: ['<b>finance</b>'] }],
      ['a group of 65 characters', { ...CONTEXT, groups: ['a'.repeat(65)] }],
      ['a token-shaped group name', { ...CONTEXT, groups: ['eyJapitest.part.x'] }],
      ['a token-shaped country', { ...CONTEXT, country: 'eyJapitest.part.x' }],
      ['an empty country', { ...CONTEXT, country: '' }],
      ['a list', [CONTEXT]],
    ];
    for (const [label, body] of bodies) {
      const r = await send(a, 'POST', PATH, body);
      check(`the test admin, ${label}: 400`, r.status, 400);
    }
    check('the test admin, a body over the size limit: 413', (await send(a, 'POST', PATH, undefined, { raw: JSON.stringify({ ...CONTEXT, groups: ['x'.repeat(1_100_000)] }) })).status, 413);
    check('  ... nothing is stored after any of them', await storedViewAs(a), null);
    const none = await send(a, 'DELETE', PATH);
    check('the test admin, a stop with none: 409', none.status, 409);
    check('  ... and none of these wrote a record', (await recordsOf(ADMIN, since)).map((r) => r.action), []);
  }

  section('Start, the role gate under a viewer context, a second start, stop');
  {
    const since = await mark();
    const start = await send(a, 'POST', PATH, CONTEXT);
    check('start: 201 with the stored context (groups sorted)', [start.status, start.json], [201, STORED]);
    check('  ... the row holds it', await storedViewAs(a), STORED);
    const m = await meOf(a);
    check("  ... GET /api/me: viewAs as stored, realRole admin, role and permissions the context's, groups and roles the admin's own",
      [m.viewAs, m.realRole, m.role, m.permissions, m.groups, m.roles], [STORED, 'admin', 'viewer', VIEWER_PERMISSIONS, [], ['admin']]);
    check("GET /api/me uses the active context country", m.country, STORED.country);
    check("  ... its answers are the context's (every country, cost shown)", await whose(a), 'context');
    await second('under a context of the first');
    const write = await send(a, 'POST', '/api/reports', { name: 'apitest-viewas-refused', query: { measures: ['sales.revenue'] } });
    if (write.status === 201 && Number.isInteger(write.json?.id)) await send(b, 'DELETE', `/api/reports/${write.json.id}`).catch(() => {});
    const sql = await send(a, 'GET', `/cubejs-api/v1/sql?query=${encodeURIComponent(JSON.stringify({ measures: ['sales.revenue'] }))}`);
    check('under the viewer context: a content write and sql are 403', [write.status, write.text, sql.status, sql.text], [403, REFUSAL, 403, REFUSAL]);
    await poll(ADMIN, since, ofAction('refused'), 2); // in the order they were refused: these two are stored before the next
    const folder = await send(a, 'POST', '/api/folders', { name: uniqueName('viewas-refused') });
    if (folder.status === 201) await send(b, 'DELETE', `/api/folders/${folder.json?.id}`).catch(() => {});
    const seen = await send(a, 'GET', '/api/folders');
    check('  ... and so is making a folder, while the folders are read (200; plan 1.6 package 2)', [folder.status, folder.text, seen.status], [403, REFUSAL, 200]);
    await poll(ADMIN, since, ofAction('refused'), 3);
    const search = await send(a, 'GET', '/api/audit-log?limit=1');
    check("  ... and so is the audit search, an admin's (plan 1.7 package 2)", [search.status, search.text], [403, REFUSAL]);
    const refusals = await poll(ADMIN, since, ofAction('refused'), 4);
    check('  ... their refused records name the role viewer, the test admin as actor',
      refusals.map((r) => [r.actor_name, r.object_id, r.detail]), [[ADMIN.name, 'POST /api/reports', { role: 'viewer' }], [ADMIN.name, 'cube sql', { role: 'viewer' }],
        [ADMIN.name, 'POST /api/folders', { role: 'viewer' }], [ADMIN.name, 'GET /api/audit-log', { role: 'viewer' }]]);
    const again = await send(a, 'POST', PATH, DEV_CONTEXT);
    check('a second start under the viewer context: 409 (decided with the real role)', again.status, 409);
    check('  ... the stored context is unchanged', await storedViewAs(a), STORED);
    const stop = await send(a, 'DELETE', PATH);
    check('the stop under the viewer context: 204', stop.status, 204);
    const after = await meOf(a);
    check('  ... GET /api/me: no context, role admin', [after.viewAs, after.role, after.realRole], [null, 'admin', 'admin']);
    check("  ... its answers are its own again", await whose(a), 'own');
    check('  ... and the audit search answers 200 again', (await send(a, 'GET', '/api/audit-log?limit=1')).status, 200);
    await sleep(500);
    const recs = await recordsOf(ADMIN, since);
    check('the records: one view-as.start with the context, four refusals (none for the second start), one view-as.stop stopped',
      recs.map((r) => (r.action === 'refused' ? ['refused', r.object_id] : startOf(r))),
      [[ADMIN.name, 'view-as.start', 'ok', null, null, STORED], ['refused', 'POST /api/reports'], ['refused', 'cube sql'], ['refused', 'POST /api/folders'], ['refused', 'GET /api/audit-log'], stopOf('stopped')]);
  }

  section('An explorer context: a Semantic SQL report is refused as to an Explorer (plan 1.6 package 1)');
  {
    const start = await send(a, 'POST', PATH, { role: 'explorer', groups: [], country: null });
    check('start with the role explorer: 201', start.status, 201);
    const since = await mark();
    const own = (await meOf(a)).sub;
    const made = await send(a, 'POST', '/api/reports', { name: uniqueName('viewas'), everyone: 'full', query: { measures: ['sales.revenue'] } });
    let folder = null;
    let deleted = null;
    try {
      check("under it a json report is saved, owned by the admin's own subject", [made.status, made.json?.owner_sub === own], [201, true]);
      const sql = await send(a, 'PUT', `/api/reports/${made.json?.id}`, { name: made.json?.name, query_kind: 'sql', query: { sql: 'SELECT 1' } });
      check('  ... and changing it to Semantic SQL is 403, decided with the role explorer', [sql.status, sql.text], [403, REFUSAL]);
      check('  ... with one refused record that names the entry and the role',
        (await poll(ADMIN, since, ofAction('refused'))).map((r) => [r.actor_name, r.object_id, r.detail]), [[ADMIN.name, 'PUT /api/reports/:id', { role: 'explorer' }]]);
      const kept = await send(a, 'GET', `/api/reports/${made.json?.id}`);
      check('  ... and the report is as it was', [kept.json?.query_kind, kept.json?.version], ['json', 1]);
      folder = await send(a, 'POST', '/api/folders', { name: uniqueName('viewas'), everyone: 'full' });
      deleted = folder.status === 201 ? await send(a, 'DELETE', `/api/folders/${folder.json?.id}`) : null;
      check("under it a folder is made, owned by the admin's own subject, and deleted again", [folder.status, folder.json?.owner_sub === own, deleted?.status], [201, true, 204]);
      const records = (await recordsOf(ADMIN, since)).filter((r) => r.action.startsWith('folder.'));
      check('  ... with the admin as actor of the three records, the grant to everyone among them', records.map((r) => [r.actor_name, r.action, r.object_id === String(folder.json?.id)]),
        [[ADMIN.name, 'folder.create', true], [ADMIN.name, 'folder.grant', true], [ADMIN.name, 'folder.delete', true]]);
    } finally {
      if (folder?.status === 201 && deleted?.status !== 204) await send(a, 'DELETE', `/api/folders/${folder.json?.id}`).catch(() => {});
      if (Number.isInteger(made.json?.id)) check('  ... it is deleted again', (await send(a, 'DELETE', `/api/reports/${made.json.id}`)).status, 204);
      check('the stop: 204', (await send(a, 'DELETE', PATH)).status, 204);
    }
  }

  section('No context without its record (the fail-closed constraint; a copy or CI only)');
  {
    // Skipped only on test-api.sh's live-stack refusal, as in audit.mjs (G1 pass 1 S1): any other answer ("error psql",
    // "error not allowed", ...) stops the program, which counts as a failure, so these cases are never left out quietly.
    // failclosedAdded is set before each "add", so that a failed answer still has the constraint dropped at the end
    // (the drop is idempotent); only the live-stack refusal clears it again.
    let added = null;
    failclosedAdded = true;
    try {
      added = await ask('failclosed', 'add');
    } catch (e) {
      if (String(e.message).includes('refused: the fail-closed case does not run on the live stack')) {
        failclosedAdded = false;
        section('  SKIP  the fail-closed cases: not run on the live stack (prefix cubebi without CI=true)');
      } else throw e;
    }
    if (added !== null) {
      check('the constraint apitest_audit_fail_closed is on audit_log', added, '1');
      const start = await send(a, 'POST', PATH, CONTEXT);
      check('with every audit insert failing: a start answers 500', start.status, 500);
      check('  ... GET /api/me shows no context, the row holds none, the answers are the admin\'s own',
        [(await meOf(a)).viewAs, await storedViewAs(a), await whose(a)], [null, null, 'own']);
      await ask('failclosed', 'drop');
      failclosedAdded = false;
      check('a context started before the constraint: 201', (await send(a, 'POST', PATH, CONTEXT)).status, 201);
      failclosedAdded = true;
      check('  ... the constraint is on audit_log again', await ask('failclosed', 'add'), '1');
      const stop = await send(a, 'DELETE', PATH);
      check('  ... then with every audit insert failing: a stop answers 500', stop.status, 500);
      check("  ... GET /api/me still shows the context, the row holds it, the answers are still the context's",
        [(await meOf(a)).viewAs, await storedViewAs(a), await whose(a)], [STORED, STORED, 'context']);
      await ask('failclosed', 'drop');
      failclosedAdded = false;
      check('  ... with the constraint dropped, the stop answers 204', (await send(a, 'DELETE', PATH)).status, 204);
    }
  }

  section('Role lost');
  {
    check('start: 201', (await send(a, 'POST', PATH, CONTEXT)).status, 201);
    const since = await mark();
    await ask('role', ADMIN.name, 'none');
    await ask('setback', hashOf(a.jar), 61);
    const m = await meOf(a);
    check('the admin role taken away: after the next session check, no context and the real role (viewer)',
      [m?.viewAs, m?.realRole, m?.role], [null, 'viewer', 'viewer']);
    check('  ... the row holds none, and the answers are the person\'s own', [await storedViewAs(a), await whose(a)], [null, 'own']);
    const lost = await poll(ADMIN, since, ofAction('view-as.stop'));
    check('  ... exactly one view-as.stop role-lost', lost.map((r) => startOf(r)), [stopOf('role-lost')]);
    for (let i = 0; i < 2; i++) {
      await ask('setback', hashOf(a.jar), 61);
      await me(a.jar);
    }
    await ask('setback', hashOf(b.jar), 61);
    await me(b.jar);
    await sleep(1000);
    check('  ... and none more after two further checks of it and one of the second session', (await recordsOf(ADMIN, since)).filter((r) => r.action === 'view-as.stop').length, 1);
    await ask('role', ADMIN.name, 'admin');
    await ask('setback', hashOf(a.jar), 61);
    const back = await meOf(a);
    check('the role given back: realRole admin, and the context does not come back', [back?.realRole, back?.viewAs, await storedViewAs(a)], ['admin', null, null]);
    await ask('setback', hashOf(b.jar), 61);
    await second('after the role came back');
    // A check of a non-admin without a context writes no view-as.stop.
    const vSince = await mark();
    await ask('setback', hashOf(viewer.jar), 61);
    check("a check of the Viewer's session (no context): 200", (await me(viewer.jar)).status, 200);
    await sleep(1000);
    check('  ... writes no view-as.stop', (await recordsOf(VIEWER, vSince)).filter((r) => r.action === 'view-as.stop').length, 0);
  }

  section('Ends with the session');
  {
    check('signed-out: start 201', (await send(a, 'POST', PATH, DEV_CONTEXT)).status, 201);
    const since = await mark();
    const out = await logout(a.jar, a.csrf);
    open.delete(a);
    check('  ... the sign-out answers 200', out.status, 200);
    const recs = await poll(ADMIN, since, (rows) => rows, 2);
    check('  ... sign-out and one view-as.stop signed-out', sorted(recs.map((r) => (r.action === 'sign-out' ? 'sign-out' : startOf(r)))),
      sorted(['sign-out', stopOf('signed-out')]));
  }
  {
    const c = await signedIn(ADMIN);
    open.add(c);
    check('session-ended: start 201', (await send(c, 'POST', PATH, DEV_CONTEXT)).status, 201);
    const since = await mark();
    await ask('unseal', hashOf(c.jar));
    await ask('setback', hashOf(c.jar), 61);
    check('  ... the next check ends the session: 401', (await me(c.jar)).status, 401);
    open.delete(c);
    const recs = await poll(ADMIN, since, (rows) => rows, 2);
    check('  ... session-ended and one view-as.stop session-ended',
      sorted(recs.map((r) => (r.action === 'session-ended' ? 'session-ended' : startOf(r)))), sorted(['session-ended', stopOf('session-ended')]));
  }
  {
    const d = await signedIn(ADMIN);
    open.add(d);
    check('replaced: start 201', (await send(d, 'POST', PATH, DEV_CONTEXT)).status, 201);
    const since = await mark();
    await ask('idle', hashOf(d.jar), 1900);
    open.delete(d);
    const e = await signedIn(ADMIN, d.jar);
    open.add(e);
    const recs = await poll(ADMIN, since, ofAction('view-as.stop'));
    await sleep(500);
    check('  ... a sign-in with the same cookie jar: exactly one view-as.stop replaced, for the test admin',
      (await recordsOf(ADMIN, since)).filter((r) => r.action === 'view-as.stop').map((r) => startOf(r)), [stopOf('replaced')]);
    ok('  ... (found within the poll)', recs.length === 1, `${recs.length} found`);
    check('  ... the new session holds no context', (await meOf(e)).viewAs, null);
    const since2 = await mark();
    await ask('idle', hashOf(e.jar), 1900);
    open.delete(e);
    const f = await signedIn(ADMIN, e.jar);
    open.add(f);
    await sleep(1000);
    check('a sign-in that replaces a row without a context writes no view-as.stop',
      [(await recordsOf(ADMIN, since2)).filter((r) => r.action === 'view-as.stop').length, (await recordsOf(ADMIN, since2)).filter((r) => r.action === 'sign-in').length], [0, 1]);
  }
  await second('at the end');
  check('the content is unchanged (the content hash, taken by test-api.sh)', (await ask('hash')) === hashBefore, true);
}

try {
  await main();
} catch (e) {
  failed++;
  process.stderr.write(`  FAIL  the view-as program stopped: ${e && e.message ? e.message.slice(0, 300) : e}\n`);
} finally {
  if (failclosedAdded) await ask('failclosed', 'drop').catch(() => {});
  // A context left by a failure is stopped, and every session is signed out.
  for (const s of open) {
    if (s.admin) await send(s, 'DELETE', PATH).catch(() => {});
    await logout(s.jar, s.csrf).catch(() => {});
  }
}
process.stdout.write(`@done ${passed} ${failed}\n`);
process.exit(0);
