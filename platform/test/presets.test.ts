import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { DASHBOARD_SQL } from '../src/routes/dashboards.js';
import { PRESET_SQL } from '../src/routes/presets.js';
import { TestApp } from './helpers/app.js';
import { ID, World } from './helpers/content.js';

describe('dashboard presets', () => {
  const app = new TestApp();
  beforeAll(() => app.start());
  afterAll(() => app.stop());
  beforeEach(() => app.reset());
  const path = `/api/dashboards/${ID}/presets`;
  const item = `${path}/${ID}`;
  const change = { name: 'Private label', view: 'country=Secret' };
  const create = { ...change, shared: false };
  const shared = { ...change, shared: true };
  const writes = [
    ['POST', path, shared],
    ['PUT', item, change],
    ['DELETE', item, undefined],
  ] as const;
  function useShared() {
    app.answer = (sql, values) =>
      sql === PRESET_SQL.one
        ? { rows: [{ ...shared, id: ID, owner_sub: 'other' }] }
        : (app.world.answer(sql, values) ?? {});
  }
  it('never exposes another private preset to an admin or an impersonated identity', async () => {
    for (const context of [null, { role: 'explorer' as const, groups: [], country: null }]) {
      app.reset();
      const s = await app.session('admin', context);
      for (const [verb, at, body] of writes.slice(1)) {
        expect((await app.send(s, verb, at, body)).status).toBe(404);
      }
      await app.send(s, 'GET', path);
      expect(app.values(PRESET_SQL.list)).toEqual([ID, context ? null : 'made-up-sub-admin']);
      if (context) expect((await app.send(s, 'POST', path, create)).status).toBe(403);
      expect(app.records()).toEqual([]);
    }
  });
  it('uses view for private saves, edit for every shared change', async () => {
    const s = await app.session('explorer');
    app.world = new World().dashboard(ID).grant('dashboard', ID, 'everyone', 'view');
    expect((await app.send(s, 'POST', path, create)).status).toBe(201);
    expect(app.records()).toEqual([]);
    useShared();
    for (const [verb, at, body] of writes) expect((await app.send(s, verb, at, body)).status).toBe(403);
    app.world.grant('dashboard', ID, 'user:made-up-sub-explorer', 'edit');
    for (const [verb, at, body] of writes) expect((await app.send(s, verb, at, body)).status).toBeLessThan(300);
    expect(app.records().map((r) => r[0])).toEqual([
      'dashboard.preset.save',
      'dashboard.preset.save',
      'dashboard.preset.delete',
    ]);
    expect(JSON.stringify(app.records())).not.toMatch(/Private label|Secret/);
  });
  it('rolls a shared write back if its audit insert fails', async () => {
    app.auditAnswer = new Error('offline');
    expect((await app.send(await app.session('explorer'), 'POST', path, shared)).status).toBe(500);
    expect(app.texts()).toContain(PRESET_SQL.insert);
    expect(app.texts().at(-1)).toBe('ROLLBACK');
  });
  it.each([true, false])('counts under a dashboard lock before saving (shared=%s)', async (shared) => {
    app.answer = (sql, values) =>
      sql === PRESET_SQL.count ? { rows: [{ count: 50 }] } : (app.world.answer(sql, values) ?? {});
    expect((await app.send(await app.session('explorer'), 'POST', path, { ...create, shared })).status).toBe(409);
    expect(app.texts()).toContain(DASHBOARD_SQL.lock);
    expect(app.texts().indexOf(DASHBOARD_SQL.lock)).toBeLessThan(app.texts().indexOf(PRESET_SQL.count));
    expect(app.texts()).not.toContain(PRESET_SQL.insert);
  });
});
