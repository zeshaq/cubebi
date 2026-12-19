import { randomBytes } from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { viewAsEndRecorder } from '../src/audit.js';
import { RecordingAudit } from './helpers/audit.js';
import {
  SESSION_LIMITS,
  SESSION_SQL,
  claimCheck,
  createSession,
  deleteSession,
  deleteUserSessions,
  failureCode,
  loadSession,
  lockUser,
  purgeExpiredSessions,
  readSignOutCutoff,
  recordCheck,
  startSessionPurge,
  takePlainSignOutSessions,
  takeUserSessions,
  touchSession,
  upsertSignOutCutoff,
  USER_LOCK_NAMESPACE,
  type Queryable,
} from '../src/sessionStore.js';

// The SQL itself runs against Postgres in scripts/test-migrations.sh (case S); these tests check what the functions
// send and how they read the answers, with a stand-in database.

interface Call {
  text: string;
  values: unknown[] | undefined;
}

/** A stand-in database that records each query and answers the given result. */
function fakeDb(answer: { rows?: unknown[]; rowCount?: number | null } | Error): { db: Queryable; calls: Call[] } {
  const calls: Call[] = [];
  const db = {
    query: (text: string, values?: unknown[]) => {
      calls.push({ text, values });
      if (answer instanceof Error) return Promise.reject(answer);
      return Promise.resolve({ rows: answer.rows ?? [], rowCount: answer.rowCount ?? 0 });
    },
  } as unknown as Queryable;
  return { db, calls };
}

const ID = randomBytes(32);
/** A made-up configured issuer (plan 1.4 package 4: every statement that reads rows for use takes it). */
const ISS = 'https://idp.example.invalid/realms/made-up';

describe('the statements', () => {
  it('are one SQL statement each (no semicolon)', () => {
    for (const sql of Object.values(SESSION_SQL)) expect(sql).not.toContain(';');
  });

  it('compare times only with now(): no parameter is a time, except auth_time on create', () => {
    for (const [name, sql] of Object.entries(SESSION_SQL)) {
      for (const column of ['validated_at', 'next_check_at', 'expires_at', 'last_seen_at', 'created_at']) {
        // A time column is only ever compared with, or set to, an expression that starts with now().
        for (const m of sql.matchAll(new RegExp(`${column}\\s*(<=|>=|<|>|=)\\s*(\\S+)`, 'g'))) {
          expect(m[2], `${name}: ${m[0]}`).toMatch(/^now\(\)/);
        }
      }
    }
    expect(SESSION_SQL.create).toContain("least(now(), $10) + interval '10 hours'");
  });

  it('claims a check only for an unexpired, non-idle row whose check is due', () => {
    expect(SESSION_SQL.claimCheck).toBe(
      "UPDATE public.sessions SET next_check_at = now() + interval '10 seconds' WHERE id_hash = $1 AND issuer = $2 AND expires_at > " +
        "now() AND next_check_at <= now() AND last_seen_at > now() - interval '30 minutes' " +
        "AND validated_at <= now() - interval '60 seconds' RETURNING refresh_enc",
    );
  });

  it('have the limits of D-1.3-c', () => {
    expect(SESSION_LIMITS).toMatchObject({
      maxLifetime: '10 hours',
      idleAfter: '30 minutes',
      checkAfter: '60 seconds',
      serveWithoutCheckFor: '70 seconds',
      claimFor: '10 seconds',
      touchEvery: '1 minute',
      purgeEveryMs: 600000,
    });
  });
});

describe('the functions', () => {
  it('createSession sends the values, the claims as JSON and auth_time as given, and answers the Max-Age', async () => {
    const expiresAt = new Date('2026-12-05T20:00:00Z');
    const { db, calls } = fakeDb({ rows: [{ expires_at: expiresAt, max_age: 35999 }], rowCount: 1 });
    const authTime = new Date('2026-12-05T10:00:00Z');
    const created = await createSession(db, {
      idHash: ID,
      userSub: 'made-up-sub',
      idpSid: null,
      username: 'made-up-user',
      displayName: 'Made Up',
      email: 'made-up@example.invalid',
      claims: { roles: ['viewer'] },
      csrfToken: 'c'.repeat(43),
      refreshEnc: Buffer.from([1, 2, 3]),
      authTime,
      issuer: ISS,
    });
    expect(calls).toEqual([
      {
        text: SESSION_SQL.create,
        values: [
          ID,
          'made-up-sub',
          null,
          'made-up-user',
          'Made Up',
          'made-up@example.invalid',
          '{"roles":["viewer"]}',
          'c'.repeat(43),
          Buffer.from([1, 2, 3]),
          authTime,
          ISS,
        ],
      },
    ]);
    expect(created).toEqual({ expiresAt, maxAgeSeconds: 35999 });
  });

  it('createSession returns expires_at and the Max-Age, both from the database (package 1 G1 note 5)', async () => {
    expect(SESSION_SQL.create).toMatch(
      / RETURNING expires_at, greatest\(0, floor\(extract\(epoch from \(expires_at - now\(\)\)\)\)\)::integer AS max_age$/,
    );
    const { db } = fakeDb({ rows: [], rowCount: 0 });
    await expect(
      createSession(db, {
        idHash: ID,
        userSub: 's',
        idpSid: null,
        username: 'u',
        displayName: '',
        email: '',
        claims: {},
        csrfToken: 'c'.repeat(43),
        refreshEnc: Buffer.from([1]),
        authTime: new Date(),
        issuer: ISS,
      }),
    ).rejects.toThrow('creating a session returned no row');
  });

  it('lockUser takes the transaction-level advisory lock of the user, keyed on sub in its own namespace', async () => {
    expect(SESSION_SQL.lockUser).toBe(`SELECT pg_advisory_xact_lock(${USER_LOCK_NAMESPACE}, hashtext($1))`);
    expect(USER_LOCK_NAMESPACE).toBe(Buffer.from('sess', 'ascii').readInt32BE(0));
    const { db, calls } = fakeDb({ rows: [{}], rowCount: 1 });
    await lockUser(db, 'made-up-sub');
    expect(calls).toEqual([{ text: SESSION_SQL.lockUser, values: ['made-up-sub'] }]);
  });

  it('loadSession answers null ("none") when no row comes back', async () => {
    const { db, calls } = fakeDb({ rows: [] });
    expect(await loadSession(db, ID, ISS)).toBeNull();
    expect(calls).toEqual([{ text: SESSION_SQL.load, values: [ID, ISS] }]);
  });

  it('loadSession maps the row and its state', async () => {
    const { db } = fakeDb({
      rows: [
        {
          id_hash: ID,
          user_sub: 's',
          idp_sid: 'sid',
          username: 'u',
          display_name: 'd',
          email: 'e',
          claims: { a: 1 },
          csrf_token: 't',
          refresh_enc: Buffer.from([9]),
          view_as: { role: 'viewer', groups: [], country: null },
          state: 'due',
          touch_due: true,
        },
      ],
    });
    expect(await loadSession(db, ID, ISS)).toEqual({
      row: {
        idHash: ID,
        userSub: 's',
        idpSid: 'sid',
        username: 'u',
        displayName: 'd',
        email: 'e',
        claims: { a: 1 },
        csrfToken: 't',
        refreshEnc: Buffer.from([9]),
        // The stored view-as context as stored (plan 1.4 package 8); identityFor validates it at every request.
        viewAs: { role: 'viewer', groups: [], country: null },
      },
      state: 'due',
      touchDue: true,
    });
  });

  it('claimCheck answers the sealed refresh token to the winner and null to a loser', async () => {
    expect(await claimCheck(fakeDb({ rows: [{ refresh_enc: Buffer.from([7]) }], rowCount: 1 }).db, ID, ISS)).toEqual(
      Buffer.from([7]),
    );
    expect(await claimCheck(fakeDb({ rows: [], rowCount: 0 }).db, ID, ISS)).toBeNull();
  });

  it('recordCheck, touchSession and deleteSession say whether a row was changed', async () => {
    const won = fakeDb({ rows: [{ view_as_ended: false }], rowCount: 1 });
    const rec = {
      refreshEnc: Buffer.from([5]),
      claims: { roles: [] },
      username: 'u',
      displayName: 'D',
      email: 'e@x',
      realRoleIsAdmin: false,
    };
    expect(await recordCheck(won.db, ID, rec, ISS)).toEqual({ recorded: true, viewAsEnded: false });
    expect(won.calls[0]).toEqual({
      text: SESSION_SQL.recordCheck,
      values: [ID, Buffer.from([5]), '{"roles":[]}', 'u', 'D', 'e@x', ISS, false],
    });
    expect(SESSION_SQL.recordCheck).toContain('username = $4, display_name = $5, email = $6, view_as = CASE');
    expect(await recordCheck(fakeDb({ rows: [], rowCount: 0 }).db, ID, rec, ISS)).toEqual({
      recorded: false,
      viewAsEnded: false,
    });
    expect(await touchSession(fakeDb({ rowCount: 1 }).db, ID, ISS)).toBe(true);
    expect(await touchSession(fakeDb({ rowCount: 0 }).db, ID, ISS)).toBe(false);
    const one = { user_sub: 'made-up-sub', username: 'u', had_view_as: false };
    expect(await deleteSession(fakeDb({ rows: [one], rowCount: 1 }).db, ID)).toEqual({
      userSub: 'made-up-sub',
      username: 'u',
      hadViewAs: false,
    });
    expect(await deleteSession(fakeDb({ rows: [], rowCount: null }).db, ID)).toBeNull();
  });

  it('recordCheck reports a view-as context it ended only when the statement says so (plan 1.4 package 8)', async () => {
    const rec = {
      refreshEnc: Buffer.from([5]),
      claims: { roles: ['admin'] },
      username: 'u',
      displayName: 'D',
      email: 'e@x',
      realRoleIsAdmin: true,
    };
    const kept = fakeDb({ rows: [{ view_as_ended: false }], rowCount: 1 });
    expect(await recordCheck(kept.db, ID, rec, ISS)).toEqual({ recorded: true, viewAsEnded: false });
    expect(kept.calls[0]?.values?.at(-1)).toBe(true);
    const ended = fakeDb({ rows: [{ view_as_ended: true }], rowCount: 1 });
    expect(await recordCheck(ended.db, ID, { ...rec, realRoleIsAdmin: false }, ISS)).toEqual({
      recorded: true,
      viewAsEnded: true,
    });
    // The statement reads the old value under the row's lock and clears it only when the real role is not admin.
    expect(SESSION_SQL.recordCheck).toContain('FOR UPDATE');
    expect(SESSION_SQL.recordCheck).toContain('view_as = CASE WHEN $8::boolean THEN s.view_as ELSE NULL END');
    expect(SESSION_SQL.recordCheck).toContain(
      'RETURNING (old.view_as IS NOT NULL AND NOT $8::boolean) AS view_as_ended',
    );
    // A deleted row that held a context says so.
    const held = { user_sub: 'made-up-sub', username: 'u', had_view_as: true };
    expect((await deleteSession(fakeDb({ rows: [held], rowCount: 1 }).db, ID))?.hadViewAs).toBe(true);
  });

  it('deleteUserSessions answers how many went; takeUserSessions returns their sealed tokens', async () => {
    const byUser = fakeDb({ rowCount: 3 });
    expect(await deleteUserSessions(byUser.db, 'made-up-sub', ISS)).toBe(3);
    expect(byUser.calls[0]).toEqual({ text: SESSION_SQL.deleteByUser, values: ['made-up-sub', ISS] });
    const taken = fakeDb({
      rows: [
        { id_hash: ID, refresh_enc: Buffer.from([1, 2]), user_sub: 'made-up-sub', username: 'u', had_view_as: true },
      ],
      rowCount: 1,
    });
    expect(await takeUserSessions(taken.db, 'made-up-sub', ISS)).toEqual([
      { idHash: ID, refreshEnc: Buffer.from([1, 2]), userSub: 'made-up-sub', username: 'u', hadViewAs: true },
    ]);
    expect(taken.calls[0]).toEqual({ text: SESSION_SQL.deleteByUser, values: ['made-up-sub', ISS] });
    const purge = fakeDb({
      rows: [
        { user_sub: 'made-up-a', username: 'a', had_view_as: false },
        { user_sub: 'made-up-b', username: 'b', had_view_as: true },
      ],
      rowCount: 2,
    });
    expect(await purgeExpiredSessions(purge.db)).toEqual({
      count: 2,
      viewAsEnded: [{ userSub: 'made-up-b', username: 'b', hadViewAs: true }],
    });
    expect(purge.calls[0]?.text).toBe(SESSION_SQL.purgeExpired);
    expect(SESSION_SQL.purgeExpired).toContain("last_seen_at <= now() - interval '30 minutes'");
  });

  it('takePlainSignOutSessions targets the current hash and non-null same-sid pre-cut-off replacements', async () => {
    const db = fakeDb({
      rows: [
        { id_hash: ID, refresh_enc: Buffer.from([1, 2]), user_sub: 'made-up-sub', username: 'u', had_view_as: false },
      ],
      rowCount: 1,
    });
    expect(await takePlainSignOutSessions(db.db, ID, 'made-up-sub', 'made-up-sid', ISS)).toEqual([
      { idHash: ID, refreshEnc: Buffer.from([1, 2]), userSub: 'made-up-sub', username: 'u', hadViewAs: false },
    ]);
    expect(db.calls[0]).toEqual({
      text: SESSION_SQL.deleteForPlainSignOut,
      values: [ID, 'made-up-sub', 'made-up-sid', ISS],
    });
    expect(SESSION_SQL.deleteForPlainSignOut).toContain('$3::text IS NOT NULL AND idp_sid = $3 AND auth_time <=');
    expect(SESSION_SQL.deleteForPlainSignOut).toContain('RETURNING id_hash, refresh_enc');
  });

  it('reads and upserts the whole-second latest sign-out cut-off by sub', async () => {
    const read = fakeDb({ rows: [{ at: '1780000000' }] });
    expect(await readSignOutCutoff(read.db, 'made-up-sub')).toBe(1780000000);
    expect(read.calls[0]).toEqual({ text: SESSION_SQL.readSignOutCutoff, values: ['made-up-sub'] });
    expect(await readSignOutCutoff(fakeDb({ rows: [] }).db, 'made-up-sub')).toBeNull();
    const upsert = fakeDb({ rowCount: 1 });
    await upsertSignOutCutoff(upsert.db, 'made-up-sub');
    expect(upsert.calls[0]).toEqual({ text: SESSION_SQL.upsertSignOutCutoff, values: ['made-up-sub'] });
    expect(SESSION_SQL.upsertSignOutCutoff).toContain('ON CONFLICT (user_sub) DO UPDATE SET at = now()');
  });
});

describe('the housekeeping', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('purges once at start and then every 10 minutes, until stopped', async () => {
    vi.useFakeTimers();
    const { db, calls } = fakeDb({ rowCount: 0 });
    const stop = startSessionPurge(db, () => undefined);
    expect(calls.length).toBe(1);
    await vi.advanceTimersByTimeAsync(10 * 60 * 1000 - 1);
    expect(calls.length).toBe(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(calls.length).toBe(2);
    await vi.advanceTimersByTimeAsync(20 * 60 * 1000);
    expect(calls.length).toBe(4);
    stop();
    await vi.advanceTimersByTimeAsync(60 * 60 * 1000);
    expect(calls.length).toBe(4);
    expect(calls.every((c) => c.text === SESSION_SQL.purgeExpired)).toBe(true);
  });

  it('deletes idle and expired rows and nothing else as the clock moves', async () => {
    vi.useFakeTimers();
    vi.setSystemTime('2026-12-09T20:00:00Z');
    const rows = new Map([
      ['expired', { lastSeenAt: Date.now(), expiresAt: Date.now() - 1 }],
      ['idle', { lastSeenAt: Date.now() - 31 * 60_000, expiresAt: Date.now() + 60_000_000 }],
      ['active', { lastSeenAt: Date.now() - 29 * 60_000, expiresAt: Date.now() + 60_000_000 }],
    ]);
    const db = {
      query: (text: string) => {
        expect(text).toBe(SESSION_SQL.purgeExpired);
        const now = Date.now();
        for (const [key, row] of rows) {
          if (row.expiresAt <= now || row.lastSeenAt <= now - 30 * 60_000) rows.delete(key);
        }
        return Promise.resolve({ rows: [], rowCount: 0 });
      },
    } as unknown as Queryable;
    const stop = startSessionPurge(db, () => undefined);
    await vi.advanceTimersByTimeAsync(0);
    expect([...rows.keys()]).toEqual(['active']);
    vi.setSystemTime(Date.now() + 2 * 60_000);
    rows.set('fresh', { lastSeenAt: Date.now(), expiresAt: Date.now() + 60_000_000 });
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect([...rows.keys()]).toEqual(['fresh']);
    rows.get('fresh')!.expiresAt = Date.now() - 1;
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(rows.size).toBe(0);
    stop();
  });

  it('the writer of the expired record: called once per purged row that held a view-as context (plan 1.4 package 8)', async () => {
    vi.useFakeTimers();
    const { db } = fakeDb({
      rows: [
        { user_sub: 'made-up-a', username: 'a', had_view_as: true },
        { user_sub: 'made-up-b', username: 'b', had_view_as: false },
        { user_sub: 'made-up-c', username: 'c', had_view_as: true },
      ],
      rowCount: 3,
    });
    const audit = new RecordingAudit();
    // The writer src/server.ts gives the purge.
    const stop = startSessionPurge(db, () => undefined, viewAsEndRecorder(audit, 'expired'));
    await vi.advanceTimersByTimeAsync(0);
    stop();
    expect(audit.short()).toEqual([
      'view-as.stop made-up-a a - {"reason":"expired"}',
      'view-as.stop made-up-c c - {"reason":"expired"}',
    ]);
  });

  it('logs a failure by its code only, never the message, and keeps running', async () => {
    vi.useFakeTimers();
    const err = Object.assign(new Error('made-up message postgres://bi_app:made-up-password@db/bi_app'), {
      code: '42P01',
    });
    const lines: string[] = [];
    const { db, calls } = fakeDb(err);
    const stop = startSessionPurge(db, (l) => lines.push(l));
    await vi.advanceTimersByTimeAsync(10 * 60 * 1000);
    stop();
    expect(calls.length).toBe(2);
    expect(lines).toEqual(['session purge failed: 42P01', 'session purge failed: 42P01']);
  });

  it('failureCode: a SQLSTATE or system code, else "unknown"', () => {
    expect(failureCode({ code: 'ECONNREFUSED' })).toBe('ECONNREFUSED');
    expect(failureCode({ code: '57P01' })).toBe('57P01');
    expect(failureCode(new Error('no code'))).toBe('unknown');
    expect(failureCode({ code: 'a message with spaces' })).toBe('unknown');
    expect(failureCode('text')).toBe('unknown');
    expect(failureCode(null)).toBe('unknown');
  });
});
