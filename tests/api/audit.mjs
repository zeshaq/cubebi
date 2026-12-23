// The audit log (plan 1.7 package 1, task 1.7.1, ADR 0032), step 7 of the plan: run by scripts/test-api.sh as a coprocess
// after the roles, never by `node --test` (the name does not end in .test.mjs). It signs in as apitest-user-… users
// that test-api.sh created for this run (user 12, a Viewer, and user 13, an Explorer; for the search also 6, a Developer,
// and 15, an Admin) and reads public.audit_log, apart from the search itself, only through test-api.sh's operations, one line "@ask <operation> <arguments>" at a time: "auditmax", "audit <user> <mark>",
// "auditnew <mark>", "auditrun", "auditscan", "appendonly <update|delete|truncate>", "failclosed <add|drop>", "qlrow",
// "qldel <subject>" and "hash" (the content hash). The answers are compared here and never printed: a result line holds a label and, on a failure,
// counts, booleans or fixed codes only.
//
// - No unauthenticated record: twenty callbacks without a cookie, with a made-up code and state, and the requests
//   verify.sh sends without a session (GET /api/me, POST /api/auth/logout, GET /api/reports), write no record at all.
// - Sign-in and sign-out: a sign-in writes one sign-in record for that subject; a sign-out writes one sign-out record.
// - Content: creating, changing and deleting a report writes the three records with the report's id; a tile's records
//   (add, update, remove) and a reorder carry the dashboard's id; deletes carry the number of tiles they removed; a
//   delete of something already gone writes nothing.
// - Folders (plan 1.6 packages 2 and 3): creating, changing and deleting one writes a record with its id and no detail; what is
//   new at the top level is open to everyone, a grant record of its own; a move names both folders, and each grant it copies has a
//   record; a refusal (409) and a repeated delete write nothing.
// - Refusals: a Viewer's refused POST /api/reports writes one refused record with the entry's name and the role;
//   repeating it at once writes no second one. A Viewer's refused GET /cubejs-api/v1/sql and GET
//   /cubejs-api/v1/meta?extended each write one, named "cube sql" and "cube meta"; an unmatched Cube path (404) writes
//   none. Records written after the answer are polled for, at most 5 seconds.
// - Semantic SQL (plan 1.6 package 1): an Explorer's POST /api/reports with query_kind sql is refused in the route, with
//   the same kind of record, naming the same entry and the role explorer.
// - Fail closed (a copy, or CI): with a CHECK (false) NOT VALID constraint on audit_log, POST /api/reports, every change of a
//   folder and filing a report or dashboard answer 500 and the content hash is unchanged; the constraint is then dropped (and test-api.sh drops it on every exit path).
// - Append-only: UPDATE, DELETE and TRUNCATE (WHERE false, inside a transaction that is rolled back, as bi_app) each
//   fail with the trigger's own text.
// - The search (plan 1.7 package 2, GET /api/audit-log): an Admin finds the records of its own actions by subject, by a part
//   of the name, by action, by a window of time and by limit, newest first, each equal to the stored record; a value that
//   fails its rule is 400; a Viewer and a Developer are 403 with a refused record; a search writes no record.
// - User names in the query log (the same package, GET /api/query-log as the Developer): the row of a query names its
//   person also after they signed out; a subject without a sign-in record has the username null (a row "qlrow" makes).
// - No secret in a record: every record of this run (since test-api.sh started) is read back and searched here for this
//   program's cookie values (the app's and Keycloak's), CSRF tokens and the run's user passwords; test-api.sh searches
//   the same records for the stack's client secret, session key and a JWT shape.
// The cleanup deletes the apitest- objects this program made; it never deletes an audit row (append-only holds in tests
// too). The last line on stdout is "@done <passed> <failed>".
import readline from 'node:readline';
import { randomUUID } from 'node:crypto';
import { BASE, QUERY, browse, Jar, logout, me, removeFolders, signIn, testUser, uniqueName } from './lib.mjs';

const ORIGIN = new URL(BASE).origin;
const VIEWER = testUser(12);
const EXPLORER = testUser(13);
const DEVELOPER = testUser(6); // not user 14, whose role tests/api/roles.mjs takes away earlier in a whole run
const ADMIN = testUser(15);
const FLUSH_MS = 20_000; // Cube's hook posts the query log every 2 seconds; allow for a busy host
const POLL_MS = 5_000;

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
const newSince = async (since) => Number(await ask('auditnew', since));

let passed = 0;
let failed = 0;
function check(label, got, want) {
  const g = JSON.stringify(got);
  const w = JSON.stringify(want);
  if (g === w) { passed++; process.stderr.write(`  PASS  ${label}\n`); }
  else { failed++; process.stderr.write(`  FAIL  ${label} (wanted ${w}, got ${g})\n`); }
}
const section = (s) => process.stderr.write(`${s}\n`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Polls a user's records after the mark until pick() finds at least `count` (at most POLL_MS); returns pick()'s list. */
async function poll(user, since, pick, count = 1) {
  const until = Date.now() + POLL_MS;
  for (;;) {
    const found = pick(await recordsOf(user, since));
    if (found.length >= count || Date.now() >= until) return found;
    await sleep(250);
  }
}
const ofAction = (action, more = () => true) => (rows) => rows.filter((r) => r.action === action && more(r));

// ---- Requests ------------------------------------------------------------------------------------------------------------
/** One request through the proxy in a session: cookie, CSRF token and Origin always; a JSON body when given. */
async function send(s, method, path, body) {
  const headers = { origin: ORIGIN, 'x-csrf-token': s.csrf, cookie: s.jar.header(new URL(BASE + path).pathname) };
  const init = { method, headers, signal: AbortSignal.timeout(60_000), redirect: 'manual' };
  if (body !== undefined) {
    headers['content-type'] = 'application/json';
    init.body = JSON.stringify(body);
  }
  const res = await fetch(BASE + path, init);
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* not JSON */ }
  return { status: res.status, text, json };
}

// Every cookie value and CSRF token this program held, for the scan at the end (never printed).
const secrets = new Set();
const jars = [];
function remember(jar, csrf) {
  jars.push(jar);
  if (csrf) secrets.add(csrf);
}
async function signedIn(user) {
  const { jar } = await signIn(user);
  const m = await me(jar);
  if (m.status !== 200 || typeof m.body?.csrfToken !== 'string') throw new Error(`GET /api/me answered ${m.status}`);
  remember(jar, m.body.csrfToken);
  return { jar, csrf: m.body.csrfToken, sub: m.body.sub };
}

// Objects to delete at the end (reports, dashboards and folders this program made, or a refused POST wrongly accepted).
const leftovers = { reports: new Set(), dashboards: new Set(), folders: new Set() };
const adopt = (kind, a) => { if (a.status >= 200 && a.status < 300 && Number.isInteger(a.json?.id)) leftovers[kind].add(a.json.id); };

// The detail of the grant every new object at the top level gets (ADR 0041), with the keys in the order Postgres keeps them.
const OPEN = { level: 'full', principal: null, previous_level: null, principal_type: 'everyone' };

// ---- The program -----------------------------------------------------------------------------------------------------------
let explorer = null;
let viewer = null;
let developer = null;
let admin = null;
let queryRowSubject = null;
let failClosedAdded = false;

async function main() {
  section('No unauthenticated record (rule 4): made-up callbacks and requests without a session write nothing');
  await sleep(1_000); // anything an earlier program wrote after its answers has landed
  {
    const before = await mark();
    const statuses = new Set();
    for (let i = 0; i < 20; i++) {
      const a = await browse(new Jar(), `/api/auth/callback?code=apitest-made-up-${i}&state=apitest-made-up-${i}`);
      statuses.add(a.status);
    }
    for (const [method, path] of [['GET', '/api/me'], ['POST', '/api/auth/logout'], ['GET', '/api/reports'], ['POST', '/api/reports']]) {
      const a = await fetch(BASE + path, { method, headers: { origin: ORIGIN }, redirect: 'manual', signal: AbortSignal.timeout(30_000) });
      await a.text();
      statuses.add(a.status);
    }
    await sleep(1_500);
    check('twenty made-up callbacks (302) and four requests without a session (401) answered as before', [...statuses].sort(), [302, 401]);
    check('  ... and wrote no audit record at all', await newSince(before), 0);
  }

  section('Sign-in and sign-out (the Explorer, user 13)');
  {
    const before = await mark();
    const s = await signedIn(EXPLORER);
    check('a sign-in writes one sign-in record for that subject, outcome ok, with its username',
      (await poll(EXPLORER, before, ofAction('sign-in'))).map((r) => [r.outcome, r.actor_name === EXPLORER.name, r.object_type, r.detail]),
      [['ok', true, null, {}]]);
    const out = await logout(s.jar, s.csrf);
    check('POST /api/auth/logout answers 200', out.status, 200);
    check('a sign-out writes one sign-out record', (await poll(EXPLORER, before, ofAction('sign-out'))).length, 1);
    check('  ... and nothing else for the pair (one sign-in, one sign-out)',
      (await recordsOf(EXPLORER, before)).map((r) => r.action), ['sign-in', 'sign-out']);
  }

  section('Content: every change and its record, with the object and its dashboard (the Explorer)');
  explorer = await signedIn(EXPLORER);
  {
    const before = await mark();
    const c = await send(explorer, 'POST', '/api/reports', { name: uniqueName('audit-report'), everyone: 'full', query: QUERY });
    adopt('reports', c);
    const d = await send(explorer, 'POST', '/api/dashboards', { name: uniqueName('audit-dashboard'), everyone: 'full' });
    adopt('dashboards', d);
    check('POST /api/reports and POST /api/dashboards answer 201', [c.status, d.status], [201, 201]);
    const reportId = c.json?.id;
    const dashId = d.json?.id;
    const put = await send(explorer, 'PUT', `/api/reports/${reportId}`, { query_kind: 'json', name: c.json?.name, query: QUERY, viz: { type: 'bar' } });
    const item = await send(explorer, 'POST', `/api/dashboards/${dashId}/items`, { report_id: reportId });
    const itemId = item.json?.id;
    const width = await send(explorer, 'PUT', `/api/dashboards/${dashId}/items/${itemId}`, { width: 2 });
    const order = await send(explorer, 'PUT', `/api/dashboards/${dashId}/order`, { itemIds: [itemId] });
    const remove = await send(explorer, 'DELETE', `/api/dashboards/${dashId}/items/${itemId}`);
    const again = await send(explorer, 'POST', `/api/dashboards/${dashId}/items`, { report_id: reportId });
    const delDash = await send(explorer, 'DELETE', `/api/dashboards/${dashId}`);
    if (delDash.status === 204) leftovers.dashboards.delete(dashId);
    const delReport = await send(explorer, 'DELETE', `/api/reports/${reportId}`);
    if (delReport.status === 204) leftovers.reports.delete(reportId);
    check('the changes answer as before (200, 201, 200, 204, 204, 201, 204, 204)',
      [put.status, item.status, width.status, order.status, remove.status, again.status, delDash.status, delReport.status],
      [200, 201, 200, 204, 204, 201, 204, 204]);
    const rows = await recordsOf(EXPLORER, before);
    const s = (r) => [r.action, r.outcome, r.object_type, r.object_id, r.detail];
    const C = String(reportId);
    const D = String(dashId);
    check('the records, in order: each action with its object type, id and detail (ids compared, not printed)',
      rows.map(s).map((x) => [x[0], x[1], x[2], x[2] === 'report' && x[3] === C ? 'report' : x[2] === 'dashboard' && x[3] === D ? 'dashboard' : x[2] === 'dashboard_item' && x[3] === String(itemId) ? 'item' : x[2] === 'dashboard_item' && x[3] === String(again.json?.id) ? 'item2' : 'other',
        x[4].dashboard_id === undefined ? x[4] : { ...x[4], dashboard_id: x[4].dashboard_id === dashId ? 'dashboard' : 'other' }]),
      [
        ['report.create', 'ok', 'report', 'report', {}],
        ['report.grant', 'ok', 'report', 'report', OPEN],
        ['dashboard.create', 'ok', 'dashboard', 'dashboard', {}],
        ['dashboard.grant', 'ok', 'dashboard', 'dashboard', OPEN],
        ['report.update', 'ok', 'report', 'report', {}],
        ['dashboard.item.add', 'ok', 'dashboard_item', 'item', { dashboard_id: 'dashboard' }],
        ['dashboard.item.update', 'ok', 'dashboard_item', 'item', { dashboard_id: 'dashboard' }],
        ['dashboard.order', 'ok', 'dashboard', 'dashboard', { dashboard_id: 'dashboard' }],
        ['dashboard.item.remove', 'ok', 'dashboard_item', 'item', { dashboard_id: 'dashboard' }],
        ['dashboard.item.add', 'ok', 'dashboard_item', 'item2', { dashboard_id: 'dashboard' }],
        ['dashboard.delete', 'ok', 'dashboard', 'dashboard', { cascaded_items: 1 }],
        ['report.delete', 'ok', 'report', 'report', { cascaded_items: 0 }],
      ]);
    const m2 = await mark();
    const gone = await send(explorer, 'DELETE', `/api/reports/${reportId}`);
    const goneDash = await send(explorer, 'DELETE', `/api/dashboards/${dashId}`);
    const goneChange = await send(explorer, 'PUT', `/api/reports/${reportId}`, { query_kind: 'json', name: uniqueName('audit-gone'), query: QUERY });
    check('a delete of what is already gone stays 204 and a change of it 404, and none writes a record',
      [gone.status, goneDash.status, goneChange.status, (await recordsOf(EXPLORER, m2)).length], [204, 204, 404, 0]);
    // A report deleted with a tile on a dashboard counts the tile it removed.
    const c3 = await send(explorer, 'POST', '/api/reports', { name: uniqueName('audit-report'), everyone: 'full', query: QUERY });
    adopt('reports', c3);
    const d3 = await send(explorer, 'POST', '/api/dashboards', { name: uniqueName('audit-dashboard'), everyone: 'full' });
    adopt('dashboards', d3);
    await send(explorer, 'POST', `/api/dashboards/${d3.json?.id}/items`, { report_id: c3.json?.id });
    await send(explorer, 'POST', `/api/dashboards/${d3.json?.id}/items`, { report_id: c3.json?.id });
    const m3 = await mark();
    const del3 = await send(explorer, 'DELETE', `/api/reports/${c3.json?.id}`);
    if (del3.status === 204) leftovers.reports.delete(c3.json?.id);
    check('a report deleted with two tiles: report.delete carries cascaded_items 2',
      (await recordsOf(EXPLORER, m3)).map((r) => [r.action, r.detail]), [['report.delete', { cascaded_items: 2 }]]);
  }

  section('Folders: each change and its record, and none for what was refused or already gone (the Explorer)');
  {
    const before = await mark();
    const outer = await send(explorer, 'POST', '/api/folders', { name: uniqueName('audit-outer'), everyone: 'full' });
    adopt('folders', outer);
    const inner = await send(explorer, 'POST', '/api/folders', { name: uniqueName('audit-inner'), parent_id: outer.json?.id });
    adopt('folders', inner);
    const report = await send(explorer, 'POST', '/api/reports', { name: uniqueName('audit-filed'), everyone: 'full', query: QUERY });
    adopt('reports', report);
    const dash = await send(explorer, 'POST', '/api/dashboards', { name: uniqueName('audit-filed'), everyone: 'full' });
    adopt('dashboards', dash);
    const [O, I, R, D] = [outer, inner, report, dash].map((a) => a.json?.id);
    const steps = [
      ['PUT', `/api/reports/${R}`, { folder_id: I }, 200],
      ['PUT', `/api/dashboards/${D}`, { folder_id: I }, 200],
      ['DELETE', `/api/folders/${I}`, undefined, 409], // not empty
      ['PUT', `/api/folders/${O}`, { parent_id: I }, 409], // into its own branch
      ['PUT', `/api/folders/${I}`, { name: uniqueName('audit-moved'), parent_id: null }, 200],
      ['DELETE', `/api/reports/${R}`, undefined, 204],
      ['DELETE', `/api/dashboards/${D}`, undefined, 204],
      ['DELETE', `/api/folders/${I}`, undefined, 204],
      ['DELETE', `/api/folders/${I}`, undefined, 204], // already gone
      ['PUT', `/api/folders/${I}`, { name: uniqueName('audit-gone') }, 404],
      ['PUT', `/api/folders/${O}`, { parent_id: I }, 404], // a place that is gone
      ['PUT', `/api/folders/${O}`, { parent_id: 'x' }, 400],
      ['DELETE', `/api/folders/${O}`, undefined, 204],
    ];
    const statuses = [];
    for (const [method, path, body] of steps) statuses.push((await send(explorer, method, path, body)).status);
    check('two folders, a report and a dashboard are made (201), and each step answers as it should',
      [[outer, inner, report, dash].map((a) => a.status), statuses], [[201, 201, 201, 201], steps.map((x) => x[3])]);
    leftovers.reports.delete(R);
    leftovers.dashboards.delete(D);
    const name = (type, id) => ({ [`folder ${O}`]: 'outer', [`folder ${I}`]: 'inner', [`report ${R}`]: 'report', [`dashboard ${D}`]: 'dashboard' })[`${type} ${id}`] ?? 'other';
    check('the records, in order: each change with its object; a move with both folders, null for Home; a rename and a move at once as two, and the access of everyone the folder keeps; no name or path',
      (await recordsOf(EXPLORER, before)).map((r) => [r.action, r.outcome, r.object_type, name(r.object_type, r.object_id), r.detail]),
      [
        ['folder.create', 'ok', 'folder', 'outer', {}],
        ['folder.grant', 'ok', 'folder', 'outer', OPEN],
        ['folder.create', 'ok', 'folder', 'inner', {}],
        ['report.create', 'ok', 'report', 'report', {}],
        ['report.grant', 'ok', 'report', 'report', OPEN],
        ['dashboard.create', 'ok', 'dashboard', 'dashboard', {}],
        ['dashboard.grant', 'ok', 'dashboard', 'dashboard', OPEN],
        ['report.move', 'ok', 'report', 'report', { to_folder_id: I, from_folder_id: null }],
        ['dashboard.move', 'ok', 'dashboard', 'dashboard', { to_folder_id: I, from_folder_id: null }],
        ['folder.update', 'ok', 'folder', 'inner', {}],
        ['folder.move', 'ok', 'folder', 'inner', { to_folder_id: null, from_folder_id: O }],
        ['folder.grant', 'ok', 'folder', 'inner', OPEN],
        ['report.delete', 'ok', 'report', 'report', { cascaded_items: 0 }],
        ['dashboard.delete', 'ok', 'dashboard', 'dashboard', { cascaded_items: 0 }],
        ['folder.delete', 'ok', 'folder', 'inner', {}],
        ['folder.delete', 'ok', 'folder', 'outer', {}],
      ]);
  }

  section('Refusals by role (the Viewer, user 12): one record per session and entry within 60 s, the entry named');
  viewer = await signedIn(VIEWER);
  {
    const before = await mark();
    const name = uniqueName('audit-refused');
    const first = await send(viewer, 'POST', '/api/reports', { name, query: QUERY });
    adopt('reports', first);
    check("a Viewer's POST /api/reports is refused (403)", first.status, 403);
    const recs = await poll(VIEWER, before, ofAction('refused', (r) => r.object_id === 'POST /api/reports'));
    check('  ... one refused record: outcome refused, type route, the entry POST /api/reports, the role viewer',
      recs.map((r) => [r.outcome, r.object_type, r.object_id, r.detail]), [['refused', 'route', 'POST /api/reports', { role: 'viewer' }]]);
    const second = await send(viewer, 'POST', '/api/reports', { name, query: QUERY });
    adopt('reports', second);
    await sleep(1_500);
    check('repeating it at once is refused again and writes no second record',
      [second.status, (await recordsOf(VIEWER, before)).filter((r) => r.action === 'refused' && r.object_id === 'POST /api/reports').length], [403, 1]);

    for (let i = 0; i < 2; i += 1) {
      const folder = await send(viewer, 'POST', '/api/folders', { name });
      adopt('folders', folder);
      check(`a Viewer's POST /api/folders is refused (403)${i ? ', and again at once' : ''}`, folder.status, 403);
      await poll(VIEWER, before, ofAction('refused', (r) => r.object_id === 'POST /api/folders'));
    }
    await sleep(1_500);
    check('  ... one refused record for both',
      (await recordsOf(VIEWER, before)).filter((r) => r.object_id === 'POST /api/folders').map((r) => [r.action, r.outcome, r.object_type, r.detail]), [['refused', 'refused', 'route', { role: 'viewer' }]]);

    const sql = await send(viewer, 'GET', `/cubejs-api/v1/sql?query=${encodeURIComponent(JSON.stringify(QUERY))}`);
    const meta = await send(viewer, 'GET', '/cubejs-api/v1/meta?extended');
    check("a Viewer's GET /cubejs-api/v1/sql and GET meta?extended are refused (403)", [sql.status, meta.status], [403, 403]);
    check('  ... one refused record each, named cube sql and cube meta',
      (await poll(VIEWER, before, ofAction('refused', (r) => r.object_id.startsWith('cube ')), 2)).map((r) => [r.object_id, r.detail]),
      [['cube sql', { role: 'viewer' }], ['cube meta', { role: 'viewer' }]]);
    const m2 = await mark();
    const unknown = await send(viewer, 'GET', '/cubejs-api/v1/context');
    const unknownApi = await send(viewer, 'GET', `/api/apitest-unknown-${name.slice(-8)}`);
    await sleep(1_500);
    check('an unmatched Cube path and an unmatched API path answer 404 and write no record',
      [unknown.status, unknownApi.status, await newSince(m2)], [404, 404, 0]);
  }

  section('A Semantic SQL report refused to the Explorer (plan 1.6 package 1): the record of a permission decided from the body');
  {
    const before = await mark();
    const refusedSql = await send(explorer, 'POST', '/api/reports', { name: uniqueName('audit-sql'), query_kind: 'sql', query: { sql: 'SELECT 1' } });
    adopt('reports', refusedSql);
    check("an Explorer's POST /api/reports with query_kind sql is refused (403, the fixed body)",
      [refusedSql.status, refusedSql.text], [403, '{"error":"Not allowed for your role"}']);
    await poll(EXPLORER, before, ofAction('refused'));
    check('  ... one refused record, the entry POST /api/reports and the role explorer, and no other record',
      (await recordsOf(EXPLORER, before)).map((r) => [r.action, r.outcome, r.object_type, r.object_id, r.detail]),
      [['refused', 'refused', 'route', 'POST /api/reports', { role: 'explorer' }]]);
  }

  section('Fail closed: a change whose record cannot be written does not happen (a copy, or CI)');
  {
    // Made before the constraint: a folder, and a report and a dashboard at Home, for the changes that must not happen.
    const kept = {};
    for (const [kind, body] of [['folders', {}], ['reports', { query: QUERY }], ['dashboards', {}]]) {
      const a = await send(explorer, 'POST', `/api/${kind}`, { name: uniqueName('audit-kept'), ...body });
      adopt(kind, a);
      if (a.status !== 201) throw new Error(`POST /api/${kind} answered ${a.status}`);
      kept[kind] = a.json.id;
    }
    let added = null;
    try {
      added = await ask('failclosed', 'add');
    } catch (e) {
      if (String(e.message).includes('refused: the fail-closed case does not run on the live stack')) {
        process.stderr.write('  SKIP  fail closed: not run on the live stack (prefix cubebi without CI=true)\n');
      } else throw e;
    }
    if (added !== null) {
      failClosedAdded = true;
      check('the constraint apitest_audit_fail_closed is on audit_log', added, '1');
      const before = await ask('hash');
      const a = await send(explorer, 'POST', '/api/reports', { name: uniqueName('audit-fail-closed'), query: QUERY });
      adopt('reports', a);
      const d = await send(explorer, 'POST', '/api/dashboards', { name: uniqueName('audit-fail-closed') });
      adopt('dashboards', d);
      // Compared as booleans: a wrongly accepted change's body (the saved row) is never printed.
      const fixed = '{"error":"Internal error"}';
      check('POST /api/reports and POST /api/dashboards answer 500 with the fixed body',
        [a.status, a.text === fixed, d.status, d.text === fixed], [500, true, 500, true]);
      const changes = [];
      for (const [method, path, body] of [
        ['POST', '/api/folders', { name: uniqueName('audit-fail-closed') }], ['PUT', `/api/folders/${kept.folders}`, { name: uniqueName('audit-fail-closed') }],
        ['DELETE', `/api/folders/${kept.folders}`], ['PUT', `/api/reports/${kept.reports}`, { folder_id: kept.folders }],
        ['PUT', `/api/dashboards/${kept.dashboards}`, { folder_id: kept.folders }],
      ]) {
        const c = await send(explorer, method, path, body);
        if (method === 'POST') adopt('folders', c);
        changes.push([c.status, c.text === fixed]);
      }
      check('  ... and so do a folder made, renamed and deleted, and a report and a dashboard filed in one', changes, Array(5).fill([500, true]));
      check('  ... and the content hash is unchanged (nothing was saved)', (await ask('hash')) === before, true);
      check('the constraint is dropped again', await ask('failclosed', 'drop'), '0');
      failClosedAdded = false;
    }
  }

  section('Append-only: UPDATE, DELETE and TRUNCATE fail with the trigger text (WHERE false, rolled back, as bi_app)');
  for (const statement of ['update', 'delete', 'truncate']) {
    check(`${statement.toUpperCase()}: the trigger's own error`, await ask('appendonly', statement), 'append-only');
  }

  await searchCases();
  await queryLogNames();
}

/** One search as a session: the answer's status and body, the rows' ids as numbers. */
async function find(s, filters) {
  const a = await send(s, 'GET', `/api/audit-log?${filters instanceof URLSearchParams ? filters : new URLSearchParams(filters)}`);
  return { ...a, ids: Array.isArray(a.json?.rows) ? a.json.rows.map((r) => Number(r.id)) : null, truncated: a.json?.truncated };
}

async function searchCases() {
  section("The search (GET /api/audit-log): an Admin finds its own actions' records, newest first (user 15)");
  const before = await mark();
  admin = await signedIn(ADMIN);
  const report = await send(admin, 'POST', '/api/reports', { name: uniqueName('audit-search'), everyone: 'full', query: QUERY });
  adopt('reports', report);
  await sleep(50); // the window below ends between the two records, compared in milliseconds
  const gone = await send(admin, 'DELETE', `/api/reports/${report.json?.id}`);
  if (gone.status === 204) leftovers.reports.delete(report.json?.id);
  const stored = (await recordsOf(ADMIN, before)).reverse();
  check('the Admin signed in, created a report, open to everyone, and deleted it: four records',
    stored.map((r) => r.action), ['report.delete', 'report.grant', 'report.create', 'sign-in']);
  const [deleted, granted, created, signIn_] = stored.map((r) => r.id);
  const quiet = await mark();

  const bySub = await find(admin, { actor_sub: admin.sub });
  // In a whole run the role program used this Admin before, so the subject has older records: those up to the mark are left
  // out here, and every search below starts at the time of this sign-in.
  const fresh = (bySub.json?.rows ?? []).filter((r) => Number(r.id) > before);
  check('by subject: 200, these records first, newest first, and nobody else\'s',
    [bySub.status, bySub.ids?.slice(0, 4), fresh.length, (bySub.json?.rows ?? []).every((r) => r.actor_sub === admin.sub)], [200, [deleted, granted, created, signIn_], 4, true]);
  if (fresh.length !== 4) throw new Error('the search did not give the four records the other cases need');
  const at = (i) => fresh[i].at;
  const since = { from: at(3) };
  // Compared here, never printed on a match or a mismatch beyond the booleans.
  check('  ... each with the fields of the stored record, the subject and a time',
    fresh.map((r, i) => JSON.stringify([r.actor_name, r.action, r.outcome, r.object_type, r.object_id, r.detail])
      === JSON.stringify([stored[i].actor_name, stored[i].action, stored[i].outcome, stored[i].object_type, stored[i].object_id, stored[i].detail])
      && r.actor_sub === admin.sub && !Number.isNaN(Date.parse(r.at)) && Object.keys(r).length === 9), [true, true, true, true]);
  check('by a part of the name, in capitals', (await find(admin, { ...since, actor_name: ADMIN.name.slice(-8).toUpperCase() })).ids, [deleted, granted, created, signIn_]);
  const wild = await find(admin, { actor_name: `${ADMIN.name.slice(0, -1)}_` });
  check('  ... a _ is no wildcard: nothing', [wild.status, wild.ids], [200, []]);
  check('by action and subject', (await find(admin, { ...since, actor_sub: admin.sub, action: 'report.create' })).ids, [created]);
  check('by outcome and subject', [(await find(admin, { ...since, actor_sub: admin.sub, outcome: 'ok' })).ids, (await find(admin, { ...since, actor_sub: admin.sub, outcome: 'refused' })).ids], [[deleted, granted, created, signIn_], []]);
  check("by a window from the creation's time to the deletion's: the start is in it, the end is not",
    (await find(admin, { actor_sub: admin.sub, from: at(2), to: at(0) })).ids, [granted, created]);
  const cut = await find(admin, { ...since, actor_sub: admin.sub, limit: '2' });
  check('by limit 2: the two newest, and the answer says it is cut', [cut.ids, cut.truncated], [[deleted, granted], true]);
  const exact = await find(admin, { ...since, actor_sub: admin.sub, limit: '4' });
  check('by limit 4, exactly as many as there are: not cut', [exact.ids, exact.truncated], [[deleted, granted, created, signIn_], false]);
  const ends = await find(admin, { actor_sub: admin.sub, from: '0001-01-01T00:00+23:59', to: '9999-12-31T23:59-23:59' });
  check('from the first to the last time that can be written: 200, all four among them', [ends.status, ends.ids?.slice(0, 4)], [200, [deleted, granted, created, signIn_]]);

  const bad = '{"error":"Bad request"}';
  for (const [label, query] of [
    ['an unknown action', 'action=nosuch'], ['an unknown outcome', 'outcome=nosuch'], ['a bare date', 'from=2026-12-01'],
    ['a time without a zone', 'to=2026-12-01T00:00'], ['a day that does not exist', 'from=2026-02-31T00:00Z'],
    ['from after to', 'from=2026-12-02T00:00Z&to=2026-12-01T00:00Z'], ['a fractional limit', 'limit=1.5'],
    ['an empty subject', 'actor_sub='], ['a NUL in the name', 'actor_name=%00'], ['a repeated parameter', 'actor_sub=a&actor_sub=b'],
  ]) {
    const a = await send(admin, 'GET', `/api/audit-log?${query}`);
    check(`${label}: 400 with the fixed body`, [a.status, a.text], [400, bad]);
  }
  await sleep(1_500);
  check('none of these searches wrote a record', await newSince(quiet), 0);

  // The actions of folders can be searched for as every other (plan 1.6 package 2).
  const sinceFolder = await mark();
  const folder = await send(admin, 'POST', '/api/folders', { name: uniqueName('audit-search'), everyone: 'full' });
  adopt('folders', folder);
  const path = `/api/folders/${folder.json?.id}`;
  await send(admin, 'PUT', path, { name: uniqueName('audit-search') });
  if ((await send(admin, 'DELETE', path)).status === 204) leftovers.folders.delete(folder.json?.id);
  const found = [];
  for (const action of ['folder.create', 'folder.grant', 'folder.update', 'folder.delete']) {
    const a = await find(admin, { ...since, actor_sub: admin.sub, action });
    found.push((a.json?.rows ?? []).filter((r) => Number(r.id) > sinceFolder).map((r) => [r.action, r.object_type, r.object_id === String(folder.json?.id)]));
  }
  check('by each action of a folder: its one record, with the type folder and the id', found,
    ['folder.create', 'folder.grant', 'folder.update', 'folder.delete'].map((action) => [[action, 'folder', true]]));

  viewer ??= await signedIn(VIEWER);
  developer = await signedIn(DEVELOPER);
  for (const [who, s, user] of [['viewer', viewer, VIEWER], ['developer', developer, DEVELOPER]]) {
    const since = await mark();
    const a = await send(s, 'GET', '/api/audit-log?limit=1');
    check(`the ${who}: 403 with the fixed body`, [a.status, a.text], [403, '{"error":"Not allowed for your role"}']);
    check('  ... and one refused record, the entry GET /api/audit-log and the role',
      (await poll(user, since, ofAction('refused'))).map((r) => [r.object_id, r.detail]), [['GET /api/audit-log', { role: who }]]);
  }
}

async function queryLogNames() {
  section('User names in the query log (GET /api/query-log as the Developer, user 6)');
  const rowsWhere = async (pick) => {
    const a = await send(developer, 'GET', '/api/query-log?limit=1000');
    if (a.status !== 200 || !Array.isArray(a.json)) throw new Error(`GET /api/query-log answered ${a.status}`);
    return a.json.filter(pick);
  };
  {
    const s = await signedIn(EXPLORER);
    const callerId = `apitest-audit-${randomUUID().slice(0, 8)}`;
    const path = `/cubejs-api/v1/load?query=${encodeURIComponent(JSON.stringify(QUERY))}`;
    const load = await fetch(BASE + path, { headers: { cookie: s.jar.header('/cubejs-api/v1/load'), 'x-request-id': callerId }, signal: AbortSignal.timeout(60_000) });
    await load.text();
    const out = await logout(s.jar, s.csrf);
    check('the Explorer sends a query and signs out', [load.status, out.status], [200, 200]);
    const mine = (r) => (r.request_id ?? '').includes(callerId);
    const until = Date.now() + FLUSH_MS;
    let rows = await rowsWhere(mine);
    while (!rows.length && Date.now() < until) {
      await sleep(500);
      rows = await rowsWhere(mine);
    }
    check("  ... its row is in the query log, with the Explorer's subject and username, though the session is gone",
      [rows.length > 0, rows.every((r) => r.user_sub === s.sub && r.username === EXPLORER.name)], [true, true]);
  }
  queryRowSubject = await ask('qlrow');
  const rows = await rowsWhere((r) => r.user_sub === queryRowSubject);
  check('a subject with no sign-in record: its one row has the username null',
    [rows.length, rows.map((r) => ('username' in r ? r.username : 'no username field'))], [1, [null]]);
  check('  ... and the row is deleted again', await ask('qldel', queryRowSubject), '1');
  queryRowSubject = null;
}

/** Deletes every adopted object, with the Explorer's session (made anew if needed). */
async function cleanUp() {
  if (failClosedAdded) await ask('failclosed', 'drop').catch(() => {});
  if (queryRowSubject) await ask('qldel', queryRowSubject).catch(() => {});
  if (!leftovers.reports.size && !leftovers.dashboards.size && !leftovers.folders.size) return;
  const writer = explorer ?? (await signedIn(EXPLORER).catch(() => null));
  if (!writer) return;
  explorer = writer;
  for (const id of leftovers.dashboards) await send(writer, 'DELETE', `/api/dashboards/${id}`).catch(() => {});
  for (const id of leftovers.reports) await send(writer, 'DELETE', `/api/reports/${id}`).catch(() => {});
  await removeFolders(leftovers.folders, (method, path) => send(writer, method, path));
}

/** The run's records, searched for this program's secrets; and test-api.sh's own scan of them. */
async function scan() {
  section("No secret in a record: this run's records searched for its cookies, CSRF tokens and passwords");
  for (const jar of jars) for (const c of jar.cookies.values()) if (c.value.length >= 16) secrets.add(c.value);
  for (let n = 1; n <= 16; n++) {
    const p = process.env[`APITEST_PASSWORD_${n}`];
    if (p) secrets.add(p);
  }
  const text = JSON.stringify(fromBase64(await ask('auditrun')));
  const rows = (text.match(/"id":/g) ?? []).length;
  let found = 0;
  for (const v of secrets) if (text.includes(v)) found++;
  check("the run's records (there are some) hold none of this program's cookie values and CSRF tokens, nor the run's passwords (at least 20 searched for)",
    [rows > 0, secrets.size >= 20, found], [true, true, 0]);
  const [lines, secretHits, jwtHits] = (await ask('auditscan')).split(' ').map(Number);
  check("  ... nor the stack's client secret or session key, nor a JWT (test-api.sh's scan)", [lines > 0, secretHits, jwtHits], [true, 0, 0]);
}

try {
  await main();
} catch (e) {
  failed++;
  process.stderr.write(`  FAIL  the audit program stopped: ${e && e.message ? e.message.slice(0, 300) : e}\n`);
} finally {
  await cleanUp().catch(() => {});
  for (const s of [explorer, viewer, developer, admin]) {
    if (s) await logout(s.jar, s.csrf).catch(() => {});
  }
  await scan().catch((e) => {
    failed++;
    process.stderr.write(`  FAIL  the scan stopped: ${e && e.message ? e.message.slice(0, 200) : e}\n`);
  });
}
process.stdout.write(`@done ${passed} ${failed}\n`);
process.exit(0);
