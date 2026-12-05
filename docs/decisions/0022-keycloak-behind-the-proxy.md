# ADR 0022: Keycloak behind the proxy

**Status:** Accepted · **Date:** 2026-12-04 · **Applies from:** Phase 1 (task 1.2.1, package 1 of the 1.2 plan) ·
**Builds on:** [ADR 0010](/decisions/0010-keycloak-identity), [ADR 0021](/decisions/0021-caddy-single-entry)

## Context

[ADR 0010](/decisions/0010-keycloak-identity) chose Keycloak as the identity provider. Epic 1.2 puts it into the
stack. Three things had to be decided: how browsers reach Keycloak's sign-in pages and its admin console on a host
shared with other projects, how its database is set up on an install that already runs, and how the settings that
differ per install reach it without being written into a file in git. [ADR 0021](/decisions/0021-caddy-single-entry)
had already made `cubebi-proxy` the single entry on `127.0.0.1:18450`, on plain HTTP until task 6.1.5.

## Decision

- **How Keycloak is reached (owner's decision D-1.2-a, 2026-12-03).** `cubebi-keycloak` publishes no port. Browsers
  reach the sign-in pages of realm `cubebi` at `http://localhost:18450/auth/…` (`http://127.0.0.1:18450/auth/…` since
  the [note of 2026-12-05](#note-of-2026-12-05-the-sign-in-base-moved-to-127-0-0-1-plan-1-3-package-0)) through `cubebi-proxy`, and the admin
  console only at `http://127.0.0.1:18456/auth/admin/`, a second listener of the same proxy. Keycloak's management
  port 9000 (health) is never published or proxied.
- **Production mode, built once.** `keycloak/Dockerfile` builds `cubebi-keycloak:local` from the pinned Keycloak
  26.8.2 image in two stages: the first sets the build options (`KC_DB=postgres`, `KC_HEALTH_ENABLED=true`,
  `KC_HTTP_RELATIVE_PATH=/auth`, `KC_HTTP_MANAGEMENT_RELATIVE_PATH=/`) and runs `kc.sh build`; the second runs
  `start --optimized`. Never `start-dev`. It runs on plain HTTP (`KC_HTTP_ENABLED=true`) until task 6.1.5, behind the
  proxy, which is reachable only on localhost. `KC_HOSTNAME` and `KC_HOSTNAME_ADMIN` are the two public base URLs,
  `KC_HOSTNAME_BACKCHANNEL_DYNAMIC=true` lets the platform use `http://keycloak:8080/auth` inside the network (epic
  1.3), and `KC_PROXY_HEADERS=xforwarded` is trusted only from the proxy's fixed address on `cubebi-net`
  (`10.246.10.250`). The proxy sets `X-Forwarded-For`, `-Proto` and `-Host` itself and removes the other forwarding
  headers Keycloak reads (`X-Forwarded-Port`, `X-Forwarded-Prefix`, `X-Forwarded-Ssl`, `Forwarded`) on the way to
  it, so no client decides what Keycloak believes about a request's port, scheme or prefix (G1 review of package 1,
  S1). Memory: a limit of 1536 MiB and a heap of at most half of it.
- **The two listeners and their allow-lists** (`proxy/Caddyfile`).
  - **The path guard first**, inside each handler that forwards to Keycloak, so it sees every request Caddy's own
    (cleaning, case-blind) matcher sent there, whatever its spelling: a request whose decoded path holds a dot
    segment, a `;`, a `\` or `//`, or whose raw target before the query string holds an encoded `/`, `\`, `.`, `%`,
    `;` or NUL, is the proxy's own 404. A `redirect_uri` in the query string is not affected.
  - **18450 (sign-in):** only `/auth/realms/cubebi/protocol/openid-connect/auth`, `…/logout` and
    `…/logout/logout-confirm`, `/auth/realms/cubebi/login-actions/…`, and `/auth/resources/<version>/login/<theme>/…`
    and `…/common/<theme>/…` (a theme and a file are required, so Keycloak's other form
    `/auth/resources/<realm>/<type>/<locale>`, a realm's message bundle, is not on it: G1 review of package 1, S2). The token, certificate and userinfo endpoints are not on it: the platform reaches them inside the
    network, and the browser never redeems a code. Everything else under `/auth` is the proxy's 404. A path is added
    only through gate P.
  - **18456 (admin console):** only `Host: 127.0.0.1:18456` is accepted (localhost, any other name or port, and a
    missing `Host` are 403; this is stricter than the owner's "same host check"). Then the same guard, then only
    `/auth/admin/…`, `/auth/realms/master/protocol/openid-connect/…`, `/auth/realms/master/login-actions/…` and
    `/auth/resources/…`. Everything else (the app, the API, `/internal`, other realms) is the proxy's 404.
  - Both lists are regular expressions, because a Caddy path pattern with a `*` in the middle is a glob in which no
    `*` crosses a `/`, a trailing one included: `/auth/resources/*/login/*` does not match
    `/auth/resources/<version>/login/keycloak.v2/css/styles.css` (checked against Caddy 2.11.9).
  - The guard also refuses an admin-console request for an object whose name needs an encoded `/`, `%`, `;` or `.`
    (for example a role named `a/b`): such names cannot be opened in the console through 18456. Names with a plain
    `.` or a space work. Widening this goes through review.
- **`master`'s `frontendUrl` is the admin URL.** The console starts its sign-in from the frontend URL; with
  `frontendUrl` set to `http://127.0.0.1:18456/auth`, the console signs in, works and never calls 18450, and
  `master`'s issuer is the 18456 address. The realm driver sets it on every run from the environment.
- **The header rules for `/auth`** (amending [ADR 0021](/decisions/0021-caddy-single-entry)), judged per header:
  Keycloak sends its own `Content-Security-Policy` and `X-Frame-Options: SAMEORIGIN` on its pages, none on static
  files and redirects, and frames some of its own pages. So on a response forwarded from Keycloak the proxy keeps
  Keycloak's `Content-Security-Policy`, `X-Frame-Options` and `Referrer-Policy` where it sent them; where it sent
  none, it sets `Content-Security-Policy: frame-ancestors 'self'; object-src 'none'; base-uri 'self'`,
  `X-Frame-Options: SAMEORIGIN` and `Referrer-Policy: same-origin`; it always sends `X-Content-Type-Options: nosniff`;
  and it removes `Strict-Transport-Security`, which Keycloak sends even over HTTP and which belongs to task 6.1.5. The
  proxy's own 403, 404 and 502 under `/auth` and on 18456 carry the exact four headers of ADR 0021. Every response
  outside `/auth` is unchanged.
- **No access log.** Nothing in the Caddyfile turns one on, because a logout URL can carry an `id_token_hint`.
- **HTTP/1.1 only, no upgrade.** Both listeners speak HTTP/1.1 only (`protocols h1`): no HTTP/2 with prior knowledge
  and no `h2c` upgrade, so the guard and the allow-lists are checked on one protocol. `Upgrade` and `Connection` are
  removed on the way to Keycloak, which has no WebSocket endpoint.
- **The database: a one-shot container.** `cubebi-db-setup` (`db/setup/`, built as `cubebi-db-setup:local` from the
  pinned Postgres image) runs as `cubebi_admin` before Keycloak on every `up`: it creates role `keycloak` (LOGIN,
  nothing else) if missing, sets its password from `KEYCLOAK_DB_PASSWORD` when the role cannot already sign in with
  it, creates database `keycloak` owned by `keycloak` if missing, and revokes every database privilege on `keycloak`
  from `PUBLIC`, and on `bi_app` and `warehouse` from `keycloak`. The statement that carries the password runs with
  the server's statement, error-statement and slow-statement logging switched off for its transaction, and psql reads
  the password with `\getenv`. It **refuses** (exit 3, nothing created or changed) while a `keycloak_saved_…`
  database exists and `keycloak` is missing, has no `realm` table or an empty one: that is a restore of the
  `keycloak` database that was not finished (package 3), which a new, empty realm would otherwise hide.
  `cubebi-migrate` cannot do this work: it connects as `bi_app`, without `CREATEROLE` or `CREATEDB`, and
  [ADR 0020](/decisions/0020-versioned-migrations) limits it to `APP_DB_URL`.
- **The realm driver: a one-shot container.** `cubebi-realm` (`keycloak/realm/driver.sh`, built as
  `cubebi-realm:local` from the Keycloak image) runs after Keycloak is healthy on every `up`, and `cubebi-proxy`
  starts only after it has exited with status 0, so a failed run fails the deploy. In this package it reconciles
  `master` on every run: it signs in as the permanent administrator `admin` (`KEYCLOAK_ADMIN_PASSWORD`); on the first
  run, when that is refused, it signs in as the temporary bootstrap admin `temp-admin` (Keycloak creates it, with
  `KEYCLOAK_BOOTSTRAP_ADMIN_PASSWORD`, only when `master` does not exist yet), creates `admin`, sets its password and
  gives it `master`'s `admin` role; it then removes every temporary admin and sets `master`'s `frontendUrl`. The
  versioned realm scripts come in package 2 ([decision D-1.2-c](/roadmap/phase-1-identity-content)).
- **Secrets never on a command line.** `kcadm.sh` signs in with `KC_CLI_PASSWORD` in its environment, a password
  reaches Keycloak only in a JSON body read from stdin (`-f -`), and `kcadm.sh`'s token file is on a `tmpfs` that the
  driver checks is one. Containers get passwords only through their environment; scripts pass them to `docker` by
  name (`-e NAME`). `scripts/verify.sh` reads every secret of the env file and fails if one is in the log of
  `cubebi-db`, `cubebi-db-setup`, `cubebi-realm`, `cubebi-keycloak` or `cubebi-proxy`.
- **Values that differ per install** (the two public base URLs) are written once in `docker-compose.yml`, as YAML
  anchors used by the environment of `cubebi-keycloak`, `cubebi-realm` and `cubebi-proxy`, where the rehearsal's
  rename and its guard see them; no script holds one.

### Rotating the administrator's password

The driver signs in with `KEYCLOAK_ADMIN_PASSWORD`, so changing that key in `.env` alone makes the next deploy stop
at `cubebi-realm` (exit 1, naming this section; nothing is changed). Two ways work:

1. **Console first, then `.env`:** sign in to the console on 18456 as `admin`, change its password (Users → admin →
   Credentials → Reset password, not temporary), then put the same value into `KEYCLOAK_ADMIN_PASSWORD` in `.env` and
   deploy. The driver signs in with the new value.
2. **When the password is lost** (or a restored dump holds another one): stop Keycloak, create a temporary admin
   with the bootstrap password from `.env`, then deploy with the new `KEYCLOAK_ADMIN_PASSWORD`:

   ```sh
   docker compose stop keycloak
   docker compose run --rm --no-deps keycloak \
     bootstrap-admin user --optimized --no-prompt --username temp-admin --password:env KC_BOOTSTRAP_ADMIN_PASSWORD
   docker compose up -d --build --wait --remove-orphans
   ```

   `docker compose run` gives the container the service's own environment, in which `KC_BOOTSTRAP_ADMIN_PASSWORD`
   already holds `KEYCLOAK_BOOTSTRAP_ADMIN_PASSWORD` from `.env`; `--password:env` names that variable, so no secret
   enters the operator's shell or a command line.

   The driver's sign-in as `admin` is refused, it signs in as `temp-admin`, sets `admin`'s password from `.env` and
   removes `temp-admin`. `scripts/test-keycloak.sh` runs both ways and the refusal on throwaway containers (the
   second with `docker run` and the same environment and arguments, not through Compose).

## Consequences

- Keycloak's pages work only through the proxy; nothing on the host but the proxy can reach Keycloak, and its admin
  API is reachable only on 18456 with `Host: 127.0.0.1:18456`.
- Keycloak warns about plain HTTP in its log, in its own words (seen on a rehearsal copy on 2026-12-04): "Non-secure
  context detected; cookies are not secured, and will not be available in cross-origin POST requests. Please review
  whether this direct HTTP usage is expected." That is accepted until task 6.1.5, on the condition of
  [ADR 0021](/decisions/0021-caddy-single-entry) that the install is not exposed beyond localhost.
- `master` has no brute-force protection, and its token endpoint is open on 18456 to every local user of the host;
  the generated administrator password is what protects it.
- Sign-in cookies on plain HTTP: Keycloak sets `Secure; SameSite=None` cookies; on `localhost` and `127.0.0.1` Chrome
  stores them over HTTP (spike of 2026-12-03), Safari does not (Keycloak's source). Until task 6.1.5 the console and
  sign-in are tested in Chrome.
- `master`'s cookies are set for host `127.0.0.1` (path `/auth/realms/master/`), and browsers send cookies to every
  port of a host: on a shared host, another user's listener on `127.0.0.1` receives the administrator's session cookie
  if the browser is led there.
- The stack has three more containers (two of them one-shot), about 0.8 GiB more memory, and a slower first start
  (Keycloak takes about 20 seconds; CI's stack job has more time).
- A restored `keycloak` dump is brought back in line with `.env` by the next `up`, except the administrator's
  password, for which the second rotation path is the recovery (package 3 writes it into the restore runbook).
- An existing install upgrades with `./scripts/init-env.sh --add-missing` (the three new keys) and the usual
  `docker compose up -d --build --wait --remove-orphans`: the role and database are created inside the existing
  `cubebi-pgdata` volume, and the proxy is recreated with its second listener. Going back to an older commit leaves
  the `keycloak` database in place, unused.

## Alternatives considered

- **Everything at `/auth` on 18450:** one listener, but the admin console and the Admin REST API would share the
  app's origin and `Host` list. Rejected by the owner.
- **Keycloak publishing 18456 itself:** no proxy rules for the console, but Keycloak would have no `Host` check, no
  path guard and its own headers, on a port every local user can reach. Rejected by the owner.
- **A path guard on the raw `/auth` prefix** (before Caddy's matcher): a request such as
  `/x/../auth/admin/realms/cubebi/users/..%2f..%2f..%2f..%2frealms/cubebi/login-actions/x` skips it and is cleaned
  by Caddy into an allowed path, while the raw path is forwarded (second gate P pass, S2). The guard therefore runs
  inside the handler.
- **The database created by `db/init/`:** runs only on an empty data volume, so an existing install would never get
  it.
- **A realm file imported at first start:** see package 2 and decision D-1.2-c (the import skips a realm that
  exists).

## Note of 2026-12-05: the sign-in base moved to `127.0.0.1` (plan 1.3, package 0)

Decisions D-1.3-a and D-1.3-i of the [sign-in plan](https://github.com/zeshaq/cubebi/blob/main/docs/plans/1.3-sign-in.md)
(taken under the owner's standing approval of 2026-12-04) make `http://127.0.0.1:18450` the app's one address:

- **The sign-in base moved.** `KC_HOSTNAME` is `http://127.0.0.1:18450/auth` (it was `http://localhost:18450/auth`),
  so realm `cubebi`'s issuer is `http://127.0.0.1:18450/auth/realms/cubebi`, and `cubebi-realm` reconciles
  `bi-platform`'s redirect URI to `http://127.0.0.1:18450/api/auth/callback` and its post-logout redirect to
  `http://127.0.0.1:18450/` on the same `up` (the value [ADR 0023](/decisions/0023-realm-as-versioned-scripts) cites
  for the live stack changes with it). `master` and the admin listener do not change. A browser resolves `localhost`
  to `::1` as well, often first, where the stack does not listen and another user of the host could; `127.0.0.1`
  needs no change to hard rule 1 or to ADR 0021's port rule. Keycloak's loopback rule drops only the requested
  redirect URI's port before a second comparison, so the registered URI with its explicit port matches no other port
  (`verify.sh` checks it). Going back to an older commit moves it back the same way: the 307 below is not cached.
- **One address for page loads and `/auth`.** On the app's listener, a page load whose `Host` is not exactly
  `127.0.0.1:18450` (`localhost`, `[::1]`, another port, a name in `CUBEBI_ALLOWED_HOSTS`) is answered with a 307,
  marked `Cache-Control: no-store`, to the same path and query there; `/auth` on any such `Host` is the proxy's own
  403. Keycloak's pages name only the public address, so nothing of the stack sends a browser to `/auth` on another
  name, and no Keycloak cookie is ever set for `localhost`. `/api` is not redirected.
- **The app and the admin console now share the cookie host `127.0.0.1`.** Browsers send a host's cookies to every
  port of it, so the app's cookies (epic 1.3: `cubebi_session` and the sign-in cookies) would reach Keycloak with every
  `/auth` request on both listeners. The proxy removes every cookie whose name starts with `cubebi_` from the
  `Cookie` header on the way to Keycloak, on both listeners (`scripts/test-proxy.sh` tests every placement, and a
  Keycloak cookie whose value contains `cubebi_`, which is kept whole). The other way round, Keycloak's cookies are
  set with paths under `/auth/realms/…`, so the browser does not send them to the app's paths.
- **"Impersonate".** An administrator who uses "Impersonate" in the console for a realm `cubebi` user is then signed
  in to realm `cubebi` in the same browser, and from epic 1.3 package 2 on, to the app as that user. Accepted: an
  administrator's act, audited from task 1.7.1.
- **What stays open** (D-1.3-i): a person who types `localhost:18450` or `localhost:18456`, or uses an old bookmark,
  connects to whatever listens on `[::1]` at that port before any redirect can run; a squatter there receives no
  CubeBI or Keycloak cookie but can show a look-alike or relayed sign-in page or admin console and capture the
  password. `scripts/verify.sh` fails while anything but `127.0.0.1` listens at either port on this host (detected,
  not prevented; not on the machine of a person who comes in through a tunnel). Publishing `[::1]` as well is offered
  to the owner and needs a change to hard rule 1 and ADR 0021.
