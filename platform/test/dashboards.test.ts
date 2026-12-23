import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { AUDIT_SQL } from '../src/audit.js';
import { ACCESS_SQL } from '../src/contentAccess.js';
import { HttpError } from '../src/errors.js';
import { DASHBOARD_SQL, MAX_ORDER_IDS, orderIds, tileWidth } from '../src/routes/dashboards.js';
import { FOLDER_SQL } from '../src/routes/folders.js';
import { foreignKey, TestApp } from './helpers/app.js';

describe('reorder ids', () => {
  it('accepts an array of valid ids, also an empty one', () => {
    expect(orderIds([3, '2', 1])).toEqual([3, 2, 1]);
    expect(orderIds([])).toEqual([]);
    expect(orderIds(Array.from({ length: MAX_ORDER_IDS }, () => 1))).toHaveLength(MAX_ORDER_IDS);
  });

  it.each([undefined, null, 'x', 5, { 0: 1 }, Array.from({ length: MAX_ORDER_IDS + 1 }, () => 1)])(
    'refuses a value that is not an array of at most 1000 (%#)',
    (raw) => {
      expect(() => orderIds(raw)).toThrow(new HttpError(400, 'itemIds must be an array of at most 1000 ids'));
    },
  );

  it.each([[[1, 'abc']], [[1, 0]], [[1, 1.5]], [[null]]])('refuses a bad id in %j', (raw) => {
    expect(() => orderIds(raw)).toThrow('bad id');
  });
});

describe('tile width', () => {
  it('is 2 only for exactly 2', () => {
    expect(tileWidth(2)).toBe(2);
    for (const v of [1, 3, '2', undefined, null, 2.5]) expect(tileWidth(v)).toBe(1);
  });
});

describe('the tile statements', () => {
  it('name the report a tile points at (migration 0007), never the old column', () => {
    expect(DASHBOARD_SQL.addItem).toContain('(dashboard_id, report_id, width, position)');
    expect(Object.values(DASHBOARD_SQL).join(' ')).not.toMatch(/chart/);
  });
});

describe('the folder of a dashboard (plan 1.6 package 2, ADR 0040), through the app', () => {
  const app = new TestApp();
  beforeAll(() => app.start());
  afterAll(() => app.stop());
  beforeEach(() => {
    app.reset();
    // The dashboard is in folder 5; 6 is another. Both are open to everyone.
    app.world.folder(5).folder(6).grant('folder', 5, 'everyone', 'full').grant('folder', 6, 'everyone', 'full');
    app.world.dashboards = [];
    app.world.dashboard(41, 5);
  });
  const HELD = [FOLDER_SQL.lock, DASHBOARD_SQL.lock, ACCESS_SQL.folders, ACCESS_SQL.grants];
  const full = { name: 'apitest-unit-d', description: 'd', date_range: 'last 24 months' };

  it('a full save without folder_id leaves the place to the statement, which keeps it', async () => {
    expect((await app.send(await app.session('explorer'), 'PUT', '/api/dashboards/41', full)).status).toBe(200);
    expect(app.values(DASHBOARD_SQL.update)).toEqual([41, full.name, 'd', 'last 24 months', false, null]);
    expect(DASHBOARD_SQL.update).toContain('folder_id=CASE WHEN $5::boolean THEN $6::int ELSE folder_id END');
    expect(DASHBOARD_SQL.update).toContain('updated_at=now()');
  });

  it.each([6, null])('a full save with folder_id %j files it in the same statement', async (folder) => {
    const body = { ...full, folder_id: folder };
    expect((await app.send(await app.session('explorer'), 'PUT', '/api/dashboards/41', body)).status).toBe(200);
    expect(app.values(DASHBOARD_SQL.update)).toEqual([41, full.name, 'd', 'last 24 months', true, folder]);
  });

  it.each([6, null])('a body with only folder_id %j changes the place and the time, nothing else', async (folder) => {
    const s = await app.session('explorer');
    app.world.grants = app.world.grants.filter((g) => g.dashboard_id === null);
    expect((await app.send(s, 'PUT', '/api/dashboards/41', { folder_id: folder })).status).toBe(200);
    // Home gives nobody anything, so everyone's inherited level becomes a grant of the dashboard's own.
    const kept = folder === null ? [ACCESS_SQL.setGrant, AUDIT_SQL.insert] : [];
    expect(app.texts()).toEqual(['BEGIN', ...HELD, DASHBOARD_SQL.place, AUDIT_SQL.insert, ...kept, 'COMMIT']);
    expect(app.records()[0]).toEqual([
      'dashboard.move',
      'ok',
      'dashboard',
      '41',
      `{"from_folder_id":5,"to_folder_id":${String(folder)}}`,
    ]);
    expect(app.values(DASHBOARD_SQL.place)).toEqual([41, folder]);
    expect(DASHBOARD_SQL.place).toBe('UPDATE dashboards SET folder_id=$2, updated_at=now() WHERE id=$1 RETURNING *');
  });

  it('refuses a bad folder_id and a body with another key but no name (400); a missing folder or dashboard is 404', async () => {
    const s = await app.session('explorer');
    for (const body of [{ folder_id: '6' }, { folder_id: 0 }, { ...full, folder_id: true }, { folder_id: 6, x: 1 }])
      expect((await app.send(s, 'PUT', '/api/dashboards/41', body)).status, JSON.stringify(body)).toBe(400);
    expect(app.seen).toEqual([]);
    const missing = await app.send(s, 'PUT', '/api/dashboards/42', { folder_id: 6 });
    expect([missing.status, missing.body]).toEqual([404, { error: 'Not found' }]);
    for (const body of [{ folder_id: 77 }, { ...full, folder_id: 77 }]) {
      const a = await app.send(s, 'PUT', '/api/dashboards/41', body);
      expect([a.status, a.body]).toEqual([404, { error: 'Referenced item not found' }]);
      expect(app.texts().at(-1)).toBe('ROLLBACK');
    }
    // The database's own refusal, should a folder go all the same, is the same answer.
    app.answer = (text, values) =>
      text === DASHBOARD_SQL.place
        ? foreignKey('dashboards_folder_id_fkey')
        : (app.world.answer(text, values) ?? { rows: [] });
    const gone = await app.send(s, 'PUT', '/api/dashboards/41', { folder_id: 6 });
    expect([gone.status, gone.body]).toEqual([404, { error: 'Referenced item not found' }]);
    expect(app.texts()).not.toContain(AUDIT_SQL.insert);
  });

  it('a create stores the person as owner, and opens the dashboard to everyone with a record of its own', async () => {
    const a = await app.send(await app.session('explorer'), 'POST', '/api/dashboards', { name: 'x', everyone: 'full' });
    expect([a.status, a.body]).toMatchObject([201, { access: 'full', everyone_access: 'full' }]);
    expect(app.values(DASHBOARD_SQL.insert)).toEqual(['x', '', 'made-up-sub-explorer']);
    expect(app.values(ACCESS_SQL.setGrant)).toEqual([null, null, 41, 'everyone', '', 'full', 'made-up-sub-explorer']);
    expect(app.records().map((r) => r[0])).toEqual(['dashboard.create', 'dashboard.grant']);
  });

  it.each(['write', 0, 'FULL', true])('a create with everyone %j is 400 and asks the database nothing', async (v) => {
    const a = await app.send(await app.session('explorer'), 'POST', '/api/dashboards', { name: 'x', everyone: v });
    expect([a.status, a.body]).toEqual([400, { error: 'everyone must be view, edit, full or null' }]);
    expect(app.seen).toEqual([]);
  });

  it('the changes of tiles: a missing dashboard, report or tile answers as before', async () => {
    const s = await app.session('explorer');
    const answer = async (method: string, path: string, body?: unknown): Promise<unknown[]> => {
      const a = await app.send(s, method, `/api/dashboards/${path}`, body);
      return [a.status, (a.body as { error?: string } | undefined)?.error];
    };
    const referenced = [404, 'Referenced item not found'];
    expect(await answer('POST', '42/items', { report_id: 41 })).toEqual(referenced);
    expect(await answer('POST', '41/items', { report_id: 42 })).toEqual(referenced);
    expect(await answer('PUT', '42/items/41', { width: 2 })).toEqual([404, 'Not found']);
    expect(await answer('PUT', '41/items/42', { width: 2 })).toEqual([404, 'Not found']);
    expect(await answer('PUT', '42/order', { itemIds: [] })).toEqual([404, 'Not found']);
    expect(await answer('DELETE', '42/items/41')).toEqual([204, undefined]);
    expect(await answer('DELETE', '41/items/42')).toEqual([204, undefined]);
    expect(app.records()).toEqual([]);
  });
});
