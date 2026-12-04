# ADR 0021: Caddy as the single entry, on plain HTTP on localhost

**Status:** Accepted, amended on 2026-12-04 by [ADR 0022](/decisions/0022-keycloak-behind-the-proxy) (see
"Amendment" at the end: the header rules for `/auth`, the admin listener, and a corrected sentence on cookies) ·
**Date:** 2026-12-03 · **Applies from:** Phase 1 (task 1.1.5) · **Completes:**
[ADR 0018](/decisions/0018-platform-service)

## Context

[ADR 0018](/decisions/0018-platform-service) split the server side into `cubebi-platform` and a reverse proxy,
`cubebi-proxy`, and left the proxy's software and settings to a record of their own. Until task 1.1.5 the platform
also served the built client and published the app's address, `127.0.0.1:18450`. That address also reached
`/internal/query-log`, the endpoint Cube's logger hook posts to, whose body was parsed before its token was
checked. Epic 1.2 puts Keycloak behind the same address, and the Content-Security-Policy and the other security
headers were planned for this task.

The roadmap first had the proxy serve HTTPS. On 2026-12-03 the owner decided that it serves plain HTTP on localhost
for now, and that HTTPS, a public host name and `Strict-Transport-Security` move to task 6.1.5 (change log of the
phase 1 page).

## Decision

- **Caddy** (the official `caddy` image, Alpine, pinned by digest; [versions](/reference/versions)) runs as
  `cubebi-proxy`, built from `proxy/`. Its first build stage builds the client from `web/` on the pinned Node image;
  the image holds Caddy, `proxy/Caddyfile`, a small entry script and the built files, nothing else. The platform
  image no longer contains or serves the client.
- **The proxy is the single entry.** It publishes `127.0.0.1:18450`, the same address as before; the platform
  publishes no port. Routing, in this order:
  1. a request whose `Host` name is not allowed gets **403**, on every path, the client's files included;
  2. `/internal/...` gets **404** from the proxy and is never forwarded. Caddy compares paths decoded (`%xx`
     undone), cleaned (dot segments resolved, repeated slashes merged) and without regard to case, but forwards
     the request's path as the client sent it, so a second test also catches a path whose decoded form before
     cleaning has a segment named `internal` (for example `/api/..;/internal/query-log`). Cube's logger hook posts
     to `http://platform:8080/internal/query-log` inside the network, where the platform still checks the token;
  3. `/api/...` and `/cubejs-api/...` are forwarded to `platform:8080`, with the `Host` header unchanged;
  4. everything else is the client's files. `index.html` and `theme-init.js` are served `no-cache`, Vite's hashed
     files under `/assets/` as immutable for a year. An unknown path is the file server's 404; there is no fallback
     to `index.html`, because the client uses hash routes.
- **Plain HTTP on localhost, by the owner's decision.** `auto_https off`, `admin off` and `persist_config off`:
  no certificates, no call to a certificate authority, no admin endpoint, nothing written to disk but Caddy's own
  lock and instance files in a `tmpfs`. A local certificate authority was not chosen: every browser that opens the
  app would have to trust it, and its private key would sit in a Docker volume on a shared host, where anyone who
  can read that volume could issue certificates the browser accepts for any name.
- **The proxy enforces the host allow-list itself:** `localhost`, `127.0.0.1`, `[::1]` and the names in
  `CUBEBI_ALLOWED_HOSTS`, compared without the port and without regard to case. Over plain HTTP this check is the
  only defence against a web page that points its own domain at `127.0.0.1` (DNS rebinding), and from epic 1.2 the
  same proxy fronts Keycloak, which has no such check of its own. A missing or empty `Host`, every other IP literal
  and the stack's own service names (`platform`, `proxy`, `cube`, `db`) are refused. The entry script refuses to
  start on an entry of `CUBEBI_ALLOWED_HOSTS` that is not a plain host name, because the list is placed into the
  Caddyfile as text. The platform keeps its own guard for requests from inside the network.
- **Exactly four response headers**, on every response the proxy sends (its own 403 and 404, the file server's
  files and errors, and the platform's answers, where the proxy's value replaces one the platform sent):
  - `Content-Security-Policy: default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src
    'self' data:; font-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self';
    frame-ancestors 'none'`. Inline styles stay allowed because chart tooltips and React use `style` attributes;
    inline scripts are not, so the script that applies a saved theme before first paint moved out of `index.html`
    into `theme-init.js`, loaded as a blocking classic script;
  - `X-Content-Type-Options: nosniff`;
  - `Referrer-Policy: same-origin`;
  - `X-Frame-Options: DENY`.

  `Strict-Transport-Security` comes with HTTPS in task 6.1.5; no other header is added now.
- **The container** runs as the image's `nobody` user (65534): port 8080 needs no capability. It has no volume
  (Caddy's data and config folders are `tmpfs` mounts owned by that user) and holds no secret; its only setting is
  `CUBEBI_ALLOWED_HOSTS`. Its health check fetches `/`.

## Consequences

- One origin for client, API and, from epic 1.2, Keycloak; the client is static files served without Node.
- `/internal/query-log` is no longer reachable from the host. `scripts/verify.sh` checks that it is 404 through the
  proxy in many spellings, with the stack's own token and without one, and checks the platform's token refusals
  from inside the network (from the `cubebi-cube` container).
- **Epics 1.2 and 1.3 run on HTTP on localhost.** Cookies cannot be marked `Secure`, and browsers share cookies
  across the ports of one host, so a cookie set by `127.0.0.1:18450` is also sent to other services on
  `127.0.0.1`. Session design in those epics must allow for that (host-only cookies, `SameSite`, short lifetimes).
- **The install must not be exposed beyond localhost before task 6.1.5.** Traffic is unencrypted, and the allow-list
  is the only check on host names; publishing the port on another interface, or putting the stack behind another
  proxy, waits for HTTPS.
- Every response goes through one more hop, and the proxy is one more image to pin, build, verify and upgrade.
- An existing install upgrades with the usual `docker compose up -d --build --wait --remove-orphans`: the platform is
  recreated without its published port before the proxy, which depends on it, takes the port. Nothing is orphaned
  by this change.
- A Content-Security-Policy that is too strict would blank the app; the headless browser check in the build log
  visits every page in light and dark and triggers a chart tooltip with no violation in the console.

## Alternatives considered

- **nginx:** as capable for this job, but its configuration needs more care for the same result (the `Host` check,
  headers on error pages with `always`, the order of `location` blocks) and it has no built-in way to read the
  allow-list from the environment without a template step. The roadmap already named Caddy for task 1.1.5.
- **Keep serving the client from the platform and add the headers there:** no new container, but the client would
  stay in the image that holds the secrets, `/internal` would stay on the published port, and Keycloak in epic 1.2
  would need a proxy anyway.
- **HTTPS now with a local certificate authority (Caddy's `tls internal`):** encrypted from the start, but every
  browser would have to trust the authority, and its key would live in a volume on a shared host. The owner chose
  to wait for a real certificate and a public name (task 6.1.5).

## Amendment (2026-12-04, ADR 0022)

Epic 1.2 puts Keycloak behind this proxy ([ADR 0022](/decisions/0022-keycloak-behind-the-proxy)). Three things in
this record change; everything else stands.

- **Routing.** On 18450 a new handler sits between `/internal` and `/api`: `/auth` and everything below it goes
  through a path guard and the sign-in allow-list of ADR 0022, and everything else under `/auth` is the proxy's own
  404. A second listener on `127.0.0.1:18456` serves only Keycloak's admin console, accepts only
  `Host: 127.0.0.1:18456` (403 otherwise) and answers everything outside the console's allow-list with the proxy's
  404. The proxy's fixed address on `cubebi-net` is `10.246.10.250`, the only address Keycloak trusts for
  `X-Forwarded-*`.
- **"Exactly four response headers, on every response"** now holds for every response outside `/auth` and for every
  response the proxy makes itself (its 403, 404 and 502, under `/auth` and on 18456 too). A response forwarded from
  Keycloak follows the per-header rules of ADR 0022 instead: Keycloak's own `Content-Security-Policy`,
  `X-Frame-Options` and `Referrer-Policy` are kept where it sent them (its pages frame each other, so `DENY` and
  `frame-ancestors 'none'` would break them); where it sent none, `Content-Security-Policy: frame-ancestors 'self';
  object-src 'none'; base-uri 'self'`, `X-Frame-Options: SAMEORIGIN` and `Referrer-Policy: same-origin` are set;
  `X-Content-Type-Options: nosniff` always; `Strict-Transport-Security`, which Keycloak sends even over HTTP, is
  removed until task 6.1.5.
- **Cookies (correcting the consequence "Cookies cannot be marked `Secure`").** Over plain HTTP on `localhost` and
  `127.0.0.1`, Chrome stores cookies marked `Secure; SameSite=None` (spike of 2026-12-03), because it treats those
  hosts as a secure context; Safari does not (Keycloak's source). So Keycloak's sign-in, whose cookies are marked
  that way, works in Chrome until task 6.1.5. The rest of that consequence stands: cookies are shared across the
  ports of one host, so session design must not rely on the port.

