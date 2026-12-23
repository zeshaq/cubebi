import { afterEach, expect, it, vi } from 'vitest';
import { acceptDashboard } from '../src/dashboardFormat.js';
import { checkFieldSwitchers } from '../src/switchers.js';

const config = { cubeUrl: 'http://cube:4000', cubeApiSecret: 'unit-test-key' };
const session = { userSub: 'author', claims: { groups: [], country: null, roles: ['developer'] }, viewAs: null };
const document = (...sets: string[][]) =>
  acceptDashboard({
    formatVersion: 1,
    title: 'Sales',
    description: '',
    settings: { dateRange: null, timeZone: null, crossFilter: false },
    widgets: sets.map((members, i) => ({
      type: 'field-switcher',
      members,
      default: null,
      id: 'switch-' + i,
      position: { x: 0, y: i * 3, w: 5, h: 3 },
    })),
  });
function meta() {
  const fetch = vi.fn().mockResolvedValue(
    Response.json({
      cubes: [
        {
          measures: [{ name: 'sales.count' }, { name: 'sales.units' }, { name: 'sales.secret', public: false }],
          dimensions: [
            { name: 'sales.date', type: 'time' },
            { name: 'sales.region', type: 'string' },
            { name: 'sales.country', type: 'string' },
            { name: 'sales.link', synthetic: true },
          ],
        },
      ],
    }),
  );
  vi.stubGlobal('fetch', fetch);
  return fetch;
}
afterEach(() => vi.unstubAllGlobals());
it('saves controls only after checking the editor metadata once', async () => {
  const request = meta();
  await checkFieldSwitchers(document(), undefined);
  expect(request).not.toHaveBeenCalled();
  await checkFieldSwitchers(
    document(['sales.count', 'sales.units'], ['sales.region', 'sales.country']),
    session,
    config,
  );
  expect(request).toHaveBeenCalledTimes(1);
  expect(request).toHaveBeenCalledWith('http://cube:4000/cubejs-api/v1/meta', expect.anything());
});
it.each(['sales.count', 'sales.secret', 'sales.date', 'sales.link', 'sales.absent'])(
  'rejects incompatible or inaccessible field %s',
  async (member) => {
    meta();
    await expect(checkFieldSwitchers(document(['sales.region', member]), session, config)).rejects.toMatchObject({
      status: 400,
    });
  },
);
it('keeps field switchers unsaved if Cube is unavailable', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('', { status: 500 })));
  await expect(checkFieldSwitchers(document(['sales.count', 'sales.units']), session, config)).rejects.toMatchObject({
    status: 503,
  });
});
