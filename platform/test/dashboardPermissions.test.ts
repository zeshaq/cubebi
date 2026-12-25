import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { CONTENT_REFUSAL } from '../src/errors.js';
import { ROLE_REFUSAL } from '../src/permissions.js';
import { TestApp } from './helpers/app.js';
import { ID } from './helpers/content.js';

const dashboard = '/api/dashboards/' + ID;
const document = {
  formatVersion: 1,
  title: 'Published',
  description: '',
  settings: { timeZone: null, crossFilter: false, dateRange: null },
  widgets: [],
};

describe('permissions change while a dashboard is open', () => {
  const app = new TestApp();
  beforeAll(() => app.start());
  afterAll(() => app.stop());
  beforeEach(() => {
    app.reset();
    Object.assign(app.world.dashboards[0]!, {
      name: document.title,
      revision: 4,
      published_version: 2,
      document,
      draft: { ...document, description: 'Only editors should see this' },
    });
  });

  it('applies a downgrade to the next request in the same session and still serves only the published dashboard', async () => {
    const editor = await app.session('explorer');
    const draft = await app.send(editor, 'GET', dashboard + '/draft');
    expect(draft).toMatchObject({ status: 200, body: { revision: 4, description: 'Only editors should see this' } });
    app.world.grants = [];
    app.world.grant('dashboard', ID, 'everyone', 'view');
    const requests = [
      ['GET', '/draft'],
      ['HEAD', '/draft'],
      ['GET', '/versions'],
      ['HEAD', '/versions'],
      [
        'PUT',
        '/draft',
        {
          revision: 4,
          change: { method: 'PUT', path: dashboard, body: { name: 'New name', description: '', date_range: null } },
        },
      ],
      ['POST', '/publish', { revision: 4 }],
      ['POST', '/restore', { revision: 4, number: 1 }],
    ] as const;
    app.seen = [];
    for (const [method, path, body] of requests) {
      const response = await app.raw(editor, method, dashboard + path, body);
      expect([response.status, response.body, response.headers['cache-control']], method + ' ' + path).toEqual([
        403,
        method === 'HEAD' ? undefined : { error: CONTENT_REFUSAL },
        'no-store',
      ]);
    }
    expect(app.texts().filter((t) => t === 'ROLLBACK')).toHaveLength(requests.length);
    expect(app.texts().filter((t) => /^(UPDATE|INSERT|DELETE|COMMIT)\b/.test(t))).toEqual([]);
    const published = await app.send(editor, 'GET', dashboard);
    expect(published).toMatchObject({ status: 200, body: { access: 'view', name: 'Published' } });
    expect(published.body).not.toHaveProperty('revision');
    expect(JSON.stringify(published.body)).not.toContain('Only editors should see this');
    app.world.grants = [];
    expect(await app.send(editor, 'GET', dashboard)).toEqual({ status: 403, body: { error: CONTENT_REFUSAL } });
  });

  it('checks the tile report grant and SQL permission independently before rendering a dashboard tile', async () => {
    // Stop before the optional renderer. No ticket is created on this test stack.
    vi.stubEnv('CUBEBI_RENDERER', '0');
    try {
      const editor = await app.session('explorer');
      const send = () => app.send(editor, 'POST', dashboard + '/download', { format: 'png', tile: ID });
      const approved = { status: 503, body: { error: 'Renderer unavailable' } };
      expect(await send()).toEqual(approved);
      app.world.grants = app.world.grants.filter((g) => g.report_id !== ID);
      expect(await send()).toEqual({ status: 403, body: { error: CONTENT_REFUSAL } });
      app.world.grant('report', ID, 'everyone', 'view');
      app.world.reports = [];
      app.world.report(ID, null, null, 'sql');
      expect(await send()).toEqual({ status: 403, body: ROLE_REFUSAL });
      const developer = await app.session('developer');
      expect(await app.send(developer, 'POST', dashboard + '/download', { format: 'png', tile: ID })).toEqual(approved);
      app.world.dashboards[0]!.published_version = 0;
      expect(await app.send(developer, 'POST', dashboard + '/download', { format: 'png', tile: ID })).toEqual({
        status: 404,
        body: { error: 'Not found' },
      });
      expect(app.records()).toEqual([]);
    } finally {
      vi.unstubAllEnvs();
    }
  });
});
