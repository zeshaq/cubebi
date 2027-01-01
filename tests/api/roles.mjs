// The built-in roles and the permission matrix (plan 1.5 package 1, task 1.5.1, ADR 0031): every entry of the permission
// table (platform/src/permissions.ts; since plan 1.4 package 8 the two view-as entries among them, an admin's: a start
// with a valid context and its stop) and every Cube entry, as each of five apitest-user-… identities that
// scripts/test-api.sh creates for this run (users 12 to 16: viewer, explorer, developer, admin, and one with no role, a
// Viewer by D-1.5-a). Run by scripts/test-api.sh as a coprocess after the matrix, never by `node --test` (the name does not
// end in .test.mjs). What needs psql or kcadm.sh is asked of test-api.sh, one line "@ask <operation> <arguments>" at a
// time: "hash" (the content hash, which this program compares and never prints; test-api.sh prints the hash only before
// and after all the tests, never the answers to this program), "setback <id_hash> <seconds>" (a session's last check set
// back, so its next request checks with Keycloak), "role <user> <role|none>" (the user's realm role replaced),
// "direct <request>" (one request to the platform's own port from inside <prefix>-platform; status and body only),
// "adminevents <user>" (realm cubebi's admin events on that user's realm role mappings, plan 1.7 package 3: per event
// an id, the operation type, whether the administrator of master made it, and the key names; never a value) and
// "scope <role> <route>" (plan 1.4 package 7: one request of a fixed list straight to Cube, with a token signed with the
// stack's own secret for a made-up apitest-scope-<role> subject; status, served and Cube's error text only).
//
// - An allowed request must not be 401, 403, 404 or 5xx (every body here is well formed, so no 400 is expected either).
// - A refused request must be exactly 403, no-store, with the body {"error":"Not allowed for your role"}; its unsafe
//   methods carry the CSRF token and the app's Origin, so that a 403 can only be the gate's, and every refused write
//   sends a well-formed body. A refused write that was wrongly accepted is adopted and deleted.
// - The refusals change no content: the content hash is the same before and after them.
// - Reads of one object use an apitest- report and dashboard (with one tile) made by the Explorer user and deleted again,
//   also on failure; allowed writes make and delete objects of their own. The report is in an apitest- folder of the
//   Explorer's (plan 1.6 package 2); both are open to everyone, as all new content is (plan 1.6 package 3), so every other writer files into it and changes it too.
// - Unmatched and encoded requests, as the Viewer and the Explorer, through the proxy and on the platform's own port,
//   are never forwarded: each gets its exact answer (403 where the decoded path is listed above the role, 404 with
//   today's body where nothing matches). The Developer's encoded cubesql%2Fparams is answered as the plain spelling.
// - Semantic SQL is a Developer's (D-1.5-f): cubesql's EXPLAIN of a statement cubesql pushes down, which shows the
//   generated SQL, is refused for the Explorer and answered for the Developer.
// - Role changes, both ways: the user with no role is given explorer, and the developer's role is removed; after a set
//   back and one request (the session check), each new state holds (and Semantic SQL stays refused to both). Each is
//   first shown in its old state.
// - Cube's API scopes per role (plan 1.4 package 7, ADR 0034), through "scope": for each of the four roles, no role and
//   the unknown role owner, every scoped route is served or refused with "API scope is missing: <scope>" as the table
//   of cube/cube.js gives it; the cancel route answers all six alike; a plain cubesql statement, one Cube pushes down and
//   an EXPLAIN each get their fixed outcome per role.
// - Keycloak's admin events (plan 1.7 package 3, realm script 0006, ADR 0032): each of those two role changes leaves
//   exactly one new admin event on the user's realm role mappings (counted before and after the "role" operation), a
//   CREATE for the grant and a DELETE for the removal, made by the administrator of master (its user id), and every
//   event on that path has exactly the key names spike question 2 found (no representation: details are off, D-1.7-g).
// Results go to stderr (PASS or FAIL per case); the last line on stdout is "@done <passed> <failed>". Nothing is written
// but apitest- objects (deleted again), query-log rows, and the audit rows (plan 1.7 package 1) its test users' sign-ins,
// sign-outs, content changes and refusals by role leave, which are never deleted (the log is append-only); cookies,
// CSRF tokens and passwords are never printed.
import { createHash, randomUUID } from 'node:crypto';
import readline from 'node:readline';
import { REFUSALS } from './access-lib.mjs';
import { BASE, QUERY, logout, logoutEverywhere, me, removeFolders, signIn, testUser, uniqueName } from './lib.mjs';

const ORIGIN = new URL(BASE).origin;
const REFUSAL = '{"error":"Not allowed for your role"}';
const NOT_FOUND = '{"error":"Not found"}';
const ORDER = ['viewer', 'explorer', 'developer', 'admin'];

// The identities: who, the realm user (scripts/test-api.sh), and the role GET /api/me must name.
const IDS = [
  { who: 'viewer', user: 12, role: 'viewer' },
  { who: 'explorer', user: 13, role: 'explorer' },
  { who: 'developer', user: 14, role: 'developer' },
  { who: 'admin', user: 15, role: 'admin' },
  { who: 'none', user: 16, role: 'viewer' },
];
// Each permission's lowest role (D-1.5-b; cube.semantic-sql by D-1.5-f), as platform/src/permissions.ts writes it.
const LOWEST = {
  'signed-in': 'viewer', 'content.read': 'viewer', 'cube.query': 'viewer', 'cube.meta': 'viewer', 'cube.cancel': 'viewer',
  'content.download': 'explorer',
  'content.write': 'explorer',
  'cube.semantic-sql': 'developer', 'cube.sql': 'developer', 'cube.meta-extended': 'developer', 'query-log.read': 'developer',
  admin: 'admin',
};
const holds = (role, permission) => ORDER.indexOf(role) >= ORDER.indexOf(LOWEST[permission]);
// The key names of an admin event of Keycloak 26.8.2 with details off (spike question 2 of plan 1.7 package 3), at the
// top level and in authDetails. A representation (details on) or any other new field fails the check.
const ADMIN_EVENT_KEYS = ['authDetails', 'id', 'operationType', 'realmId', 'resourcePath', 'resourceType', 'time'];
const ADMIN_EVENT_AUTH_KEYS = ['clientId', 'ipAddress', 'realmId', 'userId'];
const permissionsOf = (role) => Object.keys(LOWEST).filter((p) => holds(role, p)).sort();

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
/** One request through the proxy in a session: cookie, CSRF token and Origin always; a JSON body when given. */
async function send(s, method, path, body) {
  const headers = { origin: ORIGIN, 'x-csrf-token': s.csrf, cookie: s.jar.header(new URL(BASE + path).pathname) };
  const init = { method, headers, signal: AbortSignal.timeout(60_000), redirect: 'manual' };
  if (body !== undefined) {
    headers['content-type'] = 'application/json';
    init.body = JSON.stringify(body);
  }
  const res = await fetch(BASE + path, init);
  const text = method === 'HEAD' ? '' : await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* cubesql answers with lines of JSON */ }
  return { status: res.status, text, json, cacheControl: res.headers.get('cache-control') };
}

/** The same request on the platform's own port, from inside <prefix>-platform (test-api.sh's direct): status and body. */
async function direct(s, method, path, body) {
  const headers = { origin: ORIGIN, 'x-csrf-token': s.csrf, cookie: s.jar.header(new URL(BASE + path).pathname) };
  if (body !== undefined) headers['content-type'] = 'application/json';
  const encoded = Buffer.from(JSON.stringify({ method, path, headers, body: body === undefined ? undefined : JSON.stringify(body) })).toString('base64');
  const answer = JSON.parse(await ask('direct', encoded));
  return { status: answer.status, text: answer.body };
}

const hashOf = (jar) => createHash('sha256').update(jar.get('cubebi_session') ?? '').digest('hex');

/** Realm cubebi's admin events on the user's realm role mappings, as test-api.sh's "adminevents" summarises them. */
async function adminEvents(user) {
  const a = JSON.parse(Buffer.from(await ask('adminevents', user), 'base64').toString('utf8'));
  if (!Array.isArray(a?.events)) throw new Error('adminevents: not a list of events');
  return a.events;
}
/** The admin events a role change left: exactly one new one, of the operation, by the administrator, with the keys. */
function adminEventChecks(label, before, after, operation) {
  const seen = new Set(before.map((e) => e.id));
  const added = after.filter((e) => !seen.has(e.id));
  check(`${label}: exactly one new admin event on the user's realm role mappings, ${operation} (${before.length} before, ${after.length} after)`,
    [after.length - before.length, added.map((e) => e.operation)], [1, [operation]]);
  check(`${label}:   ... made by the administrator of master (its user id), on exactly that resource path`,
    added.map((e) => [e.byAdministrator, e.exactPath]), [[true, true]]);
  check(`${label}:   ... every admin event on that path has exactly the key names of spike question 2 (no representation)`,
    after.filter((e) => JSON.stringify(e.keys) !== JSON.stringify(ADMIN_EVENT_KEYS) || JSON.stringify(e.authKeys) !== JSON.stringify(ADMIN_EVENT_AUTH_KEYS)).length, 0);
}

/** An allowed answer: not 401, 403, 404 or 5xx (and never the role refusal's body). */
function allowed(label, a) {
  ok(label, ![401, 403, 404].includes(a.status) && a.status < 500 && a.text !== REFUSAL, `HTTP ${a.status} ${a.text.slice(0, 120)}`);
}
/** A refusal by role through the proxy: 403, no-store, the fixed body (a HEAD answer: status and no-store only). */
function refused(label, a, method) {
  check(label, [a.status, a.cacheControl, method === 'HEAD' ? '' : a.text], [403, 'no-store', method === 'HEAD' ? '' : REFUSAL]);
}

// ---- The cells -------------------------------------------------------------------------------------------------------------
const Q = JSON.stringify(QUERY);
const SQL = 'SELECT channel, MEASURE(revenue) FROM sales GROUP BY 1';
const PARAMS_SQL = 'SELECT channel, MEASURE(revenue) FROM sales WHERE channel = :ch GROUP BY 1';
const FILTERED = "SELECT channel, MEASURE(revenue) FROM sales WHERE channel = 'web' GROUP BY 1";
// A statement cubesql pushes down as SQL (a function on a member): its EXPLAIN holds the generated SQL (ADR 0031, D-1.5-f).
const EXPLAIN_SQL = 'EXPLAIN SELECT UPPER(city) AS c, MEASURE(revenue) FROM sales GROUP BY 1';
const META_QUERIES = ['?extended', '?extended[]=1', '?extended%5B%5D=1', '?extended[a]=1', '?x=1&extended', '?%65xtended'];

/** The Cube entries (each listed path of CUBE_PATHS, with a valid query, so that a forwarded request answers 200). */
const cubeCells = () => [
  ['GET', `/cubejs-api/v1/load?query=${encodeURIComponent(Q)}`, 'cube.query'],
  ['POST', '/cubejs-api/v1/load', 'cube.query', { query: QUERY }],
  ['GET', '/cubejs-api/v1/meta', 'cube.meta'],
  ['GET', '/cubejs-api/v1/meta?extended', 'cube.meta-extended'],
  ['POST', '/cubejs-api/v1/cubesql', 'cube.semantic-sql', { query: SQL }],
  ['POST', '/cubejs-api/v1/cubesql/params', 'cube.semantic-sql', { query: PARAMS_SQL }],
  ['POST', '/cubejs-api/v1/convert-query', 'cube.semantic-sql', { input: 'sql', output: 'rest', query: SQL }],
  ['GET', `/cubejs-api/v1/sql-filters?query=${encodeURIComponent(FILTERED)}`, 'cube.semantic-sql'],
  ['GET', `/cubejs-api/v1/sql?query=${encodeURIComponent(Q)}`, 'cube.sql'],
  ['POST', '/cubejs-api/v1/dry-run', 'cube.sql', { query: QUERY }],
  ['DELETE', `/cubejs-api/v1/running-query/apitest-roles-${randomUUID().slice(0, 8)}`, 'cube.cancel'],
];

/** The reads of the table, on the fixture's report and dashboard. */
const readCells = (fx) => [
  ['GET', '/api/me', 'signed-in'], ['HEAD', '/api/me', 'signed-in'],
  ['GET', '/api/reports', 'content.read'], ['HEAD', '/api/reports', 'content.read'],
  ['GET', `/api/reports/${fx.report.id}`, 'content.read'], ['HEAD', `/api/reports/${fx.report.id}`, 'content.read'],
  ['GET', '/api/folders', 'content.read'], ['HEAD', '/api/folders', 'content.read'],
  ['GET', '/api/dashboards', 'content.read'], ['HEAD', '/api/dashboards', 'content.read'],
  ['GET', `/api/dashboards/${fx.dashboard.id}`, 'content.read'], ['HEAD', `/api/dashboards/${fx.dashboard.id}`, 'content.read'],
  ['GET', '/api/query-performance', 'query-log.read'], ['HEAD', '/api/query-performance', 'query-log.read'],
  ['GET', '/api/query-log?limit=1', 'query-log.read'], ['HEAD', '/api/query-log?limit=1', 'query-log.read'],
  ['GET', '/api/audit-log?limit=1', 'admin'], ['HEAD', '/api/audit-log?limit=1', 'admin'],
  ['GET', '/api/admin/jobs', 'admin'], ['HEAD', '/api/admin/jobs', 'admin'],
  ['GET', '/api/admin/model-drafts/sales', 'admin'], ['HEAD', '/api/admin/model-drafts/sales', 'admin'],
  ['GET', `/api/reports/${fx.report.id}/delivery`, 'content.read'], ['HEAD', `/api/reports/${fx.report.id}/delivery`, 'content.read'],
  ['GET', `/api/dashboards/${fx.dashboard.id}/delivery`, 'content.read'], ['HEAD', `/api/dashboards/${fx.dashboard.id}/delivery`, 'content.read'],
  ['GET', '/api/admin/usage', 'admin'], ['HEAD', '/api/admin/usage', 'admin'],
  ['GET', '/api/admin/ai/usage', 'admin'], ['HEAD', '/api/admin/ai/usage', 'admin'],
  ['GET', '/api/admin/ai', 'admin'], ['HEAD', '/api/admin/ai', 'admin'],
];

/**
 * The two view-as entries (plan 1.4 package 8): the start with a well-formed context, then its stop. Sent last, so that
 * an admin's context (started and stopped here) never applies to another cell.
 */
const viewAsCells = () => [
  ['POST', '/api/admin/view-as', 'admin', { role: 'viewer', groups: [], country: null }],
  ['DELETE', '/api/admin/view-as', 'admin'],
];

/** The writes of the table, refused: aimed at the fixture with well-formed bodies (a change would move the hash). */
const refusedWrites = (fx) => [
  ['POST', '/api/reports', { name: uniqueName('roles-refused'), everyone: 'full', query: QUERY }],
  ['PUT', `/api/reports/${fx.report.id}`, { query_kind: 'json', name: `${fx.report.name}-changed`, query: QUERY, viz: { type: 'bar' } }],
  ['PUT', `/api/reports/${fx.report.id}`, { folder_id: null }],
  ['DELETE', `/api/reports/${fx.report.id}`],
  ['POST', '/api/folders', { name: uniqueName('roles-refused'), everyone: 'full' }],
  ['PUT', `/api/folders/${fx.folder.id}`, { name: `${fx.folder.name}-changed`, parent_id: null }],
  ['DELETE', `/api/folders/${fx.empty.id}`],
  ['POST', '/api/dashboards', { name: uniqueName('roles-refused'), everyone: 'full' }],
  ['PUT', `/api/dashboards/${fx.dashboard.id}`, { name: `${fx.dashboard.name}-changed`, date_range: 'last 7 days' }],
  ['PUT', `/api/dashboards/${fx.dashboard.id}`, { folder_id: fx.folder.id }],
  ['DELETE', `/api/dashboards/${fx.dashboard.id}`],
  ['POST', `/api/dashboards/${fx.dashboard.id}/items`, { report_id: fx.report.id, width: 2 }],
  ['PUT', `/api/dashboards/${fx.dashboard.id}/items/${fx.item.id}`, { width: 2 }],
  ['DELETE', `/api/dashboards/${fx.dashboard.id}/items/${fx.item.id}`],
  ['PUT', `/api/dashboards/${fx.dashboard.id}/order`, { itemIds: [fx.item.id] }],
];

// Objects a refused POST created although it should not have, and objects of the allowed writes: deleted at the end.
const leftovers = { reports: new Set(), dashboards: new Set(), folders: new Set() };
const adopt = (kind, a) => { if (a.status >= 200 && a.status < 300 && Number.isInteger(a.json?.id)) leftovers[kind].add(a.json.id); };

/** The writes of the table, allowed: on objects this identity makes and deletes itself. */
async function allowedWrites(id, s) {
  const tag = `${id.who}: content.write`;
  const c = await send(s, 'POST', '/api/reports', { name: uniqueName(`roles-${id.who}`), everyone: 'full', query: QUERY });
  adopt('reports', c);
  allowed(`${tag}: POST /api/reports`, c);
  const d = await send(s, 'POST', '/api/dashboards', { name: uniqueName(`roles-${id.who}`), everyone: 'full' });
  adopt('dashboards', d);
  allowed(`${tag}: POST /api/dashboards`, d);
  if (!Number.isInteger(c.json?.id) || !Number.isInteger(d.json?.id)) {
    ok(`${tag}: the rest of the writes (no report or dashboard to write to)`, false, 'skipped');
    return;
  }
  const report = c.json;
  const dash = d.json;
  allowed(`${tag}: PUT /api/reports/:id`, await send(s, 'PUT', `/api/reports/${report.id}`, { query_kind: 'json', name: report.name, query: QUERY, viz: { type: 'bar' } }));
  allowed(`${tag}: PUT /api/dashboards/:id`, await send(s, 'PUT', `/api/dashboards/${dash.id}`, { name: dash.name, date_range: 'last 7 days' }));
  // Folders: one inside the Explorer's, what the identity made filed in the Explorer's own, which it also renames (and back).
  const theirs = fixture.folder;
  const f = await send(s, 'POST', '/api/folders', { name: uniqueName(`roles-${id.who}`), parent_id: theirs.id });
  adopt('folders', f);
  check(`${tag}: POST /api/folders (inside the Explorer's): 201, in it`, [f.status, f.json?.parent_id], [201, theirs.id]);
  const filedReport = await send(s, 'PUT', `/api/reports/${report.id}`, { folder_id: theirs.id });
  check(`${tag}: PUT /api/reports/:id (folder_id only, the Explorer's folder): 200, in it`, [filedReport.status, filedReport.json?.folder_id], [200, theirs.id]);
  const filedDash = await send(s, 'PUT', `/api/dashboards/${dash.id}`, { folder_id: theirs.id });
  check(`${tag}: PUT /api/dashboards/:id (folder_id only, the Explorer's folder): 200, in it`, [filedDash.status, filedDash.json?.folder_id], [200, theirs.id]);
  const renamed = await send(s, 'PUT', `/api/folders/${theirs.id}`, { name: `${theirs.name}-${id.who}` });
  check(`${tag}: PUT /api/folders/:id (the Explorer's folder): 200, renamed`, [renamed.status, renamed.json?.name], [200, `${theirs.name}-${id.who}`]);
  check(`${tag}:   ... which stays the Explorer's`, renamed.json?.owner_sub === theirs.owner_sub, true);
  await send(s, 'PUT', `/api/folders/${theirs.id}`, { name: theirs.name });
  const delFolder = await send(s, 'DELETE', `/api/folders/${f.json?.id}`);
  check(`${tag}: DELETE /api/folders/:id: 204`, delFolder.status, 204);
  if (delFolder.status === 204) leftovers.folders.delete(f.json?.id);
  const item = await send(s, 'POST', `/api/dashboards/${dash.id}/items`, { report_id: report.id, width: 1 });
  allowed(`${tag}: POST /api/dashboards/:id/items`, item);
  const itemId = item.json?.id;
  allowed(`${tag}: PUT /api/dashboards/:id/items/:itemId`, await send(s, 'PUT', `/api/dashboards/${dash.id}/items/${itemId}`, { width: 2 }));
  allowed(`${tag}: PUT /api/dashboards/:id/order`, await send(s, 'PUT', `/api/dashboards/${dash.id}/order`, { itemIds: [itemId] }));
  allowed(`${tag}: DELETE /api/dashboards/:id/items/:itemId`, await send(s, 'DELETE', `/api/dashboards/${dash.id}/items/${itemId}`));
  const delDash = await send(s, 'DELETE', `/api/dashboards/${dash.id}`);
  allowed(`${tag}: DELETE /api/dashboards/:id`, delDash);
  if (delDash.status === 204) leftovers.dashboards.delete(dash.id);
  const delReport = await send(s, 'DELETE', `/api/reports/${report.id}`);
  allowed(`${tag}: DELETE /api/reports/:id`, delReport);
  if (delReport.status === 204) leftovers.reports.delete(report.id);
}

// ---- The program -----------------------------------------------------------------------------------------------------------
const sessions = new Map(); // who -> { jar, csrf }
let fixture = null; // { report, dashboard, item, folder (the report is in it), empty (a folder with nothing in it) }

async function signedIn(user) {
  const { jar } = await signIn(testUser(user));
  const m = await me(jar);
  if (m.status !== 200 || typeof m.body?.csrfToken !== 'string') throw new Error(`user ${user}: GET /api/me answered ${m.status}`);
  return { jar, csrf: m.body.csrfToken, me: m.body };
}

// All five identities use the same existing objects. Never print a directory answer, even on failure.
async function directoryChecks() {
  section('The directory is read-only and available only to the effective Admin');
  const admin = sessions.get('admin');
  const people = '/api/admin/people';
  const groups = '/api/admin/groups';
  const personPath = `${people}/${admin.me.sub}`;
  const list = await send(admin, 'GET', `${groups}?limit=100`);
  const finance = list.json?.rows?.find((g) => g.name === 'finance');
  check('the group list contains finance', [list.status, !!finance], [200, true]);
  const groupPath = `${groups}/${finance?.id ?? randomUUID()}`;
  const keys = (object) => Object.keys(object ?? {}).sort().join(' ');
  for (const identity of IDS) {
    const s = sessions.get(identity.who);
    for (const [name, path] of [['people', people], ['groups', groups], ['person', personPath], ['group', groupPath]]) {
      for (const method of ['GET', 'HEAD']) {
        const response = await send(s, method, path);
        const label = `${identity.who}: ${method} directory ${name}`;
        if (identity.role !== 'admin') {
          check(label, [response.status, response.cacheControl, response.text === (method === 'HEAD' ? '' : REFUSAL)],
            [403, 'no-store', true]);
          continue;
        }
        check(label, [response.status, response.cacheControl], [200, 'no-store']);
        if (method === 'HEAD' || response.status !== 200) continue;
        const data = response.json;
        if (name === 'person') {
          check('person detail only exposes allowed fields', keys(data),
            'consoleUrl country effective email enabled groups groupsTruncated id name roles username');
          check('the selected admin has the expected effective access',
            [data?.id === admin.me.sub, data?.effective?.role, data?.effective?.country === 'Germany', data?.effective?.countryFrom,
              data?.effective?.finance, data?.effective?.allCountries], [true, 'admin', true, 'person', false, false]);
        } else if (name === 'group') {
          check('group detail only exposes allowed fields', keys(data),
            'consoleUrl country id members name path roles subgroups subgroupsTruncated truncated');
          check('finance includes members with only the allowed fields',
            data?.members?.some((r) => keys(r) === 'country email enabled id name username'), true);
        } else {
          check('the list only exposes rows and a paging flag', keys(data), 'rows truncated');
          check('the list excludes service accounts and exposes only the allowed fields',
            data?.rows?.every((r) => name === 'groups' ? keys(r) === 'id name path'
              : keys(r) === 'country email enabled id name username' && !r.username.startsWith('service-account-')), true);
        }
      }
    }
  }
  const search = await send(admin, 'GET', `${people}?q=${encodeURIComponent(admin.me.username)}`);
  check('search by the full sign-in name finds the signed-in admin', [search.status, search.json?.rows?.[0]?.id === admin.me.sub], [200, true]);
  const first = await send(admin, 'GET', `${people}?limit=2`);
  const second = await send(admin, 'GET', `${people}?limit=2&first=2`);
  check('two pages have distinct people and more rows remain', [first.json?.truncated, second.json?.truncated,
    new Set([...(first.json?.rows ?? []), ...(second.json?.rows ?? [])].map((r) => r.id)).size], [true, true, 4]);
  for (const [path, expected] of [[people + '?q=a&q=b', 400], [groups + '?limit=1.5', 400], [people + '/invalid', 404],
    [groups + '/' + randomUUID(), 404]]) {
    check('directory refuses invalid input or an unknown object', (await send(admin, 'GET', path)).status, expected);
  }
}

async function main() {
  section('The five identities sign in once; GET /api/me names the effective role and its permissions');
  for (const id of IDS) {
    const s = await signedIn(id.user);
    sessions.set(id.who, s);
    check(`${id.who}: role, roles and permissions`, [s.me.role, s.me.roles, s.me.permissions],
      [id.role, id.who === 'none' ? [] : [id.who], permissionsOf(id.role)]);
  }

  await directoryChecks();

  // The fixture: a report and a dashboard with one tile, made by the Explorer.
  const ex = sessions.get('explorer');
  const report = await send(ex, 'POST', '/api/reports', { name: uniqueName('roles-report'), everyone: 'full', query: QUERY, viz: { type: 'bar' } });
  adopt('reports', report);
  const dashboard = await send(ex, 'POST', '/api/dashboards', { name: uniqueName('roles-dashboard'), everyone: 'full' });
  adopt('dashboards', dashboard);
  if (report.status !== 201 || dashboard.status !== 201) throw new Error(`the Explorer could not make the fixture (${report.status}, ${dashboard.status})`);
  const item = await send(ex, 'POST', `/api/dashboards/${dashboard.json.id}/items`, { report_id: report.json.id });
  if (item.status !== 201) throw new Error(`the Explorer could not add the fixture's tile (${item.status})`);
  const folder = await send(ex, 'POST', '/api/folders', { name: uniqueName('roles-folder'), everyone: 'full' });
  adopt('folders', folder);
  const empty = await send(ex, 'POST', '/api/folders', { name: uniqueName('roles-empty'), everyone: 'full' });
  adopt('folders', empty);
  const filed = await send(ex, 'PUT', `/api/reports/${report.json.id}`, { folder_id: folder.json?.id });
  if (folder.status !== 201 || empty.status !== 201 || filed.status !== 200) throw new Error(`the Explorer could not make the fixture's folders (${folder.status}, ${empty.status}, ${filed.status})`);
  fixture = { report: report.json, dashboard: dashboard.json, item: item.json, folder: folder.json, empty: empty.json };

  section('Refusals: every cell above the role is 403 with the fixed body and no-store, and changes no content');
  const before = await ask('hash');
  for (const id of IDS) {
    const s = sessions.get(id.who);
    for (const [method, path, permission, body] of [...readCells(fixture), ...cubeCells(), ...viewAsCells()]) {
      if (holds(id.role, permission)) continue;
      const a = await send(s, method, path, body);
      // A refused start that was wrongly accepted is stopped again, so that no context outlives this cell.
      if (method === 'POST' && path === '/api/admin/view-as' && a.status === 201) await send(s, 'DELETE', path).catch(() => {});
      refused(`${id.who}: ${method} ${path.split('?')[0]}${path.includes('?') ? '?…' : ''} (${permission})`, a, method);
    }
    if (!holds(id.role, 'content.write')) {
      for (const [method, path, body] of refusedWrites(fixture)) {
        const a = await send(s, method, path, body);
        if (method === 'POST' && path === '/api/reports') adopt('reports', a);
        if (method === 'POST' && path === '/api/dashboards') adopt('dashboards', a);
        if (method === 'POST' && path === '/api/folders') adopt('folders', a);
        refused(`${id.who}: ${method} ${path.replace(/\/\d+/g, '/:id')} (content.write)`, a, method);
      }
    }
  }

  section('Unmatched and encoded requests, as the Viewer and the Explorer, through the proxy and on the platform port');
  for (const who of ['viewer', 'explorer']) {
    const s = sessions.get(who);
    const role = who;
    // [method, path, body, the decoded path's permission (null: nothing matches, 404)]
    const cases = [
      ['GET', `/cubejs-api/v1/%73ql?query=${encodeURIComponent(Q)}`, undefined, 'cube.sql'],
      ['POST', '/cubejs-api/v1/dry%2Drun', { query: QUERY }, 'cube.sql'],
      ['POST', '/cubejs-api/v1/cubesql%2Fparams', { query: PARAMS_SQL }, 'cube.semantic-sql'],
      ['HEAD', '/api/query-log', undefined, 'query-log.read'],
      ['PATCH', '/cubejs-api/v1/sql', { query: QUERY }, 'cube.sql'],
      ['GET', `/api/apitest-unknown-${randomUUID().slice(0, 8)}`, undefined, null],
      ['POST', `/api/apitest-unknown-${randomUUID().slice(0, 8)}`, { name: uniqueName('unknown') }, null],
      ['GET', '/cubejs-api/v1/%6Deta?extended', undefined, 'cube.meta-extended'],
      ...META_QUERIES.map((q) => ['GET', `/cubejs-api/v1/meta${q}`, undefined, 'cube.meta-extended']),
    ];
    for (const [method, path, body, permission] of cases) {
      const label = `${who}: ${method} ${path.length > 60 ? `${path.slice(0, 60)}…` : path}`;
      const viaProxy = await send(s, method, path, body);
      const onPort = await direct(s, method, path, body);
      if (permission === null) {
        check(`${label}: 404 with today's body, through the proxy and on the platform port`,
          [viaProxy.status, viaProxy.text, onPort.status, onPort.text], [404, NOT_FOUND, 404, NOT_FOUND]);
      } else if (!holds(role, permission)) {
        const body403 = method === 'HEAD' ? '' : REFUSAL;
        check(`${label}: 403 (${permission}), no-store through the proxy, the same on the platform port`,
          [viaProxy.status, viaProxy.cacheControl, viaProxy.text, onPort.status, onPort.text], [403, 'no-store', body403, 403, body403]);
      } else {
        // Every case above is listed above the Viewer and the Explorer (D-1.5-f moved cubesql%2Fparams's permission to
        // the Developer); an allowed one here is a mistake of this table, not a pass.
        ok(`${label}: a case the ${who} holds (${permission})`, false, 'no case of this list may be allowed for this role');
      }
    }
  }
  {
    // The Developer's encoded cubesql%2Fparams: answered as the plain spelling is, through the proxy and on the port.
    const dev = sessions.get('developer');
    const plainParams = await send(dev, 'POST', '/cubejs-api/v1/cubesql/params', { query: PARAMS_SQL });
    const path = '/cubejs-api/v1/cubesql%2Fparams';
    const viaProxy = await send(dev, 'POST', path, { query: PARAMS_SQL });
    const onPort = await direct(dev, 'POST', path, { query: PARAMS_SQL });
    allowed('developer: POST /cubejs-api/v1/cubesql/params (the plain spelling, cube.semantic-sql)', plainParams);
    check(`developer: POST ${path}: answered as the plain spelling (cube.semantic-sql), through the proxy and on the platform port`,
      [viaProxy.status, viaProxy.text, onPort.status, onPort.text], [plainParams.status, plainParams.text, plainParams.status, plainParams.text]);
  }

  section("cubesql's EXPLAIN of a pushed-down statement (the generated SQL): the Explorer refused, the Developer answered (D-1.5-f)");
  for (const who of ['viewer', 'none', 'explorer']) {
    refused(`${who}: POST /cubejs-api/v1/cubesql (EXPLAIN, cube.semantic-sql)`, await send(sessions.get(who), 'POST', '/cubejs-api/v1/cubesql', { query: EXPLAIN_SQL }), 'POST');
  }
  for (const who of ['developer', 'admin']) {
    const a = await send(sessions.get(who), 'POST', '/cubejs-api/v1/cubesql', { query: EXPLAIN_SQL });
    allowed(`${who}: POST /cubejs-api/v1/cubesql (EXPLAIN, cube.semantic-sql)`, a);
    let schema = null;
    try { schema = JSON.parse(a.text.split('\n')[0]).schema ?? null; } catch { /* not cubesql's lines */ }
    check(`${who}:   ... answered 200 with cubesql's schema line (no error)`, [a.status, Array.isArray(schema)], [200, true]);
  }
  const after = await ask('hash');
  check('the refusals changed no content (the content hash, taken by test-api.sh, is the same before and after)', after === before, true);

  section('Allowed: every cell the role holds reaches its handler (never 401, 403, 404 or 5xx)');
  for (const id of IDS) {
    const s = sessions.get(id.who);
    for (const [method, path, permission, body] of [...readCells(fixture), ...cubeCells(), ...viewAsCells()]) {
      if (!holds(id.role, permission)) continue;
      allowed(`${id.who}: ${method} ${path.split('?')[0]}${path.includes('?') ? '?…' : ''} (${permission})`, await send(s, method, path, body));
    }
    if (holds(id.role, 'content.write')) await allowedWrites(id, s);
  }
  section("The Developer's meta with a query string answers 200, every spelling");
  for (const q of META_QUERIES) {
    check(`developer: GET /cubejs-api/v1/meta${q}`, (await send(sessions.get('developer'), 'GET', `/cubejs-api/v1/meta${q}`)).status, 200);
  }

  await scopeChecks();

  section('POST /api/auth/logout (signed-in): every role, in a second session of its own');
  for (const id of IDS) {
    const second = await signedIn(id.user);
    const out = await logout(second.jar, second.csrf);
    allowed(`${id.who}: POST /api/auth/logout (signed-in)`, { status: out.status, text: out.body });
    check(`${id.who}:   ... the first session is still signed in`, (await me(sessions.get(id.who).jar)).status, 200);
  }

  section('A role raised: the user with no role is given explorer');
  {
    const s = sessions.get('none');
    const user = testUser(16).name;
    const old = await send(s, 'POST', '/api/reports', { name: uniqueName('roles-raise'), everyone: 'full', query: QUERY });
    adopt('reports', old);
    refused('before: POST /api/reports is 403', old, 'POST');
    const eventsBefore = await adminEvents(user);
    await ask('role', user, 'explorer');
    adminEventChecks('admin events of the grant', eventsBefore, await adminEvents(user), 'CREATE');
    await ask('setback', hashOf(s.jar), 61);
    const m = await me(s.jar);
    check('after the set back, one request (the session check): GET /api/me names explorer', [m.status, m.body?.role], [200, 'explorer']);
    const now = await send(s, 'POST', '/api/reports', { name: uniqueName('roles-raise'), everyone: 'full', query: QUERY });
    adopt('reports', now);
    check('after: POST /api/reports is 201', now.status, 201);
    refused('after: POST cubesql is still 403 (cube.semantic-sql is a Developer\'s, D-1.5-f)',
      await send(s, 'POST', '/cubejs-api/v1/cubesql', { query: SQL }), 'POST');
  }

  section("A role lowered: the developer's role is removed");
  {
    const s = sessions.get('developer');
    const user = testUser(14).name;
    check('before: GET /api/query-log is 200', (await send(s, 'GET', '/api/query-log?limit=1')).status, 200);
    allowed('before: POST cubesql is answered', await send(s, 'POST', '/cubejs-api/v1/cubesql', { query: SQL }));
    const eventsBefore = await adminEvents(user);
    await ask('role', user, 'none');
    adminEventChecks('admin events of the removal', eventsBefore, await adminEvents(user), 'DELETE');
    await ask('setback', hashOf(s.jar), 61);
    const m = await me(s.jar);
    check('after the set back, one request (the session check): GET /api/me names viewer', [m.status, m.body?.role, m.body?.roles], [200, 'viewer', []]);
    refused('after: GET /api/query-log is 403', await send(s, 'GET', '/api/query-log?limit=1'), 'GET');
    refused('after: GET meta?extended is 403', await send(s, 'GET', '/cubejs-api/v1/meta?extended'), 'GET');
    refused('after: POST cubesql is 403', await send(s, 'POST', '/cubejs-api/v1/cubesql', { query: SQL }), 'POST');
  }
}

// ---- Cube's API scopes per role (plan 1.4 package 7, task 1.4.5, ADR 0034) ------------------------------------------------
// Straight to Cube through test-api.sh's "scope <role> <route>" operation: a token signed with the copy's own secret for
// a made-up apitest-scope-<role> subject, with the role in cubebi.role (none: no claim; owner: an unknown name). This
// proves cube/cube.js's table end to end with the real secret; that the platform signs the session's own role is proved
// by the platform's unit tests (test/cubeProxy.test.ts), not here.
const SCOPE_ROLES = ['viewer', 'explorer', 'developer', 'admin', 'none', 'owner'];
// The table of step 2 of the plan, and the scopes each route asserts, in Cube's order (step 1, fact a).
const SCOPES_OF = {
  viewer: ['meta', 'data'], explorer: ['meta', 'data'], developer: ['meta', 'data', 'sql'], admin: ['meta', 'data', 'sql'],
  none: [], owner: [],
};
const ROUTE_SCOPES = {
  load: ['data'], meta: ['meta'], sql: ['sql'], 'convert-query': ['sql'], 'sql-filters': ['sql', 'meta'],
  graphql: ['graphql'], jobs: ['jobs'],
};
const SCOPE_REFUSAL = (scope) => `API scope is missing: ${scope}`;
async function scope(role, route) {
  const a = JSON.parse(Buffer.from(await ask('scope', role, route), 'base64').toString('utf8'));
  if (typeof a?.status !== 'number') throw new Error(`scope ${role} ${route}: ${String(a?.error ?? 'no answer').slice(0, 200)}`);
  return a;
}
async function scopeChecks() {
  section("Cube's API scopes per role, straight to Cube with the copy's own secret (plan 1.4 package 7): served, or 403 with the scope refusal");
  for (const role of SCOPE_ROLES) {
    for (const [route, needs] of Object.entries(ROUTE_SCOPES)) {
      const missing = needs.find((n) => !SCOPES_OF[role].includes(n));
      const a = await scope(role, route);
      if (missing === undefined) check(`${role}: ${route} is served (200, no error)`, [a.status, a.served, a.error], [200, true, null]);
      else check(`${role}: ${route} is refused: 403, ${SCOPE_REFUSAL(missing)}`, [a.status, a.served, a.error], [403, false, SCOPE_REFUSAL(missing)]);
    }
  }
  section('The cancel route asserts no scope: it answers every role alike');
  const cancel = [];
  for (const role of SCOPE_ROLES) cancel.push([role, await scope(role, 'cancel')]);
  const first = JSON.stringify(cancel[0][1]);
  for (const [role, a] of cancel) {
    ok(`${role}: DELETE running-query/<made-up id> answers as viewer's does (${a.status}), never a scope refusal`,
      JSON.stringify(a) === first && !String(a.error ?? '').includes('API scope is missing'), JSON.stringify(a).slice(0, 200));
  }
  section('cubesql: a plain statement, one Cube pushes down (names no member), and the EXPLAIN of a pushed-down statement');
  for (const role of SCOPE_ROLES) {
    const plain = await scope(role, 'cubesql-plain');
    const pushed = await scope(role, 'cubesql-pushdown');
    if (SCOPES_OF[role].length === 0) {
      check(`${role}: cubesql, plain: 403, ${SCOPE_REFUSAL('data')}`, [plain.status, plain.served, plain.error], [403, false, SCOPE_REFUSAL('data')]);
      check(`${role}: cubesql, pushed down: 403, ${SCOPE_REFUSAL('data')}`, [pushed.status, pushed.served, pushed.error], [403, false, SCOPE_REFUSAL('data')]);
      continue;
    }
    check(`${role}: cubesql, plain: served (200, a schema line, no error line)`, [plain.status, plain.served, plain.error], [200, true, null]);
    if (SCOPES_OF[role].includes('sql')) {
      // Past the scope, the query hook refuses the statement (it names no member of the view).
      check(`${role}: cubesql, pushed down: 200, an error line with the query hook's refusal (names no member)`,
        [pushed.status, pushed.served, String(pushed.error ?? '').includes(REFUSALS.memberless)], [200, false, true]);
    } else {
      // Cube asserts the sql scope before the access policies and the query hook run (step 1, fact e).
      check(`${role}: cubesql, pushed down: 200, an error line with ${SCOPE_REFUSAL('sql')}`,
        [pushed.status, pushed.served, String(pushed.error ?? '').includes(SCOPE_REFUSAL('sql'))], [200, false, true]);
    }
  }
  // EXPLAIN of a statement Cube pushes down (the one sent through the platform above), as recorded in ADR 0034.
  const explainViewer = await scope('viewer', 'cubesql-explain');
  check(`viewer: cubesql EXPLAIN of a pushed-down statement: 200, an error line with ${SCOPE_REFUSAL('sql')}`,
    [explainViewer.status, explainViewer.served, String(explainViewer.error ?? '').includes(SCOPE_REFUSAL('sql'))], [200, false, true]);
  const explainDeveloper = await scope('developer', 'cubesql-explain');
  check('developer: cubesql EXPLAIN of a pushed-down statement: served (200, a schema line, no error line)',
    [explainDeveloper.status, explainDeveloper.served, explainDeveloper.error], [200, true, null]);
}

/** Deletes the fixture and every adopted object, with whichever session still writes. */
async function cleanUp() {
  const writer = ['admin', 'explorer'].map((w) => sessions.get(w)).find(Boolean);
  if (!writer) return;
  if (fixture) leftovers.dashboards.add(fixture.dashboard.id);
  if (fixture) leftovers.reports.add(fixture.report.id);
  for (const id of leftovers.dashboards) await send(writer, 'DELETE', `/api/dashboards/${id}`).catch(() => {});
  for (const id of leftovers.reports) await send(writer, 'DELETE', `/api/reports/${id}`).catch(() => {});
  await removeFolders(leftovers.folders, (method, path) => send(writer, method, path));
}

try {
  await main();
} catch (e) {
  failed++;
  process.stderr.write(`  FAIL  the role program stopped: ${e && e.message ? e.message.slice(0, 300) : e}\n`);
} finally {
  await cleanUp().catch(() => {});
  // POST /api/auth/logout-everywhere (signed-in), as every role: the last request of each session.
  for (const id of IDS) {
    const s = sessions.get(id.who);
    if (!s) continue;
    sessions.delete(id.who);
    const out = await logoutEverywhere(s.jar, s.csrf).catch(() => null);
    if (out) allowed(`${id.who}: POST /api/auth/logout-everywhere (signed-in)`, { status: out.status, text: out.body });
    else ok(`${id.who}: POST /api/auth/logout-everywhere (signed-in)`, false, 'no answer');
  }
}
process.stdout.write(`@done ${passed} ${failed}\n`);
process.exit(0);
