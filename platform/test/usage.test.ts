import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { USAGE_SQL } from '../src/routes/usage.js';
import { TestApp } from './helpers/app.js';

describe('admin usage', () => {
  const app = new TestApp();
  beforeAll(() => app.start());
  afterAll(() => app.stop());
  beforeEach(() => app.reset());
  const path = '/api/admin/usage';

  it.each(['viewer', 'explorer', 'developer'] as const)(
    'refuses %s and simulated roles before reading',
    async (role) => {
      for (const session of [
        await app.session(role),
        await app.session('admin', { role, groups: [], country: null }),
      ]) {
        const res = await app.raw(session, 'GET', path);
        expect([res.status, res.headers['cache-control'], app.texts()]).toEqual([403, 'no-store', []]);
      }
    },
  );

  it.each(['?days=1', '?days=7&days=7', '?days=07', '?user=foo', '?days[]=7'])('rejects %s', async (suffix) => {
    const res = await app.raw(await app.session('admin'), 'GET', path + suffix);
    expect([res.status, app.texts()]).toEqual([400, []]);
  });
  it.each(['', '?days=7', '?days=30'])('binds report window %s', async (suffix) => {
    const report = { days: Number(suffix.slice(6) || 7), series: [] };
    app.answer = () => ({ rows: [{ report }] });
    const res = await app.raw(await app.session('admin'), 'GET', path + suffix);
    expect([res.status, res.headers['cache-control'], res.body]).toEqual([200, 'no-store', report]);
    expect(app.values(USAGE_SQL)).toEqual([report.days, 30]);
  });
});
