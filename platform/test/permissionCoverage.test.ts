// permissions.test.ts covers direct role checks. Run every higher-privilege route
// through a real admin session with a lower effective role as well.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { DECIDED_IN_PROXY, PATHS, ROLE_REFUSAL, ROUTE_TABLE, roleHolds, tableEntryName } from '../src/permissions.js';
import { TestApp } from './helpers/app.js';
import { ID } from './helpers/content.js';

describe('restricted admin sessions', () => {
  const app = new TestApp();
  beforeAll(() => app.start());
  afterAll(() => app.stop());
  beforeEach(() => app.reset());

  it.each(['viewer', 'explorer', 'developer'] as const)(
    'denies every route above the %s context before the handler, recording the actor and effective role',
    async (role) => {
      const session = await app.session('admin', { role, groups: [], country: null });
      const denied = ROUTE_TABLE.filter(
        (route) =>
          route.path !== PATHS.viewAs && route.permission !== DECIDED_IN_PROXY && !roleHolds(role, route.permission),
      );
      expect(denied.length).toBeGreaterThan(0);
      for (const route of denied) {
        const path = route.path.replace(/:\w+/g, String(ID));
        const { status, body, headers } = await app.raw(session, route.method, path);
        expect([status, body, headers['cache-control']], tableEntryName(route)).toEqual([
          403,
          route.method === 'HEAD' ? undefined : ROLE_REFUSAL,
          'no-store',
        ]);
      }
      expect(app.seen).toEqual([]);
      expect(
        app.audit.records.map(({ action, actorSub, objectId, detail }) => ({ action, actorSub, objectId, detail })),
      ).toEqual(
        denied.map((route) => ({
          action: 'refused',
          actorSub: 'made-up-sub-admin',
          objectId: tableEntryName(route),
          detail: { role },
        })),
      );
      const allowed = await app.send(session, 'GET', PATHS.dashboards);
      expect(allowed.status).toBe(200);
      expect(allowed.body).toMatchObject([{ id: ID, access: role === 'viewer' ? 'view' : 'full' }]);
    },
  );
});
