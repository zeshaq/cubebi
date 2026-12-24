import { afterEach, expect, it, vi } from 'vitest';
import jwt from 'jsonwebtoken';
import { alertLoader } from '../src/alerts/load.js';

const config = { cubeUrl: 'http://cube:4000', cubeApiSecret: 'made-up-secret-for-alert-tests' };
const session = { userSub: 'owner', claims: { roles: ['viewer'], groups: ['staff'], country: 'France' }, viewAs: null };
const query = { measures: ['sales.revenue'] };
const load = alertLoader(config);

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it('polls only Continue wait and uses the owner identity and one logical request ID', async () => {
  vi.useFakeTimers();
  const rows = [{ 'sales.revenue': '82.50' }];
  const send = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(Response.json({ error: 'Continue wait' }))
    .mockResolvedValueOnce(Response.json({ data: rows }));
  vi.stubGlobal('fetch', send);
  const pending = load(session, query);
  await vi.advanceTimersByTimeAsync(1000);
  expect(await pending).toEqual(rows);
  expect(send).toHaveBeenCalledTimes(2);
  const ids = new Set<string | null>();
  for (const [url, init] of send.mock.calls) {
    expect(url).toBe('http://cube:4000/cubejs-api/v1/load');
    expect(init).toMatchObject({ method: 'POST', redirect: 'error', body: JSON.stringify({ query }) });
    const headers = new Headers(init?.headers);
    const token = jwt.verify(headers.get('authorization')!, config.cubeApiSecret);
    expect(token).toMatchObject({
      sub: 'owner',
      cubeCloud: { groups: ['staff'], userAttributes: { country: 'France' } },
      cubebi: { role: 'viewer' },
    });
    expect(headers.has('cookie')).toBe(false);
    expect(headers.get('x-request-id')).toBeTruthy();
    ids.add(headers.get('x-request-id'));
  }
  expect(ids.size).toBe(1);
});

it('refuses view-as before contacting Cube', async () => {
  const send = vi.fn<typeof fetch>();
  vi.stubGlobal('fetch', send);
  await expect(
    load({ ...session, viewAs: { role: 'viewer', groups: [], country: null } }, query),
  ).rejects.toMatchObject({ status: 403 });
  expect(send).not.toHaveBeenCalled();
});

it.each([
  new Response('private sql', { status: 502 }),
  Response.json({ data: [], error: 'private query' }),
  Response.json({ data: [null] }),
  Response.json({ data: Array.from({ length: 32 }, () => ({})) }),
  Response.json({ data: [], context: 'x'.repeat(1024 * 1024) }),
  new Response('not json'),
])('rejects malformed or failed loads without leaking details or retrying', async (response) => {
  const send = vi.fn<typeof fetch>().mockResolvedValue(response);
  vi.stubGlobal('fetch', send);
  await expect(load(session, query)).rejects.toMatchObject({
    status: 502,
    message: 'Could not check the saved report',
  });
  expect(send).toHaveBeenCalledTimes(1);
});

it('drops malformed groups and country before signing the alert query', async () => {
  const send = vi.fn<typeof fetch>().mockResolvedValue(Response.json({ data: [] }));
  vi.stubGlobal('fetch', send);
  await load({ ...session, claims: { groups: ['finance', 7], country: ['France'] } }, query);
  const headers = new Headers(send.mock.calls[0]![1]?.headers);
  expect(jwt.verify(headers.get('authorization')!, config.cubeApiSecret)).toMatchObject({
    cubeCloud: { groups: [], userAttributes: {} },
    cubebi: { role: 'viewer' },
  });
});
