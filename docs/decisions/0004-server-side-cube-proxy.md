# ADR 0004: The browser reaches Cube only through our server

**Status:** Accepted · **Date:** 2026-12-02 · **Applies from:** Phase 0 · **Note (2026-12-03):** the decision
stands, but `cubebi-web` no longer exists. Since [ADR 0018](/decisions/0018-platform-service) the Cube proxy, the
JWT signing and the host check described below are `cubebi-platform`'s, and since
[ADR 0021](/decisions/0021-caddy-single-entry) browsers reach it through `cubebi-proxy` (which checks the host name
again). Since [ADR 0028](/decisions/0028-per-user-cube-tokens) (task 1.4.1) it signs a new token for every request,
for the person of the session, valid for five minutes; until then the tokens carried the subject `cubebi-web`.

## Context

Cube's API is authenticated with JWTs signed by a shared secret. A browser app that holds that secret, or a
long-lived token, gives every user full access to Cube.

## Decision

The browser never talks to Cube. `cubebi-web` exposes `/cubejs-api/v1/*`, signs a short-lived JWT itself, and
forwards the request. Only an explicit list of Core endpoints is forwarded; everything else returns 404. Cube
verifies the signature with its built-in check.

## Consequences

- The API secret stays on the server. In Phase 1 the same proxy mints a per-user token, with no change to the
  browser code.
- New Core endpoints must be added to the allow-list deliberately.
- **Lesson recorded on 2026-12-02:** defining a custom `checkAuth` in `cube.js` replaces Cube's JWT verification.
  Ours only checked that a token was present, so Cube's own port accepted any token until it was removed.
  `scripts/verify.sh` now tests missing, malformed and wrongly signed tokens.

## Alternatives considered

- **Issuing tokens to the browser from a `/token` endpoint:** common in Cube examples; still exposes the full
  Cube API surface to the browser.
- **A generic HTTP proxy library:** rejected in favour of a small `fetch`-based forwarder that is easy to audit.

## Amendment (2026-12-02)

After the Phase 0 review (gate G3, findings S6 and B3; report: `docs/history/reviews/2026-12-02-g3-phase-0.md`):

- **Host allow-list.** Binding to `127.0.0.1` does not stop a web page from reaching the proxy through the
  user's browser: it can point its own domain at `127.0.0.1` (DNS rebinding) and then read responses as a
  same-origin page. `cubebi-web` now refuses with 403 any request whose `Host` name is not `localhost`,
  `127.0.0.1`, `[::1]`, `web` (the service name inside `cubebi-net`) or a name listed in `CUBEBI_ALLOWED_HOSTS`.
  A reverse proxy added later (task 1.1.5) must have its public name listed. `scripts/verify.sh` checks the
  refusal.
- **Request-id pass-through.** The proxy forwards a caller-supplied `x-request-id` header to Cube when it matches
  `^[\w-]{1,64}$`, and drops it otherwise. One id then follows a request from the caller into Cube and the query
  log, which is how `scripts/verify.sh` finds the rows for its own test requests.
- The cancel route `DELETE /cubejs-api/v1/running-query/:id` was unreachable, because the general route was
  registered first and answered 404. It is now registered first, and `scripts/verify.sh` checks both a
  well-formed id (200) and a malformed one (400).
