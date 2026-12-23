// The audit search: GET /api/audit-log (plan 1.7 package 2, task 1.7.2; ADR 0032, "Reading the log"), for Admins (the
// admin permission, src/permissions.ts, decided with the effective role: under a view-as context the context's). It only
// selects from public.audit_log, and it writes no record: reading the log is not an audited event.
//
// Every filter is optional and checked by auditLogParams() before the database is asked anything; a value that fails its
// rule is 400 "Bad request", which names nothing. Parameters it does not know are ignored, as GET /api/query-log does.
import type { Express } from 'express';
import type pg from 'pg';
import { AUDIT_ACTIONS, AUDIT_OUTCOMES } from '../audit.js';
import { HttpError, wrap } from '../errors.js';
import { PATHS } from '../permissions.js';

/** The longest actor_sub and actor_name searched for, in characters (code points). */
export const MAX_PERSON = 255;
export const DEFAULT_LIMIT = 100;
export const MAX_LIMIT = 200;

/** A checked search: the WHERE conditions (empty for none) with their bound values, and the number of rows to answer. */
export interface AuditLogSearch {
  where: string;
  values: unknown[];
  limit: number;
}

const bad = (): HttpError => new HttpError(400, 'Bad request');

/** A parameter's one text, or undefined when absent. A repeated (a list) or bracketed (an object) one is refused. */
function text(query: Readonly<Record<string, unknown>>, key: string): string | undefined {
  const v = query[key];
  if (v === undefined) return undefined;
  if (typeof v !== 'string') throw bad();
  return v;
}

/** A person's text: 1 to MAX_PERSON characters, and no NUL, which Postgres refuses in any text. */
function person(v: string): string {
  if (v === '' || v.includes('\0') || Array.from(v).length > MAX_PERSON) throw bad();
  return v;
}

function oneOf(list: readonly string[], v: string): string {
  if (!list.includes(v)) throw bad();
  return v;
}

/** The value as a literal part of a LIKE pattern: its wildcards and the escape character itself are escaped. */
export function escapeLike(v: string): string {
  return v.replace(/[\\%_]/g, '\\$&');
}

const INSTANT = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.\d{3})?)?(?:Z|[+-](\d{2}):(\d{2}))$/;

/**
 * A time in the one accepted form, YYYY-MM-DDTHH:MM[:SS[.fff]] and Z or an offset, so that it means the same whatever the
 * server's time zone is. Each field is checked by its own range, since Date.parse turns some times that do not exist
 * (31 February) into others.
 */
export function instant(v: string): Date {
  const m = INSTANT.exec(v);
  if (!m) throw bad();
  const [year, month, day, hour, minute, second, offsetHour, offsetMinute] = m
    .slice(1)
    .map((x: string | undefined) => Number(x ?? 0)) as [number, number, number, number, number, number, number, number];
  const leap = (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
  const days = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1] ?? 0;
  if (year < 1 || day < 1 || day > days || hour > 23 || minute > 59 || second > 59) throw bad();
  if (offsetHour > 23 || offsetMinute > 59) throw bad();
  const at = new Date(v);
  if (Number.isNaN(at.getTime())) throw bad();
  return at;
}

/** The number of rows: DEFAULT_LIMIT when absent, else an integer, clamped to 1..MAX_LIMIT. */
function rowLimit(v: string | undefined): number {
  if (v === undefined) return DEFAULT_LIMIT;
  if (!/^-?\d+$/.test(v)) throw bad();
  return Math.min(Math.max(Number(v), 1), MAX_LIMIT);
}

/** The search a request's query string asks for, or HttpError 400 for any value that fails its rule. */
export function auditLogParams(query: Readonly<Record<string, unknown>>): AuditLogSearch {
  const conditions: string[] = [];
  const values: unknown[] = [];
  const add = (condition: string, value: unknown): void => {
    values.push(value);
    conditions.push(`${condition} $${values.length}`);
  };

  const sub = text(query, 'actor_sub');
  if (sub !== undefined) add('actor_sub =', person(sub));
  const name = text(query, 'actor_name');
  if (name !== undefined) add('actor_name ILIKE', `%${escapeLike(person(name))}%`);
  const action = text(query, 'action');
  if (action !== undefined) add('action =', oneOf(AUDIT_ACTIONS, action));
  const outcome = text(query, 'outcome');
  if (outcome !== undefined) add('outcome =', oneOf(AUDIT_OUTCOMES, outcome));
  const fromText = text(query, 'from');
  const toText = text(query, 'to');
  const from = fromText === undefined ? undefined : instant(fromText);
  const to = toText === undefined ? undefined : instant(toText);
  if (from && to && from > to) throw bad();
  if (from) add('at >=', from);
  if (to) add('at <', to);

  return { where: conditions.join(' AND '), values, limit: rowLimit(text(query, 'limit')) };
}

export function registerAuditLog(app: Express, pool: pg.Pool): void {
  app.get(
    PATHS.auditLog,
    wrap(async (req, res) => {
      res.set('Cache-Control', 'no-store'); // the answer lists people by name
      const { where, values, limit } = auditLogParams(req.query);
      // One row more than the limit, which only says that there are more.
      const { rows } = await pool.query(
        `SELECT id, at, actor_sub, actor_name, action, outcome, object_type, object_id, detail
         FROM audit_log ${where ? `WHERE ${where}` : ''} ORDER BY at DESC, id DESC LIMIT $${values.length + 1}`,
        [...values, limit + 1],
      );
      res.json({ rows: rows.slice(0, limit), truncated: rows.length > limit });
    }),
  );
}
