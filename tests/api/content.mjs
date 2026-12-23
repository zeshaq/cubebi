// Content permissions (plan 1.6 package 3, task 1.6.3, ADR 0041): run by scripts/test-api.sh as a coprocess, never by
// `node --test` (the name does not end in .test.mjs). It signs in as six apitest-user-… users that test-api.sh created for
// this run: 6 (a Developer), 11 (a Developer in the run's made-up group), 12 (a Viewer), 13 (an Explorer), 15 (an Admin) and 17 (the
// test admin of "view as"). No route grants access yet (package 4), so the grants are planted: test-api.sh is asked, one line "@ask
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

const who = (p) => (typeof p === 'string' ? p : p.user.name);
/** Plants one grant: p is a session, GROUP or "everyone"; null takes it away. */
const grant = (o, p, level) => ask('grant', o.kind, o.id, who(p), level ?? 'none');

/**
 * An object of owner's at Home or in a folder, with exactly the grants given ([[whom, level], …]): made open as every new object is,
 * then closed, then placed by the Admin (nobody inherits anything at Home, so the move copies no grant), then granted.
 */
async function make(kind, owner, { into = null, grants = [], sql = false } = {}) {
  const body = { name: uniqueName(`content-${kind}`) };
  if (kind === 'report') Object.assign(body, sql ? { query_kind: 'sql', query: SQL } : { query: QUERY });
  const a = adopt(kind, await send(owner, 'POST', PATH[kind], body));
  if (a.status !== 201) throw new Error(`making a ${kind} answered ${a.status}`);
  const o = { kind, id: a.json.id, name: a.json.name };
  await grant(o, 'everyone', null);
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
    ['open a report (HEAD)', 'report', 'view', 'HEAD', '', undefined, 200],
    ['save a report', 'report', 'edit', 'PUT', '', () => report(), 200],
    ['name the place a report is in already', 'report', 'edit', 'PUT', '', { folder_id: null }, 200],
    ['move a report', 'report', FULL, 'PUT', '', () => ({ folder_id: target.id }), 200, true],
    ['save and move a report', 'report', FULL, 'PUT', '', () => ({ ...report(), folder_id: target.id }), 200, true],
    ['delete a report', 'report', FULL, 'DELETE', '', undefined, 204, true],
    ['open a dashboard', 'dashboard', 'view', 'GET', '', undefined, 200],
    ['open a dashboard (HEAD)', 'dashboard', 'view', 'HEAD', '', undefined, 200],
    ['save a dashboard', 'dashboard', 'edit', 'PUT', '', () => ({ name: fx.dashboard.name, date_range: 'last 7 days' }), 200],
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
  const filed = await send(ben, 'PUT', at(mine), { folder_id: null });
  check('  ... files it by folder_id alone, answered without the text', [filed.status, filed.json?.folder_id, filed.json?.query_kind, filed.json?.query], [200, null, 'sql', null]);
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
    for (const everyone of ['view', '', null, true]) {
      const a = adopt(kind, await send(ben, 'POST', PATH[kind], { name: uniqueName('content-bad'), ...bodies[kind], everyone }));
      got.push(answer(a));
    }
    check(`a new ${kind} with another "everyone" than full: 400`, got, Array(4).fill([400, '{"error":"everyone must be full"}']));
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
    for (const key of [{}, { everyone: FULL }]) {
      const a = adopt(kind, await send(ben, 'POST', PATH[kind], { name: uniqueName('content-open'), ...bodies[kind], ...key }));
      opened.push([a.status, a.json?.access, a.json?.everyone_access, await level(member, { kind, id: a.json?.id })]);
      await send(ben, 'DELETE', `${PATH[kind]}/${a.json?.id}`);
    }
  }
  check('a new report, dashboard and folder is open to everyone, with the key and without it', opened, Array(6).fill([201, FULL, FULL, FULL]));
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
    const a = adopt(kind, await send(ana, 'POST', PATH[kind], { name: uniqueName('content-record'), ...(kind === 'report' ? { query: QUERY } : {}) }));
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
  ]) {
    const a = await send(ana, method, path, body);
    if (kind) adopt(kind, a);
    got.push([a.status, a.text === fixed]);
  }
  check('with every record failing: three creates and a move answer 500, and no object, place or grant is kept', [got, (await ask('hash')) === before], [Array(4).fill([500, true]), true]);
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
