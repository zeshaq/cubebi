// Content permissions (src/contentAccess.ts; plan 1.6 package 3, task 1.6.3, ADR 0041): the rule cases 1 to 7 and the move cases a
// to h of the ADR, each also for the people it does not name; owners, roles and view-as contexts; the class of every entry
// of the permission table; and every content route through the whole app with made-up content behind a stand-in client:
// what it refuses, what it leaves out, and that a refusal changes nothing. Every value is made up.
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { AUDIT_SQL } from '../src/audit.js';
import {
  ACCESS_SQL,
  classProblems,
  CONTENT_CLASSES,
  contentIdentity,
  contentRoute,
  ContentState,
  dashboardObject,
  folderObject,
  grantsForMove,
  reportObject,
  type ContentIdentity,
  type ContentKind,
  type ContentObject,
  type Level,
} from '../src/contentAccess.js';
import { ROUTE_TABLE, tableEntryName, type RouteEntry } from '../src/permissions.js';
import { ROLE_ORDER, type Role } from '../src/roles.js';
import { DASHBOARD_SQL } from '../src/routes/dashboards.js';
import { FOLDER_SQL } from '../src/routes/folders.js';
import { LINK_SQL } from '../src/routes/dashboardLinks.js';
import { PRESET_SQL } from '../src/routes/presets.js';
import { ALERT_SQL } from '../src/routes/alerts.js';
import { REPORT_SQL } from '../src/routes/reports.js';
import type { ViewAsContext } from '../src/viewAs.js';
import { TestApp } from './helpers/app.js';
import { ID, World } from './helpers/content.js';

/** A person: an Explorer without a group unless told otherwise. */
const person = (sub: string | null, groups: string[] = [], role: Role = 'explorer'): ContentIdentity => ({
  role,
  groups,
  sub,
});
const NOBODY_KNOWN = person('stranger');

const objectOf = (w: World, kind: ContentKind, id: number): ContentObject => {
  if (kind === 'folder') return folderObject(w.folders.find((f) => f.id === id) ?? missing());
  if (kind === 'report') return reportObject(w.reports.find((r) => r.id === id) ?? missing());
  return dashboardObject(w.dashboards.find((d) => d.id === id) ?? missing());
};
const missing = (): never => {
  throw new Error('no such made-up object');
};
const level = (w: World, who: ContentIdentity, kind: ContentKind, id: number): Level | null =>
  new ContentState(w.folders, w.grants).level(who, objectOf(w, kind, id));

/** Moves an object as recordMove does, without a database. */
function move(w: World, kind: ContentKind, id: number, to: number | null): string[] {
  const state = new ContentState(w.folders, w.grants);
  const object = objectOf(w, kind, id);
  const changes = grantsForMove(state.place(object), state.above(object.folderId), state.above(to));
  for (const c of changes) {
    const type = c.key.split(':')[0] ?? '';
    const principal = c.key.slice(type.length + 1);
    w.grants = w.grants.filter(
      (g) => !(g[`${kind}_id`] === id && g.principal_type === type && g.principal === principal),
    );
    w.grant(kind, id, c.key, c.level);
  }
  if (kind === 'folder') for (const f of w.folders) f.parent_id = f.id === id ? to : f.parent_id;
  if (kind === 'report') for (const r of w.reports) r.folder_id = r.id === id ? to : r.folder_id;
  if (kind === 'dashboard') for (const d of w.dashboards) d.folder_id = d.id === id ? to : d.folder_id;
  return changes.map((c) => `${c.key} ${String(c.previous)}->${c.level}`);
}

const F = 1;
const G = 2;
const R = 10;

describe('the rule cases of ADR 0041', () => {
  const ana = person('ana');
  const ben = person('ben');
  const eve = person('eve', ['sales']);
  const sam = person('sam', ['sales']);
  let w: World;
  beforeEach(() => {
    w = new World().folder(G).folder(F, G).report(R, F, 'ana');
  });

  it('1: a grant to one person lowers nobody, that person included', () => {
    w.grant('folder', F, 'everyone', 'full').grant('report', R, 'user:ben', 'view');
    for (const who of [ana, ben, eve, NOBODY_KNOWN]) expect(level(w, who, 'report', R)).toBe('full');
  });

  it('2: a grant to everyone does not lower a group', () => {
    w.grant('folder', F, 'group:sales', 'full').grant('report', R, 'everyone', 'view');
    expect([eve, sam].map((p) => level(w, p, 'report', R))).toEqual(['full', 'full']);
    expect([ben, NOBODY_KNOWN].map((p) => level(w, p, 'report', R))).toEqual(['view', 'view']);
    expect(level(w, ben, 'folder', F)).toBeNull();
  });

  it('3: a group keeps edit beside everyone view', () => {
    w.grant('folder', F, 'group:sales', 'edit').grant('report', R, 'everyone', 'view');
    expect([eve, ben, ana].map((p) => level(w, p, 'report', R))).toEqual(['edit', 'view', 'full']);
  });

  it('4: between two folders the closer one decides for the same group', () => {
    w.report(11, G).grant('folder', G, 'group:sales', 'view').grant('folder', F, 'group:sales', 'edit');
    expect([level(w, eve, 'report', R), level(w, eve, 'folder', F)]).toEqual(['edit', 'edit']);
    expect([level(w, eve, 'report', 11), level(w, eve, 'folder', G)]).toEqual(['view', 'view']);
    expect([level(w, ben, 'report', R), level(w, ben, 'report', 11)]).toEqual([null, null]);
  });

  it('5: a lower grant on the object narrows the same group there, and only there', () => {
    w.report(11, F).grant('folder', F, 'group:sales', 'edit').grant('report', R, 'group:sales', 'view');
    expect([level(w, eve, 'report', R), level(w, eve, 'report', 11)]).toEqual(['view', 'edit']);
    expect(level(w, ben, 'report', R)).toBeNull();
  });

  it('6: the role caps the result, and the stored grant applies once the role is raised', () => {
    w.grant('folder', F, 'everyone', 'view').grant('report', R, 'user:ben', 'full');
    expect(level(w, person('ben', [], 'viewer'), 'report', R)).toBe('view');
    expect(level(w, ben, 'report', R)).toBe('full');
    expect(level(w, NOBODY_KNOWN, 'report', R)).toBe('view');
  });

  it('7: a subfolder shared with a group stays open to whom the folder above is open', () => {
    w.grant('folder', G, 'everyone', 'view').grant('folder', F, 'group:board', 'full');
    expect(level(w, person('x', ['board']), 'report', R)).toBe('full');
    for (const who of [ben, eve, NOBODY_KNOWN]) expect(level(w, who, 'report', R)).toBe('view');
  });

  it('the highest of several groups and the own grant counts, in any order', () => {
    w.grant('report', R, 'group:a', 'view')
      .grant('report', R, 'group:b', 'edit')
      .grant('folder', G, 'user:ben', 'full');
    expect(level(w, person('x', ['a', 'b']), 'report', R)).toBe('edit');
    expect(level(w, person('x', ['b', 'a']), 'report', R)).toBe('edit');
    expect(level(w, person('ben', ['a']), 'report', R)).toBe('full');
  });

  it('a principal is matched by its kind and its whole name', () => {
    w.grant('report', R, 'group:ben', 'full').grant('report', R, 'user:sales', 'full');
    expect([ben, eve, person('Ben'), person('x', ['Ben'])].map((p) => level(w, p, 'report', R))).toEqual([
      null,
      null,
      null,
      null,
    ]);
  });
});

describe('owners, roles and nobody', () => {
  it('the owner of the object or of any folder above has full, and no grant lowers that', () => {
    const w = new World().folder(G, null, 'gil').folder(F, G, 'fay').report(R, F, 'ana');
    w.grant('report', R, 'user:ana', 'view')
      .grant('report', R, 'user:gil', 'view')
      .grant('folder', F, 'everyone', 'view');
    expect(['ana', 'fay', 'gil', 'x'].map((s) => level(w, person(s), 'report', R))).toEqual([
      'full',
      'full',
      'full',
      'view',
    ]);
    expect(level(w, person('ana'), 'folder', F)).toBe('view');
  });

  it('an owner lowered to Viewer has view, an Admin full on everything, and no match is no access', () => {
    const w = new World().folder(F).report(R, F, 'ana');
    expect(level(w, person('ana', [], 'viewer'), 'report', R)).toBe('view');
    for (const role of ROLE_ORDER)
      expect(level(w, person('x', ['sales'], role), 'report', R)).toBe(role === 'admin' ? 'full' : null);
  });

  it('no owner is nobody: a missing subject never owns what has no recorded owner', () => {
    const w = new World().folder(F, null, null).report(R, F).report(11).dashboard(12).folder(3, null, null);
    for (const role of ['viewer', 'explorer', 'developer'] as const) {
      for (const [kind, id] of [
        ['folder', F],
        ['report', R],
        ['report', 11],
        ['dashboard', 12],
        ['folder', 3],
      ] as const)
        expect(level(w, person(null, [], role), kind, id), `${role} ${kind} ${id}`).toBeNull();
    }
    // A stored empty owner or a grant to a person named "null" is not one either.
    w.report(13, null, '').grant('report', 13, 'user:null', 'full');
    expect(level(w, person(null), 'report', 13)).toBeNull();
  });

  it('folders that are not one tree are an error, never an answer', () => {
    const loop = new World().folder(1, 2).folder(2, 1).report(R, 1).report(11, 99);
    expect(() => level(loop, NOBODY_KNOWN, 'report', R)).toThrow('not one tree');
    expect(() => level(loop, NOBODY_KNOWN, 'report', 11)).toThrow('not one tree');
  });
});

describe('whose access (contentIdentity)', () => {
  const session = (role: Role, viewAs: unknown): Parameters<typeof contentIdentity>[0] => ({
    claims: { groups: ['own'], roles: [role], country: null },
    viewAs,
    userSub: 'ana',
  });
  const context = (role: Role): ViewAsContext => ({ role, groups: ['shown'], country: null });

  it('without a context: the person, their role and groups', () => {
    expect(contentIdentity(session('explorer', null))).toEqual({ role: 'explorer', groups: ['own'], sub: 'ana' });
  });

  it.each(ROLE_ORDER)('a context of the role %s: its role and groups, and no subject', (role) => {
    expect(contentIdentity(session('admin', context(role)))).toEqual({ role, groups: ['shown'], sub: null });
  });

  it('a context that fails the validator is a Viewer of no group, without a subject', () => {
    expect(contentIdentity(session('admin', { role: 'root' }))).toEqual({ role: 'viewer', groups: [], sub: null });
  });

  it('a stored context is none once the real role is no longer admin: the own ownership counts', () => {
    const who = contentIdentity(session('explorer', context('viewer')));
    expect(who).toEqual({ role: 'explorer', groups: ['own'], sub: 'ana' });
    expect(level(new World().report(R, null, 'ana'), who, 'report', R)).toBe('full');
  });

  it('the ownership and personal grants of an admin do not count under a context, whose group and everyone do', () => {
    const w = new World().folder(F, null, 'ana').report(R, F, 'ana').report(11).report(12);
    w.grant('report', R, 'user:ana', 'full')
      .grant('report', 11, 'group:shown', 'edit')
      .grant('report', 12, 'group:own', 'full');
    for (const role of ['viewer', 'explorer', 'developer'] as const) {
      const who = contentIdentity(session('admin', context(role)));
      expect([level(w, who, 'report', R), level(w, who, 'folder', F), level(w, who, 'report', 12)]).toEqual([
        null,
        null,
        null,
      ]);
      expect(level(w, who, 'report', 11)).toBe(role === 'viewer' ? 'view' : 'edit');
    }
    expect(level(w, contentIdentity(session('admin', context('admin'))), 'report', R)).toBe('full');
  });
});

describe('the move cases of ADR 0041', () => {
  const sales = person('sue', ['sales']);
  const marketing = person('max', ['marketing']);
  const rob = person('rob');

  it('a: a dashboard without an owner, out of an open folder to Home, stays open', () => {
    const w = new World().folder(F).dashboard(R, F).grant('folder', F, 'everyone', 'full');
    expect(move(w, 'dashboard', R, null)).toEqual(['everyone null->full']);
    for (const who of [sales, rob, NOBODY_KNOWN]) expect(level(w, who, 'dashboard', R)).toBe('full');
  });

  it('b: a folder with its contents to Home: the folder gets the grant, the contents inherit it', () => {
    const w = new World().folder(F).folder(3, F).folder(4, 3).report(R, 4).grant('folder', F, 'everyone', 'full');
    expect(move(w, 'folder', 3, null)).toEqual(['everyone null->full']);
    expect([w.grantsOf('folder', 4), w.grantsOf('report', R)]).toEqual([[], []]);
    for (const [kind, id] of [
      ['folder', 3],
      ['folder', 4],
      ['report', R],
    ] as const)
      expect(level(w, NOBODY_KNOWN, kind, id)).toBe('full');
  });

  it('c: from one shared folder to another: the old group and the old folder owner keep, the new group gains', () => {
    const w = new World().folder(F, null, 'rob').folder(G).report(R, F, 'ana');
    w.grant('folder', F, 'group:sales', 'edit').grant('folder', G, 'group:marketing', 'view');
    expect(move(w, 'report', R, G)).toEqual(['group:sales null->edit', 'user:rob null->full']);
    expect([sales, rob, marketing, person('ana'), NOBODY_KNOWN].map((p) => level(w, p, 'report', R))).toEqual([
      'edit',
      'full',
      'view',
      'full',
      null,
    ]);
  });

  it('d: into a folder that gives the same group less: the group keeps its level on this object', () => {
    const w = new World().folder(F).folder(G).report(R, F).report(11, G);
    w.grant('folder', F, 'group:sales', 'edit').grant('folder', G, 'group:sales', 'view');
    move(w, 'report', R, G);
    expect([level(w, sales, 'report', R), level(w, sales, 'report', 11)]).toEqual(['edit', 'view']);
    expect(level(w, NOBODY_KNOWN, 'report', R)).toBeNull();
  });

  it('e: an open report into a private folder is still open to everyone', () => {
    const w = new World().folder(G, null, 'hal').report(R).grant('report', R, 'everyone', 'full');
    expect(move(w, 'report', R, G)).toEqual([]);
    for (const who of [sales, rob, NOBODY_KNOWN]) expect(level(w, who, 'report', R)).toBe('full');
  });

  it('f: a former folder owner keeps full on the folder and what inherits, and drops on what holds its own grant', () => {
    const w = new World().folder(F, null, 'rob').folder(3, F, 'sam').folder(4, 3, 'sam').report(R, 3, 'sam');
    w.grant('folder', F, 'everyone', 'full').grant('report', R, 'everyone', 'view');
    expect(level(w, rob, 'report', R)).toBe('full');
    expect(level(w, NOBODY_KNOWN, 'report', R)).toBe('view');
    expect(move(w, 'folder', 3, null)).toEqual(['everyone null->full']);
    expect([level(w, rob, 'folder', 3), level(w, rob, 'folder', 4), level(w, rob, 'report', R)]).toEqual([
      'full',
      'full',
      'view',
    ]);
    expect([level(w, NOBODY_KNOWN, 'folder', 3), level(w, NOBODY_KNOWN, 'report', R)]).toEqual(['full', 'view']);
    expect(level(w, person('sam'), 'report', R)).toBe('full');
  });

  it("g: a former folder owner's lower grant on the folder is replaced by full", () => {
    const w = new World().folder(F, null, 'eve').folder(3, F, 'sam').grant('folder', 3, 'user:eve', 'view');
    expect(move(w, 'folder', 3, null)).toEqual(['user:eve view->full']);
    expect(w.grantsOf('folder', 3)).toEqual(['user:eve full']);
    expect([level(w, person('eve'), 'folder', 3), level(w, NOBODY_KNOWN, 'folder', 3)]).toEqual(['full', null]);
  });

  it('h: the same with a grant on a report inside: full on the folder, the report keeps its grant', () => {
    const w = new World().folder(F, null, 'rob').folder(3, F, 'sam').report(R, 3, 'sam').report(11, 3);
    w.grant('report', R, 'user:rob', 'view');
    expect(move(w, 'folder', 3, null)).toEqual(['user:rob null->full']);
    expect([level(w, rob, 'folder', 3), level(w, rob, 'report', 11), level(w, rob, 'report', R)]).toEqual([
      'full',
      'full',
      'view',
    ]);
    for (const [kind, id] of [
      ['folder', 3],
      ['report', R],
    ] as const)
      expect(level(w, NOBODY_KNOWN, kind, id)).toBeNull();
  });

  it('an owner gets no grant who owns the object or a folder above the new place, or keeps full there', () => {
    const own = new World().folder(F, null, 'rob').report(R, F, 'rob');
    expect(move(own, 'report', R, null)).toEqual([]);
    const above = new World().folder(F, null, 'rob').folder(G, null, 'rob').report(R, F);
    expect(move(above, 'report', R, G)).toEqual([]);
    const granted = new World().folder(F, null, 'rob').folder(G).report(R, F).grant('folder', G, 'user:rob', 'full');
    expect(move(granted, 'report', R, G)).toEqual([]);
    // An inherited lower grant of the owner's own is not copied beside the full one.
    const lower = new World().folder(F, null, 'rob').report(R, F).grant('folder', F, 'user:rob', 'edit');
    expect(move(lower, 'report', R, null)).toEqual(['user:rob null->full']);
  });

  it('within one tree nothing is copied that is still inherited, and a narrowing travels with the object', () => {
    const w = new World().folder(G, null, 'gil').folder(F, G).folder(3, G).report(R, F);
    w.grant('folder', G, 'everyone', 'view')
      .grant('folder', F, 'group:sales', 'full')
      .grant('report', R, 'group:sales', 'view');
    expect(move(w, 'report', R, 3)).toEqual([]);
    expect([level(w, sales, 'report', R), level(w, person('gil'), 'report', R)]).toEqual(['view', 'full']);
  });

  it('nobody drops on the moved object, over many made-up trees', () => {
    // A small fixed generator, so that a failure can be repeated.
    let seed = 7;
    const pick = <T>(list: readonly T[]): T => {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      return list[Math.floor((seed / 2147483648) * list.length)] as T;
    };
    const people = ['a', 'b', 'c'].flatMap((s) => [person(s), person(s, ['g']), person(s, ['g', 'h'])]);
    const order = [null, 'view', 'edit', 'full'];
    for (let n = 0; n < 2000; n++) {
      const w = new World();
      for (let id = 1; id <= 6; id++) w.folder(id, id === 1 ? null : pick([null, id - 1, 1]), pick(['a', 'b', 'c']));
      w.report(R, pick([null, 3, 5, 6]), pick([null, 'a', 'b']));
      for (let i = 0; i < 6; i++) {
        const [kind, id] = pick([['report', R] as const, ...[1, 2, 3, 4, 5, 6].map((f) => ['folder', f] as const)]);
        const who = pick(['everyone', 'group:g', 'group:h', 'user:a', 'user:b', 'user:c']);
        const held = w.grantsOf(kind, id).some((g) => g.startsWith(`${who} `));
        if (!held) w.grant(kind, id, who, pick(['view', 'edit', 'full'] as const));
      }
      const before = people.map((p) => level(w, p, 'report', R));
      move(w, 'report', R, pick([null, 2, 4, 6]));
      people.forEach((p, i) => {
        expect(order.indexOf(level(w, p, 'report', R)), `tree ${n}, ${JSON.stringify(p)}`).toBeGreaterThanOrEqual(
          order.indexOf(before[i] ?? null),
        );
      });
    }
  });
});

describe('the class of every entry of the permission table', () => {
  it('no entry is without a class, and no class without an entry', () => {
    expect(classProblems(ROUTE_TABLE)).toEqual([]);
    expect(CONTENT_CLASSES.size).toBe(ROUTE_TABLE.length);
  });

  it('a made-up entry, and a class whose entry is gone, make the walk fail', () => {
    const more: RouteEntry[] = [
      ...ROUTE_TABLE,
      { method: 'GET', path: '/api/made-up/:id', permission: 'content.read' },
    ];
    expect(classProblems(more)).toEqual(['no class for GET /api/made-up/:id']);
    const fewer = ROUTE_TABLE.filter((e) => tableEntryName(e) !== 'PUT /api/reports/:id');
    expect(classProblems(fewer)).toEqual(['no entry for PUT /api/reports/:id']);
  });

  it('what each entry needs, as ADR 0041 lists it; HEAD needs what GET does', () => {
    const needed = [...CONTENT_CLASSES].flatMap(([name, c]) =>
      typeof c === 'object' && 'needs' in c
        ? [`${name} ${c.needs} ${c.on}`]
        : typeof c === 'string'
          ? [`${name} ${c}`]
          : [],
    );
    expect(needed).toEqual([
      'GET /api/reports list',
      'HEAD /api/reports list',
      'GET /api/reports/:id view report',
      'HEAD /api/reports/:id view report',
      'GET /api/reports/:id/delivery view report',
      'HEAD /api/reports/:id/delivery view report',
      'PUT /api/reports/:id/delivery view report',
      'DELETE /api/reports/:id/delivery view report',
      'POST /api/reports/:id/delivery/now view report',
      'GET /api/dashboards/:id/delivery view dashboard',
      'HEAD /api/dashboards/:id/delivery view dashboard',
      'PUT /api/dashboards/:id/delivery view dashboard',
      'DELETE /api/dashboards/:id/delivery view dashboard',
      'POST /api/dashboards/:id/delivery/now view dashboard',
      'GET /api/reports/:id/alerts view report',
      'HEAD /api/reports/:id/alerts view report',
      'POST /api/reports/:id/alerts view report',
      'PUT /api/reports/:id/alerts/:alertId view report',
      'DELETE /api/reports/:id/alerts/:alertId view report',
      'POST /api/reports/:id/alerts/:alertId/check view report',
      'POST /api/reports create',
      'PUT /api/reports/:id edit report',
      'DELETE /api/reports/:id full report',
      'GET /api/folders list',
      'HEAD /api/folders list',
      'POST /api/workbooks/:id/duplicate view folder',
      'POST /api/folders create',
      'PUT /api/folders/:id edit folder',
      'DELETE /api/folders/:id full folder',
      'GET /api/dashboards list',
      'HEAD /api/dashboards list',
      'GET /api/dashboards/:id view dashboard',
      'HEAD /api/dashboards/:id view dashboard',
      'POST /api/dashboards create',
      'PUT /api/dashboards/:id edit dashboard',
      'DELETE /api/dashboards/:id full dashboard',
      'POST /api/dashboards/:id/items edit dashboard',
      'PUT /api/dashboards/:id/items/:itemId edit dashboard',
      'DELETE /api/dashboards/:id/items/:itemId edit dashboard',
      'PUT /api/dashboards/:id/order edit dashboard',
      'GET /api/dashboards/:id/draft edit dashboard',
      'HEAD /api/dashboards/:id/draft edit dashboard',
      'PUT /api/dashboards/:id/draft edit dashboard',
      'GET /api/dashboards/:id/versions edit dashboard',
      'HEAD /api/dashboards/:id/versions edit dashboard',
      'POST /api/dashboards/:id/publish edit dashboard',
      'POST /api/reports/:id/download view report',
      'POST /api/dashboards/:id/download view dashboard',
      'POST /api/dashboards/:id/restore edit dashboard',
      'GET /api/dashboards/:id/export view dashboard',
      'HEAD /api/dashboards/:id/export view dashboard',
      'POST /api/content/apply create',
      'GET /api/dashboard-links/:slug view dashboard',
      'HEAD /api/dashboard-links/:slug view dashboard',
      'PUT /api/dashboards/:id/slug edit dashboard',
      'GET /api/dashboards/:id/presets view dashboard',
      'HEAD /api/dashboards/:id/presets view dashboard',
      'POST /api/dashboards/:id/presets view dashboard',
      'PUT /api/dashboards/:id/presets/:presetId view dashboard',
      'DELETE /api/dashboards/:id/presets/:presetId view dashboard',
      'GET /api/reports/:id/grants full report',
      'HEAD /api/reports/:id/grants full report',
      'PUT /api/reports/:id/grants full report',
      'GET /api/dashboards/:id/grants full dashboard',
      'HEAD /api/dashboards/:id/grants full dashboard',
      'PUT /api/dashboards/:id/grants full dashboard',
      'GET /api/folders/:id/grants full folder',
      'HEAD /api/folders/:id/grants full folder',
      'PUT /api/folders/:id/grants full folder',
    ]);
    const exempt = [...CONTENT_CLASSES.values()].filter((c) => typeof c === 'object' && 'exempt' in c);
    for (const c of exempt) expect(c.exempt.length).toBeGreaterThan(10);
  });

  it('a content route cannot be registered for an entry without a class, or an exempt one', () => {
    const handler = (): Promise<void> => Promise.resolve();
    expect(() => contentRoute('GET', '/api/made-up', vi.fn(), handler)).toThrow('no class of a content route');
    expect(() => contentRoute('GET', '/api/me', vi.fn(), handler)).toThrow('no class of a content route');
  });
});

describe('through the app', () => {
  const app = new TestApp();
  beforeAll(() => app.start());
  afterAll(() => app.stop());
  beforeEach(() => app.reset());
  const REFUSED = [403, { error: 'Not allowed for this content' }];
  const CHANGES = new Set<string>([
    ALERT_SQL.insert,
    ALERT_SQL.delete,
    ACCESS_SQL.setGrant,
    ACCESS_SQL.removeGrant,
    AUDIT_SQL.insert,
    FOLDER_SQL.insert,
    FOLDER_SQL.copyTab,
    FOLDER_SQL.workbook,
    FOLDER_SQL.reorder,
    FOLDER_SQL.update,
    FOLDER_SQL.delete,
    LINK_SQL.set,
    PRESET_SQL.insert,
    PRESET_SQL.update,
    PRESET_SQL.delete,
    REPORT_SQL.insert,
    REPORT_SQL.update,
    REPORT_SQL.place,
    REPORT_SQL.deleteItems,
    REPORT_SQL.delete,
    DASHBOARD_SQL.insert,
    DASHBOARD_SQL.update,
    DASHBOARD_SQL.place,
    DASHBOARD_SQL.deleteItems,
    DASHBOARD_SQL.delete,
    DASHBOARD_SQL.addItem,
    DASHBOARD_SQL.touch,
    DASHBOARD_SQL.updateItem,
    DASHBOARD_SQL.removeItem,
    DASHBOARD_SQL.position,
    'COMMIT',
  ]);
  const changed = (): string[] => app.texts().filter((t) => CHANGES.has(t));

  const REPORT = { name: 'x', query_kind: 'json', query: {} };
  /** One request per entry with a needed level: its body, and the kind its path names. */
  const BODIES: Record<string, unknown> = {
    'PUT /api/reports/:id/alerts/:alertId': { schedule: null },
    'POST /api/reports/:id/alerts': { measure: 'made.up', rule: { kind: 'unusual' } },
    'PUT /api/reports/:id/grants': { principal_type: 'group', principal: 'sales', level: 'view' },
    'PUT /api/dashboards/:id/grants': { principal_type: 'group', principal: 'sales', level: 'view' },
    'PUT /api/folders/:id/grants': { principal_type: 'group', principal: 'sales', level: 'view' },
    'PUT /api/reports/:id': REPORT,
    'POST /api/workbooks/:id/duplicate': { name: 'Copy' },
    'PUT /api/folders/:id': { name: 'x' },
    'PUT /api/dashboards/:id': { name: 'x' },
    'POST /api/dashboards/:id/items': { report_id: ID },
    'PUT /api/dashboards/:id/items/:itemId': { width: 2 },
    'PUT /api/dashboards/:id/draft': {
      revision: 1,
      change: {
        method: 'PUT',
        path: `/api/dashboards/${ID}`,
        body: { name: 'new', description: '', date_range: null },
      },
    },
    'POST /api/dashboards/:id/publish': { revision: 1 },
    'POST /api/reports/:id/download': { format: 'pdf' },
    'POST /api/dashboards/:id/download': { format: 'png' },
    'POST /api/dashboards/:id/restore': { revision: 1, number: 1 },
    'PUT /api/dashboards/:id/slug': { slug: 'target' },
    'PUT /api/dashboards/:id/order': { itemIds: [ID] },
    'POST /api/dashboards/:id/presets': { name: 'filter', view: '', shared: false },
    'PUT /api/dashboards/:id/presets/:presetId': { name: 'filter', view: '' },
  };
  const NEEDED = [...CONTENT_CLASSES].flatMap(([name, c]) =>
    typeof c === 'object' && 'needs' in c ? [{ name, needs: c.needs, on: c.on }] : [],
  );
  const request = (name: string): [string, string, unknown] => {
    const [method, path] = name.split(' ') as [string, string];
    return [method, path.replace(/:[a-zA-Z]+/g, String(ID)), BODIES[name]];
  };

  it('declines parameterized report downloads after checking content and SQL access', async () => {
    const developer = await app.session('developer');
    const explorer = await app.session('explorer');
    const path = '/api/reports/' + String(ID) + '/download';
    const report = app.world.reports[0]!;
    Object.assign(report, {
      query_kind: 'sql',
      query: { sql: 'SELECT :region', params: [{ name: 'region', default: 'private' }] },
    });
    app.world.grants = [];
    expect((await app.send(developer, 'POST', path, { format: 'pdf' })).status).toBe(403);
    app.world.grant('report', ID, 'everyone', 'view');
    expect((await app.send(explorer, 'POST', path, { format: 'pdf' })).status).toBe(403);
    for (const format of ['pdf', 'png']) {
      const response = await app.send(developer, 'POST', path, { format });
      expect(response.status).toBe(409);
      expect(JSON.stringify(response.body)).not.toContain('private');
    }
    report.query = { sql: 'SELECT 1', params: [] };
    expect((await app.send(developer, 'POST', path, { format: 'pdf' })).status).toBe(503);
  });

  it.each(NEEDED)(
    '$name needs $needs: refused without a grant and with each lower level, allowed with it',
    async (e) => {
      const s = await app.session('explorer');
      const [method, path, body] = request(e.name);
      const levels: (Level | null)[] = [null, 'view', 'edit', 'full'];
      for (const have of levels) {
        app.reset();
        if (e.name.startsWith(method + ' /api/dashboards/:id/delivery'))
          Object.assign(app.world.dashboards[0]!, { published_version: 1 });
        if (/\/(draft|restore|publish|versions|export)$/.test(e.name))
          Object.assign(app.world.dashboards[0]!, {
            revision: 1,
            published_version: 1,
            document: {
              formatVersion: 1,
              title: 'D',
              description: '',
              settings: { timeZone: null, crossFilter: false, dateRange: null },
              widgets: [],
            },
          });
        if (e.name.endsWith('/duplicate')) app.world.folders[0]!.workbook_tabs = [];
        app.world.grants = [];
        app.world.grant('report', ID, 'everyone', 'full'); // what a tile shows; the object under test is set next
        app.world.grants = app.world.grants.filter((g) => g[`${e.on}_id`] !== ID);
        if (have) app.world.grant(e.on, ID, 'user:made-up-sub-explorer', have);
        const a = await app.send(s, method, path, body);
        if (levels.indexOf(have) >= levels.indexOf(e.needs)) {
          if (e.name.endsWith('/download'))
            expect(a.status).toBe(503); // Passed access checks, renderer absent.
          else if (e.name === 'PUT /api/reports/:id/alerts/:alertId')
            expect(a.status).toBe(404); // The report is visible, but the fixture has no personal schedule.
          else if (e.name.includes('/delivery') && method !== 'GET' && method !== 'HEAD')
            // This fixture has no schedule or delivery body. Successful writes use standaloneRoutes.
            expect(a.status).toBe(method === 'POST' ? 409 : method === 'DELETE' ? 404 : 400);
          else expect(a.status, `with ${String(have)}`).toBeLessThan(300);
          expect(app.audit.records, `with ${String(have)}`).toEqual([]);
          continue;
        }
        if (e.name.endsWith('/dashboard-links/:slug')) {
          expect([a.status, a.body]).toEqual([404, method === 'HEAD' ? undefined : { error: 'Not found' }]);
        } else
          expect([a.status, a.body], `with ${String(have)}`).toEqual(method === 'HEAD' ? [403, undefined] : REFUSED);
        expect(changed()).toEqual([]);
        expect(app.texts().at(-1)).toBe('ROLLBACK');
      }
    },
  );

  it('a refusal is recorded once per entry with its own name, HEAD included, and is never cached', async () => {
    app.world.grants = [];
    const s = await app.session('explorer');
    Object.assign(app.world.dashboards[0]!, { published_version: 1 });
    for (const e of [...NEEDED, ...NEEDED]) await app.send(s, ...request(e.name));
    expect(app.audit.records.map((r) => `${r.action} ${String(r.objectId)} ${JSON.stringify(r.detail)}`)).toEqual(
      NEEDED.map((e) => `refused ${e.name} {"role":"explorer"}`),
    );
    const a = await app.raw(s, 'GET', `/api/reports/${ID}`);
    expect([a.status, a.headers['cache-control']]).toEqual([403, 'no-store']);
  });

  it('a missing object answers as before, whatever the person may do', async () => {
    app.world.grants = [];
    const s = await app.session('explorer');
    for (const [method, path, status] of [
      ['GET', '/api/reports/42', 404],
      ['PUT', '/api/reports/42', 404],
      ['DELETE', '/api/reports/42', 204],
      ['GET', '/api/dashboards/42', 404],
      ['DELETE', '/api/dashboards/42', 204],
      ['DELETE', '/api/folders/42', 204],
    ] as const)
      expect((await app.send(s, method, path, method === 'PUT' ? REPORT : undefined)).status, path).toBe(status);
    expect(app.audit.records).toEqual([]);
  });

  it('a Viewer who holds full is refused by the role, before the content is read', async () => {
    const a = await app.send(await app.session('viewer'), 'DELETE', `/api/reports/${ID}`);
    expect([a.status, a.body]).toEqual([403, { error: 'Not allowed for your role' }]);
    expect(app.seen).toEqual([]);
  });

  it.each([
    ['report', 'reports', 'folder_id', { folder_id: 5 }],
    ['report', 'reports', 'folder_id', { ...REPORT, folder_id: 5 }],
    ['dashboard', 'dashboards', 'folder_id', { folder_id: 5 }],
    ['dashboard', 'dashboards', 'folder_id', { name: 'x', folder_id: 5 }],
    ['folder', 'folders', 'parent_id', { parent_id: 5 }],
    ['folder', 'folders', 'parent_id', { name: 'x', parent_id: 5 }],
  ] as const)(
    'moving a %s by %s/:id with %s in %j: the lock is the first statement, full on it and edit on the destination',
    async (kind, path, key, body) => {
      const s = await app.session('explorer');
      const attempt = async (own: Level, destination: Level | null, to: object = body) => {
        app.reset();
        app.world.folder(5).folder(6);
        app.world.grants = [];
        app.world.grant(kind, ID, 'everyone', own);
        if (destination) app.world.grant('folder', 5, 'everyone', destination);
        return app.send(s, 'PUT', `/api/${path}/${ID}`, to);
      };
      for (const [own, destination] of [
        ['edit', 'full'],
        ['full', 'view'],
        ['full', null],
      ] as const) {
        const a = await attempt(own, destination);
        expect([a.status, a.body], `${own} and ${String(destination)}`).toEqual(REFUSED);
        expect(changed()).toEqual([]);
      }
      expect((await attempt('full', 'edit')).status).toBe(200);
      expect(app.texts().slice(0, 2)).toEqual(['BEGIN', FOLDER_SQL.lock]);
      // Home needs nothing: the object is there already, so no move, and edit is enough; the lock comes first all the same.
      const home = await attempt('edit', null, { ...body, [key]: null });
      expect(home.status).toBe(200);
      expect(app.texts().slice(0, 2)).toEqual(['BEGIN', FOLDER_SQL.lock]);
      const missing = await attempt('full', null, { ...body, [key]: 77 });
      expect([missing.status, missing.body]).toEqual([404, { error: 'Referenced item not found' }]);
    },
  );

  it('a new folder needs edit on its parent, and nothing at the top level', async () => {
    const s = await app.session('explorer');
    const create = (body: unknown) => app.send(s, 'POST', '/api/folders', body);
    app.world.grants = [];
    app.world.grant('folder', ID, 'everyone', 'view');
    const refused = await create({ name: 'x', parent_id: ID });
    expect([refused.status, refused.body]).toEqual(REFUSED);
    expect(changed()).toEqual([]);
    app.world.grants = [];
    app.world.grant('folder', ID, 'everyone', 'edit');
    const inside = await create({ name: 'x', parent_id: ID });
    // The person made it, so full; everyone inherits edit.
    expect([inside.status, inside.body]).toMatchObject([201, { access: 'full', everyone_access: 'edit' }]);
    expect((await create({ name: 'x' })).status).toBe(201);
  });

  it('a tile needs view on its report, and the refusal adds nothing', async () => {
    const s = await app.session('explorer');
    app.world.grants = app.world.grants.filter((g) => g.report_id === null);
    const add = () => app.send(s, 'POST', `/api/dashboards/${ID}/items`, { report_id: ID });
    const a = await add();
    expect([a.status, a.body]).toEqual(REFUSED);
    expect(changed()).toEqual([]);
    app.world.grant('report', ID, 'everyone', 'view');
    expect((await add()).status).toBe(201);
  });

  it('lists hold only what the person may view, with their access, and ask for the grants once', async () => {
    app.world = new World().folder(1).folder(2).folder(3, 2);
    app.world.grant('folder', 1, 'everyone', 'view').grant('folder', 3, 'group:made-up', 'edit');
    for (let i = 10; i < 40; i++) app.world.report(i, i % 2 ? 1 : 2).dashboard(i, i % 2 ? 1 : 3);
    const s = await app.session('explorer', null, { groups: ['made-up'] });
    const list = async (path: string) => (await app.send(s, 'GET', `/api/${path}`)).body as Record<string, unknown>[];
    const reports = await list('reports');
    expect(reports.map((r) => r.id)).toEqual(Array.from({ length: 15 }, (_, i) => 11 + 2 * i));
    expect(new Set(reports.map((r) => `${String(r.access)} ${String(r.everyone_access)}`))).toEqual(
      new Set(['view view']),
    );
    expect(app.texts().filter((t) => t === ACCESS_SQL.grants)).toHaveLength(1);
    const dashboards = await list('dashboards');
    expect(dashboards).toHaveLength(30);
    expect(dashboards[0]).toMatchObject({ id: 10, folder_id: 3, access: 'edit', everyone_access: null });
    // Folder 3 is in the hidden folder 2: it comes to the top level with that id, and no name of it.
    const folders = await list('folders');
    expect(folders).toMatchObject([
      { id: 1, access: 'view', children: [] },
      { id: 3, parent_id: 2, access: 'edit', everyone_access: null, children: [] },
    ]);
    expect(JSON.stringify(folders)).not.toContain('"f2"');
  });

  it('a tile whose report the person may not view keeps its place without the report, and is counted', async () => {
    app.world.report(42).dashboard(43);
    app.world.grant('dashboard', 43, 'everyone', 'edit');
    app.world.tiles = [
      { id: 7, dashboard_id: 43, report_id: 42, position: 0, width: 2 },
      { id: 8, dashboard_id: 43, report_id: ID, position: 1, width: 1 },
    ];
    const s = await app.session('explorer');
    const one = (await app.send(s, 'GET', '/api/dashboards/43')).body as { items: unknown[] };
    expect(one.items[0]).toEqual({ id: 7, position: 0, width: 2, report: null });
    expect(one.items[1]).toMatchObject({ id: 8, report: { id: ID, access: 'full', everyone_access: 'full' } });
    const all = (await app.send(s, 'GET', '/api/dashboards')).body as { id: number; item_count: number }[];
    expect(all.find((d) => d.id === 43)?.item_count).toBe(2);
    const hidden = await app.send(s, 'PUT', '/api/dashboards/43/items/7', { width: 1 });
    expect([hidden.status, hidden.body]).toMatchObject([200, { id: 7, report_id: null, width: 1 }]);
    const shown = await app.send(s, 'PUT', '/api/dashboards/43/items/8', { width: 2 });
    expect([shown.status, shown.body]).toMatchObject([200, { id: 8, report_id: ID, width: 2 }]);
  });

  it('under a context the admin opens what the context may, and none of their own or of nobody', async () => {
    const own = { sub: 'made-up-owner' };
    app.world = new World().folder(1, null, null).report(1, null, null).report(2, 1, null).report(3, null, own.sub);
    app.world.report(4).grant('report', 3, `user:${own.sub}`, 'full').grant('report', 4, 'group:shown', 'edit');
    for (const role of ['viewer', 'explorer', 'developer'] as const) {
      const s = await app.session('admin', { role, groups: ['shown'], country: null }, own);
      const list = (await app.send(s, 'GET', '/api/reports')).body as { id: number }[];
      expect(
        list.map((r) => r.id),
        role,
      ).toEqual([4]);
      expect((await app.send(s, 'GET', '/api/folders')).body).toEqual([]);
      for (const id of [1, 2, 3]) expect((await app.send(s, 'GET', `/api/reports/${id}`)).status).toBe(403);
      expect((await app.send(s, 'GET', '/api/reports/4')).status).toBe(200);
    }
    for (const context of [null, { role: 'admin' as const, groups: [], country: null }]) {
      const s = await app.session('admin', context, own);
      expect((await app.send(s, 'GET', '/api/reports')).body).toHaveLength(4);
    }
  });

  it('a move writes its record and one per grant it copies, all in the change', async () => {
    app.world = new World()
      .folder(1, null, 'rob')
      .folder(2)
      .report(R, 1, 'ana')
      .grant('folder', 1, 'group:sales', 'edit');
    app.world.grant('folder', 2, 'everyone', 'edit').grant('folder', 1, 'everyone', 'full');
    const s = await app.session('explorer');
    const a = await app.send(s, 'PUT', `/api/reports/${R}`, { folder_id: 2 });
    expect([a.status, a.body]).toMatchObject([200, { folder_id: 2, access: 'full', everyone_access: 'full' }]);
    const grant = (type: string, principal: string | null, to: string): unknown[] => [
      'report.grant',
      'ok',
      'report',
      String(R),
      JSON.stringify({ principal_type: type, principal, level: to, previous_level: null }),
    ];
    expect(app.records()).toEqual([
      ['report.move', 'ok', 'report', String(R), '{"from_folder_id":1,"to_folder_id":2}'],
      grant('everyone', null, 'full'),
      grant('group', 'sales', 'edit'),
    ]);
    expect(app.world.grantsOf('report', R)).toEqual(['everyone full', 'group:sales edit']);
    expect(app.texts().at(-1)).toBe('COMMIT');
  });
});
