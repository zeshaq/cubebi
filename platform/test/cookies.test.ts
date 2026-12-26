import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  SESSION_COOKIE,
  clearSessionCookieHeader,
  cookieNames,
  isToken43,
  newToken,
  parseCookies,
  sessionCookieHeader,
  sessionCookieValue,
  sessionIdHash,
} from '../src/cookies.js';

// Made-up cookie values, generated for this run.
const V = newToken();
const W = newToken();

describe('tokens', () => {
  it('are 43 base64url characters (32 random bytes), never the same twice', () => {
    const seen = new Set<string>();
    for (let i = 0; i < 100; i++) {
      const t = newToken();
      expect(t).toMatch(/^[A-Za-z0-9_-]{43}$/);
      expect(Buffer.from(t, 'base64url').length).toBe(32);
      seen.add(t);
    }
    expect(seen.size).toBe(100);
  });

  it('id_hash is the SHA-256 of the cookie value (32 bytes)', () => {
    const h = sessionIdHash(V);
    expect(h.length).toBe(32);
    expect(h.equals(createHash('sha256').update(V).digest())).toBe(true);
    expect(sessionIdHash(W).equals(h)).toBe(false);
  });

  it.each(['', 'a'.repeat(42), 'a'.repeat(44), `${'a'.repeat(42)}=`, `${'a'.repeat(42)}+`, `${'a'.repeat(42)}/`])(
    'isToken43 refuses %j',
    (v) => {
      expect(isToken43(v)).toBe(false);
    },
  );
});

describe('the Cookie header, parsed by hand', () => {
  it('reads every pair, in order, trimming spaces and tabs, splitting at the first =', () => {
    const c = parseCookies(' a=1;b = 2 ;\tc=x=y; noequals; =nameless; a=3');
    expect([...c.entries()]).toEqual([
      ['a', ['1', '3']],
      ['b', ['2']],
      ['c', ['x=y']],
    ]);
    expect(parseCookies(undefined).size).toBe(0);
    expect(parseCookies('').size).toBe(0);
  });

  it('names are case-sensitive', () => {
    expect(parseCookies('Cubebi_Session=1').get(SESSION_COOKIE)).toBeUndefined();
  });
});

describe('the session cookie', () => {
  it.each([
    ['alone', `${SESSION_COOKIE}=${V}`],
    ['first', `${SESSION_COOKIE}=${V}; other=1`],
    ['in the middle', `a=1; ${SESSION_COOKIE}=${V}; b=2`],
    ['last', `a=1; ${SESSION_COOKIE}=${V}`],
    ['with spaces around it', `a=1;  ${SESSION_COOKIE} = ${V}  ; b=2`],
    ['beside a cookie whose value contains its name', `kc=${SESSION_COOKIE}=${W}; ${SESSION_COOKIE}=${V}`],
    ['beside a longer name', `${SESSION_COOKIE}x=${W}; ${SESSION_COOKIE}=${V}`],
  ])('is found %s', (_label, header) => {
    expect(sessionCookieValue(header)).toBe(V);
  });

  it('is found in a header sent twice (an array)', () => {
    expect(sessionCookieValue(['a=1', `${SESSION_COOKIE}=${V}`])).toBe(V);
  });

  it.each([
    ['no Cookie header', undefined],
    ['an empty header', ''],
    ['another cookie only', 'other=1'],
    ['two cubebi_session cookies with different values', `${SESSION_COOKIE}=${V}; ${SESSION_COOKIE}=${W}`],
    ['two cubebi_session cookies with the same value', `${SESSION_COOKIE}=${V}; a=1; ${SESSION_COOKIE}=${V}`],
    ['two in a header sent twice', [`${SESSION_COOKIE}=${V}`, `${SESSION_COOKIE}=${W}`]],
    ['a second one with an empty value', `${SESSION_COOKIE}=${V}; ${SESSION_COOKIE}=`],
    ['an empty value', `${SESSION_COOKIE}=`],
    ['42 characters', `${SESSION_COOKIE}=${V.slice(1)}`],
    ['44 characters', `${SESSION_COOKIE}=${V}A`],
    ['a character outside base64url', `${SESSION_COOKIE}=${V.slice(1)}+`],
    ['padding', `${SESSION_COOKIE}=${V.slice(1)}=`],
    ['quotes', `${SESSION_COOKIE}="${V.slice(2)}"`],
    ['an inner space', `${SESSION_COOKIE}=${V.slice(0, 20)} ${V.slice(21)}`],
    ['the name in another case', `CUBEBI_SESSION=${V}`],
  ])('is absent with %s', (_label, header) => {
    expect(sessionCookieValue(header)).toBeNull();
  });

  it('is set HttpOnly, Secure, SameSite=Strict, Path=/, Max-Age, host-only (no Domain)', () => {
    expect(sessionCookieHeader(V, 36000)).toBe(
      `${SESSION_COOKIE}=${V}; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=36000`,
    );
    expect(sessionCookieHeader(V, 0)).toMatch(/; Max-Age=0$/);
    expect(sessionCookieHeader(V, 10).toLowerCase()).not.toContain('domain');
  });

  it('is never set with a bad value or Max-Age', () => {
    expect(() => sessionCookieHeader(`${V}; Domain=evil.example`, 10)).toThrow();
    expect(() => sessionCookieHeader('', 10)).toThrow();
    expect(() => sessionCookieHeader(V, -1)).toThrow();
    expect(() => sessionCookieHeader(V, 1.5)).toThrow();
    expect(() => sessionCookieHeader(V, Number.NaN)).toThrow();
  });

  it('is removed with the same attributes and Max-Age=0', () => {
    expect(clearSessionCookieHeader()).toBe(`${SESSION_COOKIE}=; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=0`);
  });
});

describe('HTTPS session cookie policy', () => {
  const names = cookieNames('cubebi', true);
  const attrs = 'HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=';

  it('issues and clears a host-only cookie at the root path', () => {
    expect(sessionCookieHeader(V, 60, names)).toBe(`__Host-cubebi_session=${V}; ${attrs}60`);
    expect(clearSessionCookieHeader(names)).toBe(`__Host-cubebi_session=; ${attrs}0`);
    expect(sessionCookieValue(`__Host-cubebi_session=${V}`, names)).toBe(V);
    expect(sessionCookieValue(`cubebi_session=${V}`, names)).toBeNull();
  });

  it('refuses ambiguous names even when a browser sends separate cookie fields', () => {
    const first = `${names.session}=${V}`;
    const second = `${names.session}=${W}`;
    expect(sessionCookieValue([first, second], names)).toBeNull();
    expect(sessionCookieValue(`${second}; ${first}`, names)).toBeNull();
    expect(sessionCookieValue([first, first], names)).toBeNull();
  });
});
