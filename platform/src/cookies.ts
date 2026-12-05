// The session cookie (plan 1.3, package 1 step 4; ADR 0025). The Cookie header is parsed by hand, so the rules below
// are exactly what is written here: a request has a session cookie only when it carries exactly one cookie named
// cubebi_session and its value is exactly 43 base64url characters (32 random bytes). Two such cookies (one of them
// set by something else for this host) mean no session, never a guess at which one is ours.
//
// The cookie is HttpOnly, Secure, SameSite=Strict, Path=/, host-only (no Domain). Strict works with this client: the
// page never needs the cookie, only its same-origin fetch calls. The __Host- prefix waits for task 6.1.5 (D-1.3-g).
// The database keeps only the SHA-256 of the value (sessions.id_hash), so a copy of the table opens no session.
import { createHash, randomBytes } from 'node:crypto';

export const SESSION_COOKIE = 'cubebi_session';

/** 43 base64url characters: the unpadded encoding of 32 bytes. */
const TOKEN_43 = /^[A-Za-z0-9_-]{43}$/;

/** A new random value of 32 bytes as 43 base64url characters: a session cookie's value or a CSRF token. */
export function newToken(): string {
  return randomBytes(32).toString('base64url');
}

/** Whether a value is exactly 43 base64url characters. */
export function isToken43(value: string): boolean {
  return TOKEN_43.test(value);
}

/** sessions.id_hash for a cookie value: its SHA-256 (32 bytes). */
export function sessionIdHash(value: string): Buffer {
  return createHash('sha256').update(value, 'utf8').digest();
}

/**
 * Every cookie of a Cookie header, by name, in the order sent: pairs separated by ';', each split at its first '=',
 * name and value trimmed of spaces and tabs. A pair without '=' has no name and is skipped. Names are case-sensitive.
 * An array (a header sent more than once) is read as one header joined by ';'.
 */
export function parseCookies(header: string | string[] | undefined): Map<string, string[]> {
  const cookies = new Map<string, string[]>();
  const text = Array.isArray(header) ? header.join(';') : (header ?? '');
  for (const pair of text.split(';')) {
    const eq = pair.indexOf('=');
    if (eq < 0) continue;
    const name = pair.slice(0, eq).replace(/^[ \t]+|[ \t]+$/g, '');
    const value = pair.slice(eq + 1).replace(/^[ \t]+|[ \t]+$/g, '');
    if (name === '') continue;
    const list = cookies.get(name);
    if (list) list.push(value);
    else cookies.set(name, [value]);
  }
  return cookies;
}

/** The session cookie's value, or null: none, more than one, or a value that is not exactly 43 base64url characters. */
export function sessionCookieValue(header: string | string[] | undefined): string | null {
  const values = parseCookies(header).get(SESSION_COOKIE);
  if (!values || values.length !== 1) return null;
  const value = values[0] ?? '';
  return isToken43(value) ? value : null;
}

/** The Set-Cookie value that sets the session cookie for maxAgeSeconds (whole seconds, at least 0). */
export function sessionCookieHeader(value: string, maxAgeSeconds: number): string {
  if (!isToken43(value)) throw new Error('a session cookie value is 43 base64url characters');
  if (!Number.isInteger(maxAgeSeconds) || maxAgeSeconds < 0) throw new Error('Max-Age is a whole number of seconds');
  return `${SESSION_COOKIE}=${value}; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=${maxAgeSeconds}`;
}

/** The Set-Cookie value that removes the session cookie. */
export function clearSessionCookieHeader(): string {
  return `${SESSION_COOKIE}=; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=0`;
}
