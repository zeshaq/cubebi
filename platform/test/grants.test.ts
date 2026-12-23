import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { ACCESS_SQL } from '../src/contentAccess.js';
import { FOLDER_SQL } from '../src/routes/folders.js';
import { PEOPLE_SQL } from '../src/routes/people.js';
import { REPORT_SQL } from '../src/routes/reports.js';
import { TestApp } from './helpers/app.js';
import { World } from './helpers/content.js';

const path = '/api/reports/41/grants';
const group = { principal_type: 'group', principal: 'sales', level: 'view' };
const user = { principal_type: 'user', principal: 'u', level: 'edit' };
const everyone = { principal_type: 'everyone', principal: null, level: null };
const lockout = { status: 409, body: { error: 'This would remove your own full access' } };

describe('sharing through the app', () => {
  const app = new TestApp();
  beforeAll(() => app.start());
  afterAll(() => app.stop());
  beforeEach(() => app.reset());

  it.each([
    {},
    { ...group, principal: 'a/b' },
    { ...group, narrow: 1 },
    { ...group, level: 'owner' },
    { ...group, principal_type: 'any' },
    { ...group, extra: true },
    { ...everyone, principal: '' },
    { principal_type: 'everyone', level: 'edit' },
    { ...user, principal: 'x'.repeat(256) },
    { ...user, principal: 'a\0b' },
    { ...user, principal: '\ud800' },
  ])('rejects invalid grant %j', async (body) => {
    const a = await app.raw(await app.session('explorer'), 'PUT', path, body);
    expect([a.status, a.headers['cache-control'], app.texts()]).toEqual([400, 'no-store', []]);
  });

  it('locks in order and writes each real change and record exactly once', async () => {
    const s = await app.session('explorer');
    for (const level of ['view', 'view', 'edit', null, null]) {
      const a = await app.raw(s, 'PUT', path, { ...group, level });
      expect([a.status, a.headers['cache-control']]).toEqual([200, 'no-store']);
      expect((await app.send(s, 'GET', path)).body).toEqual(a.body);
    }
    expect(app.texts().slice(0, 5)).toEqual([
      'BEGIN',
      FOLDER_SQL.lock,
      REPORT_SQL.lock,
      ACCESS_SQL.folders,
      ACCESS_SQL.grants,
    ]);
    expect(app.records()).toEqual(
      [
        ['view', null],
        ['edit', 'view'],
        [null, 'edit'],
      ].map(([level, previous_level]) => [
        'report.grant',
        'ok',
        'report',
        '41',
        JSON.stringify({ ...group, level, previous_level }),
      ]),
    );
    expect(app.world.grantsOf('report', 41)).toEqual(['everyone full']);
  });

  it('requires a sign-in to add a user, names known people and allows removing an orphan', async () => {
    const s = await app.session('explorer');
    expect((await app.send(s, 'PUT', path, user)).status).toBe(400);
    app.answer = (text, values) =>
      text === PEOPLE_SQL.names ? { rows: [{ sub: 'u', username: 'alice' }] } : (app.world.answer(text, values) ?? {});
    expect((await app.send(s, 'PUT', path, user)).body).toMatchObject({
      grants: [{ principal_type: 'everyone' }, { ...user, username: 'alice' }],
    });
    app.answer = (text, values) => app.world.answer(text, values) ?? {};
    expect((await app.send(s, 'PUT', path, { ...user, level: null })).status).toBe(200);
    expect(app.world.grantsOf('report', 41)).toEqual(['everyone full']);
  });

  it('requires deliberate narrowing and keeps only the closest inherited grant with its hidden folder name redacted', async () => {
    app.world = new World()
      .folder(1, null, 'one')
      .folder(2, 1, 'two')
      .report(41, 2, 'owner')
      .grant('folder', 1, 'group:sales', 'full')
      .grant('folder', 2, 'group:sales', 'edit');
    const s = await app.session('explorer', null, { sub: 'owner', groups: ['other', 'a/b'] });
    expect(await app.send(s, 'PUT', path, group)).toEqual({
      status: 409,
      body: { error: 'This would lower existing access' },
    });
    const a = await app.send(s, 'PUT', path, { ...group, narrow: true });
    expect(a.body).toEqual({
      owners: ['owner', 'two', 'one'].map((sub, i) => ({
        sub,
        username: null,
        folder_id: [null, 2, 1][i],
        folder_name: null,
      })),
      admins_have_access: true,
      groups: ['other'],
      grants: [{ ...group, username: null }],
      inherited: [{ ...group, username: null, level: 'edit', folder_id: 2, folder_name: null }],
    });
    expect((await app.send(s, 'PUT', path, group)).status).toBe(200);
  });

  it('shows only missing reports visible to the caller and counts the others, once per report', async () => {
    app.world = new World()
      .dashboard(41, null, 'owner')
      .grant('dashboard', 41, 'group:sales', 'view')
      .report(1, null, 'owner')
      .report(2)
      .report(3)
      .report(4)
      .grant('report', 3, 'group:sales', 'view')
      .grant('report', 4, 'everyone', 'view');
    app.world.tiles = [1, 2, 2, 3, 4].map((report_id, id) => ({
      report_id,
      id,
      dashboard_id: 41,
      position: id,
      width: 1,
    }));
    const a = await app.send(await app.session('explorer', null, { sub: 'owner' }), 'GET', '/api/dashboards/41/grants');
    expect(a.body).toMatchObject({ grants: [{ ...group, reports_not_shared: { ids: [1], hidden: 1 } }] });
  });

  it('refuses additions at the cap but allows changes and removals', async () => {
    const s = await app.session('explorer');
    for (let i = 0; i < 99; i++) app.world.grant('report', 41, 'group:g' + String(i), 'edit');
    expect((await app.send(s, 'PUT', path, group)).status).toBe(409);
    for (const level of ['view', null])
      expect((await app.send(s, 'PUT', path, { ...group, principal: 'g0', level })).status).toBe(200);
    expect((await app.send(s, 'PUT', path, group)).status).toBe(200);
  });

  it('rolls back loss of full access', async () => {
    expect(await app.send(await app.session('explorer'), 'PUT', path, everyone)).toEqual(lockout);
    expect(app.texts().at(-1)).toBe('ROLLBACK');
  });

  it('rolls back an unaudited grant', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      app.auditAnswer = { rowCount: 0 };
      expect((await app.send(await app.session('explorer'), 'PUT', path, group)).status).toBe(500);
      expect(app.texts().at(-1)).toBe('ROLLBACK');
    } finally {
      log.mockRestore();
    }
  });

  it.each(['reports', 'dashboards', 'folders'])(
    'makes new %s private and checks the effective context',
    async (kind) => {
      const url = '/api/' + kind;
      const body = { name: 'x', ...(kind === 'reports' ? { query: {} } : {}) };
      const s = await app.session('admin', { role: 'explorer', groups: [], country: null });
      for (const everyone of [undefined, null, 'view', 'edit']) {
        expect(await app.send(s, 'POST', url, { ...body, everyone })).toEqual(lockout);
        expect(app.texts().at(-1)).toBe('ROLLBACK');
      }
      expect(await app.send(await app.session('explorer'), 'POST', url, body)).toMatchObject({
        status: 201,
        body: { access: 'full', everyone_access: null },
      });
    },
  );

  it.each(['reports', 'dashboards', 'folders'])(
    'adopts folder access only with a destination and retained full on %s',
    async (kind) => {
      const s = await app.session('explorer');
      const url = '/api/' + kind + '/41';
      const key = kind === 'folders' ? 'parent_id' : 'folder_id';
      app.world.folder(1).grant('folder', 1, 'everyone', 'edit');
      for (const body of [{ access: 'folder' }, { access: 'folder', [key]: null }, { access: 'bad', [key]: 1 }]) {
        expect((await app.send(s, 'PUT', url, body)).status).toBe(400);
      }
      expect(await app.send(s, 'PUT', url, { access: 'folder', [key]: 1 })).toEqual(lockout);
      expect(app.texts().at(-1)).toBe('ROLLBACK');
    },
  );

  it('an Explorer can remove grants on a Semantic SQL report in place, without a move or the query', async () => {
    app.world = new World()
      .folder(1)
      .report(41, 1, 'owner', 'sql')
      .grant('report', 41, 'everyone', 'full')
      .grant('report', 41, 'group:sales', 'edit');
    const a = await app.send(await app.session('explorer', null, { sub: 'owner' }), 'PUT', '/api/reports/41', {
      folder_id: 1,
      access: 'folder',
    });
    expect(a).toMatchObject({ status: 200, body: { query: null, access: 'full', everyone_access: null } });
    expect(app.world.grantsOf('report', 41)).toEqual([]);
    expect(app.records().map((r) => r[0])).toEqual(['report.update', 'report.grant', 'report.grant']);
  });

  it('marks only directly shared items, also for admins and effective groups under view-as', async () => {
    app.world = new World().folder(1).grant('folder', 1, 'group:sales', 'view');
    for (let id = 1; id <= 5; id++) app.world.report(id, 1, id === 5 ? 'u' : null);
    app.world
      .grant('report', 1, 'user:u', 'view')
      .grant('report', 2, 'group:sales', 'view')
      .grant('report', 3, 'everyone', 'view')
      .grant('report', 5, 'group:sales', 'view');
    const admin = await app.session('admin', null, { sub: 'u', groups: ['sales'] });
    const context = await app.session('admin', { role: 'explorer', groups: ['sales'], country: null }, { sub: 'u' });
    const flags = async (s: typeof admin) =>
      ((await app.send(s, 'GET', '/api/reports')).body as { shared_with_me: boolean }[]).map((r) => r.shared_with_me);
    expect(await flags(admin)).toEqual([true, true, false, false, false]);
    expect(await flags(context)).toEqual([false, true, false, false, true]);
  });
});
