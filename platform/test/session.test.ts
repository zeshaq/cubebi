// The session middleware's check (src/session.ts; plan 1.3 package 2 step 7 and its acceptance list "the check" and
// "the check after a pause"), on a stand-in store with SQL's semantics and a clock the test moves.
import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { auditLog, type AuditLog } from '../src/audit.js';
import { isAllowedAuthLine } from '../src/authLog.js';
import { newToken, sessionIdHash } from '../src/cookies.js';
import { Oidc, type Tokens } from '../src/oidc.js';
import { Sealer } from '../src/seal.js';
import { CHECK_LIMITS, SessionChecker, type Refresher, type Resolution } from '../src/session.js';
import { failingPool, RecordingAudit } from './helpers/audit.js';
import { ADDRESSES, ALICE, CLIENT_SECRET, FakeKeycloak, jsonAnswer, Q8_BODIES } from './helpers/keycloak.js';
import { FakeClock, MemoryStore, settle } from './helpers/memory.js';

// A made-up key for this file only.
const sealer = new Sealer(randomBytes(32));

const tokens = (sub = ALICE.sub, refreshToken: string | null = 'made-up-refresh-next'): Tokens => ({
  claims: {
    sub,
    sid: 'made-up-sid',
    authTime: null,
    username: 'made-up-alice-renamed',
    displayName: 'Alice Renamed',
    email: 'alice2@example.invalid',
    groups: [],
    roles: ['viewer'],
    country: 'France',
  },
  refreshToken,
});

/** A refresher the test controls: each call answers what answer() gives, and is counted. */
class TestRefresher implements Refresher {
  calls: string[] = [];
  answer: (token: string) => Promise<Tokens> = () => Promise.resolve(tokens());
  refresh(token: string): Promise<Tokens> {
    this.calls.push(token);
    return this.answer(token);
  }
}

interface Setup {
  audit: RecordingAudit;
  clock: FakeClock;
  store: MemoryStore;
  refresher: TestRefresher;
  checker: SessionChecker;
  lines: string[];
  cookie: string;
  idHash: Buffer;
}

async function setup(
  refresher: Refresher = new TestRefresher(),
  audit?: Pick<AuditLog, 'after'>,
  lines: string[] = [],
): Promise<Setup> {
  const clock = new FakeClock();
  const store = new MemoryStore(clock);
  const recording = new RecordingAudit();
  const checker = new SessionChecker({
    store,
    sealer,
    oidc: refresher,
    clock,
    log: (l) => lines.push(l),
    audit: audit ?? recording,
  });
  const cookie = newToken();
  const idHash = sessionIdHash(cookie);
  await store.createExclusive(
    {
      idHash,
      userSub: ALICE.sub,
      idpSid: 'made-up-sid',
      username: 'made-up-alice',
      displayName: 'Alice Madeup',
      email: 'alice@example.invalid',
      claims: { groups: ['finance'], roles: ['viewer'], country: 'France' },
      csrfToken: newToken(),
      refreshEnc: sealer.seal('refresh-token', Buffer.from('made-up-refresh-first'), idHash),
      authTime: new Date(clock.now() - 60_000),
    },
    null,
  );
  store.calls = [];
  return { audit: recording, clock, store, refresher: refresher as TestRefresher, checker, lines, cookie, idHash };
}

const kinds = (rs: Resolution[]): string[] => rs.map((r) => r.kind);

describe('the states', () => {
  it('fresh: served, nothing claimed, Keycloak not asked', async () => {
    const s = await setup();
    expect((await s.checker.resolve(s.cookie)).kind).toBe('session');
    expect(s.store.calls).toEqual(['load']);
    expect(s.refresher.calls).toEqual([]);
  });

  it('none: no row, or an expired one: 401 (kind none)', async () => {
    const s = await setup();
    expect((await s.checker.resolve(newToken())).kind).toBe('none');
    const row = s.store.get(s.idHash);
    if (row) row.expiresAt = s.clock.now() - 1;
    expect((await s.checker.resolve(s.cookie)).kind).toBe('none');
  });

  it('due (61 s): the winner checks and is served with the new claims and names; the loser is served at once', async () => {
    const s = await setup();
    s.store.checkedAgo(s.idHash, 61);
    let release!: () => void;
    s.refresher.answer = () => new Promise((r) => (release = () => r(tokens())));
    const first = s.checker.resolve(s.cookie);
    await settle();
    const second = await s.checker.resolve(s.cookie);
    expect(second.kind).toBe('session');
    release();
    const r = await first;
    expect(r.kind).toBe('session');
    if (r.kind === 'session') {
      expect(r.row.username).toBe('made-up-alice-renamed');
      expect(r.row.claims).toEqual({ groups: [], roles: ['viewer'], country: 'France' });
    }
    expect(s.refresher.calls).toEqual(['made-up-refresh-first']);
    expect(s.lines).toEqual(['session check ok']);
    // The new refresh token is stored sealed, bound to the row.
    const enc = s.store.get(s.idHash)?.row.refreshEnc ?? Buffer.alloc(0);
    expect(sealer.open('refresh-token', enc, s.idHash)?.toString()).toBe('made-up-refresh-next');
  });

  it('due: a check that fails while the last check is still inside 70 s serves the request', async () => {
    const s = await setup();
    s.store.checkedAgo(s.idHash, 62);
    s.refresher.answer = () => Promise.reject(new TypeError('fetch failed'));
    expect((await s.checker.resolve(s.cookie)).kind).toBe('session');
    expect(s.lines).toEqual(['session check failed: unreachable']);
  });

  it('a refresh answer without a new refresh token keeps the old one', async () => {
    const s = await setup();
    s.store.checkedAgo(s.idHash, 80);
    s.refresher.answer = () => Promise.resolve(tokens(ALICE.sub, null));
    expect((await s.checker.resolve(s.cookie)).kind).toBe('session');
    const enc = s.store.get(s.idHash)?.row.refreshEnc ?? Buffer.alloc(0);
    expect(sealer.open('refresh-token', enc, s.idHash)?.toString()).toBe('made-up-refresh-first');
  });
});

describe('the check after a pause, Keycloak healthy (pass 2 B1)', () => {
  it('eight parallel requests five minutes after the last check: all eight served, exactly one check', async () => {
    const s = await setup();
    s.store.checkedAgo(s.idHash, 300);
    s.refresher.answer = () => s.clock.sleep(200).then(() => tokens());
    const all = Promise.all(Array.from({ length: 8 }, () => s.checker.resolve(s.cookie)));
    expect(await s.clock.runUntil(all, 2000, 50)).toBe(true);
    expect(kinds(await all)).toEqual(Array(8).fill('session'));
    expect(s.refresher.calls.length).toBe(1);
    expect(s.lines).toEqual(['session check ok']);
  });
});

describe('the answers that end a session (Q8, Q9), through the library and a stand-in token endpoint', () => {
  it.each(Object.entries(Q8_BODIES))(
    '%s: invalid_grant ends the session (401, row gone), whatever the description',
    async (_name, body) => {
      const kc = new FakeKeycloak();
      kc.onRefresh = () => jsonAnswer(400, body);
      const s = await setup(new Oidc(ADDRESSES, CLIENT_SECRET, { fetch: kc.fetch }));
      s.store.checkedAgo(s.idHash, 61);
      expect((await s.checker.resolve(s.cookie)).kind).toBe('none');
      expect(s.store.get(s.idHash)).toBeUndefined();
      expect(s.lines).toEqual(['session check ended: invalid_grant']);
      expect(s.audit.short()).toEqual([`session-ended ${ALICE.sub} made-up-alice - {"reason":"invalid_grant"}`]);
    },
  );

  it('another error (invalid_client) answers 503 and keeps the row; the next attempt waits for next_check_at', async () => {
    const kc = new FakeKeycloak();
    kc.onRefresh = () => jsonAnswer(401, { error: 'invalid_client', error_description: 'made-up' });
    const s = await setup(new Oidc(ADDRESSES, CLIENT_SECRET, { fetch: kc.fetch }));
    s.store.checkedAgo(s.idHash, 75);
    const r = s.checker.resolve(s.cookie);
    expect(await s.clock.runUntil(r, 8000)).toBe(true);
    expect((await r).kind).toBe('unavailable');
    expect(s.store.get(s.idHash)).toBeDefined();
    expect(s.lines).toEqual(['session check failed: invalid_client']);
    expect(kc.requests.filter((q) => q.form.get('grant_type') === 'refresh_token').length).toBe(1);
  });

  it('a refreshed ID token with another sub ends the session (the platform compares sub itself, Q1)', async () => {
    const s = await setup();
    s.store.checkedAgo(s.idHash, 61);
    s.refresher.answer = () => Promise.resolve(tokens('made-up-other-sub'));
    expect((await s.checker.resolve(s.cookie)).kind).toBe('none');
    expect(s.store.get(s.idHash)).toBeUndefined();
    expect(s.lines).toEqual(['session check ended: sub_changed']);
    expect(s.audit.short()).toEqual([`session-ended ${ALICE.sub} made-up-alice - {"reason":"sub_changed"}`]);
  });

  it('a refresh answer without an ID token ends the session', async () => {
    const s = await setup();
    s.store.checkedAgo(s.idHash, 61);
    s.refresher.answer = () => Promise.resolve({ claims: null, refreshToken: 'made-up' });
    expect((await s.checker.resolve(s.cookie)).kind).toBe('none');
    expect(s.store.get(s.idHash)).toBeUndefined();
    expect(s.lines).toEqual(['session check ended: no_id_token']);
    expect(s.audit.short()).toEqual([`session-ended ${ALICE.sub} made-up-alice - {"reason":"no_id_token"}`]);
  });

  it('a stored refresh token that does not open ends the session without asking Keycloak', async () => {
    const s = await setup();
    const row = s.store.get(s.idHash);
    if (row) row.row.refreshEnc = Buffer.concat([Buffer.from([1]), randomBytes(40)]);
    s.store.checkedAgo(s.idHash, 61);
    expect((await s.checker.resolve(s.cookie)).kind).toBe('none');
    expect(s.refresher.calls).toEqual([]);
    expect(s.lines).toEqual(['session check ended: unreadable']);
    expect(s.audit.short()).toEqual([`session-ended ${ALICE.sub} made-up-alice - {"reason":"unreadable"}`]);
  });
});

describe('the audit record of an ended session (plan 1.7 package 1, rule 3)', () => {
  it('a session kept or failed writes no record; only an end does', async () => {
    const s = await setup();
    s.store.checkedAgo(s.idHash, 61);
    expect((await s.checker.resolve(s.cookie)).kind).toBe('session');
    expect(s.audit.records).toEqual([]);
  });

  it('a failing audit write: the session is still ended (401, row deleted), and the failure is logged by its code only', async () => {
    const lines: string[] = [];
    const s = await setup(
      new TestRefresher(),
      auditLog(failingPool(), (l) => lines.push(l)),
      lines,
    );
    s.store.checkedAgo(s.idHash, 61);
    s.refresher.answer = () => Promise.resolve(tokens('made-up-other-sub'));
    expect((await s.checker.resolve(s.cookie)).kind).toBe('none');
    expect(s.store.get(s.idHash)).toBeUndefined();
    await settle();
    expect(lines).toEqual(['session check ended: sub_changed', 'audit write failed: 57P01']);
    for (const l of lines) expect(isAllowedAuthLine(l)).toBe(true);
  });

  it('a check whose end finds the row already gone (a sign-out during its refresh) writes no record (G1 pass 1 note 1)', async () => {
    const s = await setup();
    s.store.checkedAgo(s.idHash, 61);
    let release!: () => void;
    // The sign-out revokes the refresh token, so the refresh in flight comes back as an end (here: another sub).
    s.refresher.answer = () => new Promise((r) => (release = () => r(tokens('made-up-other-sub'))));
    const r = s.checker.resolve(s.cookie);
    await settle();
    expect(await s.store.deleteOne(s.idHash)).not.toBeNull();
    release();
    expect((await r).kind).toBe('none');
    await settle();
    expect(s.store.calls.filter((c) => c === 'deleteOne')).toHaveLength(2);
    expect(s.lines).toEqual(['session check ended: sub_changed']);
    expect(s.audit.records).toEqual([]);
  });
});

describe('waiting for a check (pass 3 note 4) and the bound while Keycloak hangs', () => {
  it('a waiter without a promise: the check in flight belongs to another process and fails; once next_check_at passes, the waiter claims and checks itself, served within 7 s', async () => {
    const s = await setup();
    s.store.checkedAgo(s.idHash, 90);
    // Another process claimed the check 8 s ago (next_check_at is 2 s ahead) and never records it.
    const row = s.store.get(s.idHash);
    if (row) row.nextCheckAt = s.clock.now() + 2_000;
    const started = s.clock.now();
    const r = s.checker.resolve(s.cookie);
    expect(await s.clock.runUntil(r, CHECK_LIMITS.waitLimitMs, 50)).toBe(true);
    expect((await r).kind).toBe('session');
    expect(s.clock.now() - started).toBeLessThan(CHECK_LIMITS.waitLimitMs);
    expect(s.clock.now() - started).toBeGreaterThanOrEqual(2_000);
    expect(s.refresher.calls.length).toBe(1);
  });

  it('while the token endpoint hangs: nothing is served past 70 s, every waiter answers 503 within 7 s, one call per 10 s', async () => {
    const s = await setup();
    s.refresher.answer = () => new Promise<Tokens>(() => undefined); // never answers
    s.store.checkedAgo(s.idHash, 69);
    const results: { at: number; kind: string }[] = [];
    // Requests every 500 ms for 40 s, each recorded with the age of the last check when it was answered.
    const pending: Promise<void>[] = [];
    for (let i = 0; i < 80; i++) {
      const sentAt = s.clock.now();
      pending.push(
        s.checker.resolve(s.cookie).then((r) => {
          results.push({ at: s.clock.now() - sentAt, kind: r.kind });
          const row = s.store.get(s.idHash);
          const age = row ? s.clock.now() - row.validatedAt : Infinity;
          if (r.kind === 'session') expect(age).toBeLessThanOrEqual(70_000);
        }),
      );
      await s.clock.advance(500);
    }
    await s.clock.runUntil(Promise.all(pending), 10_000);
    await Promise.all(pending);
    expect(results.length).toBe(80);
    // Every answer came within the 7-second wait (plus the 5-second call for the request that ran the check).
    expect(Math.max(...results.map((x) => x.at))).toBeLessThanOrEqual(CHECK_LIMITS.waitLimitMs);
    expect(results.filter((x) => x.kind === 'unavailable').length).toBeGreaterThan(60);
    // 40 s of requests: the token endpoint was called at most once per 10 s (claims hold for 10 s).
    expect(s.refresher.calls.length).toBeLessThanOrEqual(5);
    expect(s.refresher.calls.length).toBeGreaterThanOrEqual(3);
    expect(s.lines.every((l) => l === 'session check failed: timeout')).toBe(true);
  });

  it('a check in flight when sign-out deletes the row answers 401 when its record finds no row (pass 5 note 1)', async () => {
    const s = await setup();
    s.store.checkedAgo(s.idHash, 80);
    let release!: () => void;
    s.refresher.answer = () => new Promise((r) => (release = () => r(tokens())));
    const r = s.checker.resolve(s.cookie);
    await settle();
    await s.store.deleteOne(s.idHash); // the sign-out
    release();
    expect((await r).kind).toBe('none');
    expect(s.lines).toEqual(['session check ended: row_gone']);
  });
});

describe('a failure of the store (gate P pass 7 S3)', () => {
  it('answers store-failed, logged by its code only (never through the last error handler)', async () => {
    const s = await setup();
    s.store.failing = true;
    expect(await s.checker.resolve(s.cookie)).toEqual({ kind: 'store-failed', code: '57P01' });
    expect(s.lines).toEqual(['session store failed: 57P01']);
  });

  it('a failure in the middle of a check too', async () => {
    const s = await setup();
    s.store.checkedAgo(s.idHash, 61);
    s.refresher.answer = () => {
      s.store.failing = true;
      return Promise.resolve(tokens());
    };
    expect((await s.checker.resolve(s.cookie)).kind).toBe('store-failed');
  });
});

describe('the log of the checks', () => {
  it('every line written by the scenarios above matches the allow-list', async () => {
    // A run of every outcome, collected in one place.
    const lines: string[] = [];
    for (const answer of [
      () => Promise.resolve(tokens()),
      () => Promise.resolve(tokens('x')),
      () => Promise.reject(new TypeError('fetch failed http://made-up/?code=made-up-secret')),
      () => Promise.reject(Object.assign(new Error('made-up\nsession check ok'), { name: 'TimeoutError' })),
    ]) {
      const s = await setup();
      s.refresher.answer = answer;
      s.store.checkedAgo(s.idHash, 61);
      await s.checker.resolve(s.cookie);
      lines.push(...s.lines);
    }
    expect(lines.length).toBe(4);
    for (const l of lines) expect(isAllowedAuthLine(l), l).toBe(true);
    expect(lines.join('\n')).not.toContain('made-up-secret');
  });
});
