// Content permissions (plan 1.6 package 3, task 1.6.3, ADR 0041): run by scripts/test-api.sh as a coprocess, never by
// `node --test` (the name does not end in .test.mjs). It signs in as six apitest-user-… users that test-api.sh created for
// this run: 6 (a Developer), 11 (a Developer in the run's made-up group), 12 (a Viewer), 13 (an Explorer), 15 (an Admin) and 17 (the
// test admin of "view as"). Grant changes normally go through the API; for fixtures requiring an impossible state: test-api.sh is asked, one line "@ask
// <operation> <arguments>" at a time, for "grant <report|dashboard|folder> <id> <user, group or everyone> <view|edit|full|none>"
// and "disown <report|dashboard> <id>" (no recorded owner), both only on an object named apitest-…; and for "hash" (the content
// hash, grants included), "auditmax", "audit <user> <mark>" and "failclosed <add|drop>", as the audit program does.
//
// - Every request on a report, a dashboard, its tiles and a folder, at no level, view, edit and full: allowed from the level it needs,
//   and below it 403 with the fixed body, never cached, with the content hash unchanged. The destination of a move likewise.
// - The rule cases 1 to 7 and the move cases a to h of ADR 0041, each with people it does not name, the moves before and after.
// - Lists, the tree with a hidden parent, a tile whose report is not shared, the text of Semantic SQL in every answer.
// - "View as": neither the admin's ownership and personal grants nor content of nobody's is a context's.
// - The refusals of a create, the role's refusal, a missing object, no session, no CSRF token.
// - The audit records of a create, a move and a save that also moves; and a failed record undoes a create and a move.
// Results go to stderr (PASS or FAIL per case); the last line on stdout is "@done <passed> <failed>". Everything it makes is
// deleted again by the Admin, also after a failure; its audit records stay, as every program's.
import readline from 'node:readline';
import { BASE, logout, me, QUERY, removeFolders, signIn, testUser, uniqueName } from './lib.mjs';

const ORIGIN = new URL(BASE).origin;
const GROUP = process.env.APITEST_GROUP;
const VIEW_AS = '/api/admin/view-as';
const CONTENT = [403, '{"error":"Not allowed for this content"}'];
const ROLE = [403, '{"error":"Not allowed for your role"}'];
const FULL = 'full';
const LEVELS = [null, 'view', 'edit', FULL];
const SQL = { sql: 'SELECT channel, MEASURE(revenue) AS revenue FROM sales GROUP BY 1' };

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
const mark = async () => Number(await ask('auditmax'));
const recordsOf = async (s, since) => JSON.parse(Buffer.from(await ask('audit', s.user.name, since), 'base64').toString('utf8'));

let passed = 0;
let failed = 0;
function check(label, got, want) {
  const g = JSON.stringify(got);
  const w = JSON.stringify(want);
  if (g === w) { passed++; process.stderr.write(`  PASS  ${label}\n`); }
  else { failed++; process.stderr.write(`  FAIL  ${label} (wanted ${w}, got ${g})\n`); }
}
const section = (s) => process.stderr.write(`${s}\n`);

// ---- Requests ------------------------------------------------------------------------------------------------------------
/** One request through the proxy in a session (null: without one): { status, text, json, cache }. */
async function send(s, method, path, body, { csrf = true } = {}) {
  const headers = { origin: ORIGIN };
  if (s) headers.cookie = s.jar.header(new URL(BASE + path).pathname);
  if (s && csrf) headers['x-csrf-token'] = s.csrf;
  const init = { method, headers, signal: AbortSignal.timeout(60_000), redirect: 'manual' };
  if (body !== undefined) {
    headers['content-type'] = 'application/json';
    init.body = JSON.stringify(body);
  }
  const res = await fetch(BASE + path, init);
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* empty */ }
  return { status: res.status, text, json, cache: res.headers.get('cache-control') };
}
const answer = (a) => [a.status, a.text];

const sessions = [];
async function signedIn(n) {
  const user = testUser(n);
  const { jar } = await signIn(user);
  const m = await me(jar);
  if (m.status !== 200 || typeof m.body?.csrfToken !== 'string') throw new Error(`GET /api/me answered ${m.status}`);
  const s = { user, jar, csrf: m.body.csrfToken, sub: m.body.sub };
  sessions.push(s);
  return s;
}

// ---- Content -------------------------------------------------------------------------------------------------------------
const PATH = { report: '/api/reports', dashboard: '/api/dashboards', folder: '/api/folders' };
const PLACE = { report: 'folder_id', dashboard: 'folder_id', folder: 'parent_id' };
const made = { report: new Set(), dashboard: new Set(), folder: new Set() };
const adopt = (kind, a) => { if (a.status >= 200 && a.status < 300 && Number.isInteger(a.json?.id)) made[kind].add(a.json.id); return a; };
const at = (o) => `${PATH[o.kind]}/${o.id}`;

let ana; let member; let viewer; let ben; let admin; let shower;

const grantBody = (p, level, narrow = false) => ({
  principal_type: p === 'everyone' ? 'everyone' : typeof p === 'string' ? 'group' : 'user',
  principal: p === 'everyone' ? null : typeof p === 'string' ? p : p.sub,
  level, ...(narrow ? { narrow: true } : {}),
});
const grantPath = (o) => `${at(o)}/grants`;
const changeGrant = (s, o, p, level, narrow) => send(s, 'PUT', grantPath(o), grantBody(p, level, narrow));
/** Sets one fixture grant through the API as Admin; narrowing is deliberate in these fixtures. */
async function grant(o, p, level) {
  const a = await changeGrant(admin, o, p, level, true);
  if (a.status !== 200) throw new Error(`setting a fixture grant answered ${a.status}: ${a.text}`);
}

/**
 * An object of owner's at Home or in a folder, with exactly the grants given ([[whom, level], …]): made private,
 * then placed by the Admin (nobody inherits anything at Home, so the move copies no grant), then granted.
 */
async function make(kind, owner, { into = null, grants = [], sql = false } = {}) {
  const body = { name: uniqueName(`content-${kind}`) };
  if (kind === 'report') Object.assign(body, sql ? { query_kind: 'sql', query: SQL } : { query: QUERY });
  const a = adopt(kind, await send(owner, 'POST', PATH[kind], body));
  if (a.status !== 201) throw new Error(`making a ${kind} answered ${a.status}`);
  const o = { kind, id: a.json.id, name: a.json.name };
  if (into) await place(o, into);
  for (const [p, level] of grants) await grant(o, p, level);
  return o;
}
async function place(o, into) {
  const a = await send(admin, 'PUT', at(o), { [PLACE[o.kind]]: into?.id ?? null });
  if (a.status !== 200) throw new Error(`placing a ${o.kind} answered ${a.status}`);
}
const flat = (tree) => tree.flatMap((f) => [f, ...flat(f.children)]);
/** The level a person has on an object, as the server says it; null for the refusal or an absence from the tree. */
async function level(s, o) {
  if (o.kind === 'folder') return flat((await send(s, 'GET', PATH.folder)).json).find((f) => f.id === o.id)?.access ?? null;
  const a = await send(s, 'GET', at(o));
  return a.status === 200 ? a.json.access : a.status === 403 && a.text === CONTENT[1] ? null : `answer ${a.status}`;
}
const levels = (people, o) => Promise.all(people.map((s) => level(s, o)));
const placeOf = async (o) => (o.kind === 'folder'
  ? flat((await send(admin, 'GET', PATH.folder)).json).find((f) => f.id === o.id)?.parent_id
  : (await send(admin, 'GET', at(o))).json?.folder_id);

// ---- The cases -----------------------------------------------------------------------------------------------------------
async function requestLevels() {
  section('Every request at every level (an Explorer who owns nothing here; the grant is personal)');
  const target = await make('folder', ana, { grants: [[ben, 'edit']] });
  let fx = null;
  const fixture = async () => {
    const shown = await make('report', ana, { grants: [[ben, 'view']] });
    const dashboard = await make('dashboard', ana);
    const tile = await send(ana, 'POST', `${at(dashboard)}/items`, { report_id: shown.id });
    if (tile.status !== 201) throw new Error(`adding a tile answered ${tile.status}`);
    return { report: await make('report', ana), dashboard, folder: await make('folder', ana), shown, tile: tile.json.id };
  };
  const report = () => ({ name: fx.report.name, query_kind: 'json', query: QUERY });
  // [label, the object, the level it needs, method, the path's end, body, the answer when allowed, whether the fixture is spent]
  const cases = [
    ['open a report', 'report', 'view', 'GET', '', undefined, 200],
    ['read report grants', 'report', FULL, 'GET', '/grants', undefined, 200],
    ['change report grants', 'report', FULL, 'PUT', '/grants', () => grantBody(member, 'view'), 200],
    ['read dashboard grants', 'dashboard', FULL, 'GET', '/grants', undefined, 200],
    ['change dashboard grants', 'dashboard', FULL, 'PUT', '/grants', () => grantBody(member, 'view'), 200],
    ['read folder grants', 'folder', FULL, 'GET', '/grants', undefined, 200],
    ['change folder grants', 'folder', FULL, 'PUT', '/grants', () => grantBody(member, 'view'), 200],
    ['open a report (HEAD)', 'report', 'view', 'HEAD', '', undefined, 200],
    ['save a report', 'report', 'edit', 'PUT', '', () => report(), 200],
    ['name the place a report is in already', 'report', 'edit', 'PUT', '', { folder_id: null }, 200],
    ['move a report', 'report', FULL, 'PUT', '', () => ({ folder_id: target.id }), 200, true],
    ['save and move a report', 'report', FULL, 'PUT', '', () => ({ ...report(), folder_id: target.id }), 200, true],
    ['delete a report', 'report', FULL, 'DELETE', '', undefined, 204, true],
    ['open a dashboard', 'dashboard', 'view', 'GET', '', undefined, 200],
    ['open a dashboard (HEAD)', 'dashboard', 'view', 'HEAD', '', undefined, 200],
    ['save a dashboard', 'dashboard', 'edit', 'PUT', '', () => ({ name: fx.dashboard.name, date_range: 'last 7 days' }), 200],
    ['save dashboard layout', 'dashboard', 'edit', 'PUT', '', () => ({ layout: { crossFilter: true, widgets: [
      { type: 'chart', id: 'tile-' + fx.tile, position: { x: 0, y: 0, w: 6, h: 4 } },
    ] } }), 200],
    ['add a tile', 'dashboard', 'edit', 'POST', '/items', () => ({ report_id: fx.shown.id }), 201],
    ['change a tile', 'dashboard', 'edit', 'PUT', () => `/items/${fx.tile}`, { width: 2 }, 200],
    ['order the tiles', 'dashboard', 'edit', 'PUT', '/order', () => ({ itemIds: [fx.tile] }), 204],
    ['remove a tile', 'dashboard', 'edit', 'DELETE', () => `/items/${fx.tile}`, undefined, 204, true],
    ['move a dashboard', 'dashboard', FULL, 'PUT', '', () => ({ folder_id: target.id }), 200, true],
    ['delete a dashboard', 'dashboard', FULL, 'DELETE', '', undefined, 204, true],
    ['rename a folder', 'folder', 'edit', 'PUT', '', () => ({ name: fx.folder.name }), 200],
    ['move a folder', 'folder', FULL, 'PUT', '', () => ({ parent_id: target.id }), 200, true],
    ['delete a folder', 'folder', FULL, 'DELETE', '', undefined, 204, true],
    ['make a folder in one', 'folder', 'edit', 'POST', null, () => ({ name: uniqueName('content-inner'), parent_id: fx.folder.id }), 201, true],
  ];
  const value = (v) => (typeof v === 'function' ? v() : v);
  for (const [label, kind, needs, method, end, body, good, spent] of cases) {
    const got = [];
    const want = [];
    for (const have of LEVELS) {
      fx ??= await fixture();
      await grant(fx[kind], ben, have);
      const path = end === null ? PATH.folder : `${at(fx[kind])}${value(end)}`;
      const allowed = LEVELS.indexOf(have) >= LEVELS.indexOf(needs);
      const before = allowed ? null : await ask('hash');
      const a = await send(ben, method, path, value(body));
      if (method === 'POST' && end === null) adopt('folder', a);
      if (allowed) {
        got.push([have, a.status]);
        want.push([have, good]);
        if (spent) fx = null;
      } else {
        got.push([have, a.status, a.text, a.cache, (await ask('hash')) === before]);
        want.push([have, 403, method === 'HEAD' ? '' : CONTENT[1], 'no-store', true]);
      }
    }
    check(`${label}: needs ${needs}; below it 403, never cached, and nothing changes`, got, want);
  }
  // What a request needs of the second object it names.
  fx ??= await fixture();
  for (const kind of ['report', 'dashboard', 'folder']) await grant(fx[kind], ben, FULL);
  for (const kind of ['report', 'dashboard', 'folder']) {
    const got = [];
    for (const have of LEVELS) {
      await grant(target, ben, have);
      const before = await ask('hash');
      const a = await send(ben, 'PUT', at(fx[kind]), { [PLACE[kind]]: target.id });
      got.push([a.status, a.status === 403 ? [a.text, (await ask('hash')) === before] : null]);
      if (a.status === 200) got.push((await send(ben, 'PUT', at(fx[kind]), { [PLACE[kind]]: null })).status);
    }
    check(`move a ${kind} with full on it: edit on the folder it goes to, nothing for Home`, got,
      [[403, [CONTENT[1], true]], [403, [CONTENT[1], true]], [200, null], 200, [200, null], 200]);
  }
  await grant(fx.shown, ben, null);
  const before = await ask('hash');
  const tile = await send(ben, 'POST', `${at(fx.dashboard)}/items`, { report_id: fx.shown.id });
  check('add a tile with full on the dashboard but nothing on the report: 403, and no tile', [answer(tile), (await ask('hash')) === before], [CONTENT, true]);
  const hidden = (await send(ben, 'GET', at(fx.dashboard))).json;
  check('layout omits private report references and raw document', ['document' in hidden, 'report' in hidden.layout.widgets[0]], [false, false]);
  check('... and a tile that is there already: its place without the report, and its answer to a change without the id',
    [(await send(ben, 'GET', at(fx.dashboard))).json?.items.map((i) => [i.id === fx.tile, i.report]), (await send(ben, 'PUT', `${at(fx.dashboard)}/items/${fx.tile}`, { width: 1 })).json?.report_id], [[[true, null]], null]);
}

async function ruleCases() {
  section('The rule cases of ADR 0041 (ana owns; ben is an Explorer, member a Developer of the group, the Viewer beside them)');
  const all = [ana, ben, member, viewer];
  const inFolder = async (folderGrants, reportGrants, into = null) => {
    const f = await make('folder', admin, { into, grants: folderGrants });
    return [f, await make('report', ana, { into: f, grants: reportGrants })];
  };
  let [f, r] = await inFolder([['everyone', FULL]], [[ben, 'view']]);
  check('1: everyone full on the folder, ben view on the report: everybody keeps full (a Viewer views)', await levels(all, r), [FULL, FULL, FULL, 'view']);
  [f, r] = await inFolder([[GROUP, FULL]], [['everyone', 'view']]);
  check('2: the group full on the folder, everyone view on the report: the group keeps full, all others view', await levels(all, r), [FULL, 'view', FULL, 'view']);
  check('   ... and the folder is the group\'s alone', await levels(all, f), [null, null, FULL, null]);
  [f, r] = await inFolder([[GROUP, 'edit']], [['everyone', 'view']]);
  check('3: the group edit on the folder, everyone view on the report: the group keeps edit', await levels(all, r), [FULL, 'view', 'edit', 'view']);
  const outer = await make('folder', admin, { grants: [[GROUP, 'view']] });
  const beside = await make('report', ana, { into: outer });
  [f, r] = await inFolder([[GROUP, 'edit']], [], outer);
  check('4: the group view on the outer folder and edit on the inner one: edit inside, view in the rest, nobody else',
    [await levels(all, r), await levels(all, beside), await levels([member, ben], f)], [[FULL, null, 'edit', null], [FULL, null, 'view', null], ['edit', null]]);
  [f, r] = await inFolder([[GROUP, 'edit']], [[GROUP, 'view']]);
  const sibling = await make('report', ana, { into: f });
  check('5: the group edit on the folder and view on the report: view on that report only', [await levels(all, r), await levels(all, sibling)], [[FULL, null, 'view', null], [FULL, null, 'edit', null]]);
  [f, r] = await inFolder([['everyone', 'view']], [[viewer, FULL], [ben, FULL]]);
  check('6: full to a Viewer and to an Explorer: the Viewer has view, the Explorer full', await levels(all, r), [FULL, FULL, 'view', 'view']);
  const company = await make('folder', admin, { grants: [['everyone', 'view']] });
  [f, r] = await inFolder([[GROUP, FULL]], [], company);
  check('7: everyone view above, the group full on the inner folder: the group full, everyone else still view', await levels(all, r), [FULL, 'view', FULL, 'view']);
  const nobody = await make('report', ana);
  check('no grant at all: the owner and the Admin alone', await levels([...all, admin], nobody), [FULL, null, null, null, FULL]);
}

async function moveCases() {
  section('The move cases of ADR 0041: nobody loses the moved object (levels before and after)');
  const people = [ben, member, viewer];
  /** Moves o as s and checks the levels of the people on each object before and after. */
  const moved = async (label, s, o, to, group, objects, before, after) => {
    check(`${label}: before`, await Promise.all(objects.map((x) => levels(group, x))), before);
    const a = await send(s, 'PUT', at(o), { [PLACE[o.kind]]: to?.id ?? null });
    check('   ... the move: 200, and it is there', [a.status, await placeOf(o)], [200, to?.id ?? null]);
    check('   ... after', await Promise.all(objects.map((x) => levels(group, x))), after);
  };
  let f = await make('folder', admin, { grants: [['everyone', FULL]] });
  const d = await make('dashboard', ana, { into: f });
  await ask('disown', 'dashboard', d.id);
  const everybody = [FULL, FULL, 'view'];
  await moved('a: a dashboard of nobody\'s, out of an open folder to Home, by an Explorer', ben, d, null, people, [d], [everybody], [everybody]);

  const s = await make('folder', ana, { into: f });
  const deep = await make('report', ana, { into: await make('folder', ana, { into: s }) });
  await moved('b: a folder with its contents to Home', ben, s, null, people, [s, deep], [everybody, everybody], [everybody, everybody]);

  // The run has one group; a Viewer with a grant of their own stands for the second one (marketing).
  f = await make('folder', ben, { grants: [[GROUP, 'edit']] });
  let g = await make('folder', admin, { grants: [[viewer, 'view']] });
  let r = await make('report', ana, { into: f });
  await moved('c: from a folder of ben\'s (the group edit) to one the Viewer views', admin, r, g, [ana, ...people], [r], [[FULL, FULL, 'edit', null]], [[FULL, FULL, 'edit', 'view']]);

  f = await make('folder', admin, { grants: [[GROUP, 'edit']] });
  g = await make('folder', admin, { grants: [[GROUP, 'view']] });
  r = await make('report', ana, { into: f });
  const there = await make('report', ana, { into: g });
  await moved('d: into a folder that gives the group less', admin, r, g, people, [r, there], [[null, 'edit', null], [null, 'view', null]], [[null, 'edit', null], [null, 'view', null]]);

  g = await make('folder', admin);
  r = await make('report', ana, { grants: [['everyone', FULL]] });
  await moved('e: an open report into a private folder is still open', admin, r, g, people, [r, g], [everybody, [null, null, null]], [everybody, [null, null, null]]);

  // f to h: ana is Sam, ben the owner of the folder it leaves, member and the Viewer third persons.
  const branch = async (folderGrants, movedGrants, innerGrants) => {
    const from = await make('folder', ben, { grants: folderGrants });
    const top = await make('folder', ana, { into: from, grants: movedGrants });
    return [top, await make('folder', ana, { into: top }), await make('report', ana, { into: top, grants: innerGrants }), from];
  };
  let [top, inner, own, from] = await branch([['everyone', FULL]], [], [['everyone', 'view']]);
  await moved('f: ana\'s folder out of ben\'s open one; ben drops to view on the report with a grant of its own, and only there', ana, top, null, people,
    [top, inner, own], [everybody, everybody, [FULL, 'view', 'view']], [everybody, everybody, ['view', 'view', 'view']]);
  [top, inner, own, from] = await branch([], [[ben, 'view']], []);
  const since = await mark();
  await moved('g: ana\'s folder out of ben\'s private one, with a grant of view to ben, which becomes full', ana, top, null, people,
    [top, inner, own], Array(3).fill([FULL, null, null]), Array(3).fill([FULL, null, null]));
  check('   ... its records: the move, and the grant that replaced view', (await recordsOf(ana, since)).filter((x) => x.action !== 'refused').map((x) => [x.action, x.detail]),
    [['folder.move', sorted({ from_folder_id: from.id, to_folder_id: null })], ['folder.grant', sorted({ level: FULL, principal: ben.sub, previous_level: 'view', principal_type: 'user' })]]);
  [top, inner, own] = await branch([], [], [[ben, 'view']]);
  await moved('h: the same with the grant on a report inside: ben keeps the folder and drops to view on that report', ana, top, null, people,
    [top, inner, own], Array(3).fill([FULL, null, null]), [[FULL, null, null], [FULL, null, null], ['view', null, null]]);
}
/** A detail as Postgres gives jsonb back: shorter keys first, then by letter. */
const sorted = (o) => Object.fromEntries(Object.entries(o).sort(([a], [b]) => a.length - b.length || (a < b ? -1 : 1)));

async function whatIsShown() {
  section('Lists, the tree, tiles and the text of Semantic SQL');
  const hidden = await make('folder', ana);
  const inside = await make('folder', ana, { into: hidden, grants: [[ben, 'view']] });
  const mine = await make('report', ana, { into: inside, sql: true });
  const secret = await make('report', ana, { into: hidden });
  const board = await make('dashboard', ana, { into: hidden, grants: [[ben, 'edit'], ['everyone', 'view']] });
  for (const x of [mine, secret]) if ((await send(ana, 'POST', `${at(board)}/items`, { report_id: x.id })).status !== 201) throw new Error('adding a tile failed');
  const list = async (s, kind) => (await send(s, 'GET', PATH[kind])).json;
  const pick = (rows, o) => { const x = rows.find((y) => y.id === o.id); return x ? [x.access, x.everyone_access] : null; };
  check('the lists hold what each person may view, with their level and everyone\'s',
    [pick(await list(ben, 'report'), mine), pick(await list(ben, 'report'), secret), pick(await list(ben, 'dashboard'), board), pick(await list(viewer, 'dashboard'), board), pick(await list(viewer, 'report'), mine), pick(await list(ana, 'report'), secret)],
    [['view', null], null, ['edit', 'view'], ['view', 'view'], null, [FULL, null]]);
  const tree = await send(ben, 'GET', PATH.folder);
  const top = tree.json.find((f) => f.id === inside.id);
  check('a folder in a hidden one is at the top of the tree, with the id of its parent and nowhere its name',
    [top?.parent_id === hidden.id, top?.access, flat(tree.json).some((f) => f.id === hidden.id), tree.text.includes(hidden.name)], [true, 'view', false, false]);
  const open = await send(ben, 'GET', at(board));
  check('a dashboard shows the place of a report that is not shared, without its name; the list counts it',
    [open.json?.items.map((i) => (i.report === null ? null : i.report.id === mine.id)), open.text.includes(secret.name), (await list(ben, 'dashboard')).find((x) => x.id === board.id)?.item_count], [[true, null], false, 2]);

  const text = (a) => a?.query ?? null;
  const readers = async (s) => [text((await list(s, 'report')).find((x) => x.id === mine.id)), text((await send(s, 'GET', at(mine))).json), text((await send(s, 'GET', at(board))).json.items[0].report)];
  check('Semantic SQL: a Developer reads the text in the list, the report and the tile', await readers(ana), [SQL, SQL, SQL]);
  check('  ... an Explorer gets the report with a null query in each', [await readers(ben), (await send(ben, 'GET', at(mine))).json?.query_kind], [[null, null, null], 'sql']);
  await grant(mine, viewer, 'view');
  check('  ... and so does a Viewer', text((await send(viewer, 'GET', at(mine))).json), null);
  await grant(mine, ben, FULL);
  const before = await ask('hash');
  const over = await send(ben, 'PUT', at(mine), { name: mine.name, query_kind: 'json', query: QUERY });
  check('  ... an Explorer with full cannot save over it, as json either: the role\'s 403, nothing changes', [answer(over), (await ask('hash')) === before], [ROLE, true]);
  const filedTo = await make('folder', ben);
  const filed = await send(ben, 'PUT', at(mine), { folder_id: filedTo.id, access: 'folder' });
  check('  ... files it by folder_id alone, answered without the text', [filed.status, filed.json?.folder_id, filed.json?.query_kind, filed.json?.query], [200, filedTo.id, 'sql', null]);
  check('  ... the text is kept', text((await send(ana, 'GET', at(mine))).json), SQL);
  const removed = await send(ben, 'DELETE', at(mine));
  check('  ... and deletes it', [removed.status, (await send(ana, 'GET', at(mine))).status], [204, 404]);
}

async function contexts() {
  section('"View as" (user 17): a context has no person\'s ownership or grants, and nobody\'s content is not its own');
  const own = await make('report', shower, { grants: [[shower, FULL]] });
  const folder = await make('folder', shower);
  const inIt = await make('report', ana, { into: folder });
  const nobodys = await make('report', ana);
  const shared = await make('report', ana, { grants: [[GROUP, 'edit']] });
  for (const x of [inIt, nobodys]) await ask('disown', 'report', x.id);
  const all = [own, folder, inIt, nobodys, shared];
  const seen = async () => { const out = []; for (const x of all) out.push(await level(shower, x)); return out; };
  check('without a context the admin has full on all of it', await seen(), Array(5).fill(FULL));
  for (const role of ['viewer', 'explorer', 'developer', 'admin']) {
    const start = await send(shower, 'POST', VIEW_AS, { role, groups: [GROUP], country: null });
    const got = await seen();
    const stop = await send(shower, 'DELETE', VIEW_AS);
    check(`a context of the role ${role}${role === 'admin' ? ': full on all of it' : ': only what is shared with its group'}`, [start.status, got, stop.status],
      [201, role === 'admin' ? Array(5).fill(FULL) : [null, null, null, null, role === 'viewer' ? 'view' : 'edit'], 204]);
  }
  const before = await ask('hash');
  const start = await send(shower, 'POST', VIEW_AS, { role: 'explorer', groups: [GROUP], country: null });
  const locked = [];
  for (const [kind, fields] of [
    ['report', { query: QUERY }],
    ['dashboard', {}],
    ['folder', {}],
  ]) {
    const a = adopt(kind, await send(shower, 'POST', PATH[kind], { name: uniqueName('context-locked'), ...fields }));
    locked.push(answer(a));
  }
  const parent = await make('folder', ana, { grants: [[GROUP, 'edit']] });
  const inner = adopt('folder', await send(shower, 'POST', PATH.folder, { name: uniqueName('context-locked'), parent_id: parent.id }));
  const stop = await send(shower, 'DELETE', VIEW_AS);
  await send(ana, 'DELETE', at(parent));
  check('an Explorer context cannot create private content or inherit only edit', [
    start.status, locked, answer(inner), stop.status, await ask('hash') === before
  ], [201, Array(3).fill([409, '{"error":"This would remove your own full access"}']), [409, '{"error":"This would remove your own full access"}'], 204, true]);

}

async function refusals() {
  section('Creates, the role\'s refusal, what is missing, no session and no CSRF token');
  const hashBefore = await ask('hash');
  const parent = await make('folder', ben);
  const full = await make('report', ana, { grants: [[viewer, FULL]] });
  const before = await ask('hash');
  const bodies = { report: { query: QUERY }, dashboard: {}, folder: {} };
  for (const kind of ['report', 'dashboard', 'folder']) {
    const got = [];
    for (const everyone of ['unknown', '', 1, true]) {
      const a = adopt(kind, await send(ben, 'POST', PATH[kind], { name: uniqueName('content-bad'), ...bodies[kind], everyone }));
      got.push(answer(a));
    }
    check(`a new ${kind} with invalid "everyone": 400`, got, Array(4).fill([400, '{"error":"everyone must be view, edit, full or null"}']));
  }
  const inner = adopt('folder', await send(ben, 'POST', PATH.folder, { name: uniqueName('content-bad'), parent_id: parent.id, everyone: FULL }));
  check('a new folder inside another with "everyone": 400', answer(inner), [400, '{"error":"everyone cannot be given for a folder inside another"}']);
  const writes = [['PUT', at(full), { name: full.name, query_kind: 'json', query: QUERY }], ['PUT', at(full), { folder_id: parent.id }], ['DELETE', at(full)]];
  const role = [];
  for (const w of writes) role.push(answer(await send(viewer, ...w)));
  check('a Viewer who holds full: the role\'s 403 for each write', role, writes.map(() => ROLE));
  check('without a session 401, without a CSRF token 403, both before the content is asked',
    [(await send(null, 'GET', at(full))).status, answer(await send(ana, 'DELETE', at(full), undefined, { csrf: false }))], [401, [403, '{"error":"Request refused"}']]);
  check('none of these changed anything', (await ask('hash')) === before, true);

  const gone = await make('dashboard', ana);
  await send(ana, 'DELETE', at(gone));
  check('a deleted dashboard is missing for everybody: 404', [(await send(ben, 'GET', at(gone))).status, (await send(ben, 'PUT', at(gone), { name: 'x' })).status], [404, 404]);
  const child = await make('report', ana, { into: parent });
  const occupied = await send(ben, 'DELETE', at(parent));
  check('a folder that holds a report is not deleted: 409, which says that it may hold what one cannot see', answer(occupied), [409, '{"error":"Folder is not empty (it may hold items you cannot see)"}']);
  await send(ana, 'DELETE', at(child));

  const opened = [];
  for (const kind of ['report', 'dashboard', 'folder']) {
    for (const key of [{}, { everyone: null }, { everyone: 'view' }, { everyone: 'edit' }, { everyone: FULL }]) {
      const a = adopt(kind, await send(ben, 'POST', PATH[kind], { name: uniqueName('content-open'), ...bodies[kind], ...key }));
      opened.push([a.status, a.json?.access, a.json?.everyone_access, await level(member, { kind, id: a.json?.id })]);
      await send(ben, 'DELETE', `${PATH[kind]}/${a.json?.id}`);
    }
  }
  check('new content is private by default or with null, and may grant any level explicitly', opened, Array.from({ length: 3 }, () => [null, null, 'view', 'edit', FULL].map((l) => [201, FULL, l, l])).flat());
  const nested = adopt('folder', await send(ben, 'POST', PATH.folder, { name: uniqueName('content-inner'), parent_id: parent.id }));
  check('a new folder inside a private one is as private', [nested.status, nested.json?.access, nested.json?.everyone_access, await level(member, { kind: 'folder', id: nested.json?.id })], [201, FULL, null, null]);
  for (const o of [{ kind: 'folder', id: nested.json?.id }, parent]) await send(ben, 'DELETE', at(o));
  await send(ana, 'DELETE', at(full));
  check('with all of it deleted the content and its grants are as before', (await ask('hash')) === hashBefore, true);
}

async function records() {
  section('The audit records of a create, a move and a save that also moves; and none without its change');
  const of = async (s, since) => (await recordsOf(s, since)).map((r) => [r.action, r.outcome, r.object_type, Number(r.object_id), r.detail]);
  const f = await make('folder', ben, { grants: [[GROUP, 'edit']] });
  const g = await make('folder', admin, { grants: [[ana, 'edit']] });
  for (const kind of ['report', 'dashboard', 'folder']) {
    const since = await mark();
    const a = adopt(kind, await send(ana, 'POST', PATH[kind], { name: uniqueName('content-record'), everyone: FULL, ...(kind === 'report' ? { query: QUERY } : {}) }));
    check(`a new ${kind}: its create and the grant to everyone`, await of(ana, since), [
      [`${kind}.create`, 'ok', kind, a.json?.id, {}],
      [`${kind}.grant`, 'ok', kind, a.json?.id, sorted({ principal_type: 'everyone', principal: null, level: FULL, previous_level: null })],
    ]);
    const o = { kind, id: a.json.id, name: a.json.name };
    await grant(o, 'everyone', null);
    await place(o, f);
    const move = await mark();
    const save = kind === 'report' ? { name: o.name, query_kind: 'json', query: QUERY } : { name: o.name };
    const moved = await send(ana, 'PUT', at(o), { ...save, [PLACE[kind]]: g.id });
    check(`  ... saved and moved at once: the save, the move with both folders, and a grant for the group and the owner of the old folder`, [moved.status, await of(ana, move)], [200, [
      [`${kind}.update`, 'ok', kind, o.id, {}],
      [`${kind}.move`, 'ok', kind, o.id, sorted({ from_folder_id: f.id, to_folder_id: g.id })],
      [`${kind}.grant`, 'ok', kind, o.id, sorted({ principal_type: 'group', principal: GROUP, level: 'edit', previous_level: null })],
      [`${kind}.grant`, 'ok', kind, o.id, sorted({ principal_type: 'user', principal: ben.sub, level: FULL, previous_level: null })],
    ]]);
    const same = await mark();
    await send(ana, 'PUT', at(o), { [PLACE[kind]]: g.id });
    const out = await send(ana, 'PUT', at(o), { [PLACE[kind]]: null });
    check('  ... naming its own folder is a plain update; the move to Home alone writes the move, and nobody loses anything by it but the folder\'s own grant',
      [out.status, await of(ana, same)], [200, [
        [`${kind}.update`, 'ok', kind, o.id, {}],
        [`${kind}.move`, 'ok', kind, o.id, sorted({ from_folder_id: g.id, to_folder_id: null })],
        [`${kind}.grant`, 'ok', kind, o.id, sorted({ principal_type: 'user', principal: ana.sub, level: 'edit', previous_level: null })],
        // The Admin who owns the folder it left is a person like any other here: the grant is by owner, not by role.
        [`${kind}.grant`, 'ok', kind, o.id, sorted({ principal_type: 'user', principal: admin.sub, level: FULL, previous_level: null })],
      ].sort(byPrincipal)]);
  }
  const refused = await mark();
  const closed = await make('report', ana);
  for (let i = 0; i < 2; i++) await send(member, 'GET', at(closed));
  let list = [];
  for (let i = 0; i < 20 && !list.length; i++) {
    await new Promise((r) => setTimeout(r, 250));
    list = (await recordsOf(member, refused)).filter((r) => r.action === 'refused');
  }
  check('two refusals by content at once: one refused record, with the entry and the role',
    list.map((r) => [r.outcome, r.object_type, r.object_id, r.detail]), [['refused', 'route', 'GET /api/reports/:id', { role: 'developer' }]]);

  let added = null;
  try {
    failclosedAdded = true;
    added = await ask('failclosed', 'add');
  } catch (e) {
    if (!String(e.message).includes('refused: the fail-closed case does not run on the live stack')) throw e;
    failclosedAdded = false;
    section('  SKIP  a failed record: not run on the live stack (prefix cubebi without CI=true)');
  }
  if (added === null) return;
  const before = await ask('hash');
  const fixed = '{"error":"Internal error"}';
  const got = [];
  for (const [kind, method, path, body] of [
    ['report', 'POST', PATH.report, { name: uniqueName('content-failed'), query: QUERY }],
    ['dashboard', 'POST', PATH.dashboard, { name: uniqueName('content-failed') }],
    ['folder', 'POST', PATH.folder, { name: uniqueName('content-failed') }],
    [null, 'PUT', at(closed), { folder_id: g.id }],
    [null, 'PUT', grantPath(closed), grantBody(ben, 'view')],
  ]) {
    const a = await send(ana, method, path, body);
    if (kind) adopt(kind, a);
    got.push([a.status, a.text === fixed]);
  }
  check('with every record failing: three creates, a move and a grant answer 500, and no object, place or grant is kept', [got, (await ask('hash')) === before], [Array(5).fill([500, true]), true]);
  check('  ... the constraint is dropped again', await ask('failclosed', 'drop'), '0');
  failclosedAdded = false;
  const works = await send(ana, 'PUT', at(closed), { folder_id: g.id });
  check('  ... and the same move is made', works.status, 200);
}
/** The order in which a move writes its grants: by "user:<subject>"; the update and the move stay first. */
const byPrincipal = (a, b) => {
  const key = ([action, , , , d]) => (action.endsWith('.update') ? '0' : action.endsWith('.move') ? '1' : `2${d.principal}`);
  return key(a) < key(b) ? -1 : 1;
};

async function granting() {
  section('Grant routes and deliberate narrowing');
  const f = await make('folder', ana, { grants: [[GROUP, 'edit']] });
  const r = await make('report', ana, { into: f });
  const people = [ana, ben, member, viewer];
  const before = await ask('hash');
  const rejected = await changeGrant(ana, r, GROUP, 'view');
  check('lowering inherited access requires narrow', [answer(rejected), await ask('hash') === before],
    [[409, '{"error":"This would lower existing access"}'], true]);
  const since = await mark();
  const narrowed = await changeGrant(ana, r, GROUP, 'view', true);
  check('narrowing one principal leaves everybody else unchanged', [narrowed.status, narrowed.cache, await levels(people, r)], [200, 'no-store', [FULL, null, 'view', null]]);
  check('inherited grant and owners identify the folder', [
    narrowed.json?.inherited.find((g) => g.principal === GROUP)?.folder_id,
    narrowed.json?.owners.map((o) => [o.sub, o.folder_id]),
    narrowed.json?.admins_have_access,
  ], [f.id, [[ana.sub, null], [ana.sub, f.id]], true]);
  await changeGrant(ana, r, GROUP, 'view', true);
  await changeGrant(ana, r, GROUP, null);
  check('the no-op has no record; removal acts on the next request', [
    (await recordsOf(ana, since)).filter((x) => x.action === 'report.grant').map((x) => x.detail),
    await levels(people, r)
  ], [[
    sorted({ principal_type: 'group', principal: GROUP, previous_level: null, level: 'view' }),
    sorted({ principal_type: 'group', principal: GROUP, previous_level: 'view', level: null })
  ], [FULL, null, 'edit', null]]);
  const open = await make('report', ana, { grants: [[ben, FULL], [viewer, FULL]] });
  check('viewer role bars grant read, write and lookup', [
    answer(await send(viewer, 'GET', grantPath(open))),
    answer(await changeGrant(viewer, open, ben, 'view')),
    answer(await send(viewer, 'GET', '/api/people?username=' + ben.user.name))
  ], [ROLE, ROLE, ROLE]);
  check('no session and no CSRF for grants', [
    (await send(null, 'GET', grantPath(open))).status,
    (await send(ben, 'PUT', grantPath(open), grantBody(member, 'view'), { csrf: false })).status
  ], [401, 403]);
  const unchanged = await ask('hash');
  for (const body of [
    { ...grantBody(ben, 'bad') },
    { ...grantBody(ben, 'view'), unknown: true },
    { ...grantBody('bad/group', 'view') },
    { principal_type: 'user', principal: 'apitest-unknown-subject', level: 'view' },
    { principal_type: 'bad', principal: null, level: 'view' },
  ]) check('malformed grant refused without a write', (await send(ana, 'PUT', grantPath(open), body)).status, 400);
  check('invalid grants leave hash unchanged', await ask('hash'), unchanged);
  const flags = async (s, o) => (await send(s, 'GET', PATH[o.kind])).json.find((x) => x.id === o.id)?.shared_with_me;
  check('only direct personal or group grants mark a non-owner list row as shared', [
    await flags(ana, open), await flags(ben, open), await flags(member, r)
  ], [false, true, false]);
  await changeGrant(ana, open, ben, null);
  check('removing a grant hides the report on the next request', await level(ben, open), null);

  const closed = await make('dashboard', ana, { grants: [[ben, FULL], [GROUP, FULL]] });
  await ask('disown', 'dashboard', closed.id);
  const locked = await ask('hash');
  check('self-lockout is refused', [answer(await changeGrant(ben, closed, ben, null)), await ask('hash') === locked],
    [[409, '{"error":"This would remove your own full access"}'], true]);
  const edit = await make('folder', ana, { grants: [[GROUP, 'edit'], [ben, 'edit']] });
  const reset = await send(ben, 'PUT', at(closed), { folder_id: edit.id, access: 'folder' });
  check('reset move cannot lock its caller out', answer(reset), [409, '{"error":"This would remove your own full access"}']);
  const racing = await make('dashboard', ana, { grants: [[ben, FULL], [member, FULL]] });
  await ask('disown', 'dashboard', racing.id);
  const results = await Promise.all([
    changeGrant(ben, racing, member, null),
    changeGrant(member, racing, ben, null),
  ]);
  check('concurrent removals cannot leave an ownerless dashboard without a manager',
    [results.map((a) => a.status).sort(), (await levels([ben, member], racing)).filter((l) => l === FULL).length],
    [[200, 403], 1]);
  const destination = await make('folder', ana);
  const publicReport = await make('report', ana, { grants: [['everyone', FULL]] });
  const resetOk = await send(ana, 'PUT', at(publicReport), { folder_id: destination.id, access: 'folder' });
  check('move adopting the destination access closes an open report', [resetOk.status, await levels(people, publicReport)], [200, [FULL, null, null, null]]);

  const unchangedMove = await ask('hash');
  for (const body of [{ access: 'folder' }, { folder_id: null, access: 'folder' }, { folder_id: destination.id, access: 'unknown' }]) {
    const bad = await send(ana, 'PUT', at(publicReport), body);
    check('invalid move access is refused', answer(bad), [400, '{"error":"access must be folder with a destination folder"}']);
  }
  check('invalid access reset leaves hash unchanged', await ask('hash'), unchangedMove);
  await changeGrant(ana, publicReport, ben, FULL);
  const same = await mark();
  const samePlace = await send(ana, 'PUT', at(publicReport), { folder_id: destination.id, access: 'folder' });
  check('adopting access from the current folder removes grants without a move record', [
    samePlace.status, await level(ben, publicReport),
    (await recordsOf(ana, same)).map((record) => [record.action, record.detail])
  ], [200, null, [
    ['report.update', {}],
    ['report.grant', sorted({ principal_type: 'user', principal: ben.sub, previous_level: FULL, level: null })]
  ]]);
  const dashboard = await make('dashboard', ana, { grants: [[ben, FULL]] });
  const visible = await make('report', ana, { grants: [[ben, 'view']] });
  const hidden = await make('report', ana);
  for (const report of [visible, hidden]) await send(ana, 'POST', at(dashboard) + '/items', { report_id: report.id });
  await changeGrant(ana, dashboard, GROUP, 'view');
  const detail = await send(ben, 'GET', grantPath(dashboard));
  check('dashboard grant shows visible unavailable report ids and counts hidden ones',
    detail.json?.grants.find((g) => g.principal === GROUP)?.reports_not_shared, { ids: [visible.id], hidden: 1 });
}

async function grantLimit() {
  section('The grant limit allows access-preserving moves');
  const folder = await make('folder', ana, { grants: [[GROUP, 'edit']] });
  const report = await make('report', ana, { into: folder, grants: [[ben, 'view']] });
  const groups = Array.from({ length: 99 }, (_, i) => `apitest-cap-${i}`);
  for (const group of groups) await grant(folder, group, 'view');
  const capHash = await ask('hash');
  check('101st new folder grant refused', (await changeGrant(ana, folder, 'apitest-over-cap', 'view')).status, 409);
  check('cap refusal leaves hash unchanged', await ask('hash'), capHash);
  const moved = await send(ana, 'PUT', at(report), { folder_id: null });
  const grants = await send(ana, 'GET', grantPath(report));
  check('move copies inherited grants past the cap and retains named recipients',
    [moved.status, grants.json?.grants.length, await levels([ben, member, viewer], report)],
    [200, 101, ['view', 'edit', null]]);
  const before = await ask('hash');
  check('adding an additional grant after move refused', (await changeGrant(ana, report, 'apitest-over-cap', 'view')).status, 409);
  check('no content changed', await ask('hash'), before);
  check('changing or removing an existing grant over the cap permitted',
    [(await changeGrant(ana, report, ben, 'edit')).status, (await changeGrant(ana, report, ben, null)).status], [200, 200]);
}

async function lookup() {
  section('Lookup from sign-in records, including reused names');
  const path = '/api/people?username=' + ben.user.name;
  const known = await send(ana, 'GET', path);
  check('exact known name, no-store', [known.status, known.cache, known.json], [200, 'no-store', [{ sub: ben.sub, username: ben.user.name }]]);
  check('unknown and malformed lookups', [
    (await send(ana, 'GET', '/api/people?username=apitest-no-such-user')).json,
    ...(await Promise.all(['/api/people', '/api/people?username=', path + '&username=x'].map((p) => send(ana, 'GET', p)))).map((a) => a.status)
  ], [[], 400, 400, 400]);
  const stem = uniqueName('lookup').replace('lookup-', '');
  const first = stem + '-1';
  const second = stem + '-2';
  await ask('fake-sign-in', first, ben.user.name);
  check('newer subject wins', (await send(ana, 'GET', path)).json, [{ sub: first, username: ben.user.name }]);
  await signedIn(13);
  check('after real user signs in again their subject wins', (await send(ana, 'GET', path)).json, [{ sub: ben.sub, username: ben.user.name }]);
  await ask('fake-sign-in', second, ben.user.name);
  await ask('fake-sign-in', second, member.user.name);
  check('renamed newest subject does not fall back to older subject', (await send(ana, 'GET', path)).json, []);
}

let failclosedAdded = false;
async function cleanUp() {
  if (failclosedAdded) await ask('failclosed', 'drop').catch(() => {});
  if (shower) await send(shower, 'DELETE', VIEW_AS).catch(() => {}); // a context a failure left; 409 when there is none
  if (!admin) return;
  for (const kind of ['dashboard', 'report']) for (const id of made[kind]) await send(admin, 'DELETE', `${PATH[kind]}/${id}`).catch(() => {});
  await removeFolders([...made.folder], (method, path) => send(admin, method, path));
}

let start = null;
try {
  start = await ask('hash');
  [ana, member, viewer, ben, admin, shower] = [await signedIn(6), await signedIn(11), await signedIn(12), await signedIn(13), await signedIn(15), await signedIn(17)];
  await records(); // first: its refusal must be the first of its session
  await requestLevels();
  await ruleCases();
  await moveCases();
  await whatIsShown();
  await contexts();
  await refusals();
  await granting();
  await grantLimit();
  await lookup();
} catch (e) {
  failed++;
  process.stderr.write(`  FAIL  the content program stopped: ${e && e.message ? e.message.slice(0, 300) : e}\n`);
} finally {
  await cleanUp().catch(() => {});
  if (start !== null) check('everything is deleted again: the content hash, grants included, is the one of the start', (await ask('hash').catch(() => 'no hash')) === start, true);
  for (const s of sessions) await logout(s.jar, s.csrf).catch(() => {});
}
process.stdout.write(`@done ${passed} ${failed}\n`);
process.exit(0);
