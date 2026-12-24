import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { TestApp } from './helpers/app.js';
import { World } from './helpers/content.js';

describe('GET /api/reports?usage=1', () => {
  const app = new TestApp();
  const url = '/api/reports?usage=1';
  beforeAll(() => app.start());
  afterAll(() => app.stop());
  beforeEach(() => app.reset());

  it.each(['viewer', 'explorer'] as const)('refuses %s before querying', async (role) => {
    expect((await app.send(await app.session(role), 'GET', url)).status).toBe(403);
    expect(app.texts()).toEqual([]);
  });

  it('uses the effective role', async () => {
    const s = await app.session('admin', { role: 'viewer', groups: [], country: null });
    expect((await app.send(s, 'GET', url)).status).toBe(403);
    expect(app.texts()).toEqual([]);
  });

  it('checks each object independently and omits drafts and Semantic SQL', async () => {
    const w = new World().folder(1).grant('folder', 1, 'everyone', 'view');
    app.world = w
      .report(1, 1)
      .report(2)
      .report(3, 1, null, 'sql')
      .report(4, 1)
      .dashboard(7, 1)
      .dashboard(8)
      .dashboard(9, 1);
    w.dashboards[2]!.published_version = 0;
    w.tiles = [
      [7, 1],
      [7, 1],
      [7, 2],
      [8, 1],
      [9, 1],
    ].map(([dashboard_id, report_id], id) => ({
      id,
      dashboard_id: dashboard_id!,
      report_id: report_id!,
      position: id,
      width: 1,
    }));
    const s = await app.session('developer');
    const response = await app.raw(s, 'GET', url);
    expect(response.headers['cache-control']).toEqual('no-store');
    expect(response.body).toEqual([
      { id: 1, name: 'r1', query: { measures: ['made.up'] }, dashboards: [{ id: 7, name: 'd7' }] },
      { id: 4, name: 'r4', query: { measures: ['made.up'] }, dashboards: [] },
    ]);
    const regular = await app.send(s, 'GET', '/api/reports');
    expect(regular.body).toMatchObject([{ id: 1 }, { id: 3 }, { id: 4 }]);
    expect(JSON.stringify(regular.body)).not.toContain('dashboards');
  });
});
