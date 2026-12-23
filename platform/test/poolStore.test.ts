// The store on a pg pool (src/session.ts, poolStore): the transaction that creates a session under the user's lock
// (plan 1.3 package 2 step 6; gate P pass 7 note 4), and what the routes answer when the pool fails (pass 7 S3).
import { randomBytes } from 'node:crypto';
import { EventEmitter } from 'node:events';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import type pg from 'pg';
import { describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { AUDIT_SQL, auditLog } from '../src/audit.js';
import type { AuthLogSink } from '../src/authLog.js';
import { loadConfig } from '../src/config.js';
import { newToken } from '../src/cookies.js';
import { poolStore as storeOn } from '../src/session.js';
import { AuthTimeBeforeCutoff, SESSION_SQL, type NewSession } from '../src/sessionStore.js';
import { CLIENT_SECRET } from './helpers/keycloak.js';

interface Recorded {
  text: string;
  values?: unknown[];
}

/** The error a lost connection gives (pg's own text; no code). */
const lostConnection = (): Error => new Error('Connection terminated unexpectedly postgres://bi_app:made-up@db/bi_app');

/**
 * A stand-in pool whose one client (an EventEmitter, as pg's is) records every query and fails the ones `fail` names.
 * `lose` names the query during which the connection is lost: the client emits 'error' (which throws if nobody
 * listens, as an unhandled 'error' event stops the process) and that query, and every later one, fails. `auditRows` is
 * the row count the audit insert answers (0: a rule or trigger silenced the table, G1 pass 1 S1).
 */
function fakePool(
  fail: (text: string) => boolean = () => false,
  lose: (text: string) => boolean = () => false,
  emitOnly: (text: string) => boolean = () => false,
  cutoff: number | null = null,
  auditRows = 1,
): {
  pool: pg.Pool;
  client: EventEmitter;
  queries: Recorded[];
  released: unknown[];
  listenersAtRelease: number[];
} {
  const queries: Recorded[] = [];
  const released: unknown[] = [];
  const listenersAtRelease: number[] = [];
  const client = new EventEmitter();
  let lost = false;
  const query = (text: string, values?: unknown[]): Promise<unknown> => {
    queries.push({ text, values });
    if (lost) return Promise.reject(new Error('Client has encountered a connection error and is not queryable'));
    if (lose(text)) {
      lost = true;
      const e = lostConnection();
      return new Promise((_resolve, reject) => {
        setImmediate(() => {
          client.emit('error', e);
          reject(e);
        });
      });
    }
    if (emitOnly(text)) client.emit('error', Object.assign(new Error('made-up admin shutdown'), { code: '57P01' }));
    if (fail(text)) {
      return Promise.reject(
        Object.assign(new Error('made-up failure postgres://bi_app:made-up@db/bi_app'), { code: '57P01' }),
      );
    }
    if (text === SESSION_SQL.readSignOutCutoff) {
      return Promise.resolve({
        rows: cutoff === null ? [] : [{ at: String(cutoff) }],
        rowCount: cutoff === null ? 0 : 1,
      });
    }
    if (text === SESSION_SQL.create) {
      return Promise.resolve({ rows: [{ expires_at: new Date(), max_age: 35999 }], rowCount: 1 });
    }
    if (text === AUDIT_SQL.insert) return Promise.resolve({ rows: [], rowCount: auditRows });
    if (text === SESSION_SQL.deleteByUser || text === SESSION_SQL.deleteForPlainSignOut) {
      return Promise.resolve({ rows: [{ id_hash: randomBytes(32), refresh_enc: Buffer.from([1, 2]) }], rowCount: 1 });
    }
    return Promise.resolve({ rows: [], rowCount: 1 });
  };
  Object.assign(client, {
    query,
    release: (e?: unknown) => {
      listenersAtRelease.push(client.listenerCount('error'));
      released.push(e);
    },
  });
  const pool = { query, connect: () => Promise.resolve(client) } as unknown as pg.Pool;
  return { pool, client, queries, released, listenersAtRelease };
}

/** The store on a pool, with the audit log's writer on the same pool (as src/app.ts wires it). */
/** A made-up configured issuer (plan 1.4 package 4). */
const ISS = 'https://idp.example.invalid/realms/made-up';
const poolStore = (pool: pg.Pool, log: AuthLogSink = () => {}) => storeOn(pool, log, auditLog(pool, log), ISS);

const session = (): Omit<NewSession, 'issuer'> => ({
  idHash: randomBytes(32),
  userSub: 'made-up-sub',
  idpSid: null,
  username: 'u',
  displayName: '',
  email: '',
  claims: {},
  csrfToken: newToken(),
  refreshEnc: Buffer.from([1, 2, 3]),
  authTime: new Date(),
});

describe('poolStore.createExclusive', () => {
  it('BEGIN, the user lock, the old row deleted, the new one created, its sign-in record, COMMIT, on one client', async () => {
    const { pool, queries, released } = fakePool();
    const old = randomBytes(32);
    const created = await poolStore(pool).createExclusive(session(), old);
    expect(created.maxAgeSeconds).toBe(35999);
    expect(queries.map((q) => q.text)).toEqual([
      'BEGIN',
      SESSION_SQL.lockUser,
      SESSION_SQL.readSignOutCutoff,
      SESSION_SQL.deleteOne,
      SESSION_SQL.create,
      AUDIT_SQL.insert,
      'COMMIT',
    ]);
    expect(queries[1]?.values).toEqual(['made-up-sub']);
    expect(queries[2]?.values).toEqual(['made-up-sub']);
    expect(queries[3]?.values).toEqual([old]);
    // The new row carries the configured issuer, as the last value (plan 1.4 package 4).
    expect(queries[4]?.values?.at(-1)).toBe(ISS);
    // The sign-in's audit record (plan 1.7 package 1): the subject and username of the session, nothing else of it.
    expect(queries[5]?.values).toEqual(['made-up-sub', 'u', 'sign-in', 'ok', null, null, '{}']);
    expect(released).toEqual([false]);
  });

  it('a sign-in whose audit record cannot be written fails: ROLLBACK, never COMMIT (plan 1.7 rule 3)', async () => {
    const f = fakePool((t) => t === AUDIT_SQL.insert);
    const error = await poolStore(f.pool)
      .createExclusive(session(), null)
      .catch((e: unknown) => e);
    expect(error).toMatchObject({ name: 'AuditWriteFailed', code: '57P01' });
    expect(String((error as Error).message)).not.toContain('postgres');
    expect(f.queries.map((q) => q.text).slice(-2)).toEqual([AUDIT_SQL.insert, 'ROLLBACK']);
    expect(f.queries.map((q) => q.text)).not.toContain('COMMIT');
    expect(f.released).toEqual([false]);
  });

  it('a sign-in whose audit insert stores no row (a silenced table) fails: ROLLBACK, never COMMIT (G1 pass 1 S1)', async () => {
    for (const rows of [0, 2]) {
      const f = fakePool(undefined, undefined, undefined, null, rows);
      const error = await poolStore(f.pool)
        .createExclusive(session(), null)
        .catch((e: unknown) => e);
      expect(error).toMatchObject({ name: 'AuditWriteFailed', code: 'not_stored' });
      expect(f.queries.map((q) => q.text).slice(-2)).toEqual([AUDIT_SQL.insert, 'ROLLBACK']);
      expect(f.queries.map((q) => q.text)).not.toContain('COMMIT');
      expect(f.released).toEqual([false]);
    }
  });

  it('without an old cookie, no delete', async () => {
    const { pool, queries } = fakePool();
    await poolStore(pool).createExclusive(session(), null);
    expect(queries.map((q) => q.text)).toEqual([
      'BEGIN',
      SESSION_SQL.lockUser,
      SESSION_SQL.readSignOutCutoff,
      SESSION_SQL.create,
      AUDIT_SQL.insert,
      'COMMIT',
    ]);
  });

  it('a failure rolls back and releases the client; a failed ROLLBACK releases it as broken', async () => {
    const a = fakePool((t) => t === SESSION_SQL.create);
    await expect(poolStore(a.pool).createExclusive(session(), null)).rejects.toThrow('made-up failure');
    expect(a.queries.map((q) => q.text).slice(-1)).toEqual(['ROLLBACK']);
    expect(a.released).toEqual([false]);
    const b = fakePool((t) => t === SESSION_SQL.create || t === 'ROLLBACK');
    await expect(poolStore(b.pool).createExclusive(session(), null)).rejects.toThrow();
    expect(b.released).toEqual([true]);
  });

  it('a connection lost mid-transaction (an error event): no crash, released as broken, logged by code, listener removed (G1 S2)', async () => {
    for (const at of [SESSION_SQL.lockUser, SESSION_SQL.create]) {
      const lines: string[] = [];
      const f = fakePool(undefined, (t) => t === at);
      await expect(poolStore(f.pool, (l) => lines.push(l)).createExclusive(session(), randomBytes(32))).rejects.toThrow(
        'Connection terminated',
      );
      expect(f.released).toEqual([true]);
      expect(f.listenersAtRelease).toEqual([0]);
      expect(f.client.listenerCount('error')).toBe(0);
      expect(f.queries.map((q) => q.text).slice(-1)).toEqual(['ROLLBACK']);
      expect(lines).toEqual(['session store failed: unknown']);
      expect(f.queries.map((q) => q.text)).not.toContain('COMMIT');
    }
  });

  it('an error event even when ROLLBACK then succeeds: the client is still released as broken', async () => {
    const lines: string[] = [];
    // The event arrives while the user's lock is asked for; the queries themselves all succeed.
    const f = fakePool(undefined, undefined, (t) => t === SESSION_SQL.lockUser);
    await poolStore(f.pool, (l) => lines.push(l)).createExclusive(session(), null);
    expect(f.released).toEqual([true]);
    expect(lines).toEqual(['session store failed: 57P01']);
    expect(f.client.listenerCount('error')).toBe(0);
  });

  it('without the listener, the same stand-in client would throw (the test can see a missing listener)', () => {
    const f = fakePool();
    expect(() => f.client.emit('error', lostConnection())).toThrow('Connection terminated');
  });

  it('refuses auth_time equal to or before the cut-off, strictly in whole seconds, and creates nothing', async () => {
    const s = session();
    const at = Math.floor(s.authTime.getTime() / 1000);
    const f = fakePool(undefined, undefined, undefined, at);
    const error = await poolStore(f.pool)
      .createExclusive(s, null)
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(AuthTimeBeforeCutoff);
    expect(error).toMatchObject({ minAuthTime: at });
    expect(f.queries.map((q) => q.text)).toEqual([
      'BEGIN',
      SESSION_SQL.lockUser,
      SESSION_SQL.readSignOutCutoff,
      'ROLLBACK',
    ]);
    expect(f.queries.map((q) => q.text)).not.toContain(SESSION_SQL.create);
    s.authTime = new Date((at + 1) * 1000);
    const later = fakePool(undefined, undefined, undefined, at);
    await expect(poolStore(later.pool).createExclusive(s, null)).resolves.toMatchObject({ maxAgeSeconds: 35999 });
  });

  it('signOut: BEGIN, user lock, cut-off upsert, same-browser delete returning tokens, COMMIT, on one client', async () => {
    const f = fakePool();
    const id = randomBytes(32);
    const tokens = await poolStore(f.pool).signOut(id, 'made-up-sub', 'made-up-sid');
    expect(f.queries.map((q) => q.text)).toEqual([
      'BEGIN',
      SESSION_SQL.lockUser,
      SESSION_SQL.upsertSignOutCutoff,
      SESSION_SQL.deleteForPlainSignOut,
      'COMMIT',
    ]);
    expect(f.queries.map((q) => q.values)).toEqual([
      undefined,
      ['made-up-sub'],
      ['made-up-sub'],
      [id, 'made-up-sub', 'made-up-sid', ISS],
      undefined,
    ]);
    expect(f.queries.map((q) => q.text)).not.toContain(SESSION_SQL.deleteByUser);
    expect(tokens).toHaveLength(1);
    expect(f.released).toEqual([false]);
  });

  it('signOutEverywhere: BEGIN, lock, upsert, delete returning sealed tokens, COMMIT, on one client', async () => {
    const f = fakePool();
    const tokens = await poolStore(f.pool).signOutEverywhere('made-up-sub');
    expect(f.queries.map((q) => q.text)).toEqual([
      'BEGIN',
      SESSION_SQL.lockUser,
      SESSION_SQL.upsertSignOutCutoff,
      SESSION_SQL.deleteByUser,
      'COMMIT',
    ]);
    // The user's rows of the configured issuer only (plan 1.4 package 4).
    expect(f.queries[3]?.values).toEqual(['made-up-sub', ISS]);
    expect(tokens).toHaveLength(1);
    expect(tokens[0]?.refreshEnc).toEqual(Buffer.from([1, 2]));
    expect(f.released).toEqual([false]);
  });
});

describe('the routes with a pool that fails (a database restart)', () => {
  it('GET /api/me and POST /api/auth/logout answer 503 with a fixed body; the sign-in routes the sign-in page; logged by code only', async () => {
    const { pool } = fakePool(() => true);
    const lines: string[] = [];
    const key = randomBytes(32).toString('hex');
    const config = loadConfig({
      CUBEJS_API_SECRET: 'made-up-cube-secret',
      APP_DB_URL: 'postgres://bi_app:made-up@db:5432/bi_app',
      CUBEBI_PUBLIC_URL: 'http://127.0.0.1:18550',
      CUBEBI_SESSION_KEY: key,
      KEYCLOAK_PUBLIC_URL: 'http://127.0.0.1:18550/auth',
      KEYCLOAK_URL: 'http://keycloak:8080/auth',
      KEYCLOAK_ADMIN_URL: 'http://127.0.0.1:18556/auth',
      KEYCLOAK_DIRECTORY_CLIENT_SECRET: 'made-up-directory-client-for-unit-tests',
      KEYCLOAK_PLATFORM_CLIENT_SECRET: CLIENT_SECRET,
    });
    const app = createApp(config, pool, { log: (l) => lines.push(l) });
    const server = app.listen(0, '127.0.0.1');
    await new Promise((r) => server.once('listening', r));
    const port = (server.address() as AddressInfo).port;
    const send = (method: string, path: string, headers: Record<string, string>) =>
      new Promise<{ status: number; body: string; location: string }>((resolve, reject) => {
        const req = http.request(
          { host: '127.0.0.1', port, method, path, headers: { host: '127.0.0.1:18550', ...headers } },
          (res) => {
            let body = '';
            res.on('data', (c: Buffer) => (body += c.toString()));
            res.on('end', () => resolve({ status: res.statusCode ?? 0, body, location: String(res.headers.location) }));
          },
        );
        req.on('error', reject);
        req.end();
      });
    try {
      const cookie = `cubebi_session=${newToken()}`;
      const me = await send('GET', '/api/me', { cookie });
      expect(me.status).toBe(503);
      expect(JSON.parse(me.body)).toEqual({ error: 'Session store unavailable' });
      const out = await send('POST', '/api/auth/logout', { cookie, origin: 'http://127.0.0.1:18550' });
      expect(out.status).toBe(503);
      expect(JSON.parse(out.body)).toEqual({ error: 'Session store unavailable' });
      const login = await send('GET', '/api/auth/login', { cookie });
      expect(login.location).toBe('http://127.0.0.1:18550/#/sign-in?error=failed');
      expect(lines).toEqual([
        'session store failed: 57P01',
        'session store failed: 57P01',
        'session store failed: 57P01',
      ]);
      for (const b of [me.body, out.body]) expect(b).not.toContain('postgres');
    } finally {
      await new Promise<void>((r) => server.close(() => r()));
    }
  });
});
