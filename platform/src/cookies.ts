// The session cookie (plan 1.3, package 1 step 4; ADR 0025). The Cookie header is parsed by hand, so the rules below
// are exactly what is written here: a request has a session cookie only when it carries exactly one cookie named
// cubebi_session and its value is exactly 43 base64url characters (32 random bytes). Two such cookies (one of them
// set by something else for this host) mean no session, never a guess at which one is ours.
//
// The cookie is HttpOnly, Secure, SameSite=Strict, Path=/, host-only (no Domain). Strict works with this client: the
// page never needs the cookie, only its same-origin fetch calls. The HTTPS front uses __Host- for the session.
// The database keeps only the SHA-256 of the value (sessions.id_hash), so a copy of the table opens no session.
//
// The names of the three cookies (this one, the sign-in cookies and the signed-out marker of src/signinCookies.ts) come
// from one prefix, CUBEBI_COOKIE_PREFIX (plan 1.4 package 4, D-1.4-s; default cubebi): <prefix>_session,
// <prefix>_signin_<8 hex> and <prefix>_signed_out, so that two applications on one host name (cookies are shared across
// ports, ADR 0025) do not read each other's. src/app.ts makes the names once from the configuration and hands them to
// the session middleware and the sign-in routes; the functions below take them, with the default prefix's names when
// none are given.
import { createHash, randomBytes } from 'node:crypto';

/** The three cookie names of one prefix (src/config.ts checks the prefix: a letter, then letters, digits and _). */
export interface CookieNames {
  /** <prefix>_session */
  session: string;
  /** <prefix>_signin_, followed by 8 hexadecimal characters in a sign-in cookie's name */
  signinPrefix: string;
  /** A sign-in cookie's name: exactly <prefix>_signin_ and 8 lower-case hexadecimal characters. */
  signinName: RegExp;
  /** <prefix>_signed_out */
  marker: string;
}

/** The names of a prefix. Throws on a prefix that CUBEBI_COOKIE_PREFIX's rule refuses (never builds a loose pattern). */
export function cookieNames(prefix: string, https = false): CookieNames {
  if (!/^[A-Za-z][A-Za-z0-9_]{0,31}$/.test(prefix))
    throw new Error('a cookie prefix is a letter, then letters, digits or _');
  return {
    session: `${https ? '__Host-' : ''}${prefix}_session`,
    signinPrefix: `${prefix}_signin_`,
    signinName: new RegExp(`^${prefix}_signin_[0-9a-f]{8}$`),
    marker: `${prefix}_signed_out`,
  };
}

/** The names of the default prefix, cubebi. */
export const DEFAULT_COOKIE_NAMES: CookieNames = cookieNames('cubebi');

export const SESSION_COOKIE = DEFAULT_COOKIE_NAMES.session;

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
export function sessionCookieValue(
  header: string | string[] | undefined,
  names: CookieNames = DEFAULT_COOKIE_NAMES,
): string | null {
  const values = parseCookies(header).get(names.session);
  if (!values || values.length !== 1) return null;
  const value = values[0] ?? '';
  return isToken43(value) ? value : null;
}

/** The Set-Cookie value that sets the session cookie for maxAgeSeconds (whole seconds, at least 0). */
export function sessionCookieHeader(
  value: string,
  maxAgeSeconds: number,
  names: CookieNames = DEFAULT_COOKIE_NAMES,
): string {
  if (!isToken43(value)) throw new Error('a session cookie value is 43 base64url characters');
  if (!Number.isInteger(maxAgeSeconds) || maxAgeSeconds < 0) throw new Error('Max-Age is a whole number of seconds');
  return `${names.session}=${value}; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=${maxAgeSeconds}`;
}

/** The Set-Cookie value that removes the session cookie. */
export function clearSessionCookieHeader(names: CookieNames = DEFAULT_COOKIE_NAMES): string {
  return `${names.session}=; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=0`;
}
