import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { TestApp } from './helpers/app.js';

describe('GET /api/admin/ai/usage', () => {
  const app = new TestApp();
  const url = '/api/admin/ai/usage';
  beforeAll(() => app.start());
  afterAll(() => app.stop());
  beforeEach(() => app.reset());

  it.each(['viewer', 'explorer', 'developer'] as const)('refuses a %s with 403 and no database read', async (role) => {
    const reply = await app.send(await app.session(role), 'GET', url);
    expect([reply.status, reply.body, app.texts()]).toEqual([403, { error: 'Not allowed for your role' }, []]);
  });

  it('allows an admin', async () => {
    expect((await app.send(await app.session('admin'), 'GET', url)).status).toBe(200);
  });

  it('refuses an admin viewing as a viewer', async () => {
    const signed = await app.session('admin', { role: 'viewer', groups: [], country: null });
    const reply = await app.send(signed, 'GET', url);
    expect([reply.status, reply.body, app.texts()]).toEqual([403, { error: 'Not allowed for your role' }, []]);
  });
});
