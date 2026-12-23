// Checks of ids and request bodies. Every refusal is an HttpError with status 400.
import { GRANT_LEVELS, type GrantLevel } from './audit.js';
import { HttpError } from './errors.js';

/** A request body after the JSON parser: always an object (server.ts turns a missing body into {}). */
export type Body = Record<string, unknown>;

/** The largest id a column of type int (serial) holds. */
export const MAX_DB_ID = 2_147_483_647;

/**
 * An id from the path or the body: a positive integer that a serial column can hold, else 400 "bad id". As before the
 * rewrite, the value goes through Number(), so ' 5 ', '0x10', '1e3' and true are accepted as 5, 16, 1000 and 1.
 */
export function parseId(v: unknown): number {
  const n = Number(v);
  if (!Number.isInteger(n) || n < 1 || n > MAX_DB_ID) throw new HttpError(400, 'bad id');
  return n;
}

/** The field is absent, or an empty string: 400 "<key> is required" (the check before the rewrite). */
export function need(body: Body, ...keys: string[]): void {
  for (const k of keys) {
    if (body[k] === undefined || body[k] === '') throw new HttpError(400, `${k} is required`);
  }
}

/** A required text field (a report's or dashboard's name): absent, null or empty is 400, and so is a non-string. */
export function requireString(body: Body, key: string): string {
  const v = body[key];
  if (v === undefined || v === null || v === '') throw new HttpError(400, `${key} is required`);
  if (typeof v !== 'string') throw new HttpError(400, `${key} must be a string`);
  return v;
}

/**
 * An optional text field (a report's description): empty when absent. Null and any other value that is not a string are 400;
 * before task 1.1.14 null was answered 500, and a number or an object was stored as text.
 */
export function optionalText(body: Body, key: string): string {
  const v = body[key];
  if (v === undefined) return '';
  if (typeof v !== 'string') throw new HttpError(400, `${key} must be a string`);
  return v;
}

/** A required JSON field (a report's query): absent, null or an empty string is 400. */
export function requireJson(body: Body, key: string): unknown {
  const v = body[key];
  if (v === undefined || v === null || v === '') throw new HttpError(400, `${key} is required`);
  return v;
}

/** An optional JSON field with a default when absent (a report's viz); null or an empty string is 400. */
export function optionalJson(body: Body, key: string, fallback: unknown): unknown {
  const v = body[key];
  if (v === undefined) return fallback;
  if (v === null || v === '') throw new HttpError(400, `${key} must not be null or empty`);
  return v;
}

/**
 * An id from the path, strictly: a positive decimal integer without a sign, space or leading zero that a serial column can
 * hold, else 400 "bad id" (the folder routes; the older routes keep parseId's lenient reading).
 */
export function parseDbId(v: unknown): number {
  const n = typeof v === 'string' && /^[1-9][0-9]{0,9}$/.test(v) ? Number(v) : Number.NaN;
  if (!(n <= MAX_DB_ID)) throw new HttpError(400, 'bad id');
  return n;
}

/**
 * An optional reference to a row (parent_id, folder_id): undefined when the body does not name it, null for none, or a JSON
 * number that is a positive integer a serial column can hold. Anything else is 400, also what parseId would coerce.
 */
export function referenceField(body: Body, key: string): number | null | undefined {
  const v = body[key];
  if (v === undefined || v === null) return v;
  if (typeof v !== 'number' || !Number.isInteger(v) || v < 1 || v > MAX_DB_ID) {
    throw new HttpError(400, `${key} must be null or a positive integer`);
  }
  return v;
}

/**
 * A number of rows from the query string, read as Number() reads it: 400 for a finite number that is not whole, which
 * Postgres refuses in a LIMIT. What is not a number, or not finite, is the caller's to replace or clamp (NaN, Infinity).
 */
export function wholeNumber(v: unknown, key: string): number {
  const n = Number(v);
  if (Number.isFinite(n) && !Number.isInteger(n)) throw new HttpError(400, `${key} must be a whole number`);
  return n;
}

/** A null level removes a grant. Only creation allows the field to be absent. */
export function grantLevel(value: unknown, key = 'level'): GrantLevel | null {
  if (value === null) return null;
  const level = GRANT_LEVELS.find((l) => l === value);
  if (!level) throw new HttpError(400, key + ' must be view, edit, full or null');
  return level;
}

export function everyoneField(body: Body): GrantLevel | null | undefined {
  return body.everyone === undefined ? undefined : grantLevel(body.everyone, 'everyone');
}

/** Only an explicit destination folder can supply the new access. */
export function useFolderAccess(body: Body, destination: number | null | undefined): boolean {
  if (body.access === undefined) return false;
  if (body.access !== 'folder' || destination == null)
    throw new HttpError(400, 'access must be folder with a destination folder');
  return true;
}

/** File without rewriting the query, optionally adopting the destination's access. */
export function isPlacementOnly(body: Body): boolean {
  return Object.hasOwn(body, 'folder_id') && Object.keys(body).every((k) => k === 'folder_id' || k === 'access');
}

/** Refuses (400) a body with any key but these. */
export function onlyKeys(body: Body, keys: readonly string[]): void {
  if (!Object.keys(body).every((k) => keys.includes(k))) {
    throw new HttpError(400, `only ${keys.slice(0, -1).join(', ')} and ${keys.at(-1) ?? ''} can be given`);
  }
}

/**
 * A required label, trimmed: not blank, at most max characters (code points), and no NUL, which Postgres cannot store. Blank
 * is what the table's check (name ~ '\S') calls blank: also U+0085, which trim() leaves.
 */
export function requireLabel(body: Body, key: string, max: number): string {
  const label = requireString(body, key).trim();
  if (/^[\s\u0085]*$/.test(label)) throw new HttpError(400, `${key} is required`);
  if (label.includes('\0')) throw new HttpError(400, `${key} must not contain a NUL character`);
  if (Array.from(label).length > max) throw new HttpError(400, `${key} must be at most ${max} characters`);
  return label;
}
