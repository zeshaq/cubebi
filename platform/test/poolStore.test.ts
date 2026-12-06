// The store on a pg pool (src/session.ts, poolStore): the transaction that creates a session under the user's lock
// (plan 1.3 package 2 step 6; gate P pass 7 note 4), and what the routes answer when the pool fails (pass 7 S3).
import { randomBytes } from 'node:crypto';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import type pg from 'pg';
import { describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import { newToken } from '../src/cookies.js';
import { poolStore } from '../src/session.js';
import { SESSION_SQL, type NewSession } from '../src/sessionStore.js';
import { CLIENT_SECRET } from './helpers/keycloak.js';

interface Recorded {
  text: string;
  values?: unknown[];
}

/** A stand-in pool whose one client records every query and fails the ones `fail` names. */
function fakePool(fail: (text: string) => boolean = () => false): {
  pool: pg.Pool;
  queries: Recorded[];
  released: unknown[];
} {
  const queries: Recorded[] = [];
  const released: unknown[] = [];
  const query = (text: string, values?: unknown[]): Promise<unknown> => {
    queries.push({ text, values });
    if (fail(text)) {
      return Promise.reject(
        Object.assign(new Error('made-up failure postgres://bi_app:made-up@db/bi_app'), { code: '57P01' }),
      );
    }
    if (text === SESSION_SQL.create) {
      return Promise.resolve({ rows: [{ expires_at: new Date(), max_age: 35999 }], rowCount: 1 });
    }
    return Promise.resolve({ rows: [], rowCount: 1 });
  };
  const pool = {
    query,
    connect: () => Promise.resolve({ query, release: (e?: unknown) => released.push(e) }),
  } as unknown as pg.Pool;
  return { pool, queries, released };
}

const session = (): NewSession => ({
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
  it('BEGIN, the user lock, the old row deleted, the new one created, COMMIT, on one client', async () => {
    const { pool, queries, released } = fakePool();
    const old = randomBytes(32);
    const created = await poolStore(pool).createExclusive(session(), old);
    expect(created.maxAgeSeconds).toBe(35999);
    expect(queries.map((q) => q.text)).toEqual([
      'BEGIN',
      SESSION_SQL.lockUser,
      SESSION_SQL.deleteOne,
      SESSION_SQL.create,
      'COMMIT',
    ]);
    expect(queries[1]?.values).toEqual(['made-up-sub']);
    expect(queries[2]?.values).toEqual([old]);
    expect(released).toEqual([false]);
  });

  it('without an old cookie, no delete', async () => {
    const { pool, queries } = fakePool();
    await poolStore(pool).createExclusive(session(), null);
    expect(queries.map((q) => q.text)).toEqual(['BEGIN', SESSION_SQL.lockUser, SESSION_SQL.create, 'COMMIT']);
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
