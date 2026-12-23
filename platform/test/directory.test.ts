import { afterEach, describe, expect, it, vi } from 'vitest';
import { defaultProviderSettings } from '../src/config.js';
import { Directory } from '../src/directory.js';
import { directoryPage } from '../src/routes/directory.js';
import { TestApp } from './helpers/app.js';

const id = '12345678-1234-1234-1234-123456789abc';
const keycloakUrl = 'http://keycloak:8080/auth';
const keycloakAdminUrl = 'http://127.0.0.1:18556/auth';
const token = { access_token: 'fake-access', expires_in: 300 };
const page = { first: 0, limit: 1 };
const person = {
  id,
  username: 'alice',
  firstName: 'Alice',
  lastName: 'Jones',
  enabled: false,
  attributes: { country: ['Germany'], ignored: ['hidden'] },
  access: { manage: true },
  credentials: ['hidden'],
};
const row = { id, username: 'alice', name: 'Alice Jones', email: null, enabled: false, country: 'Germany' };
const group = { id, name: 'finance', path: '/parent/finance' };

function fixture(answer: (path: string) => unknown = () => [], issued: unknown = token) {
  const logs: string[] = [];
  const config = {
    keycloakUrl,
    keycloakAdminUrl,
    directoryClientSecret: 'made-up-directory-client-for-unit-tests',
    provider: defaultProviderSettings({
      keycloakUrl,
      keycloakPublicUrl: keycloakUrl,
      publicUrl: 'http://127.0.0.1:18550',
    }),
  };
  const requests: URL[] = [];
  let tokens = 0;
  const send: typeof fetch = (input, options) => {
    const url = new URL(input instanceof Request ? input.url : input);
    requests.push(url);
    expect(options?.redirect).toBe('manual');
    if (options?.method === 'POST') {
      tokens++;
      expect(url.href).toBe(keycloakUrl + '/realms/cubebi/protocol/openid-connect/token');
      expect(options.headers).toEqual({
        Authorization:
          'Basic ' + Buffer.from('bi-directory:made-up-directory-client-for-unit-tests').toString('base64'),
      });
      expect(options.body instanceof URLSearchParams ? options.body.toString() : null).toBe(
        'grant_type=client_credentials',
      );
      return Promise.resolve(issued instanceof Response ? issued : Response.json(issued));
    }
    expect(options?.method).toBe('GET');
    expect(options?.headers).toEqual({ Authorization: 'Bearer fake-access' });
    const base = keycloakUrl + '/admin/realms/cubebi/';
    expect(url.href.startsWith(base)).toBe(true);
    const result = answer(url.href.slice(base.length).split('?')[0] ?? '');
    return Promise.resolve(result instanceof Response ? result : Response.json(result));
  };
  const directory = new Directory(config, (line) => logs.push(line), send);
  return { send, config, directory, logs, requests, tokens: () => tokens };
}
afterEach(() => {
  vi.useRealTimers();
});
describe('Admin directory', () => {
  it('applies the effective permission before a lookup and sends only the allowed fields', async () => {
    const app = new TestApp();
    const { send, requests } = fixture(() => [person, person]);
    await app.start(send);
    try {
      const viewer = await app.session('admin', { role: 'viewer', country: null, groups: [] });
      const admin = await app.session('admin');
      const path = '/api/admin/people';
      expect((await app.send(viewer, 'GET', path)).status).toBe(403);
      expect((await app.send(admin, 'GET', path + '/invalid')).status).toBe(404);
      expect((await app.send(admin, 'GET', path + '?q=x&q=y')).status).toBe(400);
      expect(requests).toHaveLength(0);
      const result = await app.raw(admin, 'GET', path + '?q=id%3Aa+%22J*%22&limit=1&first=6');
      expect(result.status).toBe(200);
      expect(result.headers['cache-control']).toBe('no-store');
      expect(result.body).toEqual({ rows: [row], truncated: true });
      expect(requests[1]?.searchParams.get('search')).toBe('*id:a* *J*');
      expect(requests[1]?.searchParams.get('max')).toBe('2');
      expect(requests[1]?.searchParams.get('first')).toBe('6');
    } finally {
      await app.stop();
    }
  });
  it('validates pagination and search', () => {
    expect(directoryPage({}, true)).toEqual({ first: 0, limit: 50 });
    expect(directoryPage({ first: '100001', limit: '-2' }, false)).toEqual({ first: 100000, limit: 1 });
    for (const query of [{ q: '* " ' }, { q: '\0' }, { q: 'a'.repeat(101) }, { first: '1.1' }, { limit: ['2'] }]) {
      expect(() => directoryPage(query, true)).toThrow('Bad request');
    }
  });
  function details(n = 1) {
    return fixture((path) =>
      path.endsWith('/groups')
        ? Array.from({ length: n }, () => group)
        : path.endsWith('composite')
          ? [{ name: 'developer' }, { name: 'unmapped' }]
          : person,
    );
  }
  it('filters the person, hidden attributes and roles, resolves nested group membership and flags partial answers', async () => {
    const { directory } = details();
    expect(await directory.read('people', id, page)).toEqual({
      ...row,
      roles: ['developer'],
      groups: [group],
      groupsTruncated: false,
      consoleUrl: keycloakAdminUrl + '/admin/master/console/#/cubebi/users/' + id + '/settings',
      effective: { country: 'Germany', countryFrom: 'person', finance: true, allCountries: false, role: 'developer' },
    });
    expect(await details(101).directory.read('people', id, page)).toMatchObject({
      groupsTruncated: true,
      effective: { finance: true, allCountries: null },
    });
  });
  it('never guesses the country when a group or one of its parents might supply it', async () => {
    const directGroup = { ...group, path: '/finance' };
    for (const [memberships, expected] of [
      [[], null],
      [[directGroup], null],
      [[group], 'uncertain'],
      [[{ ...directGroup, attributes: { country: ['Germany'] } }], 'uncertain'],
      [Array.from({ length: 101 }, () => directGroup), 'uncertain'],
    ] as const) {
      const { directory } = fixture((path) =>
        path.endsWith('/groups') ? memberships : path.endsWith('composite') ? [] : { ...person, attributes: {} },
      );
      expect(await directory.read('people', id, page)).toMatchObject({
        effective: { role: 'viewer', country: null, countryFrom: expected },
      });
    }
  });
  it('lists members and children and filters all other fields', async () => {
    const { directory } = fixture((path) =>
      path.endsWith('members')
        ? [person, person]
        : path.endsWith('children')
          ? [group]
          : path.endsWith('composite')
            ? []
            : { ...group, access: { manage: true } },
    );
    expect(await directory.read('groups', id, page)).toEqual({
      ...group,
      country: null,
      roles: [],
      members: [row],
      truncated: true,
      subgroups: [group],
      subgroupsTruncated: false,
      consoleUrl: keycloakAdminUrl + '/admin/master/console/#/cubebi/groups/' + id,
    });
  });
  it('reports no effective access prediction for each custom claim source', async () => {
    for (const key of ['roles', 'groups', 'country', 'roleNames', 'scope', 'clientId'] as const) {
      const {
        directory,
        config: { provider },
      } = details();
      if (key === 'roleNames') provider.roleNames = { ...provider.roleNames, admin: 'other' };
      else if (key === 'clientId' || key === 'scope') provider[key] = 'other';
      else provider.claims[key] = 'other';
      expect(await directory.read('people', id, page)).toMatchObject({ effective: null });
    }
  });
  it('never contacts Keycloak for external identity providers', async () => {
    const { directory, requests, config } = fixture();
    config.provider.external = true;
    await expect(directory.read('groups', undefined, page)).rejects.toMatchObject({ status: 501 });
    expect(requests).toHaveLength(0);
  });
  it('does not expose service accounts or absent ids', async () => {
    for (const value of [{ ...person, serviceAccountClientId: 'private' }, new Response(null, { status: 404 })]) {
      const { directory } = fixture(() => value);
      await expect(directory.read('people', id, page)).rejects.toMatchObject({ status: 404 });
    }
  });
  it.each([undefined, 0, '300', -1, 2.3])('rejects invalid token lifetime %s', async (expires_in) => {
    const { directory, logs } = fixture(undefined, { ...token, expires_in });
    await expect(directory.read('groups', undefined, page)).rejects.toMatchObject({ status: 503 });
    expect(logs).toEqual(['directory failed: bad_answer']);
  });
  it.each([
    [20, 10],
    [300, 270],
  ])('renews a %i second token after %i seconds, once across concurrent reads', async (expires_in, seconds) => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const { directory, tokens } = fixture(undefined, { ...token, expires_in });
    const read = () => directory.read('people', undefined, page);
    const start = Date.now();
    await Promise.all([read(), read()]);
    vi.setSystemTime(start + seconds * 1000 - 1);
    await read();
    expect(tokens()).toBe(1);
    vi.setSystemTime(start + seconds * 1000);
    await Promise.all([read(), read()]);
    expect(tokens()).toBe(2);
  });
  it('retries only one 401, with a fresh token', async () => {
    const { directory, tokens, logs } = fixture(() => new Response(null, { status: 401 }));
    await expect(directory.read('people', undefined, page)).rejects.toMatchObject({ status: 503 });
    expect(tokens()).toBe(2);
    expect(logs).toEqual(['directory failed: forbidden']);
  });
  it('redacts failed responses and request details', async () => {
    for (const [code, result] of [
      ['bad_answer', [{ ...person, username: 42 }]],
      ['bad_answer', Response.redirect('https://example.invalid/', 302)],
      ['forbidden', new Response('hidden', { status: 403 })],
      ['network', new Error('hidden')],
      ['token_refused', null],
    ] as const) {
      const { directory, logs } = fixture(
        () => {
          if (result instanceof Error) throw result;
          return result;
        },
        result === null ? new Response('hidden', { status: 401 }) : token,
      );
      await expect(directory.read('people', undefined, { ...page, search: 'hidden' })).rejects.toMatchObject({
        status: 503,
        message: 'Directory unavailable',
      });
      expect(logs).toEqual(['directory failed: ' + code]);
    }
  });
  it('limits the whole lookup as well as each call', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const { directory, logs } = fixture((path) => {
      vi.setSystemTime(Date.now() + 4000);
      return path.endsWith('composite') || path.endsWith('children') ? [] : group;
    });
    await expect(directory.read('groups', id, page)).rejects.toMatchObject({ status: 503 });
    expect(logs).toEqual(['directory failed: timeout']);
  });
});
