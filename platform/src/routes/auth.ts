// The sign-in routes (plan 1.3, package 2 steps 4 to 9; ADR 0025):
//   GET  /api/auth/login?return_to=<hash route>   starts a sign-in (302 to the identity provider: CubeBI's own
//                                                   Keycloak by default, plan 1.4 package 4), or goes back if signed in
//   GET  /api/auth/callback                         the provider's redirect: redeems the code, creates the session
//   GET  /api/me                                    the signed-in person, their role and permissions, the CSRF token
//   POST /api/auth/logout                           ends this session and this browser's Keycloak session
//   POST /api/auth/logout-everywhere                ends every session of this user, then revokes each in parallel
// They are mounted on their own router, case-sensitive and strict, before the JSON body parser, so their behaviour does
// not depend on either. Errors are answered with fixed bodies or fixed codes and logged through src/authLog.ts only
// (rule 3), never through wrap() or the last error handler. Every answer is marked Cache-Control: no-store. Every URL
// they build is made from CUBEBI_PUBLIC_URL and the provider's configured addresses (src/config.ts), never from the
// request's Host (rule 4). The cookies' names come from CUBEBI_COOKIE_PREFIX (d.cookies).
// The audit log (plan 1.7 package 1, ADR 0032): a sign-in's record is written in the store's sign-in transaction
// (src/session.ts); a failed sign-in is recorded only on the four failures after the code was redeemed, which carry a
// subject Keycloak vouched for (no_sid, no_refresh_token, auth_time, store; every earlier failure stays in the auth log
// only); a sign-out and a sign-out everywhere after their transactions have committed. Those records are written after
// the fact (AuditLog.after): never blocking, and the answer is the same whether or not they could be written. A sign-out
// that deletes a row holding a view-as context (plan 1.4 package 8, ADR 0036) writes one view-as.stop record (reason
// signed-out) per such row, beside its own record, which is unchanged.
import express, { type Express, type Request, type Response } from 'express';
import { viewAsEndRecorder, type AuditLog, type SignInFailureReason } from '../audit.js';
import { writeAuthLog, type AuthLogSink } from '../authLog.js';
import {
  clearSessionCookieHeader,
  newToken,
  type CookieNames,
  sessionCookieHeader,
  sessionCookieValue,
  sessionIdHash,
} from '../cookies.js';
import { CSRF_REFUSAL, csrfAllows } from '../csrf.js';
import { classifyCallError, pkceChallenge, type Oidc, type Tokens } from '../oidc.js';
import { PATHS, permissionsOf } from '../permissions.js';
import { rolesFromClaim } from '../roles.js';
import { sealTokens, openTokens } from '../sessionTokens.js';
import type { Sealer } from '../seal.js';
import { identityFor } from '../viewAs.js';
import {
  CHECK_LIMITS,
  guarded,
  NOT_SIGNED_IN,
  sessionOf,
  type Clock,
  type SessionChecker,
  type SessionStoreApi,
} from '../session.js';
import {
  AuthTimeBeforeCutoff,
  failureCode,
  type CreatedSession,
  type SealedSessionToken,
  type SignedOutSession,
} from '../sessionStore.js';
import {
  expireHeader,
  isYoung,
  markerHeader,
  openSignin,
  randomValue,
  readMarker,
  returnTo,
  SIGNIN_LIMITS,
  signinCookieHeader,
  signinCookieName,
  signinCookies,
  type SigninState,
} from '../signinCookies.js';

/** The sign-in error codes the client's sign-in page knows (step 6). */
export type SigninError = 'state' | 'expired' | 'denied' | 'failed';

export interface AuthDeps {
  governed?: boolean;
  linkHosts?: string[];
  timeZones?: string[];
  publicUrl: string;
  /** The names of the three cookies, from CUBEBI_COOKIE_PREFIX (src/cookies.ts; plan 1.4 package 4, D-1.4-s). */
  cookies: CookieNames;
  store: SessionStoreApi;
  sealer: Sealer;
  oidc: Pick<Oidc, 'authorizationUrl' | 'redeem' | 'revoke'>;
  checker: SessionChecker;
  clock: Clock;
  log: AuthLogSink;
  /** The audit log's after-the-fact writer (src/audit.ts). */
  audit: Pick<AuditLog, 'after'>;
}

/** The query string of a request as sent (after the first '?'), or ''. */
function rawQuery(req: Request): string {
  const i = req.originalUrl.indexOf('?');
  return i < 0 ? '' : req.originalUrl.slice(i + 1);
}

const seconds = (ms: number): number => Math.floor(ms / 1000);

export function registerAuth(app: Express, d: AuthDeps): void {
  const publicHostPort = new URL(d.publicUrl).host;
  const publicOrigin = new URL(d.publicUrl).origin;
  const router = express.Router({ caseSensitive: true, strict: true });
  const toSignInPage = (code: SigninError): string => `${d.publicUrl}/#/sign-in?error=${code}`;
  const redirect = (res: Response, location: string, cookies: string[] = []): void => {
    if (cookies.length) res.append('Set-Cookie', cookies);
    res.set('Cache-Control', 'no-store').redirect(302, location);
  };
  const failedNavigation = (res: Response): void => redirect(res, toSignInPage('failed'));

  const revokeOpened = async (opened: Buffer): Promise<void> => {
    try {
      const outcome = await Promise.race([
        d.oidc.revoke(opened.toString('utf8')).then(() => 'ok' as const),
        d.clock.sleep(CHECK_LIMITS.callLimitMs).then(() => 'timeout' as const),
      ]);
      writeAuthLog(d.log, outcome === 'ok' ? 'sign-out revocation ok' : 'sign-out revocation failed: timeout');
    } catch (e) {
      writeAuthLog(d.log, `sign-out revocation failed: ${classifyCallError(e).code}`);
    }
  };

  const revokeSealed = async (sealed: SealedSessionToken[]): Promise<void> => {
    const opened: Buffer[] = [];
    for (const token of sealed) {
      const value = openTokens(d.sealer, token.idHash, token.refreshEnc);
      if (value) opened.push(Buffer.from(value.refresh));
      else writeAuthLog(d.log, 'sign-out revocation skipped: unreadable');
    }
    await Promise.all(opened.map((value) => revokeOpened(value)));
  };

  const finishSignOut = (req: Request, res: Response): void => {
    const cookies = [clearSessionCookieHeader(d.cookies), markerHeader(d.sealer, seconds(d.clock.now()), d.cookies)];
    for (const name of signinCookies(req.headers.cookie, d.cookies).keys()) cookies.push(expireHeader(name));
    res.append('Set-Cookie', cookies).status(200).json({});
  };

  /** A new sign-in: its cookie and the authorization URL (step 4). */
  const startSignin = async (
    returnAddress: string,
    minAuthTime: number | null,
    retried: boolean,
    promptLogin: boolean,
  ): Promise<{ cookie: string; location: string }> => {
    const s: SigninState = {
      state: randomValue(),
      nonce: randomValue(),
      verifier: randomValue(),
      return_to: returnAddress,
      issued_at: d.clock.now(),
      min_auth_time: minAuthTime,
      retried,
    };
    const location = d.oidc.authorizationUrl({
      state: s.state,
      nonce: s.nonce,
      codeChallenge: await pkceChallenge(s.verifier),
      promptLogin,
    });
    return { cookie: signinCookieHeader(d.sealer, s, d.cookies), location };
  };

  // ---- GET /api/auth/login (step 4) ----------------------------------------------------------------------------------
  router.get(
    '/api/auth/login',
    guarded(
      d.log,
      async (req, res) => {
        // Another name the proxy accepts: the same path and query on the one address, nothing set (D-1.3-a).
        if (req.headers.host !== publicHostPort) {
          const q = rawQuery(req);
          redirect(res, `${d.publicUrl}/api/auth/login${q ? `?${q}` : ''}`);
          return;
        }
        const back = returnTo(req.query.return_to);
        // Already signed in (any unexpired row, no check with Keycloak): back to the app, no new sign-in, so other
        // tabs keep their CSRF token.
        const current = sessionCookieValue(req.headers.cookie, d.cookies);
        const currentSession = current ? await d.store.load(sessionIdHash(current)) : null;
        if (currentSession) {
          redirect(res, `${d.publicUrl}/${back}`);
          return;
        }
        // A session cookie without a loadable row (deleted by a sign-out still waiting for revocation, or idle, expired,
        // ended by a check, emptied by a restore): require a fresh password, so a sign-out holds even if its revocation
        // fails. The committed sign-out cut-off, not a later login-start timestamp,
        // supplies the callback's minimum: a password entered in the same second as login start remains valid.
        const staleSessionCookie = current !== null && currentSession === null;
        const cookies: string[] = [];
        // The earlier sign-ins of this browser: drop those that do not open or are older than 10 minutes, and any
        // name sent twice; keep the newest three besides the new one (S10).
        const now = d.clock.now();
        const kept: { name: string; issuedAt: number }[] = [];
        for (const [name, values] of signinCookies(req.headers.cookie, d.cookies)) {
          const s = values.length === 1 ? openSignin(d.sealer, name, values[0] ?? '') : null;
          if (s && s.state && signinCookieName(s.state, d.cookies) === name && isYoung(s, now)) {
            kept.push({ name, issuedAt: s.issued_at });
          } else cookies.push(expireHeader(name));
        }
        kept.sort((a, b) => b.issuedAt - a.issuedAt);
        for (const k of kept.slice(SIGNIN_LIMITS.keepEarlier)) cookies.push(expireHeader(k.name));
        // The signed-out marker (D-1.3-k): its time becomes the earliest acceptable auth_time, and the request asks
        // for the password. One that does not open (a rotated key, a damaged or planted value, two of them) fails
        // closed with now, and is replaced by a marker that holds now, which is at least as strict (it is never
        // expired here; only a callback that succeeded expires it).
        const marker = readMarker(d.sealer, req.headers.cookie, d.cookies);
        let minAuthTime: number | null = null;
        if (typeof marker === 'number') minAuthTime = marker;
        else if (marker === 'unreadable') {
          minAuthTime = seconds(now);
          cookies.push(markerHeader(d.sealer, minAuthTime, d.cookies));
        }
        const started = await startSignin(back, minAuthTime, false, marker !== 'absent' || staleSessionCookie);
        cookies.push(started.cookie);
        redirect(res, started.location, cookies);
      },
      failedNavigation,
    ),
  );

  // ---- GET /api/auth/callback (step 6) -------------------------------------------------------------------------------
  router.get(
    '/api/auth/callback',
    guarded(
      d.log,
      async (req, res) => {
        // Only on the one address: no cookie of the app is ever read or set for another name (pass 2 S2).
        if (req.headers.host !== publicHostPort) {
          writeAuthLog(d.log, 'sign-in failed: failed (host)');
          redirect(res, toSignInPage('failed'));
          return;
        }
        const query = rawQuery(req);
        const params = new URLSearchParams(query);
        const fail = (code: SigninError, why: string, cookieName?: string): void => {
          writeAuthLog(d.log, `sign-in failed: ${code} (${why})`);
          redirect(res, toSignInPage(code), cookieName ? [expireHeader(cookieName)] : []);
        };
        const states = params.getAll('state');
        const state = states.length === 1 ? (states[0] ?? '') : '';
        if (state === '') return fail('state', 'no_state');
        const name = signinCookieName(state, d.cookies);
        const values = signinCookies(req.headers.cookie, d.cookies).get(name);
        if (!values) return fail('state', 'no_cookie');
        if (values.length !== 1) return fail('state', 'two_cookies', name);
        const signin = openSignin(d.sealer, name, values[0] ?? '');
        if (!signin) return fail('state', 'unreadable', name);
        // The comparison the cookie's name alone does not make.
        if (signin.state !== state) return fail('state', 'other_state', name);
        const now = d.clock.now();
        if (!isYoung(signin, now)) return fail('expired', 'expired', name);

        // The earliest acceptable auth_time: the later of the sign-in's own and the marker that comes with this
        // callback (gate P pass 7 S1: a sign-in started before a sign-out). A marker that does not open, or two of
        // them, counts as now.
        const marker = readMarker(d.sealer, req.headers.cookie, d.cookies);
        const markerTime = marker === 'absent' ? null : marker === 'unreadable' ? seconds(now) : marker;
        const floors = [signin.min_auth_time, markerTime].filter((t): t is number => t !== null);
        const minAuthTime = floors.length ? Math.max(...floors) : null;

        let tokens: Tokens;
        try {
          const url = new URL(`${d.publicUrl}/api/auth/callback${query ? `?${query}` : ''}`);
          tokens = await d.oidc.redeem(url, { verifier: signin.verifier, state: signin.state, nonce: signin.nonce });
        } catch (e) {
          const f = classifyCallError(e);
          return fail(f.code === 'access_denied' ? 'denied' : 'failed', f.code, name);
        }
        const claims = tokens.claims;
        if (!claims || claims.authTime === null) return fail('failed', 'no_id_token', name);
        // From here on Keycloak has vouched for the person: a failure is also an audit record (sign-in-failed), written
        // after the answer and never changing it.
        const failAudited = (reason: SignInFailureReason): void => {
          fail('failed', reason, name);
          void d.audit.after({
            actor: { sub: claims.sub, name: claims.username },
            action: 'sign-in-failed',
            detail: { reason },
          });
        };
        // Q3 requires sid for bi-platform. It identifies this browser's replacements during plain sign-out; fail closed
        // rather than creating an unmatchable null-sid session. Refresh of a legacy null-sid row is deliberately unchanged.
        if (typeof claims.sid !== 'string' || claims.sid.trim() === '') return failAudited('no_sid');
        if (!tokens.refreshToken) return failAudited('no_refresh_token');

        // Compared by the platform itself, strictly and with no tolerance (rule 12).
        if (minAuthTime !== null && !(claims.authTime > minAuthTime)) {
          if (signin.retried) return failAudited('auth_time');
          // The one retry: a new sign-in that asks for the password, with the same earliest auth_time.
          writeAuthLog(d.log, 'sign-in retried: auth_time');
          const retry = await startSignin(signin.return_to, minAuthTime, true, true);
          redirect(res, retry.location, [expireHeader(name), retry.cookie]);
          return;
        }

        // Success: the session, in a transaction that holds the user's lock; the cookie of a session that came with
        // this request is deleted first (no fixation).
        const value = newToken();
        const idHash = sessionIdHash(value);
        const previous = sessionCookieValue(req.headers.cookie, d.cookies);
        let created: CreatedSession;
        try {
          created = await d.store.createExclusive(
            {
              idHash,
              userSub: claims.sub,
              idpSid: claims.sid,
              username: claims.username,
              displayName: claims.displayName,
              email: claims.email,
              claims: { groups: claims.groups, roles: claims.roles, country: claims.country },
              csrfToken: newToken(),
              refreshEnc: sealTokens(d.sealer, idHash, tokens.refreshToken, tokens),
              authTime: new Date(claims.authTime * 1000),
            },
            previous ? sessionIdHash(previous) : null,
          );
        } catch (e) {
          if (e instanceof AuthTimeBeforeCutoff) {
            const floor = minAuthTime === null ? e.minAuthTime : Math.max(minAuthTime, e.minAuthTime);
            if (signin.retried) return failAudited('auth_time');
            writeAuthLog(d.log, 'sign-in retried: auth_time');
            const retry = await startSignin(signin.return_to, floor, true, true);
            redirect(res, retry.location, [expireHeader(name), retry.cookie]);
            return;
          }
          // A failure of the store is a failure like any other here (step 6): no session, the sign-in cookie deleted,
          // the marker left as it is; logged by its code only (G1 of package 2, note 6).
          writeAuthLog(d.log, `session store failed: ${failureCode(e)}`);
          redirect(res, toSignInPage('failed'), [expireHeader(name)]);
          void d.audit.after({
            actor: { sub: claims.sub, name: claims.username },
            action: 'sign-in-failed',
            detail: { reason: 'store' },
          });
          return;
        }
        const cookies = [expireHeader(name), sessionCookieHeader(value, created.maxAgeSeconds, d.cookies)];
        // The marker is expired only here, with the answer of a callback that succeeded.
        if (marker !== 'absent') cookies.push(expireHeader(d.cookies.marker));
        redirect(res, `${d.publicUrl}/${signin.return_to}`, cookies);
      },
      failedNavigation,
    ),
  );

  // ---- GET /api/me (step 8) ------------------------------------------------------------------------------------------
  // role and permissions (plan 1.5 package 1): the role the session is decided with at this moment (identityFor,
  // src/viewAs.ts: the effective role of the stored roles by the claim rules, or a view-as context's for an admin, plan
  // 1.4 package 8), and the sorted names of the permissions it holds; the client hides what the role cannot use from
  // them, while the gate (src/permissions.ts) decides. realRole is the session's own role; viewAs the context applied
  // (the fail-closed one for a stored value that fails the validator) or null. groups and roles stay the person's own.
  router.get(PATHS.me, (_req, res) => {
    const s = sessionOf(res);
    if (!s) {
      res.set('Cache-Control', 'no-store').status(401).json(NOT_SIGNED_IN);
      return;
    }
    const strs = (v: unknown): string[] =>
      Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
    const roles = rolesFromClaim(s.claims.roles);
    const identity = identityFor(s);
    res.set('Cache-Control', 'no-store').json({
      sub: s.userSub,
      username: s.username,
      displayName: s.displayName,
      email: s.email,
      groups: strs(s.claims.groups),
      roles,
      role: identity.role,
      realRole: identity.realRole,
      ...(d.governed ? { governed: true } : {}),
      permissions: permissionsOf(identity.role).filter(
        (p) => !d.governed || !['cube.sql', 'cube.semantic-sql', 'cube.meta-extended', 'query-log.read'].includes(p),
      ),
      viewAs: identity.viewAs,
      country: identity.country,
      linkHosts: d.linkHosts ?? [],
      timeZones: d.timeZones ?? ['UTC'],
      ...(process.env.CUBEBI_RENDERER === '1' ? { downloads: true } : {}),
      csrfToken: s.csrfToken,
    });
  });
  // The view-as.stop record of each deleted row that held a context (plan 1.4 package 8), after the fact.
  const signedOutRecord = viewAsEndRecorder(d.audit, 'signed-out');
  const viewAsSignedOut = (rows: readonly SignedOutSession[]): void => {
    for (const r of rows) if (r.hadViewAs) signedOutRecord(r);
  };
  // ---- POST /api/auth/logout (step 9) --------------------------------------------------------------------------------
  // The row found by its cookie and CSRF required, without the middleware's Keycloak check: sign-out only ends things,
  // so it works while Keycloak hangs (gate P pass 4 S1). The transaction records the user's cut-off and deletes this
  // browser's current and same-sid pre-cut-off replacements under the callback's per-user lock. Different sids survive.
  // Revocation stays outside that transaction; a login carrying a deleted row's cookie gets prompt=login while pending/failed.
  router.post(
    PATHS.logout,
    guarded(d.log, async (req, res) => {
      res.set('Cache-Control', 'no-store');
      const value = sessionCookieValue(req.headers.cookie, d.cookies);
      const loaded = value ? await d.store.load(sessionIdHash(value)) : null;
      if (!value || !loaded) {
        res.status(401).json(NOT_SIGNED_IN);
        return;
      }
      if (!csrfAllows(req, loaded.row.csrfToken, publicOrigin)) {
        res.status(403).json(CSRF_REFUSAL);
        return;
      }
      const idHash = loaded.row.idHash;
      const returned = await d.store.signOut(idHash, loaded.row.userSub, loaded.row.idpSid);
      // Committed: the record, after the fact (it never blocks the sign-out or changes its answer).
      void d.audit.after({ actor: { sub: loaded.row.userSub, name: loaded.row.username }, action: 'sign-out' });
      viewAsSignedOut(returned);
      const sealed = new Map<string, SealedSessionToken>();
      // The callback may already have deleted the loaded row as `previous`; include its token as well as every replacement
      // token returned by the locked transaction. A returned row wins if its sealed token changed after the initial load.
      sealed.set(idHash.toString('hex'), { idHash, refreshEnc: loaded.row.refreshEnc });
      for (const token of returned) sealed.set(token.idHash.toString('hex'), token);
      await revokeSealed([...sealed.values()]);
      // On every sign-out, whatever the revocation's outcome: the session cookie removed, the marker set, and every
      // sign-in of this browser still in progress ended (gate P pass 7 S1).
      finishSignOut(req, res);
    }),
  );

  // ---- POST /api/auth/logout-everywhere (package 5 step 3) ----------------------------------------------------------
  // Unlike plain sign-out, the global middleware keeps its Keycloak check on purpose (gate P pass 5 note 5).
  router.post(
    PATHS.logoutEverywhere,
    guarded(d.log, async (req, res) => {
      res.set('Cache-Control', 'no-store');
      const session = sessionOf(res);
      if (!session) {
        res.status(401).json(NOT_SIGNED_IN);
        return;
      }
      if (!csrfAllows(req, session.csrfToken, publicOrigin)) {
        res.status(403).json(CSRF_REFUSAL);
        return;
      }
      const sealed = await d.store.signOutEverywhere(session.userSub);
      void d.audit.after({ actor: { sub: session.userSub, name: session.username }, action: 'sign-out-everywhere' });
      viewAsSignedOut(sealed);
      await revokeSealed(sealed);
      finishSignOut(req, res);
    }),
  );

  app.use(router);
}
