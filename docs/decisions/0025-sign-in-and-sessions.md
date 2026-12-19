# ADR 0025: Sign-in and sessions

**Status:** Accepted (completed by plan 1.3: package 1 wrote the session store, sealing, cookie and CSRF check;
package 2 added sign-in, the session check and sign-out; package 4 added default deny and the client; package 5 added idle
timeout and sign-out everywhere) · **Date:** 2026-12-05,
sign-in 2026-12-06, default deny 2026-12-08, idle and sign-out everywhere 2026-12-09 · **Applies from:** Phase 1 (epic 1.3, tasks 1.3.1 to 1.3.4)

**Later (2026-12-19):** since task 1.4.8 the provider's issuer, addresses, client, scope, claim names and the cookies'
prefix are settings whose defaults are the values below, sessions carry their issuer, and the clock tolerance of 0
seconds was weighed for a provider on another host and kept ([ADR 0035](/decisions/0035-identity-provider-settings));
this record's decision is not rewritten.

## Context

Epic 1.3 puts every request for data behind a sign-in with Keycloak ([ADR 0010](/decisions/0010-keycloak-identity),
[ADR 0022](/decisions/0022-keycloak-behind-the-proxy)). The app runs on plain HTTP on one loopback address,
`http://127.0.0.1:18450` (D-1.3-a, D-1.3-i), until task 6.1.5 brings HTTPS; the browser must never hold a token
(plan 1.3, rule 1); and a session must end within about a minute of Keycloak ending it (D-1.3-c, D-1.3-e). Something
has to hold a session on the server, keep the refresh token unreadable to anyone who reads the database or its
backups, identify the browser, and stop another site, or another port of the same host, from acting in the person's
name. Package 1 builds those parts as tested modules, with no way yet to create a session from a browser.

## Decision

### Sessions on the server

- **One row per session** in `bi_app`'s table `sessions` (migration `0002_sessions.sql`, [ADR 0020](/decisions/0020-versioned-migrations)).
  The browser holds a random cookie value (32 bytes, 43 base64url characters); the row is keyed by its SHA-256
  (`id_hash`), so a copy of the table, a log line or a backup opens no session. No ID token and no access token is
  stored; the refresh token is stored sealed (below). There is no `users` table: content ownership (1.6.1) and audit
  (1.7.1) choose theirs, keyed on `sub`.
- **Lifetimes (D-1.3-c).** A session lasts at most 10 hours from the password (`auth_time`) or its creation, whichever
  is earlier (`expires_at = least(created_at, auth_time) + 10 hours`), and at most 30 minutes after `last_seen_at`.
  Loading requires `last_seen_at > now() - interval '30 minutes'`; touch, claim and record also refuse an idle row. A session
  whose last successful check with Keycloak (`validated_at`) is at most 60 seconds old is **fresh** and served; 60 to
  70 seconds old it is **due**: served, and a check is claimed; older than 70 seconds it is **overdue**: never served
  before a check has succeeded. An expired or missing row is **none**. The reasons: 60 seconds carries a change made in
  Keycloak (a disabled user, a session ended there) to the app within about 70 seconds without a back-channel
  (D-1.3-e); the 10-second gap lets the requests of a busy page go on while one check runs; 10 hours is a working day.
- **Every statement is one SQL statement, and every comparison with the time is made in SQL with `now()`**, never
  with the platform's clock (`platform/src/sessionStore.ts`, `SESSION_SQL`). A check is **claimed** by one `UPDATE`
  that moves `next_check_at` 10 seconds ahead and returns the sealed refresh token: only one request can win it, and no
  lock is held while Keycloak is asked. A check is **recorded** by another `UPDATE` (`validated_at = now()`, the new
  sealed token and claims); it finds no row when the session was deleted meanwhile. `last_seen_at` is written at most
  once a minute. `scripts/test-migrations.sh` runs these exact statements, read from the built module, on a throwaway
  Postgres: the three states at 0, 61, 69 and 71 seconds, a claim won once, and two connections that claim at once
  (both seen waiting, exactly one wins).
- **Housekeeping.** The platform deletes expired or 30-minute-idle rows once when it starts and then every 10 minutes;
  a failure is logged by its error code only. `verify.sh` allows the purge interval plus five minutes when checking for
  stale rows, and the startup purge prevents a deploy-time false failure.
- **Backups and restores.** No backup holds a session row (the backup block dumps `bi_app` with
  `--exclude-table-data=public.sessions`), and no restore brings one back: the restore block empties the table after
  the dump is restored and before the stack starts, and the put-back block empties it in the transaction that puts the
  content back. Everyone signs in again after a restore.

### Sealing

- **`CUBEBI_SESSION_KEY`**, 32 random bytes as 64 hexadecimal characters in `.env` (made by `scripts/init-env.sh`),
  is the only key. HKDF-SHA256 derives one key per use from it, each with its own fixed `info` label: the refresh
  token, the sign-in cookie, the signed-out marker (the last two are package 2's). A value sealed for one use never
  opens as another.
- **AES-256-GCM** with a new random 96-bit nonce for every value, a version byte first (only version 1 opens), and
  associated data that says where the value belongs: the row's `id_hash` for a refresh token, the cookie's name for a
  cookie. A sealed value moved to another row or another cookie does not open. The version byte is part of the
  associated data.
- **Only Node's `crypto`**: one `hkdfSync` call per derived key, one AES-256-GCM cipher per value. Opening answers
  nothing (never an error with a reason) for a wrong key or purpose, other associated data, any changed byte, an old or
  unknown version, or a value cut short; the unit tests try each, every byte and bit of a sealed value included.
- **Rotation** is changing the key: every derived key changes, so every session ends at its next request and every
  sign-in in progress fails. There is no second key to fall back to.

### The cookie

`cubebi_session=<value>; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=<seconds to expires_at>`, host-only (no
`Domain`). Chrome keeps `Secure` cookies on `http://127.0.0.1` ([ADR 0021](/decisions/0021-caddy-single-entry)'s
amendment). `Strict` does not get in the way: the page never needs the cookie, only its own same-origin `fetch` calls.
The `Cookie` header is parsed by hand: a request with two cookies named `cubebi_session`, or a value that is not exactly
43 base64url characters, has no session. The `__Host-` prefix waits for task 6.1.5 (D-1.3-g).

### CSRF

For every method but `GET`, `HEAD` and `OPTIONS`: the header `X-CSRF-Token` must equal the session's token (compared in
constant time), `Origin` must be present and equal the origin of `CUBEBI_PUBLIC_URL` exactly, and `Sec-Fetch-Site`, when
sent, must be `same-origin`. Otherwise `403 {"error":"Request refused"}`, the same answer for every reason
(`platform/src/csrf.ts`; package 2 mounts it on sign-out and package 4 on every route except the internal receiver). The token is 32 random bytes per session, kept in the row and given
to the page by `GET /api/me` (package 2).

The platform accepts `CUBEBI_PUBLIC_URL` only as exactly `http://127.0.0.1:<port>` (a port from 1 to 65535, not 80, no
leading zero, no path, no trailing slash, no query): the shape the proxy's entry point accepts. An `https://` address
waits for task 6.1.5, which changes the proxy and the platform together.

### Sign-in (package 2, task 1.3.1)

- **The library: `openid-client` 6.9.1**, with `oauth4webapi` 3.8.9 and `jose` 6.3.0, pinned exactly in
  `platform/package-lock.json` with the integrity values the spike tested; a unit test fails on any other version or
  value, so a later `npm install` cannot move them unseen. A certified OpenID relying party, so the protocol checks are
  not ours. Rejected: a client written by hand on `jose` (every check ours), Passport and `express-openid-connect`.
- **Configured explicitly, never discovered** (`platform/src/oidc.ts`): the server metadata is built from the two bases,
  because `discovery()` compares the document's issuer with the address it was read from, and inside the network those
  differ. **The endpoints:** the issuer and the authorization endpoint under the public base (`KEYCLOAK_PUBLIC_URL`,
  what the browser reaches through the proxy); the token, certificates and **revocation** endpoints under the internal
  one (`KEYCLOAK_URL`), although Keycloak advertises revocation under the public base, which the proxy does not
  forward; end-session, userinfo and introspection unused. `verify.sh` compares Keycloak's discovery document with this
  table row by row, the deliberate difference included.
- **The settings.** `enableNonRepudiationChecks` is mandatory: without it the library accepts an ID token from the token
  endpoint signed by another key, with a changed payload or with an unknown `kid` (spike Q1), because it relies on TLS,
  and the back channel here is plain HTTP; the unit tests show those three passing without it and refused with it, at
  sign-in and on refresh. `id_token_signed_response_alg` is `RS256` (the realm also advertises `HS256`, `HS384` and
  `HS512`). The `iss` parameter of the authorization response is required (a mix-up defence; Keycloak sends it, Q4).
  `max_age` is 36000. **The clock tolerance is 0 seconds**: Keycloak and the platform run on one host and read the same
  clock, both in whole seconds rounded down, so there is no skew to allow for and every time limit is exact; the
  library's default of 30 seconds would accept an ID token 30 seconds after it expired and an `auth_time` 30 seconds
  past the 10 hours, and must never be applied to the earliest acceptable `auth_time` (below), which the platform
  compares itself. If Keycloak ever runs on another host, the value is weighed again. `allowInsecureRequests`, which the
  library marks as for development: the whole stack is plain HTTP on loopback until task 6.1.5, and the setting goes
  with HTTPS (carried to 6.1.5). Every call to Keycloak is cut off after 5 seconds; the platform asks Keycloak nothing
  at start, so it starts without it.
- **What the platform checks itself.** The library compares `azp` with the client only when `aud` lists more than one
  audience; Keycloak's ID tokens name one and carry `azp`, so the platform refuses one whose `azp` is not
  `bi-platform`. The library does not compare `sub` on refresh (Q1): the platform does, and a refreshed ID token with
  another `sub`, or a refresh answer without an ID token, ends the session.
- **The sign-in cookie.** The state of a sign-in in progress (`state`, `nonce`, PKCE verifier, the return address, when
  it started, the earliest acceptable `auth_time`, whether it is the one retry) is sealed into a cookie named for the
  `state` (`cubebi_signin_<8 hexadecimal characters>`, so two tabs can sign in at once), `HttpOnly; Secure;
  SameSite=Lax; Path=/api/auth; Max-Age=600`. So starting a sign-in writes nothing to the database, and `verify.sh` can
  check the login route without writing. The login route keeps at most four such cookies. The callback requires the
  one cookie named for the query's `state`, opened, younger than 10 minutes and holding that same `state`.
- **One address** (D-1.3-a). The login route sends a request on any other name the proxy accepts to the same path on
  `CUBEBI_PUBLIC_URL`, and the callback refuses any other `Host` before it reads a cookie, so no cookie of the app is
  ever set for another name. Every URL the platform builds comes from the environment, never from `Host`.
- **The check and its bound** (D-1.3-c). The session middleware (`platform/src/session.ts`) serves a fresh session;
  for a due one, the request that wins the claim refreshes before it is served and the others are served at once; for
  an overdue one, the winner refreshes and **every request that loses the claim waits** for the outcome (an in-process
  promise per session; without one, it re-reads the row every 250 ms and claims the next check itself once
  `next_check_at` has passed), at most 7 seconds, the 5-second call limit and a margin, with no lock held over the
  network; a waiter's own check is bounded by what is left of its wait. Then it is served if the session is fresh, 401
  if the row is gone, 503 `{"error":"Sign-in service unavailable"}` otherwise. So no request is served on a last check
  more than 70 seconds old, and a hung Keycloak is asked once per session per 10 seconds. `invalid_grant` ends the
  session: Keycloak 26.8.2 gave it for a disabled user, a deleted user, sessions an administrator ended, and the first
  session after a code was redeemed twice (Q8, Q9); only the error value is read, never its description. Any other
  failure keeps the row. A failure of the database answers 503 `{"error":"Session store unavailable"}`, never the
  error's text, and never 401 (which would send the person to sign in during a database restart). Keycloak's
  refresh-token rotation stays off: the client is confidential and authenticates every refresh; whatever refresh token
  Keycloak returns is stored, sealed.
- **Sign-out revokes, with no token in the browser and no Keycloak page** (D-1.3-k (d)). `POST /api/auth/logout` finds
  the row by its cookie and checks CSRF, without the middleware's check (so it works while Keycloak hangs). One transaction
  takes the callback's per-user advisory lock, upserts the server-side cut-off, and deletes the current row plus every
  replacement with the same non-null Keycloak `sid` and an `auth_time` at or before that cut-off. This covers both lock
  orders once the handler has loaded the row: a later callback is refused by the cut-off; one that committed first is
  deleted here. It does not cover a callback in another tab that commits **before** the sign-out request loads the row
  (in the middleware or in the handler): the row of the cookie the request carries is gone, so the server answers 401
  and records nothing, and the replacement stays valid. The client narrows that window (G2 pass 3 S2): on a 401 from
  either sign-out it asks `GET /api/me` once with the cookie the browser now holds, signs that session out with its own
  CSRF token when there is one, and otherwise shows the signed-out view (the plain one: nothing everywhere was ended);
  it never sends the person to sign-in from there. It does not close it entirely (G2 pass 4, notes): if `GET /api/me`
  leaves before the browser has stored the replacement's cookie, this tab shows the signed-out view while the other tab
  stays signed in; and if the sign-out request already carries the replacement's cookie with this tab's old CSRF token,
  the answer is 403, shown as an error and not retried (this predates the retry). A client other than this one gets the
  401 and must retry itself. Each case needs the person's own sign-in to complete in another tab of the same browser in
  the same instant, and nobody else gains from it. A different browser's `sid` survives. Every new callback session must have a non-empty, non-blank `sid` (Q3); missing, null, empty or blank values
  take the existing safe `failed` path and create no row. This prevents an unmatchable null-sid replacement without treating
  all null-sid rows as one browser. A pre-upgrade null-sid row can still be deleted by its current `id_hash`, and refresh
  remains valid when a refreshed ID token has no `sid`. The originally loaded sealed token is included even when a replacement already deleted its row, and all unique
  returned tokens are collected for revocation. The transaction commits before any refresh token is revoked at the internal
  endpoint (5 seconds at most per token, in parallel), so no network call holds a database transaction. The answer removes
  the session cookie, sets the signed-out marker and every in-progress sign-in cookie, and returns 200 `{}` whatever the
  revocation outcomes. Revoking one browser's refresh token ends that
  browser's Keycloak sign-in session and no other (Q5, observed with one client in the sign-in session; Keycloak may keep
  a session that other clients still share, and the two-browser test in `tests/api/sessions.mjs` shows any change after a
  Keycloak upgrade). A login that carries a session cookie without a loadable row (the just-deleted row's among them, but
  also one idle, expired, ended by a check or emptied by a restore) is also forced to `prompt=login`, closing the
  revocation-pending window even when revocation hangs or fails. The committed sign-out cut-off supplies the callback's
  minimum; adding a later login-start floor would wrongly reject a fresh password entered in that same whole second.
  Revision 3's reason for
  not revoking (that it would end every session of the user) did not hold (Q5).
- **The signed-out marker** (`cubebi_signed_out`, sealed `{signed_out_at}`, `Path=/api/auth`, `Max-Age=36000`), set by
  every sign-out: a revocation can fail, and RFC 7009 has a server answer 200 for a token it no longer knows. Its time
  is **the earliest acceptable `auth_time`**: the login route seals it into the sign-in cookie and sends `prompt=login`;
  the callback takes the later of that and the marker that comes with the callback itself (gate P pass 7 S1: a sign-in
  started before the sign-out, replayed after it), refuses an ID token whose `auth_time` is not later, compared by the
  platform strictly, starts one new sign-in with `prompt=login`, and ends a second refusal at the sign-in page. Only a
  callback that succeeded expires the marker. A marker that does not open (a rotated key, a damaged or planted value) or
  comes twice counts as "now"; at the login route it is also replaced by one that holds now, which is at least as
  strict and lets a person whose marker stopped opening (after a key rotation) sign in with the password instead of
  being refused for 10 hours. Two markers, one planted with another path, cannot be replaced from the app: such a
  browser cannot sign in until the planted cookie is gone, the lock-out of point 3 below.
- **Sign out everywhere (package 5).** `POST /api/auth/logout-everywhere` requires the session and CSRF and, unlike plain
  sign-out, deliberately keeps the middleware's Keycloak check. One transaction takes the same per-sub advisory lock as
  session creation, upserts `signed_out_everywhere (user_sub, at)` with `at = now()`, and deletes every session of that
  user while returning the sealed refresh tokens. Only after commit are they opened in memory; every readable token is
  revoked at the internal endpoint in parallel, each bounded by five seconds and logged by outcome code. This is necessary
  because Q5 showed that one revocation ends only its own browser's Keycloak session. The route then answers like plain
  sign-out: 200 `{}`, the session cookie removed and this browser's signed-out marker set, whatever the revocation outcomes.
- **The per-user cut-off at sign-in.** Every plain or everywhere sign-out records it under the same advisory lock used by
  the callback. The cut-off is per user, not per browser, so plain sign-out also reaches the person's other browsers,
  though only at their next sign-in: their sessions stay valid (their rows are not deleted), but a sign-in there whose
  Keycloak session (and so `auth_time`) is from before that sign-out is answered with `prompt=login`, and the person
  types the password again. This was accepted by the owner on 2026-12-10 (G2 pass 3 S1): it is stricter, never weaker,
  and costs at most one extra password prompt. The table keeps the name `signed_out_everywhere` from the plan, although
  it now holds the latest sign-out of either kind. Keycloak sessions could survive failed revocations, so the callback's transaction reads the user's cut-off
  under that lock before inserting the session. The earliest acceptable `auth_time` is the
  later of this cut-off and the signed-out markers already used by package 2. The platform compares integer seconds itself,
  strictly and with no tolerance. An equal or older token gets one new authorization request with `prompt=login`; a second
  refusal ends at `#/sign-in?error=failed`, never a loop. Holding one lock across both the cut-off check and insert, and
  across the sign-out's upsert and deletes, means their race cannot leave a session authenticated before the cut-off.
  Deterministic G2 regression tests pause code redemption until plain sign-out commits (with revocation failing), and start
  login while revocation is pending; no new session survives and the fresh-password path is enforced. The reverse-order test
  commits replacement B immediately before sign-out: A and B are deleted and each token revoked once, while another browser
  with a different `sid` remains signed in. Separate cases prove missing/null/empty/blank `sid` refusal and a legacy
  null-sid row's successful refresh without `sid`. Unreadable and failed revocation cases retain their existing tests.
- **The user menu** offers "Sign out everywhere" behind an explicit confirmation and ends on a signed-out-everywhere view.

- **No offline tokens** (D-1.3-l). Realm script `0004_no_offline_access.sh` removes `offline_access` from `bi-platform`'s
  optional client scopes; Keycloak 26.8.2 then refuses an authorization request that asks for it (`invalid_scope`,
  before any login page). The platform asks for `scope=openid` only and alone holds the client secret, so this is
  defence in depth: no request can now produce a token that outlives the limits above. The drift check pins the client's
  scopes and that it has no offline session.
- **The log.** The sign-in routes and the middleware write only lines of a fixed set, by code (`platform/src/authLog.ts`;
  any other line is withheld): an OAuth error value only when it matches `^[a-z_]{1,40}$` (a callback's `error` comes
  from its query and could otherwise forge a log line), a database error by its SQLSTATE. No URL, cookie, code, token
  or error message is logged; the configuration's secret fields are not enumerable, so a configuration logged by mistake
  prints none.
- **`verify.sh` never signs in** (D-1.3-d). It checks the refusals, the login route's redirect and cookie, the
  discovery document, and that Keycloak accepts the platform's secret (a token request with a made-up code answers
  `invalid_grant`, not `invalid_client`). The signed-in path is proven by `scripts/test-api.sh` on a copy and in CI.
- **No back-channel logout** (D-1.3-e): the 60-second check carries a change made in Keycloak within about 70 seconds.
  Front-channel logout is ruled out by the app's `frame-ancestors 'none'`. The password prompt after an idle period is
  Keycloak's, a little later than the platform's 401 (package 5), because Keycloak allows a short window past its idle
  time.

### Default deny and the client (package 4, tasks 1.3.2 and 1.3.3)

- **Four public method-and-path pairs.** After the Host guard and before `express.json`, `requireSession`, `defaultDeny`
  and `csrfGuard` run in that order. Only `GET /api/health`, `GET /api/auth/login`, `GET /api/auth/callback` and
  `POST /internal/query-log` need no session; the internal POST keeps its own token and skips CSRF. Every other route,
  including every forwarded Cube method, requires a session and, for a method other than GET, HEAD or OPTIONS, the
  session CSRF token, exact public Origin and `Sec-Fetch-Site: same-origin` when sent. Case-sensitive strict routing
  closes spelling and trailing-slash variants. An unauthenticated malformed or over-limit body is therefore 401 before
  the parser can answer 400 or 413. Exactly `POST /api/auth/logout` loads its row without the Keycloak check, even when
  overdue, but still passes the gate and CSRF.
- **What a session grants.** Until roles (1.5.1) and content permissions (1.6), every signed-in person has the same
  access as before, including every row of `GET /api/query-log`. Cube still gets the one shared `cubebi-web` token until
  task 1.4.1.
- **The client.** It fetches `/api/me` before rendering data, sends the current hash route as `return_to`, and keeps the
  display name and sign-out in a user menu. Its API and custom Cube transport read the same in-memory CSRF token; the
  Cube transport supplies it on every call, including unsafe POST/PATCH/DELETE calls. A 401 during use redirects to
  sign-in; a 403 is only an error. Sign-out ends on a local signed-out view, never Keycloak's page. Callback error codes
  have distinct messages and a fresh Sign in button, including recovery by deleting `127.0.0.1` cookies for the planted
  duplicate-cookie lockout in consequence 3.
- **Session-service 503, not a redirect.** Only status 503 with exactly `{"error":"Sign-in service unavailable"}` is
  deferred: the current page stays, one shared message says "The sign-in service is not answering" with "Try again",
  and each failed request retries once automatically after 10 seconds. Other 503s are ordinary errors and are not
  retried. Concurrent dashboard tile failures produce one message. Two automatic sign-in redirects within a minute
  without a session stop with Chrome/plain-HTTP and cookie recovery guidance instead of looping.
- **Reload during a Keycloak outage.** The CSRF token is held in JavaScript, not a double-submit cookie. A page already
  open can sign out with it even during the outage; after a reload there is no token until `/api/me` succeeds. If the
  last successful Keycloak check is still inside the 60/70-second bound, that fetch can supply it and sign-out works.
  Once the bound has passed and Keycloak remains unavailable, `/api/me` answers the session-service 503 and the reloaded
  page cannot sign out until Keycloak recovers. CSRF is not weakened to avoid this.

## Consequences

- Good: a database dump, a backup or a log line holds no usable session and no token in clear; the refresh token opens
  only with the key in `.env`, only for its own row. A session ends within about 70 seconds of Keycloak ending it,
  without a back-channel. The state of a session is decided by the database's clock alone, so a restart or a second
  platform process changes nothing. The statements are tested against Postgres as the platform sends them.
- Bad: every request of a signed-in person reads one row, and one in every 60 seconds of use writes one and waits for
  Keycloak. A lost `CUBEBI_SESSION_KEY` ends every session (people sign in again); it is in `.env`, so in every backup's
  env copy. A restore ends every session too. Plain sign-out in one browser makes the next sign-in in the person's other
  browsers ask for the password again when it rides a Keycloak session from before that sign-out (the per-user cut-off
  above; their current sessions are not ended).
- **The first administrator's initial password.** `CUBEBI_FIRST_ADMIN_PASSWORD` also stays in `.env` and backup env
  copies. It works until the forced password change completes (including while that page is abandoned), and an older
  `keycloak` restore can make a restored temporary credential valid again. The public `owner` name can be permanently
  locked by 20 wrong local attempts; recovery is the master admin console. The first factor is only a password unless
  the owner adds OTP. The once-only marker and non-reset behavior are recorded in
  [ADR 0023](/decisions/0023-realm-as-versioned-scripts).
- **The shared-loopback cookie risk (D-1.3-j), accepted until task 6.1.5.** Browsers send a host's cookies to every
  port of that host, and treat `http://127.0.0.1` as a secure context. So a listener that another user of the same
  machine runs on any other port of `127.0.0.1`, once the owner's browser is led there (a link, a redirect, an image):
  1. **receives** `cubebi_session` (and Keycloak's cookies for realm `cubebi`), and can then read the CSRF token from
     `GET /api/me` and use the session from wherever it runs;
  2. can **replace** `cubebi_session` with a session of its own (same name, host and path, so the two-cookie check
     cannot see it), so that the owner works inside the other user's session and what they save lands there;
  3. can **lock the owner out** (G1 review of package 1, S1): it sets a `cubebi_session` cookie with another path, for
     example `Set-Cookie: cubebi_session=x; Path=/api; Secure`. A cookie is identified by its name, host and path (and
     partition key, below), so this one sits beside the app's instead of replacing it, and every `/api` request then
     carries two `cubebi_session` cookies. The parser treats two as no session, so the owner gets 401 on every data
     request, even right after a successful sign-in. Signing in cannot overwrite that cookie (the app sets `Path=/`),
     and the sign-out's removal (`clearSessionCookieHeader`, `Path=/`) cannot remove it. **The recovery:** delete the
     site data or the cookies of `127.0.0.1` in the browser, then sign in again. That also removes Keycloak's cookies
     and every other app's cookies for `127.0.0.1`, so other apps on that address sign out too. The parser stays as it
     is on purpose: picking one of the two cookies (the first, the longest path) would let the other user's cookie win,
     which is point 2. A lock-out does not end by itself: it lasts until the recovery, or until the planted cookie
     expires, which its setter chooses (as far ahead as the browser allows), and it can be repeated at any time. Task
     6.1.5's `__Host-` prefix makes a browser refuse a `__Host-` cookie with any path but `/`, so it closes **the
     other-path route only**. Another route survives it: a cookie's identity also includes its partition key, so
     `Set-Cookie: cubebi_session=x; Path=/; Secure; Partitioned` sent by a page on another port sits beside the app's
     cookie and is sent with the app's own requests, and `__Host-` allows `Partitioned`. Task 6.1.5's re-check must test
     that route (reasoned from the cookie rules, not yet run in a browser).

  `SameSite=Strict` stops none of them (a page on another port is same-site), `Secure` stops none of them
  (`http://127.0.0.1` counts as secure), and binding the session to the browser would not help (Keycloak's cookies
  leak the same way). What limits points 1 and 2 (not point 3, whose cookie lives as long as its setter chose): the
  cookie is host-only, a session lives at most 10 hours (30 minutes idle from package 5), and every 60 seconds of use
  it is checked with Keycloak. It belongs to the machine the browser runs on: for a person who comes in
  through the documented SSH tunnel, that is the other users of their own machine. This is the condition ADR 0021
  already sets ("must not be exposed beyond localhost before task 6.1.5"), stated for other local users too. Task 6.1.5
  carries "re-check after HTTPS": HTTPS with `Secure` cookies stops plain-HTTP listeners on other ports, but not an
  HTTPS listener on another port of the same name.
- **What failed revocation still leaves** (D-1.3-k). The server-side cut-off requires a fresh password even when someone
  deliberately deletes only the signed-out marker while keeping Keycloak's cookies; deleting all of the host's cookies
  also deletes Keycloak's sign-in session cookie, so a password is needed anyway. After a failed revocation only, a shared
  browser can show the previous person's re-authentication page (Keycloak's page with no user-name field) until Keycloak's
  session ends (30 minutes idle) or the host's cookies are deleted; a password typed there by someone else counts as a
  failure against the previous person (the 5th in a row locks that user for 60 s, two less than a second apart lock at
  once; `0003_security.sh`).
- **The residual `[::1]` risk** (D-1.3-i). A person who types `localhost:18450` or `localhost:18456`, or uses an old
  bookmark, reaches whatever listens on `[::1]` at that port before any redirect can run; a squatter there can show a
  look-alike or relay the real sign-in page (or the admin console) and so capture the password. It receives no CubeBI
  or Keycloak cookie, since none is ever set for `localhost`. `verify.sh` detects such a listener on this host at every
  run; it cannot see the machine of a person who comes in through an SSH tunnel.
- **The cookie host shared with the admin console.** The app and Keycloak's admin console (on 18456) share the cookie
  host `127.0.0.1`; the proxy strips the app's cookies on the way to Keycloak. An administrator who uses "Impersonate"
  in the console for a realm `cubebi` user is then signed in to the app as that user in the same browser (accepted: an
  administrator's act, audited from task 1.7.1).
- **Roll-back after realm script `0004`.** Once a deploy has applied it, the previous version's `cubebi-realm` exits 3
  on a realm that records a script it does not have ([ADR 0023](/decisions/0023-realm-as-versioned-scripts)), so the way
  back is the backup runbook's `restore-keycloak` block with the backup taken before the deploy, which the owner decides;
  it is not rehearsed end to end.
- **A restore can lose a later sign-out cut-off.** Restoring an older `bi_app` dump restores the older
  `signed_out_everywhere` row. Sessions are still emptied, but a browser with a surviving Keycloak session could then sign
  in without a password; the runbook says to repeat "Sign out everywhere" for anyone who signed out after the backup.
- **Roll-back after migrations `0002` and `0003`.** Once either is applied, the previous version's `cubebi-migrate` refuses
  the database ([ADR 0020](/decisions/0020-versioned-migrations)), so the way back is a restore of `bi_app` from the backup
  taken before the deploy, which the owner decides (plan 1.3, "The way back after a migration or a realm script"). It is
  not rehearsed end to end.

## Alternatives considered

- **A signed cookie that holds the session itself** (no table): it cannot be ended from the server before it expires,
  and it would carry the refresh token to the browser (rule 1).
- **Storing the session id in clear**: anyone who reads the table or a backup could use every session.
- **A key per value stored beside it, or our own construction of a cipher and a MAC**: more parts to get wrong than one
  AEAD from the platform's runtime, for nothing gained.
- **A separate key in `.env` per use**: three secrets to rotate together; HKDF gives independent keys from one.
- **The double-submit cookie for CSRF**: a listener on another port of the same host can set a cookie for this host
  (D-1.3-j), so a cookie the attacker can write proves nothing. **`SameSite` alone**: a page on another port is
  same-site.
- **Comparing times in the platform**: two processes, or a clock that is off, would disagree about a session's state;
  `now()` in each statement gives one clock.
- **Holding a row lock while Keycloak is asked**: a hung call would block every request of that session and hold a
  database connection; the one-`UPDATE` claim needs neither.
- **Sign-out through Keycloak's end-session page** (D-1.3-k): with `id_token_hint` (option a) the ID token would reach
  the page's JavaScript and the browser's history, against rule 1; without it (option c) Keycloak asks "Do you want to
  log out?", and its session lives on unless the person confirms. Revoking from the platform (option d) ends the
  session on the server whatever the browser does next, with one call and no token in the browser.
- **Discovering the server metadata**: inside the network the document's issuer differs from the address it is read
  from, which `discovery()` refuses; building it by hand also fixes which endpoints are public and which internal.
- **The library's default clock tolerance (30 s)**: no skew exists on one host, and it would apply to the time limits
  of this record; the earliest acceptable `auth_time` is compared by the platform itself, strictly.
- **Offline tokens left to the platform's own request** (D-1.3-l, option 2): the client secret is the platform's
  alone, but removing the scope costs nothing and holds whatever a request asks for.
