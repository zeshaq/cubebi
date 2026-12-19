// A stand-in session store with the semantics of src/sessionStore.ts's SQL (which scripts/test-migrations.sh runs on
// Postgres), on a clock the test controls, and a clock whose sleeps the test moves forward.
import type { Clock, SessionStoreApi } from '../../src/session.js';
import {
  AuthTimeBeforeCutoff,
  type CheckOutcome,
  type CheckRecord,
  type CreatedSession,
  type EndedRow,
  type LoadedSession,
  type NewSession,
  type SessionRow,
  type SignedOutSession,
} from '../../src/sessionStore.js';

/** A clock whose time moves only when the test says; sleeps resolve when it passes their time. */
export class FakeClock implements Clock {
  t = 1_800_000_000_000;
  #timers: { at: number; resolve: () => void }[] = [];

  now(): number {
    return this.t;
  }

  sleep(ms: number): Promise<void> {
    return new Promise((resolve) => this.#timers.push({ at: this.t + Math.max(0, ms), resolve }));
  }

  /** Moves the time forward by ms, resolving each sleep at its own time, and lets the promises run between. */
  async advance(ms: number): Promise<void> {
    const target = this.t + ms;
    for (;;) {
      await settle();
      this.#timers.sort((a, b) => a.at - b.at);
      const next = this.#timers[0];
      if (!next || next.at > target) break;
      this.#timers.shift();
      this.t = Math.max(this.t, next.at);
      next.resolve();
    }
    this.t = target;
    await settle();
  }

  /** Moves the time forward in steps until the promise settles or maxMs have passed; answers whether it settled. */
  async runUntil(p: Promise<unknown>, maxMs: number, stepMs = 50): Promise<boolean> {
    let done = false;
    void p.then(
      () => (done = true),
      () => (done = true),
    );
    for (let spent = 0; spent <= maxMs && !done; spent += stepMs) await this.advance(stepMs);
    await settle();
    return done;
  }
}

/** Lets pending promise callbacks and I/O run. */
export async function settle(): Promise<void> {
  for (let i = 0; i < 10; i++) await new Promise((r) => setImmediate(r));
}

interface Stored {
  row: SessionRow;
  authTime: number;
  createdAt: number;
  lastSeenAt: number;
  validatedAt: number;
  nextCheckAt: number;
  expiresAt: number;
}

/** A deleted row's person, and whether it held a view-as context (as the store's statements return it). */
const ended = (row: SessionRow): EndedRow => ({
  userSub: row.userSub,
  username: row.username,
  hadViewAs: row.viewAs !== null && row.viewAs !== undefined,
});

/** A pg-like error with a SQLSTATE code and a message that must never be shown or logged. */
export function dbError(): Error {
  return Object.assign(new Error('made-up failure postgres://bi_app:made-up-password@db:5432/bi_app'), {
    code: '57P01',
  });
}

export class MemoryStore implements SessionStoreApi {
  rows = new Map<string, Stored>();
  /** The calls made, by name, in order. */
  calls: string[] = [];
  /** Every statement fails while set (a database restart). */
  failing = false;
  /** The locks taken by createExclusive, in order (the user's sub). */
  locks: string[] = [];
  /** Whole-second latest sign-out cut-offs, keyed by sub. */
  cutoffs = new Map<string, number>();
  /** The persons of rows createExclusive deleted while they held a view-as context (plan 1.4 package 8). */
  replacedViewAs: EndedRow[] = [];

  constructor(readonly clock: Clock) {}

  #go(name: string): void {
    this.calls.push(name);
    if (this.failing) throw dbError();
  }

  get(idHash: Buffer): Stored | undefined {
    return this.rows.get(idHash.toString('hex'));
  }

  /** Sets the session's last check back by seconds (validated_at and next_check_at together, rule 12). */
  checkedAgo(idHash: Buffer, seconds: number): void {
    const s = this.get(idHash);
    if (!s) throw new Error('no such session');
    s.validatedAt = this.clock.now() - seconds * 1000;
    s.nextCheckAt = s.validatedAt + 60_000;
  }

  load(idHash: Buffer): Promise<LoadedSession | null> {
    return Promise.resolve().then(() => {
      this.#go('load');
      const s = this.get(idHash);
      const now = this.clock.now();
      if (!s || s.expiresAt <= now || s.lastSeenAt <= now - 30 * 60_000) return null;
      const age = now - s.validatedAt;
      const state = age <= 60_000 ? 'fresh' : age <= 70_000 ? 'due' : 'overdue';
      return { row: { ...s.row }, state, touchDue: s.lastSeenAt <= now - 60_000 };
    });
  }

  touch(idHash: Buffer): Promise<boolean> {
    return Promise.resolve().then(() => {
      this.#go('touch');
      const s = this.get(idHash);
      const now = this.clock.now();
      if (!s || s.expiresAt <= now || s.lastSeenAt <= now - 30 * 60_000 || s.lastSeenAt > now - 60_000) return false;
      s.lastSeenAt = now;
      return true;
    });
  }

  claimCheck(idHash: Buffer): Promise<Buffer | null> {
    return Promise.resolve().then(() => {
      this.#go('claimCheck');
      const s = this.get(idHash);
      const now = this.clock.now();
      if (
        !s ||
        s.expiresAt <= now ||
        s.lastSeenAt <= now - 30 * 60_000 ||
        s.nextCheckAt > now ||
        s.validatedAt > now - 60_000
      )
        return null;
      s.nextCheckAt = now + 10_000;
      return s.row.refreshEnc;
    });
  }

  recordCheck(idHash: Buffer, r: CheckRecord): Promise<CheckOutcome> {
    return Promise.resolve().then(() => {
      this.#go('recordCheck');
      const s = this.get(idHash);
      const now = this.clock.now();
      if (!s || s.expiresAt <= now || s.lastSeenAt <= now - 30 * 60_000) return { recorded: false, viewAsEnded: false };
      s.validatedAt = now;
      s.nextCheckAt = now + 60_000;
      const held = s.row.viewAs !== null && s.row.viewAs !== undefined;
      s.row = {
        ...s.row,
        refreshEnc: r.refreshEnc,
        claims: r.claims,
        username: r.username,
        displayName: r.displayName,
        email: r.email,
        viewAs: r.realRoleIsAdmin ? (s.row.viewAs ?? null) : null,
      };
      return { recorded: true, viewAsEnded: held && !r.realRoleIsAdmin };
    });
  }

  deleteOne(idHash: Buffer): Promise<EndedRow | null> {
    return Promise.resolve().then(() => {
      this.#go('deleteOne');
      const s = this.get(idHash);
      if (!s) return null;
      this.rows.delete(idHash.toString('hex'));
      return ended(s.row);
    });
  }

  signOut(idHash: Buffer, userSub: string, idpSid: string | null): Promise<SignedOutSession[]> {
    return Promise.resolve().then(() => {
      this.#go('signOut');
      this.locks.push(userSub);
      const cutOff = Math.floor(this.clock.now() / 1000);
      this.cutoffs.set(userSub, cutOff);
      const deleted: SignedOutSession[] = [];
      for (const [key, stored] of this.rows) {
        const sameBrowserReplacement =
          idpSid !== null && stored.row.idpSid === idpSid && stored.authTime <= cutOff * 1000;
        if (stored.row.userSub !== userSub || (key !== idHash.toString('hex') && !sameBrowserReplacement)) continue;
        deleted.push({ idHash: stored.row.idHash, refreshEnc: stored.row.refreshEnc, ...ended(stored.row) });
        this.rows.delete(key);
      }
      return deleted;
    });
  }

  createExclusive(n: Omit<NewSession, 'issuer'>, replaced: Buffer | null): Promise<CreatedSession> {
    return Promise.resolve().then(() => {
      this.#go('createExclusive');
      this.locks.push(n.userSub);
      const cutOff = this.cutoffs.get(n.userSub);
      const authTime = Math.floor(n.authTime.getTime() / 1000);
      if (cutOff !== undefined && !(authTime > cutOff)) throw new AuthTimeBeforeCutoff(cutOff);
      if (replaced) {
        const gone = this.get(replaced);
        if (gone && gone.row.viewAs !== null && gone.row.viewAs !== undefined)
          this.replacedViewAs.push(ended(gone.row));
        this.rows.delete(replaced.toString('hex'));
      }
      const now = this.clock.now();
      const key = n.idHash.toString('hex');
      if (this.rows.has(key)) throw Object.assign(new Error('duplicate key'), { code: '23505' });
      const expiresAt = Math.min(now, n.authTime.getTime()) + 10 * 3600 * 1000;
      this.rows.set(key, {
        row: {
          idHash: n.idHash,
          userSub: n.userSub,
          idpSid: n.idpSid,
          username: n.username,
          displayName: n.displayName,
          email: n.email,
          claims: n.claims,
          csrfToken: n.csrfToken,
          refreshEnc: n.refreshEnc,
          viewAs: null,
        },
        authTime: n.authTime.getTime(),
        createdAt: now,
        lastSeenAt: now,
        validatedAt: now,
        nextCheckAt: now + 60_000,
        expiresAt,
      });
      return { expiresAt: new Date(expiresAt), maxAgeSeconds: Math.max(0, Math.floor((expiresAt - now) / 1000)) };
    });
  }

  signOutEverywhere(userSub: string): Promise<SignedOutSession[]> {
    return Promise.resolve().then(() => {
      this.#go('signOutEverywhere');
      this.locks.push(userSub);
      this.cutoffs.set(userSub, Math.floor(this.clock.now() / 1000));
      const deleted: SignedOutSession[] = [];
      for (const [key, stored] of this.rows) {
        if (stored.row.userSub !== userSub) continue;
        deleted.push({ idHash: stored.row.idHash, refreshEnc: stored.row.refreshEnc, ...ended(stored.row) });
        this.rows.delete(key);
      }
      return deleted;
    });
  }
}
