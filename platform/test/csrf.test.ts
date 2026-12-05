import type { Request, Response } from 'express';
import { describe, expect, it } from 'vitest';
import { newToken } from '../src/cookies.js';
import { CSRF_REFUSAL, csrfAllows, csrfGuard, type CsrfRequest } from '../src/csrf.js';

const ORIGIN = 'http://127.0.0.1:18550';
const TOKEN = newToken(); // made up for this run
const OTHER = newToken();

/** A request that passes: POST with the token, the public Origin and Sec-Fetch-Site same-origin. */
function req(method = 'POST', headers: Record<string, string | string[] | undefined> = {}): CsrfRequest {
  return {
    method,
    headers: { 'x-csrf-token': TOKEN, origin: ORIGIN, 'sec-fetch-site': 'same-origin', ...headers },
  };
}

describe('csrfAllows', () => {
  it.each(['GET', 'HEAD', 'OPTIONS'])('lets %s through without any header or session', (method) => {
    expect(csrfAllows({ method, headers: {} }, undefined, ORIGIN)).toBe(true);
  });

  it.each(['POST', 'PUT', 'PATCH', 'DELETE'])('lets %s through with the token, the origin and same-origin', (m) => {
    expect(csrfAllows(req(m), TOKEN, ORIGIN)).toBe(true);
  });

  it('lets it through when the browser sends no Sec-Fetch-Site', () => {
    expect(csrfAllows(req('POST', { 'sec-fetch-site': undefined }), TOKEN, ORIGIN)).toBe(true);
  });

  it.each<[string, Record<string, string | string[] | undefined>, string | undefined]>([
    ['no session', {}, undefined],
    ['a session with an empty token', {}, ''],
    ['no X-CSRF-Token', { 'x-csrf-token': undefined }, TOKEN],
    ['an empty X-CSRF-Token', { 'x-csrf-token': '' }, TOKEN],
    ['another session token', { 'x-csrf-token': OTHER }, TOKEN],
    [
      'the token with one character changed',
      { 'x-csrf-token': `${TOKEN.slice(0, -1)}${TOKEN.endsWith('A') ? 'B' : 'A'}` },
      TOKEN,
    ],
    ['the token cut short', { 'x-csrf-token': TOKEN.slice(0, -1) }, TOKEN],
    ['the token with more after it', { 'x-csrf-token': `${TOKEN}x` }, TOKEN],
    ['the token sent twice', { 'x-csrf-token': [TOKEN, TOKEN] }, TOKEN],
    [
      'the token in another case',
      { 'x-csrf-token': TOKEN.toUpperCase() === TOKEN ? TOKEN.toLowerCase() : TOKEN.toUpperCase() },
      TOKEN,
    ],
    ['no Origin', { origin: undefined }, TOKEN],
    ['Origin null', { origin: 'null' }, TOKEN],
    ['Origin on another port of 127.0.0.1 (D-1.3-j)', { origin: 'http://127.0.0.1:18456' }, TOKEN],
    ['Origin localhost', { origin: 'http://localhost:18550' }, TOKEN],
    ['Origin [::1]', { origin: 'http://[::1]:18550' }, TOKEN],
    ['Origin https', { origin: 'https://127.0.0.1:18550' }, TOKEN],
    ['Origin with a trailing slash', { origin: `${ORIGIN}/` }, TOKEN],
    ['Origin of another site', { origin: 'http://evil.example' }, TOKEN],
    ['Origin sent twice', { origin: [ORIGIN, ORIGIN] }, TOKEN],
    ['Sec-Fetch-Site same-site (another port)', { 'sec-fetch-site': 'same-site' }, TOKEN],
    ['Sec-Fetch-Site cross-site', { 'sec-fetch-site': 'cross-site' }, TOKEN],
    ['Sec-Fetch-Site none', { 'sec-fetch-site': 'none' }, TOKEN],
    ['Sec-Fetch-Site empty', { 'sec-fetch-site': '' }, TOKEN],
    ['Sec-Fetch-Site sent twice', { 'sec-fetch-site': ['same-origin', 'same-origin'] }, TOKEN],
  ])('refuses a POST with %s', (_label, headers, sessionToken) => {
    expect(csrfAllows(req('POST', headers), sessionToken, ORIGIN)).toBe(false);
  });

  it.each(['PUT', 'PATCH', 'DELETE', 'CONNECT', 'TRACE', 'PROPFIND', 'get', 'post'])(
    'checks every other method (%s): refused without the token',
    (m) => {
      expect(csrfAllows(req(m, { 'x-csrf-token': undefined }), TOKEN, ORIGIN)).toBe(false);
    },
  );
});

describe('csrfGuard (the middleware)', () => {
  /** Runs the guard on a request; answers what it did. */
  function run(r: CsrfRequest, sessionToken: string | undefined): { next: boolean; status?: number; body?: unknown } {
    const out: { next: boolean; status?: number; body?: unknown } = { next: false };
    const res = {
      status(code: number) {
        out.status = code;
        return this;
      },
      json(body: unknown) {
        out.body = body;
        return this;
      },
    };
    csrfGuard(ORIGIN, () => sessionToken)(r as unknown as Request, res as unknown as Response, () => {
      out.next = true;
    });
    return out;
  }

  it('passes a good request on', () => {
    expect(run(req(), TOKEN)).toEqual({ next: true });
  });

  it('answers 403 {"error":"Request refused"} to a refused one, and does not pass it on', () => {
    expect(run(req('POST', { origin: undefined }), TOKEN)).toEqual({ next: false, status: 403, body: CSRF_REFUSAL });
    expect(run(req('DELETE', { 'x-csrf-token': OTHER }), TOKEN)).toEqual({
      next: false,
      status: 403,
      body: { error: 'Request refused' },
    });
  });
});
