// The session middleware (plan 1.3, package 2 step 7; ADR 0025): finds the session of a request by its cookie and
// decides, by the age of its last successful check with Keycloak, whether to serve it, check it first, or wait for a
// check in flight. Package 4 mounts it before the body parser and every route, with only the four public pairs below.
//
// The states come from the store (src/sessionStore.ts, decided in SQL with now()):
//   - fresh (checked at most 60 s ago): served;
//   - due (60 to 70 s): the request tries to claim the check; the winner checks before it is served, the others are
//     served at once (their last check is still inside the bound);
//   - overdue (over 70 s, what every session looks like after a pause): the request tries to claim the check; the
//     winner checks; every request that loses waits for the outcome of the check in flight (one in-process promise per
//     session; when there is none, it re-reads the row every 250 ms and, once next_check_at has passed with no fresh
//     check, tries the claim itself). It waits at most 7 seconds (the 5-second call limit and a margin), and no lock
//     is held over the network. Then it is served if the session is now fresh, answered 401 if the row is gone, and
//     503 if no check succeeded in that time;
//   - none (no row, expired, or more than 30 minutes idle): 401.
// The rule (D-1.3-c): a request is never served on a last check more than 70 seconds old without waiting.
//
// The check is a refresh at the internal token endpoint. Success records the new refresh token (sealed), the claims
// and names of the new ID token. The platform compares sub itself (the library does not, Q1): a refreshed ID token
// with another sub, or an answer without an ID token, ends the session. invalid_grant ends it (Q8 and Q9 observed it
// for a disabled user, a deleted user, sessions ended by an administrator, and a replayed code); only the error value
// is read, never its description. Anything else (unreachable, the time limit, a 5xx, another error) keeps the row,
// and the next attempt waits for next_check_at (10 seconds), so a hung Keycloak is called once per session per 10
// seconds. One log line per check, by outcome code only, never an identifier of the session; besides it, a check whose
// new ID token holds a malformed groups claim writes the claim rules' warning, with the subject only (src/oidc.ts; a
// missing claim is written at sign-in only).
//
// A failure of the database answers 503 with a fixed body (never the error's text, never through the last error
// handler), and is logged by its code only.
//
// The audit log (plan 1.7 package 1, ADR 0032): a sign-in's record is written in createExclusive's transaction, so a
// sign-in that cannot be recorded fails as when the store fails; a session ended by a check gets its record after the
// row is deleted (AuditLog.after, which never blocks or changes the answer). This module only calls the AuditLog it is
// given (src/audit.ts), so it imports nothing of that module but its types.
//
// A view-as context (plan 1.4 package 8, task 1.4.6, ADR 0036) that ends without the admin asking gets one view-as.stop
// record with its reason, only when the statement itself reports that it removed one: role-lost (the check's
// recordCheck, when the real role of the new claims is no longer admin; after the fact), session-ended (beside the
// session-ended record of a check that ends the session; after the fact), and replaced (the sign-in transaction's delete
// of the row whose cookie came with the callback; in that transaction, as the sign-in's own record, and for the deleted
// row's person, never the person signing in). A role that comes back does not bring the context back.
import type { NextFunction, Request, RequestHandler, Response } from 'express';
import type pg from 'pg';
import type { AuditLog, SessionEndReason } from './audit.js';
import { writeAuthLog, type AuthLogSink } from './authLog.js';
import { sessionCookieValue, sessionIdHash, type CookieNames } from './cookies.js';
import { classifyCallError, type Tokens } from './oidc.js';
import { roleOfClaims } from './roles.js';
import type { Sealer } from './seal.js';
import {
  AuthTimeBeforeCutoff,
  claimCheck,
  createSession,
  deleteSession,
  failureCode,
  loadSession,
  lockUser,
  readSignOutCutoff,
  recordCheck,
  takePlainSignOutSessions,
  takeUserSessions,
  touchSession,
  upsertSignOutCutoff,
  type CheckOutcome,
  type CheckRecord,
  type CreatedSession,
  type EndedRow,
  type LoadedSession,
  type NewSession,
  type SessionRow,
  type SignedOutSession,
} from './sessionStore.js';

/** The answers of the middleware that are not a session. Fixed bodies: they say nothing about the session. */
export const NOT_SIGNED_IN = { error: 'Not signed in' } as const;
export const SIGN_IN_UNAVAILABLE = { error: 'Sign-in service unavailable' } as const;
export const STORE_UNAVAILABLE = { error: 'Session store unavailable' } as const;

/** The time limits of the check (D-1.3-c), in milliseconds. */
export const CHECK_LIMITS = {
  /** A call to Keycloak is given up after this long (the library's own limit is the same, src/oidc.ts). */
  callLimitMs: 5_000,
  /** A request waits at most this long for a check (the call limit and a margin). */
  waitLimitMs: 7_000,
  /** A waiter without an in-process promise re-reads the row this often. */
  pollMs: 250,
} as const;

/** The clock of the waits (injected in the unit tests). Times compared with a session's are the database's. */
export interface Clock {
  /** Milliseconds since the epoch. */
  now(): number;
  /** Resolves after ms milliseconds. */
  sleep(ms: number): Promise<void>;
}

export const realClock: Clock = {
  now: () => Date.now(),
  sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
};

/** The statements the sign-in routes and the middleware use (src/sessionStore.ts on a pool; a stand-in in tests). */
export interface SessionStoreApi {
  load(idHash: Buffer): Promise<LoadedSession | null>;
  touch(idHash: Buffer): Promise<boolean>;
  claimCheck(idHash: Buffer): Promise<Buffer | null>;
  /** Records a check; says whether it recorded and whether it ended a view-as context (plan 1.4 package 8). */
  recordCheck(idHash: Buffer, record: CheckRecord): Promise<CheckOutcome>;
  /** Deletes one row: its person and whether it held a view-as context, or null when there was none. */
  deleteOne(idHash: Buffer): Promise<EndedRow | null>;
  /** Records a cut-off and returns this browser's current and same-sid pre-cut-off replacement tokens and persons. */
  signOut(idHash: Buffer, userSub: string, idpSid: string | null): Promise<SignedOutSession[]>;
  /**
   * Creates a session in one transaction that holds the advisory lock of its user (step 6), first deleting the row
   * of the session cookie that came with the callback, if any (no fixation), and writes its sign-in audit record in the
   * same transaction (plan 1.7 package 1); and, when the deleted row held a view-as context, its view-as.stop record
   * with the reason replaced, for that row's person (plan 1.4 package 8).
   */
  createExclusive(session: Omit<NewSession, 'issuer'>, replaced: Buffer | null): Promise<CreatedSession>;
  /** Records the cut-off and deletes all of the user's rows under the same advisory lock used by createExclusive. */
  signOutEverywhere(userSub: string): Promise<SignedOutSession[]>;
}

/**
 * The store on the bi_app pool, for one issuer (the configured one, plan 1.4 package 4): every session it creates carries
 * it, and every statement that reads or changes rows for use takes it (src/sessionStore.ts), so a session of another
 * issuer is "none" here. The transaction of createExclusive holds a client checked out of the pool; while it
 * is checked out the pool's own listener is off, so a lost connection there (while waiting for the user's lock, or
 * between BEGIN and COMMIT) would be an 'error' event nobody listens to, which stops the process (G1 of package 2,
 * S2). A listener of its own marks the client broken (it is released as broken, so the pool drops it) and logs the
 * failure by its code only; it is removed before the release, when the pool puts its own back.
 */
export function poolStore(
  pool: pg.Pool,
  log: AuthLogSink,
  audit: Pick<AuditLog, 'write'>,
  issuer: string,
): SessionStoreApi {
  return {
    load: (idHash) => loadSession(pool, idHash, issuer),
    touch: (idHash) => touchSession(pool, idHash, issuer),
    claimCheck: (idHash) => claimCheck(pool, idHash, issuer),
    recordCheck: (idHash, record) => recordCheck(pool, idHash, record, issuer),
    deleteOne: (idHash) => deleteSession(pool, idHash),
    signOut: async (idHash, userSub, idpSid) => {
      const db = await pool.connect();
      let broken = false;
      const onError = (e: unknown): void => {
        broken = true;
        writeAuthLog(log, `session store failed: ${failureCode(e)}`);
      };
      db.on('error', onError);
      try {
        await db.query('BEGIN');
        await lockUser(db, userSub);
        await upsertSignOutCutoff(db, userSub);
        const tokens = await takePlainSignOutSessions(db, idHash, userSub, idpSid, issuer);
        await db.query('COMMIT');
        return tokens;
      } catch (e) {
        await db.query('ROLLBACK').catch(() => {
          broken = true;
        });
        throw e;
      } finally {
        db.off('error', onError);
        db.release(broken);
      }
    },
    createExclusive: async (session, replaced) => {
      const db = await pool.connect();
      let broken = false;
      const onError = (e: unknown): void => {
        broken = true;
        writeAuthLog(log, `session store failed: ${failureCode(e)}`);
      };
      db.on('error', onError);
      try {
        await db.query('BEGIN');
        await lockUser(db, session.userSub);
        const cutOff = await readSignOutCutoff(db, session.userSub);
        const authTime = Math.floor(session.authTime.getTime() / 1000);
        if (cutOff !== null && !(authTime > cutOff)) throw new AuthTimeBeforeCutoff(cutOff);
        if (replaced) {
          const gone = await deleteSession(db, replaced);
          // A context ended by this sign-in: its record in this transaction, for the deleted row's person (pass 12, S2).
          if (gone?.hadViewAs) {
            await audit.write(db, {
              actor: { sub: gone.userSub, name: gone.username },
              action: 'view-as.stop',
              detail: { reason: 'replaced' },
            });
          }
        }
        const created = await createSession(db, { ...session, issuer });
        // The sign-in's record, in the same transaction: no session without its record (rule 3 of plan 1.7).
        await audit.write(db, { actor: { sub: session.userSub, name: session.username }, action: 'sign-in' });
        await db.query('COMMIT');
        return created;
      } catch (e) {
        await db.query('ROLLBACK').catch(() => {
          broken = true;
        });
        throw e;
      } finally {
        db.off('error', onError);
        db.release(broken);
      }
    },
    signOutEverywhere: async (userSub) => {
      const db = await pool.connect();
      let broken = false;
      const onError = (e: unknown): void => {
        broken = true;
        writeAuthLog(log, `session store failed: ${failureCode(e)}`);
      };
      db.on('error', onError);
      try {
        await db.query('BEGIN');
        await lockUser(db, userSub);
        await upsertSignOutCutoff(db, userSub);
        const tokens = await takeUserSessions(db, userSub, issuer);
        await db.query('COMMIT');
        return tokens;
      } catch (e) {
        await db.query('ROLLBACK').catch(() => {
          broken = true;
        });
        throw e;
      } finally {
        db.off('error', onError);
        db.release(broken);
      }
    },
  };
}

/** The refresh the check makes (src/oidc.ts, Oidc.refresh). */
export interface Refresher {
  refresh(refreshToken: string): Promise<Tokens>;
}

/** The outcome of one check. */
type Outcome = 'ok' | 'ended' | 'failed';

/** What resolving a request's session gives. */
export type Resolution =
  | { kind: 'session'; row: SessionRow }
  | { kind: 'none' }
  | { kind: 'unavailable' }
  | { kind: 'store-failed'; code: string };

/** Resolves sessions and runs their checks; one per process (the in-process promises live here). */
export class SessionChecker {
  readonly #store: SessionStoreApi;
  readonly #sealer: Sealer;
  readonly #oidc: Refresher;
  readonly #clock: Clock;
  readonly #log: AuthLogSink;
  readonly #audit: Pick<AuditLog, 'after'>;
  readonly #inflight = new Map<string, Promise<Outcome>>();

  constructor(deps: {
    store: SessionStoreApi;
    sealer: Sealer;
    oidc: Refresher;
    clock: Clock;
    log: AuthLogSink;
    audit: Pick<AuditLog, 'after'>;
  }) {
    this.#store = deps.store;
    this.#sealer = deps.sealer;
    this.#oidc = deps.oidc;
    this.#clock = deps.clock;
    this.#log = deps.log;
    this.#audit = deps.audit;
  }

  /** Resolves the session of a session cookie's value. A failure of the store is answered, never thrown. */
  async resolve(cookieValue: string): Promise<Resolution> {
    return this.resolveHash(sessionIdHash(cookieValue));
  }

  /** Only for a session hash obtained from the server's own approval state. */
  async resolveHash(idHash: Buffer): Promise<Resolution> {
    try {
      return await this.#resolve(idHash);
    } catch (e) {
      const code = failureCode(e);
      writeAuthLog(this.#log, `session store failed: ${code}`);
      return { kind: 'store-failed', code };
    }
  }

  /** Loads the row for sign-out without asking Keycloak, including one overdue for its check. */
  async resolveForLogout(cookieValue: string): Promise<Resolution> {
    try {
      const loaded = await this.#store.load(sessionIdHash(cookieValue));
      return loaded ? { kind: 'session', row: loaded.row } : { kind: 'none' };
    } catch (e) {
      const code = failureCode(e);
      writeAuthLog(this.#log, `session store failed: ${code}`);
      return { kind: 'store-failed', code };
    }
  }

  async #resolve(idHash: Buffer): Promise<Resolution> {
    const deadline = this.#clock.now() + CHECK_LIMITS.waitLimitMs;
    const loaded = await this.#store.load(idHash);
    if (!loaded) return { kind: 'none' };
    if (loaded.touchDue) await this.#store.touch(idHash);
    if (loaded.state === 'fresh') return { kind: 'session', row: loaded.row };

    const claimed = await this.#store.claimCheck(idHash);
    if (claimed) return this.#after(idHash, await this.#check(idHash, loaded.row, claimed));
    // Lost the claim: a due session is served at once; an overdue one waits for the check in flight.
    if (loaded.state === 'due') return { kind: 'session', row: loaded.row };
    return this.#wait(idHash, deadline);
  }

  /** After this request's own check: the session as the store now has it. */
  async #after(idHash: Buffer, outcome: Outcome): Promise<Resolution> {
    if (outcome === 'ended') return { kind: 'none' };
    const now = await this.#store.load(idHash);
    if (!now) return { kind: 'none' };
    // A failed check leaves the row; it is served only while its last check is still inside the bound.
    if (now.state === 'fresh' || (outcome === 'failed' && now.state === 'due'))
      return { kind: 'session', row: now.row };
    return { kind: 'unavailable' };
  }

  /** Waits for the outcome of a check in flight, or claims the next one itself; at most until the deadline. */
  async #wait(idHash: Buffer, deadline: number): Promise<Resolution> {
    const key = idHash.toString('hex');
    for (;;) {
      const inflight = this.#inflight.get(key);
      const left = deadline - this.#clock.now();
      if (inflight && left > 0) {
        await Promise.race([inflight.catch(() => undefined), this.#clock.sleep(left)]);
      }
      const now = await this.#store.load(idHash);
      if (!now) return { kind: 'none' };
      if (now.state === 'fresh') return { kind: 'session', row: now.row };
      if (this.#clock.now() >= deadline) return { kind: 'unavailable' };
      const claimed = await this.#store.claimCheck(idHash);
      if (claimed) {
        // The waiter's own check is bounded by what is left of its wait; the check goes on for the other requests.
        const outcome = await Promise.race([
          this.#check(idHash, now.row, claimed),
          this.#clock.sleep(Math.max(0, deadline - this.#clock.now())).then(() => 'late' as const),
        ]);
        if (outcome === 'late') return { kind: 'unavailable' };
        if (outcome === 'ended') return { kind: 'none' };
        const after = await this.#store.load(idHash);
        if (!after) return { kind: 'none' };
        if (after.state === 'fresh') return { kind: 'session', row: after.row };
        if (this.#clock.now() >= deadline) return { kind: 'unavailable' };
        continue;
      }
      if (!this.#inflight.has(key)) {
        await this.#clock.sleep(Math.min(CHECK_LIMITS.pollMs, Math.max(0, deadline - this.#clock.now())));
      }
    }
  }

  /** Runs one check (this request won the claim), shared with the waiters of this process through a promise. */
  #check(idHash: Buffer, row: SessionRow, sealed: Buffer): Promise<Outcome> {
    const key = idHash.toString('hex');
    const run = this.#run(idHash, row, sealed);
    this.#inflight.set(key, run);
    const clear = (): void => {
      if (this.#inflight.get(key) === run) this.#inflight.delete(key);
    };
    run.then(clear, clear);
    return run;
  }

  async #run(idHash: Buffer, row: SessionRow, sealed: Buffer): Promise<Outcome> {
    const opened = this.#sealer.open('refresh-token', sealed, idHash);
    if (!opened) return this.#end(idHash, row, 'unreadable');
    const refreshToken = opened.toString('utf8');

    let tokens: Tokens | 'timeout';
    try {
      tokens = await Promise.race([
        this.#oidc.refresh(refreshToken),
        this.#clock.sleep(CHECK_LIMITS.callLimitMs).then(() => 'timeout' as const),
      ]);
    } catch (e) {
      const f = classifyCallError(e);
      if (f.kind === 'invalid_grant') return this.#end(idHash, row, 'invalid_grant');
      writeAuthLog(this.#log, `session check failed: ${f.code}`);
      return 'failed';
    }
    if (tokens === 'timeout') {
      writeAuthLog(this.#log, 'session check failed: timeout');
      return 'failed';
    }
    if (!tokens.claims) return this.#end(idHash, row, 'no_id_token');
    if (tokens.claims.sub !== row.userSub) return this.#end(idHash, row, 'sub_changed');

    const c = tokens.claims;
    const refreshEnc = this.#sealer.seal(
      'refresh-token',
      Buffer.from(tokens.refreshToken ?? refreshToken, 'utf8'),
      idHash,
    );
    const claims = { groups: c.groups, roles: c.roles, country: c.country };
    const outcome = await this.#store.recordCheck(idHash, {
      refreshEnc,
      claims,
      username: c.username,
      displayName: c.displayName,
      email: c.email,
      // The real role of the new claims (plan 1.4 package 8): when it is not admin, the row's view-as context ends.
      realRoleIsAdmin: roleOfClaims(claims) === 'admin',
    });
    // The row is gone (a sign-out while the check ran, pass 5 note 1): the request answers 401.
    if (!outcome.recorded) {
      writeAuthLog(this.#log, 'session check ended: row_gone');
      return 'ended';
    }
    // Only when the statement reports that it cleared a context (pass 11, S2): never at a check without one.
    if (outcome.viewAsEnded) {
      void this.#audit.after({
        actor: { sub: row.userSub, name: c.username },
        action: 'view-as.stop',
        detail: { reason: 'role-lost' },
      });
    }
    writeAuthLog(this.#log, 'session check ok');
    return 'ok';
  }

  /**
   * Ends a session: the row deleted, then its audit record written after the fact (it never blocks the answer and its
   * failure changes nothing here: AuditLog.after logs it by its code only). The person is the row's, as stored. The
   * record is written only when this delete removed the row (G1 pass 1 note 1): a row already gone was ended by
   * something else, either a sign-out (whose revocation made this check's refresh fail), which wrote its own record, or
   * the purge of expired and idle rows, which writes none (G1 pass 2 note 5).
   */
  async #end(idHash: Buffer, row: SessionRow, why: SessionEndReason): Promise<Outcome> {
    const deleted = await this.#store.deleteOne(idHash);
    writeAuthLog(this.#log, `session check ended: ${why}`);
    if (!deleted) return 'ended';
    void this.#audit.after({
      actor: { sub: row.userSub, name: row.username },
      action: 'session-ended',
      detail: { reason: why },
    });
    // The row held a view-as context: one view-as.stop beside session-ended (plan 1.4 package 8).
    if (deleted.hadViewAs) {
      void this.#audit.after({
        actor: { sub: row.userSub, name: row.username },
        action: 'view-as.stop',
        detail: { reason: 'session-ended' },
      });
    }
    return 'ended';
  }
}

/** Where requireSession leaves the session for the handler. */
export function sessionOf(res: Response): SessionRow | undefined {
  return (res.locals as { session?: SessionRow }).session;
}

/** The only method-and-path pairs that may reach a handler without a session (plan 1.3 package 4). */
export const PUBLIC_ROUTES: ReadonlySet<string> = new Set([
  'GET /api/health',
  'GET /api/auth/login',
  'GET /api/auth/callback',
  'POST /internal/query-log',
]);

export function isPublicRoute(req: Request): boolean {
  return PUBLIC_ROUTES.has(`${req.method} ${req.path}`);
}

/** The default-deny gate behind the session middleware. Public means these four pairs, never a path prefix. */
export function defaultDeny(req: Request, res: Response, next: NextFunction): void {
  if (isPublicRoute(req) || sessionOf(res)) {
    next();
    return;
  }
  res.set('Cache-Control', 'no-store').status(401).json(NOT_SIGNED_IN);
}

/**
 * The middleware: a session, or 401, or 503 with a fixed body. Every answer it gives is marked no-store. names: the
 * cookies' names (CUBEBI_COOKIE_PREFIX, src/cookies.ts); a cookie of another prefix is no session cookie.
 */
export function requireSession(checker: SessionChecker, names: CookieNames): RequestHandler {
  return (req: Request, res: Response, next: NextFunction) => {
    if (isPublicRoute(req)) {
      next();
      return;
    }
    const value = sessionCookieValue(req.headers.cookie, names);
    if (!value) {
      res.set('Cache-Control', 'no-store').status(401).json(NOT_SIGNED_IN);
      return;
    }
    const resolving =
      req.method === 'POST' && req.path === '/api/auth/logout'
        ? checker.resolveForLogout(value)
        : checker.resolve(value);
    void resolving.then((r) => {
      if (r.kind === 'session') {
        (res.locals as { session?: SessionRow }).session = r.row;
        next();
        return;
      }
      res.set('Cache-Control', 'no-store');
      if (r.kind === 'none') res.status(401).json(NOT_SIGNED_IN);
      else if (r.kind === 'unavailable') res.status(503).json(SIGN_IN_UNAVAILABLE);
      else res.status(503).json(STORE_UNAVAILABLE);
    });
  };
}

/**
 * Runs an async handler of the sign-in routes; anything it throws is answered with a fixed body and logged by code
 * only (never through wrap()'s console.error(e) or the last error handler, rule 3).
 */
export function guarded(
  log: AuthLogSink,
  fn: (req: Request, res: Response) => Promise<void>,
  onFailure: (res: Response) => void = (res) => {
    res.set('Cache-Control', 'no-store').status(503).json(STORE_UNAVAILABLE);
  },
): RequestHandler {
  return (req: Request, res: Response) => {
    fn(req, res).catch((e: unknown) => {
      writeAuthLog(log, `session store failed: ${failureCode(e)}`);
      if (!res.headersSent) onFailure(res);
      else res.end();
    });
  };
}
