import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { AUDIT_SQL } from '../src/audit.js';
import { HttpError } from '../src/errors.js';
import { DASHBOARD_SQL, MAX_ORDER_IDS, orderIds, tileWidth } from '../src/routes/dashboards.js';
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
    app.answer = () => ({ rows: [{ id: 41 }] });
  });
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
    expect((await app.send(s, 'PUT', '/api/dashboards/41', { folder_id: folder })).status).toBe(200);
    expect(app.texts()).toEqual(['BEGIN', DASHBOARD_SQL.place, AUDIT_SQL.insert, 'COMMIT']);
    expect(app.values(DASHBOARD_SQL.place)).toEqual([41, folder]);
    expect(DASHBOARD_SQL.place).toBe('UPDATE dashboards SET folder_id=$2, updated_at=now() WHERE id=$1 RETURNING *');
  });

  it('refuses a bad folder_id and a body with another key but no name (400); a missing folder or dashboard is 404', async () => {
    const s = await app.session('explorer');
    for (const body of [{ folder_id: '6' }, { folder_id: 0 }, { ...full, folder_id: true }, { folder_id: 6, x: 1 }])
      expect((await app.send(s, 'PUT', '/api/dashboards/41', body)).status, JSON.stringify(body)).toBe(400);
    expect(app.seen).toEqual([]);
    app.answer = () => ({ rows: [] });
    expect((await app.send(s, 'PUT', '/api/dashboards/41', { folder_id: 6 })).status).toBe(404);
    app.answer = () => foreignKey('dashboards_folder_id_fkey');
    for (const body of [{ folder_id: 6 }, { ...full, folder_id: 6 }]) {
      const a = await app.send(s, 'PUT', '/api/dashboards/41', body);
      expect([a.status, a.body]).toEqual([404, { error: 'Referenced item not found' }]);
      expect(app.texts().at(-1)).toBe('ROLLBACK');
    }
    expect(app.texts()).not.toContain(AUDIT_SQL.insert);
  });
});
