# ADR 0004: The browser reaches Cube only through our server

**Status:** Accepted · **Date:** 2026-12-02 · **Applies from:** Phase 0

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
