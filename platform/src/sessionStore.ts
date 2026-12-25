// The session store: the statements on public.sessions (migration 0002) and public.signed_out_everywhere (0003),
// and the housekeeping that removes expired or idle rows. Plan 1.3, packages 1 and 5; ADR 0025.
//
// Each operation is exactly one SQL statement, and every comparison with the time is made in SQL with now() (the
// database's clock), never with the platform's: two platform processes, or a platform whose clock is off, still agree
// on a session's state. No lock is held while Keycloak is asked: a check is claimed by one UPDATE that only one
// request can win (next_check_at moves 10 seconds ahead), and recorded by another.
//
// Package 2 of plan 1.3 uses it from the sign-in routes (src/routes/auth.ts) and the session middleware
// (src/session.ts). scripts/test-migrations.sh runs these statements, taken from the built module (SESSION_SQL),
// against a throwaway Postgres.
//
// Sessions carry their issuer (plan 1.4 package 4, migration 0005_session_issuer.sql, ADR 0035): create writes the
// configured issuer, and every statement that reads or changes rows for use takes it as its last parameter (load,
// touch, claimCheck, recordCheck, deleteForPlainSignOut, deleteByUser), so a session made under one issuer is never
// loaded, checked or handed back for revocation under another, and a refresh token is only ever sent to the provider
// it came from. deleteOne (one row by its exact id_hash: a session ended, or the previous cookie's row at a sign-in)
// and the purge of expired and idle rows take none: they only remove rows. One database belongs to one issuer.
//
// A session may hold a "view as" context (plan 1.4 package 8, task 1.4.6, migration 0006_view_as.sql, ADR 0036): the
// column view_as, null for none, read only through src/viewAs.ts (identityFor). It is set and cleared by one conditional
// statement each (viewAsStart, viewAsStop), on the caller's own row, in the transaction of its audit record
// (src/routes/viewAs.ts). Every statement that removes a context without the admin asking reports it, so that its
// view-as.stop record is written exactly when a context ended: recordCheck (the real role is no longer admin: it clears
// view_as and reports whether it changed a non-null value, read under the row's lock), and deleteOne,
// deleteForPlainSignOut, deleteByUser and purgeExpired (each deleted row's person and whether it held a context).
import type pg from 'pg';

/** The state of an unexpired session, by the age of its last successful check with Keycloak (D-1.3-c). */
export type SessionState =
  /** Checked at most 60 seconds ago: serve. */
  | 'fresh'
  /** Checked 60 to 70 seconds ago: serve, and try to claim a check. */
  | 'due'
  /** Checked more than 70 seconds ago: never serve before a check has succeeded. */
  | 'overdue';

/** A row of public.sessions as the platform uses it (times are not returned: SQL decides with them). */
export interface SessionRow {
  governed?: boolean;
  idHash: Buffer;
  userSub: string;
  idpSid: string | null;
  username: string;
  displayName: string;
  email: string;
  claims: Record<string, unknown>;
  csrfToken: string;
  refreshEnc: Buffer;
  /**
   * The stored view-as context (public.sessions.view_as), as stored; null or absent: none. Read only through
   * identityFor (src/viewAs.ts), which validates it at every request (plan 1.4 package 8).
   */
  viewAs?: unknown;
}

/** A loaded session: the row, its state, and whether last_seen_at is a minute old (touch it). */
export interface LoadedSession {
  row: SessionRow;
  state: SessionState;
  touchDue: boolean;
}

/** What creating a session needs. auth_time comes from the ID token, in whole seconds. */
export interface NewSession {
  idHash: Buffer;
  userSub: string;
  idpSid: string | null;
  username: string;
  displayName: string;
  email: string;
  claims: Record<string, unknown>;
  csrfToken: string;
  refreshEnc: Buffer;
  authTime: Date;
  /** The configured issuer (plan 1.4 package 4); the column has no default, so a session without one is refused. */
  issuer: string;
}

/** What creating a session answers: when it expires, and the cookie's Max-Age (seconds from now(), in SQL). */
export interface CreatedSession {
  expiresAt: Date;
  maxAgeSeconds: number;
}

/** A deleted session's sealed refresh token, opened only after its sign-out transaction has committed. */
export interface SealedSessionToken {
  idHash: Buffer;
  refreshEnc: Buffer;
}

/** A deleted row's person, and whether it held a view-as context (its view-as.stop record is written then). */
export interface EndedRow {
  userSub: string;
  username: string;
  hadViewAs: boolean;
}

/** A session a sign-out deleted: its sealed token (for the revocation) and its person. */
export type SignedOutSession = SealedSessionToken & EndedRow;

/** What recording a check did: whether the row was recorded, and whether that ended a view-as context (role-lost). */
export interface CheckOutcome {
  recorded: boolean;
  viewAsEnded: boolean;
}

/** The transaction rejected a sign-in whose whole-second auth_time was not later than this cut-off. */
export class AuthTimeBeforeCutoff extends Error {
  readonly minAuthTime: number;

  constructor(minAuthTime: number) {
    super('auth_time is not later than the sign-out cut-off');
    this.name = 'AuthTimeBeforeCutoff';
    this.minAuthTime = minAuthTime;
  }
}

/**
 * What a successful check records: the new sealed refresh token, and the claims and names of the new ID token; and
 * whether the real role of those claims is admin (plan 1.4 package 8: when it is not, the row's view-as context ends).
 */
export interface CheckRecord {
  refreshEnc: Buffer;
  claims: Record<string, unknown>;
  username: string;
  displayName: string;
  email: string;
  realRoleIsAdmin: boolean;
}

/** Anything that runs a parameterised query: a pg.Pool or a pg.Client. */
export type Queryable = Pick<pg.Pool, 'query'>;

/** The limits of D-1.3-c, in SQL interval text. Their reasons are in ADR 0025. */
export const SESSION_LIMITS = {
  /** A session lasts at most this long from the password (auth_time) or its creation, whichever is earlier (S7). */
  maxLifetime: '10 hours',
  /** A session ends when no request has touched it for this long. */
  idleAfter: '30 minutes',
  /** A check is due once the last one is this old. */
  checkAfter: '60 seconds',
  /** Past this, a request is never served without waiting for a check (D-1.3-c's rule). */
  serveWithoutCheckFor: '70 seconds',
  /** A claimed check blocks other claims for this long (the 5-second call limit and a margin). */
  claimFor: '10 seconds',
  /** last_seen_at is written at most this often. */
  touchEvery: '1 minute',
  /** The purge of expired and idle rows runs this often, and once at start. */
  purgeEveryMs: 10 * 60 * 1000,
} as const;

/** The first key of lockUser's advisory lock: the ASCII bytes of "sess" read as one number. */
export const USER_LOCK_NAMESPACE = 0x73657373;

const COLUMNS = 'id_hash, user_sub, idp_sid, username, display_name, email, claims, csrf_token, refresh_enc, view_as';
/** What a statement that deletes rows returns of each: its person and whether it held a view-as context. */
const ENDED = 'user_sub, username, view_as IS NOT NULL AS had_view_as';

/**
 * The statements, one SQL statement each. Parameters are values only; every time is now() or derived from it, except
 * auth_time on create, which is the ID token's.
 */
export const SESSION_SQL = {
  create:
    'INSERT INTO public.sessions (id_hash, user_sub, idp_sid, username, display_name, email, claims, csrf_token, ' +
    'refresh_enc, auth_time, issuer, validated_at, next_check_at, expires_at) ' +
    'VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, now(), ' +
    `now() + interval '${SESSION_LIMITS.checkAfter}', least(now(), $10) + interval '${SESSION_LIMITS.maxLifetime}') ` +
    // The cookie's Max-Age, from the database's clock like every other time (ADR 0025): whole seconds to expires_at.
    'RETURNING expires_at, greatest(0, floor(extract(epoch from (expires_at - now()))))::integer AS max_age',
  load:
    `SELECT ${COLUMNS}, ` +
    `CASE WHEN validated_at >= now() - interval '${SESSION_LIMITS.checkAfter}' THEN 'fresh' ` +
    `WHEN validated_at >= now() - interval '${SESSION_LIMITS.serveWithoutCheckFor}' THEN 'due' ` +
    "ELSE 'overdue' END AS state, " +
    `last_seen_at <= now() - interval '${SESSION_LIMITS.touchEvery}' AS touch_due ` +
    'FROM public.sessions WHERE id_hash = $1 AND issuer = $2 AND expires_at > now() ' +
    `AND last_seen_at > now() - interval '${SESSION_LIMITS.idleAfter}'`,
  touch:
    'UPDATE public.sessions SET last_seen_at = now() WHERE id_hash = $1 AND issuer = $2 AND expires_at > now() ' +
    `AND last_seen_at > now() - interval '${SESSION_LIMITS.idleAfter}' ` +
    `AND last_seen_at <= now() - interval '${SESSION_LIMITS.touchEvery}'`,
  claimCheck:
    `UPDATE public.sessions SET next_check_at = now() + interval '${SESSION_LIMITS.claimFor}' ` +
    'WHERE id_hash = $1 AND issuer = $2 AND expires_at > now() AND next_check_at <= now() ' +
    `AND last_seen_at > now() - interval '${SESSION_LIMITS.idleAfter}' ` +
    `AND validated_at <= now() - interval '${SESSION_LIMITS.checkAfter}' RETURNING refresh_enc`,
  // $8: whether the real role of the new claims is admin (plan 1.4 package 8). When it is not, view_as is cleared, and
  // the statement reports whether it changed a non-null view_as to null: the old value is read in the same statement
  // under the row's lock (FOR UPDATE), so a start that commits meanwhile is either waited for and seen, or not yet there.
  recordCheck:
    'WITH old AS (SELECT id_hash, view_as FROM public.sessions WHERE id_hash = $1 AND issuer = $7 ' +
    `AND expires_at > now() AND last_seen_at > now() - interval '${SESSION_LIMITS.idleAfter}' FOR UPDATE) ` +
    'UPDATE public.sessions s SET validated_at = now(), ' +
    `next_check_at = now() + interval '${SESSION_LIMITS.checkAfter}', refresh_enc = $2, claims = $3, ` +
    'username = $4, display_name = $5, email = $6, view_as = CASE WHEN $8::boolean THEN s.view_as ELSE NULL END ' +
    'FROM old WHERE s.id_hash = old.id_hash ' +
    'RETURNING (old.view_as IS NOT NULL AND NOT $8::boolean) AS view_as_ended',
  deleteOne: `DELETE FROM public.sessions WHERE id_hash = $1 RETURNING ${ENDED}`,
  deleteForPlainSignOut:
    'DELETE FROM public.sessions WHERE user_sub = $2 AND issuer = $4 AND (' +
    'id_hash = $1 OR (' +
    '$3::text IS NOT NULL AND idp_sid = $3 AND auth_time <= ' +
    '(SELECT at FROM public.signed_out_everywhere WHERE user_sub = $2)' +
    `)) RETURNING id_hash, refresh_enc, ${ENDED}`,
  deleteByUser: `DELETE FROM public.sessions WHERE user_sub = $1 AND issuer = $2 RETURNING id_hash, refresh_enc, ${ENDED}`,
  purgeExpired:
    'DELETE FROM public.sessions WHERE expires_at <= now() ' +
    `OR last_seen_at <= now() - interval '${SESSION_LIMITS.idleAfter}' RETURNING ${ENDED}`,
  // A view-as context set on the caller's own row only while it holds none, and cleared only while it holds one (plan
  // 1.4 package 8): one conditional statement each, so two starts at once give one change; viewAsHeld then tells a row
  // that holds one (409) from a row that is gone (401).
  viewAsStart:
    'UPDATE public.sessions SET view_as = $2 WHERE id_hash = $1 AND issuer = $3 AND expires_at > now() ' +
    `AND last_seen_at > now() - interval '${SESSION_LIMITS.idleAfter}' AND view_as IS NULL`,
  viewAsStop:
    'UPDATE public.sessions SET view_as = NULL WHERE id_hash = $1 AND issuer = $2 AND expires_at > now() ' +
    `AND last_seen_at > now() - interval '${SESSION_LIMITS.idleAfter}' AND view_as IS NOT NULL`,
  viewAsHeld:
    'SELECT view_as IS NOT NULL AS held FROM public.sessions WHERE id_hash = $1 AND issuer = $2 ' +
    `AND expires_at > now() AND last_seen_at > now() - interval '${SESSION_LIMITS.idleAfter}'`,
  readSignOutCutoff:
    'SELECT floor(extract(epoch from at))::bigint AS at FROM public.signed_out_everywhere WHERE user_sub = $1',
  upsertSignOutCutoff:
    'INSERT INTO public.signed_out_everywhere (user_sub, at) VALUES ($1, now()) ' +
    'ON CONFLICT (user_sub) DO UPDATE SET at = now()',
  // Serialises the sign-ins of one user (by sub) inside a transaction, until it ends (plan 1.3 package 2 step 6;
  // package 5 checks the cut-off under it). The two-key form, whose first key names this use, never meets the
  // migration runner's one-key lock (src/migrate.ts). A hash collision only makes two users wait for each other.
  lockUser: `SELECT pg_advisory_xact_lock(${USER_LOCK_NAMESPACE}, hashtext($1))`,
} as const;

interface DbRow {
  id_hash: Buffer;
  user_sub: string;
  idp_sid: string | null;
  username: string;
  display_name: string;
  email: string;
  claims: Record<string, unknown>;
  csrf_token: string;
  refresh_enc: Buffer;
  view_as: unknown;
  state: SessionState;
  touch_due: boolean;
}

/**
 * Creates a session row: checked now, next check due in 60 seconds, expiring 10 hours after the earlier of now and
 * auth_time. Answers when it expires and the cookie's Max-Age.
 */
export async function createSession(db: Queryable, s: NewSession): Promise<CreatedSession> {
  const { rows } = await db.query<{ expires_at: Date; max_age: number }>(SESSION_SQL.create, [
    s.idHash,
    s.userSub,
    s.idpSid,
    s.username,
    s.displayName,
    s.email,
    JSON.stringify(s.claims),
    s.csrfToken,
    s.refreshEnc,
    s.authTime,
    s.issuer,
  ]);
  const r = rows[0];
  if (!r) throw new Error('creating a session returned no row');
  return { expiresAt: r.expires_at, maxAgeSeconds: r.max_age };
}

/** Takes the advisory lock of a user's sign-ins (by sub) until the transaction of db ends. */
export async function lockUser(db: Queryable, userSub: string): Promise<void> {
  await db.query(SESSION_SQL.lockUser, [userSub]);
}

/** Loads an unexpired, non-idle session of the issuer with its state; null ("none") otherwise. */
export async function loadSession(db: Queryable, idHash: Buffer, issuer: string): Promise<LoadedSession | null> {
  const { rows } = await db.query<DbRow>(SESSION_SQL.load, [idHash, issuer]);
  const r = rows[0];
  if (!r) return null;
  return {
    row: {
      idHash: r.id_hash,
      userSub: r.user_sub,
      idpSid: r.idp_sid,
      username: r.username,
      displayName: r.display_name,
      email: r.email,
      claims: r.claims,
      csrfToken: r.csrf_token,
      refreshEnc: r.refresh_enc,
      viewAs: r.view_as ?? null,
    },
    state: r.state,
    touchDue: r.touch_due,
  };
}

/** Writes last_seen_at = now(), at most once a minute. True when it wrote. */
export async function touchSession(db: Queryable, idHash: Buffer, issuer: string): Promise<boolean> {
  return ((await db.query(SESSION_SQL.touch, [idHash, issuer])).rowCount ?? 0) === 1;
}

/**
 * Claims the check of a session that is due or overdue and that nobody is checking: one UPDATE, which only one
 * request can win. Answers the sealed refresh token to the winner, null to everyone else.
 */
export async function claimCheck(db: Queryable, idHash: Buffer, issuer: string): Promise<Buffer | null> {
  const { rows } = await db.query<{ refresh_enc: Buffer }>(SESSION_SQL.claimCheck, [idHash, issuer]);
  return rows[0]?.refresh_enc ?? null;
}

/**
 * Records a successful check: validated now, the next one due in 60 seconds, the new sealed refresh token, and the
 * claims and names of the new ID token; and, when the real role is no longer admin, the row's view-as context cleared.
 * recorded is false when the row is gone (a sign-out meanwhile), expired or idle; viewAsEnded is true only when this
 * statement changed a non-null view_as to null (the role-lost record is written then and only then).
 */
export async function recordCheck(
  db: Queryable,
  idHash: Buffer,
  r: CheckRecord,
  issuer: string,
): Promise<CheckOutcome> {
  const values = [
    idHash,
    r.refreshEnc,
    JSON.stringify(r.claims),
    r.username,
    r.displayName,
    r.email,
    issuer,
    r.realRoleIsAdmin,
  ];
  const { rows } = await db.query<{ view_as_ended: boolean }>(SESSION_SQL.recordCheck, values);
  const row = rows.length === 1 ? rows[0] : undefined;
  return { recorded: row !== undefined, viewAsEnded: row?.view_as_ended === true };
}

interface EndedDbRow {
  user_sub: string;
  username: string;
  had_view_as: boolean;
}
const endedRow = (r: EndedDbRow): EndedRow => ({
  userSub: r.user_sub,
  username: r.username,
  hadViewAs: r.had_view_as === true,
});

/** Deletes one session: its person and whether it held a view-as context, or null when there was none. */
export async function deleteSession(db: Queryable, idHash: Buffer): Promise<EndedRow | null> {
  const { rows } = await db.query<EndedDbRow>(SESSION_SQL.deleteOne, [idHash]);
  const r = rows.length === 1 ? rows[0] : undefined;
  return r ? endedRow(r) : null;
}

/** Deletes this browser's current and same-sid pre-cut-off replacement rows of the issuer, returning their sealed tokens. */
export async function takePlainSignOutSessions(
  db: Queryable,
  idHash: Buffer,
  userSub: string,
  idpSid: string | null,
  issuer: string,
): Promise<SignedOutSession[]> {
  const { rows } = await db.query<SignedOutDbRow>(SESSION_SQL.deleteForPlainSignOut, [idHash, userSub, idpSid, issuer]);
  return rows.map(signedOut);
}

interface SignedOutDbRow extends EndedDbRow {
  id_hash: Buffer;
  refresh_enc: Buffer;
}
const signedOut = (r: SignedOutDbRow): SignedOutSession => ({
  idHash: r.id_hash,
  refreshEnc: r.refresh_enc,
  ...endedRow(r),
});

/**
 * Deletes every session of a user (by sub) under the issuer. Answers how many.
 * It has no caller (G1 pass 1 of plan 1.4 package 8). It answers only a count, so it cannot tell which deleted rows
 * held a view-as context: a later caller must end those contexts with their view-as.stop records (ADR 0036; as the
 * platform's other ends do, from the statement's own rows, e.g. takeUserSessions), or use a statement that does.
 */
export async function deleteUserSessions(db: Queryable, userSub: string, issuer: string): Promise<number> {
  return (await db.query(SESSION_SQL.deleteByUser, [userSub, issuer])).rowCount ?? 0;
}

/** Deletes every session of a user under the issuer and returns their sealed refresh tokens and persons. */
export async function takeUserSessions(db: Queryable, userSub: string, issuer: string): Promise<SignedOutSession[]> {
  const { rows } = await db.query<SignedOutDbRow>(SESSION_SQL.deleteByUser, [userSub, issuer]);
  return rows.map(signedOut);
}

/** Sets the row's view-as context while it holds none (plan 1.4 package 8). True when this statement set it. */
export async function startViewAs(db: Queryable, idHash: Buffer, context: unknown, issuer: string): Promise<boolean> {
  return ((await db.query(SESSION_SQL.viewAsStart, [idHash, JSON.stringify(context), issuer])).rowCount ?? 0) === 1;
}

/** Clears the row's view-as context while it holds one. True when this statement cleared it. */
export async function stopViewAs(db: Queryable, idHash: Buffer, issuer: string): Promise<boolean> {
  return ((await db.query(SESSION_SQL.viewAsStop, [idHash, issuer])).rowCount ?? 0) === 1;
}

/** Whether the row in use holds a view-as context; null when there is no such row (gone, expired or idle). */
export async function viewAsHeld(db: Queryable, idHash: Buffer, issuer: string): Promise<boolean | null> {
  const { rows } = await db.query<{ held: boolean }>(SESSION_SQL.viewAsHeld, [idHash, issuer]);
  return rows.length === 1 ? rows[0]?.held === true : null;
}

/** The user's whole-second latest sign-out cut-off, or null when none is recorded. */
export async function readSignOutCutoff(db: Queryable, userSub: string): Promise<number | null> {
  const { rows } = await db.query<{ at: string }>(SESSION_SQL.readSignOutCutoff, [userSub]);
  return rows[0] ? Number(rows[0].at) : null;
}

/** Records the user's latest sign-out time from the database clock. */
export async function upsertSignOutCutoff(db: Queryable, userSub: string): Promise<void> {
  await db.query(SESSION_SQL.upsertSignOutCutoff, [userSub]);
}

/** Deletes every expired or idle session. Answers how many, and the person of each deleted row that held a context. */
export async function purgeExpiredSessions(db: Queryable): Promise<{ count: number; viewAsEnded: EndedRow[] }> {
  const { rows, rowCount } = await db.query<EndedDbRow>(SESSION_SQL.purgeExpired);
  return { count: rowCount ?? 0, viewAsEnded: rows.map(endedRow).filter((r) => r.hadViewAs) };
}

/** The code a failed purge is logged with: the error's SQLSTATE or system code, never its message. */
export function failureCode(e: unknown): string {
  const code = typeof e === 'object' && e !== null ? (e as { code?: unknown }).code : undefined;
  return typeof code === 'string' && /^[A-Za-z0-9_]{1,32}$/.test(code) ? code : 'unknown';
}

/**
 * Starts the housekeeping: the purge runs once now and then every 10 minutes (pass 2 note 7: a restart must not
 * leave expired or idle rows for a whole interval). A failure is logged by its code only. onViewAsEnded is called once
 * per deleted row that held a view-as context (plan 1.4 package 8: its view-as.stop record, reason expired, written
 * after the fact with the purge's time; src/server.ts wires it). Answers a function that stops it.
 */
export function startSessionPurge(
  db: Queryable,
  log: (line: string) => void = (line) => console.error(line),
  onViewAsEnded: (row: EndedRow) => void = () => {},
): () => void {
  const run = (): void => {
    purgeExpiredSessions(db)
      .then((r) => {
        for (const row of r.viewAsEnded) onViewAsEnded(row);
      })
      .catch((e: unknown) => log(`session purge failed: ${failureCode(e)}`));
  };
  run();
  const timer = setInterval(run, SESSION_LIMITS.purgeEveryMs);
  timer.unref();
  return () => clearInterval(timer);
}
