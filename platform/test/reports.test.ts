// The reports route (src/routes/reports.ts; plan 1.6 package 1, task 1.6.1, ADR 0039): the fields of a body and every
// refusal, then through the whole app with a stand-in client: what a create, an update and a delete send, and who may save
// Semantic SQL (cube.semantic-sql, decided in the route from the body, with the effective role). The records and the
// roll-back of each write are in audit.test.ts, the gate's own entries in permissions.test.ts. Every value is made up.
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import type pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { AUDIT_SQL } from '../src/audit.js';
import { loadConfig } from '../src/config.js';
import { newToken, sessionIdHash } from '../src/cookies.js';
import { ACCESS_SQL } from '../src/contentAccess.js';
import { SNAPSHOT } from '../src/db.js';
import { HttpError } from '../src/errors.js';
import type { Oidc } from '../src/oidc.js';
import { ROUTE_TABLE } from '../src/permissions.js';
import type { Role } from '../src/roles.js';
import { FOLDER_SQL } from '../src/routes/folders.js';
import { MAX_SQL_LENGTH, REPORT_SQL, reportFields } from '../src/routes/reports.js';
import { Sealer } from '../src/seal.js';
import type { ViewAsContext } from '../src/viewAs.js';
import { RecordingAudit } from './helpers/audit.js';
import { World } from './helpers/content.js';
import { FakeClock, MemoryStore } from './helpers/memory.js';

const query = { measures: ['sales.revenue'] };
const SQL = 'SELECT country, MEASURE(revenue) FROM sales GROUP BY 1';
const create = { kindRequired: false };
const update = { kindRequired: true };

describe('report fields', () => {
  it('fills the defaults on a create: json, an empty description, a table', () => {
    expect(reportFields({ name: 'r', query }, create)).toEqual({
      name: 'r',
      description: '',
      query,
      queryKind: 'json',
      viz: { type: 'table' },
    });
  });

  it('keeps a json query as given, whatever its shape, also one that looks like an sql one', () => {
    for (const q of [query, {}, { sql: 5, more: true }, { measures: 'x', nested: { a: [1, null] } }]) {
      expect(reportFields({ name: 'r', query: q }, create).query).toBe(q);
      expect(reportFields({ name: 'r', query: q, query_kind: 'json' }, update).query).toBe(q);
    }
  });

  it('accepts an sql query, up to the longest text', () => {
    for (const sql of [SQL, 'x'.repeat(MAX_SQL_LENGTH)]) {
      const fields = reportFields({ name: 'r', query: { sql }, query_kind: 'sql' }, update);
      expect([fields.queryKind, fields.query]).toEqual(['sql', { sql }]);
    }
  });

  it.each([
    [{ name: null, query }, 'name is required'],
    [{ query }, 'name is required'],
    [{ name: '', query }, 'name is required'],
    [{ name: 5, query }, 'name must be a string'],
    [{ name: 'r', query: null }, 'query is required'],
    [{ name: 'r', query: '' }, 'query is required'],
    [{ name: 'r' }, 'query is required'],
    [{ name: 'r', query, viz: null }, 'viz must not be null or empty'],
    [{ name: 'r', query, description: null }, 'description must be a string'],
    [{ name: 'r', query, description: 5 }, 'description must be a string'],
    [{ name: 'r', query, description: {} }, 'description must be a string'],
    [{ name: 'r', query, query_kind: 'SQL' }, 'query_kind must be json or sql'],
    [{ name: 'r', query, query_kind: '' }, 'query_kind must be json or sql'],
    [{ name: 'r', query, query_kind: null }, 'query_kind must be json or sql'],
    [{ name: 'r', query, query_kind: ['sql'] }, 'query_kind must be json or sql'],
  ])('refuses %j with 400, on a create and an update', (body, message) => {
    const named = { query_kind: 'json', ...body };
    expect(() => reportFields(body, create)).toThrow(new HttpError(400, message));
    expect(() => reportFields(named, update)).toThrow(new HttpError(400, message));
  });

  it('refuses an update that does not name the kind: it could turn an sql report into a json one', () => {
    expect(() => reportFields({ name: 'r', query }, update)).toThrow(new HttpError(400, 'query_kind is required'));
    expect(() => reportFields({ name: 'r', query: { sql: SQL } }, update)).toThrow('query_kind is required');
  });

  const shape = 'query of an sql report must be an object with sql and optional params';
  const text = 'query.sql must be a non-empty string';
  it.each([
    [SQL, shape],
    [[SQL], shape],
    [5, shape],
    [{}, shape],
    [{ measures: [] }, shape],
    [{ sql: SQL, extra: 1 }, shape],
    [{ sql: 5 }, text],
    [{ sql: null }, text],
    [{ sql: [SQL] }, text],
    [{ sql: '' }, text],
    [{ sql: ' \n\t' }, text],
    [{ sql: 'x'.repeat(MAX_SQL_LENGTH + 1) }, 'query.sql must be at most 8192 characters'],
  ])('refuses the sql query %#', (q, message) => {
    const body = { name: 'r', query: q, query_kind: 'sql' };
    expect(() => reportFields(body, create)).toThrow(new HttpError(400, message));
    expect(() => reportFields(body, update)).toThrow(new HttpError(400, message));
  });
});

describe('the table entries', () => {
  it('has the reports, and no /api/charts any more', () => {
    expect(ROUTE_TABLE.filter((e) => e.path.startsWith('/api/reports')).map((e) => `${e.method} ${e.path}`)).toEqual([
      'GET /api/reports',
      'HEAD /api/reports',
      'GET /api/reports/:id',
      'HEAD /api/reports/:id',
      'GET /api/reports/:id/delivery',
      'HEAD /api/reports/:id/delivery',
      'PUT /api/reports/:id/delivery',
      'DELETE /api/reports/:id/delivery',
      'POST /api/reports/:id/delivery/now',
      'GET /api/reports/:id/alerts',
      'HEAD /api/reports/:id/alerts',
      'POST /api/reports/:id/alerts',
      'PUT /api/reports/:id/alerts/:alertId',
      'DELETE /api/reports/:id/alerts/:alertId',
      'POST /api/reports/:id/alerts/:alertId/check',
      'POST /api/reports',
      'PUT /api/reports/:id',
      'DELETE /api/reports/:id',
      'POST /api/reports/:id/download',
      'GET /api/reports/:id/grants',
      'HEAD /api/reports/:id/grants',
      'PUT /api/reports/:id/grants',
    ]);
    expect(ROUTE_TABLE.filter((e) => e.path.includes('chart'))).toEqual([]);
  });
});

describe('through the app', () => {
  const PUBLIC = 'http://127.0.0.1:18550';
  const SESSION_KEY = Buffer.alloc(32, 11);
  const sealer = new Sealer(SESSION_KEY);
  let server: http.Server;
  let port = 0;
  let clock: FakeClock;
  let store: MemoryStore;
  let audit: RecordingAudit;
  let seen: { text: string; values?: unknown[] }[] = [];
  let found = true;
  let world: World;

  const db = {
    query: (text: string, values?: unknown[]) => {
      seen.push({ text, values });
      if (text === REPORT_SQL.deleteItems) return Promise.resolve({ rows: [], rowCount: 3 });
      if (text === REPORT_SQL.lock && !found) return Promise.resolve({ rows: [], rowCount: 0 });
      return Promise.resolve(world.answer(text, values) ?? { rows: [], rowCount: 0 });
    },
    on: () => {},
    off: () => {},
    release: () => {},
  };
  const pool = { query: db.query, connect: () => Promise.resolve(db) } as unknown as pg.Pool;

  beforeAll(async () => {
    const config = loadConfig({
      CUBEJS_API_SECRET: 'made-up-cube-secret-for-report-tests',
      APP_DB_URL: 'postgres://bi_app:made-up@db:5432/bi_app',
      CUBEBI_PUBLIC_URL: PUBLIC,
      CUBEBI_SESSION_KEY: SESSION_KEY.toString('hex'),
      KEYCLOAK_PUBLIC_URL: `${PUBLIC}/auth`,
      KEYCLOAK_URL: 'http://keycloak:8080/auth',
      KEYCLOAK_ADMIN_URL: 'http://127.0.0.1:18556/auth',
      KEYCLOAK_DIRECTORY_CLIENT_SECRET: 'made-up-directory-client-for-unit-tests',
      KEYCLOAK_PLATFORM_CLIENT_SECRET: 'made-up-client-secret-0123456789abcdef0123456789',
    });
    clock = new FakeClock();
    store = new MemoryStore(clock);
    const app = createApp(config, pool, {
      oidc: {} as Oidc,
      store,
      sealer,
      clock,
      log: () => {},
      audit: { after: (input) => audit.after(input) },
    });
    server = app.listen(0, '127.0.0.1');
    await new Promise((r) => server.once('listening', r));
    port = (server.address() as AddressInfo).port;
  });
  afterAll(() => new Promise<void>((r) => server.close(() => r())));
  beforeEach(() => {
    audit = new RecordingAudit();
    seen = [];
    found = true;
    // The report is in folder 5; 6 is another. Both are open to everyone, and nothing else is.
    world = new World().folder(5).folder(6).report(41, 5);
    world.grant('folder', 5, 'everyone', 'full').grant('folder', 6, 'everyone', 'full');
  });
  const LOAD = [ACCESS_SQL.folders, ACCESS_SQL.grants];
  const records = () => seen.filter((q) => q.text === AUDIT_SQL.insert).map((q) => q.values?.slice(2));

  async function session(role: Role, viewAs: ViewAsContext | null = null) {
    const value = newToken();
    const csrf = newToken();
    const hash = sessionIdHash(value);
    await store.createExclusive(
      {
        idHash: hash,
        userSub: `made-up-sub-${role}`,
        idpSid: 'made-up-idp-session',
        username: `made-up-${role}`,
        displayName: 'Made Up',
        email: 'made-up@example.invalid',
        claims: { groups: [], roles: [role], country: null },
        csrfToken: csrf,
        refreshEnc: sealer.seal('refresh-token', Buffer.from('made-up-refresh-token'), hash),
        authTime: new Date(clock.now()),
      },
      null,
    );
    const stored = store.get(hash);
    if (!stored) throw new Error('no session row');
    stored.row.viewAs = viewAs;
    return { value, csrf };
  }

  function send(s: { value: string; csrf: string }, method: string, path: string, body?: unknown) {
    const text = body === undefined ? '' : JSON.stringify(body);
    return new Promise<{ status: number; body: string; cache?: string }>((resolve, reject) => {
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
            'content-type': 'application/json',
            'content-length': String(Buffer.byteLength(text)),
          },
        },
        (res) => {
          let data = '';
          res.on('data', (c: Buffer) => (data += c.toString()));
          res.on('end', () =>
            resolve({ status: res.statusCode ?? 0, body: data, cache: res.headers['cache-control'] }),
          );
        },
      );
      req.on('error', reject);
      req.end(text);
    });
  }

  const json = { name: 'apitest-unit-report', query_kind: 'json', query };
  const sql = { name: 'apitest-unit-report', query_kind: 'sql', query: { sql: SQL } };

  it('a create stores the person as owner and version 1, whatever the body says', async () => {
    const a = await send(await session('explorer'), 'POST', '/api/reports', {
      ...json,
      owner_sub: 'made-up-other',
      version: 9,
    });
    expect(a.status).toBe(201);
    expect(JSON.parse(a.body)).toMatchObject({ access: 'full', everyone_access: null });
    expect(records().map((r) => r?.[0])).toEqual(['report.create']);
    const insert = seen.find((q) => q.text === REPORT_SQL.insert);
    expect(insert?.values).toEqual([json.name, '', query, 'json', { type: 'table' }, 'made-up-sub-explorer']);
    expect(REPORT_SQL.insert).toMatch(/owner_sub, version\) VALUES \(\$1,\$2,\$3,\$4,\$5,\$6,1\)/);
  });

  it('a create with an explicit level opens the report to everyone, with a record of its own', async () => {
    const s = await session('explorer');
    for (const level of ['view', 'edit', 'full']) {
      const body = { ...json, everyone: level };
      seen = [];
      const a = await send(s, 'POST', '/api/reports', body);
      expect([a.status, JSON.parse(a.body)]).toMatchObject([201, { access: 'full', everyone_access: level }]);
      const grant = seen.find((q) => q.text === ACCESS_SQL.setGrant);
      expect(grant?.values).toEqual([null, 41, null, 'everyone', '', level, 'made-up-sub-explorer']);
      expect(records()).toEqual([
        ['report.create', 'ok', 'report', '41', '{}'],
        [
          'report.grant',
          'ok',
          'report',
          '41',
          JSON.stringify({ principal_type: 'everyone', principal: null, level, previous_level: null }),
        ],
      ]);
    }
    seen = [];
    const refused = await send(s, 'POST', '/api/reports', { ...json, everyone: 'bad' });
    expect([refused.status, refused.body, seen]).toEqual([
      400,
      '{"error":"everyone must be view, edit, full or null"}',
      [],
    ]);
  });

  it('a read is one snapshot: the report, the folders and the grants', async () => {
    const s = await session('viewer');
    expect((await send(s, 'GET', '/api/reports/41')).status).toBe(200);
    expect(seen.map((q) => q.text)).toEqual([SNAPSHOT, REPORT_SQL.one, ...LOAD, 'COMMIT']);
    seen = [];
    expect((await send(s, 'GET', '/api/reports')).status).toBe(200);
    expect(seen.map((q) => q.text)).toEqual([SNAPSHOT, REPORT_SQL.list, ...LOAD, 'COMMIT']);
  });

  it('an update counts the version and moves updated_at in the one statement, and leaves the owner', async () => {
    expect((await send(await session('explorer'), 'PUT', '/api/reports/41', json)).status).toBe(200);
    const sent = seen.find((q) => q.text === REPORT_SQL.update);
    expect(sent?.values).toEqual([41, json.name, '', query, 'json', { type: 'table' }, false, null]);
    expect(REPORT_SQL.update).toContain('version=version+1, updated_at=now()');
    expect(REPORT_SQL.update).not.toContain('owner_sub');
  });

  it.each([
    [6, [true, 6]],
    [null, [true, null]],
  ])('a full update with folder_id %j files the report in the same statement', async (folder, placed) => {
    const s = await session('explorer');
    expect((await send(s, 'PUT', '/api/reports/41', { ...json, folder_id: folder })).status).toBe(200);
    expect(seen.find((q) => q.text === REPORT_SQL.update)?.values?.slice(6)).toEqual(placed);
    expect(REPORT_SQL.update).toContain('folder_id=CASE WHEN $7::boolean THEN $8::int ELSE folder_id END');
  });

  it.each([6, null])('a body with only folder_id %j changes the place, the version and the time', async (folder) => {
    // An Explorer may file any report, also an sql one: nothing of the query is read or written.
    const s = await session('explorer');
    expect((await send(s, 'PUT', '/api/reports/41', { folder_id: folder })).status).toBe(200);
    // Home gives nobody anything, so everyone's inherited level becomes a grant of the report's own.
    const kept = folder === null ? [ACCESS_SQL.setGrant, AUDIT_SQL.insert] : [];
    const held = [FOLDER_SQL.lock, REPORT_SQL.lock, ...LOAD];
    expect(seen.map((q) => q.text)).toEqual(['BEGIN', ...held, REPORT_SQL.place, AUDIT_SQL.insert, ...kept, 'COMMIT']);
    expect(seen.find((q) => q.text === REPORT_SQL.place)?.values).toEqual([41, folder]);
    const detail = `{"from_folder_id":5,"to_folder_id":${String(folder)}}`;
    expect(records()[0]).toEqual(['report.move', 'ok', 'report', '41', detail]);
    expect(REPORT_SQL.place).toBe(
      'UPDATE reports SET folder_id=$2, version=version+1, updated_at=now() WHERE id=$1 RETURNING *',
    );
    found = false;
    expect((await send(s, 'PUT', '/api/reports/41', { folder_id: folder })).status).toBe(404);
  });

  it('the folder the report is in already is no move: an update record, and edit is enough', async () => {
    world.grants = [];
    world.grant('report', 41, 'everyone', 'edit');
    const s = await session('explorer');
    expect((await send(s, 'PUT', '/api/reports/41', { folder_id: 5 })).status).toBe(200);
    expect(records()).toEqual([['report.update', 'ok', 'report', '41', '{}']]);
    seen = [];
    expect((await send(s, 'PUT', '/api/reports/41', { ...json, folder_id: 5 })).status).toBe(200);
    expect(records()).toEqual([['report.update', 'ok', 'report', '41', '{}']]);
  });

  it('a full save that also moves writes both records; one without folder_id does not lock the folders', async () => {
    const s = await session('explorer');
    expect((await send(s, 'PUT', '/api/reports/41', { ...json, folder_id: 6 })).status).toBe(200);
    expect(records().map((r) => r?.[0])).toEqual(['report.update', 'report.move']);
    expect(seen.map((q) => q.text).slice(0, 3)).toEqual(['BEGIN', FOLDER_SQL.lock, REPORT_SQL.lock]);
    seen = [];
    expect((await send(s, 'PUT', '/api/reports/41', json)).status).toBe(200);
    expect(seen.map((q) => q.text).slice(0, 2)).toEqual(['BEGIN', REPORT_SQL.lock]);
  });

  it('any key beside folder_id makes it a full save, with every check of one', async () => {
    const s = await session('explorer');
    const answer = async (body: unknown) => {
      const a = await send(s, 'PUT', '/api/reports/41', body);
      return [a.status, (JSON.parse(a.body) as { error: string }).error];
    };
    expect(await answer({ folder_id: 6, version: 2 })).toEqual([400, 'name is required']);
    expect(await answer({ folder_id: 6, name: 'x', query })).toEqual([400, 'query_kind is required']);
    expect(await answer({ ...json, folder_id: '6' })).toEqual([400, 'folder_id must be null or a positive integer']);
    expect(await answer({ folder_id: true })).toEqual([400, 'folder_id must be null or a positive integer']);
    expect(await answer({ ...sql, folder_id: 6 })).toEqual([403, 'Not allowed for your role']);
    expect(seen).toEqual([]);
  });

  it.each([null, 5, {}])('a description %j is 400 on POST and PUT, and nothing is sent to the database', async (d) => {
    const s = await session('explorer');
    for (const [method, path] of [
      ['POST', '/api/reports'],
      ['PUT', '/api/reports/41'],
    ] as const) {
      const a = await send(s, method, path, { ...json, description: d });
      expect([a.status, a.body]).toEqual([400, '{"error":"description must be a string"}']);
    }
    expect(seen).toEqual([]); // so no record either: the audit insert is in the same transaction
    expect(audit.records).toEqual([]);
  });

  it('a create starts at Home: a folder_id in its body is not stored', async () => {
    expect((await send(await session('explorer'), 'POST', '/api/reports', { ...json, folder_id: 6 })).status).toBe(201);
    expect(REPORT_SQL.insert).not.toContain('folder_id');
  });

  it('a delete locks the report, deletes and counts its tiles, then the report', async () => {
    expect((await send(await session('explorer'), 'DELETE', '/api/reports/41')).status).toBe(204);
    expect(seen.map((q) => q.text)).toEqual([
      'BEGIN',
      REPORT_SQL.lock,
      ...LOAD,
      REPORT_SQL.lockDashboards,
      REPORT_SQL.deleteItems,
      REPORT_SQL.delete,
      AUDIT_SQL.insert,
      'COMMIT',
    ]);
    expect(seen.at(-2)?.values?.slice(2)).toEqual(['report.delete', 'ok', 'report', '41', '{"cascaded_items":3}']);
  });

  it('a delete of a report that does not exist is 204 and writes no record', async () => {
    found = false;
    expect((await send(await session('explorer'), 'DELETE', '/api/reports/41')).status).toBe(204);
    expect(seen.map((q) => q.text)).toEqual(['BEGIN', REPORT_SQL.lock, 'COMMIT']);
  });

  it.each(['developer', 'admin'] as const)('a %s saves an sql report (POST and PUT)', async (role) => {
    const s = await session(role);
    expect((await send(s, 'POST', '/api/reports', sql)).status).toBe(201);
    expect((await send(s, 'PUT', '/api/reports/41', sql)).status).toBe(200);
    expect(seen.find((q) => q.text === REPORT_SQL.insert)?.values).toEqual([
      sql.name,
      '',
      { sql: SQL },
      'sql',
      { type: 'table' },
      `made-up-sub-${role}`,
    ]);
    expect(audit.records).toEqual([]);
  });

  const explorerContext: ViewAsContext = { role: 'explorer', groups: [], country: null };
  it.each([
    ['an explorer', 'explorer', null, 'explorer'],
    ['an admin in an explorer context', 'admin', explorerContext, 'explorer'],
  ] as const)(
    '%s is refused an sql report on POST and PUT: 403, no-store, nothing sent to the database, one record each',
    async (_who, role, context, effective) => {
      const s = await session(role, context);
      for (const [method, path] of [
        ['POST', '/api/reports'],
        ['PUT', '/api/reports/41'],
      ] as const) {
        const a = await send(s, method, path, sql);
        expect([a.status, a.body, a.cache]).toEqual([403, '{"error":"Not allowed for your role"}', 'no-store']);
      }
      expect(seen).toEqual([]);
      const who = `made-up-sub-${role} made-up-${role}`;
      expect(audit.short()).toEqual([
        `refused ${who} POST /api/reports {"role":"${effective}"}`,
        `refused ${who} PUT /api/reports/:id {"role":"${effective}"}`,
      ]);
      // The same person still saves a json report.
      expect((await send(s, 'POST', '/api/reports', { ...json, everyone: 'full' })).status).toBe(201);
    },
  );

  it.each(['viewer', 'explorer'] as const)('a %s gets a null query for an sql report in every answer', async (role) => {
    world.reports = [];
    world.report(41, 5, null, 'sql');
    world.dashboard(8, 5);
    world.tiles = [{ id: 9, dashboard_id: 8, report_id: 41, position: 0, width: 1 }];
    const s = await session(role);
    const body = async (path: string): Promise<unknown> => JSON.parse((await send(s, 'GET', path)).body);
    expect(await body('/api/reports/41')).toMatchObject({ query_kind: 'sql', query: null });
    expect(await body('/api/reports')).toMatchObject([{ query_kind: 'sql', query: null }]);
    expect(await body('/api/dashboards/8')).toMatchObject({ items: [{ report: { query_kind: 'sql', query: null } }] });
    if (role === 'explorer') {
      const filed = await send(s, 'PUT', '/api/reports/41', { folder_id: 6 });
      expect([filed.status, JSON.parse(filed.body)]).toMatchObject([200, { folder_id: 6, query: null }]);
    }
    const developer = await send(await session('developer'), 'GET', '/api/reports/41');
    expect(JSON.parse(developer.body)).toMatchObject({ query: { sql: 'SELECT made_up' } });
  });

  it('a full save over a stored sql report needs the permission too, whatever the new kind; deleting it does not', async () => {
    world.reports = [];
    world.report(41, 5, null, 'sql');
    const s = await session('explorer');
    const a = await send(s, 'PUT', '/api/reports/41', json);
    expect([a.status, a.body, a.cache]).toEqual([403, '{"error":"Not allowed for your role"}', 'no-store']);
    expect(seen.map((q) => q.text)).toEqual(['BEGIN', REPORT_SQL.lock, ...LOAD, 'ROLLBACK']);
    expect(audit.short()).toEqual([
      'refused made-up-sub-explorer made-up-explorer PUT /api/reports/:id {"role":"explorer"}',
    ]);
    expect((await send(await session('developer'), 'PUT', '/api/reports/41', json)).status).toBe(200);
    world.reports = [];
    world.report(41, 5, null, 'sql');
    expect((await send(s, 'DELETE', '/api/reports/41')).status).toBe(204);
  });
});
