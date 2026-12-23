import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { TestApp } from './helpers/app.js';

describe('GET/HEAD /api/admin/jobs', () => {
  const app = new TestApp();
  beforeAll(() => app.start());
  afterAll(() => app.stop());
  beforeEach(() => {
    app.reset();
    app.answer = () => ({ rows: [] });
  });
  const admin = () => app.session('admin');

  it('returns empty history without a cursor', async () => {
    const reply = await app.send(await admin(), 'GET', '/api/admin/jobs');
    expect([reply.status, reply.body]).toEqual([200, { items: [], next: null }]);
  });

  it.each(['viewer', 'explorer', 'developer'] as const)('refuses a %s with 403 and no database read', async (role) => {
    const a = await app.send(await app.session(role), 'GET', '/api/admin/jobs');
    expect([a.status, a.body, app.texts()]).toEqual([403, { error: 'Not allowed for your role' }, []]);
  });

  it('honours the lower effective role in view as', async () => {
    const signed = await app.session('admin', { role: 'viewer', groups: [], country: null });
    const a = await app.send(signed, 'GET', '/api/admin/jobs');
    expect([a.status, app.texts()]).toEqual([403, []]);
  });

  it('refuses a non-admin before the query is checked', async () => {
    const a = await app.send(await app.session('developer'), 'GET', '/api/admin/jobs?view=nope');
    expect([a.status, app.texts()]).toEqual([403, []]);
  });

  it.each([
    'view=jobs',
    'view=',
    'view=Runs',
    'view=runs&view=schedules',
    'before=0',
    'before=-1',
    'before=1.5',
    'before=abc',
    'before=',
    'before=2147483648',
    'before=5&before=6',
    'schedule=0',
    'schedule=-1',
    'schedule=1.5',
    'schedule=abc',
    'parent=0',
    'parent=abc',
    'schedule=7&parent=42',
    'view=schedules&schedule=7',
    'view=schedules&parent=42',
    'view=schedules&schedule=7&before=9',
    'limit=5',
    'offset=0',
    'view=runs&extra=1',
    'schedule=7&schedule=8',
  ])('refuses ?%s with 400 before reading the database', async (query) => {
    const a = await app.send(await admin(), 'GET', `/api/admin/jobs?${query}`);
    expect([a.status, app.texts()]).toEqual([400, []]);
  });

  it('HEAD answers like GET without a body, and refuses the same bad queries', async () => {
    const head = await app.raw(await admin(), 'HEAD', '/api/admin/jobs');
    expect([head.status, head.body, app.texts().length]).toEqual([200, undefined, 1]);
    const bad = await app.raw(await admin(), 'HEAD', '/api/admin/jobs?before=0');
    expect([bad.status, app.texts().length]).toEqual([400, 1]);
    const refused = await app.raw(await app.session('viewer'), 'HEAD', '/api/admin/jobs');
    expect([refused.status, refused.body, app.texts().length]).toEqual([403, undefined, 1]);
  });
});
