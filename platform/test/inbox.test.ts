import { beforeEach, beforeAll, afterAll, describe, expect, it } from 'vitest';
import { TestApp } from './helpers/app.js';
import { PEOPLE_SQL } from '../src/routes/people.js';

describe('a personal inbox behind the real request gates', () => {
  const app = new TestApp();
  beforeAll(() => app.start());
  afterAll(() => app.stop());
  beforeEach(() => app.reset());

  it.each(['viewer', 'explorer', 'developer', 'admin'] as const)(
    'view as %s leaves the actual inbox alone',
    async (role) => {
      const s = await app.session('admin', { role, groups: [], country: null });
      expect(await app.send(s, 'GET', '/api/inbox')).toEqual({ status: 200, body: { viewAs: true, items: [] } });
      expect(await app.send(s, 'GET', '/api/inbox/unread')).toEqual({ status: 200, body: { viewAs: true, count: 0 } });
      expect((await app.send(s, 'POST', '/api/inbox/read', { ids: [2] })).status).toBe(409);
      expect(app.texts()).toEqual([]);
    },
  );
  it.each([
    {},
    { ids: [] },
    { through: -1 },
    { through: '1' },
    { ids: ['1'] },
    { ids: [0] },
    { ids: Array<number>(101).fill(1) },
    { through: 1, ids: [1] },
  ])('refuses %j', async (body) => {
    const r = await app.raw(await app.session('viewer'), 'POST', '/api/inbox/read', body);
    expect([r.status, r.headers['cache-control'], app.texts()]).toEqual([400, 'no-store', []]);
  });
  it.each([
    ['GET', '0', 400],
    ['GET', '2147483648', 400],
    ['GET', '1', 404],
    ['HEAD', '1', 404],
  ] as const)('keeps unavailable answers private for %s %s', async (method, id, status) => {
    const r = await app.raw(await app.session('developer'), method, '/api/inbox/' + id + '/answer');
    expect([r.status, r.headers['cache-control'], app.texts()]).toEqual([status, 'no-store', []]);
  });

  it.each(['/api/inbox', '/api/inbox/unread'])('HEAD %s returns no body and is never cached', async (path) => {
    const reply = await app.raw(await app.session('viewer'), 'HEAD', path);
    expect([reply.status, reply.headers['cache-control'], reply.body]).toEqual([200, 'no-store', undefined]);
  });
  it('a stale context on a non-admin session does not prevent the owner marking 100 notices', async () => {
    const s = await app.session('viewer', { role: 'admin', groups: [], country: null });
    const ids = Array.from({ length: 100 }, (_, i) => i + 1);
    expect((await app.send(s, 'POST', '/api/inbox/read', { ids })).status).toBe(204);
    expect(app.seen[0]?.values).toEqual(['made-up-sub-viewer', ids]);
  });
  it('refuses an invalid cursor without reading any rows', async () => {
    const r = await app.send(await app.session('viewer'), 'GET', '/api/inbox?before=0');
    expect([r.status, app.texts()]).toEqual([400, []]);
  });
  it('binds writes to the subject and does not disclose which ids exist', async () => {
    const s = await app.session('viewer');
    expect((await app.send(s, 'POST', '/api/inbox/read', { ids: [4, 5] })).status).toBe(204);
    expect(app.seen[0]?.values).toEqual(['made-up-sub-viewer', [4, 5]]);
  });
  it('rolls back the direct grant if a notice cannot be inserted', async () => {
    const s = await app.session('explorer');
    app.answer = (text, values) => {
      if (text === PEOPLE_SQL.names) return { rows: [{ sub: 'friend', username: 'reader' }] };
      if (text.startsWith('INSERT INTO notices')) return new Error('notice refused');
      return app.world.answer(text, values) ?? {};
    };
    expect(
      (
        await app.send(s, 'PUT', '/api/reports/41/grants', {
          principal_type: 'user',
          principal: 'friend',
          level: 'view',
        })
      ).status,
    ).toBe(500);
    expect(app.texts().at(-1)).toBe('ROLLBACK');
  });
});
