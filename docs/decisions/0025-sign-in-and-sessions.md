# ADR 0025: Sign-in and sessions

**Status:** Accepted, being completed (package 1 of plan 1.3, `docs/plans/1.3-sign-in.md` in the repository,
writes the session store, sealing, the cookie and the CSRF check; packages 2, 4 and 5 add sign-in, default deny and the
idle timeout to this record) · **Date:** 2026-12-05 · **Applies from:** Phase 1 (epic 1.3, task 1.3.2)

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
  is earlier (`expires_at = least(created_at, auth_time) + 10 hours`); package 5 adds 30 minutes idle. A session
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
- **Housekeeping.** The platform deletes expired rows once when it starts and then every 10 minutes; a failure is
  logged by its error code only.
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
(`platform/src/csrf.ts`; packages 2 and 4 mount it). The token is 32 random bytes per session, kept in the row and given
to the page by `GET /api/me` (package 2).

The platform accepts `CUBEBI_PUBLIC_URL` only as exactly `http://127.0.0.1:<port>` (a port from 1 to 65535, not 80, no
leading zero, no path, no trailing slash, no query): the shape the proxy's entry point accepts. An `https://` address
waits for task 6.1.5, which changes the proxy and the platform together.

## Consequences

- Good: a database dump, a backup or a log line holds no usable session and no token in clear; the refresh token opens
  only with the key in `.env`, only for its own row. A session ends within about 70 seconds of Keycloak ending it,
  without a back-channel. The state of a session is decided by the database's clock alone, so a restart or a second
  platform process changes nothing. The statements are tested against Postgres as the platform sends them.
- Bad: every request of a signed-in person reads one row, and one in every 60 seconds of use writes one and waits for
  Keycloak. A lost `CUBEBI_SESSION_KEY` ends every session (people sign in again); it is in `.env`, so in every backup's
  env copy. A restore ends every session too.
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
- **Roll-back after migration `0002`.** Once it is applied, the previous version's `cubebi-migrate` refuses the database
  ([ADR 0020](/decisions/0020-versioned-migrations)), so the way back is a restore of `bi_app` from the backup taken
  before the deploy, which the owner decides (plan 1.3, "The way back after a migration or a realm script").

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
