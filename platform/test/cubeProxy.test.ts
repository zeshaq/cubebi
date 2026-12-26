import http from 'node:http';
import type { AddressInfo } from 'node:net';
import express from 'express';
import jwt from 'jsonwebtoken';
import type pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { observeRequest } from '../src/observability.js';
import { createApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import { newToken, sessionIdHash } from '../src/cookies.js';
import {
  CALLER_REQUEST_ID,
  cubeTokenFor,
  isAllowedCubePath,
  mintRequestId,
  registerCubeProxy,
  RUNNING_QUERY_ID,
} from '../src/cubeProxy.js';
import type { Oidc } from '../src/oidc.js';
import { Sealer } from '../src/seal.js';
import type { SessionRow } from '../src/sessionStore.js';
import { FakeClock, MemoryStore } from './helpers/memory.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

describe('request ids', () => {
  it('mints a fresh UUID when the caller sends none', () => {
    const a = mintRequestId(undefined);
    const b = mintRequestId(undefined);
    expect(a).toMatch(UUID);
    expect(b).toMatch(UUID);
    expect(a).not.toBe(b);
  });

  it('appends a valid caller id to a fresh UUID', () => {
    const id = mintRequestId('my-request_1');
    expect(id).toMatch(/^[0-9a-f-]{36}-my-request_1$/);
    expect(id.slice(0, 36)).toMatch(UUID);
    expect(mintRequestId('x', () => 'u')).toBe('u-x');
    expect(mintRequestId('a'.repeat(64), () => 'u')).toBe(`u-${'a'.repeat(64)}`);
  });

  it.each(['', 'a'.repeat(65), 'bad id', 'bad.id', 'a/b', 'a\nb', 'é', 'a,b', 'a;drop'])(
    'drops a caller id that does not match the pattern (%#)',
    (caller) => {
      expect(CALLER_REQUEST_ID.test(caller)).toBe(false);
      expect(mintRequestId(caller, () => 'u')).toBe('u');
    },
  );
});

describe('the Cube endpoint allow-list', () => {
  it.each(['load', 'meta', 'sql', 'dry-run', 'cubesql', 'cubesql/params', 'convert-query', 'sql-filters'])(
    'allows %s',
    (p) => {
      expect(isAllowedCubePath(p)).toBe(true);
    },
  );

  it.each([
    'run-scheduled-refresh',
    'pre-aggregations/jobs',
    'context',
    'cubesql/other',
    'running-query',
    'running-query/abc',
    'LOAD',
    'load/',
    '',
  ])('refuses %j', (p) => {
    expect(isAllowedCubePath(p)).toBe(false);
  });

  it('accepts a query-cancel id of word characters and dashes, at most 200', () => {
    expect(RUNNING_QUERY_ID.test('abc-123_x')).toBe(true);
    expect(RUNNING_QUERY_ID.test('a'.repeat(200))).toBe(true);
    for (const bad of ['', 'a'.repeat(201), 'bad.id', 'bad id', ';drop', 'a/b']) {
      expect(RUNNING_QUERY_ID.test(bad)).toBe(false);
    }
  });
});

// ---- The token for Cube (plan 1.4 package 1) ----------------------------------------------------------------------
const SECRET = 'made-up-cube-secret-for-proxy-unit-tests-0123456789';

/** A stand-in Cube: answers 200 {} and records each request's headers and path. A DELETE of a running query
 * answers a `result` array of the next length in `cancelCounts` (1 when empty), each entry holding SQL text the
 * proxy must not pass on (plan 2.7 package 3). */
interface StubCube {
  url: string;
  seen: http.IncomingHttpHeaders[];
  requests: { method: string | undefined; url: string | undefined }[];
  cancelCounts: number[];
  close: () => Promise<void>;
}
async function stubCube(): Promise<StubCube> {
  const seen: http.IncomingHttpHeaders[] = [];
  const requests: { method: string | undefined; url: string | undefined }[] = [];
  const cancelCounts: number[] = [];
  const server = http.createServer((req, res) => {
    seen.push(req.headers);
    requests.push({ method: req.method, url: req.url });
    req.resume();
    req.on('end', () => {
      res.setHeader('content-type', 'application/json');
      if (req.method === 'DELETE' && req.url?.startsWith('/cubejs-api/v1/running-query/')) {
        const n = cancelCounts.shift() ?? 1;
        res.end(
          JSON.stringify({
            result: Array.from({ length: n }, (_, i) => ({
              queryId: `made-up-${i}`,
              sql: 'SELECT secret',
              query: 'SELECT secret',
            })),
          }),
        );
        return;
      }
      res.end('{}');
    });
  });
  server.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}`,
    seen,
    requests,
    cancelCounts,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

function request(
  port: number,
  method: string,
  path: string,
  headers: Record<string, string> = {},
): Promise<{ status: number; body: string }> {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, method, path, headers }, (res) => {
      let text = '';
      res.on('data', (chunk: Buffer) => (text += chunk.toString()));
      res.on('end', () => resolve({ status: res.statusCode ?? 0, body: text }));
    });
    req.on('error', reject);
    req.end();
  });
}

const bearer = (h: http.IncomingHttpHeaders): string => String(h.authorization ?? '');
const verified = (token: string, at: number): jwt.JwtPayload =>
  jwt.verify(token, SECRET, { algorithms: ['HS256'], clockTimestamp: at }) as jwt.JwtPayload;

describe('the Cube token', () => {
  it('cubeTokenFor: the session subject, its groups and country, the role it is given, five minutes, and nothing else', () => {
    const row = { userSub: 'made-up-sub', claims: { groups: ['finance'], roles: ['viewer'], country: 'France' } };
    expect(verified(cubeTokenFor(row, 'viewer', SECRET, 1_000_000), 1_000_000)).toEqual({
      sub: 'made-up-sub',
      cubeCloud: { groups: ['finance'], userAttributes: { country: 'France' } },
      cubebi: { role: 'viewer' },
      iat: 1_000_000,
      exp: 1_000_300,
    });
    // The role is the caller's (the value the gate compared), never one read from the row here.
    expect(verified(cubeTokenFor(row, 'developer', SECRET, 1_000_000), 1_000_000).cubebi).toEqual({
      role: 'developer',
    });
  });

  it('cubeTokenFor reads a stored row by the same rules, also one written before them by the old strings()', () => {
    // The old code stored the strings of a groups claim (an empty one included) and any string country: a row it wrote
    // from ["finance", ""] and "" holds exactly that, and the rules give no groups and no country.
    const old = { userSub: 'made-up-sub', claims: { groups: ['finance', ''], roles: [], country: '' } };
    expect(verified(cubeTokenFor(old, 'viewer', SECRET, 1_000_000), 1_000_000).cubeCloud).toEqual({
      groups: [],
      userAttributes: {},
    });
    // What it cannot do: an entry the old code already dropped is not in the row. A raw ["finance", 7] was stored as
    // ["finance"], and re-reading it gives finance (until the row's first session check after the deploy rewrites it).
    const dropped = { userSub: 'made-up-sub', claims: { groups: ['finance'], roles: [], country: null } };
    expect(verified(cubeTokenFor(dropped, 'viewer', SECRET, 1_000_000), 1_000_000).cubeCloud).toEqual({
      groups: ['finance'],
      userAttributes: {},
    });
    const none = { userSub: 'made-up-sub', claims: null as unknown as Record<string, unknown> };
    expect(verified(cubeTokenFor(none, 'viewer', SECRET, 1_000_000), 1_000_000).cubeCloud).toEqual({
      groups: [],
      userAttributes: {},
    });
  });

  describe('every forwarded request signs a new token for the person of the session', () => {
    let cube: StubCube;
    let server: http.Server;
    let port: number;
    let now = 1_000_000;
    let session: Partial<SessionRow> | null = null;
    /** The refusal hook's calls: "<role> <entry>". */
    const refusals: string[] = [];

    beforeAll(async () => {
      cube = await stubCube();
      const app = express();
      app.use((req, res, next) => (req.headers['x-test-telemetry'] ? observeRequest(req, res, next) : next()));
      app.use(express.json());
      app.use((_req, res, next) => {
        if (session) (res.locals as { session?: unknown }).session = { idHash: Buffer.alloc(32), ...session };
        next();
      });
      registerCubeProxy(app, {
        cubeUrl: cube.url,
        cubeApiSecret: SECRET,
        nowSeconds: () => now,
        onRefused: (s, role, entry) => refusals.push(`${s.userSub} ${role} ${entry}`),
      });
      server = app.listen(0, '127.0.0.1');
      await new Promise((resolve) => server.once('listening', resolve));
      port = (server.address() as AddressInfo).port;
    });
    afterAll(async () => {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      await cube.close();
    });
    beforeEach(() => {
      cube.seen.length = 0;
      refusals.length = 0;
      cube.requests.length = 0;
      cube.cancelCounts.length = 0;
      session = { userSub: 'made-up-sub-a', claims: { groups: ['finance'], country: 'France' } };
    });

    it('refuses SQL expressions and malformed parameter bindings before forwarding', async () => {
      session = { userSub: 'developer', claims: { roles: ['developer'] } };
      const call = async (type: string) =>
        fetch(`http://127.0.0.1:${port}/cubejs-api/v1/cubesql`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ query: 'SELECT :x', params: [{ name: 'x', type, value: 'literal' }] }),
        });
      expect((await call('expr')).status).toBe(400);
      expect((await call('number')).status).toBe(400);
      expect(cube.seen).toHaveLength(0);
      expect((await call('string')).status).toBe(200);
      expect(cube.seen).toHaveLength(1);
      session = { userSub: 'viewer', claims: { roles: ['viewer'] } };
      expect((await call('expr')).status).toBe(403);
      expect(cube.seen).toHaveLength(1);
    });

    it('correlates the response, platform log and Cube without logging client values', async () => {
      const log = vi.spyOn(console, 'log').mockImplementation(() => {});
      try {
        const ids = new Set();
        for (let i = 0; i < 2; i++) {
          const response = await fetch(`http://127.0.0.1:${port}/cubejs-api/v1/load?query=sensitive`, {
            headers: { 'x-test-telemetry': '1', 'X-CubeBI-Request-Id': 'client-controlled', 'x-request-id': 'caller' },
          });
          await response.text();
          const id = response.headers.get('x-cubebi-request-id');
          expect(id).toMatch(/^[0-9a-f-]{36}$/);
          ids.add(id);
          expect(cube.seen[i]?.['x-request-id']).toBe(id + '-caller');
          expect(JSON.parse(String(log.mock.calls[i]?.[0]))).toEqual({
            service: 'platform',
            event: 'request',
            area: 'cube',
            requestId: id,
            status: 200,
            durationMs: expect.any(Number) as number,
          });
        }
        expect(ids.size).toBe(2);
      } finally {
        log.mockRestore();
      }
    });

    it('a new token per request: each one signed at its own time, never one reused', async () => {
      now = 1_000_000;
      expect((await request(port, 'GET', '/cubejs-api/v1/meta')).status).toBe(200);
      now += 1;
      expect((await request(port, 'GET', '/cubejs-api/v1/meta')).status).toBe(200);
      const [a, b] = cube.seen.map(bearer);
      expect(a).not.toBe(b);
      expect(verified(a ?? '', 1_000_000).exp).toBe(1_000_300);
      expect(verified(b ?? '', 1_000_001).exp).toBe(1_000_301);
    });

    it('the token follows the session of each request: another person, other groups', async () => {
      now = 1_000_000;
      await request(port, 'GET', '/cubejs-api/v1/meta');
      session = { userSub: 'made-up-sub-b', claims: { groups: [], country: null } };
      await request(port, 'GET', '/cubejs-api/v1/meta');
      const [a, b] = cube.seen.map((h) => verified(bearer(h), now));
      expect([a?.sub, a?.cubeCloud]).toEqual([
        'made-up-sub-a',
        { groups: ['finance'], userAttributes: { country: 'France' } },
      ]);
      expect([b?.sub, b?.cubeCloud]).toEqual(['made-up-sub-b', { groups: [], userAttributes: {} }]);
    });

    it("the caller's Authorization header never reaches Cube; nor does any other header of the request", async () => {
      now = 1_000_000;
      const forged = jwt.sign({ sub: 'apitest-forged', cubeCloud: { groups: ['all-countries'] } }, SECRET);
      const answer = await request(port, 'GET', '/cubejs-api/v1/meta', {
        authorization: forged,
        'x-cubebi-user': 'apitest-forged',
        cookie: 'made-up=1',
      });
      expect(answer.status).toBe(200);
      const seen = cube.seen[0] ?? {};
      expect(bearer(seen)).not.toBe(forged);
      expect(verified(bearer(seen), now).sub).toBe('made-up-sub-a');
      expect(seen['x-cubebi-user']).toBeUndefined();
      expect(seen.cookie).toBeUndefined();
    });

    it('the proxy decides the Cube permission itself, on the decoded path, without the gate (plan 1.5 package 1)', async () => {
      // A session without roles is a Viewer (D-1.5-a): meta without a query string only; sql, dry-run and any query
      // string on meta (a bare "?" included, sent as written by http.request) are refused before anything is sent.
      for (const path of [
        '/cubejs-api/v1/sql',
        '/cubejs-api/v1/%73ql',
        '/cubejs-api/v1/dry%2Drun',
        '/cubejs-api/v1/cubesql',
        '/cubejs-api/v1/meta?',
        '/cubejs-api/v1/meta?extended',
        '/cubejs-api/v1/meta?extended%5B%5D=1',
      ]) {
        const answer = await request(port, 'GET', path);
        expect([answer.status, answer.body], path).toEqual([403, '{"error":"Not allowed for your role"}']);
      }
      expect(cube.seen).toEqual([]);
      // Each refusal calls the refusal hook (the audit record, plan 1.7 package 1) with the entry's name: "cube" and the
      // decoded path, never the raw one.
      expect(refusals).toEqual([
        'made-up-sub-a viewer cube sql',
        'made-up-sub-a viewer cube sql',
        'made-up-sub-a viewer cube dry-run',
        'made-up-sub-a viewer cube cubesql',
        'made-up-sub-a viewer cube meta',
        'made-up-sub-a viewer cube meta',
        'made-up-sub-a viewer cube meta',
      ]);
      refusals.length = 0;
      expect((await request(port, 'GET', '/cubejs-api/v1/meta')).status).toBe(200);
      expect((await request(port, 'GET', '/cubejs-api/v1/load')).status).toBe(200);
      // An unlisted path is still 404, whatever the role, and no refusal.
      expect((await request(port, 'GET', '/cubejs-api/v1/context')).status).toBe(404);
      expect(refusals).toEqual([]);
      // An Explorer: Semantic SQL is a Developer's (D-1.5-f), refused by its decoded path before anything is sent.
      session = { userSub: 'made-up-sub-a', claims: { groups: [], roles: ['explorer'], country: null } };
      cube.seen.length = 0;
      for (const path of [
        '/cubejs-api/v1/cubesql',
        '/cubejs-api/v1/cubesql%2Fparams',
        '/cubejs-api/v1/convert-query',
        '/cubejs-api/v1/sql-filters',
      ]) {
        const answer = await request(port, 'GET', path);
        expect([answer.status, answer.body], path).toEqual([403, '{"error":"Not allowed for your role"}']);
      }
      expect(cube.seen).toEqual([]);
      // A Developer: the same requests are forwarded, by their decoded path.
      session = { userSub: 'made-up-sub-a', claims: { groups: [], roles: ['developer'], country: null } };
      cube.seen.length = 0;
      for (const path of [
        '/cubejs-api/v1/%73ql',
        '/cubejs-api/v1/meta?',
        '/cubejs-api/v1/meta?extended',
        '/cubejs-api/v1/cubesql%2Fparams',
      ]) {
        expect((await request(port, 'GET', path)).status, path).toBe(200);
      }
      expect(cube.seen.length).toBe(4);
      expect(refusals).toEqual([
        'made-up-sub-a explorer cube cubesql',
        'made-up-sub-a explorer cube cubesql/params',
        'made-up-sub-a explorer cube convert-query',
        'made-up-sub-a explorer cube sql-filters',
      ]);
    });

    // Plan 1.4 package 7 (task 1.4.5, D-1.4-k): the token Cube receives carries, as cubebi.role, the role the gate used
    // for that request, read from the same session row; when the gate refuses, nothing is forwarded.
    const roleSent = (h: http.IncomingHttpHeaders | undefined): unknown =>
      (verified(bearer(h ?? {}), now).cubebi as { role?: unknown } | undefined)?.role;

    it('the token carries the role the gate used: each of the four roles', async () => {
      now = 1_000_000;
      for (const role of ['viewer', 'explorer', 'developer', 'admin'] as const) {
        session = { userSub: 'made-up-sub-a', claims: { groups: ['finance'], roles: [role], country: 'France' } };
        cube.seen.length = 0;
        expect((await request(port, 'GET', '/cubejs-api/v1/load')).status, role).toBe(200);
        expect(cube.seen.length, role).toBe(1);
        expect(roleSent(cube.seen[0]), role).toBe(role);
        const claims = verified(bearer(cube.seen[0] ?? {}), now);
        expect(Object.keys(claims).sort(), role).toEqual(['cubeCloud', 'cubebi', 'exp', 'iat', 'sub']);
        expect(claims.cubeCloud, role).toEqual({ groups: ['finance'], userAttributes: { country: 'France' } });
      }
      // A Developer's own route: forwarded with developer; the same route for an Explorer is refused, nothing sent.
      session = { userSub: 'made-up-sub-a', claims: { groups: [], roles: ['developer'], country: null } };
      cube.seen.length = 0;
      expect((await request(port, 'GET', '/cubejs-api/v1/sql')).status).toBe(200);
      expect(roleSent(cube.seen[0])).toBe('developer');
      session = { userSub: 'made-up-sub-a', claims: { groups: [], roles: ['explorer'], country: null } };
      cube.seen.length = 0;
      expect((await request(port, 'GET', '/cubejs-api/v1/sql')).status).toBe(403);
      expect(cube.seen).toEqual([]);
      expect(refusals).toEqual(['made-up-sub-a explorer cube sql']);
    });

    it('the highest of several roles is the one sent, as the gate decides it (D-1.5-b)', async () => {
      now = 1_000_000;
      session = {
        userSub: 'made-up-sub-a',
        claims: { groups: [], roles: ['viewer', 'admin', 'explorer'], country: null },
      };
      await request(port, 'GET', '/cubejs-api/v1/meta');
      expect(roleSent(cube.seen[0])).toBe('admin');
    });

    it('a session with no roles claim, a roles claim of ["admin", 7], or an unknown role: viewer, as the gate decides', async () => {
      now = 1_000_000;
      const rows: Array<[string, Record<string, unknown>]> = [
        ['no roles claim', { groups: ['finance'], country: 'France' }],
        ['["admin", 7]', { groups: ['finance'], roles: ['admin', 7], country: 'France' }],
        ['an unknown role', { groups: ['finance'], roles: ['owner'], country: 'France' }],
        ['other case', { groups: ['finance'], roles: ['Admin'], country: 'France' }],
        ['not a list', { groups: ['finance'], roles: 'admin', country: 'France' }],
      ];
      for (const [label, claims] of rows) {
        session = { userSub: 'made-up-sub-a', claims };
        cube.seen.length = 0;
        refusals.length = 0;
        expect((await request(port, 'GET', '/cubejs-api/v1/load')).status, label).toBe(200);
        expect(roleSent(cube.seen[0]), label).toBe('viewer');
        // The gate decided viewer too: a Developer's route is refused, nothing is sent, and the refusal names viewer.
        cube.seen.length = 0;
        expect((await request(port, 'GET', '/cubejs-api/v1/sql')).status, label).toBe(403);
        expect(cube.seen, label).toEqual([]);
        expect(refusals, label).toEqual(['made-up-sub-a viewer cube sql']);
      }
    });

    it('two requests of one session whose row changed between them: each token carries the role of its own request', async () => {
      now = 1_000_000;
      session = { userSub: 'made-up-sub-a', claims: { groups: [], roles: ['admin'], country: null } };
      await request(port, 'GET', '/cubejs-api/v1/sql');
      session = { userSub: 'made-up-sub-a', claims: { groups: [], roles: ['viewer'], country: null } };
      await request(port, 'GET', '/cubejs-api/v1/load');
      expect(cube.seen.map(roleSent)).toEqual(['admin', 'viewer']);
      // And back up: the next request's row is read again, nothing is cached.
      session = { userSub: 'made-up-sub-a', claims: { groups: [], roles: ['developer'], country: null } };
      await request(port, 'GET', '/cubejs-api/v1/sql');
      expect(cube.seen.map(roleSent)).toEqual(['admin', 'viewer', 'developer']);
      // The row that changed to viewer between two requests: the Developer's route is refused on the second.
      session = { userSub: 'made-up-sub-a', claims: { groups: [], roles: ['viewer'], country: null } };
      cube.seen.length = 0;
      expect((await request(port, 'GET', '/cubejs-api/v1/sql')).status).toBe(403);
      expect(cube.seen).toEqual([]);
    });

    it('cancels again after the last open poll, even if the caller id is reused', async () => {
      now = 1_000_000;
      let release!: () => void;
      const pending = new Promise<void>((resolve) => {
        release = resolve;
      });
      let notify!: () => void;
      const ready = new Promise<void>((resolve) => {
        notify = resolve;
      });
      const cancelled: string[] = [];
      const forwarded = vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, init) => {
        if (typeof url !== 'string') throw new Error('Expected a Cube URL');
        if (init?.method === 'DELETE') {
          cancelled.push(url.split('/').at(-1)!);
          return new Response(JSON.stringify({ result: [{ query: 'private SQL' }] }));
        }
        if (url.endsWith('load')) {
          notify();
          await pending;
        }
        return new Response('{}');
      });
      try {
        const path = '/cubejs-api/v1/running-query/slow';
        const headers = { 'x-request-id': 'slow' };
        const first = request(port, 'GET', '/cubejs-api/v1/load', headers);
        await ready;
        // While the real owner still waits for the load, a second session
        // cannot reach Cube through either the caller id or the minted id.
        const owner = session;
        session = { userSub: 'user-b', idHash: Buffer.from('other'), claims: { roles: ['viewer'] } };
        const minted = new Headers(forwarded.mock.calls[0]?.[1]?.headers).get('x-request-id');
        expect(minted).toMatch(/^[a-f0-9-]{36}-slow$/);
        for (const route of [path, '/cubejs-api/v1/running-query/' + minted]) {
          expect(await request(port, 'DELETE', route)).toEqual({ status: 200, body: '{"cancelled":0}' });
        }
        expect(cancelled).toEqual([]);
        session = owner;
        expect(await request(port, 'DELETE', path)).toEqual({ status: 200, body: '{"cancelled":1}' });
        expect(cancelled[0]).toMatch(/^[a-f0-9-]{36}-slow$/);
        expect(await request(port, 'DELETE', path)).toEqual({ status: 200, body: '{"cancelled":0}' });
        session = { userSub: 'made-up-sub-a', claims: { roles: ['developer'] } };
        await request(port, 'POST', '/cubejs-api/v1/cubesql', headers);
        release();
        await first;
        expect(cancelled).toEqual([cancelled[0], cancelled[0]]);
        expect(await request(port, 'DELETE', path)).toEqual({ status: 200, body: '{"cancelled":1}' });
        expect(cancelled[2]).not.toBe(cancelled[0]);
      } finally {
        release();
        forwarded.mockRestore();
      }
    });

    it.each([
      [0, 0, 0],
      [2, 0, 3],
    ])('returns only the count of queued entries through three polls (%i, %i, %i)', async (a, b, c) => {
      now = 1_000_000;
      const headers = { 'x-request-id': 'caller' };
      session = {
        userSub: 'user',
        idHash: Buffer.from('own'),
        claims: { roles: ['admin'] },
        viewAs: { country: 'France', groups: [], role: 'viewer' },
      };
      for (let n = 0; n < 3; n++) await request(port, 'GET', '/cubejs-api/v1/load', headers);
      const minted = cube.seen.map((h) => String(h['x-request-id']));
      const cancel = (id: string) => request(port, 'DELETE', '/cubejs-api/v1/running-query/' + id);
      const owner = session;
      session = { ...owner, idHash: Buffer.from('other') };
      for (const id of ['caller', ...minted]) expect((await cancel(id)).body).toBe('{"cancelled":0}');
      expect(cube.seen).toHaveLength(3);
      session = owner;
      cube.cancelCounts.push(a, b, c);
      expect((await cancel('caller')).body).toBe(JSON.stringify({ cancelled: a + b + c }));
      expect((await cancel('caller')).body).toBe('{"cancelled":0}');
      expect(
        cube.requests
          .slice(3)
          .map((r) => r.url)
          .sort(),
      ).toEqual(minted.map((id) => '/cubejs-api/v1/running-query/' + id).sort());
    });

    it('tries every cancellation after a failure without logging private details', async () => {
      now = 1_000_000;
      for (let i = 0; i < 9; i++) {
        await request(port, 'GET', '/cubejs-api/v1/load', { 'x-request-id': 'many' });
      }
      const log = vi.spyOn(console, 'error').mockImplementation(() => {});
      const deletes = vi
        .spyOn(globalThis, 'fetch')
        .mockImplementation(() => Promise.resolve(new Response('{"result":[]}')))
        .mockResolvedValueOnce(new Response('private SQL', { status: 503 }))
        .mockRejectedValueOnce(new Error('private text'))
        .mockResolvedValueOnce(new Response('malformed sensitive JSON'));
      try {
        const result = await request(port, 'DELETE', '/cubejs-api/v1/running-query/many');
        expect(result).toEqual({ status: 502, body: '{"error":"Cube is unreachable"}' });
        expect(deletes.mock.calls.map(([url]) => url)).toEqual(
          cube.seen.map((h) => cube.url + '/cubejs-api/v1/running-query/' + String(h['x-request-id'])),
        );
        expect(new Set(deletes.mock.calls.map(([, init]) => init?.signal)).size).toBe(9);
        expect(log.mock.calls).toEqual([['Cube cancellation failed (502)']]);
      } finally {
        deletes.mockRestore();
        log.mockRestore();
      }
    });

    it('the cancel route carries the role too', async () => {
      now = 1_000_000;
      session = { userSub: 'made-up-sub-a', claims: { groups: [], roles: ['explorer'], country: null } };
      await request(port, 'GET', '/cubejs-api/v1/load', { 'x-request-id': 'apitest-made-up-id' });
      cube.seen.length = 0;
      expect((await request(port, 'DELETE', '/cubejs-api/v1/running-query/apitest-made-up-id')).status).toBe(200);
      expect(roleSent(cube.seen[0])).toBe('explorer');
    });

    // Plan 1.4 package 8 (task 1.4.6, D-1.4-y): under a view-as context the gate decides with the context's role, and
    // the token carries the context's groups and country, the admin's own subject and the admin's own role.
    it("the token under a view-as context: subject and role the admin's own, groups and country the context's", async () => {
      now = 1_000_000;
      const context = { role: 'viewer', groups: ['all-countries', 'finance'], country: 'Germany' };
      session = {
        userSub: 'made-up-sub-admin',
        claims: { groups: [], roles: ['admin'], country: 'France' },
        viewAs: context,
      };
      expect((await request(port, 'GET', '/cubejs-api/v1/load')).status).toBe(200);
      const claims = verified(bearer(cube.seen[0] ?? {}), now);
      expect(Object.keys(claims).sort()).toEqual(['cubeCloud', 'cubebi', 'exp', 'iat', 'sub']);
      expect([claims.sub, claims.cubebi, claims.cubeCloud]).toEqual([
        'made-up-sub-admin',
        { role: 'admin' },
        { groups: ['all-countries', 'finance'], userAttributes: { country: 'Germany' } },
      ]);
      // A context without a country: no country in the token.
      session = { ...session, viewAs: { ...context, country: null } };
      cube.seen.length = 0;
      await request(port, 'GET', '/cubejs-api/v1/load');
      expect(verified(bearer(cube.seen[0] ?? {}), now).cubeCloud).toEqual({
        groups: ['all-countries', 'finance'],
        userAttributes: {},
      });
      // The gate decides with the context's role: a Developer's route is refused, nothing sent, the refusal names viewer.
      cube.seen.length = 0;
      refusals.length = 0;
      expect((await request(port, 'GET', '/cubejs-api/v1/sql')).status).toBe(403);
      expect(cube.seen).toEqual([]);
      expect(refusals).toEqual(['made-up-sub-admin viewer cube sql']);
      // A session whose real role is not admin: the stored context is ignored, its own identity and role are sent.
      session = {
        userSub: 'made-up-sub-dev',
        claims: { groups: ['finance'], roles: ['developer'], country: 'France' },
        viewAs: context,
      };
      cube.seen.length = 0;
      expect((await request(port, 'GET', '/cubejs-api/v1/sql')).status).toBe(200);
      const own = verified(bearer(cube.seen[0] ?? {}), now);
      expect([own.sub, own.cubebi, own.cubeCloud]).toEqual([
        'made-up-sub-dev',
        { role: 'developer' },
        { groups: ['finance'], userAttributes: { country: 'France' } },
      ]);
    });

    it('without a session nothing is signed or sent: 401', async () => {
      session = null;
      const answer = await request(port, 'GET', '/cubejs-api/v1/meta');
      expect(answer.status).toBe(401);
      expect(answer.body).toBe('{"error":"Not signed in"}');
      expect(cube.seen).toEqual([]);
      expect(refusals).toEqual([]);
    });
  });
});

describe('the Cube proxy in the app, behind the session middleware', () => {
  const PUBLIC = 'http://127.0.0.1:18550';
  const SESSION_KEY = Buffer.alloc(32, 7);
  const sealer = new Sealer(SESSION_KEY);
  let cube: StubCube;
  let server: http.Server;
  let port: number;
  let clock: FakeClock;
  let store: MemoryStore;
  const oidc = {
    authorizationUrl: () => `${PUBLIC}/auth/realms/cubebi/protocol/openid-connect/auth?state=made-up`,
    redeem: () => Promise.reject(new Error('not called by these tests')),
    refresh: () => Promise.reject(new Error('not called by these tests')),
    revoke: () => Promise.resolve(),
  } as unknown as Oidc;
  const pool = { query: vi.fn(() => Promise.resolve({ rows: [] })) } as unknown as pg.Pool;

  beforeAll(async () => {
    cube = await stubCube();
    const config = loadConfig({
      CUBEJS_API_SECRET: SECRET,
      CUBE_URL: cube.url,
      APP_DB_URL: 'postgres://bi_app:made-up@db:5432/bi_app',
      CUBEBI_PUBLIC_URL: PUBLIC,
      CUBEBI_SESSION_KEY: SESSION_KEY.toString('hex'),
      KEYCLOAK_PUBLIC_URL: `${PUBLIC}/auth`,
      KEYCLOAK_URL: 'http://keycloak:8080/auth',
      KEYCLOAK_ADMIN_URL: 'http://127.0.0.1:18556/auth',
      KEYCLOAK_DIRECTORY_CLIENT_SECRET: 'made-up-directory-client-for-unit-tests',
      KEYCLOAK_PLATFORM_CLIENT_SECRET: 'made-up-client-secret-0123456789abcdef0123456789',
    });
    const app = createApp(config, pool, {
      oidc,
      store: new Proxy({} as MemoryStore, {
        get: (_target, property: string) => {
          const value = (store as unknown as Record<string, unknown>)[property];
          return typeof value === 'function' ? (value as (...args: unknown[]) => unknown).bind(store) : value;
        },
      }),
      sealer,
      clock: { now: () => clock.now(), sleep: (ms) => clock.sleep(ms) },
      log: () => {},
    });
    server = app.listen(0, '127.0.0.1');
    await new Promise((resolve) => server.once('listening', resolve));
    port = (server.address() as AddressInfo).port;
  });
  afterAll(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await cube.close();
  });
  beforeEach(() => {
    // The session store's clock is the real one here: the token's iat is read from it too.
    clock = new FakeClock();
    clock.t = Date.now();
    store = new MemoryStore(clock);
    cube.seen.length = 0;
  });

  async function signedIn(sub: string, claims: Record<string, unknown>): Promise<string> {
    const value = newToken();
    const hash = sessionIdHash(value);
    await store.createExclusive(
      {
        idHash: hash,
        userSub: sub,
        idpSid: 'made-up-idp-session',
        username: 'apitest-unit-user',
        displayName: 'Alice Madeup',
        email: 'alice@example.invalid',
        claims,
        csrfToken: newToken(),
        refreshEnc: sealer.seal('refresh-token', Buffer.from('made-up-refresh-token'), hash),
        authTime: new Date(clock.now()),
      },
      null,
    );
    return value;
  }

  it("two people's requests reach Cube with their own subjects and groups, no name or e-mail address", async () => {
    const a = await signedIn('made-up-sub-a', { groups: ['finance'], roles: ['viewer'], country: 'France' });
    const b = await signedIn('made-up-sub-b', { groups: [], roles: [], country: null });
    const c = await signedIn('made-up-sub-c', { groups: [], roles: ['admin', 'viewer'], country: null });
    for (const value of [a, b, c]) {
      const answer = await request(port, 'GET', '/cubejs-api/v1/meta', {
        host: '127.0.0.1:18550',
        cookie: `cubebi_session=${value}`,
        authorization: 'made-up-forged-token',
      });
      expect(answer.status).toBe(200);
    }
    const at = Math.floor(Date.now() / 1000);
    const [ta, tb, tc] = cube.seen.map((h) => verified(bearer(h), at));
    expect(ta).toMatchObject({
      sub: 'made-up-sub-a',
      cubeCloud: { groups: ['finance'], userAttributes: { country: 'France' } },
      cubebi: { role: 'viewer' },
    });
    // No role is a Viewer (D-1.5-a), and the highest of several counts (D-1.5-b): the role the gate decided.
    expect(tb).toMatchObject({
      sub: 'made-up-sub-b',
      cubeCloud: { groups: [], userAttributes: {} },
      cubebi: { role: 'viewer' },
    });
    expect(tc).toMatchObject({ sub: 'made-up-sub-c', cubebi: { role: 'admin' } });
    for (const t of [ta, tb, tc]) {
      expect(Object.keys(t ?? {}).sort()).toEqual(['cubeCloud', 'cubebi', 'exp', 'iat', 'sub']);
      expect(Object.keys((t?.cubebi as object | undefined) ?? {})).toEqual(['role']);
      expect((t?.exp ?? 0) - (t?.iat ?? 0)).toBe(300);
      expect(JSON.stringify(t)).not.toMatch(/Alice|alice|example\.invalid|apitest-unit-user/);
    }
  });

  it('without a session, or with a made-up cookie, the proxy answers 401 and Cube is not asked', async () => {
    for (const cookie of [undefined, `cubebi_session=${'x'.repeat(43)}`]) {
      const answer = await request(port, 'GET', '/cubejs-api/v1/meta', {
        host: '127.0.0.1:18550',
        authorization: 'made-up-forged-token',
        ...(cookie ? { cookie } : {}),
      });
      expect(answer.status).toBe(401);
    }
    expect(cube.seen).toEqual([]);
  });
});
