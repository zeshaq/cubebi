// The permission matrix and its gate (src/permissions.ts; plan 1.5 package 1, steps 2 and 3): the table against the routes
// createApp registers (by walking the Express router), the Cube entries against CUBE_PATHS, and for each role the gate's
// answer to every entry, to unmatched requests and to encoded spellings, through the app with a stand-in Cube and
// database. A refused request must be exactly 403 with the fixed body and no-store, and reach neither the database nor
// Cube; an allowed one must reach its handler.
import { readFileSync } from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import type pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import { newToken, sessionIdHash } from '../src/cookies.js';
import { CSRF_REFUSAL } from '../src/csrf.js';
import { CUBE_PATHS } from '../src/cubeProxy.js';
import type { Oidc } from '../src/oidc.js';
import {
  CUBE_PERMISSIONS,
  cubePermission,
  DECIDED_IN_PROXY,
  PATHS,
  PERMISSIONS,
  permissionsOf,
  ROLE_REFUSAL,
  roleHolds,
  ROUTE_TABLE,
  type Permission,
  type RouteEntry,
} from '../src/permissions.js';
import { ROLE_ORDER, type Role } from '../src/roles.js';
import { Sealer } from '../src/seal.js';
import { VIEW_AS_HELD } from '../src/routes/viewAs.js';
import { PUBLIC_ROUTES } from '../src/session.js';
import { SESSION_SQL } from '../src/sessionStore.js';
import { RecordingAudit } from './helpers/audit.js';
import { World } from './helpers/content.js';
import { FakeClock, MemoryStore } from './helpers/memory.js';
import { walkRouter } from './helpers/router.js';

const PUBLIC = 'http://127.0.0.1:18550';
const SESSION_KEY = Buffer.alloc(32, 9);
const sealer = new Sealer(SESSION_KEY);

describe('the permission names (D-1.5-b, D-1.5-f)', () => {
  it('each permission and its lowest role', () => {
    expect(PERMISSIONS).toEqual({
      'signed-in': 'viewer',
      'content.read': 'viewer',
      'cube.query': 'viewer',
      'cube.meta': 'viewer',
      'cube.cancel': 'viewer',
      'content.download': 'explorer',
      'content.write': 'explorer',
      'cube.semantic-sql': 'developer',
      'cube.sql': 'developer',
      'cube.meta-extended': 'developer',
      'query-log.read': 'developer',
      admin: 'admin',
    });
  });

  it('roles stack: each role holds its own and every lower role permission, and nothing above', () => {
    expect(permissionsOf('viewer')).toEqual(['content.read', 'cube.cancel', 'cube.meta', 'cube.query', 'signed-in']);
    expect(permissionsOf('explorer')).toEqual([
      'content.download',
      'content.read',
      'content.write',
      'cube.cancel',
      'cube.meta',
      'cube.query',
      'signed-in',
    ]);
    expect(permissionsOf('developer')).toEqual([
      'content.download',
      'content.read',
      'content.write',
      'cube.cancel',
      'cube.meta',
      'cube.meta-extended',
      'cube.query',
      'cube.semantic-sql',
      'cube.sql',
      'query-log.read',
      'signed-in',
    ]);
    expect(permissionsOf('admin')).toEqual([...Object.keys(PERMISSIONS)].sort());
    for (const role of ROLE_ORDER) {
      for (const p of Object.keys(PERMISSIONS) as Permission[]) {
        expect(roleHolds(role, p), `${role} ${p}`).toBe(ROLE_ORDER.indexOf(role) >= ROLE_ORDER.indexOf(PERMISSIONS[p]));
      }
    }
  });
});

describe('the table against the routes', () => {
  const config = loadConfig({
    CUBEJS_API_SECRET: 'made-up-cube-secret-for-permission-tests',
    APP_DB_URL: 'postgres://bi_app:made-up@db:5432/bi_app',
    CUBEBI_PUBLIC_URL: PUBLIC,
    CUBEBI_SESSION_KEY: SESSION_KEY.toString('hex'),
    KEYCLOAK_PUBLIC_URL: `${PUBLIC}/auth`,
    KEYCLOAK_URL: 'http://keycloak:8080/auth',
    KEYCLOAK_ADMIN_URL: 'http://127.0.0.1:18556/auth',
    KEYCLOAK_DIRECTORY_CLIENT_SECRET: 'made-up-directory-client-for-unit-tests',
    KEYCLOAK_PLATFORM_CLIENT_SECRET: 'made-up-client-secret-0123456789abcdef0123456789',
  });
  const app = createApp(config, {} as pg.Pool, {
    oidc: {} as Oidc,
    store: new MemoryStore(new FakeClock()),
    sealer,
    clock: new FakeClock(),
    log: () => {},
  });

  it('every method and pattern createApp registers has exactly one table entry, or is one of the four public pairs', () => {
    const routes = walkRouter(app);
    expect(routes.length).toBeGreaterThanOrEqual(19);
    const registered: string[] = [];
    for (const route of routes) {
      // app.all registers the route for every method Node knows (Express 5), route.all as _all: both are ALL.
      const all = route.methods.includes('_ALL') || http.METHODS.every((m) => route.methods.includes(m));
      for (const path of route.paths) {
        for (const method of all ? ['ALL'] : route.methods) {
          const m = method;
          registered.push(`${m} ${path}`);
          if (PUBLIC_ROUTES.has(`${m} ${path}`)) continue;
          const entries = ROUTE_TABLE.filter((e) => e.method === m && e.path === path);
          expect(entries.length, `${m} ${path}`).toBe(1);
          // A GET route answers HEAD too (Express): the table lists HEAD beside it with the same permission.
          if (m === 'GET') {
            const head = ROUTE_TABLE.filter((e) => e.method === 'HEAD' && e.path === path);
            expect(
              head.map((e) => e.permission),
              `HEAD ${path}`,
            ).toEqual(entries.map((e) => e.permission));
          }
        }
      }
    }
    // And the other way: every entry names a registered route (HEAD that of a GET), and no pair is listed twice.
    for (const e of ROUTE_TABLE) {
      const want = e.method === 'HEAD' ? `GET ${e.path}` : `${e.method} ${e.path}`;
      expect(registered, `${e.method} ${e.path}`).toContain(want);
      expect(ROUTE_TABLE.filter((x) => x.method === e.method && x.path === e.path).length).toBe(1);
    }
    // The public pairs are registered and not in the table.
    for (const pair of PUBLIC_ROUTES) {
      expect(registered).toContain(pair);
      expect(ROUTE_TABLE.some((e) => `${e.method} ${e.path}` === pair)).toBe(false);
    }
  });

  it('only the generic Cube route is decided in the proxy, and every other entry names a permission', () => {
    expect(ROUTE_TABLE.filter((e) => e.permission === DECIDED_IN_PROXY).map((e) => `${e.method} ${e.path}`)).toEqual([
      `ALL ${PATHS.cubeOne}`,
      `ALL ${PATHS.cubeTwo}`,
    ]);
    for (const e of ROUTE_TABLE) {
      if (e.permission !== DECIDED_IN_PROXY) expect(Object.keys(PERMISSIONS)).toContain(e.permission);
    }
    // The cancel route is decided by the gate, before the generic route whose second pattern matches it too.
    const cancel = ROUTE_TABLE.findIndex((e) => e.path === PATHS.cubeCancel);
    expect(ROUTE_TABLE[cancel]).toEqual({ method: 'DELETE', path: PATHS.cubeCancel, permission: 'cube.cancel' });
    expect(cancel).toBeLessThan(ROUTE_TABLE.findIndex((e) => e.path === PATHS.cubeTwo));
    // The directory, audit search (plan 1.7 package 2) and the two view-as entries need admin, and exactly the view-as two
    // are decided with the real role (plan 1.4 package 8): an admin in a context of a lower role can always stop it, and
    // a second start reaches its 409, while the audit search is refused there.
    expect(ROUTE_TABLE.filter((e) => e.permission === 'admin').map((e) => `${e.method} ${e.path}`)).toEqual([
      `GET ${PATHS.auditLog}`,
      `HEAD ${PATHS.auditLog}`,
      `GET ${PATHS.adminJobs}`,
      `HEAD ${PATHS.adminJobs}`,
      `GET ${PATHS.modelDraft}`,
      `HEAD ${PATHS.modelDraft}`,
      `POST ${PATHS.modelDraft}`,
      `PUT ${PATHS.modelDraft}`,
      `GET ${PATHS.adminUsage}`,
      `HEAD ${PATHS.adminUsage}`,
      `GET ${PATHS.adminAiUsage}`,
      `HEAD ${PATHS.adminAiUsage}`,
      `GET ${PATHS.adminAi}`,
      `HEAD ${PATHS.adminAi}`,
      `POST ${PATHS.adminAiCheck}`,
      `GET ${PATHS.adminPeople}`,
      `HEAD ${PATHS.adminPeople}`,
      `GET ${PATHS.adminPerson}`,
      `HEAD ${PATHS.adminPerson}`,
      `GET ${PATHS.adminGroups}`,
      `HEAD ${PATHS.adminGroups}`,
      `GET ${PATHS.adminGroup}`,
      `HEAD ${PATHS.adminGroup}`,

      `POST ${PATHS.viewAs}`,
      `DELETE ${PATHS.viewAs}`,
    ]);
    expect(ROUTE_TABLE.filter((e) => e.realRole === true).map((e) => `${e.method} ${e.path}`)).toEqual([
      `POST ${PATHS.viewAs}`,
      `DELETE ${PATHS.viewAs}`,
    ]);
    expect(PATHS.viewAs).toBe('/api/admin/view-as');
    expect(PATHS.auditLog).toBe('/api/audit-log');
  });

  it('dashboard presets are read with content.read and written with content.write, as dashboard items', () => {
    expect(PATHS.dashboardPresets).toBe('/api/dashboards/:id/presets');
    expect(PATHS.dashboardPreset).toBe('/api/dashboards/:id/presets/:presetId');
    expect(
      ROUTE_TABLE.filter((e) => e.path === PATHS.dashboardPresets || e.path === PATHS.dashboardPreset).map(
        (e) => `${e.method} ${e.path} ${e.permission}`,
      ),
    ).toEqual([
      `GET ${PATHS.dashboardPresets} content.read`,
      `HEAD ${PATHS.dashboardPresets} content.read`,
      `POST ${PATHS.dashboardPresets} content.write`,
      `PUT ${PATHS.dashboardPreset} content.write`,
      `DELETE ${PATHS.dashboardPreset} content.write`,
    ]);
  });

  it('a dashboard link is read with content.read and its slug is set with content.write', () => {
    expect(PATHS.dashboardLink).toBe('/api/dashboard-links/:slug');
    expect(PATHS.dashboardSlug).toBe('/api/dashboards/:id/slug');
    expect(
      ROUTE_TABLE.filter((e) => e.path === PATHS.dashboardLink || e.path === PATHS.dashboardSlug).map(
        (e) => `${e.method} ${e.path} ${e.permission}`,
      ),
    ).toEqual([
      `GET ${PATHS.dashboardLink} content.read`,
      `HEAD ${PATHS.dashboardLink} content.read`,
      `PUT ${PATHS.dashboardSlug} content.write`,
    ]);
  });

  it('only content writers can duplicate a workbook', () => {
    expect(PATHS.duplicateWorkbook).toBe('/api/workbooks/:id/duplicate');
    expect(
      ROUTE_TABLE.filter((e) => e.path === PATHS.duplicateWorkbook).map((e) => `${e.method} ${e.path} ${e.permission}`),
    ).toEqual([`POST ${PATHS.duplicateWorkbook} content.write`]);
  });

  it('dashboard draft history is written with content.write throughout', () => {
    expect(PATHS.dashboardDraft).toBe('/api/dashboards/:id/draft');
    expect(PATHS.dashboardVersions).toBe('/api/dashboards/:id/versions');
    expect(PATHS.dashboardPublish).toBe('/api/dashboards/:id/publish');
    expect(PATHS.dashboardRestore).toBe('/api/dashboards/:id/restore');
    expect(
      ROUTE_TABLE.filter((e) =>
        new Set<string>([
          PATHS.dashboardDraft,
          PATHS.dashboardVersions,
          PATHS.dashboardPublish,
          PATHS.dashboardRestore,
        ]).has(e.path),
      ).map((e) => `${e.method} ${e.path} ${e.permission}`),
    ).toEqual([
      `GET ${PATHS.dashboardDraft} content.write`,
      `HEAD ${PATHS.dashboardDraft} content.write`,
      `GET ${PATHS.dashboardVersions} content.write`,
      `HEAD ${PATHS.dashboardVersions} content.write`,
      `PUT ${PATHS.dashboardDraft} content.write`,
      `POST ${PATHS.dashboardPublish} content.write`,
      `POST ${PATHS.dashboardRestore} content.write`,
    ]);
  });

  it('the keys of the Cube permission map equal CUBE_PATHS exactly', () => {
    expect([...CUBE_PERMISSIONS.keys()].sort()).toEqual([...CUBE_PATHS].sort());
  });

  it('a Cube path with no entry is refused (null), whatever its query string', () => {
    for (const p of [
      'run-scheduled-refresh',
      'pre-aggregations/jobs',
      'context',
      'constructor',
      '__proto__',
      'LOAD',
      '',
    ]) {
      expect(cubePermission(p, false), p).toBeNull();
      expect(cubePermission(p, true), p).toBeNull();
    }
    expect(cubePermission('meta', false)).toBe('cube.meta');
    expect(cubePermission('meta', true)).toBe('cube.meta-extended');
    expect(cubePermission('load', true)).toBe('cube.query');
    expect(cubePermission('sql', false)).toBe('cube.sql');
    expect(cubePermission('dry-run', false)).toBe('cube.sql');
    for (const p of ['cubesql', 'cubesql/params', 'convert-query', 'sql-filters'])
      expect(cubePermission(p, false)).toBe('cube.semantic-sql');
  });
});

interface AccessSpec {
  method: string;
  path: string;
  body: string;
}

function parseAccessSpecs(script: string): AccessSpec[] {
  const start = script.indexOf('ACCESS_SPECS=(');
  if (start === -1) throw new Error('ACCESS_SPECS block is missing');
  const bodyStart = start + 'ACCESS_SPECS=('.length;
  const close = /\n\)/.exec(script.slice(bodyStart));
  if (!close) throw new Error('ACCESS_SPECS block is not closed');
  const body = script.slice(bodyStart, bodyStart + close.index);
  const specs: AccessSpec[] = [];
  let i = 0;
  while (i < body.length) {
    while (i < body.length && /\s/.test(body[i] ?? '')) i++;
    if (i >= body.length) break;
    if (body[i] !== "'") throw new Error('ACCESS_SPECS holds an entry that is not single-quoted');
    const end = body.indexOf("'", i + 1);
    if (end === -1) throw new Error('ACCESS_SPECS holds an entry that is not closed');
    const parts = body
      .slice(i + 1, end)
      .split(/\s+/)
      .filter(Boolean);
    if (parts.length !== 3)
      throw new Error(`ACCESS_SPECS entry does not hold method, path and body: ${body.slice(i + 1, end)}`);
    const [method = '', path = '', entryBody = ''] = parts;
    if (!/^[A-Z]+$/.test(method)) throw new Error(`ACCESS_SPECS entry holds a bad method: ${method}`);
    if (!path.startsWith('/')) throw new Error(`ACCESS_SPECS entry holds a bad path: ${path}`);
    if (entryBody !== '-' && entryBody !== '{}') throw new Error(`ACCESS_SPECS entry holds a bad body: ${entryBody}`);
    specs.push({ method, path, body: entryBody });
    i = end + 1;
  }
  if (specs.length === 0) throw new Error('ACCESS_SPECS block is empty');
  return specs;
}

function pathMatchesPattern(pattern: string, path: string): boolean {
  const want = pattern.split('/');
  const got = path.split('/');
  if (want.length !== got.length) return false;
  return want.every((segment, index) =>
    segment.startsWith(':') ? segment.length > 1 && got[index] !== '' : segment === got[index],
  );
}

function methodCovers(entryMethod: string, specMethod: string): boolean {
  if (entryMethod === 'ALL') return true;
  if (entryMethod === 'HEAD') return specMethod === 'GET';
  return entryMethod === specMethod;
}

function isMoreSpecific(other: string, pattern: string): boolean {
  const a = other.split('/');
  const b = pattern.split('/');
  if (a.length !== b.length) return false;
  if (!a.some((segment, index) => b[index]?.startsWith(':') && !segment.startsWith(':'))) return false;
  return a.every((segment, index) => segment === b[index] || b[index]?.startsWith(':'));
}

function uncoveredRouteEntries(
  table: readonly Pick<RouteEntry, 'method' | 'path'>[],
  specs: readonly AccessSpec[],
): Pick<RouteEntry, 'method' | 'path'>[] {
  return table.filter(
    (entry) =>
      !specs.some(
        (spec) =>
          methodCovers(entry.method, spec.method) &&
          pathMatchesPattern(entry.path, spec.path) &&
          !table.some(
            (other) =>
              other.path !== entry.path &&
              isMoreSpecific(other.path, entry.path) &&
              pathMatchesPattern(other.path, spec.path),
          ),
      ),
  );
}

const SEPARATE_CHECKS: Array<{ method: string; path: string; label: string }> = [
  {
    method: 'GET',
    path: '/api/me',
    label:
      'GET /api/me without a cookie, with a made-up one (43 base64url characters, so it is looked up) and with two: 401 Not signed in',
  },
  {
    method: 'POST',
    path: '/api/auth/logout',
    label: 'POST /api/auth/logout without a session: 401 (nothing to end; rule 8)',
  },
];

describe('verify.sh ACCESS_SPECS against ROUTE_TABLE', () => {
  const script = readFileSync(new URL('../../scripts/verify.sh', import.meta.url), 'utf8');

  it('every table entry except the two separate checks is covered by ACCESS_SPECS', () => {
    for (const separate of SEPARATE_CHECKS) {
      expect(
        ROUTE_TABLE.some((entry) => entry.method === separate.method && entry.path === separate.path),
        `${separate.method} ${separate.path}`,
      ).toBe(true);
    }
    const table = ROUTE_TABLE.filter(
      (entry) =>
        !SEPARATE_CHECKS.some(
          (separate) => methodCovers(entry.method, separate.method) && separate.path === entry.path,
        ),
    );
    expect(uncoveredRouteEntries(table, parseAccessSpecs(script))).toEqual([]);
  });

  it('the two separate checks keep their own labels in verify.sh', () => {
    for (const separate of SEPARATE_CHECKS)
      expect(script, `${separate.method} ${separate.path}`).toContain(separate.label);
  });

  it('a missing, empty or unparseable ACCESS_SPECS block fails', () => {
    expect(() => parseAccessSpecs('')).toThrow();
    expect(() => parseAccessSpecs('ACCESS_SPECS=(\n)\n')).toThrow();
    expect(() => parseAccessSpecs("ACCESS_SPECS=(\n  'GET /api/me'\n)\n")).toThrow();
    expect(() => parseAccessSpecs('ACCESS_SPECS=(\n  GET /api/me -\n)\n')).toThrow();
    expect(() => parseAccessSpecs('ACCESS_SPECS=(\n  "GET /api/me -"\n)\n')).toThrow();
    expect(() => parseAccessSpecs("ACCESS_SPECS=(\n  'GET api/me -'\n)\n")).toThrow();
    expect(() => parseAccessSpecs("ACCESS_SPECS=(\n  'GET /api/me x'\n)\n")).toThrow();
    expect(() => parseAccessSpecs("ACCESS_SPECS=(\n  'get /api/me -'\n)\n")).toThrow();
    expect(() => parseAccessSpecs("ACCESS_SPECS=(\n  'GET /api/me -' trailing\n)\n")).toThrow();
    expect(() => parseAccessSpecs("ACCESS_SPECS=(\n  'GET /api/me -'\n")).toThrow();
  });

  it('a parameter is exactly one segment, literals match exactly, and HEAD is covered only by GET', () => {
    const table = [
      { method: 'GET', path: '/api/reports/:id' },
      { method: 'HEAD', path: '/api/reports/:id' },
      { method: 'GET', path: '/api/folders/:id' },
    ] as const;
    const covered: AccessSpec[] = [
      { method: 'GET', path: '/api/reports/0', body: '-' },
      { method: 'GET', path: '/api/folders/0', body: '-' },
    ];
    expect(uncoveredRouteEntries(table, covered)).toEqual([]);
    expect(uncoveredRouteEntries(table, [{ method: 'GET', path: '/api/reports', body: '-' }])).toHaveLength(3);
    expect(uncoveredRouteEntries(table, [{ method: 'GET', path: '/api/reports/0/extra', body: '-' }])).toHaveLength(3);
    expect(uncoveredRouteEntries(table, [{ method: 'GET', path: '/api/reports/', body: '-' }])).toHaveLength(3);
    expect(uncoveredRouteEntries(table, [{ method: 'POST', path: '/api/reports/0', body: '{}' }])).toHaveLength(3);
    expect(uncoveredRouteEntries(table, [{ method: 'HEAD', path: '/api/reports/0', body: '-' }])).toHaveLength(3);
    expect(
      uncoveredRouteEntries([{ method: 'HEAD', path: '/api/me' }], [{ method: 'GET', path: '/api/me', body: '-' }]),
    ).toEqual([]);
    expect(
      uncoveredRouteEntries([{ method: 'GET', path: '/api/me' }], [{ method: 'HEAD', path: '/api/me', body: '-' }]),
    ).toHaveLength(1);
  });

  it('ALL is covered by any method, but a more specific path does not cover the generic one', () => {
    const table = [
      { method: 'DELETE', path: '/cubejs-api/v1/running-query/:id' },
      { method: 'ALL', path: '/cubejs-api/v1/:a' },
      { method: 'ALL', path: '/cubejs-api/v1/:a/:b' },
    ] as const;
    const runningQuery: AccessSpec = {
      method: 'DELETE',
      path: '/cubejs-api/v1/running-query/verify-no-such-query',
      body: '-',
    };
    expect(uncoveredRouteEntries(table, [runningQuery])).toEqual([
      { method: 'ALL', path: '/cubejs-api/v1/:a' },
      { method: 'ALL', path: '/cubejs-api/v1/:a/:b' },
    ]);
    expect(
      uncoveredRouteEntries(table, [
        runningQuery,
        { method: 'GET', path: '/cubejs-api/v1/meta', body: '-' },
        { method: 'GET', path: '/cubejs-api/v1/cubesql/params', body: '-' },
      ]),
    ).toEqual([]);
    expect(
      uncoveredRouteEntries(
        [{ method: 'ALL', path: '/cubejs-api/v1/:a' }],
        [{ method: 'POST', path: '/cubejs-api/v1/load', body: '{}' }],
      ),
    ).toEqual([]);
  });

  it('dropping or changing a real entry leaves its table entries uncovered', () => {
    const specs = parseAccessSpecs(script);
    const withoutReports = specs.filter((spec) => !(spec.method === 'GET' && spec.path === '/api/reports'));
    expect(
      uncoveredRouteEntries(ROUTE_TABLE, withoutReports).map((entry) => `${entry.method} ${entry.path}`),
    ).toContain('GET /api/reports');
    expect(
      uncoveredRouteEntries(ROUTE_TABLE, withoutReports).map((entry) => `${entry.method} ${entry.path}`),
    ).toContain('HEAD /api/reports');
    const peopleAsPost = specs.map((spec) =>
      spec.method === 'GET' && spec.path === '/api/people' ? { ...spec, method: 'POST', body: '{}' } : spec,
    );
    expect(uncoveredRouteEntries(ROUTE_TABLE, peopleAsPost).map((entry) => `${entry.method} ${entry.path}`)).toContain(
      'GET /api/people',
    );
  });
});

// ---- The gate through the app ---------------------------------------------------------------------------------------
interface StubCube {
  url: string;
  seen: string[];
  close: () => Promise<void>;
}
async function stubCube(): Promise<StubCube> {
  const seen: string[] = [];
  const server = http.createServer((req, res) => {
    seen.push(`${req.method} ${req.url}`);
    req.resume();
    req.on('end', () => {
      res.setHeader('content-type', 'application/json');
      res.end('{}');
    });
  });
  server.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}`,
    seen,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

interface Answer {
  status: number;
  body: string;
  headers: http.IncomingHttpHeaders;
}

/**
 * Whether a role holds a permission, by the matrix as D-1.5-b and D-1.5-f write it, independently of
 * src/permissions.ts (so that a broken comparison there cannot also change what these tests expect).
 */
const LOWEST: Record<Permission, Role> = {
  'signed-in': 'viewer',
  'content.read': 'viewer',
  'cube.query': 'viewer',
  'cube.meta': 'viewer',
  'cube.cancel': 'viewer',
  'content.download': 'explorer',
  'content.write': 'explorer',
  'cube.semantic-sql': 'developer',
  'cube.sql': 'developer',
  'cube.meta-extended': 'developer',
  'query-log.read': 'developer',
  admin: 'admin',
};
const RANK: Record<Role, number> = { viewer: 0, explorer: 1, developer: 2, admin: 3 };
const expectHolds = (role: Role, permission: Permission): boolean => RANK[role] >= RANK[LOWEST[permission]];

/** A role of the test, or none: a session whose claims hold no role (a Viewer, D-1.5-a). */
type Who = Role | 'none';
const WHO: Who[] = ['none', 'viewer', 'explorer', 'developer', 'admin'];
const effective = (who: Who): Role => (who === 'none' ? 'viewer' : who);

describe('the gate, for each role', () => {
  let cube: StubCube;
  let server: http.Server;
  let port: number;
  let clock: FakeClock;
  let store: MemoryStore;
  let queries = 0;
  const reply = { rows: [{ id: 1 }], rowCount: 1 };
  // Content 1 of every kind, open to everyone; the test's own requests are answered from it.
  let world: World;
  // A test may answer some statements of a transaction otherwise (the view-as start of a session that holds a context).
  let answer: (text: string) => { rows: unknown[]; rowCount: number } | undefined = () => undefined;
  const pool = {
    query: () => {
      queries++;
      return Promise.resolve(reply);
    },
    connect: () => {
      queries++;
      return Promise.resolve({
        query: (text: string, values?: unknown[]) =>
          Promise.resolve(answer(text) ?? world.answer(text, values) ?? reply),
        release: () => {},
        on: () => {},
        off: () => {},
      });
    },
  } as unknown as pg.Pool;
  // The audit log's after-the-fact records (refusals, sign-outs), apart from the database stand-in: a refusal must not
  // reach the database's content, and its record goes through this writer.
  const audit = new RecordingAudit();
  const oidc = {
    authorizationUrl: () => `${PUBLIC}/auth/realms/cubebi/protocol/openid-connect/auth?state=made-up`,
    redeem: () => Promise.reject(new Error('not called by these tests')),
    refresh: () => Promise.reject(new Error('not called by these tests')),
    revoke: () => Promise.resolve(),
  } as unknown as Oidc;

  beforeAll(async () => {
    cube = await stubCube();
    const config = loadConfig({
      CUBEJS_API_SECRET: 'made-up-cube-secret-for-permission-tests',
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
      directoryFetch: () => Promise.resolve(new Response(null, { status: 403 })),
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
      audit,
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
    clock = new FakeClock();
    store = new MemoryStore(clock);
    cube.seen.length = 0;
    queries = 0;
    audit.records = [];
    answer = () => undefined;
    world = new World().folder(1).report(1).dashboard(1);
    world.tiles = [{ id: 1, dashboard_id: 1, report_id: 1, position: 0, width: 1 }];
    for (const kind of ['folder', 'report', 'dashboard'] as const) world.grant(kind, 1, 'everyone', 'full');
  });

  let made = 0;
  /** A session of a person of that role; each a person of its own (a sign-out's cut-off is per person). */
  async function session(who: Who): Promise<{ value: string; csrf: string }> {
    made++;
    const value = newToken();
    const csrf = newToken();
    const hash = sessionIdHash(value);
    await store.createExclusive(
      {
        idHash: hash,
        userSub: `made-up-sub-${who}-${made}`,
        idpSid: 'made-up-idp-session',
        username: `apitest-unit-${who}`,
        displayName: 'API Test',
        email: '',
        claims: { groups: [], roles: who === 'none' ? [] : [who], country: 'Germany' },
        csrfToken: csrf,
        refreshEnc: sealer.seal('refresh-token', Buffer.from('made-up-refresh-token'), hash),
        authTime: new Date(clock.now()),
      },
      null,
    );
    return { value, csrf };
  }

  /** One request with a literal path (http.request sends it as written: "%73ql" and a bare "?" stay as they are). */
  function send(s: { value: string; csrf: string }, method: string, path: string, body?: unknown): Promise<Answer> {
    const text = body === undefined ? undefined : JSON.stringify(body);
    return new Promise((resolve, reject) => {
      const req = http.request(
        {
          host: '127.0.0.1',
          port,
          method,
          path,
          headers: {
            host: '127.0.0.1:18550',
            cookie: `cubebi_session=${s.value}`,
            'x-csrf-token': s.csrf,
            origin: PUBLIC,
            ...(text === undefined
              ? {}
              : { 'content-type': 'application/json', 'content-length': String(Buffer.byteLength(text)) }),
          },
        },
        (res) => {
          let data = '';
          res.on('data', (chunk: Buffer) => (data += chunk.toString()));
          res.on('end', () => resolve({ status: res.statusCode ?? 0, body: data, headers: res.headers }));
        },
      );
      req.on('error', (e) => reject(new Error(`${method} ${path}: ${e.message}`)));
      req.end(text);
    });
  }

  /** A refusal by role: 403, no-store, and the fixed body (a HEAD answer has no body: its status and no-store only). */
  function refused(a: Answer, label: string, method = 'GET'): void {
    expect(a.status, label).toBe(403);
    expect(a.headers['cache-control'], label).toBe('no-store');
    expect(a.body, label).toBe(method === 'HEAD' ? '' : JSON.stringify(ROLE_REFUSAL));
  }
  const NOT_FOUND = '{"error":"Not found"}';

  // Every table entry with a concrete path and a well-formed body, so that the body parser and validation cannot answer
  // first. reaches: what an allowed request must touch (the database, Cube, or neither for the session routes).
  const REPORT = { name: 'apitest-unit-report', query_kind: 'json', query: { measures: ['sales.revenue'] } };
  // fresh: the case ends the session (sign-out), so it gets a session of its own.
  const ENTRY_CASES: Array<{
    method: string;
    path: string;
    body?: unknown;
    permission: Permission;
    reaches: 'invalid' | 'unavailable' | 'disabled' | 'directory' | 'db' | 'cube' | 'none';
    fresh?: boolean;
  }> = [
    { method: 'POST', path: '/api/auth/logout', permission: 'signed-in', reaches: 'none', fresh: true },
    { method: 'POST', path: '/api/auth/logout-everywhere', permission: 'signed-in', reaches: 'none', fresh: true },
    { method: 'GET', path: '/api/me', permission: 'signed-in', reaches: 'none' },
    { method: 'HEAD', path: '/api/me', permission: 'signed-in', reaches: 'none' },
    {
      method: 'POST',
      path: '/api/reports/1/download',
      body: { format: 'pdf' },
      permission: 'content.download',
      reaches: 'db',
    },
    {
      method: 'POST',
      path: '/api/dashboards/1/download',
      body: { format: 'png' },
      permission: 'content.download',
      reaches: 'db',
    },
    { method: 'GET', path: '/api/inbox', permission: 'signed-in', reaches: 'db' },
    { method: 'HEAD', path: '/api/inbox', permission: 'signed-in', reaches: 'db' },
    { method: 'GET', path: '/api/inbox/unread', permission: 'signed-in', reaches: 'db' },
    { method: 'HEAD', path: '/api/inbox/unread', permission: 'signed-in', reaches: 'db' },
    { method: 'GET', path: '/api/inbox/1/answer', permission: 'signed-in', reaches: 'unavailable' },
    { method: 'HEAD', path: '/api/inbox/1/answer', permission: 'signed-in', reaches: 'unavailable' },
    { method: 'POST', path: '/api/inbox/1/leave', body: {}, permission: 'signed-in', reaches: 'db' },
    { method: 'POST', path: '/api/inbox/read', body: { ids: [1] }, permission: 'signed-in', reaches: 'db' },
    { method: 'GET', path: '/api/people?username=example', permission: 'content.write', reaches: 'db' },
    { method: 'HEAD', path: '/api/people?username=example', permission: 'content.write', reaches: 'db' },
    { method: 'GET', path: '/api/reports/1/grants', permission: 'content.write', reaches: 'db' },
    { method: 'HEAD', path: '/api/reports/1/grants', permission: 'content.write', reaches: 'db' },
    {
      method: 'PUT',
      path: '/api/reports/1/grants',
      permission: 'content.write',
      reaches: 'db',
      body: { principal_type: 'group', principal: 'sales', level: 'view' },
    },
    { method: 'GET', path: '/api/dashboards/1/grants', permission: 'content.write', reaches: 'db' },
    { method: 'HEAD', path: '/api/dashboards/1/grants', permission: 'content.write', reaches: 'db' },
    {
      method: 'PUT',
      path: '/api/dashboards/1/grants',
      permission: 'content.write',
      reaches: 'db',
      body: { principal_type: 'group', principal: 'sales', level: 'view' },
    },
    { method: 'GET', path: '/api/folders/1/grants', permission: 'content.write', reaches: 'db' },
    { method: 'HEAD', path: '/api/folders/1/grants', permission: 'content.write', reaches: 'db' },
    {
      method: 'PUT',
      path: '/api/folders/1/grants',
      permission: 'content.write',
      reaches: 'db',
      body: { principal_type: 'group', principal: 'sales', level: 'view' },
    },
    { method: 'GET', path: '/api/reports', permission: 'content.read', reaches: 'db' },
    { method: 'HEAD', path: '/api/reports', permission: 'content.read', reaches: 'db' },
    { method: 'GET', path: '/api/reports/1', permission: 'content.read', reaches: 'db' },
    { method: 'HEAD', path: '/api/reports/1', permission: 'content.read', reaches: 'db' },
    { method: 'GET', path: '/api/folders', permission: 'content.read', reaches: 'db' },
    { method: 'HEAD', path: '/api/folders', permission: 'content.read', reaches: 'db' },
    { method: 'GET', path: '/api/dashboards', permission: 'content.read', reaches: 'db' },
    { method: 'HEAD', path: '/api/dashboards', permission: 'content.read', reaches: 'db' },
    { method: 'GET', path: '/api/dashboards/1', permission: 'content.read', reaches: 'db' },
    { method: 'HEAD', path: '/api/dashboards/1', permission: 'content.read', reaches: 'db' },
    { method: 'POST', path: '/api/reports', body: REPORT, permission: 'content.write', reaches: 'db' },
    { method: 'PUT', path: '/api/reports/1', body: REPORT, permission: 'content.write', reaches: 'db' },
    { method: 'DELETE', path: '/api/reports/1', permission: 'content.write', reaches: 'db' },
    { method: 'PUT', path: '/api/reports/1', body: { folder_id: 1 }, permission: 'content.write', reaches: 'db' },
    {
      method: 'POST',
      path: '/api/folders',
      body: { name: 'apitest-unit-f' },
      permission: 'content.write',
      reaches: 'db',
    },
    {
      method: 'POST',
      path: '/api/workbooks/1/duplicate',
      body: { name: 'Copy' },
      permission: 'content.write',
      reaches: 'db',
    },
    { method: 'PUT', path: '/api/folders/1', body: { parent_id: null }, permission: 'content.write', reaches: 'db' },
    { method: 'DELETE', path: '/api/folders/1', permission: 'content.write', reaches: 'db' },
    { method: 'PUT', path: '/api/dashboards/1', body: { folder_id: 1 }, permission: 'content.write', reaches: 'db' },
    {
      method: 'POST',
      path: '/api/dashboards',
      body: { name: 'apitest-unit-d' },
      permission: 'content.write',
      reaches: 'db',
    },
    {
      method: 'PUT',
      path: '/api/dashboards/1',
      body: { name: 'apitest-unit-d' },
      permission: 'content.write',
      reaches: 'db',
    },
    { method: 'DELETE', path: '/api/dashboards/1', permission: 'content.write', reaches: 'db' },
    {
      method: 'POST',
      path: '/api/dashboards/1/items',
      body: { report_id: 1 },
      permission: 'content.write',
      reaches: 'db',
    },
    {
      method: 'PUT',
      path: '/api/dashboards/1/items/1',
      body: { width: 2 },
      permission: 'content.write',
      reaches: 'db',
    },
    { method: 'DELETE', path: '/api/dashboards/1/items/1', permission: 'content.write', reaches: 'db' },
    { method: 'GET', path: '/api/dashboard-links/temp', permission: 'content.read', reaches: 'db' },
    { method: 'HEAD', path: '/api/dashboard-links/temp', permission: 'content.read', reaches: 'db' },
    {
      method: 'PUT',
      path: '/api/dashboards/1/slug',
      body: { slug: 'test-1' },
      permission: 'content.write',
      reaches: 'db',
    },
    { method: 'GET', path: '/api/dashboards/1/draft', permission: 'content.write', reaches: 'db' },
    { method: 'HEAD', path: '/api/dashboards/1/draft', permission: 'content.write', reaches: 'db' },
    {
      method: 'PUT',
      path: '/api/dashboards/1/draft',
      permission: 'content.write',
      reaches: 'db',
      body: { revision: 1 },
    },
    { method: 'GET', path: '/api/dashboards/1/versions', permission: 'content.write', reaches: 'db' },
    { method: 'HEAD', path: '/api/dashboards/1/versions', permission: 'content.write', reaches: 'db' },
    {
      method: 'POST',
      path: '/api/dashboards/1/publish',
      permission: 'content.write',
      reaches: 'db',
      body: { revision: 1 },
    },
    {
      method: 'POST',
      path: '/api/dashboards/1/restore',
      permission: 'content.write',
      reaches: 'db',
      body: { revision: 1 },
    },
    {
      method: 'POST',
      path: '/api/schedules/preview',
      permission: 'content.write',
      reaches: 'none',
      body: { every: 'hour', minute: 30, timeZone: 'UTC' },
    },
    { method: 'GET', path: '/api/dashboards/1/export', permission: 'content.read', reaches: 'db' },
    { method: 'HEAD', path: '/api/dashboards/1/export', permission: 'content.read', reaches: 'db' },
    {
      method: 'POST',
      path: '/api/content/approve',
      body: { challenge: 'a'.repeat(64) },
      permission: 'content.write',
      reaches: 'none',
    },
    {
      method: 'POST',
      path: '/api/content/apply?mode=copy',
      permission: 'content.write',
      reaches: 'db',
      body: {
        format: 'cubebi-dashboard',
        formatVersion: 1,
        reports: [],
        dashboard: {
          uid: '00000000-0000-4000-a000-000000000001',
          document: {
            formatVersion: 1,
            title: 'D',
            description: '',
            settings: { dateRange: null, timeZone: null, crossFilter: false },
            widgets: [],
          },
        },
      },
    },
    { method: 'GET', path: '/api/dashboards/1/presets', permission: 'content.read', reaches: 'db' },
    { method: 'GET', path: '/api/reports/1/delivery', permission: 'content.read', reaches: 'db' },
    { method: 'HEAD', path: '/api/reports/1/delivery', permission: 'content.read', reaches: 'db' },
    { method: 'PUT', path: '/api/reports/1/delivery', body: {}, permission: 'content.read', reaches: 'db' },
    { method: 'DELETE', path: '/api/reports/1/delivery', permission: 'content.read', reaches: 'db' },
    { method: 'POST', path: '/api/reports/1/delivery/now', body: {}, permission: 'content.read', reaches: 'db' },
    { method: 'GET', path: '/api/dashboards/1/delivery', permission: 'content.read', reaches: 'db' },
    { method: 'HEAD', path: '/api/dashboards/1/delivery', permission: 'content.read', reaches: 'db' },
    { method: 'PUT', path: '/api/dashboards/1/delivery', body: {}, permission: 'content.read', reaches: 'db' },
    { method: 'DELETE', path: '/api/dashboards/1/delivery', permission: 'content.read', reaches: 'db' },
    { method: 'POST', path: '/api/dashboards/1/delivery/now', body: {}, permission: 'content.read', reaches: 'db' },
    { method: 'GET', path: '/api/admin/model-drafts/sales', permission: 'admin', reaches: 'db' },
    { method: 'HEAD', path: '/api/admin/model-drafts/sales', permission: 'admin', reaches: 'db' },
    { method: 'POST', path: '/api/admin/model-drafts/sales', body: {}, permission: 'admin', reaches: 'db' },
    { method: 'PUT', path: '/api/admin/model-drafts/sales', body: {}, permission: 'admin', reaches: 'db' },
    { method: 'GET', path: '/api/reports/1/alerts', permission: 'content.read', reaches: 'db' },
    { method: 'HEAD', path: '/api/reports/1/alerts', permission: 'content.read', reaches: 'db' },
    {
      method: 'POST',
      path: '/api/reports/1/alerts',
      body: { measure: 'made.up', rule: { kind: 'unusual' } },
      permission: 'content.read',
      reaches: 'db',
    },
    {
      method: 'PUT',
      path: '/api/reports/1/alerts/1',
      body: { schedule: null },
      permission: 'content.read',
      reaches: 'db',
    },
    { method: 'DELETE', path: '/api/reports/1/alerts/1', permission: 'content.read', reaches: 'db' },
    { method: 'POST', path: '/api/reports/1/alerts/1/check', body: {}, permission: 'content.read', reaches: 'db' },
    { method: 'HEAD', path: '/api/dashboards/1/presets', permission: 'content.read', reaches: 'db' },
    {
      method: 'POST',
      path: '/api/dashboards/1/presets',
      body: { name: 'apitest-unit-preset', view: '', shared: false },
      permission: 'content.write',
      reaches: 'db',
    },
    {
      method: 'PUT',
      path: '/api/dashboards/1/presets/1',
      body: { name: 'apitest-unit-preset', view: '' },
      permission: 'content.write',
      reaches: 'db',
    },
    { method: 'DELETE', path: '/api/dashboards/1/presets/1', permission: 'content.write', reaches: 'db' },
    {
      method: 'PUT',
      path: '/api/dashboards/1/order',
      body: { itemIds: [1] },
      permission: 'content.write',
      reaches: 'db',
    },
    { method: 'GET', path: '/api/query-performance', permission: 'query-log.read', reaches: 'db' },
    { method: 'HEAD', path: '/api/query-performance', permission: 'query-log.read', reaches: 'db' },
    { method: 'GET', path: '/api/query-log', permission: 'query-log.read', reaches: 'db' },
    { method: 'HEAD', path: '/api/query-log', permission: 'query-log.read', reaches: 'db' },
    { method: 'GET', path: '/api/admin/jobs', permission: 'admin', reaches: 'db' },
    { method: 'GET', path: '/api/admin/usage', permission: 'admin', reaches: 'db' },
    { method: 'GET', path: '/api/admin/ai/usage', permission: 'admin', reaches: 'db' },
    { method: 'HEAD', path: '/api/admin/jobs', permission: 'admin', reaches: 'db' },
    { method: 'GET', path: '/api/chat/schedule', permission: 'content.read', reaches: 'db' },
    { method: 'HEAD', path: '/api/chat/schedule', permission: 'content.read', reaches: 'db' },
    { method: 'PUT', path: '/api/chat/schedule', body: {}, permission: 'content.read', reaches: 'invalid' },
    { method: 'DELETE', path: '/api/chat/schedule', permission: 'content.read', reaches: 'invalid' },
    { method: 'POST', path: '/api/chat/schedule/now', body: {}, permission: 'content.read', reaches: 'invalid' },
    { method: 'GET', path: '/api/chat/status', permission: 'content.read', reaches: 'none' },
    { method: 'HEAD', path: '/api/chat/status', permission: 'content.read', reaches: 'none' },
    { method: 'GET', path: '/api/chat/menu', permission: 'content.read', reaches: 'disabled' },
    { method: 'HEAD', path: '/api/chat/menu', permission: 'content.read', reaches: 'disabled' },
    { method: 'DELETE', path: '/api/threads', permission: 'content.read', reaches: 'disabled' },
    { method: 'POST', path: '/api/threads/0/run', permission: 'content.read', reaches: 'disabled' },
    { method: 'HEAD', path: '/api/admin/usage', permission: 'admin', reaches: 'db' },
    { method: 'HEAD', path: '/api/admin/ai/usage', permission: 'admin', reaches: 'db' },
    { method: 'GET', path: '/api/threads', permission: 'content.read', reaches: 'disabled' },
    { method: 'POST', path: '/api/threads', permission: 'content.read', reaches: 'disabled' },
    { method: 'GET', path: '/api/threads/0', permission: 'content.read', reaches: 'disabled' },
    { method: 'PUT', path: '/api/threads/0', permission: 'content.read', reaches: 'disabled' },
    { method: 'DELETE', path: '/api/threads/0', permission: 'content.read', reaches: 'disabled' },
    { method: 'POST', path: '/api/threads/0/messages', permission: 'content.read', reaches: 'disabled' },
    { method: 'PUT', path: '/api/threads/0/messages/0/feedback', permission: 'content.read', reaches: 'disabled' },
    { method: 'HEAD', path: '/api/threads', permission: 'content.read', reaches: 'disabled' },
    { method: 'HEAD', path: '/api/threads/0', permission: 'content.read', reaches: 'disabled' },
    { method: 'GET', path: '/api/admin/ai', permission: 'admin', reaches: 'none' },
    { method: 'HEAD', path: '/api/admin/ai', permission: 'admin', reaches: 'none' },
    { method: 'POST', path: '/api/admin/ai/check', body: {}, permission: 'admin', reaches: 'disabled' },
    { method: 'GET', path: '/api/admin/people', permission: 'admin', reaches: 'directory' },
    { method: 'HEAD', path: '/api/admin/people', permission: 'admin', reaches: 'directory' },
    {
      method: 'GET',
      path: '/api/admin/people/12345678-abcd-1234-abcd-123456789012',
      permission: 'admin',
      reaches: 'directory',
    },
    {
      method: 'HEAD',
      path: '/api/admin/people/12345678-abcd-1234-abcd-123456789012',
      permission: 'admin',
      reaches: 'directory',
    },
    { method: 'GET', path: '/api/admin/groups', permission: 'admin', reaches: 'directory' },
    { method: 'HEAD', path: '/api/admin/groups', permission: 'admin', reaches: 'directory' },
    {
      method: 'GET',
      path: '/api/admin/groups/12345678-abcd-1234-abcd-123456789012',
      permission: 'admin',
      reaches: 'directory',
    },
    {
      method: 'HEAD',
      path: '/api/admin/groups/12345678-abcd-1234-abcd-123456789012',
      permission: 'admin',
      reaches: 'directory',
    },
    { method: 'GET', path: '/api/audit-log', permission: 'admin', reaches: 'db' },
    { method: 'HEAD', path: '/api/audit-log', permission: 'admin', reaches: 'db' },
    {
      method: 'DELETE',
      path: '/cubejs-api/v1/running-query/apitest-unit-q',
      permission: 'cube.cancel',
      reaches: 'none', // unknown caller id, so no request to Cube
    },
    // The Cube entries, each by its decoded path; meta without and with a query string.
    { method: 'GET', path: '/cubejs-api/v1/load?query=%7B%7D', permission: 'cube.query', reaches: 'cube' },
    { method: 'POST', path: '/cubejs-api/v1/load', body: { query: {} }, permission: 'cube.query', reaches: 'cube' },
    { method: 'GET', path: '/cubejs-api/v1/meta', permission: 'cube.meta', reaches: 'cube' },
    { method: 'GET', path: '/cubejs-api/v1/meta?extended', permission: 'cube.meta-extended', reaches: 'cube' },
    {
      method: 'POST',
      path: '/cubejs-api/v1/cubesql',
      body: { query: 'SELECT 1' },
      permission: 'cube.semantic-sql',
      reaches: 'cube',
    },
    {
      method: 'POST',
      path: '/cubejs-api/v1/cubesql/params',
      body: { query: 'SELECT 1' },
      permission: 'cube.semantic-sql',
      reaches: 'cube',
    },
    {
      method: 'POST',
      path: '/cubejs-api/v1/convert-query',
      body: { query: 'SELECT 1' },
      permission: 'cube.semantic-sql',
      reaches: 'cube',
    },
    { method: 'GET', path: '/cubejs-api/v1/sql-filters?query=x', permission: 'cube.semantic-sql', reaches: 'cube' },
    { method: 'GET', path: '/cubejs-api/v1/sql?query=%7B%7D', permission: 'cube.sql', reaches: 'cube' },
    { method: 'POST', path: '/cubejs-api/v1/dry-run', body: { query: {} }, permission: 'cube.sql', reaches: 'cube' },
    // Encoded spellings of listed paths: the decoded path's permission (rule 2).
    { method: 'GET', path: '/cubejs-api/v1/%73ql?query=%7B%7D', permission: 'cube.sql', reaches: 'cube' },
    { method: 'POST', path: '/cubejs-api/v1/dry%2Drun', body: { query: {} }, permission: 'cube.sql', reaches: 'cube' },
    {
      method: 'POST',
      path: '/cubejs-api/v1/cubesql%2Fparams',
      body: { query: 'SELECT 1' },
      permission: 'cube.semantic-sql',
      reaches: 'cube',
    },
    { method: 'GET', path: '/cubejs-api/v1/%6Deta?extended', permission: 'cube.meta-extended', reaches: 'cube' },
    { method: 'GET', path: '/cubejs-api/v1/%6Deta', permission: 'cube.meta', reaches: 'cube' },
    { method: 'PATCH', path: '/cubejs-api/v1/sql', body: { query: {} }, permission: 'cube.sql', reaches: 'cube' },
    // Start and stop a view-as context (plan 1.4 package 8): an admin's. The stand-in database answers the start 201 and
    // the stop 204.
    {
      method: 'POST',
      path: '/api/admin/view-as',
      body: { role: 'viewer', groups: [], country: null },
      permission: 'admin',
      reaches: 'db',
    },
    { method: 'DELETE', path: '/api/admin/view-as', permission: 'admin', reaches: 'db' },
  ];

  const proxyCases = ENTRY_CASES.filter((c) => c.reaches === 'cube').map((c) => ({
    ...c,
    key: decodeURIComponent(c.path.split('?')[0]!.slice('/cubejs-api/v1/'.length)),
  }));

  it('every registered route uses the exact permission in the request matrix, including permissions of equal rank', () => {
    for (const e of ROUTE_TABLE) {
      if (e.permission === DECIDED_IN_PROXY) continue;
      const cases = ENTRY_CASES.filter(
        (c) => c.method === e.method && pathMatchesPattern(e.path, c.path.split('?')[0]!),
      );
      expect(new Set(cases.map((c) => c.permission)), e.method + ' ' + e.path).toEqual(new Set([e.permission]));
    }
    // Exact keys matter: a request for cubesql/params does not exercise cubesql.
    expect(new Set(proxyCases.map((c) => c.key))).toEqual(new Set(CUBE_PATHS));
    for (const c of proxyCases) {
      expect(cubePermission(c.key, c.path.includes('?')), c.path).toBe(c.permission);
    }
  });

  it('every unsafe browser request checks CSRF before handlers, including admin writes and the Cube proxy', async () => {
    const s = await session('admin');
    const invalid = { ...s, csrf: newToken() };
    for (const c of ENTRY_CASES) {
      if (c.method === 'GET' || c.method === 'HEAD' || c.method === 'OPTIONS') continue;
      const a = await send(invalid, c.method, c.path, c.body);
      expect([a.status, a.body], c.method + ' ' + c.path).toEqual([403, JSON.stringify(CSRF_REFUSAL)]);
    }
    expect(queries).toBe(0);
    expect(audit.records).toEqual([]);
    expect(cube.seen).toEqual([]);
    expect((await send(s, 'GET', '/api/me')).status).toBe(200);
  });

  it.each(['viewer', 'explorer', 'developer'] as const)(
    'Cube uses the effective %s role of an admin session for every proxy entry',
    async (role) => {
      const s = await session('admin');
      const stored = store.get(sessionIdHash(s.value))!;
      stored.row.viewAs = { role, groups: [], country: null };
      const denied = new Set<string>();
      for (const c of proxyCases) {
        const label = c.method + ' ' + c.path;
        cube.seen.length = 0;
        const a = await send(s, c.method, c.path, c.body);
        if (expectHolds(role, c.permission)) {
          expect(a.status, label).toBe(200);
          expect(cube.seen, label).toHaveLength(1);
        } else {
          refused(a, label, c.method);
          expect(cube.seen, label).toEqual([]);
          denied.add('cube ' + c.key);
        }
      }
      // Refusals within the same minute are recorded once per session and decoded path.
      expect(
        audit.records.map(({ action, actorSub, objectId, detail }) => ({ action, actorSub, objectId, detail })),
      ).toEqual(
        [...denied].map((objectId) => ({
          action: 'refused',
          actorSub: stored.row.userSub,
          objectId,
          detail: { role },
        })),
      );
    },
  );

  it.each(WHO)('as %s: every entry allowed exactly when the role holds its permission', async (who) => {
    const s = await session(who);
    for (const c of ENTRY_CASES) {
      const label = `${who}: ${c.method} ${c.path}`;
      queries = 0;
      cube.seen.length = 0;
      const a = await send(c.fresh ? await session(who) : s, c.method, c.path, c.body);
      if (expectHolds(effective(who), c.permission)) {
        expect([401, 403], label).not.toContain(a.status);
        expect(a.body, label).not.toBe(JSON.stringify(ROLE_REFUSAL));
        if (c.reaches === 'directory') expect(a.status, label).toBe(503); // our directory token stub refuses every request
        if (c.reaches === 'disabled') expect(a.status, label).toBe(503);
        if (c.reaches === 'invalid') expect(a.status, label).toBe(400);
        if (c.reaches === 'unavailable') expect(a.status, label).toBe(404);
        if (c.reaches === 'db') expect(queries, `${label} reached the database`).toBeGreaterThan(0);
        if (c.reaches === 'cube') expect(cube.seen.length, `${label} reached Cube`).toBe(1);
        if (c.reaches === 'none') expect(a.status, label).toBe(200);
        if (c.permission === 'cube.cancel') {
          expect(cube.seen, label).toEqual([]);
          expect(a.body, label).toBe('{"cancelled":0}');
        }
      } else {
        refused(a, label, c.method);
        expect(queries, `${label} reached the database`).toBe(0);
        expect(cube.seen, `${label} reached Cube`).toEqual([]);
      }
    }
  });

  it.each(WHO)(
    'as %s: meta with any query string needs cube.meta-extended, the bracket spellings included',
    async (who) => {
      const s = await session(who);
      const developer = expectHolds(effective(who), 'cube.meta-extended');
      for (const q of [
        '?extended',
        '?extended[]=1',
        '?extended%5B%5D=1',
        '?extended[a]=1',
        '?x=1&extended',
        '?%65xtended',
        '?',
      ]) {
        cube.seen.length = 0;
        const a = await send(s, 'GET', `/cubejs-api/v1/meta${q}`);
        if (developer) {
          expect(a.status, `${who} meta${q}`).toBe(200);
          expect(cube.seen.length).toBe(1);
        } else {
          refused(a, `${who} meta${q}`);
          expect(cube.seen).toEqual([]);
        }
      }
      cube.seen.length = 0;
      const plain = await send(s, 'GET', '/cubejs-api/v1/meta');
      expect(plain.status, `${who} meta`).toBe(200);
      expect(cube.seen).toEqual(['GET /cubejs-api/v1/meta']);
    },
  );

  it.each(WHO)('as %s: unmatched requests get the gate 404 with today body and reach nothing', async (who) => {
    const s = await session(who);
    const cases: Array<[string, string, unknown?]> = [
      ['GET', '/api/unknown'],
      // The reports' paths until plan 1.6 package 1: no alias is kept.
      ['GET', '/api/charts'],
      ['GET', '/api/charts/1'],
      ['POST', '/api/charts', REPORT],
      ['PUT', '/api/charts/1', REPORT],
      ['DELETE', '/api/charts/1'],
      ['GET', '/api/reports/'],
      ['GET', '/Api/Reports'],
      ['POST', '/api/me', {}],
      ['PATCH', '/api/reports', {}],
      ['PATCH', '/api/reports/1', {}],
      // There is no read of one folder, and no other method.
      ['GET', '/api/folders/1'],
      ['HEAD', '/api/folders/1'],
      ['PUT', '/api/folders', {}],
      ['DELETE', '/api/folders'],
      ['PATCH', '/api/folders/1', {}],
      ['OPTIONS', '/api/folders'],
      ['GET', '/api/folders/'],
      ['GET', '/Api/Folders'],
      ['GET', '/api/dashboards/1/items'],
      ['GET', '/api/dashboards/1/presets/1'],
      ['GET', '/api/dashboards/1/order'],
      ['HEAD', '/api/auth/logout'],
      ['GET', '/api/auth/logout'],
      ['POST', '/api/query-log', {}],
      ['DELETE', '/api/query-log'],
      ['OPTIONS', '/api/reports'],
      ['OPTIONS', '/api/me'],
      ['HEAD', '/api/health'],
      ['POST', '/api/health', {}],
      ['GET', '/internal/query-log'],
      ['GET', '/'],
      ['GET', '/index.html'],
      ['GET', '/cubejs-api/v1'],
      ['GET', '/cubejs-api/v1/'],
      ['GET', '/cubejs-api/v1/a/b/c'],
      ['GET', '/cubejs-api/v2/load'],
      // Cube paths with no entry: the proxy's own 404, before anything is forwarded, whatever the role.
      ['GET', '/cubejs-api/v1/run-scheduled-refresh'],
      ['GET', '/cubejs-api/v1/pre-aggregations/jobs'],
      ['GET', '/cubejs-api/v1/%6Ceta?extended'],
      ['GET', '/cubejs-api/v1/LOAD'],
      ['GET', '/cubejs-api/v1/running-query/apitest-unit-q'],
      ['OPTIONS', '/cubejs-api/v1/running-query/apitest-unit-q'],
      ['GET', '/cubejs-api/v1/cubesql%2Fother'],
      ['GET', '/cubejs-api/v1/constructor'],
      ['GET', '/cubejs-api/v1/__proto__'],
    ];
    for (const [method, path, body] of cases) {
      queries = 0;
      cube.seen.length = 0;
      const a = await send(s, method, path, body);
      expect(a.status, `${who}: ${method} ${path}`).toBe(404);
      if (method !== 'HEAD') expect(a.body, `${who}: ${method} ${path}`).toBe(NOT_FOUND);
      expect(queries).toBe(0);
      expect(cube.seen).toEqual([]);
    }
  });

  it('a refusal by role writes one refused record (plan 1.7 package 1): the entry name, the role, at most once per session and entry in 60 s', async () => {
    const s = await session('viewer');
    const sub = `made-up-sub-viewer-${made}`;
    for (let i = 0; i < 3; i++) refused(await send(s, 'POST', '/api/reports', REPORT), 'POST /api/reports');
    refused(await send(s, 'PUT', '/api/reports/7', REPORT), 'PUT /api/reports/7', 'PUT');
    refused(await send(s, 'GET', '/cubejs-api/v1/sql?query=%7B%7D'), 'sql');
    refused(await send(s, 'GET', '/cubejs-api/v1/%73ql?query=%7B%7D'), '%73ql');
    refused(await send(s, 'GET', '/cubejs-api/v1/meta?extended'), 'meta?extended');
    refused(await send(s, 'HEAD', '/api/query-log'), 'HEAD /api/query-log', 'HEAD');
    // Unmatched requests are 404, not refusals: no record.
    expect((await send(s, 'GET', '/api/apitest-unknown')).status).toBe(404);
    expect((await send(s, 'GET', '/cubejs-api/v1/run-scheduled-refresh')).status).toBe(404);
    // Allowed requests: no record from the gate either.
    expect((await send(s, 'GET', '/api/me')).status).toBe(200);
    expect(audit.short()).toEqual([
      `refused ${sub} apitest-unit-viewer POST /api/reports {"role":"viewer"}`,
      `refused ${sub} apitest-unit-viewer PUT /api/reports/:id {"role":"viewer"}`,
      `refused ${sub} apitest-unit-viewer cube sql {"role":"viewer"}`,
      `refused ${sub} apitest-unit-viewer cube meta {"role":"viewer"}`,
      `refused ${sub} apitest-unit-viewer HEAD /api/query-log {"role":"viewer"}`,
    ]);
    // Another session of another person: its own pairs.
    const t = await session('explorer');
    refused(await send(t, 'GET', '/api/query-log'), 'GET /api/query-log');
    expect(audit.short().at(-1)).toBe(
      `refused made-up-sub-explorer-${made} apitest-unit-explorer GET /api/query-log {"role":"explorer"}`,
    );
  });

  it('GET /api/me names the effective role and its permissions; roles holds the rules result', async () => {
    for (const who of WHO) {
      const a = await send(await session(who), 'GET', '/api/me');
      expect(a.status).toBe(200);
      const body = JSON.parse(a.body) as { role: string; roles: string[]; permissions: string[] };
      expect(body.role).toBe(effective(who));
      expect(body.roles).toEqual(who === 'none' ? [] : [who]);
      expect(body.permissions).toEqual(
        (Object.keys(LOWEST) as Permission[]).filter((p) => expectHolds(effective(who), p)).sort(),
      );
    }
  });

  // "View as" (plan 1.4 package 8, task 1.4.6): an admin's session that holds a context is decided with the context's
  // role, except the start and the stop, which are decided with the real role.
  describe('the gate with a session that holds a viewer context', () => {
    const VIEWER_CONTEXT = { role: 'viewer', groups: [], country: null };
    async function adminInViewerContext(): Promise<{ value: string; csrf: string; sub: string }> {
      const s = await session('admin');
      const stored = store.get(sessionIdHash(s.value));
      if (!stored) throw new Error('no session row');
      stored.row.viewAs = VIEWER_CONTEXT;
      return { ...s, sub: `made-up-sub-admin-${made}` };
    }

    it('a content write is refused, with a refused record that names the role viewer and the admin as actor', async () => {
      const s = await adminInViewerContext();
      queries = 0;
      refused(await send(s, 'POST', '/api/reports', REPORT), 'POST /api/reports under a viewer context');
      expect(queries).toBe(0);
      refused(await send(s, 'GET', '/cubejs-api/v1/sql?query=%7B%7D'), 'sql under a viewer context');
      expect(cube.seen).toEqual([]);
      refused(await send(s, 'GET', '/api/audit-log'), 'the audit search under a viewer context');
      expect(queries).toBe(0);
      expect(audit.short()).toEqual([
        `refused ${s.sub} apitest-unit-admin POST /api/reports {"role":"viewer"}`,
        `refused ${s.sub} apitest-unit-admin cube sql {"role":"viewer"}`,
        `refused ${s.sub} apitest-unit-admin GET /api/audit-log {"role":"viewer"}`,
      ]);
      // GET /api/me: the context's role and permissions, the real role, the context, the person's own roles.
      const me = JSON.parse((await send(s, 'GET', '/api/me')).body) as Record<string, unknown>;
      expect([me.role, me.realRole, me.permissions, me.viewAs, me.roles]).toEqual([
        'viewer',
        'admin',
        ['content.read', 'cube.cancel', 'cube.meta', 'cube.query', 'signed-in'],
        VIEWER_CONTEXT,
        ['admin'],
      ]);
    });

    it('the stop is let through (decided with the real role): 204, no refusal', async () => {
      const s = await adminInViewerContext();
      queries = 0;
      const a = await send(s, 'DELETE', '/api/admin/view-as');
      expect(a.status).toBe(204);
      expect(queries).toBeGreaterThan(0);
      expect(audit.records).toEqual([]);
    });

    it('a second start is let through to its 409 (decided with the real role), with no refused record', async () => {
      const s = await adminInViewerContext();
      // The stand-in database: the conditional start changes no row, and the row holds a context.
      answer = (text) =>
        text === SESSION_SQL.viewAsStart
          ? { rows: [], rowCount: 0 }
          : text === SESSION_SQL.viewAsHeld
            ? { rows: [{ held: true }], rowCount: 1 }
            : undefined;
      const a = await send(s, 'POST', '/api/admin/view-as', { role: 'explorer', groups: [], country: null });
      expect(a.status).toBe(409);
      expect(a.body).toBe(JSON.stringify(VIEW_AS_HELD));
      expect(audit.records).toEqual([]);
    });

    it('a sign-out of a session that holds a context: sign-out and one view-as.stop signed-out; the same for everywhere', async () => {
      const s = await adminInViewerContext();
      expect((await send(s, 'POST', '/api/auth/logout')).status).toBe(200);
      await new Promise((r) => setImmediate(r));
      expect(audit.short()).toEqual([
        `sign-out ${s.sub} apitest-unit-admin - {}`,
        `view-as.stop ${s.sub} apitest-unit-admin - {"reason":"signed-out"}`,
      ]);
      audit.records = [];
      const t = await adminInViewerContext();
      expect((await send(t, 'POST', '/api/auth/logout-everywhere')).status).toBe(200);
      await new Promise((r) => setImmediate(r));
      expect(audit.short()).toEqual([
        `sign-out-everywhere ${t.sub} apitest-unit-admin - {}`,
        `view-as.stop ${t.sub} apitest-unit-admin - {"reason":"signed-out"}`,
      ]);
      // A sign-out of a session without a context: its own record only.
      audit.records = [];
      const u = await session('admin');
      expect((await send(u, 'POST', '/api/auth/logout')).status).toBe(200);
      await new Promise((r) => setImmediate(r));
      expect(audit.records.map((r) => r.action)).toEqual(['sign-out']);
    });

    it('a session whose real role is not admin is decided with its own role, a stored context ignored', async () => {
      const s = await session('explorer');
      const stored = store.get(sessionIdHash(s.value));
      if (!stored) throw new Error('no session row');
      stored.row.viewAs = { role: 'admin', groups: ['all-countries'], country: null };
      const me = JSON.parse((await send(s, 'GET', '/api/me')).body) as Record<string, unknown>;
      expect([me.role, me.realRole, me.viewAs]).toEqual(['explorer', 'explorer', null]);
      refused(await send(s, 'GET', '/api/query-log'), 'GET /api/query-log as an explorer with a stored context');
      refused(await send(s, 'DELETE', '/api/admin/view-as'), 'DELETE /api/admin/view-as as an explorer', 'DELETE');
    });
  });

  it('a stored role that is malformed, unknown or written before the rules is read by the rules', async () => {
    const cases: Array<[unknown, Role]> = [
      [['admin', 7], 'viewer'],
      ['admin', 'viewer'],
      [['Admin', '/admin'], 'viewer'],
      [['offline_access', 'developer'], 'developer'],
      [undefined, 'viewer'],
    ];
    for (const [roles, role] of cases) {
      const value = newToken();
      const hash = sessionIdHash(value);
      const csrf = newToken();
      await store.createExclusive(
        {
          idHash: hash,
          userSub: 'made-up-sub-stored',
          idpSid: 'made-up-idp-session',
          username: 'apitest-unit-stored',
          displayName: 'API Test',
          email: '',
          claims: roles === undefined ? { groups: [] } : { groups: [], roles },
          csrfToken: csrf,
          refreshEnc: sealer.seal('refresh-token', Buffer.from('made-up-refresh-token'), hash),
          authTime: new Date(clock.now()),
        },
        null,
      );
      const me = JSON.parse((await send({ value, csrf }, 'GET', '/api/me')).body) as { role: string };
      expect(me.role, JSON.stringify(roles)).toBe(role);
      const q = await send({ value, csrf }, 'GET', '/api/query-log');
      if (role === 'developer') expect(q.status).toBe(200);
      else refused(q, JSON.stringify(roles));
    }
  });
});
