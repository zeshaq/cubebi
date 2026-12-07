// The two cookies of the sign-in (plan 1.3, package 2 steps 4, 6 and 9; ADR 0025), besides the session cookie
// (src/cookies.ts). Both are sealed (src/seal.ts) with the cookie's own name as associated data, so a value moved to
// another cookie does not open, and the browser cannot read or change what they hold. No token is in either: the
// sign-in cookie holds the state, nonce and PKCE verifier of one sign-in in progress; the marker holds a time.
//
// - The sign-in cookie, cubebi_signin_<first 8 hexadecimal characters of the SHA-256 of state> (so two tabs can sign
//   in at once): {state, nonce, verifier, return_to, issued_at, min_auth_time, retried}. HttpOnly; Secure;
//   SameSite=Lax (it must come back with Keycloak's top-level redirect to the callback); Path=/api/auth; Max-Age=600.
// - The signed-out marker, cubebi_signed_out: {signed_out_at}, set by every sign-out. Its time is the earliest
//   acceptable auth_time of the next sign-in from that browser; only a callback that succeeded expires it. HttpOnly;
//   Secure; SameSite=Lax; Path=/api/auth; Max-Age=36000 (it outlives any Keycloak session it guards against).
import { createHash, randomBytes } from 'node:crypto';
import { parseCookies } from './cookies.js';
import type { Sealer } from './seal.js';

export const SIGNIN_PREFIX = 'cubebi_signin_';
export const MARKER_COOKIE = 'cubebi_signed_out';
/** A sign-in cookie's name. */
export const SIGNIN_NAME = /^cubebi_signin_[0-9a-f]{8}$/;

export const SIGNIN_LIMITS = {
  /** A sign-in must come back within 10 minutes (the cookie's Max-Age, and the age checked inside it). */
  maxAgeMs: 10 * 60 * 1000,
  /** The login route keeps at most this many earlier sign-ins besides the new one (S10). */
  keepEarlier: 3,
  /** The marker lasts 10 hours, as long as any Keycloak session it guards against (D-1.3-c). */
  markerMaxAgeSeconds: 36000,
} as const;

/** What a sign-in cookie holds. Times: issued_at in milliseconds of the platform's clock, min_auth_time in seconds. */
export interface SigninState {
  state: string;
  nonce: string;
  verifier: string;
  return_to: string;
  issued_at: number;
  /** The earliest acceptable auth_time (exclusive), in whole seconds, or null. */
  min_auth_time: number | null;
  /** Whether this sign-in is the one retry with prompt=login (step 6). */
  retried: boolean;
}

/** 32 random bytes as 43 base64url characters: a state, a nonce or a PKCE verifier. */
export function randomValue(): string {
  return randomBytes(32).toString('base64url');
}

/** The name of a sign-in's cookie: cubebi_signin_ and the first 8 hexadecimal characters of the SHA-256 of state. */
export function signinCookieName(state: string): string {
  return SIGNIN_PREFIX + createHash('sha256').update(state, 'utf8').digest('hex').slice(0, 8);
}

const ATTRS = 'HttpOnly; Secure; SameSite=Lax; Path=/api/auth';

export function signinCookieHeader(sealer: Sealer, s: SigninState): string {
  const name = signinCookieName(s.state);
  return `${name}=${sealer.sealText('signin-cookie', JSON.stringify(s), name)}; ${ATTRS}; Max-Age=${SIGNIN_LIMITS.maxAgeMs / 1000}`;
}

/** Expires a cookie of the sign-in's path (a sign-in cookie or the marker). */
export function expireHeader(name: string): string {
  return `${name}=; ${ATTRS}; Max-Age=0`;
}

export function markerHeader(sealer: Sealer, signedOutAt: number): string {
  const value = sealer.sealText('signed-out-marker', JSON.stringify({ signed_out_at: signedOutAt }), MARKER_COOKIE);
  return `${MARKER_COOKIE}=${value}; ${ATTRS}; Max-Age=${SIGNIN_LIMITS.markerMaxAgeSeconds}`;
}

const isInt = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v);
const isText = (v: unknown): v is string => typeof v === 'string';

/** Opens a sign-in cookie's value under its name; null when it does not open or does not hold a sign-in. */
export function openSignin(sealer: Sealer, name: string, value: string): SigninState | null {
  const text = sealer.openText('signin-cookie', value, name);
  if (text === null) return null;
  let v: unknown;
  try {
    v = JSON.parse(text);
  } catch {
    return null;
  }
  if (typeof v !== 'object' || v === null) return null;
  const s = v as Record<string, unknown>;
  if (!isText(s.state) || !isText(s.nonce) || !isText(s.verifier) || !isText(s.return_to)) return null;
  if (!isInt(s.issued_at) || !(s.min_auth_time === null || isInt(s.min_auth_time)) || typeof s.retried !== 'boolean') {
    return null;
  }
  return {
    state: s.state,
    nonce: s.nonce,
    verifier: s.verifier,
    return_to: s.return_to,
    issued_at: s.issued_at,
    min_auth_time: s.min_auth_time,
    retried: s.retried,
  };
}

/** Whether a sign-in is younger than 10 minutes at nowMs (an issued_at in the future is not). */
export function isYoung(s: SigninState, nowMs: number): boolean {
  return s.issued_at <= nowMs && nowMs - s.issued_at < SIGNIN_LIMITS.maxAgeMs;
}

/**
 * The marker of a Cookie header: 'absent'; the time it holds; or 'unreadable' when it does not open, does not hold
 * a time, or comes more than once (two cookies of that name: one of them set by something else, D-1.3-j).
 */
export function readMarker(sealer: Sealer, header: string | string[] | undefined): 'absent' | 'unreadable' | number {
  const values = parseCookies(header).get(MARKER_COOKIE);
  if (!values) return 'absent';
  if (values.length !== 1) return 'unreadable';
  const text = sealer.openText('signed-out-marker', values[0] ?? '', MARKER_COOKIE);
  if (text === null) return 'unreadable';
  try {
    const v = JSON.parse(text) as { signed_out_at?: unknown };
    return isInt(v.signed_out_at) ? v.signed_out_at : 'unreadable';
  } catch {
    return 'unreadable';
  }
}

/** The names of the sign-in cookies of a Cookie header, each with its values (more than one when sent twice). */
export function signinCookies(header: string | string[] | undefined): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const [name, values] of parseCookies(header)) if (SIGNIN_NAME.test(name)) out.set(name, values);
  return out;
}

/** The return address (step 5): kept only when it matches; anything else becomes #/dashboards. */
export const RETURN_TO = /^#\/[A-Za-z0-9_/-]{0,200}$/;
export const DEFAULT_RETURN_TO = '#/dashboards';

export function returnTo(value: unknown): string {
  return typeof value === 'string' && RETURN_TO.test(value) ? value : DEFAULT_RETURN_TO;
}
