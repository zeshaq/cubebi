import { PERFORMANCE_SQL } from '../src/routes/performance.js';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { TestApp } from './helpers/app.js';
describe('GET /api/query-performance', () => {
  const app = new TestApp();
  beforeAll(() => app.start());
  afterAll(() => app.stop());
  beforeEach(() => app.reset());

  it.each(['viewer', 'explorer'] as const)('refuses %s without querying', async (role) => {
    const reply = await app.raw(await app.session(role), 'GET', '/api/query-performance');
    expect([reply.status, reply.body, reply.headers['cache-control'], app.texts()]).toEqual([
      403,
      { error: 'Not allowed for your role' },
      'no-store',
      [],
    ]);
  });

  it.each(['developer', 'admin'] as const)('answers %s without caching', async (role) => {
    const reply = await app.raw(await app.session(role), 'GET', '/api/query-performance');
    expect([reply.status, reply.headers['cache-control']]).toEqual([200, 'no-store']);
  });

  it('decides an admin by the view-as context', async () => {
    const asViewer = await app.raw(
      await app.session('admin', { role: 'viewer', groups: [], country: null }),
      'GET',
      '/api/query-performance',
    );
    expect([asViewer.status, asViewer.body, app.texts()]).toEqual([403, { error: 'Not allowed for your role' }, []]);
    const asDeveloper = await app.raw(
      await app.session('admin', { role: 'developer', groups: [], country: null }),
      'GET',
      '/api/query-performance',
    );
    expect(asDeveloper.status).toBe(200);
  });

  it.each([
    '?hours=0',
    '?hours=2',
    '?hours=12',
    '?hours=720',
    '?hours=1.5',
    '?hours=24.0',
    '?hours=abc',
    '?hours=',
    '?hours=-24',
    '?hours=%2024',
    '?hours=24&hours=1',
    '?hours[]=1',
  ])('refuses hours %s before querying', async (suffix) => {
    const reply = await app.raw(await app.session('developer'), 'GET', '/api/query-performance' + suffix);
    expect(reply.status).toBe(400);
    expect(reply.headers['cache-control']).toBe('no-store');
    expect(typeof (reply.body as { error?: unknown }).error).toBe('string');
    expect(app.texts()).toEqual([]);
  });

  it.each([
    '?status=error',
    '?hours=1&status=error',
    '?hours=1&limit=10',
    '?limit=10',
    '?foo=bar',
    '?hours=1&foo=bar',
    '?hours=168&retentionDays=30',
    '?hours=168&effectiveHours=168',
    '?hours=168&availableFrom=2020-01-01',
  ])('refuses unsupported filter %s before querying', async (suffix) => {
    const reply = await app.raw(await app.session('developer'), 'GET', '/api/query-performance' + suffix);
    expect(reply.status).toBe(400);
    expect(reply.headers['cache-control']).toBe('no-store');
    expect(typeof (reply.body as { error?: unknown }).error).toBe('string');
    expect(app.texts()).toEqual([]);
  });

  it('HEAD answers a developer with no body and never caches', async () => {
    const reply = await app.raw(await app.session('developer'), 'HEAD', '/api/query-performance?hours=1');
    expect([reply.status, reply.headers['cache-control'], reply.body]).toEqual([200, 'no-store', undefined]);
  });

  it('HEAD refuses a viewer and bad hours with no body', async () => {
    const viewer = await app.raw(await app.session('viewer'), 'HEAD', '/api/query-performance');
    expect([viewer.status, viewer.body]).toEqual([403, undefined]);
    const bad = await app.raw(await app.session('developer'), 'HEAD', '/api/query-performance?hours=2');
    expect([bad.status, bad.body]).toEqual([400, undefined]);
    expect(app.texts()).toEqual([]);
  });

  it.each(['', '?hours=1', '?hours=24', '?hours=168'])('binds the window %s', async (suffix) => {
    const report = { total: 13 };
    app.answer = () => ({ rows: [{ report }] });
    const reply = await app.raw(await app.session('developer'), 'GET', '/api/query-performance' + suffix);
    expect(reply.body).toEqual(report);
    expect(app.values(PERFORMANCE_SQL)).toEqual([Number(suffix.slice(7) || 24), 30]);
  });
});
