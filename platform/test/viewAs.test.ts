// "View as" (plan 1.4 package 8, task 1.4.6, ADR 0036): the context's form and validation (src/viewAs.ts), identityFor,
// the audit records' three detail kinds (src/audit.ts), the ends the platform makes or sees (the session check's
// role-lost and session-ended, the sign-in transaction's replaced), and the start and stop routes (src/routes/viewAs.ts)
// on a stand-in database, among them a record that cannot be written.
import { randomBytes } from 'node:crypto';
import { EventEmitter } from 'node:events';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import express from 'express';
import type pg from 'pg';
import { describe, expect, it } from 'vitest';
import { AUDIT_SQL, auditLog, auditRecord, AuditRecordRefused, VIEW_AS_STOP_REASONS } from '../src/audit.js';
import { newToken, sessionIdHash } from '../src/cookies.js';
import { finalErrorHandler } from '../src/errors.js';
import type { Tokens } from '../src/oidc.js';
import { registerViewAs, VIEW_AS_HELD, VIEW_AS_NONE, VIEW_AS_REFUSAL } from '../src/routes/viewAs.js';
import type { Role } from '../src/roles.js';
import { Sealer } from '../src/seal.js';
import { poolStore, SessionChecker, type Refresher } from '../src/session.js';
import { SESSION_SQL, type NewSession, type SessionRow } from '../src/sessionStore.js';
import {
  FAIL_CLOSED_CONTEXT,
  identityFor,
  isViewAsName,
  parseViewAs,
  TOKEN_SHAPED,
  VIEW_AS_MAX_GROUPS,
} from '../src/viewAs.js';
import { RecordingAudit } from './helpers/audit.js';
import { FakeClock, MemoryStore, settle } from './helpers/memory.js';

const ctx = (over: Record<string, unknown> = {}): Record<string, unknown> => ({
  role: 'viewer',
  groups: ['finance'],
  country: 'Germany',
  ...over,
});

describe('the form of a context (step 2)', () => {
  it('accepts exactly role, groups and country; the groups come back sorted, the input unchanged', () => {
    const body = { role: 'developer', groups: ['finance', 'all-countries', 'made-up group 1'], country: null };
    expect(parseViewAs(body)).toEqual({
      role: 'developer',
      groups: ['all-countries', 'finance', 'made-up group 1'],
      country: null,
    });
    expect(body.groups).toEqual(['finance', 'all-countries', 'made-up group 1']);
    for (const role of ['viewer', 'explorer', 'developer', 'admin'])
      expect(parseViewAs(ctx({ role }))?.role).toBe(role);
    expect(parseViewAs(ctx({ groups: [] }))?.groups).toEqual([]);
    const twenty = Array.from({ length: VIEW_AS_MAX_GROUPS }, (_, i) => `g${String(i).padStart(2, '0')}`);
    expect(parseViewAs(ctx({ groups: twenty }))?.groups).toEqual(twenty);
    // A prototype-less object is a plain object too (as a JSON body parsed elsewhere may be).
    expect(parseViewAs(Object.assign(Object.create(null) as object, ctx()))).not.toBeNull();
  });

  it('refuses every other shape: each refusal', () => {
    const refusals: Array<[string, unknown]> = [
      ['null', null],
      ['a list', [ctx()]],
      ['a string', JSON.stringify(ctx())],
      ['an object of another class', Object.assign(new (class Ctx {})(), ctx())],
      ['no role', { groups: [], country: null }],
      ['no groups', { role: 'viewer', country: null }],
      ['no country (the key is always there)', { role: 'viewer', groups: [] }],
      ['an unknown key', ctx({ person: 'made-up' })],
      ['an unknown role', ctx({ role: 'owner' })],
      ['a role in another case', ctx({ role: 'Admin' })],
      ['a role that is not a string', ctx({ role: 3 })],
      ['groups not a list', ctx({ groups: 'finance' })],
      ['a group that is not a string', ctx({ groups: ['finance', 7] })],
      ['21 groups', ctx({ groups: Array.from({ length: 21 }, (_, i) => `g${i}`) })],
      ['a duplicate group', ctx({ groups: ['finance', 'finance'] })],
      ['an empty group', ctx({ groups: [''] })],
      ['a group of 65 characters', ctx({ groups: ['a'.repeat(65)] })],
      ['a group with a leading space', ctx({ groups: [' finance'] })],
      ['a group with a trailing dot', ctx({ groups: ['finance.'] })],
      ['a group with a slash', ctx({ groups: ['/finance'] })],
      ['a group with markup', ctx({ groups: ['<b>finance</b>'] })],
      ['a group with a quote', ctx({ groups: ['fin"ance'] })],
      ['a group with a line break', ctx({ groups: ['fin\nance'] })],
      ['a group with a tab', ctx({ groups: ['fin\tance'] })],
      ['a group with a non-ASCII letter', ctx({ groups: ['finançe'] })],
      ['a country that is not a string or null', ctx({ country: 7 })],
      ['an empty country', ctx({ country: '' })],
      ['a country list', ctx({ country: ['Germany'] })],
      ['a country of 65 characters', ctx({ country: 'a'.repeat(65) })],
      ['a country with markup', ctx({ country: '<i>Germany</i>' })],
    ];
    for (const [label, value] of refusals) expect(parseViewAs(value), label).toBeNull();
  });

  it('the name form: 1 to 64 characters, letters and digits at both ends, space . _ : - inside', () => {
    for (const ok of ['a', '9', 'finance', 'all-countries', 'made up_group.1:2-x', 'a'.repeat(64), 'United Kingdom']) {
      expect(isViewAsName(ok), ok).toBe(true);
    }
    for (const bad of ['', 'a'.repeat(65), '-a', 'a-', ' a', 'a ', '.a', 'a:', 'a/b', 'a\u0000b', 'é', 7, null]) {
      expect(isViewAsName(bad), JSON.stringify(bad)).toBe(false);
    }
  });

  it("a name that matches verify.sh's scan for token-shaped values is refused, in a body and as a stored value (pass 12, S3)", () => {
    // verify.sh's pattern, as it scans the sessions table: eyJ, then two further parts ended by dots.
    expect(TOKEN_SHAPED.source).toBe('eyJ[A-Za-z0-9_-]*\\.[A-Za-z0-9_-]*\\.');
    for (const name of ['eyJa.b.c', 'eyJhbGciOi.eyJzdWIi.x', 'xeyJ.y.z', 'a eyJ_-.-.1']) {
      expect(VIEW_AS_NAME_OK(name), name).toBe(true);
      expect(isViewAsName(name), name).toBe(false);
      expect(parseViewAs(ctx({ groups: [name] })), name).toBeNull();
      expect(parseViewAs(ctx({ country: name })), name).toBeNull();
      // Stored: decided as the fail-closed context.
      expect(identityFor({ claims: { roles: ['admin'] }, viewAs: ctx({ groups: [name] }) }).viewAs).toEqual(
        FAIL_CLOSED_CONTEXT,
      );
    }
    // Not token-shaped: eyJ without two dot-ended parts, or a dot-ended part broken by a space.
    for (const name of ['eyJ', 'eyJa.b', 'eyJa b.c.d', 'eyJa.b c.d']) expect(isViewAsName(name), name).toBe(true);
  });
});

/** The bare name form, without the token rule, to show the names above pass it (so only the token rule refuses them). */
const VIEW_AS_NAME_OK = (s: string): boolean => /^[A-Za-z0-9](?:[A-Za-z0-9 ._:-]{0,62}[A-Za-z0-9])?$/.test(s);

describe('identityFor', () => {
  const own = { groups: ['finance'], roles: ['admin'], country: 'France' };
  const context = { role: 'viewer', groups: ['all-countries'], country: 'Germany' };

  it('without a context: the session own role, groups and country', () => {
    for (const viewAs of [undefined, null]) {
      expect(identityFor({ claims: own, viewAs })).toEqual({
        role: 'admin',
        realRole: 'admin',
        groups: ['finance'],
        country: 'France',
        viewAs: null,
      });
    }
  });

  it("with a context and the real role admin: the context's role, groups and country, the real role kept", () => {
    expect(identityFor({ claims: own, viewAs: context })).toEqual({
      role: 'viewer',
      realRole: 'admin',
      groups: ['all-countries'],
      country: 'Germany',
      viewAs: context,
    });
    expect(identityFor({ claims: own, viewAs: { ...context, country: null, groups: [] } })).toMatchObject({
      groups: [],
      country: null,
    });
  });

  it('with a context and any other real role: the real identity, the context not applied', () => {
    for (const roles of [['viewer'], ['explorer'], ['developer'], [], ['Admin'], ['admin', 7]]) {
      const real = identityFor({ claims: { ...own, roles }, viewAs: context });
      expect(real.viewAs, JSON.stringify(roles)).toBeNull();
      expect([real.role, real.groups, real.country], JSON.stringify(roles)).toEqual([
        real.realRole,
        ['finance'],
        'France',
      ]);
      expect(real.realRole).not.toBe('admin');
    }
  });

  it('a stored value that fails the validator is decided as Viewer, no group, no country (rule 2, fail closed)', () => {
    for (const stored of [
      'a string',
      [],
      { role: 'admin' },
      { ...context, groups: ['<x>'] },
      { ...context, extra: 1 },
      { role: 'owner', groups: [], country: null },
    ]) {
      expect(identityFor({ claims: own, viewAs: stored }), JSON.stringify(stored)).toEqual({
        role: 'viewer',
        realRole: 'admin',
        groups: [],
        country: null,
        viewAs: { role: 'viewer', groups: [], country: null },
      });
    }
  });
});

describe("the audit records' detail kinds (step 6)", () => {
  const ACTOR = { sub: 'made-up-sub', name: 'made-up-user' };
  const start = (detail: unknown) => auditRecord({ actor: ACTOR, action: 'view-as.start', detail });
  const refused = (f: () => unknown): string => {
    try {
      f();
      return 'accepted';
    } catch (e) {
      expect(e).toBeInstanceOf(AuditRecordRefused);
      return (e as Error).message;
    }
  };

  it('view-as.start: the role, the names and the country (or null), checked against the form', () => {
    const r = start({ role: 'explorer', groups: ['all-countries', 'finance'], country: null });
    expect([r.action, r.outcome, r.objectType, r.objectId, r.detail]).toEqual([
      'view-as.start',
      'ok',
      null,
      null,
      { role: 'explorer', groups: ['all-countries', 'finance'], country: null },
    ]);
    expect(start({ role: 'viewer', groups: [], country: 'Germany' }).detail).toEqual({
      role: 'viewer',
      groups: [],
      country: 'Germany',
    });
    const bad: Array<[string, unknown]> = [
      ['a name outside the form', { role: 'viewer', groups: ['<script>'], country: null }],
      ['a token-shaped name', { role: 'viewer', groups: ['eyJa.b.c'], country: null }],
      ['a duplicate name', { role: 'viewer', groups: ['a', 'a'], country: null }],
      ['21 names', { role: 'viewer', groups: Array.from({ length: 21 }, (_, i) => `g${i}`), country: null }],
      ['names not a list', { role: 'viewer', groups: 'finance', country: null }],
      ['a country outside the form', { role: 'viewer', groups: [], country: 'Germany\n' }],
      ['a country that is a list', { role: 'viewer', groups: [], country: ['Germany'] }],
      ['an unknown role', { role: 'owner', groups: [], country: null }],
      ['country missing', { role: 'viewer', groups: [] }],
    ];
    for (const [label, detail] of bad)
      expect(
        refused(() => start(detail)),
        label,
      ).toMatch(/^audit record refused: detail/);
  });

  it('view-as.stop: one of the six reasons, nothing else', () => {
    expect([...VIEW_AS_STOP_REASONS]).toEqual([
      'stopped',
      'role-lost',
      'signed-out',
      'session-ended',
      'expired',
      'replaced',
    ]);
    for (const reason of VIEW_AS_STOP_REASONS) {
      expect(auditRecord({ actor: ACTOR, action: 'view-as.stop', detail: { reason } }).detail).toEqual({ reason });
    }
    for (const reason of ['timeout', 'Stopped', '', null, 1, 'invalid_grant']) {
      expect(
        refused(() => auditRecord({ actor: ACTOR, action: 'view-as.stop', detail: { reason } })),
        String(reason),
      ).toBe('audit record refused: detail.reason');
    }
  });
});

// ---- The ends the platform makes or sees -------------------------------------------------------------------------

const sealer = new Sealer(randomBytes(32));
const SUB = 'made-up-sub-admin';
const tokens = (roles: Role[]): Tokens => ({
  claims: {
    sub: SUB,
    sid: 'made-up-sid',
    authTime: null,
    username: 'made-up-admin',
    displayName: 'Admin Madeup',
    email: 'admin@example.invalid',
    groups: [],
    roles,
    country: 'France',
  },
  refreshToken: 'made-up-refresh-next',
});

async function checkerWith(roles: Role[], viewAs: unknown) {
  const clock = new FakeClock();
  const store = new MemoryStore(clock);
  const audit = new RecordingAudit();
  const refresher: Refresher & { answer: () => Promise<Tokens> } = {
    answer: () => Promise.resolve(tokens(roles)),
    refresh() {
      return this.answer();
    },
  };
  const checker = new SessionChecker({ store, sealer, oidc: refresher, clock, log: () => {}, audit });
  const cookie = newToken();
  const idHash = sessionIdHash(cookie);
  await store.createExclusive(
    {
      idHash,
      userSub: SUB,
      idpSid: 'made-up-sid',
      username: 'made-up-admin',
      displayName: 'Admin Madeup',
      email: 'admin@example.invalid',
      claims: { groups: [], roles, country: 'France' },
      csrfToken: newToken(),
      refreshEnc: sealer.seal('refresh-token', Buffer.from('made-up-refresh-first'), idHash),
      authTime: new Date(clock.now() - 60_000),
    },
    null,
  );
  const row = store.get(idHash);
  if (!row) throw new Error('no row');
  row.row.viewAs = viewAs;
  /** One session check (the last one set 61 seconds back), then the records written after the fact. */
  const check = async (): Promise<string> => {
    store.checkedAgo(idHash, 61);
    const r = await checker.resolve(cookie);
    await settle();
    return r.kind;
  };
  return { store, audit, refresher, check, idHash };
}

describe('role-lost: the session check (step 5)', () => {
  const CONTEXT = { role: 'viewer', groups: [], country: null };

  it('the admin role taken away under a context: exactly one view-as.stop role-lost, none at later checks', async () => {
    const s = await checkerWith(['admin'], CONTEXT);
    s.refresher.answer = () => Promise.resolve(tokens(['developer']));
    expect(await s.check()).toBe('session');
    expect(s.store.get(s.idHash)?.row.viewAs).toBeNull();
    expect(s.audit.short()).toEqual([`view-as.stop ${SUB} made-up-admin - {"reason":"role-lost"}`]);
    expect(await s.check()).toBe('session');
    expect(await s.check()).toBe('session');
    expect(s.audit.records).toHaveLength(1);
    // The role back does not bring the context back.
    s.refresher.answer = () => Promise.resolve(tokens(['admin']));
    expect(await s.check()).toBe('session');
    expect(s.store.get(s.idHash)?.row.viewAs).toBeNull();
    expect(s.audit.records).toHaveLength(1);
  });

  it('a check of an admin who keeps the role keeps the context and writes nothing', async () => {
    const s = await checkerWith(['admin'], CONTEXT);
    expect(await s.check()).toBe('session');
    expect(s.store.get(s.idHash)?.row.viewAs).toEqual(CONTEXT);
    expect(s.audit.records).toEqual([]);
  });

  it('a check of a non-admin without a context writes no view-as.stop', async () => {
    const s = await checkerWith(['viewer'], null);
    expect(await s.check()).toBe('session');
    expect(await s.check()).toBe('session');
    expect(s.audit.records).toEqual([]);
  });

  it('a check that ends a session holding a context: session-ended and one view-as.stop session-ended', async () => {
    const s = await checkerWith(['admin'], CONTEXT);
    s.refresher.answer = () =>
      Promise.resolve({ ...tokens(['admin']), claims: { ...tokens(['admin']).claims!, sub: 'made-up-other' } });
    expect(await s.check()).toBe('none');
    expect(s.audit.short()).toEqual([
      `session-ended ${SUB} made-up-admin - {"reason":"sub_changed"}`,
      `view-as.stop ${SUB} made-up-admin - {"reason":"session-ended"}`,
    ]);
  });
});

// ---- The store on a stand-in pool ----------------------------------------------------------------------------------

interface Recorded {
  text: string;
  values?: unknown[];
}

/** A pool whose one client records every query; answer(text) gives a statement's result, fail(text) makes it fail. */
function fakePool(
  answer: (text: string) => { rows: unknown[]; rowCount: number } | undefined = () => undefined,
  fail: (text: string) => boolean = () => false,
) {
  const queries: Recorded[] = [];
  const released: unknown[] = [];
  const client = new EventEmitter();
  const query = (text: string, values?: unknown[]): Promise<unknown> => {
    queries.push({ text, values });
    if (fail(text)) {
      return Promise.reject(
        Object.assign(new Error('made-up failure postgres://bi_app:made-up@db/bi_app'), { code: '23514' }),
      );
    }
    const a = answer(text);
    if (a) return Promise.resolve(a);
    if (text === SESSION_SQL.create)
      return Promise.resolve({ rows: [{ expires_at: new Date(), max_age: 35999 }], rowCount: 1 });
    return Promise.resolve({ rows: [], rowCount: 1 });
  };
  Object.assign(client, { query, release: (e?: unknown) => released.push(e) });
  const pool = { query, connect: () => Promise.resolve(client) } as unknown as pg.Pool;
  return { pool, queries, released };
}

const ISS = 'https://idp.example.invalid/realms/made-up';

describe('replaced: the sign-in transaction (step 5, pass 12 S2)', () => {
  const session = (): Omit<NewSession, 'issuer'> => ({
    idHash: randomBytes(32),
    userSub: 'made-up-sub-signing-in',
    idpSid: null,
    username: 'made-up-signing-in',
    displayName: '',
    email: '',
    claims: {},
    csrfToken: newToken(),
    refreshEnc: Buffer.from([1, 2, 3]),
    authTime: new Date(),
  });

  it("a replaced row that held a context: its view-as.stop replaced, in the transaction, for the deleted row's person", async () => {
    for (const [who, name] of [
      ['made-up-sub-signing-in', 'made-up-signing-in'],
      ['made-up-sub-other-person', 'made-up-other'],
    ]) {
      const f = fakePool((t) =>
        t === SESSION_SQL.deleteOne
          ? { rows: [{ user_sub: who, username: name, had_view_as: true }], rowCount: 1 }
          : undefined,
      );
      const store = poolStore(
        f.pool,
        () => {},
        auditLog(f.pool, () => {}),
        ISS,
      );
      await store.createExclusive(session(), randomBytes(32));
      expect(f.queries.map((q) => q.text)).toEqual([
        'BEGIN',
        SESSION_SQL.lockUser,
        SESSION_SQL.readSignOutCutoff,
        SESSION_SQL.deleteOne,
        AUDIT_SQL.insert,
        SESSION_SQL.create,
        AUDIT_SQL.insert,
        'COMMIT',
      ]);
      expect(f.queries[4]?.values).toEqual([who, name, 'view-as.stop', 'ok', null, null, '{"reason":"replaced"}']);
      expect(f.queries[6]?.values?.slice(0, 3)).toEqual(['made-up-sub-signing-in', 'made-up-signing-in', 'sign-in']);
    }
  });

  it('a replaced row without a context writes no view-as.stop', async () => {
    const f = fakePool((t) =>
      t === SESSION_SQL.deleteOne
        ? { rows: [{ user_sub: 'made-up', username: 'u', had_view_as: false }], rowCount: 1 }
        : undefined,
    );
    await poolStore(
      f.pool,
      () => {},
      auditLog(f.pool, () => {}),
      ISS,
    ).createExclusive(session(), randomBytes(32));
    expect(f.queries.filter((q) => q.text === AUDIT_SQL.insert)).toHaveLength(1);
  });

  it('a replaced row whose view-as.stop cannot be written fails the sign-in: ROLLBACK, never COMMIT', async () => {
    const f = fakePool(
      (t) =>
        t === SESSION_SQL.deleteOne
          ? { rows: [{ user_sub: 'made-up', username: 'u', had_view_as: true }], rowCount: 1 }
          : undefined,
      (t) => t === AUDIT_SQL.insert,
    );
    const e = await poolStore(
      f.pool,
      () => {},
      auditLog(f.pool, () => {}),
      ISS,
    )
      .createExclusive(session(), randomBytes(32))
      .catch((x: unknown) => x);
    expect(e).toMatchObject({ name: 'AuditWriteFailed' });
    expect(f.queries.map((q) => q.text).slice(-2)).toEqual([AUDIT_SQL.insert, 'ROLLBACK']);
    expect(f.queries.map((q) => q.text)).not.toContain('COMMIT');
  });
});

// ---- The routes on a stand-in pool ---------------------------------------------------------------------------------

/** The routes behind express.json and the last error handler, as src/app.ts mounts them, with a session given. */
async function routes(pool: pg.Pool, session: Partial<SessionRow> | null) {
  const app = express();
  app.use((_req, res, next) => {
    if (session) (res.locals as { session?: unknown }).session = session;
    next();
  });
  app.use(express.json({ limit: '1mb' }));
  app.use((req, _res, next) => {
    if (req.body === undefined || req.body === null) req.body = {};
    next();
  });
  registerViewAs(app, pool, ISS);
  app.use(finalErrorHandler);
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  const port = (server.address() as AddressInfo).port;
  const send = (method: string, body?: string): Promise<{ status: number; body: string; cache: unknown }> =>
    new Promise((resolve, reject) => {
      const req = http.request(
        {
          host: '127.0.0.1',
          port,
          method,
          path: '/api/admin/view-as',
          headers:
            body === undefined ? {} : { 'content-type': 'application/json', 'content-length': Buffer.byteLength(body) },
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
      req.end(body);
    });
  const close = () => new Promise<void>((resolve) => server.close(() => resolve()));
  return { send, close };
}

const ADMIN: Partial<SessionRow> = {
  idHash: Buffer.alloc(32, 7),
  userSub: SUB,
  username: 'made-up-admin',
  claims: { roles: ['admin'] },
};

describe('the start and stop routes (step 4)', () => {
  it('start: 201 with the stored context, one conditional statement and its record in one transaction', async () => {
    const f = fakePool();
    const r = await routes(f.pool, ADMIN);
    const a = await r.send(
      'POST',
      JSON.stringify({ role: 'viewer', groups: ['finance', 'all-countries'], country: 'Germany' }),
    );
    await r.close();
    expect([a.status, a.cache, JSON.parse(a.body)]).toEqual([
      201,
      'no-store',
      { role: 'viewer', groups: ['all-countries', 'finance'], country: 'Germany' },
    ]);
    expect(f.queries.map((q) => q.text)).toEqual(['BEGIN', SESSION_SQL.viewAsStart, AUDIT_SQL.insert, 'COMMIT']);
    expect(f.queries[1]?.values).toEqual([
      ADMIN.idHash,
      '{"role":"viewer","groups":["all-countries","finance"],"country":"Germany"}',
      ISS,
    ]);
    expect(f.queries[2]?.values).toEqual([
      SUB,
      'made-up-admin',
      'view-as.start',
      'ok',
      null,
      null,
      '{"role":"viewer","groups":["all-countries","finance"],"country":"Germany"}',
    ]);
    expect(SESSION_SQL.viewAsStart).toContain('AND view_as IS NULL');
  });

  it('stop: 204, one conditional statement and its record (reason stopped) in one transaction', async () => {
    const f = fakePool();
    const r = await routes(f.pool, ADMIN);
    const a = await r.send('DELETE');
    await r.close();
    expect([a.status, a.body]).toEqual([204, '']);
    expect(f.queries.map((q) => q.text)).toEqual(['BEGIN', SESSION_SQL.viewAsStop, AUDIT_SQL.insert, 'COMMIT']);
    expect(f.queries[2]?.values?.slice(2)).toEqual(['view-as.stop', 'ok', null, null, '{"reason":"stopped"}']);
    expect(SESSION_SQL.viewAsStop).toContain('AND view_as IS NOT NULL');
  });

  it('a second start: 409, no record; a stop with none: 409, no record; a row gone meanwhile: 401', async () => {
    const held = (h: boolean | null) =>
      fakePool((t) =>
        t === SESSION_SQL.viewAsStart || t === SESSION_SQL.viewAsStop
          ? { rows: [], rowCount: 0 }
          : t === SESSION_SQL.viewAsHeld
            ? h === null
              ? { rows: [], rowCount: 0 }
              : { rows: [{ held: h }], rowCount: 1 }
            : undefined,
      );
    const body = JSON.stringify({ role: 'viewer', groups: [], country: null });
    for (const [method, h, status, answer] of [
      ['POST', true, 409, JSON.stringify(VIEW_AS_HELD)],
      ['DELETE', false, 409, JSON.stringify(VIEW_AS_NONE)],
      ['POST', null, 401, '{"error":"Not signed in"}'],
      ['DELETE', null, 401, '{"error":"Not signed in"}'],
    ] as const) {
      const f = held(h);
      const r = await routes(f.pool, ADMIN);
      const a = await r.send(method, method === 'POST' ? body : undefined);
      await r.close();
      expect([a.status, a.body], `${method} ${String(h)}`).toEqual([status, answer]);
      expect(f.queries.map((q) => q.text)).not.toContain(AUDIT_SQL.insert);
      expect(f.queries.at(-1)?.text).toBe('COMMIT');
    }
  });

  it('a malformed body: 400 with a fixed text, the database not asked; one over the limit: 413', async () => {
    const f = fakePool();
    const r = await routes(f.pool, ADMIN);
    for (const body of [
      '{}',
      '[]',
      JSON.stringify({ role: 'viewer', groups: [], country: null, extra: 1 }),
      JSON.stringify({ role: 'root', groups: [], country: null }),
      JSON.stringify({ role: 'viewer', groups: ['<b>'], country: null }),
      JSON.stringify({ role: 'viewer', groups: ['eyJa.b.c'], country: null }),
      JSON.stringify({ role: 'viewer', groups: ['a', 'a'], country: null }),
      JSON.stringify({ role: 'viewer', groups: [] }),
    ]) {
      const a = await r.send('POST', body);
      expect([a.status, a.body], body).toEqual([400, JSON.stringify({ error: VIEW_AS_REFUSAL })]);
    }
    // What the JSON parser refuses itself (strict: an object or a list only), 400 as on every route today.
    for (const body of ['{not json', 'null', '"viewer"']) expect((await r.send('POST', body)).status, body).toBe(400);
    expect(
      (await r.send('POST', JSON.stringify({ role: 'viewer', groups: ['x'.repeat(1_100_000)], country: null }))).status,
    ).toBe(413);
    await r.close();
    expect(f.queries).toEqual([]);
  });

  it('a record that cannot be written: 500, the transaction rolled back, nothing changed outside it (pass 11, B1)', async () => {
    for (const [method, statement] of [
      ['POST', SESSION_SQL.viewAsStart],
      ['DELETE', SESSION_SQL.viewAsStop],
    ] as const) {
      const f = fakePool(undefined, (t) => t === AUDIT_SQL.insert);
      const r = await routes(f.pool, ADMIN);
      const a = await r.send(
        method,
        method === 'POST' ? JSON.stringify({ role: 'viewer', groups: [], country: null }) : undefined,
      );
      await r.close();
      expect([a.status, a.body], method).toEqual([500, '{"error":"Internal error"}']);
      expect(
        f.queries.map((q) => q.text),
        method,
      ).toEqual(['BEGIN', statement, AUDIT_SQL.insert, 'ROLLBACK']);
      expect(f.released, method).toEqual([false]);
    }
  });
});
