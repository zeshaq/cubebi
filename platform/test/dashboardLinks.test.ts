import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { DASHBOARD_SQL } from '../src/routes/dashboards.js';
import { LINK_SQL } from '../src/routes/dashboardLinks.js';
import { TestApp } from './helpers/app.js';
import { ID, World } from './helpers/content.js';

describe('dashboard links', () => {
  const app = new TestApp();
  beforeAll(() => app.start());
  afterAll(() => app.stop());
  beforeEach(() => app.reset());
  const path = `/api/dashboards/${ID}/slug`;
  const lookup = `/api/dashboard-links/${ID}`;

  it('only exposes id and name to the effective reader and gives hidden and missing targets the same response', async () => {
    app.world = new World().dashboard(ID);
    const admin = await app.session('admin');
    expect((await app.send(admin, 'GET', lookup)).body).toEqual({ id: ID, name: `d${ID}` });
    const asReader = await app.session('admin', { role: 'viewer', groups: [], country: null });
    for (const url of [lookup, '/api/dashboard-links/missing']) {
      const a = await app.raw(asReader, 'GET', url);
      expect([a.status, a.body, a.headers['cache-control']]).toEqual([404, { error: 'Not found' }, 'no-store']);
    }
  });
  it('accepts a unique slug or null and writes the audit record before commit', async () => {
    const s = await app.session('admin');
    for (const slug of ['abc-1', 'a'.repeat(64), null]) {
      app.reset();
      const a = await app.send(s, 'PUT', path, { slug });
      expect([a.status, a.body]).toEqual([200, { slug }]);
      expect(app.texts().indexOf(DASHBOARD_SQL.lock)).toBeLessThan(app.texts().indexOf(LINK_SQL.set));
      expect(app.records()).toEqual([['dashboard.update', 'ok', 'dashboard', String(ID), '{}']]);
      expect(app.texts().at(-1)).toBe('COMMIT');
    }
  });
  it('refuses invalid input without changing the dashboard', async () => {
    const s = await app.session('admin');
    for (const body of [
      {},
      { slug: 'x', ignored: true },
      ...['', 'a--b', ' X', 'X', '1-', '-b', 'a.b', 'abcd\n', 'a'.repeat(65), false, 12, {}].map((slug) => ({ slug })),
    ]) {
      expect((await app.send(s, 'PUT', path, body)).status).toBe(400);
    }
    expect(app.texts()).not.toContain(LINK_SQL.set);
  });
  it('does not disclose anything about a competing dashboard', async () => {
    const s = await app.session('admin');
    app.answer = (sql, values) => {
      if (sql === LINK_SQL.set)
        throw Object.assign(new Error('secret'), { code: '23505', constraint: 'dashboards_slug_key' });
      return app.world.answer(sql, values) ?? {};
    };
    const a = await app.send(s, 'PUT', path, { slug: 'taken' });
    expect(a.status).toBe(409);
    expect(JSON.stringify(a.body)).not.toContain('secret');
    expect(app.texts().at(-1)).toBe('ROLLBACK');
    expect(app.records()).toEqual([]);
  });
});
