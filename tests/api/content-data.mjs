// Access proofs (plan 1.6 package 6, task 1.6.5, ADR 0030): sharing a dashboard with a user gives them the
// dashboard, not more data. Run by scripts/test-api.sh as a coprocess, never by `node --test`. User 8
// (all-countries, finance, country A) owns a dashboard of eight tiles: seven JSON reports over both views and
// one Semantic SQL report. Users 5, 6, 7, 9, 10 and 11 run the eight queries with no grant, then with the
// dashboard and its reports shared at full by name, through user 11's group, through a folder and with
// everyone (user 6 also at view and edit), then again after the grant is removed. Every answer is judged
// against the copy's database (asked as "@ask truth <name>") by the judges of access-lib.mjs, and compared
// with that user's own answer before the grant: a grant may change what the person can open, never the rows.
// Users 9 and 10 (no country) get the dashboard and no value. The dashboard alone, a save and a move, a
// Viewer and a view-as context are proved the same way. The program asks scripts/test-api.sh only for
// "truth" and "hash". Results go to stderr; the last line on stdout is "@done <passed> <failed>".
import { isDeepStrictEqual } from 'node:util';
import readline from 'node:readline';
import { A, B, MASKED, cubeViaProxy, judgeNoValue, judgeRows, sameAnswer } from './access-lib.mjs';
import { BASE, logout, me, removeFolders, signIn, testUser, uniqueName } from './lib.mjs';

const ORIGIN = new URL(BASE).origin;
const GROUP = process.env.APITEST_GROUP || '';

// ---- The coprocess protocol -------------------------------------------------------------------------------------------
const replies = readline.createInterface({ input: process.stdin })[Symbol.asyncIterator]();
let chain = Promise.resolve();
function ask(...args) {
  const p = chain.then(async () => {
    process.stdout.write(`@ask ${args.join(' ')}\n`);
    const { value, done } = await replies.next();
    if (done) throw new Error('scripts/test-api.sh stopped answering');
    if (!value.startsWith('ok ')) throw new Error(`@ask ${args[0]}: ${value.slice(0, 200)}`);
    return value.slice(3);
  });
  chain = p.catch(() => {});
  return p;
}
const decode = (b64) => Buffer.from(b64, 'base64').toString('utf8');

let passed = 0;
let failed = 0;
function check(label, got, want) {
  const g = JSON.stringify(got);
  const w = JSON.stringify(want);
  if (g === w) { passed++; process.stderr.write(`  PASS  ${label}\n`); }
  else { failed++; process.stderr.write(`  FAIL  ${label} (wanted ${w}, got ${g})\n`); }
}
function checkProblems(label, problems) {
  if (!problems.length) { passed++; process.stderr.write(`  PASS  ${label}\n`); return; }
  failed++;
  process.stderr.write(`  FAIL  ${label}\n`);
  for (const p of problems.slice(0, 12)) process.stderr.write(`          ${p}\n`);
  if (problems.length > 12) process.stderr.write(`          ... and ${problems.length - 12} more\n`);
}
const section = (s) => process.stderr.write(`${s}\n`);

// ---- Requests ------------------------------------------------------------------------------------------------------------
async function send(s, method, path, body) {
  const headers = { origin: ORIGIN, cookie: s.jar.header(new URL(BASE + path).pathname), 'x-csrf-token': s.csrf };
  const init = { method, headers, signal: AbortSignal.timeout(60_000), redirect: 'manual' };
  if (body !== undefined) { headers['content-type'] = 'application/json'; init.body = JSON.stringify(body); }
  const res = await fetch(BASE + path, init);
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* empty */ }
  return { status: res.status, text, json };
}
const sessions = [];
async function signedIn(n) {
  const user = testUser(n);
  const { jar } = await signIn(user);
  const m = await me(jar);
  if (m.status !== 200 || typeof m.body?.csrfToken !== 'string') throw new Error(`GET /api/me answered ${m.status} (user ${n})`);
  const s = { user, jar, csrf: m.body.csrfToken, sub: m.body.sub };
  sessions.push(s);
  return s;
}
// ---- The database's side (as in access-matrix.mjs) ------------------------------------------------------------------------
const T = {};
const inScope = (scope, country) => scope.type === 'all' || (scope.type === 'one' && country === scope.country);
const num = (v) => (v === null || v === undefined ? 0 : Number(v));
const SALES_SUM = ['revenue', 'units', 'line_count', 'cost'];
const ORDERS_SUM = ['count', 'completed_count', 'returned_count', 'customers_count'];
function grouped(name, scope, dims, sums, filter = () => true) {
  const g = new Map();
  for (const r of T[name]) {
    if (!inScope(scope, r.country) || !filter(r)) continue;
    const k = JSON.stringify(dims.map((d) => r[d]));
    let x = g.get(k);
    if (!x) { x = Object.fromEntries(dims.map((d) => [d, r[d]])); for (const m of sums) x[m] = 0; g.set(k, x); }
    for (const m of sums) x[m] += num(r[m]);
  }
  return [...g.values()];
}
const salesRows = (name, scope, dims, filter) =>
  grouped(name, scope, dims, SALES_SUM, filter).map((x) => ({ ...x, gross_profit: x.revenue - x.cost, gross_margin: x.revenue === 0 ? null : (100 * (x.revenue - x.cost)) / x.revenue }));
const ordersRows = (scope, dims, filter) =>
  grouped('orders', scope, dims, ORDERS_SUM, filter).map((x) => ({ ...x, return_rate: x.count === 0 ? null : (100 * x.returned_count) / x.count }));

// ---- Identities: scope by country and groups, masking by finance (ADR 0030) ------------------------------------------------
const one = (country) => ({ type: 'one', country });
const ALL = { type: 'all' };
const NONE = { type: 'none' };
const PEOPLE = {
  5: { scope: one(A), masked: false },
  6: { scope: one(A), masked: true },
  7: { scope: ALL, masked: true },
  8: { scope: ALL, masked: false },
  9: { scope: NONE, masked: true },
  10: { scope: NONE, masked: true },
  11: { scope: one(A), masked: true },
  12: { scope: one(A), masked: true },
};
const CONTEXT = PEOPLE[6]; // Developer, country A, no finance

// ---- The eight tiles -------------------------------------------------------------------------------------------------------
const M = ['revenue', 'units', 'line_count', 'cost', 'gross_profit', 'gross_margin'];
const S_DEC = { revenue: 0.05, cost: 0.05, gross_profit: 0.05, gross_margin: 0.01 };
const O_M = ['count', 'completed_count', 'returned_count', 'customers_count', 'return_rate'];
const v = (view, ms) => ms.map((m) => `${view}.${m}`);
const SQL_TEXT = 'SELECT channel, MEASURE(revenue) AS revenue, MEASURE(cost) AS cost FROM sales GROUP BY 1';

function judgeFor(want, { dims, int, exact = [], decimals, served, grouped: isGrouped = true }) {
  return (id) => (r) => {
    if (id.scope.type === 'none' || !want.length) {
      const errors = judgeNoValue(r, { allowNullRows: !isGrouped, allowZero: !isGrouped, served });
      if (!isGrouped && r.rows?.length !== 1) errors.push('expected a single total');
      return errors;
    }
    const masked = id.masked ? MASKED.filter((m) => m in (decimals || {})) : [];
    return judgeRows(r, { rows: want, dims, int, exact, decimals, masked, served });
  };
}
const SD = ['country', 'category', 'brand', 'channel', 'segment'];
const OD = ['country', 'city', 'status', 'channel', 'segment'];
const TILES = [
  { key: 'sales-country', kind: 'json', query: { measures: v('sales', M), dimensions: ['sales.country'] },
    judge: (id) => judgeFor(salesRows('sales-served', id.scope, ['country']), { dims: ['country'], int: 'line_count', exact: ['units', 'line_count'], decimals: S_DEC, served: true })(id) },
  { key: 'sales-total', kind: 'json', query: { measures: v('sales', M) },
    judge: (id) => judgeFor(salesRows('sales-served', id.scope, []), { dims: [], int: 'line_count', exact: ['units', 'line_count'], decimals: S_DEC, served: true, grouped: false })(id) },
  { key: 'sales-channel', kind: 'json', query: { measures: v('sales', ['revenue', 'line_count', 'cost', 'gross_profit', 'gross_margin']), dimensions: ['sales.channel'] },
    judge: (id) => judgeFor(salesRows('sales-served', id.scope, ['channel']), { dims: ['channel'], int: 'line_count', exact: ['line_count'], decimals: S_DEC, served: true })(id) },
  { key: 'orders-grouped', kind: 'json', query: { measures: v('orders_overview', O_M), dimensions: v('orders_overview', OD) },
    judge: (id) => judgeFor(ordersRows(id.scope, OD), { dims: OD, int: 'count', exact: ['count', 'completed_count', 'returned_count', 'customers_count'], decimals: { return_rate: 0.01 }, served: false })(id) },
  { key: 'orders-total', kind: 'json', query: { measures: v('orders_overview', ['count', 'completed_count', 'returned_count', 'return_rate']) },
    judge: (id) => judgeFor(ordersRows(id.scope, []), { dims: [], int: 'count', exact: ['count', 'completed_count', 'returned_count'], decimals: { return_rate: 0.01 }, served: false, grouped: false })(id) },
  { key: 'sales-served', kind: 'json', query: { measures: v('sales', M), dimensions: v('sales', SD) },
    judge: (id) => judgeFor(salesRows('sales-served', id.scope, SD), { dims: SD, int: 'line_count', exact: ['units', 'line_count'], decimals: S_DEC, served: true })(id) },
  { key: 'sales-filter-b', kind: 'json', query: { measures: v('sales', ['revenue', 'line_count', 'cost', 'gross_profit', 'gross_margin']), dimensions: ['sales.country'], filters: [{ member: 'sales.country', operator: 'equals', values: [B] }] },
    judge: (id) => judgeFor(salesRows('sales-served', id.scope, ['country'], (r) => r.country === B), { dims: ['country'], int: 'line_count', exact: ['line_count'], decimals: S_DEC, served: true })(id) },
  { key: 'sql-channel', kind: 'sql', query: { sql: SQL_TEXT },
    judge: (id) => judgeFor(salesRows('sales-served', id.scope, ['channel']), { dims: ['channel'], decimals: { revenue: 0.05, cost: 0.05 }, served: true })(id) },
];
const runStored = (s, tile) => cubeViaProxy(s, tile.kind === 'sql' ? 'cubesql' : 'load', tile.kind === 'sql' ? tile.query.sql : JSON.stringify(tile.query));
const runReturned = (s, report) => report.query_kind === 'sql'
  ? cubeViaProxy(s, 'cubesql', report.query.sql)
  : cubeViaProxy(s, 'load', JSON.stringify(report.query));

// ---- Content: owner 8 builds it, grants go through the API ------------------------------------------------------------------
let owner; let sessionsByUser = {};
const madeReports = []; const madeDashboards = []; const madeFolders = [];
const PATH = { report: '/api/reports', dashboard: '/api/dashboards', folder: '/api/folders' };
async function makeReport(tile) {
  const body = tile.kind === 'sql'
    ? { name: uniqueName('cd-report'), query_kind: 'sql', query: tile.query }
    : { name: uniqueName('cd-report'), query: tile.query };
  const a = await send(owner, 'POST', PATH.report, body);
  if (a.status !== 201) throw new Error(`making a ${tile.key} report answered ${a.status}: ${a.text}`);
  madeReports.push(a.json.id);
  return { kind: 'report', id: a.json.id, name: a.json.name, tile };
}
async function makeDashboard() {
  const a = await send(owner, 'POST', PATH.dashboard, { name: uniqueName('cd-dashboard') });
  if (a.status !== 201) throw new Error(`making a dashboard answered ${a.status}`);
  madeDashboards.push(a.json.id);
  return { kind: 'dashboard', id: a.json.id, name: a.json.name };
}
async function makeFolder() {
  const a = await send(owner, 'POST', PATH.folder, { name: uniqueName('cd-folder') });
  if (a.status !== 201) throw new Error(`making a folder answered ${a.status}`);
  madeFolders.push(a.json.id);
  return { kind: 'folder', id: a.json.id, name: a.json.name };
}
async function addTiles(dashboard, reports) {
  for (const r of reports) {
    const a = await send(owner, 'POST', `${PATH.dashboard}/${dashboard.id}/items`, { report_id: r.id });
    if (a.status !== 201) throw new Error(`adding tile ${r.tile.key} answered ${a.status}`);
  }
}
const grantBody = (p, level) => p === 'everyone'
  ? { principal_type: 'everyone', principal: null, level }
  : typeof p === 'string'
    ? { principal_type: 'group', principal: p, level }
    : { principal_type: 'user', principal: p.sub, level };
async function setGrant(o, p, level) {
  const a = await send(owner, 'PUT', `${PATH[o.kind]}/${o.id}/grants`, grantBody(p, level));
  if (a.status !== 200) throw new Error(`granting ${level} on ${o.kind} ${o.id} answered ${a.status}: ${a.text}`);
}
const grantAll = async (dashboard, reports, p, level) => { await setGrant(dashboard, p, level); for (const r of reports) await setGrant(r, p, level); };
const moveTo = async (o, folderId) => {
  const a = await send(owner, 'PUT', `${PATH[o.kind]}/${o.id}`, { folder_id: folderId });
  if (a.status !== 200) throw new Error(`moving ${o.kind} ${o.id} answered ${a.status}`);
};

// ---- Running queries and judging --------------------------------------------------------------------------------------------
const ids = [5, 6, 7, 9, 10, 11];
const baseline = new Map();
let dashboard;
let reports;

async function denied(s, board, label) {
  const response = await send(s, 'GET', PATH.dashboard + '/' + board.id);
  check(label + ' cannot open dashboard', [response.status, response.json?.error], [403, 'Not allowed for this content']);
}

// Use the stored queries when access is refused and the returned report queries while the dashboard is open.
async function exercise(n, label, access = null, { board = dashboard, manual = false } = {}) {
  const s = sessionsByUser[n];
  const identity = n === 17 ? CONTEXT : PEOPLE[n];
  const title = 'user ' + n + ' ' + label;
  const issues = [];
  const answers = [];
  let items;
  if (access) {
    const { status, json } = await send(s, 'GET', PATH.dashboard + '/' + board.id);
    items = json?.items;
    check(title + ' dashboard, access and report order',
      [status, json?.access, items?.map((item) => item.report?.id)], [200, access, reports.map((r) => r.id)]);
    if (!Array.isArray(items) || items.length !== TILES.length) return;
  } else if (!manual) await denied(s, board, title);

  for (const [index, tile] of TILES.entries()) {
    const report = items?.[index].report;
    if (items) {
      if (!report || report.query_kind !== tile.kind) { issues.push(tile.key + ' missing or wrong kind'); continue; }
      if (n === 12 && tile.kind === 'sql') {
        check('viewer receives no SQL text', report.query === null, true);
        continue;
      }
      if (!isDeepStrictEqual(report.query, tile.query)) { issues.push(tile.key + ' stored query changed'); continue; }
    }
    const result = report ? await runReturned(s, report) : await runStored(s, tile);
    answers.push(result);
    const errors = tile.judge(identity)(result);
    if (baseline.has(n)) errors.push(...sameAnswer(result, baseline.get(n)[index]));
    for (const error of errors) issues.push(tile.key + ': ' + error);
  }
  checkProblems(title + ' queries match the database and any prior answers', issues);
  if (!baseline.has(n)) baseline.set(n, answers);
}

async function share(label, recipients, principal, level = 'full', folder = null) {
  const change = (value) => folder ? setGrant(folder, principal, value) : grantAll(dashboard, reports, principal, value);
  await change(level);
  for (const n of recipients) await exercise(n, label, level);
  await change(null);
  for (const n of recipients) await exercise(n, 'after revoking ' + label);
}

async function scenarios() {
  for (const n of ids) await exercise(n, 'before any grant');
  for (const n of ids) await share('personal full', [n], sessionsByUser[n]);
  for (const level of ['view', 'edit']) await share('personal ' + level, [6], sessionsByUser[6], level);
  await share('through group', [11], GROUP);
  await share('with everyone', ids, 'everyone');

  const folder = await makeFolder();
  for (const object of [dashboard, ...reports]) await moveTo(object, folder.id);
  for (const n of ids) await share('inherited from folder', [n], sessionsByUser[n], 'full', folder);

  const recipient = sessionsByUser[6];
  await setGrant(dashboard, recipient, 'full');
  const alone = await send(recipient, 'GET', PATH.dashboard + '/' + dashboard.id);
  const leaked = reports.some((r) => alone.text.includes(r.name)) || /"query"|sales\.|orders_overview\.|SELECT channel/.test(alone.text);
  check('dashboard alone has eight hidden reports, no report names or queries', [
    alone.status, alone.json?.items?.map((item) => item.report), leaked,
  ], [200, Array(8).fill(null), false]);
  await exercise(6, 'dashboard alone, queries by hand', null, { manual: true });
  await setGrant(dashboard, recipient, null);
  await denied(recipient, dashboard, 'after revoking dashboard alone');

  await grantAll(dashboard, reports, recipient, 'full');
  const first = reports[0];
  const readable = await send(recipient, 'GET', PATH.report + '/' + first.id);
  const saved = await send(recipient, 'POST', PATH.report, {
    name: uniqueName('cd-copy'), query_kind: readable.json.query_kind, query: readable.json.query,
  });
  if (saved.status !== 201) throw new Error('saving a copy answered ' + saved.status);
  try {
    const copy = await send(recipient, 'GET', PATH.report + '/' + saved.json.id);
    const result = await runReturned(recipient, copy.json);
    checkProblems('recipient saves a copy and still gets their own data',
      [...first.tile.judge(PEOPLE[6])(result), ...sameAnswer(result, baseline.get(6)[0])]);
  } finally {
    await send(recipient, 'DELETE', PATH.report + '/' + saved.json.id);
  }
  await moveTo(first, (await makeFolder()).id);
  await exercise(6, 'after moving one report', 'full');
  await grantAll(dashboard, reports, recipient, null);
  await denied(recipient, dashboard, 'after revoking moved content');

  const viewer = sessionsByUser[12];
  await grantAll(dashboard, reports, viewer, 'full');
  await exercise(12, 'viewer capped at view', 'view');
  await grantAll(dashboard, reports, viewer, null);
  await denied(viewer, dashboard, 'viewer after revoking');

  const admin = sessionsByUser[17];
  await grantAll(dashboard, reports, GROUP, 'full');
  const started = await send(admin, 'POST', '/api/admin/view-as', { role: 'developer', groups: [GROUP], country: A });
  if (started.status !== 201) throw new Error('view-as start answered ' + started.status);
  try {
    await exercise(17, 'view-as country A while signed in from country B', 'full');
  } finally {
    const stop = await send(admin, 'DELETE', '/api/admin/view-as');
    check('view-as stopped', stop.status, 204);
  }
  await grantAll(dashboard, reports, GROUP, null);

  await exercise(8, 'owner without restrictions', 'full');
  const [rows, total] = baseline.get(8);
  check('owner rows fail the country check for user 6', TILES[0].judge(PEOPLE[6])(rows).some((e) => e.includes('outside')), true);
  check('owner total fails the mask check for user 6', TILES[1].judge(PEOPLE[6])(total).some((e) => e.includes('masked')), true);
}

let startHash = null;
async function main() {
  if (!/^apitest-group-[0-9a-f]{8}$/.test(GROUP)) throw new Error('APITEST_GROUP is not set; run through ./scripts/test-api.sh');
  for (const name of ['sales-served', 'orders']) T[name] = JSON.parse(decode(await ask('truth', name)));
  for (const name of Object.keys(T)) {
    if (!Array.isArray(T[name]) || !T[name].some((r) => r.country === A) || !T[name].some((r) => r.country === B)) {
      throw new Error(`the database's side ${name} has no rows of country A and B`);
    }
  }
  startHash = await ask('hash');
  for (const n of [8, ...ids, 12, 17]) sessionsByUser[n] = await signedIn(n);
  owner = sessionsByUser[8];
  section('The fixture: user 8 builds eight reports and a dashboard, all private');
  reports = [];
  for (const tile of TILES) reports.push(await makeReport(tile));
  dashboard = await makeDashboard();
  await addTiles(dashboard, reports);
  check('truth is non-empty for every user expected to see rows', [5, 6, 7, 8, 11, 12].map((n) => salesRows('sales-served', PEOPLE[n].scope, ['country']).length > 0), Array(6).fill(true));

  await scenarios();
}

try {
  await main();
} catch (e) {
  failed++;
  process.stderr.write(`  FAIL  the content-data program stopped: ${e && e.message ? e.message.slice(0, 300) : e}\n`);
} finally {
  // Best-effort cleanup as the owner (still signed in if main got that far); folders last, innermost first.
  if (owner) {
    for (const id of madeDashboards) await send(owner, 'DELETE', `${PATH.dashboard}/${id}`).catch(() => {});
    for (const id of madeReports) await send(owner, 'DELETE', `${PATH.report}/${id}`).catch(() => {});
    await removeFolders(madeFolders, (method, path) => send(owner, method, path)).catch(() => {});
    if (startHash !== null) check('everything is deleted again: the content hash is the one of the start', (await ask('hash').catch(() => 'no hash')) === startHash, true);
  }
  for (const s of sessions) await logout(s.jar, s.csrf).catch(() => {});
}
process.stdout.write(`@done ${passed} ${failed}\n`);
process.exit(0);
