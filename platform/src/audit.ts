// The audit log's writer (plan 1.7 package 1, task 1.7.1; ADR 0032): the one way the platform writes public.audit_log
// (migration 0004). Later packages write permission changes (1.6.3) and admin actions (plan 1.5 package 2) through it.
//
// Rules of the plan, as this module keeps them:
//   1. Append-only: it inserts audit rows, nothing else (AUDIT_SQL holds one INSERT); the table refuses UPDATE, DELETE
//      and TRUNCATE by trigger.
//   2. No secrets, no data: a record holds who (the subject and the username at the time, nothing else of the person),
//      what (an action of AUDIT_ACTIONS), the outcome and the object's type (all three fixed per action, ACTION_SPEC),
//      the object's id (a positive integer, or for a refusal the name of a permission table entry, never a raw path),
//      and detail (only the keys the action names, each a code from a fixed list or a number; and, since plan 1.4 package 8
//      (ADR 0036), the context of a view-as.start: a list of names and one name or null, each of the fixed form of
//      src/viewAs.ts, taken from a request body; and, since plan 1.6 package 3 (ADR 0041), the principal of a grant: a second
//      person's subject, or a group's name). auditRecord() checks
//      every field before anything is written and refuses anything else (AuditRecordRefused); writeAudit() inserts only
//      records auditRecord() built, and fails unless the insert reports exactly one row (AuditNotStored). That is the
//      count the insert reports, not the table's content: a rule that inserts elsewhere, or a BEFORE INSERT trigger
//      that rewrites the row, still reports one, and is for scripts/verify.sh's catalogue checks to find.
//   3. Which writes block what: a content change and its record, and a sign-in and its record, go in one transaction
//      (writeAudit with the caller's client, src/routes/reports.ts, folders.ts and dashboards.ts, src/session.ts). A sign-out,
//      a sign-out everywhere, a session ended by a check, a failed sign-in and a refusal are written after the fact
//      (AuditLog.after), which never throws: a failure is logged by its code only and the answer is unchanged.
//   4. Bounded writes: one record per event; only for a known person; refusals at most once per session and table
//      entry within 60 seconds of that pair's last record (RefusalLimiter, at most 10,000 pairs in process).
import type { Response } from 'express';
import type pg from 'pg';
import { writeAuthLog, type AuthLogSink } from './authLog.js';
import {
  CUBE_PERMISSIONS,
  cubeEntryName,
  DECIDED_IN_PROXY,
  ROUTE_TABLE,
  tableEntryName,
  type RefusalHook,
} from './permissions.js';
import { ROLE_ORDER } from './roles.js';
import { sessionOf } from './session.js';
import { failureCode } from './sessionStore.js';
import { isViewAsName, VIEW_AS_MAX_GROUPS } from './viewAs.js';

/**
 * Every action the table accepts (its CHECK audit_log_action_check lists the same; a new one needs a migration). The
 * chart.* actions are history: a report was a chart until migration 0007, and the rows from then are kept forever, so
 * the search still finds them by action. Nothing writes them any more (src/routes/reports.ts writes report.*).
 */
export const AUDIT_ACTIONS = [
  'sign-in',
  'sign-in-failed',
  'sign-out',
  'sign-out-everywhere',
  'session-ended',
  'chart.create',
  'chart.update',
  'chart.delete',
  'report.create',
  'report.update',
  'delivery.save',
  'delivery.delete',
  'delivery.now',
  'report.delete',
  'report.move',
  'report.grant',
  'alert.create',
  'alert.delete',
  'alert.check',
  'alert.schedule',
  'alert.unschedule',
  'ai.check',
  'chat.delete-all',
  'folder.create',
  'folder.update',
  'folder.delete',
  'folder.move',
  'folder.grant',
  'dashboard.create',
  'dashboard.update',
  'dashboard.publish',
  'dashboard.restore',
  'report.download',
  'dashboard.download',
  'dashboard.delete',
  'dashboard.move',
  'dashboard.grant',
  'dashboard.item.add',
  'dashboard.item.update',
  'dashboard.item.remove',
  'dashboard.preset.save',
  'dashboard.preset.delete',
  'dashboard.order',
  'dashboard.delivery.save',
  'dashboard.delivery.delete',
  'dashboard.delivery.now',
  'dashboard.delivery.leave',
  'chat.schedule.save',
  'chat.schedule.delete',
  'chat.schedule.now',
  'model.draft.save',
  'model.review.submit',
  'model.review.approve',
  'model.review.reject',
  'model.review.publish',
  'refused',
  'view-as.start',
  'view-as.stop',
] as const;
export type AuditAction = (typeof AUDIT_ACTIONS)[number];

export const AUDIT_OUTCOMES = ['ok', 'refused', 'failed'] as const;
export type AuditOutcome = (typeof AUDIT_OUTCOMES)[number];

export const AUDIT_OBJECT_TYPES = [
  'chart',
  'report',
  'folder',
  'dashboard',
  'dashboard_item',
  'dashboard_preset',
  'route',
] as const;
export type AuditObjectType = (typeof AUDIT_OBJECT_TYPES)[number];

/** The post-redeem failures of a callback, the only failed sign-ins with a person Keycloak vouched for (rule 4). */
export const SIGN_IN_FAILURE_REASONS = ['no_sid', 'no_refresh_token', 'auth_time', 'store'] as const;
export type SignInFailureReason = (typeof SIGN_IN_FAILURE_REASONS)[number];

/** Why a session check ended a session (src/session.ts, SessionChecker). */
export const SESSION_END_REASONS = ['invalid_grant', 'sub_changed', 'no_id_token', 'unreadable'] as const;
export type SessionEndReason = (typeof SESSION_END_REASONS)[number];

/** Why a view-as context ended (plan 1.4 package 8): the admin's stop, and the five ends the platform makes or sees. */
export const VIEW_AS_STOP_REASONS = [
  'stopped',
  'role-lost',
  'signed-out',
  'session-ended',
  'expired',
  'replaced',
] as const;
export type ViewAsStopReason = (typeof VIEW_AS_STOP_REASONS)[number];

/** The levels of a grant, lowest first (the CHECK content_grants_level_check lists the same; src/contentAccess.ts). */
export const GRANT_LEVELS = ['view', 'edit', 'full'] as const;
export type GrantLevel = (typeof GRANT_LEVELS)[number];

/** Whom a grant names (the CHECK content_grants_principal_type_check lists the same). */
export const PRINCIPAL_TYPES = ['user', 'group', 'everyone'] as const;
export type PrincipalType = (typeof PRINCIPAL_TYPES)[number];

/** The longest subject a grant's record names, in characters. */
export const SUBJECT_MAX = 255;

/** The username is cut to this many characters (code points). */
export const ACTOR_NAME_MAX = 255;

/**
 * The kinds of a detail value: a code from one of the lists above, a number, or (view-as.start, plan 1.4 package 8) a
 * list of names or one name or null, each name of the fixed form of src/viewAs.ts; or (moves and grants, plan 1.6 package 3) an id
 * or null, a level or null, and a principal, which is checked against the record's principal_type.
 */
type DetailKind =
  | 'sign-in-reason'
  | 'end-reason'
  | 'view-as-reason'
  | 'role'
  | 'principal-type'
  | 'model-view'
  | 'id'
  | 'id-or-null'
  | 'count'
  | 'names'
  | 'name-or-null'
  | 'level-or-null'
  | 'principal';

/** A detail value as stored. */
export type DetailValue = string | number | null | readonly string[];

interface ActionSpec {
  outcome: AuditOutcome;
  objectType: AuditObjectType | null;
  /** The keys detail must hold, exactly, and the kind of each value. */
  detail: Readonly<Record<string, DetailKind>>;
}

/** The detail of a move: the folder it left and the one it came to, null for Home. */
const MOVE: ActionSpec['detail'] = { from_folder_id: 'id-or-null', to_folder_id: 'id-or-null' };
/** The detail of a grant: whom it names, and the level after and before the change, null for no grant. */
const GRANT: ActionSpec['detail'] = {
  principal_type: 'principal-type',
  principal: 'principal',
  level: 'level-or-null',
  previous_level: 'level-or-null',
};
const MODEL_REVISION: ActionSpec['detail'] = { view: 'model-view', revision: 'id' };

/** Per action: its fixed outcome and object type, and its detail keys (plan 1.7 package 1, step 2). */
export const ACTION_SPEC: Readonly<Record<AuditAction, ActionSpec>> = {
  'sign-in': { outcome: 'ok', objectType: null, detail: {} },
  'sign-in-failed': { outcome: 'failed', objectType: null, detail: { reason: 'sign-in-reason' } },
  'sign-out': { outcome: 'ok', objectType: null, detail: {} },
  'sign-out-everywhere': { outcome: 'ok', objectType: null, detail: {} },
  'session-ended': { outcome: 'ok', objectType: null, detail: { reason: 'end-reason' } },
  'chart.create': { outcome: 'ok', objectType: 'chart', detail: {} },
  'chart.update': { outcome: 'ok', objectType: 'chart', detail: {} },
  'chart.delete': { outcome: 'ok', objectType: 'chart', detail: { cascaded_items: 'count' } },
  'report.create': { outcome: 'ok', objectType: 'report', detail: {} },
  'report.update': { outcome: 'ok', objectType: 'report', detail: {} },
  'delivery.save': { outcome: 'ok', objectType: 'report', detail: {} },
  'delivery.delete': { outcome: 'ok', objectType: 'report', detail: {} },
  'delivery.now': { outcome: 'ok', objectType: 'report', detail: {} },
  'report.delete': { outcome: 'ok', objectType: 'report', detail: { cascaded_items: 'count' } },
  'report.move': { outcome: 'ok', objectType: 'report', detail: MOVE },
  'report.grant': { outcome: 'ok', objectType: 'report', detail: GRANT },
  'alert.create': { outcome: 'ok', objectType: 'report', detail: { alert_id: 'id' } },
  'alert.delete': { outcome: 'ok', objectType: 'report', detail: { alert_id: 'id' } },
  'alert.check': { outcome: 'ok', objectType: 'report', detail: { alert_id: 'id' } },
  'alert.schedule': { outcome: 'ok', objectType: 'report', detail: { alert_id: 'id' } },
  'alert.unschedule': { outcome: 'ok', objectType: 'report', detail: { alert_id: 'id' } },
  'ai.check': { outcome: 'ok', objectType: null, detail: {} },
  'chat.delete-all': { outcome: 'ok', objectType: null, detail: { count: 'count' } },
  'folder.create': { outcome: 'ok', objectType: 'folder', detail: {} },
  'folder.update': { outcome: 'ok', objectType: 'folder', detail: {} },
  'folder.delete': { outcome: 'ok', objectType: 'folder', detail: {} },
  'folder.move': { outcome: 'ok', objectType: 'folder', detail: MOVE },
  'folder.grant': { outcome: 'ok', objectType: 'folder', detail: GRANT },
  'dashboard.create': { outcome: 'ok', objectType: 'dashboard', detail: {} },
  'dashboard.update': { outcome: 'ok', objectType: 'dashboard', detail: {} },
  'dashboard.publish': { outcome: 'ok', objectType: 'dashboard', detail: {} },
  'dashboard.restore': { outcome: 'ok', objectType: 'dashboard', detail: {} },
  'report.download': { outcome: 'ok', objectType: 'report', detail: {} },
  'dashboard.download': { outcome: 'ok', objectType: 'dashboard', detail: {} },
  'dashboard.delete': { outcome: 'ok', objectType: 'dashboard', detail: { cascaded_items: 'count' } },
  'dashboard.move': { outcome: 'ok', objectType: 'dashboard', detail: MOVE },
  'dashboard.grant': { outcome: 'ok', objectType: 'dashboard', detail: GRANT },
  'dashboard.item.add': { outcome: 'ok', objectType: 'dashboard_item', detail: { dashboard_id: 'id' } },
  'dashboard.item.update': { outcome: 'ok', objectType: 'dashboard_item', detail: { dashboard_id: 'id' } },
  'dashboard.item.remove': { outcome: 'ok', objectType: 'dashboard_item', detail: { dashboard_id: 'id' } },
  'dashboard.preset.save': { outcome: 'ok', objectType: 'dashboard_preset', detail: { dashboard_id: 'id' } },
  'dashboard.preset.delete': { outcome: 'ok', objectType: 'dashboard_preset', detail: { dashboard_id: 'id' } },
  'dashboard.order': { outcome: 'ok', objectType: 'dashboard', detail: { dashboard_id: 'id' } },
  'dashboard.delivery.save': { outcome: 'ok', objectType: 'dashboard', detail: {} },
  'dashboard.delivery.delete': { outcome: 'ok', objectType: 'dashboard', detail: {} },
  'dashboard.delivery.now': { outcome: 'ok', objectType: 'dashboard', detail: {} },
  'dashboard.delivery.leave': { outcome: 'ok', objectType: 'dashboard', detail: {} },
  'chat.schedule.save': { outcome: 'ok', objectType: null, detail: {} },
  'chat.schedule.delete': { outcome: 'ok', objectType: null, detail: {} },
  'chat.schedule.now': { outcome: 'ok', objectType: null, detail: {} },
  'model.draft.save': { outcome: 'ok', objectType: null, detail: MODEL_REVISION },
  'model.review.submit': { outcome: 'ok', objectType: null, detail: MODEL_REVISION },
  'model.review.approve': { outcome: 'ok', objectType: null, detail: MODEL_REVISION },
  'model.review.reject': { outcome: 'ok', objectType: null, detail: MODEL_REVISION },
  'model.review.publish': { outcome: 'ok', objectType: null, detail: MODEL_REVISION },
  refused: { outcome: 'refused', objectType: 'route', detail: { role: 'role' } },
  'view-as.start': {
    outcome: 'ok',
    objectType: null,
    detail: { role: 'role', groups: 'names', country: 'name-or-null' },
  },
  'view-as.stop': { outcome: 'ok', objectType: null, detail: { reason: 'view-as-reason' } },
};

type CodeKind = 'sign-in-reason' | 'end-reason' | 'view-as-reason' | 'role' | 'principal-type' | 'model-view';
const CODES: Readonly<Record<CodeKind, ReadonlySet<string>>> = {
  'sign-in-reason': new Set(SIGN_IN_FAILURE_REASONS),
  'end-reason': new Set(SESSION_END_REASONS),
  'view-as-reason': new Set(VIEW_AS_STOP_REASONS),
  role: new Set(ROLE_ORDER),
  'principal-type': new Set(PRINCIPAL_TYPES),
  'model-view': new Set(['sales', 'orders_overview']),
};
const LEVELS: ReadonlySet<unknown> = new Set(GRANT_LEVELS);

let routeNames: ReadonlySet<string> | null = null;
/**
 * Every name a refusal record may carry: each entry of the permission table that names a permission (the generic Cube
 * route's are decided in the proxy, by the Cube entries), and each Cube entry. Built on first use.
 */
export function routeEntryNames(): ReadonlySet<string> {
  routeNames ??= new Set([
    ...ROUTE_TABLE.filter((e) => e.permission !== DECIDED_IN_PROXY).map(tableEntryName),
    ...[...CUBE_PERMISSIONS.keys()].map(cubeEntryName),
  ]);
  return routeNames;
}

/** What a caller gives auditRecord(). Everything is checked; nothing is trusted. */
export interface AuditInput {
  actor: { sub: unknown; name: unknown };
  action: unknown;
  objectId?: unknown;
  detail?: unknown;
}

/** A record auditRecord() built and checked. Only these are inserted. */
export interface AuditRecord {
  readonly actorSub: string;
  readonly actorName: string;
  readonly action: AuditAction;
  readonly outcome: AuditOutcome;
  readonly objectType: AuditObjectType | null;
  readonly objectId: string | null;
  readonly detail: Readonly<Record<string, DetailValue>>;
}

/** A record refused by rule 2. Its message names the field, never a value; failureCode() logs it as record_refused. */
export class AuditRecordRefused extends Error {
  readonly code = 'record_refused';
  constructor(field: string) {
    super(`audit record refused: ${field}`);
    this.name = 'AuditRecordRefused';
  }
}

const BUILT = new WeakSet<AuditRecord>();
const ACTIONS: ReadonlySet<string> = new Set(AUDIT_ACTIONS);
const isAction = (v: unknown): v is AuditAction => typeof v === 'string' && ACTIONS.has(v);
const own = (o: object, k: string): boolean => Object.prototype.hasOwnProperty.call(o, k);

/** A positive id: a safe integer of at least 1 (a number, or its decimal digits without a sign or leading zero). */
function positiveId(v: unknown): number | null {
  if (typeof v === 'number') return Number.isSafeInteger(v) && v >= 1 ? v : null;
  if (typeof v === 'string' && /^[1-9][0-9]{0,15}$/.test(v)) {
    const n = Number(v);
    return Number.isSafeInteger(n) ? n : null;
  }
  return null;
}

/** The value of a detail key of a kind, or REFUSED. */
const REFUSED = Symbol('refused');
function detailValue(kind: DetailKind, v: unknown): DetailValue | typeof REFUSED {
  switch (kind) {
    case 'id':
      return (typeof v === 'number' ? positiveId(v) : null) ?? REFUSED;
    case 'id-or-null':
      return v === null ? null : ((typeof v === 'number' ? positiveId(v) : null) ?? REFUSED);
    case 'level-or-null':
      return v === null || LEVELS.has(v) ? (v as GrantLevel | null) : REFUSED;
    case 'principal':
      // Its form depends on the record's principal_type: auditRecord() checks the two together.
      return v === null || typeof v === 'string' ? v : REFUSED;
    case 'count':
      return typeof v === 'number' && Number.isSafeInteger(v) && v >= 0 ? v : REFUSED;
    case 'names': {
      // At most 20 names of the fixed form, no duplicate (plan 1.4 package 8, step 6); a copy is kept.
      if (!Array.isArray(v) || v.length > VIEW_AS_MAX_GROUPS) return REFUSED;
      const names = v as unknown[];
      if (!names.every(isViewAsName) || new Set(names).size !== names.length) return REFUSED;
      return Object.freeze([...names]);
    }
    case 'name-or-null':
      return v === null || isViewAsName(v) ? v : REFUSED;
    default:
      return typeof v === 'string' && CODES[kind].has(v) ? v : REFUSED;
  }
}

/**
 * Whether a principal fits its type: null for everyone, a group's name in the form of src/viewAs.ts, a person's subject of 1 to
 * SUBJECT_MAX characters without a control character.
 */
export function principalFits(type: unknown, principal: unknown): boolean {
  if (type === 'everyone') return principal === null;
  if (type === 'group') return isViewAsName(principal);
  return (
    type === 'user' &&
    typeof principal === 'string' &&
    principal !== '' &&
    Array.from(principal).length <= SUBJECT_MAX &&
    !/\p{Cc}/u.test(principal)
  );
}

/** The username cut to ACTOR_NAME_MAX characters, whole code points. */
function cutName(name: string): string {
  const chars = Array.from(name);
  return chars.length > ACTOR_NAME_MAX ? chars.slice(0, ACTOR_NAME_MAX).join('') : name;
}

/**
 * Builds a record and checks every field (rule 2); throws AuditRecordRefused for anything outside the lists and rules:
 * - the subject: a non-empty string (as public.sessions accepts it);
 * - the username: a string (empty when the token had none), cut to 255 characters;
 * - the action: one of AUDIT_ACTIONS; its outcome and object type are fixed by the action;
 * - the object id: absent for actions without an object; a positive integer for chart, report, folder, dashboard, dashboard_item and dashboard_preset;
 *   for route the name of a permission table entry (routeEntryNames), never anything else;
 * - detail: a plain object with exactly the action's keys, each a code of its list or a value of its kind; a grant's principal
 *   fits its principal_type (principalFits).
 */
export function auditRecord(input: AuditInput): AuditRecord {
  const actor: unknown = input.actor;
  if (typeof actor !== 'object' || actor === null) throw new AuditRecordRefused('actor');
  const { sub, name } = actor as { sub: unknown; name: unknown };
  if (typeof sub !== 'string' || sub === '') throw new AuditRecordRefused('actor_sub');
  if (typeof name !== 'string') throw new AuditRecordRefused('actor_name');
  if (!isAction(input.action)) throw new AuditRecordRefused('action');
  const action = input.action;
  const spec = ACTION_SPEC[action];

  let objectId: string | null = null;
  if (spec.objectType === null) {
    if (input.objectId !== undefined && input.objectId !== null) throw new AuditRecordRefused('object_id');
  } else if (spec.objectType === 'route') {
    if (typeof input.objectId !== 'string' || !routeEntryNames().has(input.objectId))
      throw new AuditRecordRefused('object_id');
    objectId = input.objectId;
  } else {
    const id = positiveId(input.objectId);
    if (id === null) throw new AuditRecordRefused('object_id');
    objectId = String(id);
  }

  const raw: unknown = input.detail ?? {};
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw) || Object.getPrototypeOf(raw) !== Object.prototype)
    throw new AuditRecordRefused('detail');
  const given = Object.keys(raw);
  const wanted = Object.keys(spec.detail);
  if (given.length !== wanted.length || !wanted.every((k) => own(raw, k))) throw new AuditRecordRefused('detail');
  const detail: Record<string, DetailValue> = {};
  for (const key of wanted) {
    const kind = spec.detail[key] as DetailKind;
    const value = detailValue(kind, (raw as Record<string, unknown>)[key]);
    if (value === REFUSED) throw new AuditRecordRefused(`detail.${key}`);
    detail[key] = value;
  }
  if (own(spec.detail, 'principal') && !principalFits(detail.principal_type, detail.principal))
    throw new AuditRecordRefused('detail.principal');

  const record: AuditRecord = Object.freeze({
    actorSub: sub,
    actorName: cutName(name),
    action,
    outcome: spec.outcome,
    objectType: spec.objectType,
    objectId,
    detail: Object.freeze(detail),
  });
  BUILT.add(record);
  return record;
}

/** The one statement: an insert. Nothing in the platform updates or deletes an audit row (rule 1). */
export const AUDIT_SQL = {
  insert:
    'INSERT INTO public.audit_log (actor_sub, actor_name, action, outcome, object_type, object_id, detail) ' +
    'VALUES ($1, $2, $3, $4, $5, $6, $7)',
} as const;

/** Anything that runs a parameterised query: the pool, or a transaction's client. */
export type AuditQueryable = Pick<pg.Pool, 'query'>;

/**
 * An insert that stored no row, or more than one, without an error (G1 pass 1 S1): a rule on the table that does
 * INSTEAD NOTHING, or a BEFORE trigger that returns NULL, answers `INSERT 0 0`. Its code is fixed and carries nothing of
 * the row; failureCode() logs it as not_stored.
 */
export class AuditNotStored extends Error {
  readonly code = 'not_stored';
  constructor() {
    super('audit record not stored');
    this.name = 'AuditNotStored';
  }
}

/**
 * Inserts a record with the given client, so a caller's transaction holds it. Only records auditRecord() built. Fails
 * (AuditNotStored) unless the insert reports exactly one row, so a silenced table (INSERT 0 0) fails closed like a
 * failing one. The reported count is all it sees: a rule that inserts elsewhere or a trigger that rewrites the row is
 * for verify.sh's catalogue checks (G1 pass 2 note 2).
 */
export async function writeAudit(db: AuditQueryable, record: AuditRecord): Promise<void> {
  if (!BUILT.has(record)) throw new AuditRecordRefused('record');
  const result = await db.query(AUDIT_SQL.insert, [
    record.actorSub,
    record.actorName,
    record.action,
    record.outcome,
    record.objectType,
    record.objectId,
    JSON.stringify(record.detail),
  ]);
  if (result.rowCount !== 1) throw new AuditNotStored();
}

/**
 * A failed write inside a caller's transaction. It keeps the failure's code (a SQLSTATE, or record_refused) and nothing
 * else of it: a database error's message and detail can hold the failing row (the person), and the content routes log
 * what they throw (src/errors.ts, wrap).
 */
export class AuditWriteFailed extends Error {
  readonly code: string;
  constructor(code: string) {
    super(`audit write failed: ${code}`);
    this.name = 'AuditWriteFailed';
    this.code = code;
  }
}

/**
 * Builds and inserts a record with the caller's client, in its transaction (rule 3: a content change and its record, a
 * sign-in and its record). Any failure is thrown as AuditWriteFailed, so the caller's transaction is rolled back.
 */
export async function writeRecord(db: AuditQueryable, input: AuditInput): Promise<void> {
  try {
    await writeAudit(db, auditRecord(input));
  } catch (e) {
    throw new AuditWriteFailed(failureCode(e));
  }
}

/** The person of the request's session, as a record names them; throws without a session (never a record without one). */
export function actorOf(res: Response): AuditInput['actor'] {
  const session = sessionOf(res);
  if (!session) throw new AuditRecordRefused('actor');
  return { sub: session.userSub, name: session.username };
}

/** The writer the routes and the session code are given (a stand-in in the unit tests). */
export interface AuditLog {
  /** Builds and inserts a record with the caller's client (its transaction). Throws on any failure. */
  write(db: AuditQueryable, input: AuditInput): Promise<void>;
  /**
   * Builds and inserts a record on the pool, after the fact; never throws and never rejects. A failure (a refused
   * record or the database) is logged by its code only (rule 3).
   */
  after(input: AuditInput): Promise<void>;
}

/** The line a failed after-the-fact write leaves in the log (src/authLog.ts lists its pattern). */
export const auditFailureLine = (e: unknown): string => `audit write failed: ${failureCode(e)}`;

export function auditLog(pool: AuditQueryable, log: AuthLogSink): AuditLog {
  return {
    write: writeRecord,
    after: async (input) => {
      try {
        await writeAudit(pool, auditRecord(input));
      } catch (e) {
        writeAuthLog(log, auditFailureLine(e));
      }
    },
  };
}

/**
 * The after-the-fact view-as.stop record of a deleted row that held a view-as context (plan 1.4 package 8): for that
 * row's person, with the reason. src/server.ts gives it to the purge (expired), src/routes/auth.ts uses it for the rows a
 * sign-out deleted (signed-out). Never throws (AuditLog.after).
 */
export function viewAsEndRecorder(
  audit: Pick<AuditLog, 'after'>,
  reason: ViewAsStopReason,
): (row: { userSub: string; username: string }) => void {
  return (row) => {
    void audit.after({ actor: { sub: row.userSub, name: row.username }, action: 'view-as.stop', detail: { reason } });
  };
}

/** The bound of rule 4 (refusals). */
export const REFUSAL_LIMITS = { windowMs: 60_000, maxPairs: 10_000 } as const;

/**
 * At most one refusal record per session and table entry within windowMs of that pair's last record. The pairs are
 * kept in process, at most maxPairs; when full, the pair whose last record is oldest is dropped.
 */
export class RefusalLimiter {
  readonly #last = new Map<string, number>();
  readonly #windowMs: number;
  readonly #maxPairs: number;
  readonly #now: () => number;

  constructor(opts: { windowMs?: number; maxPairs?: number; now?: () => number } = {}) {
    this.#windowMs = opts.windowMs ?? REFUSAL_LIMITS.windowMs;
    this.#maxPairs = opts.maxPairs ?? REFUSAL_LIMITS.maxPairs;
    this.#now = opts.now ?? Date.now;
  }

  /** Whether a record may be written for this pair now; if so, the pair's last record is now. */
  take(session: string, entry: string): boolean {
    const key = `${session} ${entry}`;
    const now = this.#now();
    const last = this.#last.get(key);
    if (last !== undefined && now - last < this.#windowMs) return false;
    // Delete first, so that the map's order is the order of the last records (the oldest first).
    this.#last.delete(key);
    while (this.#last.size >= this.#maxPairs) {
      const oldest = this.#last.keys().next();
      if (oldest.done) break;
      this.#last.delete(oldest.value);
    }
    this.#last.set(key, now);
    return true;
  }

  /** How many pairs are kept (for the unit tests). */
  get size(): number {
    return this.#last.size;
  }
}

/**
 * The hook the permission gate and the Cube proxy call after a 403 by role has been sent (src/app.ts wires it): a
 * `refused` record for the session's person, with the entry's name and the effective role, bounded by the limiter.
 */
export function refusalRecorder(audit: Pick<AuditLog, 'after'>, limiter = new RefusalLimiter()): RefusalHook {
  return (session, role, entry) => {
    if (!limiter.take(session.idHash.toString('hex'), entry)) return;
    void audit.after({
      actor: { sub: session.userSub, name: session.username },
      action: 'refused',
      objectId: entry,
      detail: { role },
    });
  };
}
