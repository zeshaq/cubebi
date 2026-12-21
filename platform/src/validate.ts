// Checks of ids and request bodies. Every refusal is an HttpError with status 400.
import { HttpError } from './errors.js';

/** A request body after the JSON parser: always an object (server.ts turns a missing body into {}). */
export type Body = Record<string, unknown>;

/**
 * An id from the path or the body: a positive integer, else 400 "bad id". As before the rewrite, the value goes
 * through Number(), so ' 5 ', '0x10', '1e3' and true are accepted as 5, 16, 1000 and 1.
 */
export function parseId(v: unknown): number {
  const n = Number(v);
  if (!Number.isInteger(n) || n < 1) throw new HttpError(400, 'bad id');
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
