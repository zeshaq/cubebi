// The audit log (plan 1.7 package 1, task 1.7.1, ADR 0032), step 7 of the plan: run by scripts/test-api.sh as a coprocess
// after the roles, never by `node --test` (the name does not end in .test.mjs). It signs in as two apitest-user-… users
// that test-api.sh created for this run (user 12, a Viewer, and user 13, an Explorer) and reads public.audit_log only
// through test-api.sh's operations, one line "@ask <operation> <arguments>" at a time: "auditmax", "audit <user> <mark>",
// "auditnew <mark>", "auditrun", "auditscan", "appendonly <update|delete|truncate>", "failclosed <add|drop>" and "hash"
// (the content hash). The answers are compared here and never printed: a result line holds a label and, on a failure,
// counts, booleans or fixed codes only.
//
// - No unauthenticated record: twenty callbacks without a cookie, with a made-up code and state, and the requests
//   verify.sh sends without a session (GET /api/me, POST /api/auth/logout, GET /api/charts), write no record at all.
// - Sign-in and sign-out: a sign-in writes one sign-in record for that subject; a sign-out writes one sign-out record.
// - Content: creating, changing and deleting a chart writes the three records with the chart's id; a tile's records
//   (add, update, remove) and a reorder carry the dashboard's id; deletes carry the number of tiles they removed; a
//   delete of something already gone writes nothing.
// - Refusals: a Viewer's refused POST /api/charts writes one refused record with the entry's name and the role;
//   repeating it at once writes no second one. A Viewer's refused GET /cubejs-api/v1/sql and GET
//   /cubejs-api/v1/meta?extended each write one, named "cube sql" and "cube meta"; an unmatched Cube path (404) writes
//   none. Records written after the answer are polled for, at most 5 seconds.
// - Fail closed (a copy, or CI): with a CHECK (false) NOT VALID constraint on audit_log, POST /api/charts answers 500 and
//   the content hash is unchanged; the constraint is then dropped (and test-api.sh drops it on every exit path).
// - Append-only: UPDATE, DELETE and TRUNCATE (WHERE false, inside a transaction that is rolled back, as bi_app) each
//   fail with the trigger's own text.
// - No secret in a record: every record of this run (since test-api.sh started) is read back and searched here for this
//   program's cookie values (the app's and Keycloak's), CSRF tokens and the run's user passwords; test-api.sh searches
//   the same records for the stack's client secret, session key and a JWT shape.
// The cleanup deletes the apitest- objects this program made; it never deletes an audit row (append-only holds in tests
// too). The last line on stdout is "@done <passed> <failed>".
import readline from 'node:readline';
import { BASE, QUERY, browse, Jar, logout, me, signIn, testUser, uniqueName } from './lib.mjs';

const ORIGIN = new URL(BASE).origin;
const VIEWER = testUser(12);
const EXPLORER = testUser(13);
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
  return { jar, csrf: m.body.csrfToken };
}

// Objects to delete at the end (charts and dashboards this program made, or a refused POST wrongly accepted).
const leftovers = { charts: new Set(), dashboards: new Set() };
const adopt = (kind, a) => { if (a.status >= 200 && a.status < 300 && Number.isInteger(a.json?.id)) leftovers[kind].add(a.json.id); };

// ---- The program -----------------------------------------------------------------------------------------------------------
let explorer = null;
let viewer = null;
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
    for (const [method, path] of [['GET', '/api/me'], ['POST', '/api/auth/logout'], ['GET', '/api/charts'], ['POST', '/api/charts']]) {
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
    const c = await send(explorer, 'POST', '/api/charts', { name: uniqueName('audit-chart'), query: QUERY });
    adopt('charts', c);
    const d = await send(explorer, 'POST', '/api/dashboards', { name: uniqueName('audit-dashboard') });
    adopt('dashboards', d);
    check('POST /api/charts and POST /api/dashboards answer 201', [c.status, d.status], [201, 201]);
    const chartId = c.json?.id;
    const dashId = d.json?.id;
    const put = await send(explorer, 'PUT', `/api/charts/${chartId}`, { name: c.json?.name, query: QUERY, viz: { type: 'bar' } });
    const item = await send(explorer, 'POST', `/api/dashboards/${dashId}/items`, { chart_id: chartId });
    const itemId = item.json?.id;
    const width = await send(explorer, 'PUT', `/api/dashboards/${dashId}/items/${itemId}`, { width: 2 });
    const order = await send(explorer, 'PUT', `/api/dashboards/${dashId}/order`, { itemIds: [itemId] });
    const remove = await send(explorer, 'DELETE', `/api/dashboards/${dashId}/items/${itemId}`);
    const again = await send(explorer, 'POST', `/api/dashboards/${dashId}/items`, { chart_id: chartId });
    const delDash = await send(explorer, 'DELETE', `/api/dashboards/${dashId}`);
    if (delDash.status === 204) leftovers.dashboards.delete(dashId);
    const delChart = await send(explorer, 'DELETE', `/api/charts/${chartId}`);
    if (delChart.status === 204) leftovers.charts.delete(chartId);
    check('the changes answer as before (200, 201, 200, 204, 204, 201, 204, 204)',
      [put.status, item.status, width.status, order.status, remove.status, again.status, delDash.status, delChart.status],
      [200, 201, 200, 204, 204, 201, 204, 204]);
    const rows = await recordsOf(EXPLORER, before);
    const s = (r) => [r.action, r.outcome, r.object_type, r.object_id, r.detail];
    const C = String(chartId);
    const D = String(dashId);
    check('the records, in order: each action with its object type, id and detail (ids compared, not printed)',
      rows.map(s).map((x) => [x[0], x[1], x[2], x[2] === 'chart' && x[3] === C ? 'chart' : x[2] === 'dashboard' && x[3] === D ? 'dashboard' : x[2] === 'dashboard_item' && x[3] === String(itemId) ? 'item' : x[2] === 'dashboard_item' && x[3] === String(again.json?.id) ? 'item2' : 'other',
        x[4].dashboard_id === undefined ? x[4] : { ...x[4], dashboard_id: x[4].dashboard_id === dashId ? 'dashboard' : 'other' }]),
      [
        ['chart.create', 'ok', 'chart', 'chart', {}],
        ['dashboard.create', 'ok', 'dashboard', 'dashboard', {}],
        ['chart.update', 'ok', 'chart', 'chart', {}],
        ['dashboard.item.add', 'ok', 'dashboard_item', 'item', { dashboard_id: 'dashboard' }],
        ['dashboard.item.update', 'ok', 'dashboard_item', 'item', { dashboard_id: 'dashboard' }],
        ['dashboard.order', 'ok', 'dashboard', 'dashboard', { dashboard_id: 'dashboard' }],
        ['dashboard.item.remove', 'ok', 'dashboard_item', 'item', { dashboard_id: 'dashboard' }],
        ['dashboard.item.add', 'ok', 'dashboard_item', 'item2', { dashboard_id: 'dashboard' }],
        ['dashboard.delete', 'ok', 'dashboard', 'dashboard', { cascaded_items: 1 }],
        ['chart.delete', 'ok', 'chart', 'chart', { cascaded_items: 0 }],
      ]);
    const m2 = await mark();
    const gone = await send(explorer, 'DELETE', `/api/charts/${chartId}`);
    const goneDash = await send(explorer, 'DELETE', `/api/dashboards/${dashId}`);
    const goneChange = await send(explorer, 'PUT', `/api/charts/${chartId}`, { name: uniqueName('audit-gone'), query: QUERY });
    check('a delete of what is already gone stays 204 and a change of it 404, and none writes a record',
      [gone.status, goneDash.status, goneChange.status, (await recordsOf(EXPLORER, m2)).length], [204, 204, 404, 0]);
    // A chart deleted with a tile on a dashboard counts the tile it removed.
    const c3 = await send(explorer, 'POST', '/api/charts', { name: uniqueName('audit-chart'), query: QUERY });
    adopt('charts', c3);
    const d3 = await send(explorer, 'POST', '/api/dashboards', { name: uniqueName('audit-dashboard') });
    adopt('dashboards', d3);
    await send(explorer, 'POST', `/api/dashboards/${d3.json?.id}/items`, { chart_id: c3.json?.id });
    await send(explorer, 'POST', `/api/dashboards/${d3.json?.id}/items`, { chart_id: c3.json?.id });
    const m3 = await mark();
    const del3 = await send(explorer, 'DELETE', `/api/charts/${c3.json?.id}`);
    if (del3.status === 204) leftovers.charts.delete(c3.json?.id);
    check('a chart deleted with two tiles: chart.delete carries cascaded_items 2',
      (await recordsOf(EXPLORER, m3)).map((r) => [r.action, r.detail]), [['chart.delete', { cascaded_items: 2 }]]);
  }

  section('Refusals by role (the Viewer, user 12): one record per session and entry within 60 s, the entry named');
  viewer = await signedIn(VIEWER);
  {
    const before = await mark();
    const name = uniqueName('audit-refused');
    const first = await send(viewer, 'POST', '/api/charts', { name, query: QUERY });
    adopt('charts', first);
    check("a Viewer's POST /api/charts is refused (403)", first.status, 403);
    const recs = await poll(VIEWER, before, ofAction('refused', (r) => r.object_id === 'POST /api/charts'));
    check('  ... one refused record: outcome refused, type route, the entry POST /api/charts, the role viewer',
      recs.map((r) => [r.outcome, r.object_type, r.object_id, r.detail]), [['refused', 'route', 'POST /api/charts', { role: 'viewer' }]]);
    const second = await send(viewer, 'POST', '/api/charts', { name, query: QUERY });
    adopt('charts', second);
    await sleep(1_500);
    check('repeating it at once is refused again and writes no second record',
      [second.status, (await recordsOf(VIEWER, before)).filter((r) => r.action === 'refused' && r.object_id === 'POST /api/charts').length], [403, 1]);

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

  section('Fail closed: a change whose record cannot be written does not happen (a copy, or CI)');
  {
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
      const a = await send(explorer, 'POST', '/api/charts', { name: uniqueName('audit-fail-closed'), query: QUERY });
      adopt('charts', a);
      const d = await send(explorer, 'POST', '/api/dashboards', { name: uniqueName('audit-fail-closed') });
      adopt('dashboards', d);
      // Compared as booleans: a wrongly accepted change's body (the saved row) is never printed.
      const fixed = '{"error":"Internal error"}';
      check('POST /api/charts and POST /api/dashboards answer 500 with the fixed body',
        [a.status, a.text === fixed, d.status, d.text === fixed], [500, true, 500, true]);
      check('  ... and the content hash is unchanged (nothing was saved)', (await ask('hash')) === before, true);
      check('the constraint is dropped again', await ask('failclosed', 'drop'), '0');
      failClosedAdded = false;
    }
  }

  section('Append-only: UPDATE, DELETE and TRUNCATE fail with the trigger text (WHERE false, rolled back, as bi_app)');
  for (const statement of ['update', 'delete', 'truncate']) {
    check(`${statement.toUpperCase()}: the trigger's own error`, await ask('appendonly', statement), 'append-only');
  }
}

/** Deletes every adopted object, with the Explorer's session (made anew if needed). */
async function cleanUp() {
  if (failClosedAdded) await ask('failclosed', 'drop').catch(() => {});
  if (!leftovers.charts.size && !leftovers.dashboards.size) return;
  const writer = explorer ?? (await signedIn(EXPLORER).catch(() => null));
  if (!writer) return;
  explorer = writer;
  for (const id of leftovers.dashboards) await send(writer, 'DELETE', `/api/dashboards/${id}`).catch(() => {});
  for (const id of leftovers.charts) await send(writer, 'DELETE', `/api/charts/${id}`).catch(() => {});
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
  for (const s of [explorer, viewer]) {
    if (s) await logout(s.jar, s.csrf).catch(() => {});
  }
  await scan().catch((e) => {
    failed++;
    process.stderr.write(`  FAIL  the scan stopped: ${e && e.message ? e.message.slice(0, 200) : e}\n`);
  });
}
process.stdout.write(`@done ${passed} ${failed}\n`);
process.exit(0);
