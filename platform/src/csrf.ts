// The CSRF check (plan 1.3, package 1 step 5; ADR 0025), mounted by packages 2 and 4. For every method other than
// GET, HEAD and OPTIONS a request is refused (403 {"error":"Request refused"}) unless all of these hold:
//   - the header X-CSRF-Token equals the session's token (compared in constant time);
//   - Origin is present and equals the origin of CUBEBI_PUBLIC_URL exactly;
//   - Sec-Fetch-Site, when the browser sends it, is same-origin.
// Rejected: the double-submit cookie (a listener on another port of the same host can set a cookie for it,
// D-1.3-j), and SameSite alone (a page on another port is same-site).
import { timingSafeEqual } from 'node:crypto';
import type { NextFunction, Request, RequestHandler, Response } from 'express';

/** The methods that change nothing and are never checked. */
export const SAFE_METHODS: ReadonlySet<string> = new Set(['GET', 'HEAD', 'OPTIONS']);

/** The answer to a refused request: the same for every reason, so it says nothing about which check failed. */
export const CSRF_REFUSAL = { error: 'Request refused' } as const;

/** What the check reads of a request. Headers as Node gives them (lower-case names). */
export interface CsrfRequest {
  method: string;
  headers: Readonly<Record<string, string | string[] | undefined>>;
}

/** The one value of a header, or undefined when it is missing or sent more than once. */
function single(value: string | string[] | undefined): string | undefined {
  if (Array.isArray(value)) return value.length === 1 ? value[0] : undefined;
  return value;
}

/** Constant-time equality of two strings (of any length; unequal lengths are unequal). */
function sameText(a: string, b: string): boolean {
  const x = Buffer.from(a, 'utf8');
  const y = Buffer.from(b, 'utf8');
  return x.length === y.length && timingSafeEqual(x, y);
}

/**
 * Whether a request passes the CSRF check. sessionToken is the session's CSRF token, or undefined without a session
 * (then every unsafe request is refused). publicOrigin is the origin of CUBEBI_PUBLIC_URL (config.publicUrl).
 */
export function csrfAllows(req: CsrfRequest, sessionToken: string | undefined, publicOrigin: string): boolean {
  if (SAFE_METHODS.has(req.method)) return true;
  const token = single(req.headers['x-csrf-token']);
  const origin = single(req.headers.origin);
  const site = req.headers['sec-fetch-site'];
  if (sessionToken === undefined || sessionToken === '' || token === undefined) return false;
  if (!sameText(token, sessionToken)) return false;
  if (origin === undefined || origin !== publicOrigin) return false;
  if (site !== undefined && single(site) !== 'same-origin') return false;
  return true;
}

/**
 * The middleware. tokenOf reads the session's CSRF token from the request (the session middleware of package 2
 * puts the loaded session where it can find it); undefined means no session.
 */
export function csrfGuard(
  publicOrigin: string,
  tokenOf: (req: Request, res: Response) => string | undefined,
): RequestHandler {
  return (req: Request, res: Response, next: NextFunction) => {
    if (csrfAllows(req, tokenOf(req, res), publicOrigin)) {
      next();
      return;
    }
    res.status(403).json(CSRF_REFUSAL);
  };
}
