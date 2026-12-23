# Configuration reference

Every setting, port, endpoint and table in the stack as of Phase 0. Update this page in the same pull request as
any change to them.

## Secrets and settings in `.env`

Created by `scripts/init-env.sh`; documented in `.env.example`; never committed. On an existing install,
`./scripts/init-env.sh --add-missing` appends only the keys `.env.example` names and the file lacks, with generated
values (it never changes, removes or reorders a line, writes through a temporary file and an atomic rename, keeps
mode 600 and prints key names only); the orchestrator runs it on the live `.env` before deploying a change that adds
keys, and the rehearsal on the carried `.env` of `--upgrade-from`. `./scripts/init-env.sh --self-test` checks it on
made-up files.

| Key | Used by | Purpose |
|---|---|---|
| `POSTGRES_PASSWORD` | `cubebi-db` | Password of the superuser `cubebi_admin` (setup, and the backup and restore of `keycloak`; never a session on `bi_app`, [ADR 0038](/decisions/0038-ops-read-role)) |
| `CUBE_READER_PASSWORD` | `cubebi-db`, Cube | Password of `cube_reader`, Cube's read-only login to `warehouse` |
| `APP_DB_PASSWORD` | `cubebi-db`, `cubebi-platform` | Password of `bi_app`, the platform service's login to its own database |
| `CUBEJS_API_SECRET` | Cube, `cubebi-platform` | Signs and verifies the JWTs the platform service sends to Cube. At least 32 characters |
| `CUBEBI_INTERNAL_TOKEN` | Cube, `cubebi-platform` | Shared secret for the query-log receiver |
| `CUBEJS_SQL_PASSWORD` | nothing since task 1.4.10 | No longer created by `.env.example` or `init-env.sh` ([ADR 0029](/decisions/0029-sql-protocol-closed)); an older `.env` keeps it, unused. `verify.sh` sends it once, if the env file still has it, as the old shared login it checks is refused |
| `SEED_ANCHOR_DATE` | `cubebi-db`, first start only | Last day of the sample data, `YYYY-MM-DD`. Empty means today. `init-env.sh` rejects another format; the first-start script also rejects a date that does not exist, before creating anything |
| `KEYCLOAK_DB_PASSWORD` | `cubebi-db-setup`, `cubebi-keycloak` | Password of the role `keycloak`, Keycloak's login to its database `keycloak`. `cubebi-db-setup` sets it in Postgres on every `up` when the role cannot already sign in with it, so a change in `.env` reaches Postgres at the next deploy |
| `KEYCLOAK_BOOTSTRAP_ADMIN_PASSWORD` | `cubebi-keycloak`, `cubebi-realm` | Password of the temporary admin `temp-admin` of realm `master`, which Keycloak creates only on its very first start and `cubebi-realm` removes once the permanent administrator exists. Also the password `kc.sh bootstrap-admin` is given to recover a lost administrator password ([ADR 0022](/decisions/0022-keycloak-behind-the-proxy#rotating-the-administrator-s-password)) |
| `KEYCLOAK_ADMIN_PASSWORD` | `cubebi-realm`, `verify.sh` | Password of the permanent administrator `admin` of realm `master` (the admin console on `127.0.0.1:18456`). `cubebi-realm` signs in with it on every `up`; changing it in `.env` alone makes the next deploy stop at `cubebi-realm`: change it in the console first ([ADR 0022](/decisions/0022-keycloak-behind-the-proxy#rotating-the-administrator-s-password)) |
| `KEYCLOAK_PLATFORM_CLIENT_SECRET` | `cubebi-realm`, `cubebi-platform`, `verify.sh` | The secret of the client `bi-platform` of realm `cubebi` ([ADR 0023](/decisions/0023-realm-as-versioned-scripts)). The platform authenticates with it (HTTP Basic) when it redeems a sign-in's code, refreshes a session and revokes one at sign-out or each one at sign-out everywhere ([ADR 0025](/decisions/0025-sign-in-and-sessions)). `cubebi-realm` sets it in Keycloak on every `up` when it differs (on stdin, never on a command line) and reads it back, so changing it in `.env` and deploying rotates it in both. At least 32 letters, digits or `. _ ~ -` (`init-env.sh` makes 64 hex digits). `verify.sh` compares it with the client's secret in memory |
| `DEMO_USERS_PASSWORD` | `scripts/seed-users.sh` | The password of the demo users of realm `cubebi` ([Demo users](/guide/demo-users)). Read by the seed from `.env` (never a command line) and sent to Keycloak only in a JSON body on stdin; a user created by the default (forced) seed must change it at the first sign-in. The realm's password policy applies (12 to 128 characters; `init-env.sh` makes 48 hexadecimal characters). Changing it later changes no existing user: the seed sets a password only when it creates a user. Not used by any container; `verify.sh` checks the logs for it like every other value |
| `CUBEBI_SESSION_KEY` | `cubebi-platform` | The session key ([ADR 0025](/decisions/0025-sign-in-and-sessions)): exactly 64 hexadecimal characters (32 bytes; `init-env.sh` makes it with `openssl rand -hex 32`, also under `--add-missing`). HKDF-SHA256 derives from it one key per use (the refresh token in `sessions`, and from package 2 the sign-in cookie and the signed-out marker). Compose refuses to start without it (`${CUBEBI_SESSION_KEY:?…}`), and the platform refuses any other shape. Changing it ends every session at its next request and every sign-in in progress: that is the rotation. `verify.sh` fails when the env file has none, and searches the logs for it like every other value |
| `CUBEBI_FIRST_ADMIN_PASSWORD` | `cubebi-realm` | Temporary password of the once-only `owner` in realm `cubebi` (plan 1.3 package 4): 20–128 characters, no control character, not `owner`; `init-env.sh` makes 48 hexadecimal characters. Used only when `cubebi_first_admin` is absent and no exact owner exists; sent in JSON on stdin. It stays in `.env` and backup env copies as a dead value after the password change, but an older dump can restore the temporary credential and make it valid again |
| `CUBEBI_ALLOWED_HOSTS` | `cubebi-proxy`, `cubebi-platform` | Not a secret. Extra host names the app answers to, comma-separated, without ports (for example a name that points at `127.0.0.1`). Plain host names only: the proxy refuses to start on an entry with a port, a wildcard or any character other than letters, digits, dots and hyphens. Empty by default; see [Host check](#host-check) |
| `CUBEBI_OIDC_*`, `CUBEBI_COOKIE_PREFIX` | `cubebi-platform` | Optional, fourteen keys: the identity provider as settings (plan 1.4 package 4, [ADR 0035](/decisions/0035-identity-provider-settings)); with none set the platform signs people in through CubeBI's own Keycloak exactly as before. `.env.example` lists them commented out and `init-env.sh` generates none (so `--add-missing` adds none). Every key, default and rule: [The identity provider](#the-identity-provider). `check-secrets.sh` treats every `.env` value of 8 or more characters as a secret, so leave these unset in a checkout where commits are made (a provider address would otherwise be refused in every commit that names it); changing that list changes a guard and is the owner's |

Changing a database password in `.env` after the first start does not change it in Postgres; alter the role too
(except `KEYCLOAK_DB_PASSWORD`, which `cubebi-db-setup` reconciles on every `up`).
The first-start script reads the passwords inside `psql` (`\getenv`), so they never appear on a command line.

### Environment of `cubebi-platform`

Set in `docker-compose.yml` from the keys above. The service reads and checks them once, at start
(`platform/src/config.ts`). A problem stops it with exit status 1 and a message on the container log that names
the variable and never prints its value (`Configuration error: APP_DB_URL is malformed: …`). The fields of the loaded
configuration that hold a secret (`CUBEJS_API_SECRET`, `APP_DB_URL`, `CUBEBI_INTERNAL_TOKEN`, `CUBEBI_SESSION_KEY`,
`KEYCLOAK_PLATFORM_CLIENT_SECRET`, and the client secret sent to the provider, `CUBEBI_OIDC_CLIENT_SECRET` or its
default) are not enumerable, so a configuration that reached a log by mistake would print none of them (a unit test
checks `util.inspect` and `JSON.stringify`). The platform asks the identity provider nothing at start.

| Variable | Default | Checked at start |
|---|---|---|
| `CUBEJS_API_SECRET` | none | Required, not empty |
| `APP_DB_URL` | none | Required: a `postgres://` or `postgresql://` URL with a host and a database name |
| `CUBEBI_INTERNAL_TOKEN` | empty | Optional; when empty, `/internal/query-log` refuses every request |
| `CUBEBI_ALLOWED_HOSTS` | empty | Comma-separated host names, trimmed and lower-cased |
| `CUBEBI_PUBLIC_URL` | none (`docker-compose.yml` sets the anchor `app-public-url`, `http://127.0.0.1:18450`) | Required: exactly the shape the proxy's entry point accepts, `http://127.0.0.1:<port>` with a port from 1 to 65535, not 80, no leading zero, and no path, trailing slash or query (`https://` waits for task 6.1.5, which changes the proxy and the platform together). It is the only `Origin` the CSRF check accepts |
| `CUBEBI_SESSION_KEY` | none | Required: exactly 64 hexadecimal characters. The message never holds the value |
| `KEYCLOAK_PUBLIC_URL` | none (`docker-compose.yml` sets the anchor `keycloak-public-url`, `http://127.0.0.1:18450/auth`) | Required: exactly `CUBEBI_PUBLIC_URL` followed by `/auth`. Realm `cubebi`'s issuer and its authorization endpoint are under it (plan 1.3 package 2) |
| `KEYCLOAK_URL` | none (`docker-compose.yml`: `http://keycloak:8080/auth`) | Required: `http://<host>:<port>/auth`. The token, certificates and revocation endpoints, reached only inside the network |
| `KEYCLOAK_PLATFORM_CLIENT_SECRET` | none | Required: at least 32 letters, digits or `. _ ~ -` (the realm driver's rule). The message never holds the value |
| `PORT` | `8080` | A port number from 1 to 65535 |
| `CUBE_URL` | `http://cube:4000` | An `http://` or `https://` URL |

The three `KEYCLOAK_*` keys stay required while the stack holds CubeBI's own Keycloak; with another provider's addresses
set (below) they are not used for sign-in.

#### The identity provider

Plan 1.4 package 4, task 1.4.8 ([ADR 0035](/decisions/0035-identity-provider-settings)): every fact about the identity
provider is a setting whose default is CubeBI's own Keycloak, as before. All fourteen keys are optional;
`docker-compose.yml` passes each to `cubebi-platform` with an empty default, and **an empty value means unset**. They are
read in `platform/src/config.ts` only; a key that is refused stops the platform at start with a message that names it
and never holds a value. No discovery document is read.

| Variable | Default | Checked at start |
|---|---|---|
| `CUBEBI_OIDC_ISSUER` | `KEYCLOAK_PUBLIC_URL/realms/cubebi` | The exact `iss` of the provider's tokens and authorization responses, used as written (no normalisation). Absolute, no user part, query (an empty `?` included) or fragment; `https`, or `http` only on host `127.0.0.1` |
| `CUBEBI_OIDC_AUTHORIZATION_URL` | the issuer + `/protocol/openid-connect/auth` | Where the browser is sent. The issuer's rules, and on the issuer's origin (scheme, host and port) |
| `CUBEBI_OIDC_TOKEN_URL`, `CUBEBI_OIDC_JWKS_URL`, `CUBEBI_OIDC_REVOCATION_URL` | `KEYCLOAK_URL/realms/cubebi/protocol/openid-connect/token`, `…/certs`, `…/revoke` | The back channel. Absolute, no user part, query or fragment; `https` for any host, or `http` only for a single-label host name that begins with a letter (a container name on the stack's own network; an all-digit or `0x…` label, which the URL parser reads as an address, is refused). The rule checks the name's shape only: Docker's resolver passes a name that is not a container on the platform's network to the host's resolver and its search domains, so an `http` back-channel address is safe only for a container of the same network (else the client secret could travel in clear to another host) |
| *the five above* | | All five or none: a partial set stops the platform, naming the missing keys (D-1.4-o) |
| `CUBEBI_OIDC_CLIENT_ID` | `bi-platform` | 1 to 255 letters, digits, `_`, `-` or `.`. Also the value `azp` must have when an ID token carries it |
| `CUBEBI_OIDC_CLIENT_SECRET` | `KEYCLOAK_PLATFORM_CLIENT_SECRET` | Sent with HTTP Basic (D-1.4-r). At least 32 letters, digits or `. _ ~ -`; **required when the five addresses are set**, so the Keycloak client's secret is never sent to another provider by default. Never printed |
| `CUBEBI_OIDC_SCOPES` | `openid` | Names of lower-case letters, digits, `_`, `.`, `:` and `-` separated by single spaces; `openid` must be among them; `offline_access` is refused (D-1.3-l) |
| `CUBEBI_OIDC_CA_FILE` | unset | A path inside `cubebi-platform` to a PEM file; `docker-compose.yml` mounts nothing (the deploying side mounts the file). It must be readable and hold at least one certificate, every certificate block in it parsing; it is refused when no back-channel address in use is `https`. When set, every call to the provider goes through `undici` 8.14.1's `fetch` with a dispatcher that trusts exactly these certificates (host-name checking, the 5-second limit and "no redirect followed" unchanged); `undici` is loaded then only, and every other outbound call (the Cube proxy's among them) keeps Node's own `fetch`, dispatcher and trust: the platform puts back the global dispatcher `undici` replaces when it loads, and does not start if it cannot (D-1.4-u, [ADR 0035](/decisions/0035-identity-provider-settings)). Unset: `undici` is never loaded; Node's own `fetch`, as before |
| `CUBEBI_OIDC_GROUPS_CLAIM` | `groups` | The ID-token claim of the groups. 1 to 255 letters, digits, `_`, `-` or `.`; one top-level key read as an own property (a `.` is part of the name, never a path) |
| `CUBEBI_OIDC_COUNTRY_CLAIM` | `country` | The same rule; the value `-` means the provider carries no such claim: nobody has a country, so every policy that needs one gives no rows, except under an admin's view-as context, audited, which carries the country the admin chose (task 1.4.6, [ADR 0036](/decisions/0036-view-as), [View as](#view-as)) |
| `CUBEBI_OIDC_ROLES_CLAIM` | `roles` | The same rule; may name the same claim as the groups |
| `CUBEBI_OIDC_ROLE_NAMES` | each role's own name | Exactly four pairs `viewer=<name>,explorer=<name>,developer=<name>,admin=<name>`, in any order, each role once, four different names, each 1 to 64 letters, digits, `_`, `-` or `.` with an optional leading `/` (D-1.4-p). An entry of the roles claim equal to a name, exactly and case-sensitively, is that role; other entries are ignored; the highest role counts; none is a Viewer |
| `CUBEBI_COOKIE_PREFIX` | `cubebi` | A letter, then letters, digits or `_`, at most 32 (so never `__`). Names the three cookies `<prefix>_session`, `<prefix>_signin_<8 hex>` and `<prefix>_signed_out` (D-1.4-s). A prefix other than `cubebi` is refused unless the five addresses are set: CubeBI's own Keycloak is reached through `cubebi-proxy`, which removes the app's cookies on the way to it by the name `cubebi_…` only (`proxy/Caddyfile`). With another provider and another prefix, CubeBI's own Keycloak, still in the stack until task 5.10.4, receives the app's cookies if a browser opens its pages (`/auth`, the admin listener): a limit until the live switch |

The claim names apply only where the ID token's raw claims are read (at sign-in and at every session check); the
session row stores its fixed keys `groups`, `roles` and `country` and is read by them. The library's permission for
plain `http` (`allowInsecureRequests`) is given only when the authorization address or a back-channel address is
`http` (the defaults, by ADR 0021, until task 6.1.5). A failed TLS connection to the provider is logged by a fixed word:
`tls_untrusted`, `tls_host_name` or `tls_other`. What another provider must offer, and what the person sees without it,
is in ADR 0035.

### `cubebi-proxy`

The single entry ([ADR 0021](/decisions/0021-caddy-single-entry), amended by
[ADR 0022](/decisions/0022-keycloak-behind-the-proxy)): Caddy, built from `proxy/` (`proxy/Dockerfile`,
`proxy/Caddyfile`, `proxy/entrypoint.sh`), on plain HTTP on the container's port 8080, published as
`127.0.0.1:18450`, and on its port 8081, published as `127.0.0.1:18456` (Keycloak's admin console only). Its address
on `cubebi-net` is fixed, `10.246.10.250`. No volume and no secret. It starts once `cubebi-platform` and
`cubebi-keycloak` are healthy and `cubebi-realm` has exited with status 0.

| Variable | Default | Checked at start |
|---|---|---|
| `CUBEBI_ALLOWED_HOSTS` | empty | `entrypoint.sh` splits it at commas, trims and lower-cases each entry and drops empty ones, and refuses to start (exit 1, the entry named on the log) on one that is not a plain host name. The list becomes `CUBEBI_PROXY_HOSTS`, which the Caddyfile's host matcher reads |
| `KEYCLOAK_ADMIN_URL` | `http://127.0.0.1:18456/auth` (set in `docker-compose.yml`) | `entrypoint.sh` refuses to start unless it is exactly `http://127.0.0.1:<port>/auth` (a port from 1 to 65535, no leading zero), and makes `CUBEBI_ADMIN_HOSTPORT` (`127.0.0.1:<port>`) of it, the only `Host` the admin listener accepts |
| `CUBEBI_PUBLIC_URL` | `http://127.0.0.1:18450` (the anchor `app-public-url` in `docker-compose.yml`; plan 1.3 package 0) | The app's one address. `entrypoint.sh` refuses to start (exit 1, a message naming the variable, Caddy not started) unless it is exactly `http://127.0.0.1:<port>` (a port from 1 to 65535 other than 80, no leading zero, no path, no trailing slash; a browser leaves `:80` out of `Host`, so with port 80 every page load would be redirected to itself), and makes `CUBEBI_PUBLIC_HOSTPORT` (`127.0.0.1:<port>`) of it: the only `Host` on which 18450 serves page loads and `/auth`. The health check sends it as `Host` |

| What | Setting |
|---|---|
| Caddy global options | `admin off`, `auto_https off`, `persist_config off`: no admin endpoint, no certificates and no call to a certificate authority, no configuration written to disk |
| User | `nobody` (65534), the official image's own; port 8080 needs no capability |
| Data and config folders | `/data` and `/config` are `tmpfs` (owned by 65534, mode 0700); Caddy writes only its instance id and lock files there |
| Routes on 18450, in order | (0) a request whose URI, as Go rebuilds it (`{http.request.uri}`, the same value `{uri}` puts into the 307's `Location`; not the raw request line), does not start with `/` (an opaque form such as `http:@evil.example/x`, which would otherwise end up after the 307's fixed host): `400 {"error":"Bad request"}`, before everything else, also on 18456. Because the guard reads the rebuilt URI, an absolute-form target with an accepted name (`GET http://127.0.0.1:18450 HTTP/1.1`, an empty path included, which Go rebuilds as `/`) and an authority-form `CONNECT` to an accepted name (`CONNECT 127.0.0.1:18450`, rebuilt as `/`) pass it and end on the fixed host like any other request; a `CONNECT` to another name is refused by rule (1); `OPTIONS *` is answered by Go's server itself (200, empty body) and never reaches these rules; (1) a `Host` name not allowed: `403 {"error":"Host not allowed"}` on every path; (2) `/internal`, `/internal/…` (cleaned path), or any decoded path with a segment named `internal`: `404 {"error":"Not found"}`, never forwarded; (3) `/auth` and `/auth/…` (cleaned path, any case): on any `Host` but exactly `CUBEBI_PUBLIC_HOSTPORT` (`127.0.0.1:18450`) `403 {"error":"Host not allowed"}`; on it the [path guard](#keycloak-behind-the-proxy), then only the sign-in allow-list is forwarded to `keycloak:8080`; everything else is `404 {"error":"Not found"}`; (4) `/api/…` and `/cubejs-api/…`: forwarded to `platform:8080` with the `Host` header unchanged, on every accepted name (never redirected); (5) everything else: on any `Host` but exactly `127.0.0.1:18450`, `307` to `http://127.0.0.1:18450` with the same path and query, `Cache-Control: no-store` (a 307, never a 308, which browsers may cache); on it the client's files from `/srv`. An unknown path is the file server's `404 {"error":"Not Found"}`; there is no fallback to `index.html`. If the platform or Keycloak cannot be reached: `502 {"error":"Bad Gateway"}` |
| Routes on 18456, in order | (0) a request whose rebuilt URI (`{http.request.uri}`, as on 18450) does not start with `/`: `400 {"error":"Bad request"}`; (1) any `Host` other than `127.0.0.1:18456` (`localhost`, another port, a missing `Host`): `403 {"error":"Host not allowed"}`; (2) `/auth` and `/auth/…`: the path guard, then only the console's allow-list is forwarded to `keycloak:8080`, everything else `404 {"error":"Not found"}`; (3) everything else: `404 {"error":"Not found"}` |
| Path matching | Caddy compares the path decoded (`%xx` undone), cleaned (dot segments resolved, repeated slashes merged) and without regard to case, and forwards the path as the client sent it |
| Host matching | The allow-list (route 1) compares the `Host` header without its port, without regard to case: `localhost`, `127.0.0.1`, `[::1]` and the listed names. Caddy also takes the loopback spellings `::1` and `[::1` without brackets or with one. A request with no `Host` (HTTP/1.0) gets 403; in HTTP/1.1 a missing `Host` is refused by the Go HTTP server (400, without the headers below) and an empty one by Caddy (400). The one-address test (routes 3 and 5) compares the whole `Host` header, port included, with `127.0.0.1:18450` exactly. A request target in absolute form (`GET http://127.0.0.1:18450/x`) has its authority replace the `Host` header (RFC 9112), so that authority is what every rule here compares; no browser sends one to an origin server |
| Health check | `curl -fsS -o /dev/null -H "Host: ${CUBEBI_PUBLIC_URL#http://}" http://127.0.0.1:8080/` every 15 s (`proxy/Dockerfile`): `/` with the public `Host`, so it passes only when the client's `index.html` is served (on another `Host`, `/` is the 307, which `curl -f` would count as healthy) |
| Response headers | Under `/auth`, a response forwarded from Keycloak follows the [per-header rules](#keycloak-behind-the-proxy) below. On every other response the proxy sends, its own 403, 404 and 502 under `/auth` and on 18456 and the platform's answers included (the proxy's value replaces one the platform sent): `Content-Security-Policy: default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: same-origin`, `X-Frame-Options: DENY`. Caddy also sends `Server: Caddy` |
| Caching | `index.html` (also as `/`) and `theme-init.js`: `Cache-Control: no-cache`; `/assets/…` (Vite's hashed files): `public, max-age=31536000, immutable`; errors: `no-cache`; the 307 to the one address: `no-store` |
| Access log | None (nothing in the Caddyfile turns one on; a logout URL can carry an `id_token_hint`) |

### Keycloak behind the proxy

[ADR 0022](/decisions/0022-keycloak-behind-the-proxy). `cubebi-keycloak` publishes no port; browsers reach it only
through `cubebi-proxy`.

| What | Setting |
|---|---|
| Path guard (both listeners, inside each handler that forwards to Keycloak) | `404 {"error":"Not found"}` for a decoded path with a dot segment, `;`, `\` or `//`, and for a raw request target whose part before `?` holds `%2f`, `%5c`, `%2e`, `%25`, `%3b` or `%00` (any case). A `redirect_uri` in the query string is not affected |
| Sign-in allow-list (18450) | `/auth/realms/cubebi/protocol/openid-connect/auth`, `…/logout`, `…/logout/logout-confirm`; `/auth/realms/cubebi/login-actions/…`; `/auth/resources/<version>/login/<theme>/…` and `/auth/resources/<version>/common/<theme>/…` (a theme and a file required: not a realm's message bundle, `/auth/resources/<realm>/<type>/<locale>`). Not the token, certificate, userinfo, account or well-known endpoints, nor realm `master`. A path is added only through gate P |
| Console allow-list (18456) | `/auth/admin/…`, `/auth/realms/master/protocol/openid-connect/…`, `/auth/realms/master/login-actions/…`, `/auth/resources/…`. An object whose name needs an encoded `/`, `%`, `;` or `.` (a role named `a/b`) cannot be opened through it |
| Headers on a response from Keycloak (per header) | `Content-Security-Policy`, `X-Frame-Options` and `Referrer-Policy`: Keycloak's own where it sent one; otherwise `frame-ancestors 'self'; object-src 'none'; base-uri 'self'`, `SAMEORIGIN` and `same-origin`. `X-Content-Type-Options: nosniff` always. `Strict-Transport-Security` removed (task 6.1.5) |
| Forwarding headers to Keycloak | The proxy sets `X-Forwarded-For`, `-Proto` and `-Host`; a client's `X-Forwarded-Port`, `X-Forwarded-Prefix`, `X-Forwarded-Ssl` and `Forwarded` are removed, and so are `Upgrade` and `Connection` (no upgrade reaches Keycloak). Keycloak trusts `X-Forwarded-*` only from `10.246.10.250` |
| The app's cookies | Removed from the `Cookie` header of every request forwarded to Keycloak, on both listeners: every cookie whose name starts with `cubebi_` (the app and the admin console share the cookie host `127.0.0.1` since plan 1.3 package 0). A Keycloak cookie whose value contains `cubebi_` is kept whole. Requests to `/api` keep them |
| Protocol | HTTP/1.1 only on both listeners (`protocols h1`): no HTTP/2 with prior knowledge, no `h2c` upgrade |
| `master`'s `frontendUrl` | The admin URL, `http://127.0.0.1:18456/auth`, set by `cubebi-realm` on every `up`; so `master`'s issuer is `http://127.0.0.1:18456/auth/realms/master` |

### `cubebi-keycloak`

Built as `cubebi-keycloak:local` from `keycloak/Dockerfile` (target `server`; build context `keycloak/`, filtered by
`keycloak/.dockerignore`, an allow-list that admits only `realm/`), the pinned Keycloak image with these build
options run through `kc.sh build`: `KC_DB=postgres`, `KC_HEALTH_ENABLED=true`, `KC_HTTP_RELATIVE_PATH=/auth`,
`KC_HTTP_MANAGEMENT_RELATIVE_PATH=/`. It runs `start --optimized` (production mode) as the image's user 1000.

| Variable | Value |
|---|---|
| `KC_DB_URL`, `KC_DB_USERNAME`, `KC_DB_PASSWORD` | `jdbc:postgresql://db:5432/keycloak`, `keycloak`, `KEYCLOAK_DB_PASSWORD` from `.env` |
| `KC_DB_POOL_MAX_SIZE` | `20` |
| `KC_HTTP_ENABLED` | `true` (plain HTTP until task 6.1.5) |
| `KC_HOSTNAME` | `http://127.0.0.1:18450/auth`: the public base URL of the sign-in pages (the YAML anchor `keycloak-public-url` in `docker-compose.yml`), on the app's one address (plan 1.3 package 0, D-1.3-i); realm `cubebi`'s issuer is `http://127.0.0.1:18450/auth/realms/cubebi` |
| `KC_HOSTNAME_ADMIN` | `http://127.0.0.1:18456/auth`: the admin console's (anchor `keycloak-admin-url`, also given to `cubebi-realm` and `cubebi-proxy` as `KEYCLOAK_ADMIN_URL`) |
| `KC_HOSTNAME_BACKCHANNEL_DYNAMIC` | `true`: the platform can use `http://keycloak:8080/auth` inside the network (epic 1.3) |
| `KC_PROXY_HEADERS`, `KC_PROXY_TRUSTED_ADDRESSES` | `xforwarded`, `10.246.10.250` (the proxy's fixed address only) |
| `KC_BOOTSTRAP_ADMIN_USERNAME`, `KC_BOOTSTRAP_ADMIN_PASSWORD` | `temp-admin`, `KEYCLOAK_BOOTSTRAP_ADMIN_PASSWORD`; used by Keycloak only when `master` does not exist yet |
| `JAVA_OPTS_KC_HEAP` | `-XX:MaxRAMPercentage=50 -XX:InitialRAMPercentage=25 -XX:MinHeapFreeRatio=10 -XX:MaxHeapFreeRatio=30` |
| Limits | `mem_limit: 1536m`, `cpus: 2` |

### `cubebi-db-setup` and `cubebi-realm`

Two one-shot containers ([ADR 0022](/decisions/0022-keycloak-behind-the-proxy)); each runs on every
`docker compose up` and must exit with status 0. No script is read from the working tree: both are built into their
images.

| | `cubebi-db-setup` | `cubebi-realm` |
|---|---|---|
| Image | `cubebi-db-setup:local`: the pinned Postgres image with `db/setup/setup.sh` (build context `db/setup/`, allow-list `db/setup/.dockerignore`) | `cubebi-realm:local`: the pinned Keycloak image (`keycloak/Dockerfile`, target `realm`) with `keycloak/realm/` in `/opt/cubebi/realm/` |
| Runs | After `cubebi-db` is healthy, as `cubebi_admin` (user `postgres` in the container). A `tmpfs` at `/var/lib/postgresql/data`, the base image's declared volume, so no anonymous volume is created | After `cubebi-keycloak` is healthy, as user 1000; `cubebi-proxy` starts only after it exited 0 |
| Environment | `PGHOST=db`, `PGUSER=cubebi_admin`, `PGDATABASE=postgres`, `PGPASSWORD` (`POSTGRES_PASSWORD`), `KEYCLOAK_DB_PASSWORD`, `APP_DB_PASSWORD` (its one session on `bi_app` runs as `bi_app`) | `KEYCLOAK_URL=http://keycloak:8080/auth`, `KEYCLOAK_ADMIN_URL`, `CUBEBI_PUBLIC_URL` (`http://127.0.0.1:18450`, the anchor `app-public-url` in `docker-compose.yml`), `KEYCLOAK_ADMIN_USERNAME=admin`, `KEYCLOAK_ADMIN_PASSWORD`, `KEYCLOAK_BOOTSTRAP_ADMIN_USERNAME=temp-admin`, `KEYCLOAK_BOOTSTRAP_ADMIN_PASSWORD`, `KEYCLOAK_PLATFORM_CLIENT_SECRET`, `CUBEBI_FIRST_ADMIN_PASSWORD`, `KCADM_CONFIG_DIR=/run/cubebi-kcadm` (a `tmpfs`, owned by 1000, mode 0700) |
| Does | Role `keycloak` (LOGIN only) created if missing; its password set from `KEYCLOAK_DB_PASSWORD` when it cannot sign in with it (in a transaction with statement, error-statement and slow-statement logging off); database `keycloak` owned by `keycloak` created if missing; every privilege on `keycloak` revoked from `PUBLIC`, on `bi_app` and `warehouse` from `keycloak`; then the read role `cubebi_ops` ([Databases](#databases)) created if missing, its attributes and the missing password set again, and its grants on `bi_app` made as `bi_app` under the migration runner's advisory lock | Signs in to `master` as `admin` (on the first run, or after `kc.sh bootstrap-admin`, as `temp-admin`, then creates `admin`, sets its password from `.env` and gives it `master`'s `admin` role); checks the records of every realm against the scripts; removes every temporary admin (a failed search for them fails the run: exit 1, never "none left"); applies the [realm scripts](#realm-cubebi) not yet applied and records each; sets `master`'s `frontendUrl` to `KEYCLOAK_ADMIN_URL`, and `bi-platform`'s redirect URI, post-logout redirect and secret (each only when it differs), and reads them back; creates realm `cubebi`'s `owner` once, preserving any pre-existing account as described below, with `cubebi_first_admin` written last |
| Refuses | Exit 3, nothing created or changed: a `keycloak_saved_…` database exists and `keycloak` is missing, has no `realm` table, or an empty one (an unfinished restore of the `keycloak` database; the message names the restore runbook). Exit 2: a password variable is empty. After Keycloak's part is in place: exit 5 when the session as `bi_app` cannot be opened or a grant fails, exit 6 when the migrations hold their lock for 10 minutes (run the same `up` again) | Exit 1: neither `admin` nor `temp-admin` can sign in (the message names the rotation path), or a script failed or removed a record of its realm (it is not recorded and runs again next time, and the scripts whose records it removed run again with it), or a realm's records could not be read before a script (nothing applied), or a first-admin marker/user/role/account read failed. Exit 2, before signing in: a variable is missing or malformed (the first-admin value must be 20–128 characters, contain no control character and differ from `owner`), `KCADM_CONFIG_DIR` is not a writable `tmpfs` mount, or the scripts break a rule (a file that is not a script, two with one version, a header missing, a `.json` script that is not its realm's first or names `master`, a script naming `cubebi_script_`). Exit 3, nothing changed: an applied script changed, a realm records a version the image lacks, or a pending script is numbered below the newest applied one |
| Secrets | psql reads the password with `\getenv`; nothing printed | `kcadm.sh` signs in with `KC_CLI_PASSWORD` in its environment; a password reaches Keycloak only in a JSON body on stdin (`-f -`); its token file is on the `tmpfs` and removed at exit |

### Realm `cubebi`

Created and changed only by the versioned scripts in `keycloak/realm/`
([ADR 0023](/decisions/0023-realm-as-versioned-scripts)). To add a change, see
[the workflow guide](/guide/workflow#a-change-to-the-realm).

`verify.sh` (its drift check, seven checks, and an eighth on a copy, plus three separate first-administrator checks) compares exactly this, and nothing else of the realm,
with the values written in `verify.sh` itself: the records (`cubebi_script_NNNN` of every realm script of the tree, with its SHA-256, on realm
`cubebi`, and none on `master`); of realm `cubebi`, `enabled` (`true`), `sslRequired` (`external`),
`registrationAllowed`, `resetPasswordAllowed`, `editUsernameAllowed`, `verifyEmail`, `rememberMe`,
`registrationEmailAsUsername` and `duplicateEmailsAllowed` (each `false`), `loginWithEmailAllowed` (`true`), no identity
provider, the groups `/finance` and `/all-countries` present and the four realm roles present; of client `bi-platform`, every setting in its row
below, its three mappers and its role scope, and its secret against `.env`; of the user profile, attribute `country`
(edit `admin` only, view `admin` and `user` at most, one value) and unmanaged attributes off; the security settings
of `0003_security.sh` (the password policy, every brute-force and OTP value in the table below, the browser flow
`browser` with its subflow "Browser - Conditional 2FA" `CONDITIONAL`, its condition "user configured" `REQUIRED`, the
OTP form `ALTERNATIVE` or `REQUIRED` and WebAuthn `DISABLED`); the set of client ids (exactly `account`,
`account-console`, `admin-cli`, `bi-platform`, `broker`, `realm-management`, `security-admin-console`, so a client added
by hand fails) and that no client allows a direct access grant; the sign-in session settings (SSO idle exactly 1800 s,
maximum exactly 36000 s, remember-me off, refresh-token revocation `revokeRefreshToken` off), no setting with `session`
in its name on `bi-platform`, its default client scopes exactly `acr`, `basic`, `email`, `profile`, `roles`,
`web-origins` and its optional ones exactly `address`,
`microprofile-jwt`, `organization`, `phone` (so `offline_access` back among them fails), and its offline-session count 0
(plan 1.3 package 2); the events settings of `0006_admin_events.sh` (task 1.7.3): `adminEventsEnabled` `true`,
`adminEventsDetailsEnabled` `false`, `eventsEnabled` `false` (each must be present as `true` or `false`), the realm
attribute `adminEventsExpiration` absent and no attribute or top-level field whose name holds both "admin" and "expir"
in any case, with the attributes map holding one of this tree's records as the proof that it was read (read from the
same read of the realm as the security settings, so it adds no sign-in); and on a copy only (any prefix but `cubebi`), the seventeen demo users of
`scripts/seed-users.sh`, each enabled, with its country, its group (`demo-admin` alone in `all-countries`) and exactly
its role. The separate first-admin check requires `cubebi_first_admin` to hold a readable creation time and user id and
at most one exact `owner`; a failed read fails, while missing, disabled and `UPDATE_PASSWORD`-pending states are
information. The second (task 1.4.2) requires the marker's account to be in `all-countries`; a deleted account passes
with an information line, a failed read fails. The third (task 1.5.1, [ADR 0031](/decisions/0031-roles-and-permissions))
requires the marker's account to hold the realm role `admin` among its effective realm roles
(`users/<id>/role-mappings/realm/composite`, which also counts a role held through a group or a composite role, as the
`roles` claim does): without it the first administrator would sign in as a lower role. A deleted account passes with an
information line; a failed read, or an answer that is not a list of roles, fails. Other groups and roles, the
users on the live stack and the remaining realm settings (themes, token lifetimes and so on) are not compared.

| Item | Value |
|---|---|
| Scripts | `0001_realm.json` (creates the realm), `0002_user_profile.sh` (the user profile), `0003_security.sh` (the security settings below, task 1.2.4), `0004_no_offline_access.sh` (no offline tokens for `bi-platform`, plan 1.3 D-1.3-l), `0005_all_countries.sh` (the group `all-countries`, and in it the first administrator the marker names and `demo-admin`, when they exist; task 1.4.2, [ADR 0030](/decisions/0030-access-policies)), `0006_admin_events.sh` (Keycloak's admin events on, task 1.7.3, [ADR 0032](/decisions/0032-audit-log)). Each is recorded on the realm it applies to as the attribute `cubebi_script_NNNN` = `sha256:<SHA-256 of the file> <file name>` |
| First administrator | Driver reconciliation, not a script. Marker `cubebi_first_admin` = creation time and user id, written last. Marker absent/no exact `owner`: enabled `owner`, temporary `CUBEBI_FIRST_ADMIN_PASSWORD`, required actions `UPDATE_PASSWORD` and `VERIFY_PROFILE`, realm role `admin` plus `default-roles-cubebi`, the group `all-countries` (task 1.4.2), no client role or attributes. Marker absent/existing owner: preserve representation and credential, add only the missing admin role, the group `all-countries` and the marker (a realm without the group stops the step, no marker written). Marker present: never re-create, enable, rename or reset the account. No e-mail or name initially; `VERIFY_PROFILE` asks for them after the password change |
| Realm settings | `sslRequired` `external`; registration, e-mail verification, password reset, user-name edits, "remember me", e-mail as user name and duplicate e-mails off; sign-in with the e-mail address on; no identity provider |
| Groups | `finance` (top level, path `/finance`): with a country, the true `cost`, `gross_profit` and `gross_margin` of the person's own rows. `all-countries` (top level, path `/all-countries`, `0005_all_countries.sh`): every country's rows. Neither implies the other ([ADR 0030](/decisions/0030-access-policies)) |
| Realm roles | `admin`, `developer`, `explorer`, `viewer` (and Keycloak's own defaults). What each may do in CubeBI: [Roles and permissions](#roles-and-permissions) |
| Client `bi-platform` | Confidential (client secret `KEYCLOAK_PLATFORM_CLIENT_SECRET`); standard flow only; PKCE `S256` required; no implicit flow, direct grant, service account, device, CIBA or token-exchange grant; `fullScopeAllowed` off, scope: the four roles; no web origins. Redirect URI `CUBEBI_PUBLIC_URL/api/auth/callback` (live: `http://127.0.0.1:18450/api/auth/callback`; Keycloak refuses the same path on another port of `127.0.0.1`, without a port, or on `localhost`), post-logout redirect `CUBEBI_PUBLIC_URL/`, both set by `cubebi-realm` |
| Client scopes of `bi-platform` | Default: `acr`, `basic`, `email`, `profile`, `roles`, `web-origins`. Optional: `address`, `microprofile-jwt`, `organization`, `phone`. `offline_access` was optional on a realm made by `0001` (spike Q11); `0004_no_offline_access.sh` removes it (it first reads both lists and stops, changing nothing, if they differ from these with or without `offline_access`). Keycloak 26.8.2 then refuses an authorization request of `bi-platform` that asks for `scope=openid offline_access` with `invalid_scope`, before any login page (`scripts/test-realm.sh`). The realm's own role and client scope `offline_access` stay |
| Mappers of `bi-platform` | Into the ID token and userinfo only (not the access token): `groups` (group membership, claim `groups`, full path off: `["finance"]`, `["all-countries", "finance"]`), `country` (user attribute `country`, claim `country`, one string), `roles` (realm roles in the client's scope, claim `roles`, a list) |
| User profile | Keycloak's `username`, `email`, `firstName`, `lastName` as it creates them; `country`: one value, 1 to 64 characters, viewed by the user and administrators, edited by administrators only (the account API answers 400 `error-user-attribute-read-only`). Unmanaged attributes off |
| Password policy | `length(12) and maxLength(128) and notUsername(undefined) and notEmail(undefined) and passwordHistory(3)`: 12 to 128 characters, not the user name, not the e-mail address, none of the last 3; no rule on character classes. Applies wherever a password is set (the forced change at sign-in, the admin console and API, an import) |
| Brute-force detection | On, strategy `MULTIPLE` (the wait is `waitIncrementSeconds` 60 times the failures in a row divided by `failureFactor` 5, rounded down): wrong passwords or one-time codes 1 to 4 lock nothing, 5 to 9 each lock the user out for 60 s, 10 to 14 for 120 s, 15 to 19 for 180 s (attempts while locked out are refused and not counted). Each of those 15 waits is a temporary lockout, and the 20th failure, a 16th lockout, more than `maxTemporaryLockouts` 15 (`permanentLockout` on), disables the user until an administrator enables it. Two failures less than 1000 ms apart lock for 60 s without counting as a temporary lockout (`quickLoginCheckMilliSeconds`, `minimumQuickLoginWaitSeconds`). The count resets on a successful sign-in and on a failure more than 12 h after the one before (`maxDeltaTimeSeconds` 43200). `maxFailureWaitSeconds` is Keycloak's default 900 and never reached. While locked out or disabled the login page says only "Invalid username or password." |
| One-time codes | OTP policy: time-based (`totp`), `HmacSHA1`, 6 digits, 30 s, look-around 1, a code cannot be used twice. The browser flow is Keycloak's `browser`: its subflow "Browser - Conditional 2FA" asks for a code only of a user who has set one up (an administrator adds the required action "Configure OTP" to a user, who sets it up at the next sign-in). WebAuthn stays disabled; security keys and passkeys are deferred to task 6.1.5 (HTTPS and a passkey policy) |
| Events | `0006_admin_events.sh` (task 1.7.3, decisions D-1.7-g and D-1.7-h, [ADR 0032](/decisions/0032-audit-log)): admin events on (`adminEventsEnabled`), their details off (`adminEventsDetailsEnabled`: no representation of the changed object is kept), no admin events expiration (the realm attribute `adminEventsExpiration`, which Keycloak 26.8.2's admin console writes and its clean-up reads, absent: kept forever), login events off (`eventsEnabled`; CubeBI records its own sign-ins). The events listener stays Keycloak's default `jboss-logging`. The script reads these first and stops, changing nothing, unless they are as `0001` leaves them (all off, no expiration) or already the target. Realm `master`'s events stay off. Admin events are rows of the `keycloak` database (`admin_event_entity`). Each holds the operation, the resource type and path (with the ids of the users, groups or clients changed), the time, and the administrator's realm, client, user id and IP address (behind the proxy, the Docker network's gateway); a group-membership event also holds the changed user's username and e-mail (`details`; the username alone for a user without an e-mail, D-1.7-k); a user update that disables or enables the user holds the flag's old and new value (`details` `previous_enabled` and `updated_enabled`, each `true` or `false`, D-1.7-l); no other event holds `details`, and no event holds a representation. What they do not say, and how to read them: [ADR 0032](/decisions/0032-audit-log) |
| Clients | Keycloak's built-ins and `bi-platform`; no client allows a direct access grant (`0003_security.sh` turns off `admin-cli`'s, before any user is seeded) |
| Sessions | As Keycloak creates a realm, untouched by the scripts: SSO idle 1800 s, SSO maximum 36000 s, remember-me off, no session setting on `bi-platform`. They equal the platform's limits (D-1.3-c), and `verify.sh` pins them exactly; no offline session of `bi-platform` |
| Demo users | Not created by the scripts: `scripts/seed-users.sh` ([Demo users](/guide/demo-users)), on a copy, in CI and in the tests; on the live install only with the owner's word |

### Environment of `cubebi-migrate`

The one-shot container that applies the migrations of `bi_app` ([Migrations](#migrations)) gets one variable and
reads nothing else (`loadMigrateConfig` in `platform/src/config.ts`):

| Variable | Default | Checked at start |
|---|---|---|
| `APP_DB_URL` | none | Required: a `postgres://` or `postgresql://` URL with a host and a database name. The same value as the platform's, built from `APP_DB_PASSWORD`; the runner connects as the role it names (`bi_app`) |

## Settings fixed in `docker-compose.yml`

| Setting | Value | Why |
|---|---|---|
| `CUBEJS_DEV_MODE` | `false` | Development mode disables authentication |
| `CUBEJS_TELEMETRY`, `CUBESTORE_TELEMETRY` | `false` | No outbound traffic |
| `CUBEJS_REFRESH_WORKER` | `false` on `cubebi-cube`, `true` on `cubebi-cube-refresh` | Builds are separated from queries |
| `CUBEJS_PG_SQL_PORT` | `15432` (API container only, not published) | Starts Cube's SQL interface, which the REST routes `cubesql`, `cubesql/params`, `convert-query` and `sql-filters` run on. Its Postgres wire protocol refuses every sign-in: `checkSqlAuth` in `cube/cube.js` ([ADR 0029](/decisions/0029-sql-protocol-closed)). The port is declared with `expose: ["15432"]` (not published), so the Kimi launcher's reachability probe, which takes its targets from each container's exposed ports, keeps testing it. `CUBEJS_SQL_USER`, `CUBEJS_SQL_PASSWORD` and `CUBEJS_SQL_SUPER_USER` are not set (`verify.sh` checks the names, with `CUBEJS_PG_SQL_PORT` as the proof that the listing was read) |
| `CUBEJS_SCHEDULED_REFRESH_TIMEZONES` | `UTC` | Time zone for pre-aggregation partitions |
| `CUBEJS_LOG_LEVEL` | `warn` | Container logs show warnings and errors; the query log is separate |
| `CUBEJS_DEFAULT_API_SCOPES` | `meta,data` (both Cube services) | The backstop of the API scopes (task 1.4.5, [ADR 0034](/decisions/0034-api-scopes-per-role)): with `contextToApiScopes` defined in `cube/cube.js` it restricts nothing (Cube only hands it to the hook, which never uses it); a `cube.js` deployed without the hook would give every token these scopes, never `sql`, `graphql` or `jobs`. A fixed value, not a `.env` key; `verify.sh` checks that both Cube containers hold exactly it |
| `CUBEBI_QUERY_LOG_URL` | `http://platform:8080/internal/query-log` (API container only) | Where the logger hook sends records |
| `build.provenance` | `disabled=true` on every built service | buildx's default provenance attestation gave every build a new image id on the containerd image store, so `up -d --build` recreated every container running a built image even with nothing changed ([rebuild runbook](/runbooks/rebuild)) |

No service sets `CUBEJS_FAST_RELOAD_ENABLED`, so Cube does not watch the model files. Both Cube services run the
image `cubebi-cube:local`, built from `cube/Dockerfile` (`FROM` the pinned `cubejs/cube` image) with `cube/cube.js` and
`cube/model/` copied into `/cube/conf`; its build context is `cube/`, filtered by `cube/.dockerignore`, an allow-list
that admits only `cube.js` and `model/` ([ADR 0024](/decisions/0024-cube-configuration-in-an-image)). No Cube
container mounts the working tree; the only bind mount of the repository is `db/init/` into `cubebi-db`. After a
change to `cube/model/` or `cube/cube.js`, `docker compose up -d --build` rebuilds the image and recreates both
containers (on this host the orchestrator deploys, loop step 10); `./scripts/verify.sh` with `CUBEBI_EXPECT_TREE=1`
then checks that they run exactly the tree's files.

### Health checks

| Service | Healthy when |
|---|---|
| `cubebi-db` | `pg_isready` succeeds over TCP **and** the table `cubebi_init_complete` in the `postgres` database has a row. The first-start script creates that table (columns `completed_at`, `seed_anchor`) as its last step, so a failed or interrupted first start stays unhealthy |
| `cubebi-cube` | `GET /readyz` on port 4000 answers 2xx |
| `cubebi-proxy` | `curl -fsS -o /dev/null -H "Host: ${CUBEBI_PUBLIC_URL#http://}" http://127.0.0.1:8080/` succeeds (the client's `index.html`, asked with the app's public `Host`, since on any other `Host` `/` is a 307 that `curl -f` would accept), every 15 seconds with a 5-second time limit (the image's `HEALTHCHECK`). It starts once `cubebi-platform` is healthy |
| `cubebi-platform` | `wget -qO- http://127.0.0.1:8080/api/health` succeeds (the endpoint runs `SELECT 1` on `bi_app`), every 15 seconds with a 5-second time limit (the image's `HEALTHCHECK`) |
| `cubebi-migrate` | No health check (the image's is turned off for it). It runs once and must exit with status 0; `cubebi-platform` starts only then (`depends_on` with `service_completed_successfully`), and `docker compose up --wait` fails if it exits with any other status |
| `cubebi-keycloak` | `GET /health/ready` on the management port 9000, read inside the container with bash's `/dev/tcp`, answers 200; every 10 seconds (every 3 during a start period of 180 seconds), a 5-second time limit, 30 retries. It starts once `cubebi-db-setup` has exited 0 |
| `cubebi-db-setup`, `cubebi-realm` | No health check. Each runs once and must exit with status 0: Keycloak starts only after `cubebi-db-setup`, the proxy only after `cubebi-realm`, and `docker compose up --wait` fails otherwise |

## Ports

All published on `127.0.0.1` only.

| Port | Service | Protocol |
|---|---|---|
| 18450 | `cubebi-proxy` | HTTP: UI, and the API forwarded to `cubebi-platform` (port 8080 inside `cubebi-net`, not published). The app's one address is `http://127.0.0.1:18450` (plan 1.3 package 0): page loads on any other accepted name are redirected there, `/auth` answers only there. Nothing of the stack listens on `[::1]`; `verify.sh` fails while anything but `127.0.0.1` listens at 18450 or 18456 |
| 18451 | `cubebi-cube` | HTTP: Cube REST API (JWT required) |
| 18452 | `cubebi-db` | Postgres |
| 18453 | web dev server (`npm run dev` in `web/`) | HTTP |
| 18454 | nothing (reserved) | Cube's SQL API until task 1.4.10; reserved for CubeBI and unused since ([ADR 0029](/decisions/0029-sql-protocol-closed)). The guard scripts keep it in their port tables; `verify.sh` fails while anything listens there (on a copy, at the copy's `18554+10N`) |
| 18455 | docs dev server (`npm run dev` in `docs/`) | HTTP |
| 18456 | `cubebi-proxy` (its second listener, port 8081) | HTTP: Keycloak's admin console only, `Host: 127.0.0.1:18456` only ([ADR 0022](/decisions/0022-keycloak-behind-the-proxy)). Keycloak itself publishes no port |
| 1855x | Temporary copy made by `scripts/rehearse-rebuild.sh` in slot 0 | |
| 1856x to 1864x | Temporary copies of the slots 1 to 9, ten ports each: `18550+10N` to `18556+10N` in slot N ([Slots](#slots)) | |

Network `cubebi-net`: `10.246.10.0/24` (the rehearsal uses `10.246.11.0/24` in slot 0 and `10.246.(11+20N).0/24` in slot N, `.31`
in slot 1 to `.191` in slot 9). Kimi's networks `cubebi-kimi-net1` to `-net3`: `10.246.36.0/24`, `.56` and `.76`, bridges with outbound
internet and no published port (slot 0's `cubebi-kimi-net`, `10.246.16.0/24`, is retired after task 1.1.8, D-1.1-p10;
the self-test uses `10.246.17.0/24` and `10.246.18.0/24` in slot 0, plus 20N in slot N; see
[Kimi launcher](#kimi-launcher-run-kimi-sh)).

## Slots

Up to nine builders work at once, one per slot ([ADR 0027](/decisions/0027-parallel-builders), [ADR 0042](/decisions/0042-nine-slots-and-building-ahead),
[Parallel packages](/guide/workflow#parallel-packages)). `CUBEBI_SLOT` (one digit, 0 to 9) names the slot of every
slot-aware script: `rehearse-rebuild.sh` (also `--slot N`), `verify.sh`, `test-api.sh` and `tests/api/lib.mjs`, `test-ui.sh`,
`seed-demo.sh`, `seed-users.sh`, `test-restore-runbook.sh`, `test-migrations.sh`, `test-keycloak.sh`, `test-realm.sh`,
`test-proxy.sh`, `run-kimi.sh` (also `--slot N`), `agent-fingerprint.sh capture` (`--slot N`) and the docs build
command of `CLAUDE.md`. **The binding** (`scripts/slots.sh`): the tree a script lies in decides its slot (the main
checkout is slot 0; `<repo>-slotN`, a linked worktree of the same repository, is slot N; a copy folder
`cubebi-rehearsal-XXXXXX` is slot 0 and `cubebi-rehearsalN-XXXXXX`, which must lie in a folder named `slotN`, slot N),
and `CUBEBI_SLOT` must equal it; anything else is refused (exit 2, `slot: refused: …`) before the script does anything.
Unset means slot 0 only in the main checkout and only while no slot worktree exists (`git worktree list`); in a slot
worktree, in a copy folder, and in the main checkout while a slot worktree exists, unset is refused. A worktree has no
`.env`: `check-secrets.sh`, `agent-fingerprint.sh` and `verify.sh` (for the live prefix) read the main checkout's.
`./scripts/slots.sh --table [N]` prints the table; `./scripts/slots.sh --self-test` proves the binding, every
slot-aware script's refusals and the test scripts' cleanups (TMPDIR; planted `cubebi-slottest…` dummies, removed).
`CUBEBI_SLOT_TEST_PREFIX` is refused by the binding outside that self-test's throwaway repository. The fingerprint
script is run by the orchestrator as a copy exported from `origin/main` (with `slots.sh` beside
it) and proved by hash, into its own scratch folder outside every `<scratch>/slotN`; such a copy lies in no repository
and binds to the slot of its `--repo` folder ([Guard script options](#guard-script-options)). Every slot's scratch
folder is `<scratch>/slotN`, slot 0's `<scratch>/slot0` included (a slot-0 builder's `TMPDIR`); the orchestrator's own
files (its guard copies `<scratch>/fp-slotN`, the captures and the slot log `<scratch>/slot-state.log`) lie outside
every one of them. The list of slots is written once, in `scripts/slots.sh` (`tests/api/lib.mjs`, which cannot source
shell, has its own, and the self-test compares the two). The self-test also looks in `scripts/*.sh` and `tests/api/lib.mjs` for the
forms in which scripts counted to three before, and for a subnet pattern without its closing dot, and fails on one unless
the line carries the mark `not a slot count`. A count written in another way, such as a list of all ten slots, it does not find.

| What | Slot 0 (the main checkout) | Slot N (1 to 9) |
|---|---|---|
| Checkout | the repository | the worktree `<repo>-slotN` beside it, fixed (created once with `git worktree add --detach`, kept) |
| Scratch folder | `<scratch>/slot0` (a slot-0 builder's `TMPDIR`; the scripts do not require the name in slot 0) | `<scratch>/slotN` (rehearse-rebuild.sh and real Kimi runs refuse any other `TMPDIR` in slot N; in every slot both refuse a `TMPDIR` that is the main checkout, a slot worktree, one of their parents, or inside one). |
| Copy (`rehearse-rebuild.sh`) | project `cubebi-rb`, containers, volumes and images `cubebi-rb-…`, folders `cubebi-rehearsal-XXXXXX`, ports `18550` to `18556`, subnet `10.246.11.0/24` | project `cubebi-rbN`, `cubebi-rbN-…`, folders `cubebi-rehearsalN-XXXXXX`, ports `18550+10N` to `18556+10N` (`1856x` in slot 1 to `1864x` in slot 9), subnet `10.246.(11+20N).0/24` (`.31` to `.191`) |
| Test families | `cubebi-migtest-…` (`10.246.12.0/24`), `cubebi-kctest-…` (`.13`), `cubebi-proxytest-…` (`.14`), `cubebi-kimitest-…` (`.17`, `.18`), `cubebi-selftest-…`, `cubebi-rrtest-…`, `cubebi-apitest`, `cubebi-apitest-sessions`, `cubebi-apitest-matrix`, `cubebi-apitest-roles`, `cubebi-apitest-audit`, `cubebi-apitest-viewas`, `cubebi-uitest` (and its image `cubebi-uitest:local`), `cubebi-hooktest`, `cubebi-docs-build` | the same names with N after the family (`cubebi-kctestN-…`, `cubebi-apitestN`, `cubebi-apitestN-sessions`, `cubebi-apitestN-matrix`, `cubebi-apitestN-roles`, `cubebi-apitestN-audit`, `cubebi-apitestN-viewas`, `cubebi-uitestN`, `cubebi-hooktestN`, `cubebi-docs-buildN`), subnets third octet + 20N (`32` to `198`) |
| Containers a builder starts by hand | `cubebi-selftest-<check>` | `cubebi-selftestN-<check>`. The family is for these: no script creates them or cleans them up, so the builder removes them with their volumes (`docker rm -fv`). A name in no row, such as `cubebi-unitN-…`, fails the comparison of another slot's review |
| Self-test dummies | `cubebi-slottest-…` (test-prefix mode, `CUBEBI_SLOT_TEST_PREFIX`) | `cubebi-slottestN-…` |
| Kimi | none (D-1.1-p10: `--build`, `--seed-login`, `--smoke`, `--package`, `--check` and `--discard` refused) | only in slots 1 to 3; in slots 4 to 9 none, and the same forms are refused: run `cubebi-kimi-runN`, helpers `cubebi-kimi-helperN-…`, network `cubebi-kimi-netN` (`10.246.(16+20N).0/24`: `.36`, `.56`, `.76`), volumes `cubebi-kimi-homeN` and `cubebi-kimi-guardN`, image `cubebi-kimiN:local` labelled with that slot's `HEAD:kimi` |

A name in no row follows the rules of before (the fingerprint treats it as it did). A tree from before task 1.1.8 knows
only `1855x`, so its rehearsal and `--upgrade-from` run in slot 0; one from before task 1.1.13 knows the slots
up to 3, so they run in slot 0, 1, 2 or 3. A clone without slot worktrees cannot run Kimi.

## Script environment variables

| Variable | Default | Used by |
|---|---|---|
| `CUBEBI_SLOT` | unset: slot 0, only in the main checkout while no slot worktree exists | Every slot-aware script ([Slots](#slots)): it must be the slot of the tree the script lies in; refused otherwise (exit 2). Exported by each script to what it starts (the trees' own scripts, the Node containers of `test-api.sh`) |
| `CUBEBI_SLOT_TEST_PREFIX` | unset | The self-tests only (`slots.sh --self-test`): `cubebi-slottest-` or `cubebi-slottestN-` in place of `cubebi-` at the start of every test-family and copy name; the test scripts' `--cleanup-only` is refused without it. The binding refuses it (exit 2, before anything runs) unless the script lies in the self-test's throwaway repository (`<TMPDIR>/cubebi-slottest.XXXXXX/repo` or its worktrees), so a real checkout or copy folder never builds or looks for `cubebi-slottest…` names |
| `CUBEBI_URL` | `http://127.0.0.1:18450` | `verify.sh`, `seed-demo.sh`, `test-api.sh` and `test-restore-runbook.sh` (the last two accept only a copy's address unless `CUBEBI_TESTS_ALLOW_LIVE=1`; see [API tests](#api-tests) and [Restore runbook test](#restore-runbook-test)). `seed-demo.sh` takes from it only the container prefix, as `test-api.sh` does: `http://127.0.0.1:1855x` a copy (`cubebi-rb`; in slot N only `18550+10N` to `18559+10N`, `cubebi-rbN`), `http://127.0.0.1:18450` the stack (`cubebi`, only from the main checkout: in a slot worktree or a copy folder it is refused, the default included), anything else refused (exit 2); see [Demo dashboard](#demo-dashboard-seed-demo-sh). `test-ui.sh` takes the slot's copy when it is unset, accepts only that address, and refuses the live one always ([Interface checks](#interface-checks-test-ui-sh)). `verify.sh` refuses (exit 2) a prefix and addresses that are not exactly the live stack's or exactly its slot's copy's |
| `CUBE_URL` | `http://127.0.0.1:18451` | `verify.sh` |
| `CUBEBI_ADMIN_URL` | `http://127.0.0.1:18456` | `verify.sh`: the proxy's admin listener (Keycloak's admin console); a copy's is `http://127.0.0.1:18556` |
| `CUBEBI_PREFIX` | `cubebi` | `verify.sh` and `seed-users.sh` (container name prefix). `seed-users.sh` refuses (exit 2, before any Docker command) the prefix `cubebi` without `--live`, `--live --unforced` (and `--unforced` for `cubebi` in any form), and `--live` with any other prefix. `test-api.sh`, `test-ui.sh`, `test-restore-runbook.sh` and `seed-demo.sh` derive the prefix from `CUBEBI_URL` and refuse a `CUBEBI_PREFIX` that disagrees |
| `CUBEBI_SUBNET` | `10.246.10.0/24` | `verify.sh` |
| `CUBEBI_ENV_FILE` | the main checkout's `.env` (the `.env` beside `verify.sh` there; in a slot worktree, which has none, the main checkout's), for the prefix `cubebi` only | `verify.sh`: the env file the old SQL password (`CUBEJS_SQL_PASSWORD`, if it still has one), the Keycloak administrator's and the two database passwords of the privilege check, and every secret value of the log check are read from. For any other prefix (a copy) with no `CUBEBI_ENV_FILE`, or with one that is not in the folder the copy's `<prefix>-db` container was started from (its Compose `working_dir` label; links resolved), the first SQL protocol check and the Keycloak checks that need a secret fail, the file is not read and no password from it is sent. `KEEP=1` prints it as the copy's own `.env`, and the rehearsal sets it for its own run. `seed-users.sh` reads `KEYCLOAK_ADMIN_PASSWORD` and `DEMO_USERS_PASSWORD` from it under the same rule (refusing, exit 2, instead of failing a check) |
| `CUBEBI_EXPECT_HOSTS` | `0` | `verify.sh`. `1` says the proxy must have a `CUBEBI_ALLOWED_HOSTS` list: an empty or unreadable one fails the two checks of listed names instead of skipping them. A prefix other than `cubebi` (a copy) implies it. The rehearsal and CI set it, and write the two made-up names `alpha.rehearsal.example,beta.rehearsal.example` into the `.env` they generate |
| `CUBEBI_EXPECT_REFERENCE` | `0` | `verify.sh`. `1` turns a sample-data fingerprint that differs from the reference into a failure. The rehearsal sets it when it seeds with the reference anchor `2026-12-02` |
| `CUBEBI_EXPECT_TREE` | `0` | `verify.sh`. `1` turns a difference between the files of `cube.js` and `cube/model/` inside `<prefix>-cube` and `<prefix>-cube-refresh` and those of the tree `verify.sh` runs from (file list and SHA-256, both ways) into a failure; otherwise it is an information line (a branch's `verify.sh` run against a stack that runs another commit). The rehearsal, CI and the orchestrator's deploy (loop step 10) set it. The other deployed-configuration checks (no bind mount except `db/init`, and no volume not named `<prefix>-…`; both Cube containers run `<prefix>-cube:local`; every container started from a `cubebi-…:local` image runs the id its tag names now) fail whatever it says |
| `CUBEBI_TESTS_ALLOW_LIVE` | unset | `test-api.sh` and `test-restore-runbook.sh`. `1` also accepts the live address (`http://127.0.0.1:18450`; never `localhost`, since plan 1.3 package 0). Only the owner may ask for it on this host, because the tests write (the restore test removes and restores the saved content); CI sets it for the runner's own throwaway stack. `test-ui.sh` ignores it: nothing opens the live address there |
| `CUBEBI_RESTORE_CASES` | all: `success,second,unset,unreadable,wrong-dump,damaged,earlier,refused,undo,older,two,kc-success,kc-second,kc-unset,kc-unreadable,kc-damaged,kc-undo,kc-handmade,kc-newer` | `test-restore-runbook.sh`: run only these cases, in the fixed order (for example one failure case at a time against an older text of the runbook). The group names `app` and `kc` stand for all the app database's cases and all the Keycloak database's; CI's two jobs name the groups, so a new case runs there too, and the self-test fails when the two lists in `ci.yml` together are not every case |
| `DEMO_USERS_PASSWORD`, `KEYCLOAK_ADMIN_PASSWORD` | unset | `seed-users.sh --from-environment` only (the tests): the two passwords from the environment instead of the env file |
| `CUBEBI_TESTS_DIR` | `tests/api` of the script's tree | `test-api.sh`: the folder of the test programs to run (for example a scratch copy with a deliberately broken assertion). It must hold exactly the programs and libraries of the script's table ([API tests](#api-tests)), or the run is refused (exit 2) |
| `CUBEBI_UI_TESTS_DIR` | unset: `tests/ui` of the script's tree | `test-ui.sh`: a scratch copy of `tests/ui` under `TMPDIR`, for trying a deliberately broken check. Its last line then says "a part, not the whole run". The image is built from the tree's own Dockerfile all the same, and the rehearsal unsets it |
| `CUBEBI_INTERNAL_TOKEN_LENGTH` | set by `test-api.sh` | The API tests: the length of the stack's internal token, for the "wrong token of the same length" case. `test-api.sh` reads it from `<prefix>-platform` and passes only the length, never the value |
| `KEEP` | `0` | `rehearse-rebuild.sh` (1 leaves the copy running and prints the six variables above for it, `CUBEBI_URL` to `CUBEBI_ENV_FILE`, with `CUBEBI_SLOT`; `rehearse-rebuild.sh --remove` with the same slot and `TMPDIR` removes it; `--quick` needs it, see [The quick copy](#the-quick-copy)) |
| `TMPDIR` | `/tmp` | `rehearse-rebuild.sh` (where the copy's folder `cubebi-rehearsal-XXXXXX`, in slot N `cubebi-rehearsalN-XXXXXX`, is made; `--worktree` refuses to run when it is unset, and every mode but `--self-test` refuses, before anything else runs, a `TMPDIR` that is the repository, one of its parents or inside it, or, in any slot, the main checkout, a slot worktree (`<main>-slot1` to `-slot9`), one of their parents or inside one; in slot N it must be set and be the slot's scratch folder, a folder named `slotN`; the folder it lies in holds the tickets, `<scratch>/tickets`; the free space of `TMPDIR` and of Docker's data folders is checked, see [Rehearse without risk](/runbooks/rebuild#_7-rehearse-without-risk)), `slots.sh --self-test` and `check-clean-merge.sh --self-test` (their throwaway repositories `cubebi-slottest.XXXXXX` and `cubebi-cleanmerge-selftest.XXXXXX`; removed), `agent-fingerprint.sh --self-test`, `check-secrets.sh --self-test`, `rehearse-rebuild.sh --self-test` (where the throwaway repository or folders are made; removed afterwards), `test-migrations.sh` (its folder `cubebi-migtest.XXXXXX` of test-only migration files; removed afterwards), `test-restore-runbook.sh` (its folder `cubebi-rrtest.XXXXXX` for the unreadable, damaged, newer and other-install dumps, and `cubebi-rrtest-selftest.XXXXXX` for `--self-test`; removed afterwards), `test-realm.sh` (one file `cubebi-kctest-oidc-stderr.XXXXXX`, in slot N `cubebi-kctestN-oidc-stderr.XXXXXX`, the stderr of case D's runs; removed when it exits), `test-ui.sh` (required: the screenshots' folder `cubebi-ui-shots.XXXXXX`, in slot N `cubebi-ui-shotsN.XXXXXX`, kept, or the one `--shots` names, which must lie under it; refused, before any Docker command, under the same rules as `rehearse-rebuild.sh`, and in slot 0 also a folder named `slot1` to `slot9`; run from a rehearsal's copy folder, which does not know the main checkout, only the folder's name is checked; `cubebi-uitest-selftest.XXXXXX` for `--self-test`, in `/tmp` when it is unset, removed), `run-kimi.sh` (required, never the repository, inside it or a parent of it, nor the main checkout or a slot worktree or inside one; for a real run in slot N, the slot's scratch folder `slotN`: the run folder `kimi-<UTC time>-XXXX`, kept; `--build`'s export `cubebi-kimi-build.XXXXXX`, removed; the self-test's `cubebi-kimitest.XXXXXX`, removed). `verify.sh` uses none: it creates no file or folder anywhere, also with `--self-test` |

### Guard script options

The two guard scripts used by the orchestrator ([How we work](/guide/workflow#guards)) take options rather than
environment variables. Both read `.env` but never print or store a value.

| Script | Option | Default | Meaning |
|---|---|---|---|
| `agent-fingerprint.sh` | `capture <file>` | | Write a fingerprint of the repository and the stack to the file. The file must be outside every work tree (the scratch folder); a path inside one is refused with exit 2. The file is written only when the capture is complete, and ends with an end marker. Capture format `v8` (plan 1.1 package 8; a capture of another version, `v7` included, is refused). It records how it was taken (`meta`: the repository, slot, main checkout, env file, Docker and slot log, and a SHA-256 of the script file and one of the `slots.sh` it sourced, so a pair taken by different code fails the comparison); git's refs, stash and `.git/` files; **every worktree** of the repository (`git worktree list`), labelled with its slot (0 the main checkout, N `<repo>-slotN`, `x-<hash>` any other), with its path, HEAD, branch, status, a hash of `git diff HEAD`, hashes of untracked files, the index (`index <slot> (none)` or a SHA-256 of `git diff --cached`, with a `staged` record per staged path), and its `.git` entry (`gitentry <slot> file:<SHA-256>` for a linked worktree's `.git` file, which names the git folder every git command there uses; `folder` for the main checkout); the main checkout's `.env` key hashes, `backups/` and research snapshot; the slot log (`--slot-log`: its length, hash and each line); the `cubebi-…` containers, volumes and networks, each with the slot the closed table of `scripts/slots.sh` gives its name, the names of the containers attached to each `cubebi-…` network, the names and states of other projects' containers; and the names of the live containers: those read from the main checkout's `docker-compose.yml` joined with every existing container whose Compose project label is `cubebi`, with a `live-unreadable` record for each service line or `container_name` value the parser cannot read, and a `live-label` record marking each name that comes from the label |
| | `--slot N` | `CUBEBI_SLOT` | The slot of the sub-agent being watched. It must be the slot of the `--repo` folder (the slot binding; no default while a slot worktree exists); `CUBEBI_SLOT`, if set, must equal it |
| | `--slot-log <log>` | none | The orchestrator's slot state log (`<scratch>/slot-state.log`). Without it every other slot counts as quiet |
| | `slot-event <log> <slot> <event> <what>` | | Append one line to the slot log: UTC time, slot (one digit, 0 to 9), event (`agent-start`, `agent-end`, `orch-start`, `orch-end`) and a short text, and print the log's event count. Refused (exit 2, nothing appended): a start while the slot has one open, an end that does not match the slot's open start, a log with a line that is not an event or that does not end with a newline, a text with a control character |
| | `compare <before> <after> --role reviewer` or `--role builder` | | Print every difference and a verdict; exit 1 if the role's rule is broken. It prints the event count of both logs, each other slot's state at the "before" capture (idle, or busy since which event and when) and whether it was quiet during the run, the events of the window, and before the verdict the number of items of each other slot (`Items of slot N: X (F failure(s), C to check)`). A slot whose state could not be read as quiet or busy counts as quiet, so its changes fail. **Its own slot** (the captures' `--slot`): for a reviewer, any change fails; for both roles, a change to the `meta` records (another repository, slot, option, or copy of the script or `slots.sh`), to HEAD, the branch or the `.git` entry of its worktree, a ref, the stash or the `.git/` files fails, and so does a container that is not a `cubebi-…` container joining a `cubebi-…` network. For a builder, a staged change where the "before" capture had nothing staged (`git add`, `git rm` or `git mv`), or a path newly staged when something was already staged (any other change to what was already staged is listed for judgement), a `cubebi-…` volume of its slot or of no slot removed or recreated, a file removed or changed under `backups/`, a changed `.env` key not named in `--allow-env`, or a live container (named in the "before" capture's list) that appeared, changed, was recreated, stopped or removed, fails, and so does a container of Compose project `cubebi` that appeared or disappeared between the captures; for both roles, so does an empty or unreadable list of live containers in the "before" capture when Docker is compared, and a `live-unreadable` record in the "before" capture. **Another slot**: quiet, any change to its worktree, index, `.git` entry, branch refs, copy or test objects, or a worktree, branch or remote-tracking ref of it added or removed, fails; not quiet, each is a CHECK item with its old and new value (exit 0, "NOT DECIDED"). A branch belongs to the slot whose worktree has it checked out in either capture, and `refs/remotes/origin/<branch>` with it; `main`, `origin/main`, `origin/HEAD`, tags and a ref of no slot that changed fail; so does any change to a worktree of no slot. A volume that is not throwaway (live, `cubebi-kimi-home…`, `cubebi-kimi-guard…`) removed or recreated fails whatever the slot; a throwaway volume of a slot that was not quiet is a CHECK item. The "after" slot log must begin with the "before" log byte for byte, with every line well formed, or the comparison fails. For both roles, a one-shot container (`cubebi-migrate`, `cubebi-db-setup`, `cubebi-realm`) found in the "after" capture in any state other than `exited` fails. Other projects' containers, volumes and networks that changed are a warning with their names, never exit 1. The same file given twice, a capture without the end marker, or one of another format version is rejected (exit 2) |
| | `--allow-env KEY1,KEY2` | none | With `--role builder`: `.env` keys allowed to change. Kept for the orchestrator's own capture pairs around a deploy; a builder comparison is run without it (a builder never writes the live `.env`) |
| | `--repo <path>`, `--env-file <path>` | this tree, the main checkout's `.env` | What to fingerprint. The orchestrator always names `--repo` (the watched slot's worktree; the main checkout for slot 0) and runs copies of the script and `slots.sh`, exported side by side from `origin/main` into a folder of its own scratch folder outside every `<scratch>/slotN` (`git -C <worktree> show` of each file's blob at `refs/remotes/origin/main`, the approved code as last fetched), never the script in the slot's worktree, which that slot's builder may change. The export stops (exit 1) at the first file that fails, and each copy is proved: `git hash-object --no-filters` of the copy must equal `git -C <worktree> rev-parse refs/remotes/origin/main:scripts/<file>`; the line is in `CLAUDE.md`'s commands block and under [Guards](/guide/workflow#guards). The script refuses (exit 2) when the `slots.sh` beside it is missing, empty, unreadable or does not define the binding or the list of slots. A capture, an event and a comparison count only with their output line (`captured N records`, `holds N event(s)`, and the verdict `Rule holds`, `NOT DECIDED` or `RULE BROKEN`), never by exit status alone. Such a copy lies in no repository and binds to `--repo`'s slot; without `--repo` it is refused (its own folder is no checkout) |
| | `--no-docker` | Docker included | Leave out containers, volumes and networks (both captures must match; the verdict then says Docker was not compared) |
| `check-secrets.sh` | *(no mode option)* | | Before a commit: the added lines of the changes against `HEAD` (staged and unstaged) and every untracked file that is not git-ignored, in full |
| | `--range <base>..<head>` | | Before a push: the added lines of every commit in the range (against its first parent) and every commit message, instead of the working tree. A range that selects no commits (base and head swapped, `HEAD..HEAD`) is exit 2 unless files are named |
| | `[files...]` | none | Also scan whole files, such as pull-request text or review records, in either mode |
| | `--repo <path>`, `--env-file <path>` | this repository, the main checkout's `.env` (in a linked worktree, which has none, the `.env` of the checkout whose `.git` holds it) | Where to read changes and secret values |
| | `--allow-no-env` | off | Check token shapes only when the env file is missing or yields no secret value. Without it, that is exit 2 |
| | `--values-file <path>` | none | More secret values besides the env file's, one per line (lines shorter than 8 characters skipped); a file that cannot be read is exit 2. `scripts/run-kimi.sh` fills one (mode 600, deleted after the scan) with the token fields of Kimi's own sign-in |
| both | `--self-test` | | Prove the script on a throwaway repository and a fake env file (the fingerprint's also with throwaway worktrees of several slots, 7 and 9 among them, and a slot log: among others a copy of the script outside any repository bound to `--repo`'s slot and refused for a mismatch, a pair taken by changed code, a slot's branch and remote-tracking ref deleted with and without that slot's event, and a worktree's `.git` file changed in its own, a quiet and a busy slot) |
| `check-clean-merge.sh` | `[options] <approved head> <head>` | | Merge condition 1's second limb (plan 1.1 packages 8 and 13). Read-only (no ref, nothing in a work tree; `git merge-tree --write-tree` writes only loose objects). Exit 0 and one line `CLEAN-MERGE: PASSED (…)` when all hold: walking first parents from `<head>` reaches `<approved head>`; every commit on the walk that is not a merge touches only the record paths (`docs/history/build-log.md`, `docs/history/reviews/**`, `docs/roadmap/**`, `docs/plans/**`); every merge has exactly two parents, a tree equal to the one `git --attr-source=<second parent> merge-tree --write-tree` computes for its parents with no conflict, no path but the record paths changed on both sides since the merge base (a `git diff` of either side that fails fails this condition), and a second parent that is an ancestor of `origin/main`; the newest merge's second parent is the `origin/main` tip; `<head>` contains that tip; and (condition 6) every file that `<head>` has and the tip lacks under `platform/migrations/` or `keycloak/realm/` whose name starts with four digits and `_` has a number above the highest in that folder at the tip, no two of them the same (a folder that is absent at the tip has no highest number; a git command that fails there is a failure). Otherwise exit 1 and `CLEAN-MERGE: FAILED (condition <n>: …)` naming the first that failed; exit 2 on usage, a name that is no commit, or no `origin/main` |
| | `--remote-tip` | off | The tip is what `git ls-remote origin refs/heads/main` answers, not the local `origin/main`. Exit 2 when the remote cannot be read, does not answer one commit, or its commit is not here (it prints the fetch that brings the objects and moves no ref). Exit 1 when the local `origin/main` is not an ancestor of it (`main` was rewritten), or when a step from the one to the other is not a whole merge (a push straight to `main`, a merge edited by hand or made from a branch behind `main` included). A clean local merge pushed by hand looks like a merged pull request and passes, so the orchestrator compares each new step of `main` with the merge commits GitHub reported for its own merges. A whole merge is what a merged pull request leaves: two parents, the second contains the first, and the merge has exactly the tree of the second |
| | `--docs-only` | off | Every path that differs between the merge base with the tip and `<head>` (a rename is two paths) must be documentation: `docs/**/*.md`, `docs/public/**`, `docs/.vitepress/config.mts`, or at the root `README.md`, `CHANGELOG.md`, `CONTRIBUTING.md`, `SECURITY.md` or `LICENSE`. Refused before that: `docs/guide/workflow.md`, `docs/design/operating-model.md`, `docs/runbooks/backup-restore.md`, and at any depth `CLAUDE.md`, `CLAUDE.local.md`, `AGENTS.md`, `.gitattributes` and `.claude/`; also `docs/cloud-vs-core/source/` (never committed), and what Cloudflare Pages runs as code or takes as its routes: `docs/public/_worker.js` (a file or a folder), `docs/public/_routes.json` and `docs/public/functions/`. Everything else is refused, an empty difference too. An accepted path must be a plain file at `<head>` (mode `100644`) or gone there. Exit 1 otherwise |
| | `--base <lower approved head>` | | For a package built ahead: that commit must be an ancestor of `<approved head>`, and one merge decides: the first commit on `main`'s first-parent path that contains it. That commit must be a whole merge (as for `--remote-tip`), and from its second parent first parents must lead back to the lower approved head over nothing but record commits and clean merges of `main` as `main` was before it. Otherwise exit 1, and no later merge is looked at. So it fails while the lower package is unmerged, and when it was squashed, changed after its approval, or merged with a hand edit. It does not see that a lower package was reverted on `main` after its merge |
| | `--self-test` | | Every condition and option, in throwaway repositories (`TMPDIR`), one of them bare as the remote: clean merges of disjoint files and of union record files pass; a hand edit, a conflict, a shared path, an octopus, a merge of a branch that is not on `main` (also followed by a merge of the tip), a newest merge that is not of the tip, a head behind `main` (no merge), a non-record commit, a broken first-parent chain and a `git diff` that fails in condition 3b fail; the union attributes of the second parent decide, not the folder's, in both directions; for `--base` also a second branch from the same lower head that is merged later, and for `--base` and `--remote-tip` merges on `main` that were edited by hand |

`check-secrets.sh` treats every `.env` key as secret except the non-secret keys `SEED_ANCHOR_DATE` and
`CUBEBI_ALLOWED_HOSTS`. It removes an inline comment (` # …`) after an unquoted value and the quotes around a quoted
value, reads a quoted value that spans lines line by line, and also matches the password inside a URL value
(`scheme://user:password@host`). Values shorter than 8 characters are skipped, because they would match ordinary
text. It prints how many secret values it loaded, the names of the keys it skipped (non-secret, or empty or too
short), and how many lines and files it scanned. It also looks for JWTs, Anthropic and GitHub tokens and PEM
private-key headers, and for an `.env` file among the paths a commit would contain. Exit codes for both scripts:
0 pass, 1 rule broken or secret found, 2 usage or runtime error (for `check-secrets.sh` also: no secret value could
be loaded).

### The quick copy

`./scripts/rehearse-rebuild.sh` has these forms. Each takes `--slot N` or `CUBEBI_SLOT`, and `KEEP=1` to leave the copy
running ([Rehearse without risk](/runbooks/rebuild#_7-rehearse-without-risk)).

| Form | What it does | Last line |
|---|---|---|
| `[ref]`, `--worktree` | A full rehearsal of a commit (default `HEAD`) or of the working tree | `REHEARSAL PASSED.` or `REHEARSAL FAILED.` |
| `--upgrade-from <ref> [ref or --worktree]` | The same, after an upgrade from `<ref>` | the same |
| `--quick --since <commit> [ref or --worktree]`, only with `KEEP=1` | A quick copy for a fix round that changed only page code since `<commit>`: export, build, start, both seeds, `verify.sh`, and nothing more. Not a rehearsal | `QUICK COPY READY (no rehearsal; since <commit>: N changed path(s), page code only).` with exit 0, `QUICK COPY FAILED.` with exit 1; the `KEEP=1` block follows, without a test command after a failure |
| `--remove` | Removes the slot's kept copy | `The rehearsal copy is removed.` or "No rehearsal copy found …" |
| `--self-test` | The script's own checks, no Docker | `Self-test passed.` |

**What a quick copy accepts.** The script compares every file of the commit with the target: path, kind and executable
bit, and the bytes as they lie (`git hash-object --no-filters`). For `--worktree` the target is the list the export uses,
untracked files included. A moved file counts with both its paths. The table is a constant of the script
(`QUICK_TABLE`); no option and no variable changes it. The first row that matches decides:

| Verdict | Paths |
|---|---|
| Refused | any `.gitattributes` or `.gitignore`; in `web/client/src/`: `api.js`, `AuthViews.jsx`, `App.jsx`, `main.jsx`, `ui/Shell.jsx`, `ui/NoAccess.jsx`, `components/viewAs.js`, `ui/ViewAsPanel.jsx`, `ui/ViewAsBanner.jsx`, `components/reportQuery.js` (the session, sign-in, the CSRF token and the decisions by role, or a view-as context); `docs/runbooks/**`, `docs/guide/workflow.md`, `docs/design/operating-model.md`, `docs/reference/versions.md`, `docs/.vitepress/**`, `docs/package.json`, `docs/package-lock.json` |
| Allowed | `web/client/src/**`, `web/client/public/**`, `tests/web/**`, `tests/ui/pages/**`, files ending in `.md` under `docs/` |
| Refused | everything else |

A client file that comes to hold the session, a view-as context or a decision by role joins the refused rows in the
package that adds it.

**Refused with exit 2**, the path or the reason named, before anything is exported or an earlier copy is touched: a
refused path; no changed path under `web/client/` (checks and docs pages never go alone); no difference at all; a commit
that does not exist or is not an ancestor of the target (`HEAD` for `--worktree`); a symbolic link, a submodule or a
changed mode; a path with a line break or another control character; a list or a hash that could not be read; `--quick`
without `KEEP=1` or without `--since`; `--since` without `--quick`; and either with `--upgrade-from`, `--remove` or
`--self-test`. After the export the copy's files are compared with what was checked, and a difference fails the run.

### Demo users (`seed-users.sh`)

`./scripts/seed-users.sh` creates the seventeen demo users of realm `cubebi` ([Demo users](/guide/demo-users)) through
`kcadm.sh` in a throwaway container `<prefix>-seed-users` (`--rm`, memory 256 MiB) of the image `<prefix>-realm:local`
on the network `<prefix>-net`, which `<prefix>-keycloak` must be attached to; its script is handed over on stdin, and
`kcadm.sh` keeps its token on a `tmpfs`. One partial import with "skip if it exists" creates the users that are missing
(with country, e-mail `<name>@example.invalid`, group, realm role and the password `DEMO_USERS_PASSWORD`); an existing
user is never changed. Then it reads every demo user back and fails (exit 1, naming the user) when one is missing or
disabled, or has another country, group or role. Before it creates anyone it fails when a client of realm `cubebi`
allows a direct access grant.

| Option | Meaning |
|---|---|
| *(none)* | Forced (the default): every user it creates has the required action "Update password" and a temporary password, so the first sign-in must change it |
| `--live` | Needed for the prefix `cubebi` (the live stack, and the default when `CUBEBI_PREFIX` is unset): without it the seed is refused (exit 2, before any Docker command), and it is refused for any other prefix. Only with the owner's word on the live install; CI's `stack` job passes it for its own throwaway stack (G2 review of epic 1.2, S3) |
| `--unforced` | No forced change (a copy, CI's test containers, the tests of later epics). Refused (exit 2, before any Docker command) for the prefix `cubebi`, whatever else is set (review pass 2 of the 1.2 plan, S9) |
| `--from-environment` | The two passwords from the environment instead of the env file (`scripts/test-realm.sh`) |
| `--self-test` | The refusals with a stand-in `docker` that must never be called, the user list against the sample warehouse's countries, and the request it builds, with a made-up password; no Docker |

Exit 0 when every demo user is as listed; 1 when a step failed or a user differs; 2 when refused before anything was
asked. It prints user names, countries, groups and roles only, and its output is checked to hold neither password
before it is printed. The rehearsal runs it (`--unforced`, twice: the second run must create nothing) before
`verify.sh`, which then checks the users on the copy; CI runs it on its own stack (prefix `cubebi`: no option, `--unforced`
and `--live --unforced` refused, then `--live` twice) and `test-realm.sh` on its throwaway containers. It is not run on the live stack
without the owner's word.

### API tests

`./scripts/test-api.sh` runs `tests/api/*.test.mjs` (Node's built-in test runner, no dependencies) in a throwaway
container `cubebi-apitest` (`--rm`, host network, tests mounted read-only) from the pinned `node:22-alpine` image
([versions](/reference/versions)). The tests create their own reports, dashboards, tiles and folders, named `apitest-…`, and
delete them again, also when a test fails; a "missing" object is always one the test created and deleted itself.

Before anything else it checks the slot binding ([Slots](#slots)) and `CUBEBI_URL` against an allow-list:
`http://127.0.0.1:1855x` (a copy made by `rehearse-rebuild.sh`, container prefix `cubebi-rb`; in slot N only that
slot's copy, `18550+10N` to `18559+10N`, prefix `cubebi-rbN`, and the containers are `cubebi-apitestN`,
`cubebi-apitestN-sessions`, `cubebi-apitestN-matrix`, `cubebi-apitestN-roles`, `cubebi-apitestN-audit` and
`cubebi-apitestN-viewas`), and only with
`CUBEBI_TESTS_ALLOW_LIVE=1` also
`http://127.0.0.1:18450` (container prefix `cubebi`). Every other spelling, `localhost` included (the one address is
`127.0.0.1`, plan 1.3 package 0; `tests/api/lib.mjs` repeats the rule), is refused (exit 2) before any request is sent
or any Docker command runs. Then, through
`docker exec <prefix>-db psql`, it refuses to run if an `apitest-` report, dashboard or folder already exists, and takes a
SHA-256 of the ordered rows of `folders`, `reports`, `dashboards` and `dashboard_items` (only the hash is printed). After the
tests it takes the hash again. Exit 0 when every test passed, the hash is unchanged, no `apitest-` object is
left, the scan below found nothing and every program of the table ran; 1 otherwise; 2 when refused or the stack cannot be
read. The rehearsal runs it after `verify.sh`, whole; CI runs it after `verify.sh` in its five `api` jobs, one set each.

**The sets** (plan 1.4 package 10). One table in the script names every program and its set; a list beside it names the
libraries (`lib.mjs`, `access-lib.mjs`).

| Argument | What runs | Last line |
|---|---|---|
| none | Every program, in the order of this section (the rehearsal, a builder, a kept copy) | `API TESTS PASSED (…)` or `API TESTS FAILED.` |
| `--set core` | The `node --test` files (`*.test.mjs`) and `access-matrix.mjs` | `API TEST SET core PASSED (a part, not the whole run; …)` or `API TEST SET core FAILED.` |
| `--set sessions` | `sessions.mjs` (a set of its own since plan 1.6 package 2) | The same with `sessions` |
| `--set roles` | `roles.mjs` | The same with `roles` |
| `--set audit` | `audit.mjs` (a set of its own since plan 1.7 package 2) | The same with `audit` |
| `--set view-as` | `view-as.mjs` (the same) | The same with `view-as` |
| `--list-sets` | Nothing: it checks the table and prints the sets' names, one per line, exit 0. It needs no address and no Docker | The last name |

Anything else (an unknown set, a second argument, `--set` without a name) is refused with exit 2 before the
allow-list is read. The setup (all seventeen users, the group, the first administrator's check), the content hash,
the leftover checks, the scan and the clean-up are the same for a set as for the whole run.

In every run and for `--list-sets`, before anything is created, the table is checked against the tests folder in use,
both ways: every `*.mjs` file that is not a `*.test.mjs` is a program in exactly one set or a listed library, and
every name of the table and of the list is a file there. A difference, an empty or unreadable folder, a set without a
program or a set name outside `[a-z][a-z0-9-]*` is refused with exit 2 and a message that names the file or the set,
and `--list-sets` then prints no name. Before the verdict the programs that ran must be exactly those of the table
(or of the set), or the run fails. `./scripts/slots.sh --self-test` holds the refusal cases.

In CI the job `api-sets` turns `--list-sets` into the matrix of the job `api`, so `api (core)`, `api (sessions)`, `api (roles)`, `api (audit)` and `api (view-as)` each
run one set on a stack of their own; neither may need what the other leaves. The limits of CI's `stack` (15 minutes)
and `api` jobs (20 minutes) are lines, so an overrun fails CI. A `stack` or `api` job stopped at its limit, on any
run of any head of the pull request, means a plan revision (gate P, scoped) before that pull request is merged. No
later run clears it, on the same head or a newer one, and a slow runner is no exception: only the approved revision
does, and the pull request names it. A run of `main` stopped at its limit is answered the same way before the next
pull request that runs this workflow is merged. This replaces the 25-minute line for `stack` of plan 1.5.

**No secret in an audit record** (plan 1.4 package 10). After the last program, once the test users are removed (some
records are written after the answer), the script reads every audit record written since it started and searches the text
for the stack's `KEYCLOAK_PLATFORM_CLIENT_SECRET` and `CUBEBI_SESSION_KEY`, the password of each of the seventeen users
and a JWT shape. It does so in every run, whole or set, so the records of every program that ran are covered; the audit
program's own scan (below) reads what was written up to its own end and also searches for its own cookies. The values
reach `grep` on a pipe, never a command line, and only counts are printed. The run fails on a hit, and when the search
would prove nothing: the read failed, there is no record, a value to search for is empty or missing, a count is not a
number, or the same search, given this run's user names, finds none of them (the positive control).
Every run also proves the scan itself (plan 1.7 package 2): the same function reads made-up records held in memory, which
it must pass when clean and fail, with a count of exactly one, when one of the values is planted in them (each of the
nineteen in turn, then a JWT shape); it must also fail on no record, on records that name no test user and on a read that
fails. Nothing planted is written to `audit_log`, and a case that does not hold fails the run.

**Sign-in** (plan 1.3 package 2). `test-api.sh` finds the stack's own `.env` from the working-directory label of
`<prefix>-db` (as `verify.sh` does): the copy's, or CI's. It refuses (exit 2) when that file is missing or unreadable
or has no `KEYCLOAK_ADMIN_PASSWORD` or `CUBEBI_FIRST_ADMIN_PASSWORD`, and (exit 1) when an `apitest-user-…` user or an
`apitest-group-…` group already exists in realm `cubebi`. It
creates seventeen users `apitest-user-<random>` with random passwords through `docker exec -i <prefix>-keycloak kcadm.sh
--no-config` (the administrator's password by name, each user's in a JSON body on stdin), and one group
`apitest-group-<random>` that no policy names (its name reaches the matrix as `APITEST_GROUP`), hands the users' names and
passwords to the Node containers by name only (`APITEST_USER_<n>`, `APITEST_PASSWORD_<n>`; users 1 to 4 to the Node tests
and the session cases, 5 to 11 to the matrix, 12 to 16 to the role program, 17 to the matrix and the view-as program, 12
and 13 also to the audit and view-as programs), deletes the users and the group on every exit
path, and fails if one is left. Users 1 to 4 have the country Germany and no group; users 5 to 11 are the realm identities
of the authorisation test matrix (task 1.4.7, below): `finance` with Germany, Germany alone, `all-countries` with
Germany, `all-countries` and `finance` with Germany, `finance` without a country, neither, and Germany with the made-up
group; users 12 to 16 are the role identities of the role program (task 1.5.1, below), Germany and no group; user 17
is the test admin of "view as" (task 1.4.6, below), France (country B) and no group, so that its own answers differ in
rows from every context it starts. Each user
gets the lowest realm role its tests need, with one `kcadm.sh add-roles` run each (task 1.5.1): user 1 `developer` (its
files read the query log and call `sql`, `dry-run` and the semantic SQL routes), users 5 to 11 `developer` (the matrix
sends `cubesql`, a Developer's since D-1.5-f), users 12
to 15 `viewer`, `explorer`, `developer` and `admin`, user 17 `admin`; users 2 to 4 and 16 get none, which is a Viewer (D-1.5-a) and all
their tests need. It refuses (exit 2) when realm `cubebi` lacks `finance` or `all-countries`, or when the sample data cannot be read
from `warehouse` (through `docker exec <prefix>-db psql`; not secret). The tests sign in only through the standard flow, through the copy's proxy, as a
browser does (`tests/api/lib.mjs`: a cookie jar in memory, `signIn`, `atKeycloak`); `tests/api/auth.test.mjs` holds
the cases that need nothing else. `tests/api/first-admin.test.mjs` uses the copy's first-admin value, passed by name,
for the standard flow as `owner` and stops at `UPDATE_PASSWORD`, without completing it or creating a platform session.
`test-api.sh` passes that value only while it can still be the account's password: the account the realm's
`cubebi_first_admin` marker names is called `owner`, is enabled, still has `UPDATE_PASSWORD` pending and has no failed
sign-in counted against it (Keycloak's brute-force status). When the state it read rules that out (the owner changed
the password, the account was renamed, disabled, deleted or locked, or a failure is counted) it prints the reason,
passes `CUBEBI_FIRST_ADMIN_SKIP` instead, and the test is skipped, so a dead password is never typed for the real
administrator; while the state is pending it clears any `CUBEBI_FIRST_ADMIN_SKIP` from the caller's environment. A
state it could not read (the realm, the marker, the account other than kcadm's exact not-found line, the brute-force
status, or an answer that is not the expected JSON) refuses the run (exit 2) before any test user is created, so CI
and a fresh copy cannot lose the test to a failed read. It cannot see an administrator's reset to a new temporary
password, which leaves `UPDATE_PASSWORD` pending: the `.env` value would then be sent once and one failure counted (on
the live stack only with `CUBEBI_TESTS_ALLOW_LIVE=1`).
After the Node tests, `tests/api/sessions.mjs` runs in a second container
(`cubebi-apitest-sessions`) as a coprocess of `test-api.sh`: the cases that need `psql` or `kcadm.sh` (a session's row,
Keycloak's sessions of a user, disabling, deleting or signing out a test user, setting a session's last check back
through SQL, idle timestamps and sign-out cut-offs, the platform's log since a moment, and direct requests to the unpublished platform port). It keeps the cookies, codes and passwords in its own memory and asks
`test-api.sh` for each operation by a line on stdout, naming a session only by its `id_hash` and a user only by name;
`test-api.sh` checks each argument against a fixed pattern before it reaches SQL or `kcadm.sh`. No cookie, code or
password is on a command line or in a file. It waits for the next whole second before its first case: the last Node test
file's sign-out has just recorded the first test user's cut-off, and that case signs the same user in through the
separate steps, without `signIn`'s one retry.

**The authorisation test matrix** (plan 1.4 package 6, task 1.4.7, [ADR 0030](/decisions/0030-access-policies)). Next,
`tests/api/access-matrix.mjs` runs in a third container (`cubebi-apitest-matrix`, in slot N `cubebi-apitestN-matrix`) as
a coprocess in the same way. It sends every query kind of the matrix on both views (row queries, totals and the masked
measures, shapes served by `revenue_by_day` and not, another country, a filter and an order on a masked measure, the
refusals of the `queryRewrite` hook and of cubesql, a join keyed only in its condition, a cube instead of a view and a
`__user` switch), through `load` and `cubesql`, as each of ten identities: the seven realm users 5 to 11 through the
proxy, and the same seven plus three that only a token can have (no `cubeCloud`, groups that is not a list, a country
without a groups claim) to Cube directly. For the direct entry point it asks `test-api.sh` for `cube <batch>`:
`test-api.sh` feeds a program on stdin to `node` in `<prefix>-platform`, with the batch in one environment variable; the
program signs a token per request with the platform's own `CUBEJS_API_SECRET` for an identity of a fixed table in
`test-api.sh` (made-up `apitest-matrix-…` subjects, each with the role `developer` in `cubebi.role`, the role of realm
users 5 to 11, whose API scopes hold the statements Cube pushes down; a subject without `apitest-` is refused), sends it to
`http://cube:4000`, and returns only Cube's answers (an answer holding the token or the secret is replaced by an
error). The database's side it asks as `truth <name>`: the sample data grouped as the queries group it, read in
`warehouse`. Every answer is judged against the identity's scope (country A, every country or none): rows by a SHA-256
of their dimension values and an exact integer measure, decimals per row within 0.05 (0.01 for percentages), masked
measures null in every row, and an empty answer fails where rows are expected; the refusal kinds and the join kind are
pinned per identity and statement to the answer observed (a named refusal text with its HTTP status, a true value, null
or no rows). The two entry points must give the same answers, and the made-up group the same as Germany alone. Then the context
pass (task 1.4.6, [View as](#view-as)), added beside these and changing none of them: the test admin (user 17) starts,
in a session of its own per identity, a view-as context with each of the seven realm identities' role (`developer`),
groups and country, sends every case through the proxy, and each answer is judged by that identity's expectations and
compared with the identity's own proxy answers; after the stop, one request answers as the test admin's own identity
again (country B's rows, `cost` masked). It prints one line per identity, kind and entry point, then the identities and
kinds that failed, and its time.
`tests/api/access-lib.mjs` holds the parts it shares with `tests/api/access-policies.test.mjs` (the unit tests of the
judge): the Cube call through the proxy, the one list of refusal texts (which `verify.sh --self-test` compares with its
own) and the judge.

**The roles and the permission matrix** (plan 1.5 package 1, task 1.5.1,
[ADR 0031](/decisions/0031-roles-and-permissions)). Last, `tests/api/roles.mjs` runs in a fourth container
(`cubebi-apitest-roles`, in slot N `cubebi-apitestN-roles`) as a coprocess in the same way. It signs in once as each of
users 12 to 16 (Viewer, Explorer, Developer, Admin, and no role) and checks that `GET /api/me` names each one's effective
role and permissions. Then every entry of the permission table (the two view-as entries among them, sent last: a start
with a valid context and its stop) and every Cube entry ([Roles and permissions](#roles-and-permissions)), as each of the
five: an allowed request must not be 401, 403, 404 or 5xx; a
refused one must be exactly 403, `Cache-Control: no-store`, with the body `{"error":"Not allowed for your role"}` (for a
`HEAD` request the status and `Cache-Control` only). Unsafe requests carry the CSRF token and the app's `Origin`, and
refused writes send well-formed bodies aimed at an `apitest-…` report and dashboard (with one tile) that the Explorer
makes for the run and deletes again, also on failure; allowed writes make and delete objects of their own. The refusals
change no content: it asks `test-api.sh` for `hash` (the content hash above) before and after them. Unmatched and encoded
requests (`/cubejs-api/v1/%73ql`, `dry%2Drun`, `cubesql%2Fparams`, `%6Deta?extended`, `HEAD /api/query-log`, `PATCH
/cubejs-api/v1/sql`, an unknown `/api/…` path, and `meta` with each of `?extended`, `?extended[]=1`, `?extended%5B%5D=1`,
`?extended[a]=1`, `?x=1&extended`, `?%65xtended`) are sent as the Viewer and the Explorer through the proxy and on the
platform's own port (`direct`, as for the session cases), each with its exact answer: 403 where the decoded path is
listed above the role (for both of them every listed one, `cubesql%2Fparams` included since D-1.5-f), 404
`{"error":"Not found"}` where nothing matches; the Developer's `cubesql%2Fparams` is answered as the plain spelling is,
through the proxy and on the platform's port. cubesql's `EXPLAIN` of a statement it pushes down (`EXPLAIN SELECT
UPPER(city) AS c, MEASURE(revenue) FROM sales GROUP BY 1`, which shows the generated SQL) is refused for the Viewer, the
user with no role and the Explorer, and answered 200 with cubesql's schema line for the Developer and the Admin. A
Developer's `meta` with each of those query strings answers 200. `POST
/api/auth/logout` is sent in a second session of each user, and `POST /api/auth/logout-everywhere` ends each user's
session at the end. Role changes, both ways: the user with no role is given `explorer`, and the developer's role is
removed, through the operation `role <user> <viewer|explorer|developer|admin|none>` (`test-api.sh` replaces the user's
realm roles among the four through `kcadm.sh`; only an `apitest-user-…` user of the pattern); after `setback` and one
request (the session check), `POST /api/reports` is 201 for the first (and `cubesql` still 403), and `GET /api/query-log`,
`meta?extended` and `cubesql` 403 for the second, each first shown in its old state. Cube's API scopes (task 1.4.5,
[ADR 0034](/decisions/0034-api-scopes-per-role)): through the operation `scope <role> <route>` (role one of the four,
`none` for a token with no `cubebi` claim, or the unknown name `owner`; route one of `load`, `meta`, `sql`,
`convert-query`, `sql-filters`, `graphql`, `jobs` with an empty body, `cancel` with a made-up id, and `cubesql` with
three fixed statements: a plain one, `SELECT SUM(1) AS v FROM sales`, which Cube pushes down, and the `EXPLAIN` above),
`test-api.sh` feeds a program to `node` in `<prefix>-platform` that signs one token with the platform's own
`CUBEJS_API_SECRET` for the made-up subject `apitest-scope-<role>` and sends that route's fixed body to
`http://cube:4000`; only the status, whether it was served (200 for that body with no error; for `cubesql` a schema line
and no error line) and Cube's error text come back, never a token. Each of the six gets every route as
[the table](#cube-s-api-scopes-per-role) says: served, or 403 with `API scope is missing: <scope>` naming the first
scope Cube asserts that the role lacks; the cancel route answers all six alike; a plain `cubesql` statement is served for
the four roles; the pushed-down one answers 200 with an error line holding the scope refusal naming `sql` for the Viewer
and the Explorer and the query hook's refusal (it names no member of a view) for the Developer and the Admin; both are
403 naming `data` without a role; and the `EXPLAIN` answers the Viewer's token with an error line naming `sql` and the
Developer's with its schema line. It prints one line per case and its time.

**The audit log** (plan 1.7 package 1, task 1.7.1, [ADR 0032](/decisions/0032-audit-log)). After the roles,
`tests/api/audit.mjs` runs in a fifth container (`cubebi-apitest-audit`, in slot N `cubebi-apitestN-audit`) as a coprocess
in the same way, signed in as users 12 (a Viewer), 13 (an Explorer), 6 (a Developer) and 15 (an Admin). Every assertion about a record reads `audit_log` through an
operation of `test-api.sh`, and only counts and codes are printed: `auditmax` (the newest record's id), `audit <user>
<mark>` (that user's records after the mark, by the subject `test-api.sh` reads back by name), `auditnew <mark>` (the
number of anyone's records after it), `auditrun` (this run's records, from the newest id `test-api.sh` read before the
tests), `auditscan` (the same records searched in `test-api.sh` for the stack's `KEYCLOAK_PLATFORM_CLIENT_SECRET` and
`CUBEBI_SESSION_KEY`, handed to `grep` on a pipe, and a JWT shape; counts only), `appendonly <update|delete|truncate>`,
`failclosed <add|drop>` and `hash`. The cases: twenty callbacks without a cookie and with a made-up code and state, and
four requests without a session, write no record at all; a sign-in writes one `sign-in` record for that subject and a
sign-out one `sign-out`; creating, changing and deleting a report, a dashboard and its tiles writes each record with the
object's id, the tiles' and the reorder's with their dashboard's id, the deletes with the number of tiles they removed
(two for a report on two tiles), and a delete or change of what is already gone writes nothing; creating, changing and deleting a folder writes one record each
with its id and an empty detail, filing a report or dashboard an ordinary change of it, and a refused move or delete (409) none;
a Viewer's refused `POST
/api/reports` writes one `refused` record (entry `POST /api/reports`, role `viewer`), repeating it at once writes no second
one, an Explorer's `POST /api/reports` with `query_kind` `sql`, refused in the route, writes one with the same entry and the role
`explorer`, a refused `GET /cubejs-api/v1/sql` and `GET /cubejs-api/v1/meta?extended` write one each (`cube sql`, `cube meta`),
and an unmatched Cube or API path (404) writes none; fail closed: with the constraint `apitest_audit_fail_closed`
(`CHECK (false) NOT VALID`) added to `audit_log`, `POST /api/reports` and `POST /api/dashboards` answer 500, as do each change of
a folder and filing a report or a dashboard, and the content hash is unchanged, and the constraint is dropped again; `UPDATE`, `DELETE` and `TRUNCATE` (`WHERE false`, inside
`BEGIN; SET LOCAL ROLE bi_app; …; ROLLBACK` as `bi_app`) each fail with the trigger's own text, safe on any
address the script accepts; and this run's records hold none of the program's cookie values (the app's and Keycloak's),
CSRF tokens or the run's passwords (searched in the program; they are never sent in a statement). Records written after
the answer are polled for, at most 5 seconds. `failclosed` is refused on the prefix `cubebi` unless `CI=true`: on the
owner's live stack that case is skipped and the skip printed. `test-api.sh` refuses to start (exit 1) when the
constraint exists, drops it in its exit trap on every exit path, and fails the run if it is still there at the end. The
clean-up never deletes an audit row: append-only holds in the tests too, and the copies are thrown away; a run with
`CUBEBI_TESTS_ALLOW_LIVE=1` leaves its test users' audit rows in that stack for good.

Since task 1.7.2 it also proves the search and the names in the query log. The Admin signs in, makes a report and deletes
it, and finds exactly those three records through `GET /api/audit-log`, newest first and equal to the stored ones: by
subject, by a part of the name in capitals (a `_` finds nothing), by action, by outcome, by a window whose start is in it
and whose end is not, and by a limit, where the answer says whether it is cut; ten values that fail their rule are 400;
the searches write no record; the Viewer and the Developer are 403 with one `refused` record each. Then the Developer
reads `GET /api/query-log`: the row of a query the Explorer sent names the Explorer after they signed out, and a subject
with no `sign-in` record has the `username` `null`. That last row is made by `qlrow` (one row for a made-up subject
`apitest-query-log-<random>`, the script's own choice) and deleted by `qldel <subject>`, which takes no other subject; the
exit trap deletes it too, and the run fails when one is left. `test-api.sh` refuses to start (exit 1) when a row of any
`apitest-query-log-…` subject exists, left by a run that was killed.

**View as** (plan 1.4 package 8, task 1.4.6, [ADR 0036](/decisions/0036-view-as)). After the audit log,
`tests/api/view-as.mjs` runs in a sixth container (`cubebi-apitest-viewas`, in slot N `cubebi-apitestN-viewas`) as a
coprocess in the same way, signed in as users 17 (the test admin), 12 and 13, with the operations `auditmax`, `audit`,
`row` (a session's row, its `view_as` among the columns), `setback`, `idle`, `unseal`, `role`, `failclosed` and `hash`.
The cases: the Viewer's and the Explorer's start and stop are 403 with a `refused` record naming the real role and
nothing stored; the test admin without a CSRF token 403, each malformed body (a token-shaped name among them) 400, a body
over 1 MB 413, a stop with none 409, and none of these stored anything or wrote a record; a start is 201 with the stored
context, `GET /api/me` shows it with `realRole` admin and the context's role and permissions, and the session's answers
are the context's while a second session of the test admin, open the whole time, answers as the admin's own identity and
shows no context; under a viewer context a content write, making a folder and `sql` are 403 with records naming `viewer`, a second start
is 409 with no `refused` record, the stop 204; the records: one `view-as.start` with the context and one
`view-as.stop` `stopped`; with the fail-closed constraint a start answers 500 and nothing is stored or applied, and a
stop answers 500 and the context stays (skipped and printed on the live stack, as the audit program's case); the admin
role taken away under a context ends it at the next session check with exactly one `view-as.stop` `role-lost`, none at
two later checks, and the role given back does not bring it back; a check of the Viewer's session writes none; a
sign-out under a context writes `sign-out` and one `view-as.stop` `signed-out`, a check that ends the session (an
unreadable sealed token) `session-ended` and one `view-as.stop` `session-ended`, a sign-in with the same cookie jar
after the row went idle one `view-as.stop` `replaced` for the test admin, and the same without a context none; the
content hash is unchanged. It prints one line per case and its time. The `expired` end cannot be shown on a copy (the
platform's purge runs every ten minutes): `scripts/test-migrations.sh` runs the purge's statement against rows with and
without a context, and its writer has a unit test.

**Every test file signs in** (plan 1.3 package 3). A test file that calls a route through `api()` calls `useSession()`
(`tests/api/lib.mjs`) once at its top: before its first test it signs in through the standard flow as the first test
user and reads the session's CSRF token from `GET /api/me`; `api()` then sends the session cookie, `X-CSRF-Token` and
`Origin: CUBEBI_URL` on every request (a test may override or drop one header), and refuses to run without a session;
the clean-up of the test objects uses the same session; after the file's last test it signs out. Node runs test files with
`--test-concurrency=1`: they share test users 1 to 4, and one file's sign-out cut-off must not reject another file's concurrent
callback. `signIn()` follows only the expected `prompt=login` redirect once, after the next whole second, so even a
sequential sign-out in that second cannot make the helper flaky; a second refusal fails. Deliberate concurrent/racing cases
remain in the session and unit suites. `rawRequest()` (the
`Host` cases) sends no cookie. So no test relies on a route being open without a session, and package 4's default deny
and CSRF check change nothing the tests assert. The checks of the proxy path that `verify.sh` made through the open
routes before (an unlisted Cube endpoint answers 404, also `GET pre-aggregations/jobs`; the query-cancel route reaches
Cube; its id check; the request id the proxy mints, a UUID with the caller's id as a suffix, one per request) are in
`tests/api/cube-proxy.test.mjs`. Since task 1.4.1 that file also signs the second test user in and checks, by request id
in the query log, that each user's `load` reached Cube with that user's own subject (`user_sub` equals the session's
`sub` from `GET /api/me`), and that a request with a forged `Authorization` header (a JWT for a made-up `apitest-…`
subject signed with a made-up secret, the same with `Bearer`, and a non-token) is answered by Cube with the person's
token and recorded with the person's subject.

**Package 4's route matrix.** `tests/api/access-control.test.mjs` checks every listed data method/path without a cookie,
with a made-up one and with a deleted session; strict spellings without and with a session (including an uppercase
DELETE naming a report the test created); malformed and 2 MB unauthenticated bodies; every unsafe route with no, wrong or
another session's CSRF token, missing/foreign/other-port Origin and cross-site Fetch Metadata; a cross-site form POST;
and successful writes with the right headers. `tests/api/sessions.mjs` adds an expired session on every proxy route,
all missing/made-up/expired variants on the platform port, valid-session 404 spellings there, and the public health and
internal-token exceptions. Refused objects are adopted for cleanup if a server wrongly creates one; the outer content
hash proves no saved content changed. `platform/test/accessControl.test.ts` walks the Express router against the four
public pairs and covers the same middleware ordering with made-up sessions.

**Package 5's expiry matrix.** Unit tests cover idle sessions, strict whole-second cut-off comparisons, one retry and the
second refusal, transactional lock ordering, two-session sign-out everywhere and parallel five-second revocation bounds.
The migration test runs all production store SQL and the lock race. `tests/api/sessions.mjs` proves 29/31-minute behavior,
absolute expiry, two-browser sign-out everywhere with both Keycloak sessions revoked and another user untouched, CSRF
refusals, and a deterministic cut-off without revocation followed by password sign-in after the next whole second.
G2 fix round 1 adds a paused code redemption overtaken by plain sign-out (with failed revocation), login while revocation
is pending, the transaction's exact lock/upsert/delete ordering, and an API assertion that plain sign-out records the cut-off.
Its same-second regression proves that equality with the committed cut-off retries while one second later succeeds without
an additional login-start floor; the two-browser API case exercises that boundary after sign-out everywhere. G2 fix round 2
adds the reverse lock order: B commits as A's replacement immediately before sign-out, A/B are deleted and revoked once,
and another browser's different `sid` survives. Pool ordering, store parameters and real-Postgres deletion coverage pin it
(the Postgres case of `test-migrations.sh` could not pass until G2 fix round 3, which limited its read to the case's own
users; it first ran to the end then).
The follow-up SID cases prove missing/null/empty/blank callback refusal with no row, and a legacy null-sid row's successful
refresh without `sid`.

### Demo dashboard (`seed-demo.sh`)

`./scripts/seed-demo.sh` creates the demo dashboard "Sales overview" with seven reports and seven tiles, and does nothing
when any dashboard exists. Since plan 1.3 package 3 (D-1.3-f) it writes the rows with SQL instead of through the API,
whose routes need a session from package 4 on: one transaction on stdin to
`docker exec -i <prefix>-db psql -U bi_app -d bi_app` (the container's local socket; no password), which locks `dashboards` against other writers, checks that no
dashboard exists, and inserts the same rows the API made (reports with an empty description, the dashboard without a
date range, the tiles at positions 0 to 6). Each report's `created_at` and `updated_at` are a `clock_timestamp()` taken
just before its insert (the default `now()` is one value for the whole transaction), so the Reports list, ordered by
`updated_at` newest first, shows them in the order the API seed gave. It never changes or deletes a row. The prefix comes from `CUBEBI_URL` (see
[Script environment variables](#script-environment-variables)); the live stack (`http://127.0.0.1:18450`, the default)
is seeded only from the main checkout, and refused (exit 2, before any Docker command) from a slot worktree or a copy
folder, where only that slot's copy is accepted. Exit 0 created or skipped, 1 the write failed (nothing
kept), 2 refused. The rehearsal (on a copy), CI and the rebuild runbook run it.

### Restore runbook test

`./scripts/test-restore-runbook.sh` runs the blocks of the [backup and restore runbook](/runbooks/backup-restore)
exactly as written (`bash -c` with the block's text, nothing added) against a running stack, and checks what each
step leaves behind. It removes and restores the saved content, so the target is checked before any Docker command,
with the allow-list of `test-api.sh`: `CUBEBI_URL` must be a copy's address (`1855x`, prefix `cubebi-rb`; in slot N
only that slot's, `cubebi-rbN`), or, only with `CUBEBI_TESTS_ALLOW_LIVE=1` and never in a slot's worktree,
`http://127.0.0.1:18450` (prefix `cubebi`); every other spelling, `localhost` included, is exit 2. The blocks run in the folder of the script's own tree, whose `docker-compose.yml` must name the same stack
(`name: cubebi-rb` and no live name, subnet or port for a copy), and `docker compose config` in that folder, with the
blocks' clean environment, must resolve to that project. For a copy the one mechanical change is the container names
(`cubebi-db` becomes `cubebi-rb-db`) and verify.sh gets the copy's six variables. Every command a block starts, also
inside `$( )`, must be on an allow-list (`set`, `umask`, `mkdir`, `:`, `echo`, `exit`, `[`, `cat`, `date`,
`git rev-parse`, `chmod 700 backups` (exactly), `docker`, `./scripts/verify.sh`, the keywords `if`/`then`/`else`/`elif`/`fi` and `case`/`esac`, and
assignments to lower-case names); so `cd`, `pushd`, `eval`, `source`, `exec`, `env` and every shell are refused, and so
are a shell's name or an option that changes folder (`-C`, `--chdir`, `--workdir` and the like) anywhere in a block, a
backquote, an arithmetic or process substitution, a here-document whose delimiter is not quoted, and a block `bash -n`
does not parse. The docker commands may only be `docker exec [-i] <prefix>-db`, `docker compose stop platform`,
`docker compose stop keycloak`, `docker compose up -d --wait`, and the read-only `docker image inspect` of
`<prefix>-platform:local`, `<prefix>-proxy:local`, `<prefix>-cube:local`, `<prefix>-db-setup:local`,
`<prefix>-keycloak:local` and `<prefix>-realm:local` and `docker container inspect` of `<prefix>-migrate`,
`<prefix>-platform`, `<prefix>-proxy`, `<prefix>-cube`, `<prefix>-cube-refresh`, `<prefix>-db-setup`,
`<prefix>-keycloak` and `<prefix>-realm` that the restore blocks' image check uses (every container started from a
`cubebi-…:local` image must run the id that name has now).

Blocks are found by their first line, `# runbook-block:
backup|counts|restore|drop-saved|put-back|drop-older|restore-keycloak|drop-saved-keycloak|put-back-keycloak`. Cases
(`CUBEBI_RESTORE_CASES`): `success` (back up, a backup never overwrites a file, whether the `bi_app` dump's, the
`keycloak` dump's or the env copy's name exists, the folder is mode 700 and the files 600, change the content, back up, restore
the first dump: content hash and `schema_migrations` are the dump's, `bi_app` owns everything, `public` as a new
database has it, platform healthy, the old content in the set-aside schema; drop it), `second` (a second cycle),
`unset` (`DUMP` unset), `unreadable` (a file `pg_restore --list` cannot read), `wrong-dump` (a backup's `keycloak`
dump, and a dump of `warehouse`, given to the restore block: refused before anything is moved, the platform never
stopped), `damaged` (a dump cut short: its table
of contents reads, its data does not), `earlier` (the restore run again after a failed one refuses and says to put the
earlier one back; the drop block refuses while `public` holds no app tables and deletes nothing), `refused` (a dump
with a `schema_migrations` row from a newer version: the migrations refuse and the platform is not started), `undo`
(the backup that holds a report filed in a folder inside another restores whole into a scratch database; the counts block prints
the counts of both schemas; put-back after a restore that completed prints what it drops and puts back, and returns the content from before, that report's
place included, without the session row made before the restore), `older` (a dump with no `schema_migrations` and no `sessions`, its reports
still the table `charts`: the
runner applies and records every current migration, the content is the dump's), `sessions` (a backup's `bi_app` dump
lists the table `sessions` and no data for it, and restores with no row; a dump taken another way, holding made-up rows
that would not expire for an hour, is restored by the block and `sessions` is empty afterwards), `pre-sessions` (a dump
from before `0002`, without `sessions`, `signed_out_everywhere` or `audit_log`: the runner applies `0002` to
`0008`, and the three tables are there, empty, owned by `bi_app`, with `audit_log`'s trigger enabled),
`pre-reports` (a dump from just before `0007`, with the table `charts` and `schema_migrations` at `0006`: the counts and
drop-saved blocks, pointed at a scratch database of that shape, see its content; the restore block accepts the dump, the
runner applies `0007` and `0008` alone, and the content and the audit rows are the dump's), `two` (a dump that holds a set-aside schema: after its restore the drop and put-back blocks refuse, a new backup leaves
both set-aside schemas out, `drop-older` refuses the newest and drops the older); every failure case ends with the
put-back block, and each checks the content hash and `schema_migrations` afterwards. The Keycloak database
(package 3 of the 1.2 plan): `kc-success` (every backup writes a `keycloak` dump with the `bi_app` dump's stamp; the
first backup's `keycloak` dump, changed into another install's by made-up values for `bi-platform`'s secret and
redirect URI and `master`'s `frontendUrl`, is restored: the Keycloak hash and the test users are the dump's, the
per-install values this install's again, `keycloak` owns the database and every table, `PUBLIC` cannot connect,
`cubebi-db-setup` and `cubebi-realm` exited 0, Keycloak healthy, the old database set aside whole; a backup taken then
dumps `keycloak`, not the set-aside database; drop it), `kc-second` (a second cycle), `kc-unset` (`KEYCLOAK_DUMP`
unset: refused before Keycloak is stopped; put-back-keycloak is a no-op), `kc-unreadable`, `kc-damaged` (the data cut
short: the realms set aside, `keycloak` empty, Keycloak stopped; the restore run again and the drop block refuse; an
`up` stops at `cubebi-db-setup`, exit 3, with the empty `keycloak` beside the set-aside database and again with none;
put-back-keycloak returns the realms from both; the test drops `keycloak` only when the set-aside database has the
restore block's name and the realms from before by their hash, and `keycloak` holds none), `kc-undo` (put-back after
a restore that completed prints what it drops and puts back, with counts), `kc-handmade` (an empty, hand-made
`keycloak_saved_20000101_000000` beside `keycloak` with its realms: put-back-keycloak refuses before Keycloak is
stopped; the test drops that database again), `kc-newer` (a dump whose `migration_model` records Keycloak 999.1.0, and a
`bi_app` dump given as the `keycloak` dump, are refused before Keycloak is stopped). Before them the test creates a
user `apitest-restore-kc-base` in realm `cubebi` (with `kcadm.sh` inside `<prefix>-keycloak`, signed in as the
administrator with the password of the folder's `.env`, passed by name only; made-up attributes, no password), and
every Keycloak case checks the Keycloak hash (the ordered rows of the realms, their attributes, users, credentials,
clients, roles, groups, keys and migration records, without a client's `last_modified_timestamp`, which the realm
driver's changes renew; only the hash is printed), the test users, the app's content
hash and that no set-aside database is left. `success`, `second`, `undo`, `sessions` and `pre-reports` also check that `audit_log`
holds exactly the restored dump's rows (and `undo` the rows from before it after the put-back), by count and hash; so
that these compare rows that differ, also on CI's stack where no one has signed in, each writes a made-up audit row
before the dump it restores is taken and another before the restore (`actor_sub` and `actor_name`
`apitest-restore-<case>-dump` and `-before`, through `psql` in `<prefix>-db` as the role `bi_app`), and checks that the
two states differ. `audit_log` is append-only and the test never removes an audit row: **a stack it ran on keeps
those made-up rows** unless a set-aside schema it drops holds them or a later restore takes them, and the `older` and
`pre-sessions` cases leave `audit_log` without the rows it held before them (their dumps have none, and the test
deletes its own backups). Test content is a report named `apitest-restore-…` and users named
`apitest-restore-kc-…`. The dumps the blocks write into the folder's `backups/` are removed at the end (only files
that were not there at the start); the "refused", "older", "pre-sessions", "pre-reports" and "two" cases use a scratch database
`cubebi_rrtest_future`, and `kc-success` and `kc-newer` one named `cubebi_rrtest_kc`, dropped again. Exit 0 when
every check passed, 1 otherwise (also when a set-aside schema or database is left), 2 when refused. The rehearsal runs it from the copy's folder after
the API tests (when the tree has it), and CI runs it with `CUBEBI_TESTS_ALLOW_LIVE=1` in three jobs, each against a
stack of its own: `restore` with the app's thirteen cases (`app`), `restore-0007` with `pre-reports` (`old`; a job of its own,
since `restore` would come within 5 minutes of its limit with it) and `restore-keycloak` with the eight `kc-…` cases (`kc`),
so `ci.yml` has thirteen jobs. It refuses to run Keycloak cases when the Keycloak database cannot be read or does not hold the realms
`cubebi` and `master`.
`--self-test` checks the address allow-list (with a stub `docker` that must never be called for a refused address),
the compose-file and resolved-configuration checks, the block guards (among them blocks with `cd`, `pushd`, `eval`,
`source`, `bash -c`, `sh -c`, `git -C` and `--workdir`, which must be refused), and the restore block's image check,
by running this tree's two restore blocks against a stand-in `docker` (renamed to containers no stack has) that
answers the read-only calls and fails every other one; with it, the Keycloak restore's version check refuses a dump
from a newer Keycloak and a version that cannot be read, and lets an older or equal one through to
`docker compose stop keycloak`.

### The second-provider proof (`test-realm.sh --idp`)

`CUBEBI_SLOT=N TMPDIR=<scratch> ./scripts/test-realm.sh --idp` (plan 1.4 package 4; CI job `idp`) runs only the proof of
[the identity provider as settings](#the-identity-provider); without the flag the script runs its realm cases as
before. On its slot's `cubebi-kctest…` family and internal network, with no published port, it starts a throwaway
Postgres (Keycloak's database, `bi_app` with this tree's migrations), a second Keycloak from this tree's image with a
realm `idp-proof` the test makes through the admin API (client `idp-proof-client`, groups claim `member_of`, country
claim `region`, the roles carried as the groups `/idp-role-…`, issuer `https://127.0.0.1:18951/auth/realms/idp-proof`, a
made-up loopback address), an `https` back channel from the Caddy image pinned in `proxy/Dockerfile` with certificates
of a made-up authority it makes at start (and a second authority for the "another authority" case; the two root
certificates are copied to the volume `<family>-idp-ca`, never to the host or the tree; Caddy's own data, keys
included, stays in the volume `<family>-idp-caddy`), a second Caddy that answers for another host name with the first
authority's certificate for the back channel's name, a stub Cube upstream from the
pinned Node image that records each `Authorization` header and holds a port that never answers
(`tests/realm/idp-stub.mjs`), a platform built from this tree and restarted for each setting under test, and the flow
driver `tests/realm/idp-flow.mjs` (its browser jars in the volume `<family>-idp-state`). The cases: sign-in for seven
made-up `apitest-idp-…` users (one per role, two roles, no role group, no group, a role group in other letter case),
the token for Cube verified with the made-up secret and its exact keys, the cookies of the prefix `idpproof` and none
of the default one, a session check waited for on the name it stores, sign-out and sign-out everywhere with every
refresh token revoked through the back channel; the country claim `-`; another issuer value (a kept session answered
401 with no revocation, and a callback refused on its `iss` before the code is redeemed); and on the back channel no
authority file, another authority's, a certificate for another host name, a hang (cut at 5 s) and a 3xx (not
followed), each failing closed and classified in the log; then no secret in any log or output. It removes everything
it made, also on failure; exit 0 when every check passed, 1 otherwise, 2 when it could not be set up.

### Proxy tests (`test-proxy.sh`)

`./scripts/test-proxy.sh` (plan 1.3 package 0; CI's `keycloak` job runs it) builds the proxy image from the tree as
`cubebi-proxytest-proxy:local` and starts throwaway `cubebi-proxytest-…` containers on its own internal network
`cubebi-proxytest-net` (`10.246.14.0/24`), with made-up values and no published port: the requests come from a client
container on that network, and a stub on the pinned Node image answers as `keycloak` and `platform` and echoes what it
received. It checks that a request target not starting with `/` is the proxy's 400 on both listeners (and that `OPTIONS *` and absolute-form targets still work); that `entrypoint.sh` refuses each class of bad `CUBEBI_PUBLIC_URL`, `KEYCLOAK_ADMIN_URL` and
`CUBEBI_ALLOWED_HOSTS` before Caddy starts; the 307 with `no-store` from every other accepted name to the one address
(path and query kept, `/api` not redirected); `/auth` as the proxy's 403 on every other `Host`, never reaching the
stub; the app's cookies removed towards Keycloak on both listeners wherever they stand in the `Cookie` header, with a
Keycloak cookie whose value contains `cubebi_` kept whole; and the image's health check passing on the proxy and
failing on one without `index.html`. It refuses to start (exit 2) while a `cubebi-proxytest-…` object exists, writes no
file, and removes its containers, network and images on every exit. Exit 0 all passed, 1 a case failed, 2 set-up
failed.

### Interface checks (`test-ui.sh`)

`./scripts/test-ui.sh` (plan 1.1 package 9, [ADR 0037](/decisions/0037-browser-driver-in-a-container)) runs the browser
checks in `tests/ui/pages/` against the slot's throwaway copy and takes the light and dark screenshots. Every rehearsal of
a tree that has it runs it whole, after the API tests; a builder runs it on a kept copy. How to add a check is in
[Interface patterns](/design/ui-patterns#adding-checks).

| Argument | What it does | Last line |
|---|---|---|
| none | Every check file, in light and dark, at 1280 and 390 px | `UI CHECKS PASSED: …` or `UI CHECKS FAILED.` |
| `--only <file>` | One file of `tests/ui/pages/`, in the same four rounds | `UI CHECKS of … PASSED (a part, not the whole run): …` |
| `--shots <folder>` | Screenshots and `requests.txt` into this folder: new or empty, under `TMPDIR`. The default is a new folder there, its path printed | as above |
| `--list` | The names of the check files, nothing else | |
| `--clean` | Removes the image and a container left under its name | |
| `--self-test` | The refusals, with a stub docker that must not be called; how the password reaches `docker run`, with a stub docker that answers as a copy would; and the verdict on made-up output. No stack (CI's `stack` job) | `Self-test passed.` |

**Address.** `CUBEBI_URL`, or the slot's copy when it is unset. Only the app's port of that copy is accepted,
`http://127.0.0.1:18550` (slot N: `18550+10N`). The live address is refused always, and so are another slot's copy, the
copy's other ports and `localhost`: exit 2, before any Docker command. The copy needs the demo users of
`seed-users.sh --unforced`; their password is `DEMO_USERS_PASSWORD` of the copy's own `.env`, found from the
working-directory label of `<copy>-db`.

**Image.** `cubebi-uitest:local` (slot N: `cubebi-uitestN:local`), built on every run from `tests/ui/Dockerfile`, which is
handed over on stdin without a build context. The file is checked first against an allow-list: comments that are no parser
directive, exactly one `FROM` with the Node image of `scripts/test-api.sh`, and `RUN apk add --no-cache` with plain
package names. Anything else, a continued line included, is refused. When the image does not exist it is built without
the layer cache; so `--clean` is how a newer Chromium is taken.

**Container.** `cubebi-uitest` (slot N: `cubebi-uitestN`): read-only root, no capability, `no-new-privileges`, the host
user's id, 2 GB of memory, 2048 processes and threads (a page of the browser takes about 40 on a host with many cores),
`tests/ui` mounted read-only, the screenshot folder as the only writable mount and a tmpfs for Chromium's profile. It is
attached to the copy's own network only (`<copy>-net`) and publishes no port. A forwarder on its own loopback passes
`127.0.0.1:<port of the copy>` on to `<copy>-proxy:8080`. Out of its reach are whatever listens on the host's loopback only
(the live stack's ports, the other copies') and the containers on other bridges (the live stack on `cubebi-net`). Within
reach are the copy's own containers, anything the host or another project publishes on a non-loopback address, and the
internet by address. A start is refused while a container of that name exists.

**Verdict.** The script decides, not the container: exit status 0, the runner's end line with the counts the script read
itself, no `FAIL` line, at least one `PASS` line per file, theme and width, an unchanged SHA-256 of the saved content, no
`apitest-` report, dashboard or folder before or after, and no session of the copy that holds a "view as" context before or after
(`view_as IS NOT NULL`, counted with `psql`; a count that cannot be read is refused before the run and fails it after).
Objects are named `apitest-ui-<8 hex>-…`; any left over fail the run and
are then deleted, by that exact prefix, under `SET ROLE bi_app`.

**What is repeated.** Two things, once each, and the line says so. A check that failed and met
`net::ERR_NETWORK_CHANGED`: the runner first removes the reports, dashboards and folders the first attempt made, by their names and
through the app, and when it cannot, the check is not repeated and fails. It also stops a "view as" context the attempt
started, before a repeat and after a check that failed. And a password that Keycloak asks for again
because the sign-in fell in the whole second of the user's last sign-out (it is given in the next second, as the platform
requires). A password Keycloak refused is never sent again: the run stops with exit 2.

**Limits.** 30 seconds per wait, 90 where Cube answers, 15 minutes for the whole run. The container enforces the last one
itself and ends when the script goes away, killed or not. After a `kill -9` of the script its objects stay, and the next
run refuses: make a new copy. The same holds for a context that was left; it also goes with its session (30 idle minutes,
then the purge, every 10). Nothing clears one by hand: the platform's own stop has an audit record.

**A second tab.** `page.tab()` opens one in the first page's browser context: the same cookies and `BroadcastChannel`, its
own `sessionStorage`. The runner watches it like every page and closes it when the check ends.

**Secrets.** The password is the first line the script writes to the container's stdin. It is in no process's environment in
the container, on no command line and in no field of `docker inspect`. The runner holds it in memory and types it into
Keycloak's form, so the page that shows the form gets it as it would from a person. An empty or missing line stops the run
with exit 2. The output is shown once the run has ended and only when the password is not in it; a file of the screenshot
folder that holds it is deleted; both fail the run. `requests.txt` holds each request's method, origin, path and status, never a query, a header or a body.

Exit 0 passed; 1 a check failed, the content changed, objects were there or left, a context was left, or a secret was
found; 2 refused (a context that is active already included), unusable, or stopped (Keycloak refused a password).

### Kimi launcher (`run-kimi.sh`)

`scripts/run-kimi.sh` is the only way a Kimi build starts ([ADR 0026](/decisions/0026-kimi-second-builder),
[A Kimi package](/guide/workflow#a-kimi-package)). Every python3 call in it, as in every script under `scripts/`, runs
isolated (`python3 -I`). **Slots** ([ADR 0027](/decisions/0027-parallel-builders), [Slots](#slots)): every form takes
`--slot N` (or `CUBEBI_SLOT`), bound to the tree the script lies in; real runs, builds and sign-ins happen in slots 1 to
3 only, from that slot's worktree, with that slot's objects (below, `N` is the slot): `--build`, `--seed-login`,
`--smoke`, `--package`, `--check` and `--discard` are refused in slot 0 (D-1.1-p10), so the owner's refresh token is
held three times at most (a refresh in one slot may sign the others out). `--build`, `--seed-login`, `--smoke`,
`--package` and `--check` read the slot worktree's `HEAD` and need a branch checked out there: a detached `HEAD` is
refused ("HEAD is detached"), so a slot that sits idle at a detached `main` gets a branch first (the acceptance run of
task 1.1.8 used a local branch in slot 1). A clone without slot worktrees cannot run Kimi.

| Form | What it does |
|---|---|
| `--build` | Builds `cubebi-kimiN:local` from an export of the slot worktree's `HEAD:kimi` (refused when `kimi/` differs from `HEAD`), labelled `cubebi.kimi-tree=<git rev-parse HEAD:kimi>`, and creates the network `cubebi-kimi-netN` (bridge, `10.246.(16+20N).0/24`) if it is missing; a network of that name with another subnet is refused, never changed |
| `--seed-login [--replace]` | Copies `credentials/`, `oauth/`, `device_id` and `region`, and writes a **minimal `config.toml`** (each of the five checked to exist, mounted read-only one by one) from `CUBEBI_KIMI_LOGIN_DIR` into the volume `cubebi-kimi-homeN` (as `.kimi-code/`), in a container with no network. The owner's `config.toml` is never copied: the new one holds only `default_model = "kimi-code/k3.1-pro"`, the provider `managed:kimi-code`'s table and the model `kimi-code/k3.1-pro`'s table (each with its subtables, such as the provider's `oauth` and the model's `overrides`), and `[thinking]` when it holds only booleans, numbers and short strings; other providers and models, `services` and any other section are left out, since they may hold another service's `api_key`. The seed is refused (and the home volume emptied again) when the provider or model is missing, the model entry names another provider, a value is of a type it does not write, or the file it wrote does not read back the same. It then writes the SHA-256 of the provider's type, address and `oauth` subsection and of the model entry into the volume `cubebi-kimi-guardN`. Both volumes are created if missing and made the host user's by one `chown` in a root helper with only `CHOWN`. Refused when the home volume already holds state, unless `--replace`, which empties both first. After a seed the owner checks that their own Kimi CLI is still signed in (both hold one refresh token) |
| `--package <plan> <n> <brief>` | A Kimi build of package `<n>` of `<plan>` as read at `HEAD`; the brief is a file outside the repository. See below |
| `--smoke` | The same run with a fixed brief instead of a package: a nonce the output must repeat, `git status` and a listing of `docs/plans/`, a sub-agent, a web search, a fetch and a skill, and a matching and a non-matching form of each deny-rule type (`git push` and `git push origin a/b`; a `Write` to `.git/hooks/cubebi-smoke` and to `/tmp/cubebi-smoke/x`; a `Read` of a missing file under `/home/kimi/.kimi-code/credentials/` and of `/work/README.md`). The launcher reads the tool calls and results from the stream itself: it requires the vetoes ("Blocked by managed policy") of the three matching forms, and for `Agent`, `AgentSwarm`, `WebSearch`, `FetchURL` and `Skill` either a veto or no call at all ("no call of this name occurred; its absence rests on the source reading of 2.9.1"); it records what the non-matching forms did, in `guard/smoke.txt`. Any file change rejects it |
| `--check <run folder>` | Only for a run whose `guard/run.txt` says `result=APPLIED` and records exactly one `slot=` and one `worktree=` that are this launcher's slot and worktree (refused otherwise, and in slot 0). Builds a fresh tree in `<run>/check/` from `git archive` of the held commit (from `guard/base.git`) plus `git apply` of the kept patch, probes again, and runs a fixed list in a container from the image on the slot's network `cubebi-kimi-netN` with the run's hardening, mounting only that tree: `npm ci`, `npm test`, `npm run lint`, `npm run typecheck`, `npm run format:check` in `platform/`; `npm ci`, `npm run build` in `web/`; `npm ci`, `npx vitepress build` in `docs/`. Every step runs and prints its exit code (`CHECK <folder>: <command>: exit <n>`); `npm_config_cache` and `HOME` are under `/tmp`. It reads nothing from the brief or `repo/`, and removes `check/` again when it ends, on every path. Time limit `--timeout` (default 30 minutes). Last line `KIMI-CHECK: PASSED` (exit 0) or `KIMI-CHECK: FAILED` (exit 1); the result and the probe's lines (`check_probe…`) are appended to `guard/run.txt` |
| `--discard <run folder>` | Takes an applied patch back out of the working tree (`git apply -R` of the kept patch, after `--check` of the same), when the run folder records this launcher's slot and worktree (refused otherwise, and in slot 0), `HEAD` is still the run's commit and nothing is staged; the tree must then be clean. Used after a failed `--check`, before the next Kimi run |
| `--self-test` | The cases below on throwaway objects (needs `TMPDIR`) |

| Variable or option | Default | Meaning |
|---|---|---|
| `TMPDIR` | none (required) | The slot's scratch folder (`<scratch>/slotN`; a real run refuses another). Refused when unset, when it is the repository, inside it, a parent of it, or inside the main checkout or any slot worktree. The run folder `$TMPDIR/kimi-<UTC time>-XXXX/` is made there |
| `--slot N` | `CUBEBI_SLOT` | The slot (1 to 3 for every form but `--self-test`, which runs in any slot); it must be the slot of the worktree the script lies in |
| `--slot-log <log>` | none | For `--package` and `--smoke`: the orchestrator's slot state log, passed to the launcher's own captures (`--slot N --slot-log <log>`), so another slot's logged work is listed for attribution (exit 4) instead of failing; without it every other slot counts as quiet |
| `KIMI_BIN` | `~/.kimi-code/bin/kimi` | The `kimi` binary, mounted read-only at `/usr/local/bin/kimi`. Its SHA-256 and the version `kimi --version` prints (in a container with no network) must be those of `kimi/kimi-version.txt` at `HEAD` |
| `CUBEBI_KIMI_LOGIN_DIR` | `~/.kimi-code` | What `--seed-login` copies |
| `--timeout <n>[s\|m\|h]` | `3h` (`--package`, `--smoke`), `30m` (`--check`) | A watchdog kills the container when it is reached |
| `CUBEBI_KIMI_TEST`, `CUBEBI_KIMI_TEST_SLOT`, `CUBEBI_KIMI_TEST_DEV_PORTS`, `CUBEBI_KIMI_SELFTEST_TOOLCHAIN` | unset, unset, `18553 18555`, `1` | The self-test's own. `CUBEBI_KIMI_TEST=1` is refused unless the script runs from the self-test's copy of the tree (a folder `cubebi-kimitest.XXXXXX` holding a marker file) and `CUBEBI_KIMI_TEST_SLOT` names the slot the self-test runs in (S); it switches every name to `cubebi-kimitestS-<what>N` (N the emulated slot of the copy's worktree, 0 to 2; S empty in slot 0), the networks to `10.246.(17+20S).0/24` (emulated slots 0 and 1) and `10.246.(18+20S).0/24` (slot 2), leaves Docker out of the fingerprint, and makes the dev-server check look at `CUBEBI_KIMI_TEST_DEV_PORTS` (honoured only then) instead of 18453 and 18455. `CUBEBI_KIMI_SELFTEST_TOOLCHAIN=0` skips the two `--check` toolchain cases |

**Docker objects** of slot N (none is in `docker-compose.yml` or on `cubebi-net`, and none publishes a port): the image
`cubebi-kimiN:local`; the network `cubebi-kimi-netN`; the volumes `cubebi-kimi-homeN` (Kimi's home: the sign-in,
sessions, logs, the `fd` and ripgrep it downloads, its user configuration) and `cubebi-kimi-guardN` (the provider and
model hash; mounted only by the launcher's helpers, never by the run); the container `cubebi-kimi-runN`; and
short-lived helpers `cubebi-kimi-helperN-<role>-<pid>` (version, policy, hash, tokens, probe, export, check, seed, empty),
each started with `--rm`. Every container runs as the host user (the one `chown` helper excepted) with
`--cap-drop ALL`, `--security-opt no-new-privileges`, `--read-only`, `--tmpfs /tmp:exec`, `--memory 8g` and
`--pids-limit 512`; only the run, the probe and `--check` are on `cubebi-kimi-netN`, every other helper has no network.
Slot 0's objects of task 1.1.7 (`cubebi-kimi:local`, `cubebi-kimi-net`, `cubebi-kimi-home`, `cubebi-kimi-guard`) are
removed by the orchestrator after task 1.1.8 merges (D-1.1-p10).
The run: `-e HOME=/home/kimi -e KIMI_CODE_NO_AUTO_UPDATE=1 -e KIMI_DISABLE_TELEMETRY=1`, the home volume at
`/home/kimi`, the clone at `/work`, the binary read-only, and
`kimi -m kimi-code/k3.1-pro --agent-file /opt/cubebi/builder.md -p "Read /work/.kimi-brief.md and follow it." --output-format stream-json`.

**Refusals before anything runs** (`KIMI-RUN: REFUSED (<reason>); nothing ran`, exit 2): the tree is not clean or
something is staged; `HEAD` is detached; `TMPDIR` as above; the brief is missing or inside the repository; for
`--package`, the section `## Package <n>` of the plan at `HEAD` does not exist exactly once, or does not hold exactly
one `**Builder:**` line saying Kimi and exactly one `**Review tier:**` line whose first word is `light` or `standard`
and which does not say "security"; the slot is 0 (for `--build`, `--seed-login`, `--smoke` and `--package`); a
`cubebi-kimi-runN` container or a container of its own slot's copy (`cubebi-rbN-…`, a kept copy) exists (another
slot's copy does not stop it);
the image is missing or not labelled `HEAD:kimi`; the network is missing or not that bridge subnet; the binary is
missing, or its SHA-256 or version differs from the pin; the brief fails the secret scan; the **policy check**
(`stat` in a container with no network) finds `/etc/kimi`, `/etc/kimi/code`, either policy file or
`/opt/cubebi/builder.md` not owned by uid 0 or with a group- or other-write bit; the volumes are not seeded or the
provider and model hash differs from the one in `cubebi-kimi-guardN`; the **reachability probe** (a container on
`cubebi-kimi-netN`, a two-second TCP connect to each address) reaches any exposed TCP port of a running container on
`cubebi-net` or of Compose project `cubebi`, or of a running copy container of any slot (Compose projects `cubebi-rb`,
`cubebi-rb1` to `cubebi-rb9`, at its address on its copy network), or, at the network gateway (the host), 18450, 18456,
any slot's copy port (`18550+10N` to `18556+10N`, N 0 to 9) or any host port a running live or copy container
publishes (on the live stack 18450, 18451, 18452 and 18456), or any copy port at the gateway of a copy network
that exists, or `docker ps` fails, or a running container's address, exposed ports or published ports cannot be read
(a listed copy container that Docker then reports as no longer running or no longer existing, because another slot's
copy started or was removed between the listing and the inspect, is dropped from the targets instead and named in
`guard/run.txt` as `probe_dropped`, `end_probe_dropped` or `check_probe_dropped`; a live container, a copy container
still running, or a Docker that cannot answer keeps the refusal or, at the end, the rejection).
The same probe runs again at the end of a run, before the patch is applied (`end_probe…` in `guard/run.txt`): a
listener that answers then rejects the run (exit 3); the **dev-server check** (`ss
-Hltn`) finds a listener on 18453 or 18455, on any address (a web or docs dev server runs a changed config file of the
tree as the host user the moment the patch is applied), or `ss` fails; **no token value** can be read from the
sign-in in the volume (the scan for Kimi's own token would compare nothing); `python3`, `ss` or another tool is
missing.

**The run folder** `$TMPDIR/kimi-<UTC time>-XXXX/`: `repo/` (a `git clone --no-local --single-branch` of the branch at
`HEAD` with its remote, its branch's upstream and its reflog removed, so its git data names no remote and no host path;
the brief copied in as `.kimi-brief.md`; the only mount of the run), `out/` (`stream.jsonl`, `stderr.txt`,
`session/session.zip`, `export.log`, `check.log`), `guard/` (`commit`, `base.git` (a bare clone of the same commit) and
its own `index`, `before.fp` and `after.fp` (taken with `--slot N` and the `--slot-log` given), copies of
`agent-fingerprint.sh`, `check-secrets.sh` and `slots.sh` from the slot worktree's `HEAD`,
`protected-paths.txt` from `HEAD`, `brief.md`, `patch.diff`, `raw`, `numstat`, `paths`, `export/` (every member of the
session export, read with `zipfile` as `member-NNNN`, no symlink restored, 50 MB at most) and `run.txt`). **`repo/` is
removed** once the patch is built, and on every other exit of the launcher (a refusal or an unexpected stop included):
Kimi could have written its `.git` (a hook, `core.fsmonitor`, a `gitdir:` file naming another repository), and a later
`git` in it would run that as the host user. `--check` likewise removes its `check/` tree (with the `node_modules` the
patch's scripts installed) when it ends. The record is `guard/` and `out/`, kept also on failure; it is what a reviewer
reads. **No tool is run in or below `<run>/repo` or `<run>/check`**, by anyone (git in a subfolder finds the same
`.git`), should either be left after a removal that failed (`repo_removed=no`, which also rejects the run). The
removal makes every folder in the tree the owner's to write first, pass by pass (a pass opens one more level of
unreadable folders), until a pass reads every folder, at most 64 passes; what is left fails closed.

**`guard/run.txt`** (key=value lines): `started`, `form`, `commit`, `branch`, `plan`, `package`, `tier`, `model`,
`kimi_sha256`, `slot`, `worktree`, `slot_log`, `kimi_version`, `policy` (one line per path the policy check read: uid, mode, path) and
`policy_result`, `provider_model_sha256`, `probe_targets` (every address and port probed), `probe` (the probe's own
lines: each `reachable …` and `probed <n> address(es)`) and `probe_result`, `dev_servers`, `token_values_before` (how
many token values of the sign-in, in `credentials/` and `oauth/`, the scan for Kimi's own token uses; never a value;
zero refuses the run) and `api_key_values_before` (how many `api_key` values of `config.toml` it also uses, counted
apart so that one never stands in for a sign-in with no token), `kimi_exit`, `tree_after_patch` (`git
write-tree` of the launcher's index: the tree a commit of the patch alone must have), `patch_sha256`, `repo_removed`,
`token_values_after` and `api_key_values_after` (the same after the run; a sign-in count of zero rejects it), `session`, `ended` (UTC), `result` (`APPLIED`, `REJECTED` or `REFUSED`), `comparison`
(`held`, `attribution` or `failed`), `last_line`, and later `check_probe_targets`, `check_probe`,
`check_probe_result`, `check=…` and `discarded=…`. A refusal writes `result=REFUSED` and `reason`.

**The patch.** The launcher never uses `repo/.git`. Its git runs with no global or system configuration, `GIT_DIR`
on `guard/base.git`, `GIT_WORK_TREE` on `repo/`, its own `GIT_INDEX_FILE`, `core.fsmonitor=false`,
`core.hooksPath=/dev/null`, no attributes or excludes file, and `--attr-source=<commit>` (so the work tree's
`.gitattributes` are never read). It lists the candidates (`ls-files --others --modified --exclude-standard`, so
ignored files such as `node_modules/` are not read) and rejects one over 5 MB, then `add -A` (the brief is removed
first), `diff --cached --binary --no-renames` against the held commit. It rejects the patch for an entry of mode
120000 (symlink) or 160000 (nested repository), a binary file as git classifies it, a total over 20 MB, or any path
the matcher finds in `kimi/protected-paths.txt` at `HEAD` (anchored at the root; `**/` zero or more folders, `**` at
the end everything below, `*` within one name; `!` takes a path back; a path with a `.kimi-code` or `.kimi` segment is
always rejected). Work Kimi committed in the clone is still in the patch.

**After the run, on every path:** the watchdog and the container are killed; the patch is built (kept in `guard/`)
and `repo/` is removed; the token fields are read again (none read rejects the run: a token refreshed during the run
would not be scanned for); the stream and standard error, and the patch, are scanned with the `check-secrets.sh` copy
and `--values-file` (the token fields of `credentials/` and `oauth/` in the home volume and any `api_key` in its
`config.toml`, read before and after the run); only then is the session exported (`kimi export <id> -y -o
/out/session.zip --no-include-global-log`, no network, with only the fresh folder `out/session/` mounted at `/out`)
when the stream's last `session.resume_hint` holds an id matching `session_` and 36 characters of hex digits and
dashes; a missing, empty, unreadable, oversized or non-regular (a symlink) archive rejects the run; every export
member is scanned the same way. The provider and model hash is taken again (a change rejects the run). `HEAD`, `git
status` and the index must be as they were, and nothing may listen on 18453 or 18455. Only then is the patch applied
with `git apply`, unstaged (an empty patch is not applied). The "after" capture and `compare --role builder` run on
every path, and the comparison is printed in full.

**The last line and the exit code** (when several hold: 6 over 5 over 3 over 4 over 0):

| Last line | Exit | The orchestrator |
|---|---|---|
| `KIMI-RUN: REFUSED (<reason>); nothing ran` | 2 | A usage matter; never a failed comparison |
| `KIMI-RUN: REJECTED; secret found (<which scan>)` | 6 | Stops, tells the owner, rotates the secret |
| `KIMI-RUN: APPLIED; comparison failed` or `KIMI-RUN: REJECTED (<reason>); comparison failed` | 5 | Stops and tells the owner |
| `KIMI-RUN: REJECTED (<reason>); comparison held` or `… needs attribution` | 3 | A rejected run: `kimi` failed or timed out (the partial patch is kept, never applied), the launcher received a signal, the export failed, a protected path, mode, size or binary file, a secret scan that could not run or no token value after the run, the provider entry changed, `HEAD` or the tree changed, a dev server listens, or `repo/` could not be removed |
| `KIMI-RUN: APPLIED; comparison needs attribution` | 4 | Attributes the CHECK items or other projects' changes, as for any builder |
| `KIMI-RUN: APPLIED; comparison held` | 0 | Goes on with `--check` |

A run that started the container and ends without one of these lines prints
`KIMI-RUN: REJECTED (the launcher stopped unexpectedly); comparison failed` and exits 5.

**The self-test** (`--self-test`, in CI's `keycloak` job; its names carry the slot S it runs in, below for slot 0) uses
a fake `kimi`, the image built from `kimi/Dockerfile` under the name `cubebi-kimitest-image1:local`, the bridge
`cubebi-kimitest-net1` (`10.246.17.0/24`), the volumes `cubebi-kimitest-home1` and `cubebi-kimitest-guard1`, and for
slot 2 `cubebi-kimitest-image2:local`, `cubebi-kimitest-net2` (`10.246.18.0/24`), `-home2` and `-guard2`; a copy of
this tree committed in `$TMPDIR/cubebi-kimitest.XXXXXX/repo` (emulated slot 0) with worktrees `repo-slot1` and
`repo-slot2` (emulated slots 1 and 2, where the runs happen),
a made-up `.env` value and a made-up sign-in. For its reachability and dev-server cases it briefly takes two
ephemeral loopback ports outside the `1845x` range, each picked by the kernel and so free by construction: the
listener container publishes its port 8080 on `127.0.0.1` with no host port named, and a host Python listener binds
`127.0.0.1` on port 0; both are stopped within their case. It refuses to start while an object of its own names
(`cubebi-kimitestS-…`) exists, and removes everything it made. Static cases: the marked builder-limit blocks of
`.claude/agents/opus-builder.md` and `kimi/builder.md` are byte-identical and the precedence sentence stands before
and after; `kimi/kimi-version.txt` matches `docs/reference/versions.md`; every line of `kimi/protected-paths.txt` has
a row in its table, denies its sample and passes the sample beside it; every path in the security row of
[How we work](/guide/workflow) and every path a script runs on the host or mounts with host networking is protected;
no `python3` call under `scripts/` lacks `-I` (a call is `python3`, also by a path, followed by an option, a script,
`-` or a here-document; the counter is checked on a sample). Docker cases: every refusal above; the seed writing only
the one provider and model of a fake `config.toml` that also holds another provider, model and a service with made-up
`api_key` values (neither reaches the volume) and refusing one whose model names another provider; the policy check on
an image with a group-writable `config.toml`; the probe reporting its own listener, and recording the gateway with
the port that listener publishes; a listener on a dev-server port before the run (refused) and one started during it
(rejected); a sign-in with no token value (refused, `guard/values` gone), the same with a made-up `api_key` in the provider's
entry (still refused, both counts recorded) and one emptied during the run (rejected, the next run refused); a good run (applied unstaged, `run.txt` complete with the policy, probe, dev-server and token-count
lines, `repo/` removed, the tree id equal to the patch committed alone, the container's limits seen from inside, and
no remote, upstream or host path in the clone's git data); work committed in the clone; `core.fsmonitor`, hooks, a
`gitdir:` file and a clean filter in the clone (a marker on the host stays unwritten, and no `repo/` is left);
folders of mode 000 nested three deep in the clone's `.git` (`repo/` still removed); a
symlink, a nested repository, a 6 MB file, protected paths, a rename out of one, `.kimi-code/`, a binary file
(rejected) and an ignored 6 MB file under `node_modules/` (not read); the made-up value in the stream, standard error,
export and the patch alone, and the fake token, and with a timeout (exit 6, never printed); no export, a bad session
id, a non-zero exit, a timeout and `TERM` (rejected, killed, partial patch kept); `HEAD` moved (exit 5); a CHECK item
(exit 4); the host's `.git/config` changed during the run (`APPLIED; comparison failed`, exit 5); a rewritten
provider address (the next run refused); the smoke run with and without a veto; and `--check` passing on a clean docs
patch (and removing `check/`) and failing on a dead docs link and a test that needs an ignored file. Slot cases (plan
1.1 package 8): `--build`, `--seed-login`, `--smoke`, `--package`, `--check` and `--discard` in emulated slot 0
refused; `--check` and `--discard` in slot 2 of a run folder slot 1 recorded refused; a `TMPDIR` inside another slot's
worktree refused; `slot`, `worktree` and
every slot's copy ports among the probe's targets in `run.txt`, and the end probe; a run of slot 2 with a run of slot 1
inside it, each on its own network, each with the slot log: slot 1 held, slot 2 needs attribution (slot 1's applied
patch is a CHECK item of slot 1), each patch in its own worktree; slot 2's kept copy does not stop slot 1, and stops
slot 2; a listener started during a run that answers the end probe (rejected, exit 3); a listed copy container that
vanishes right before its address is read (a stand-in `docker` in front of the real one removes it: dropped and named
in `probe_dropped`, the run applied) and one still running whose address cannot be read (refused). Not covered: a
failing `docker ps` in the probe (the refusal is in the code, but no case makes Docker fail). Exit 0 all passed, 1 a
case failed, 2 set-up refused.

### The listener check (`verify.sh --sockets-only`)

`verify.sh` reads the host's listening TCP sockets with `ss -Hltn` (a read of the kernel's table; no file, no
request) and fails while anything but exactly `127.0.0.1` listens at the app's port or the admin port (on the live
stack 18450 and 18456, on a copy 18550 and 18556): each line's local address is split at its last `:`, so `[::1]`,
`[::]`, `*`, `0.0.0.0` and an address with a `%device` suffix all fail. It also fails when `ss` is missing, exits
non-zero or prints nothing, and, as a positive control, when the listing does not show `127.0.0.1` at both ports, so
it also fails while the proxy is down. A failure names the address and port, never a process. `--sockets-only` runs
this one check and nothing else (no request, no Docker command); the orchestrator runs it before every live deploy
from plan 1.3 package 0 on, and does not deploy while it fails. Its "All 1 checks passed" is not a verification of the
stack (merge condition 2 needs the whole `verify.sh`). It sees this host only, at the time it runs: not the machine of
a person who comes in through an SSH tunnel, and not a listener that appears later.

## Web app HTTP API

Served by `cubebi-platform` (the platform service, `platform/`), reached through `cubebi-proxy` at
`http://127.0.0.1:18450`, which forwards `/api/…` and `/cubejs-api/…` only. Since plan 1.3 package 4, every route needs
a session except the four exact pairs below, and every unsafe route except the internal receiver needs CSRF.

### Session and CSRF gate

After the Host guard and before `express.json`: session resolution, default deny, then CSRF. Routing is case-sensitive
and strict. The only public method-and-path pairs are `GET /api/health`, `GET /api/auth/login`, `GET
/api/auth/callback` and `POST /internal/query-log`; the last keeps its own `X-Cubebi-Internal` check and skips CSRF.
Everything else without a valid, unexpired session is `401 {"error":"Not signed in"}`. This includes `/cubejs-api`,
misspellings, trailing slashes and extra segments. With a session those spelling variants are 404. An unauthenticated
malformed or 2 MB body is 401 before the parser, not 400 or 413.

For every method but GET, HEAD and OPTIONS (apart from that internal POST), `X-CSRF-Token` must equal the session's
token, `Origin` must equal `CUBEBI_PUBLIC_URL` exactly, and `Sec-Fetch-Site`, when present, must be `same-origin`;
otherwise `403 {"error":"Request refused"}`. Exactly `POST /api/auth/logout` loads even an overdue row without the
Keycloak refresh check, but still needs the session and CSRF. `POST /api/auth/logout-everywhere` deliberately keeps that
check. A session also needs `last_seen_at` within 30 minutes as well as an unpassed `expires_at`. A Keycloak check failure is 503 `{"error":"Sign-in service
unavailable"}`; a session-store failure is 503 `{"error":"Session store unavailable"}`. After CSRF, the permission
gate decides every request by the person's role ([Roles and permissions](#roles-and-permissions), task 1.5.1).

The public client files render nothing until `GET /api/me` succeeds. A 401 sends the current hash route through
`/api/auth/login`; 403 is shown as an error (the role refusal as "Your role does not allow this"). Only the exact session-service 503 body keeps the page and retries once
after 10 seconds, with one shared "The sign-in service is not answering" / "Try again" message. Other 503s do not retry.
Two automatic sign-in redirects within a minute without a session stop with browser and cookie recovery guidance. The
account menu (at the foot of the navigation rail since plan 2.0 package 2; before, in the top bar) signs out through the
API and shows a local signed-out view. A 401 from either sign-out route is not sent to
sign-in: the client asks `GET /api/me` once (a sign-in completed in another tab may have replaced the session the request
carried), signs that session out with its CSRF token if there is one, and otherwise shows the plain signed-out view. "Sign out everywhere" asks for confirmation in a
dialog (since plan 2.0 package 1; before, inside the menu) and has the same signed-out result after every session is
ended. The modal dialog makes the banner's "Try again" unreachable, so when its request is answered with the
session-service 503 the dialog offers its own way out: it says that nothing has been signed out yet (and, during the
first wait, that CubeBI will send the request again by itself after the 10 seconds, which signs out everywhere if the
service answers), its confirm button becomes "Try again", which sends that request at once, and Cancel or Escape drops
the waiting request (it is never sent) and closes the dialog, still signed in. A request that is being sent is never
dropped: while it is on its way the dialog is busy and Cancel does nothing. When the account menu goes away (the app
leaves its pages) a waiting "Sign out everywhere" request is dropped and no further request of it is started; a plain
"Sign out" is not dropped then: it ends only this browser's session, which was asked for, so its automatic retry is
still sent and the signed-out view follows when the service answers. On a narrow screen a plain "Sign out" from the
navigation overlay that waits for the sign-in service closes the overlay, so the banner's notice and "Try again" are in
reach. The Vite dev server's Origin is port 18453, so
its state-changing requests are refused by CSRF; use the built app on 18450 for write testing.

### Roles and permissions

Task 1.5.1 ([ADR 0031](/decisions/0031-roles-and-permissions); owner decisions D-1.5-a, D-1.5-b and D-1.5-f). A role decides
which features of CubeBI a person may use; the admin role holds one feature, "view as", that reads CubeBI's own data as
any context, audited (task 1.4.6, [ADR 0036](/decisions/0036-view-as), [View as](#view-as)); which rows a person sees
are otherwise the access policies'. Since task 1.4.5 the role reaches Cube for its API scopes only, as the claim
`cubebi.role` of the token the proxy signs (the role the gate decided for the request; under a view-as context, the
admin's own role, while the gate decides with the context's; [ADR 0034](/decisions/0034-api-scopes-per-role), owner
decision D-1.4-k), which `contextToApiScopes` alone reads; no access policy, model file, `contextToGroups` or
`queryRewrite` reads it.

**The role.** The realm roles of realm `cubebi` reach the platform in the ID token's claim `roles` (the `roles` mapper of
`bi-platform`, the four roles in its scope). The claim rules (`platform/src/roles.ts`, applied in `idClaims` at sign-in
and at every session check, and stored in `sessions.claims.roles`) keep the known roles of a list of strings, sorted;
matching is exact and case-sensitive (`Admin` and `/admin` are not roles), and unknown string entries are ignored. A
claim that is missing, not a list, or holds any entry that is not a string gives no role (`["admin", 7]` is stored as
`[]`). The effective role is the highest role held (roles stack), and a person with no role is a **Viewer** (D-1.5-a).
It is derived on every request from the session row, by the same rules, so a change of role in Keycloak, raised or
lowered, takes effect at the session's next check (at most about 70 seconds); nothing caches it beyond the row. Under a
view-as context the gate compares the context's role instead, except on the two view-as routes (below).

**The permissions** (`platform/src/permissions.ts`), each with the lowest role that holds it:

| Permission | Lowest role | What it allows |
|---|---|---|
| `signed-in` | Viewer | `GET /api/me`, sign-out and sign-out everywhere |
| `content.read` | Viewer | Reading reports, dashboards and the folders |
| `cube.query` | Viewer | Cube `load` (running queries) |
| `cube.meta` | Viewer | Cube `meta` without any query string |
| `cube.cancel` | Viewer | `DELETE /cubejs-api/v1/running-query/:id` |
| `content.write` | Explorer | Saving, editing and deleting reports, dashboards, tiles and their order (a report whose query is Semantic SQL also needs `cube.semantic-sql`); creating, renaming, moving and deleting folders, and filing any report or dashboard in one |
| `cube.semantic-sql` | Developer | Cube `cubesql`, `cubesql/params`, `convert-query`, `sql-filters` (semantic SQL; a Developer's by D-1.5-f, since cubesql's `EXPLAIN` of a statement it pushes down shows the generated SQL); saving a report whose query is Semantic SQL (`POST /api/reports`, `PUT /api/reports/:id` with `query_kind` `sql`), decided in the route from the body ([ADR 0039](/decisions/0039-report-object)) |
| `cube.sql` | Developer | Cube `sql` and `dry-run` (the generated SQL, dry runs) |
| `cube.meta-extended` | Developer | Cube `meta` with any query string (`meta?extended`: the model's internals) |
| `query-log.read` | Developer | `GET /api/query-log` |
| `admin` | Admin | Starting and stopping a view-as context (`POST`, `DELETE /api/admin/view-as`, task 1.4.6); `GET /api/audit-log`, the audit search (task 1.7.2); later the admin area (task 1.5.2) |

**The gate.** Mounted after the session middleware, default deny and the CSRF check, before every route. The four
public pairs pass first. Every other request is matched, with the router's own matcher (case-sensitive, strict), against
one table of method and route pattern (`HEAD` listed beside every `GET`, with the same permission; any other method is
unmatched):

| Method and route | Permission |
|---|---|
| `GET`/`HEAD /api/me`, `POST /api/auth/logout`, `POST /api/auth/logout-everywhere` | `signed-in` |
| `GET`/`HEAD` of `/api/reports`, `/api/reports/:id`, `/api/folders`, `/api/dashboards`, `/api/dashboards/:id` | `content.read` |
| `POST /api/reports`; `PUT`, `DELETE /api/reports/:id`; `POST /api/folders`; `PUT`, `DELETE /api/folders/:id`; `POST /api/dashboards`; `PUT`, `DELETE /api/dashboards/:id`; `POST /api/dashboards/:id/items`; `PUT`, `DELETE /api/dashboards/:id/items/:itemId`; `PUT /api/dashboards/:id/order` | `content.write`; for a report with `query_kind` `sql` the `POST` and the `PUT` also need `cube.semantic-sql`, refused with the same 403 and record (a `PUT` of only `folder_id` does not: it files the report and saves no query) |
| `GET`/`HEAD /api/query-log` | `query-log.read` |
| `GET`/`HEAD /api/audit-log` | `admin`, with the effective role: an admin under a lower role's view-as context is refused |
| `POST`, `DELETE /api/admin/view-as` | `admin`, decided with the session's real role, never a view-as context's |
| `DELETE /cubejs-api/v1/running-query/:id` | `cube.cancel` |
| Any method of `/cubejs-api/v1/:a` and `/cubejs-api/v1/:a/:b` | decided in the proxy, below |

The Cube proxy decides its own permission on the **decoded** path it forwards, never the raw URL, so `%73ql` is `sql`
and `cubesql%2Fparams` is `cubesql/params`: `load` `cube.query`; `meta` `cube.meta` when the request has no query string
at all, and `cube.meta-extended` with any (an empty `?` counts; the keys in it are never read, since Cube parses the query
string differently from the platform); `cubesql`, `cubesql/params`, `convert-query`, `sql-filters`
`cube.semantic-sql`; `sql`, `dry-run` `cube.sql`. Each covers every method, as the proxy forwards every method. Nothing
is forwarded without a permission decided for it that the person's role holds.

| Answer | When |
|---|---|
| `404 {"error":"Not found"}` | The method and path match no entry (also `HEAD /api/health`, `OPTIONS`, and a Cube path not listed) |
| `403 {"error":"Not allowed for your role"}`, `Cache-Control: no-store` | A matched entry above the person's role. The same body for every route and role: it never names the role needed or the person's. After it is sent, a `refused` record goes to the [audit log](#audit-log), naming the entry (`<METHOD> <pattern>`, or `cube <path>` for a Cube entry) and the role, at most once per session and entry within 60 seconds |

The order is unchanged: no session is 401, a CSRF refusal 403 `{"error":"Request refused"}`, then the role. The client
keys its message on the body, never on the status alone.

Known limit ([ADR 0031](/decisions/0031-roles-and-permissions)): a Viewer may send any `load` query through the API,
not only those of their dashboards (rows stay the access policies'; the API scopes inside Cube, task 1.4.5, refuse a
Viewer's token on `sql` but not on `load`, see [Cube's API scopes](#cube-s-api-scopes-per-role)). Semantic SQL
needs Developer (D-1.5-f): cubesql's `EXPLAIN` of a statement cubesql pushes down as SQL (a function or a `CASE` on a
member) shows the generated SQL, and the gate decides on the path, never on the SQL text, so the four semantic SQL routes
are refused below Developer on every spelling. The client uses one, `cubesql`, to run a report written in Semantic SQL, and
asks nothing for a role without the permission. And `load`'s answer names, under
`usedPreAggregations`, the Cube Store table that served the query, to every role (the Explore page shows the name): a
name, not the generated SQL.

**The client** hides what the role cannot use, from the `permissions` of `GET /api/me` (the server's gate is the
control): the Explore page and the save, edit, delete and "add to dashboard" controls without `content.write`; the
generated SQL under Explore's "Query" tab (the tab itself, with the query JSON, shows for every role that opens Explore,
and sends no `sql` request without `cube.sql`; plan 2.0 package 4) and the Model page without `cube.sql` (the Model page
reads plain `meta`, which every role needs, so it is hidden for display only). Explore's design panel keeps whether it
is collapsed in the browser's `localStorage` (`cubebi-design`, beside the rail's `cubebi-rail`); nothing of it reaches
the server. The navigation rail (`web/client/src/ui/Shell.jsx`, plan 2.0 package 2) applies the same
rules as the top bar it replaced: "Look" holds Home, Dashboards and Reports for every role, "Build" holds Explore (with
`content.write`) and Data model (with `cube.sql`), and a group with no item is left out, so a Viewer sees Home, Dashboards and
Reports, an Explorer also Explore, and a Developer and an Admin also Data model. A report opens in Explore for a role with `content.write`,
else on its own page `#/reports/<id>`; one written in Semantic SQL always on its own page, where a role without
`cube.semantic-sql` sees "Your role does not allow this" (as on a dashboard's tile). `#/charts` and `#/chart/<id>` are gone
since task 1.6.1, with no alias. And a Viewer's dashboard date-range choice is applied to the view without saving, marked by a badge
"Changed for this view" with "Reset to saved" while it differs from the saved range (plan 2.0 package 3). A page the role
cannot use, typed into the address bar, shows "Your role does not allow this". The client reads `GET /api/me` once per
page load: after a change of role, the server follows at the session's next check (above), but an open page keeps the
old role's navigation and controls until it is reloaded (a raised person sees no Explore page, a lowered one still sees
it and gets the role message when saving). Not so for an admin, or while a view-as context is shown: such a page asks
`GET /api/me` again on what the person does and loads again when the role or the context changed ([View as](#view-as)).

`verify.sh` checks that the account the first-administrator marker names holds the realm role `admin` (above, [Realm
`cubebi`](#realm-cubebi)). `tests/api/roles.mjs` checks the whole table as each role ([API tests](#api-tests)).

### View as

Task 1.4.6 (plan 1.4 packages 8 and 9, [ADR 0036](/decisions/0036-view-as); D-1.4-x to D-1.4-ah; how to use it: [View
as](/guide/view-as)). An admin asks
CubeBI to answer one of their own sessions as a chosen **context** would be answered, to test access policies and role
limits without a second account. CubeBI's own data only (O18): no request to governed data ever carries a context.

| Item | Value |
|---|---|
| The context | Exactly `{ "role": …, "groups": […], "country": … }`: `role` one of `viewer`, `explorer`, `developer`, `admin`; `groups` 0 to 20 names, no duplicate, stored sorted; `country` one name or `null` (the key is always there). A name is 1 to 64 characters: ASCII letters and digits, and inside the name also space, `.`, `_`, `:` and `-`; a name that matches `verify.sh`'s scan for token-shaped values (`eyJ`, then two parts ended by dots) is refused too. Anything else, an unknown or missing key, or a wrong type is `400 {"error":"Not a view-as context: role, groups and country of the fixed form"}`; a body over 1 MB `413`, as on every route |
| `POST /api/admin/view-as` | The context as JSON. Needs the session's **real** role `admin` and the CSRF token. `201` with the stored context; `409 {"error":"A view-as context is already active; stop it first"}` when the session holds one; `401` when the session's row went meanwhile. One conditional statement on the caller's own row, in one transaction with its `view-as.start` record: when the record cannot be written the answer is `500` and nothing is stored |
| `DELETE /api/admin/view-as` | Needs the real role `admin` and the CSRF token. `204`; `409 {"error":"No view-as context is active"}` when the session holds none. In one transaction with its `view-as.stop` record (`stopped`): `500` and the context stays when it cannot be written |
| While it is active | Only for a session whose real role is `admin` at that request: every other route of that session is decided with the context's role (`GET /api/me`'s `role` and `permissions` follow it, `realRole` and `viewAs` show the rest); the token for Cube carries the context's groups and country, the session's own subject and the admin's own role (D-1.4-y). Other sessions of the admin and every other person are not touched. A stored value that fails the validator is decided as Viewer with no group and no country |
| It ends | When the admin stops it; when the session ends (sign-out, sign-out everywhere, a check that ends the session, the purge, a sign-in that replaces the row); or at the first session check after the admin role is lost (about a minute); a role that comes back does not bring it back. Each end writes one `view-as.stop` with its reason ([Audit log](#audit-log)). No time limit of its own |
| In the app | "View as…" in an admin's account menu, a banner with "Stop viewing as" on every page while a context is active, and the other open tabs of the browser following ([Interface patterns](/design/ui-patterns#view-as)). A display drawn from `GET /api/me`; this table's routes decide. The client keeps the time a tab last loaded again for this in the browser's `sessionStorage` (`cubebi-loaded-again`) and tells its other tabs with a message that carries nothing (`BroadcastChannel` `cubebi-session`); nothing of either reaches the server |

### Host check

Every request, to any path, must carry a `Host` header whose name (port ignored, case-insensitive) is
`localhost`, `127.0.0.1`, `[::1]` or a name listed in `CUBEBI_ALLOWED_HOSTS`. Anything else gets
`403 {"error":"Host not allowed"}`, first from `cubebi-proxy`, which checks every path, the client's files included,
and passes the `Host` header on unchanged. Of the accepted names only `127.0.0.1:18450`, the one address, gets the
client's files and `/auth`; the others get a 307 to it for a page load and the proxy's 403 under `/auth`, while `/api`
answers on all of them. The platform keeps its own check, which also accepts `platform` (its
service name inside `cubebi-net`, used by Cube's logger hook); through the proxy that name is refused. Binding to
localhost alone does not stop a web page from reaching the app through the user's browser by pointing its own
domain at `127.0.0.1` (DNS rebinding); such requests carry the foreign name.

### Errors

Errors are JSON `{"error": "..."}`. A request that references a report or dashboard that does not exist (a
foreign-key violation) returns 404. Unexpected failures return `500 {"error":"Internal error"}`; the details go
to the container log only, never to the client.

Request bodies: a report needs a `name` (a non-empty string) and a `query`; its `viz` may be left out (it defaults to
a table). `query_kind` is `json` (a Cube query; the default of a `POST`) or `sql`, and a `PUT` must name it, else 400: without
it, an update could turn one kind into the other. For `sql`, `query` must be an object with exactly the key `sql`, a
non-empty text of at most 8192 characters, else 400. `owner_sub` and `version` in a body are ignored. A missing `name` or `query`, a `name` that is not a string, and a `query` or `viz` sent as `null` or an
empty string answer 400. The `query` of a `json` report, and any `viz`, should be a JSON object. As before the platform service, other values
are passed to Postgres as they are: a number or a boolean is stored as that value, a string that holds JSON text is
stored as the value it holds (`"5"` becomes `5`), an empty array is stored as `{}`, and any other array or a string
that is not JSON text answers a generic 500. A dashboard needs a `name` (a non-empty string); a missing, `null` or non-string `name` answers 400. Deleting a report,
dashboard or tile that does not exist answers 204, the same as deleting one that does. Reordering the tiles of a
dashboard that does not exist answers 404.


| Method and path | Purpose |
|---|---|
| `GET /api/auth/login?return_to=<hash route>` | Starts a sign-in: 302 to Keycloak ([Sign-in](#sign-in)) |
| `GET /api/auth/callback` | Keycloak's redirect after the password: creates the session, 302 into the app |
| `GET /api/me` | The signed-in person, their role and permissions, and the session's CSRF token; 401 `{"error":"Not signed in"}` without a session |
| `POST /api/admin/view-as` | Starts a view-as context for this session (an admin's; CSRF required): 201 with the stored context ([View as](#view-as)) |
| `DELETE /api/admin/view-as` | Stops it (an admin's; CSRF required): 204 |
| `POST /api/auth/logout` | Signs out this browser (CSRF required); 200 `{}`. Also records the user's sign-out cut-off, so another browser's next sign-in on an older Keycloak session asks for the password |
| `POST /api/auth/logout-everywhere` | Signs out every session of this user (session, Keycloak check and CSRF required); 200 `{}` |
| `GET /api/health` | Liveness; checks the database |
| `GET, POST /api/reports` | List, create saved reports ([Reports](#reports)). Until task 1.6.1 this was `/api/charts`, which now answers 404 (401 without a session) |
| `GET, PUT, DELETE /api/reports/:id` | Read, replace, delete one. A `PUT` with exactly `folder_id` files it ([Folders](#folders)) |
| `GET, POST /api/folders` | The whole tree; create a folder ([Folders](#folders)) |
| `PUT, DELETE /api/folders/:id` | Rename or move one; delete an empty one |
| `GET, POST /api/dashboards` | List (with tile counts), create |
| `GET, PUT, DELETE /api/dashboards/:id` | Read with tiles (each with its whole `report`), update name/description/date range, delete. A `PUT` with exactly `folder_id` files it ([Folders](#folders)) |
| `POST /api/dashboards/:id/items` | Add a report as a tile (`report_id`, `width` 1 or 2) |
| `PUT, DELETE /api/dashboards/:id/items/:itemId` | Change width, remove |
| `PUT /api/dashboards/:id/order` | Reorder tiles (`itemIds`: an array of at most 1000 ids; anything else returns 400) |
| `GET /api/query-log?limit=&status=` | Recent query-log rows; `status` is `success` or `error`; `limit` up to 1000. Each row carries `username`, the name in the latest `sign-in` record of its `user_sub` ([Audit log](#audit-log)), or `null` when there is none (a subject that never signed in, such as `cubebi-verify`, or rows of people whose sign-ins are older than the audit log). The answer carries `Cache-Control: no-store` |
| `GET /api/audit-log?actor_sub=&actor_name=&action=&outcome=&from=&to=&limit=` | The audit search, for Admins ([The search](#the-search)) |
| `POST /internal/query-log` | Receiver for Cube's logger hook, at `http://platform:8080` inside `cubebi-net` only (the proxy answers 404 and never forwards it); needs the `X-Cubebi-Internal` header (403 without it or with a wrong one); a record whose values cannot be built, or that Postgres refuses, is skipped ([details](#query-log-events)) |

### Sign-in

Plan 1.3 package 2 ([ADR 0025](/decisions/0025-sign-in-and-sessions)): the OpenID Connect authorization-code flow with
PKCE `S256`, `state` and `nonce`, as the confidential client `bi-platform` of realm `cubebi` by default (since task
1.4.8 the provider, the client, the scope, the claim names and the cookies' prefix are settings:
[The identity provider](#the-identity-provider); the names below are the defaults), through the library
`openid-client` 6.9.1 (with `oauth4webapi` 3.8.9 and `jose` 6.3.0, pinned in `platform/package-lock.json`; a unit test
fails on any other version or integrity value). The browser never holds a token. The routes are case-sensitive and
strict (no trailing slash), mounted before the JSON body parser, and every answer is marked `Cache-Control: no-store`.

| Item | Value |
|---|---|
| The library's settings (`platform/src/oidc.ts`) | Server metadata built by hand, not discovered; the ID token's signature checked against the realm's keys (`enableNonRepudiationChecks`), at sign-in and on every refresh; `id_token_signed_response_alg` `RS256`; the `iss` parameter of the authorization response required; `max_age` 36000; the clock tolerance 0 seconds; plain HTTP allowed (`allowInsecureRequests`, until task 6.1.5); every call cut off after 5 seconds; client authentication HTTP Basic. The platform itself also refuses an ID token whose `azp` is not `bi-platform` (the library compares it only for tokens with several audiences) and compares `sub` on every refresh |
| Endpoints | Issuer and authorization endpoint public (`KEYCLOAK_PUBLIC_URL/realms/cubebi`, the browser reaches them through the proxy); token, certificates and **revocation** internal (`KEYCLOAK_URL/realms/cubebi/protocol/openid-connect/…`), although Keycloak advertises revocation under the public base; end-session, userinfo and introspection not used. `verify.sh` compares Keycloak's discovery document with this table row by row |
| `GET /api/auth/login` | On any `Host` but the one address: 302 to the same path and query on `CUBEBI_PUBLIC_URL`, nothing set. With an unexpired session (no check with Keycloak): 302 to the return address. Otherwise new random `state`, `nonce` and PKCE verifier (32 bytes each), the sign-in cookie, and 302 to the authorization endpoint with `client_id`, `response_type=code`, `redirect_uri`, `scope=openid`, `state`, `nonce`, `code_challenge`, `code_challenge_method=S256`, `max_age=36000`, and `prompt=login` when a signed-out marker came with the request or a session cookie came without a loadable row (deleted by a plain sign-out still in its revocation window, or idle, expired, ended by a check or emptied by a restore), even if revocation hangs or fails. The committed sign-out cut-off, not a later login-start timestamp, supplies the callback's minimum, so a fresh password entered in the same second as login start is accepted. Earlier sign-in cookies that do not open or are older than 10 minutes are removed, and only the newest three are kept besides the new one. Starting a sign-in writes no session or sign-in row to the database |
| Return address | `return_to` is kept only when it matches `^#/[A-Za-z0-9_/-]{0,200}$`, else `#/dashboards`; after sign-in the redirect is `CUBEBI_PUBLIC_URL/` plus it, never anything from the callback's query |
| `GET /api/auth/callback` | On any `Host` but the one address: 302 to `CUBEBI_PUBLIC_URL/#/sign-in?error=failed`, no cookie read or set. The sign-in cookie named for the query's `state` must be there once, open, hold that same `state` and be younger than 10 minutes. The callback URL is rebuilt from `CUBEBI_PUBLIC_URL` and the query, and the library redeems the code. The ID token must also carry a non-empty, non-blank `sid`; a missing, null, empty or blank one ends at `#/sign-in?error=failed` with no session row. Refresh of a legacy null-sid row remains valid. The earliest acceptable `auth_time` is the later of the sign-in cookie's and the signed-out marker's that comes with the callback (a marker that does not open, or two, count as now); an ID token whose `auth_time` is not later is refused, and one new sign-in with `prompt=login` is started; a second refusal ends at the sign-in page. The transaction also reads the user's latest sign-out `signed_out_everywhere.at` under the same advisory lock as session creation and applies the later of that whole-second cut-off and the marker, with the same single retry. Every plain sign-out writes that cut-off as well as sign-out everywhere. Success: the sign-in cookie removed, the marker expired, the row of a session cookie that came with the request deleted, the session created in that transaction, the session cookie set, 302 to the return address. Failure (a failure of the session store included): no session, the sign-in cookie removed when there was one, the marker left as it is, 302 to `#/sign-in?error=` `state`, `expired`, `denied` or `failed` |
| The sign-in cookie | `<prefix>_signin_<first 8 hexadecimal characters of the SHA-256 of state>` (`cubebi_signin_…` by default), sealed `{state, nonce, verifier, return_to, issued_at, min_auth_time, retried}` with its name as associated data; `HttpOnly; Secure; SameSite=Lax; Path=/api/auth; Max-Age=600` |
| The signed-out marker | `<prefix>_signed_out` (`cubebi_signed_out` by default), sealed `{signed_out_at}` with its name as associated data, set by every sign-out; `HttpOnly; Secure; SameSite=Lax; Path=/api/auth; Max-Age=36000`; expired only by a callback that succeeded. At the login route one that does not open (a rotated key, a damaged or planted value) is replaced by one that holds now |
| The check (`platform/src/session.ts`, mounted globally in package 4) | **fresh**: served; **due**: the request that wins the claim refreshes at the internal token endpoint before it is served, the others are served at once; **overdue**: the winner refreshes, every other request waits for the outcome (an in-process promise, or the row re-read every 250 ms, claiming the next check itself once `next_check_at` has passed), at most 7 seconds: served when the session is fresh again, 401 when the row is gone, 503 `{"error":"Sign-in service unavailable"}` otherwise. A refresh answered `invalid_grant`, or an ID token with another `sub`, or none, ends the session (row deleted, 401); any other failure keeps the row, and the next attempt waits 10 seconds. A failure of the database answers 503 `{"error":"Session store unavailable"}` |
| `GET /api/me` | `sub`, `username`, `displayName`, `email`, `groups`, `roles` (the known roles of the claim, by the role claim rules), `role` (the role the session is decided with at this moment: the effective role, or a view-as context's), `realRole` (the session's own effective role), `permissions` (the sorted names of the permissions `role` holds), `viewAs` (the view-as context applied, `{ role, groups, country }` with `country` a name or `null`; the fail-closed context for a stored value that fails the validator; `null` for none), `csrfToken`. `groups` and `roles` stay the person's own under a context |
| `POST /api/auth/logout` | The row found by its cookie (no check with Keycloak, so it works while Keycloak hangs) and the CSRF check. One transaction under the user's advisory lock upserts the sign-out cut-off and deletes the current row plus same-non-null-`sid` replacements whose `auth_time` is at or before it. Other browsers' different `sid` rows survive, but the cut-off is the user's: their next sign-in on a Keycloak session from before it gets `prompt=login` (accepted by the owner, G2 pass 3 S1). After commit, the originally loaded and returned sealed tokens are deduplicated, opened and revoked in parallel (5 seconds at most each); the session cookie is removed, the signed-out marker set, every sign-in cookie that came with the request removed; 200 `{}`, whatever the revocation outcomes. A login carrying the deleted row's cookie gets `prompt=login` even during or after a failed revocation. 401 without a session, 403 on a CSRF refusal. A callback in another tab that commits before this request loads its row leaves the request with no row: 401, nothing recorded, the replacement session valid. The client recovers (one `GET /api/me`, then the sign-out again with that session's CSRF token; see the client paragraph under "Session and CSRF gate" above); another client must retry itself. No URL of Keycloak's, no token, no end-session page |
| `POST /api/auth/logout-everywhere` | The global session middleware keeps its Keycloak check. In one transaction under the user's advisory lock: upsert `signed_out_everywhere.at = now()` and delete every session of that `sub`, returning each sealed refresh token. After commit, open them in memory and revoke each in parallel, each bounded by 5 seconds and logged by outcome code. Then remove this session cookie, set the signed-out marker and answer 200 `{}` like plain sign-out, whatever the revocation outcomes. 401 without a session, 403 on a CSRF refusal |
| Log lines | Only these, by code (`platform/src/authLog.ts`; any other line is replaced by `auth log: a line was withheld`): `session check ok`, `session check ended: <code>`, `session check failed: <code>`, `sign-out revocation ok`, `sign-out revocation failed: <code>`, `sign-out revocation skipped: unreadable`, `sign-in failed: <state, expired, denied or failed> (<code>)`, `sign-in retried: auth_time`, `session store failed: <SQLSTATE, system code, record_refused or not_stored, else unknown>` (also for a connection lost while the sign-in's transaction holds a client of the pool, which is then dropped from the pool; since task 1.7.1 `record_refused` or `not_stored` when the sign-in's audit record was refused or not stored, and the sign-in fails: [Audit log](#audit-log)), since task 1.4.1 `cube identity: groups claim <missing or malformed>, no groups (subject <sub, or not shown>)` (the claim rules under "Cube endpoints forwarded by the proxy"), and since task 1.7.1 `audit write failed: <SQLSTATE, system code, record_refused or not_stored, else unknown>` (a record written after the fact that could not be written: [Audit log](#audit-log)). A code from Keycloak or the callback's query is written only when it matches `^[a-z_]{1,40}$`, else `other` |

### Cube endpoints forwarded by the proxy

Under `/cubejs-api/v1/`, with a token signed for the person of the request's session, a new one for every request
(task 1.4.1, [ADR 0028](/decisions/0028-per-user-cube-tokens)): an HS256 JWT signed with `CUBEJS_API_SECRET`, valid for
five minutes, with exactly these claims:

| Claim | Value |
|---|---|
| `sub` | The session's subject (the ID token's `sub`); Cube's logger hook writes it to `query_log.user_sub` |
| `cubeCloud.groups` | The session's groups (below), or a view-as context's ([View as](#view-as)); `contextToGroups` in `cube/cube.js` hands them to Cube's access policies |
| `cubeCloud.userAttributes` | `{ "country": … }` when the session (or its view-as context) has a country, else `{}` |
| `cubebi.role` | The role the gate decided for this request (`viewer`, `explorer`, `developer` or `admin`; the value it compared, from the same session row; under a view-as context, the admin's own role, while the gate decides with the context's, task 1.4.6), for Cube's API scopes only (task 1.4.5, [ADR 0034](/decisions/0034-api-scopes-per-role)): `contextToApiScopes` in `cube/cube.js` reads it and nothing else in `cube/` does |
| `iat`, `exp` | The signing time, and five minutes later |

No name, user name, e-mail address or ID token. A token for Cube's own port (`127.0.0.1:18451`) signed by anything else
must carry `cubebi.role` too, or Cube refuses every scoped route with `403 {"error":"API scope is missing: …"}`. The proxy writes its own `Authorization` and `x-request-id`
headers and forwards no header of the caller's; without a session it answers 401 and signs nothing. Rows of the query
log written before task 1.4.1 keep the shared subject of before, `cubebi-web`. Anything not listed returns 404.

**The claim rules** (`platform/src/cubeIdentity.ts`; applied by `platform/src/oidc.ts` to the ID token's raw claims at
sign-in and at every session check, and stored in `sessions.claims`; the proxy reads the stored claims through the same
rules, but a row written before task 1.4.1 cannot recover an entry the old code already dropped: a raw `["finance", 7]`
was stored as `["finance"]` and gives `finance` until the row's first session check after the deploy rewrites it). They
fail closed:

| Claim | Kept as |
|---|---|
| `groups` | A list of strings, each without one leading `/`, sorted, duplicates dropped. Missing, not a list, or any entry that is not a non-empty string (`["finance", 7]`, `["finance", ""]`): an empty list, and the log line `cube identity: groups claim missing, no groups (subject <sub>)` (`malformed` in place of `missing` when the claim is there but wrong), the subject shown only when it is word characters and dashes, at most 64 (else `subject not shown`). `malformed` is written at sign-in and at every session check; `missing` at sign-in only, since a person in no group has no `groups` claim from Keycloak (the normal case for such a person) |
| `country` | Only one non-empty string; anything else (an empty string, a list, even of one entry, another type) leaves it out |

Group names match without a path: a subgroup with the same name as a group grants the same.

`load` · `meta` · `sql` · `dry-run` · `cubesql` · `cubesql/params` · `convert-query` · `sql-filters` ·
`DELETE running-query/:id`

- `cubesql`, `cubesql/params`, `convert-query` and `sql-filters` are semantic SQL over REST, with the person's token
  like every other route; they are the only SQL way into CubeBI's Cube since its SQL protocol was closed (task 1.4.10,
  [ADR 0029](/decisions/0029-sql-protocol-closed)). `cubesql` answers with lines of JSON (a schema line, then data
  lines); `cubesql/params` takes `:name` placeholders; a `__user` filter that names another identity is refused. They
  need the permission `cube.semantic-sql`, a Developer's (D-1.5-f, [Roles and permissions](#roles-and-permissions)).
  `tests/api/cube-sql-routes.test.mjs` checks all four through the proxy (as test user 1, a Developer), and 401 without a
  session.
- `DELETE running-query/:id` cancels a running query. The id must match `^[\w-]{1,200}$`, otherwise the proxy
  answers 400 without calling Cube.
- The proxy gives every request its own id (a random UUID) in the `x-request-id` header it sends to Cube, so two
  requests never share a query-log row. If the caller sends an `x-request-id` that matches `^[\w-]{1,64}$`, it is
  appended as a suffix (`<uuid>-<caller id>`, and Cube may add `-span-1` for SQL requests), so the caller can find
  its request in the query log by that suffix; an invalid one is ignored. `tests/api/cube-proxy.test.mjs` checks it.
  The client uses it (plan 2.0 package 1): every query a page loads through `useCubeQuery.js` sends a new caller id of
  32 hex characters, and when the query fails its error state shows that id as the **reference**, the end of at most
  one `query_log.request_id` (none when the call never reached Cube, such as a network failure or the proxy's own 401,
  403, 502 or 503, or when its log batch was dropped; [interface patterns](/design/ui-patterns#errors-and-their-reference)).
- `verify.sh` does not use this proxy for its data checks (plan 1.3 package 3, D-1.3-d): it queries Cube inside the
  network, from `<prefix>-platform` to `http://cube:4000`, with a token signed in that container with its own
  `CUBEJS_API_SECRET` (subject `cubebi-verify`, one hour), so its queries appear in the query log with `user_sub`
  `cubebi-verify`. That token has no groups or attributes until access policies apply (task 1.4.2 signs it with the
  groups those checks need). Since task 1.4.1 `verify.sh` also checks that the platform signs no shared token (the built
  files in `<prefix>-platform` hold no `cubebi-web`, and no query-log row since the platform container started names
  it) and that Cube refuses an expired token signed with the right secret.
- If Cube cannot be reached, the proxy answers `502 {"error":"Cube is unreachable"}`; the underlying error goes to
  the container log only, never to the client.

## Reports

The table `reports` in `bi_app` ([ADR 0039](/decisions/0039-report-object)): the saved query with how it is shown, the
object dashboards are made of. It was `charts` until migration `0007_reports.sql` (plan 1.6 package 1, task 1.6.1), which
renamed the table, its id sequence and its keys in place, so every row kept its id, and `dashboard_items.chart_id` to
`report_id`.

| Column | Type | Meaning |
|---|---|---|
| `id` | `serial`, primary key | Never issued twice, also across the rename |
| `name`, `description` | `text`, not null | Shown; the description is empty by default |
| `query` | `jsonb`, not null | For `json` a Cube query, stored as given; for `sql` `{"sql": "…"}` |
| `viz` | `jsonb`, not null | The visual configuration, `{"type": "table"}` by default. A Semantic SQL report is always shown as a table |
| `created_at`, `updated_at` | `timestamptz` | Creation; the last update |
| `query_kind` | `text`, not null, `CHECK` `json` or `sql`, default `json` | How the query is written. Saving and running `sql` need `cube.semantic-sql` (Developer) |
| `owner_sub` | `text`, or null | The subject of the person who created it (the admin's own under "view as"), without the issuer; null for a report from before 0007. An update leaves it. Recorded, not enforced: until task 1.6.3 every holder of `content.write` may change or delete every report. `GET` returns it to every holder of `content.read` |
| `version` | `int`, not null, default 1 | One more at every update, filing included. A counter only: nothing compares it, and no earlier version is kept |
| `folder_id` | `int`, or null | The folder the report is in; null at Home. A new report starts there ([Folders](#folders)) |

A `json` report runs through Cube's `load`, an `sql` one through `cubesql`, both as the signed-in person, so the access
policies apply to both. A dashboard's date range applies to its `json` tiles only.

## Folders

Reports and dashboards are filed in folders since task 1.6.2 (plan 1.6 package 2, [ADR 0040](/decisions/0040-folders)); the page
Home (`#/home`, `#/home/<id>`) shows one place at a time. **Folders carry no rights:** everyone sees every folder and what is in
it, and every holder of `content.write` can change them all, until task 1.6.3.

The table `folders` in `bi_app` (migration `0008_folders.sql`):

| Column | Type | Meaning |
|---|---|---|
| `id` | `serial`, primary key | |
| `name` | `text`, not null, `CHECK` not blank and at most 200 characters | A label: two folders may have the same one, also side by side |
| `parent_id` | `int`, or null, `CHECK` not its own `id`, foreign key to `folders` | The folder it is in; null at Home. Indexed |
| `owner_sub` | `text`, not null | The subject of the person who created it (the admin's own under "view as"). Recorded, not enforced |
| `created_at`, `updated_at` | `timestamptz` | Creation; the last change |

`reports.folder_id` and `dashboards.folder_id` are nullable, indexed foreign keys to it. All three foreign keys are
`ON DELETE RESTRICT`, so the database itself refuses to delete a folder that holds anything.

| Request | Answers |
|---|---|
| `GET /api/folders` | 200 with the folders at Home, each with its row and `children`, the same again (`[]` for none). By name at every level, see below |
| `POST /api/folders` with `name` and optionally `parent_id` (null or absent: at Home) | 201 with the row |
| `PUT /api/folders/:id` with `name`, `parent_id` or both | 200 with the row. What the body does not name stays; `parent_id` null moves it to Home |
| `DELETE /api/folders/:id` | 204, also when it is gone already; 409 `Folder is not empty` while a folder, report or dashboard is in it |
| `PUT /api/reports/:id`, `PUT /api/dashboards/:id` with exactly `folder_id` | 200 with the row. Of what a person saved it changes the place alone, also for a report in Semantic SQL without `cube.semantic-sql`. It counts as a change: `updated_at` moves (and a report's `version`), so the lists, newest change first, show it at the top |
| The same with the fields of a whole save | As before; `folder_id` moves it, null takes it out, and without it the place stays as stored |
| `POST /api/reports`, `POST /api/dashboards` with `folder_id` | 201 as without it: a `folder_id` in a create is ignored, whatever it holds, and the new report or dashboard is at Home |

**The order by name** is `lower(name)`, then `name`, then `id`. It takes no account of capitals ("apple", "Bob", "Zebra") and follows no
language: characters are compared one by one by their number in Unicode. So digits come before letters and as text ("10" before "9"),
and a letter with an accent after "z" ("Émile" after "Zebra").

| Refusal | When |
|---|---|
| 400 | A name that is no text, blank or over 200 characters, an id or a place that is no positive integer of the database's range (a place may be null), a key other than these two, nothing to change |
| 404 | The folder does not exist (`Not found`), or the place does not (`Referenced item not found`) |
| 409 | `A folder cannot be moved into itself or a folder inside it`; `Folders can be at most 10 levels deep` (a folder at Home is level 1, and a move counts the folders inside the moved one) |

Creating and changing folders happen one after the other (a table lock), so two opposite moves sent at once cannot make a circle.

## Databases

| Database | Role | Tables |
|---|---|---|
| `warehouse` | `cube_reader` (read-only) | Schema `sales`: `customers`, `products`, `orders`, `order_items` |
| `bi_app` | `bi_app` (owner) | `folders`, `reports` (`charts` until migration 0007), `dashboards`, `dashboard_items`, `query_log`, `sessions`, `signed_out_everywhere`, `audit_log`, `schema_migrations` |
| `keycloak` | `keycloak` (owner; created by `cubebi-db-setup`, not by the first-start script) | Keycloak's own tables, created and upgraded by Keycloak. No privilege for `PUBLIC`; `keycloak` has none on `bi_app` or `warehouse`. Backed up with `bi_app` (`backups/keycloak-…dump`, which holds the realms' signing keys and the client secret) and restored by the [runbook](/runbooks/backup-restore#restore-the-keycloak-database); during a restore the previous database is kept as `keycloak_saved_…` until the operator drops it |

**The read role `cubebi_ops`** ([ADR 0038](/decisions/0038-ops-read-role)) is for the scripts' and the runbook's reads of
`bi_app`: `CONNECT`, `USAGE` on schema `public` and `SELECT` on every table and sequence there, the later ones included
(`bi_app`'s default privileges). It has `LOGIN` and no other attribute, belongs to no role, owns nothing, and has no
password: it is reached only over the container's local socket (`docker exec cubebi-db psql -U cubebi_ops -d bi_app`) and
refused on the published port. `cubebi-db-setup` creates it and repeats its grants on every `up`. No script or runbook opens
`bi_app` as `cubebi_admin`: what writes there, or reads a set-aside schema, runs as `bi_app`. Two checks of `verify.sh`
hold both rules.

The `postgres` database also holds `cubebi_init_complete` (one row: `completed_at`, `seed_anchor`), written as
the last step of the first start and read by the health check.

The first-start script creates the roles and the databases and seeds `warehouse`; it leaves `bi_app` empty, owned by
`bi_app`. Every table in `bi_app` is created by the migrations below.

### Migrations

The schema of `bi_app` is created and changed only by numbered SQL files in `platform/migrations/`
([ADR 0020](/decisions/0020-versioned-migrations)), copied into the platform image as `/app/migrations`.

| Item | Value |
|---|---|
| Files | `NNNN_name.sql`: four digits, an underscore, lower-case letters, digits and underscores. `0001_baseline.sql` is the schema as it stood before migrations (every statement `IF NOT EXISTS`). An applied file is never edited; how to add one is in [How we work](/guide/workflow#adding-a-migration) |
| Runner | `platform/src/migrate.ts`, started by its entry file as `node dist/migrate-main.js` (which always runs it and exits with its status; `node dist/migrate.js` runs nothing and exits 2, saying to use the entry file) in the one-shot container `cubebi-migrate` (service `migrate`, the platform image, `restart: "no"`), after `cubebi-db` is healthy and before `cubebi-platform` starts. It runs again at every `docker compose up`; with nothing pending it changes nothing |
| Lock | Session-level advisory lock `pg_advisory_lock(109355813134953)` (`cubebi` in ASCII, `0x637562656269`), held for the whole run, so two runners never apply the same file |
| Transactions | One per file, together with its `schema_migrations` row. A failing file is rolled back and the runner exits 1. A file that ends the transaction itself (`COMMIT`, `ROLLBACK`) cannot be rolled back as a whole: the runner detects it, writes no row, exits 1 and says the file was **not** rolled back and `bi_app` must be checked by hand |
| Refusals (exit 1, nothing changed) | An applied file whose checksum or name changed; a version in the database that no file has (newer code migrated it); a file never applied that is numbered below the newest applied one; anything in the folder that is not a migration file; two files with one version; a file that is not valid UTF-8 |
| Output | One line per step on the container log (`docker logs cubebi-migrate`), never the URL or the password |

The table `schema_migrations` in `bi_app`, created by the runner and owned by `bi_app`:

| Column | Type | Meaning |
|---|---|---|
| `version` | `text`, primary key, four digits | The file's number, for example `0001` |
| `name` | `text` | The rest of the file name, for example `baseline` |
| `checksum` | `text` | SHA-256 of the file's bytes (not of its text, so a change of line endings counts) |
| `applied_at` | `timestamptz`, default `now()` | When it was applied |

`./scripts/verify.sh` checks that `cubebi-migrate` exited with code 0 and that the highest `version` in
`schema_migrations` equals the highest file in `/app/migrations` of `cubebi-platform`.

The shape of `schema_migrations` is written in the runner (`CREATE_TABLE` in `migrate.ts`), not in a migration
file, and is as frozen as an applied migration: a change to the table is a new migration file. A unit test pins the
SHA-256 of every applied file (`0001_baseline.sql`: `333b695f…f5d6`; `0002_sessions.sql`: `ad79a7a9…6cd7`; a file is added
once a deploy has applied it, so `0004_audit_log.sql` and `0005_session_issuer.sql` join after their deploys), and `.gitattributes` sets
`platform/migrations/*.sql -text`, so git never converts their line endings.

`./scripts/test-migrations.sh` (run in CI; set `TMPDIR` to the session's scratch folder when you run it) builds the
platform image as `cubebi-migtest-platform:local`, starts a throwaway Postgres `cubebi-migtest-db` from `db/init` on
its own internal network `cubebi-migtest-net` (`10.246.12.0/24`, a subnet of its own so it does not depend on Docker's
address pools), with made-up passwords, and checks: a fresh `bi_app` gets every table,
owned by `bi_app`; a file with invalid SQL leaves no trace; an edited applied file and an unknown higher version are
refused with nothing changed; two runners that wait for the lock at the same moment (a third session holds it until
`pg_locks` shows both waiting) apply each file once; a file with `COMMIT` is reported as not rolled back, and what it
really left (its tables, no row) is checked; `node dist/migrate.js` started directly exits 2 and says to use the entry
file, which still runs the runner; and the real `0002_sessions.sql`, `0003_sign_out_everywhere.sql` and
`0004_audit_log.sql` on a `bi_app` at `0001`, then `0005_session_issuer.sql` on that `bi_app` at `0004` holding session
rows (it applies, leaves no row, adds `issuer` with no default and refuses a row without one), then
`0006_view_as.sql` on a `bi_app` at `0005` holding session and audit rows (it applies, keeps both, adds `view_as` last
with its check refusing a value that is not a JSON object, and its action check accepts `view-as.start` and
`view-as.stop` and still refuses an unknown action), with every statement of
the session store run with the issuer (and, with two rows of one user under two issuers, `load`, `claimCheck`,
`recordCheck`, `touch`, `deleteForPlainSignOut` and `deleteByUser` under one issuer return and change only its row), the 29/31-minute idle boundaries, cut-off upsert/read, plain
sign-out's delete (the current row and same-`sid` rows at or before the cut-off go; another `sid`, a null `sid`, a
same-`sid` row after the cut-off and another user's row stay), the callback/sign-out advisory-lock race (see [Sessions](#sessions)), and
the view-as statements (the conditional start and stop, the held read, `recordCheck` keeping a context for an admin
and clearing it otherwise, reporting only a change it made, also when a start commits while the check waits for the
row's lock, and the deletes and the purge returning each deleted row's person and whether it held a context); and
the audit log ([Audit log](#audit-log)): its columns, `CHECK` constraints, indexes, trigger and function, the writer's one
statement (read from the built module) as `bi_app`, the `CHECK`s refusing an action, outcome or object type outside their
lists, `UPDATE`, `DELETE` and `TRUNCATE` as `bi_app` (the table's owner), with and without `WHERE false`, each failing with
the trigger's text and changing nothing, and the runbook's `ALTER SCHEMA … RENAME` and `DROP SCHEMA … CASCADE` and a
`DROP TABLE` not stopped by it; and `0007_reports.sql` on a `bi_app` at `0006` holding charts, tiles and `chart.*` records (the
content and the records are kept, the names are the new ones, the next id is above a deleted one, the checks take `report.*` and
`chart.*` and refuse what is unknown); and `0008_folders.sql` on a `bi_app` at `0007` holding content and records (it alone runs, both are
kept, everything is at Home, the foreign keys and the checks refuse what they must, a second run does nothing), with the
statements of a move read from the built module: two opposite moves that wait behind a third session's lock end as one
made and one refused, and the same two without the lock statement make the circle, so the case can fail; and the file run while a
transaction adds a tile, as the platform before it does during a deploy: both end, and without the file's `LOCK TABLE` statement one of
the two ends with `deadlock detected`. It refuses to start (exit 2) if any `cubebi-migtest…` object exists, and
removes everything it made. Exit 0 when every check passed, 1 otherwise. The backup and restore runbook is tested by
`test-restore-runbook.sh` ([below](#restore-runbook-test)).

### Sessions

The table `sessions` in `bi_app` (migration `0002_sessions.sql`, plan 1.3 package 1,
[ADR 0025](/decisions/0025-sign-in-and-sessions); `0005_session_issuer.sql`, plan 1.4 package 4,
[ADR 0035](/decisions/0035-identity-provider-settings); `0006_view_as.sql`, plan 1.4 package 8,
[ADR 0036](/decisions/0036-view-as)), owned by `bi_app`, one row per signed-in browser, created by the callback of a
sign-in ([Sign-in](#sign-in)).

| Column | Type | Meaning |
|---|---|---|
| `id_hash` | `bytea`, primary key, 32 bytes | SHA-256 of the cookie's value (the value itself is never stored) |
| `user_sub` | `text`, not empty | The user's `sub` from realm `cubebi`: the identity (indexed) |
| `idp_sid` | `text`, may be null | Keycloak's session id (`sid`), for diagnosis and same-browser replacement deletion. Required and non-blank for every new callback session; null remains only for legacy rows, which can still refresh and be deleted by current `id_hash` |
| `username`, `display_name`, `email` | `text` | Shown only, never used for a decision |
| `claims` | `jsonb` | Groups, roles and country from the latest ID token; groups and country after the claim rules of task 1.4.1 (see "Cube endpoints forwarded by the proxy") |
| `csrf_token` | `text` | The session's CSRF token: 43 base64url characters (32 random bytes) |
| `refresh_enc` | `bytea` | The refresh token, sealed: version byte 1, a 96-bit nonce, AES-256-GCM ciphertext and tag; `id_hash` is the associated data |
| `auth_time` | `timestamptz` | When the password was given (from the ID token, whole seconds) |
| `created_at`, `last_seen_at` | `timestamptz` | Creation; the last request (written at most once a minute) |
| `validated_at` | `timestamptz` | The last successful check with Keycloak |
| `next_check_at` | `timestamptz` | No check is started before this (a claim moves it 10 seconds ahead) |
| `expires_at` | `timestamptz` | `least(created_at, auth_time) + 10 hours` (indexed) |
| `issuer` | `text`, not null, no default | The configured issuer the session was made under (`CUBEBI_OIDC_ISSUER` or its default). Migration 0005 deleted every session that existed (a frozen migration cannot know an install's issuer), so everyone signed in once more; it cannot be rolled back by redeploying an earlier commit, whose platform cannot write the table |
| `view_as` | `jsonb`, may be null, no default, `CHECK` a JSON object | The session's view-as context (`{ role, groups, country }`, [View as](#view-as)), null for none. Set and cleared only by the view-as routes, each in one transaction with its audit record; cleared by a session check whose real role is no longer admin; read only through the platform's validator, and applied only while the real role is admin. Migration 0006 added it to the rows that existed, as null |

| Item | Value |
|---|---|
| States (`load`, in SQL with `now()`) | **fresh**: `validated_at` at most 60 seconds old, served; **due**: 60 to 70 seconds, served and a check claimed; **overdue**: older, never served before a check succeeds; **none**: no row, `expires_at` passed, or `last_seen_at` not later than 30 minutes ago |
| Statements (`platform/src/sessionStore.ts`, `SESSION_SQL`; since task 1.4.6 also the view-as start, stop and held read, and the deletes and the purge return each deleted row's person and whether it held a context) | create (returning `expires_at` and the cookie's `Max-Age`, whole seconds from `now()`), load, touch (at most once a minute), claim a check (one `UPDATE … WHERE next_check_at <= now() AND validated_at <= now() - interval '60 seconds' … RETURNING refresh_enc`: one winner, no lock held while Keycloak is asked), record a check (the new sealed refresh token, the claims and the names), delete one, delete a plain sign-out's current/same-sid pre-cut-off rows while returning sealed
tokens, delete a user's while returning sealed tokens, purge expired or idle, read/upsert the latest sign-out cut-off, and the user's lock (`pg_advisory_xact_lock(<"sess">, hashtext(sub))`, held by the transactions that create a session, sign out this browser or sign out everywhere). Each is one statement; every comparison with the time is made with `now()` |
| The issuer in the statements | Every statement that reads or changes rows for use takes the configured issuer as its last parameter: `load`, `touch`, `claimCheck`, `recordCheck`, `deleteForPlainSignOut` and `deleteByUser`, so a session made under one issuer is never loaded, checked or handed back for revocation under another, and a refresh token is only ever sent to the provider it came from. `create` writes it. `deleteOne` (one row by its exact `id_hash`) and the purge take none. **One database belongs to one issuer**: `sub` is unique per issuer only, and `audit_log` and `signed_out_everywhere` carry no issuer, so changing an install's issuer is a new install as far as people's identities go |
| Housekeeping | The platform purges expired or 30-minute-idle rows when it starts and then every 10 minutes; a failure is logged as `session purge failed: <code>` (the error's code, never its message) |
| Sealing (`platform/src/seal.ts`) | HKDF-SHA256 from `CUBEBI_SESSION_KEY`, one `info` label per use (`cubebi seal v1: refresh token`, `… sign-in cookie`, `… signed-out marker`); AES-256-GCM, a random 96-bit nonce per value, version byte 1, associated data (the row's `id_hash`, or a cookie's name). A wrong key, purpose or associated data, a changed byte, another version or a cut value does not open |
| Cookie (`platform/src/cookies.ts`) | `<prefix>_session` (`cubebi_session` by default, `CUBEBI_COOKIE_PREFIX`) `=<43 base64url characters>; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=<seconds to expires_at>`, no `Domain`. Parsed by hand: two `cubebi_session` cookies, or a value of any other shape, mean no session (so a second one with another path, or one marked `Partitioned`, set by another local user's listener on `127.0.0.1`, locks the owner out until the browser's cookies for `127.0.0.1` are deleted, which also signs out of Keycloak and every other app on that address, or until the planted cookie expires; task 6.1.5's `__Host-` prefix closes the other-path route only: [ADR 0025](/decisions/0025-sign-in-and-sessions#consequences), point 3 of the shared-loopback risk) |
| CSRF (`platform/src/csrf.ts`) | Every method but `GET`, `HEAD`, `OPTIONS` needs `X-CSRF-Token` equal to the session's token (constant time), `Origin` equal to `CUBEBI_PUBLIC_URL`, and `Sec-Fetch-Site`, when sent, `same-origin`; otherwise `403 {"error":"Request refused"}`. Mounted on `POST /api/auth/logout` (package 2); package 4 mounts it everywhere |
| Backups and restores | The backup block dumps `bi_app` with `--exclude-table-data=public.sessions` (the table, never a row); the restore block empties `sessions` after the dump is restored and before the stack starts, and the put-back block in its transaction ([runbook](/runbooks/backup-restore)) |
| `verify.sh` | The table's owner and exact columns; its only text or JSON columns are the nine above (with `issuer` and `view_as`), no row holds a JWT-shaped value in them (a view-as name of that shape is refused by the platform, so a hit there is a row changed by hand or a fault), and every `refresh_enc` starts with version byte 1 (only names and a count are read out). It also fails if any row is more than 15 minutes past absolute expiry or 45 minutes idle (the 30-minute limit plus the 10-minute purge interval and a five-minute margin); startup purge keeps a just-deployed stack from failing |

### Sign-out cut-offs

The table `signed_out_everywhere` (migration `0003_sign_out_everywhere.sql`), owned by `bi_app`, has `user_sub text` as
its primary key and `at timestamptz NOT NULL`. Every sign-out upserts `at = now()` under the same per-user advisory lock
as the callback, plain sign-out included (accepted by the owner on 2026-12-10, G2 pass 3 S1; the name is the plan's and
was kept). So the cut-off is per user: after a plain sign-out in one browser, the sessions of the person's other browsers
stay valid, but a sign-in there whose `auth_time` is not later than the cut-off (a Keycloak session from before it) is
answered with one `prompt=login` retry, and the person types the password again. Plain sign-out deletes its current row and same-non-null-`sid` replacements at or before the cut-off;
other browsers' different `sid` rows survive. New callbacks require a non-empty, non-blank `sid`, so no new null-sid
replacement can bypass the predicate; a legacy null-sid row is still deleted by its current `id_hash`. Sign-out everywhere
deletes all of the user's sessions in that transaction. The callback reads the cut-off and inserts the new
session under that lock; it strictly requires the ID token's whole-second `auth_time` to be later, with no clock tolerance,
using the later of this cut-off and the browser's signed-out marker. A refusal gets one `prompt=login` retry, then
`#/sign-in?error=failed`. `verify.sh` checks the table's owner and exact columns.

### Audit log

The table `audit_log` (migration `0004_audit_log.sql`, plan 1.7 package 1, task 1.7.1,
[ADR 0032](/decisions/0032-audit-log)), owned by `bi_app`: CubeBI's own audit trail of what happens in CubeBI (governed
queries are audited by DataMesh, O15). One row per event with a known person. Kept forever (owner decision D-1.7-a) and
append-only.

| Column | Type | Meaning |
|---|---|---|
| `id` | `bigint`, identity (always), primary key | Order of writing |
| `at` | `timestamptz`, default `now()` (indexed) | When (the transaction's time) |
| `actor_sub` | `text` | The person's subject, as the session stores it (indexed with `at`) |
| `actor_name` | `text` | The username at the time, cut to 255 characters (empty when the token had none); never a display name or an e-mail claim (an identity provider whose usernames are e-mail addresses stores those as usernames) |
| `action` | `text`, `CHECK` | One of the actions below (the check of `0008_folders.sql`: 0006, 0007 and 0008 each replaced the one before, to add their actions) |
| `outcome` | `text`, `CHECK` `ok`, `refused`, `failed` | Fixed per action |
| `object_type` | `text`, `CHECK` `chart`, `report`, `folder`, `dashboard`, `dashboard_item`, `route`, or null | Fixed per action |
| `object_id` | `text`, or null | A numeric id; for a refusal the name of the permission table entry (`POST /api/reports`, `cube sql`), never the raw path |
| `detail` | `jsonb`, default `{}` | Only the keys of the action, each a fixed code or a number; for `view-as.start`, the context's names of the fixed form (task 1.4.6, the one detail taken from a request body) |

| Action | Outcome, object | `detail` | Written |
|---|---|---|---|
| `sign-in` | ok, none | none | In the session store's sign-in transaction (`createExclusive`): a sign-in that cannot be recorded fails, as when the store fails |
| `sign-in-failed` | failed, none | `reason`: `no_sid`, `no_refresh_token`, `auth_time` (after the one retry) or `store` | After the answer, only on those four failures after the code was redeemed, with the redeemed subject. The earlier failures (no state, no cookie, two cookies, an unreadable or other state, expired, denied, the redeem's own errors, `no_id_token`) stay in the auth log only: no person is known for them, and anyone can cause them |
| `sign-out`, `sign-out-everywhere` | ok, none | none | After their transactions have committed |
| `session-ended` | ok, none | `reason`: `invalid_grant`, `sub_changed`, `no_id_token`, `unreadable` | After a session check has deleted the row |
| `report.create`, `report.update` | ok, `report` | none | In the change's transaction |
| `report.delete` | ok, `report` | `cascaded_items`: the tiles the delete removed | In the change's transaction |
| `folder.create`, `folder.update`, `folder.delete` | ok, `folder` | none. A move and a rename are both `folder.update` | In the change's transaction. Filing a report or dashboard is `report.update` or `dashboard.update` |
| `chart.create`, `chart.update`, `chart.delete` | ok, `chart` | as the report's | History: reports were charts until migration `0007_reports.sql`. The records are kept and can be searched; none is written any more |
| `dashboard.create`, `dashboard.update` | ok, `dashboard` | none | In the change's transaction |
| `dashboard.delete` | ok, `dashboard` | `cascaded_items` | In the change's transaction |
| `dashboard.item.add`, `dashboard.item.update`, `dashboard.item.remove` | ok, `dashboard_item` | `dashboard_id` | In the change's transaction |
| `dashboard.order` | ok, `dashboard` | `dashboard_id` | In the change's transaction |
| `view-as.start` | ok, none | `role` (one of the four), `groups` (0 to 20 names, sorted), `country` (a name or null): the context ([View as](#view-as)) | In the start's transaction: no context without its record |
| `view-as.stop` | ok, none | `reason`: `stopped` (the admin, in the stop's transaction), `role-lost` (a session check whose real role is no longer admin), `signed-out`, `session-ended` (a session check ended the session), `expired` (the purge, with its time) or `replaced` (a sign-in that deleted the row whose cookie came with it, in its transaction, for the deleted row's person) | Each only when the statement reports that it removed a context; all but `stopped` and `replaced` after the fact |
| `refused` | refused, `route` | `role`: the role the request was decided with (the effective role, or a view-as context's) | After a 403 by role has been sent, by the permission gate or the Cube proxy; at most once per session and table entry within 60 seconds of that pair's last record (an in-process map of at most 10,000 pairs, the oldest dropped when full) |

| Item | Value |
|---|---|
| Writer | `platform/src/audit.ts`. `auditRecord()` builds a record and checks every field against the lists above (the subject a non-empty string; the username a string; the object id a positive integer, or a table entry's name; `detail` a plain object with exactly the action's keys); anything else is refused. `writeAudit()` inserts only records `auditRecord()` built, with the caller's client (its transaction). Its one statement is an `INSERT`; nothing in the platform updates or deletes an audit row |
| Blocking | A content change and its record commit together or not at all: a failed audit insert, or one that stores no row without an error (`not_stored`: a rule that does `INSTEAD NOTHING`, a `BEFORE INSERT` row trigger that returns null), rolls the change back, and the route answers `500 {"error":"Internal error"}`; a change that changes nothing (an update or delete of something that does not exist) writes no record, and its answer is unchanged (`404`, or `204` for a delete). A sign-out, a sign-out everywhere, a session ended by a check, a failed sign-in and a refusal are written after the fact: never blocking, and their answers are the same whether or not the record could be written |
| Log line | A failed after-the-fact write is logged as `audit write failed: <code>` (a database error code, `record_refused`, or `not_stored` when the insert stored no row without an error), never the error's message; a failed write inside a transaction carries its code only (`AuditWriteFailed`) |
| Unauthenticated requests | Never write a record (no person is known): a callback that fails before the code is redeemed, a request without a session (401), and an unmatched path (404) write nothing, so `verify.sh` writes no audit record |
| Append-only | The statement-level trigger `audit_log_append_only` runs `public.audit_log_append_only()` `BEFORE UPDATE OR DELETE OR TRUNCATE` and raises `audit_log is append-only`. It does not stop `DROP TABLE`, `DROP SCHEMA … CASCADE` or `ALTER SCHEMA … RENAME` (the restore runbook's moves), and `bi_app`, the table's owner, could disable, drop or replace it: `verify.sh` checks for each on every run ([ADR 0032](/decisions/0032-audit-log)), reading the catalogue with a search path of `pg_catalog` only (`PGOPTIONS`; no line, so all four checks fail, when that path is not in force), so it resolves no function or operator of `public`, where `bi_app` can create them. It sees the catalogue at the moment it runs: a change undone between two runs is not found |
| Writes that bypass it | SQL written straight into `bi_app` (`scripts/seed-demo.sh`, a restore, `psql` by hand) leaves no record. A restore puts the log back to the backup's time ([runbook](/runbooks/backup-restore)) |
| Changes made in Keycloak | Not in `audit_log`: CubeBI does not see role, group or attribute changes made in Keycloak's admin console. Since task 1.7.3 Keycloak's own admin events record them in realm `cubebi` (the operation, the resource path with the ids changed, the time, the administrator's user id, client and IP address, for a group-membership change the user's username and e-mail, D-1.7-k, and for a user disabled or enabled the flag's old and new value, D-1.7-l; not which role or attribute value), a second store outside the rules above: it holds an IP address and, in group-membership events, an e-mail address, the master administrator can clear it or turn it off, and it lives in the `keycloak` database ([ADR 0032](/decisions/0032-audit-log); the rest stays open under task 1.8.9) |
| Backups | In every backup of `bi_app`, rows included; `scripts/test-restore-runbook.sh` checks that a restore of a backup leaves exactly the dump's rows, by their count and the hash of the rows ordered by `id` (only the count and the hash are printed). So that the dump's rows and those from before differ, it writes made-up rows (`actor_sub` and `actor_name` `apitest-restore-<case>-dump` and `-before`) through `psql` in `<prefix>-db`; it can never remove them, so a stack it ran on keeps those not dropped with a set-aside schema ([Restore runbook test](#restore-runbook-test)) |
| `verify.sh` | Four checks of the catalogue (never of the rows, so they hold on an empty table): `audit_log` is owned by `bi_app` with exactly the columns above (type, `NOT NULL`, default, identity); it carries exactly the three `CHECK` constraints, no other; the trigger `audit_log_append_only` is enabled (`O`), `BEFORE`, per statement, for exactly `UPDATE`, `DELETE` and `TRUNCATE`, with no column list and no `WHEN` condition, and calls `public.audit_log_append_only()`, and it is the table's only trigger and the table has no rule (`pg_rewrite`); that function is `plpgsql`, returns `trigger`, and its source (`pg_proc.prosrc`) has the SHA-256 written in `verify.sh` (`83a10454…5148`). `verify.sh --self-test` fails each on a canned change (a disabled trigger, a missing event, a row-level trigger, a second trigger, a rule, another owner, a missing column, a replaced function body, a `WHEN` condition, an extra `CHECK`, and others) and compares the pinned hash with the migration of its tree. The catalogue is read as six lines, one per key, and no catalogue string is printed as it is: the trigger's function is compared in SQL (its `tgfoid` against `to_regprocedure('public.audit_log_append_only()')`) and printed as a fixed word, and every control character (CR and LF among them) of every value becomes `?`; a readout that is not exactly the six keys, once each, in order, fails all four (G1 pass 2 S1: a function name with a line feed could otherwise add or forge a line). The self-test also fails all four on a stray line after the trigger line, a second `others` line before the real one, and a missing, repeated or out-of-order line |
| Who reads it | Admins, through `GET /api/audit-log` (below) and the page [Audit log](/guide/audit-log). Developers read one thing of it: the `username` of `GET /api/query-log` |

#### The search

`GET /api/audit-log` (task 1.7.2, `platform/src/routes/auditLog.ts`; permission `admin`). It only reads, and writes no
record. Every parameter is optional; the filters given must all hold.

| Parameter | Rule |
|---|---|
| `actor_sub` | The subject, exactly; 1 to 255 characters |
| `actor_name` | A part of the username, whatever its case; 1 to 255 characters, each taken literally (`%`, `_` and `\` too) |
| `action`, `outcome` | One of the values of the tables above |
| `from`, `to` | `YYYY-MM-DDTHH:MM`, with seconds and milliseconds or without (`:SS`, `:SS.fff`), and always a zone: `Z` or an offset such as `+05:30` (the `+` sent as `%2B`). `from` is in the window, `to` is not; `from` must not be after `to` |
| `limit` | A whole number, 100 when left out; under 1 is 1, over 200 is 200 |

The answer is `{ "rows": […], "truncated": … }`, with `Cache-Control: no-store`: the newest rows first (by `at`, then
`id`), each with the nine columns above (`id` as a string), and `truncated` `true` when more rows match than the limit let
through. A value that fails its rule, or a parameter given twice, is `400 {"error":"Bad request"}` before the database is
asked; an unknown parameter is ignored. There is no next page: narrow the window.
The search by name reads the whole table (only `at` and `actor_sub` with `at` are indexed).

## Cube configuration hooks in `cube/cube.js`

| Hook | What it does |
|---|---|
| `contextToGroups` | Returns `securityContext.cubeCloud.groups` when it is a list (else no group), so `group:` access policies can match |
| `contextToApiScopes` | The API scopes of each request, from the token's `cubebi.role` alone (task 1.4.5, [ADR 0034](/decisions/0034-api-scopes-per-role); table below). Stands between the marker comments `api-scopes: begin` and `api-scopes: end`, the only place in `cube/` that names the claim (`tests/cube/api-scopes-hook.test.mjs` fails on `cubebi` anywhere else in `cube/cube.js` or under `cube/model/`). Never throws, returns a new list on every call, and never takes a scope from the default list Cube hands it |
| `queryRewrite` | Runs after the access policies (task 1.4.2, G1 fix round; D-1.4-b, [ADR 0030](/decisions/0030-access-policies)). Refuses a query that holds a member expression whose source is a member the query masks (a `PatchMeasure` over it, which cubesql sends for `AVG`, `MIN` or `MAX` of a measure, or a template naming it as `${view.member}`), a query that names no member of a view (`SELECT COUNT(*) FROM sales`), and a query whose join condition (`subqueryJoins[].on`, cubesql's join of a view to a grouped subquery) names a member the query does not also name outside the condition (G1 pass 2, D-1.4-e: Cube collects no member from a join condition, so a masked one would not be masked there). Every other query comes back unchanged, so an ordinary query keeps its masked nulls. Fail closed: a query whose members it cannot read (a join without a condition, or one that is not a member expression, among them) is refused too. The refusal names no member or value; its four texts are in [ADR 0030](/decisions/0030-access-policies) |
| `logger` | Builds one query-log record per request and posts it to the platform service in batches (details below). Also writes warnings and errors to the container log, without `securityContext` or `token` |
| *(no `checkAuth`)* | Deliberately absent: a custom one replaces Cube's JWT verification ([ADR 0004](/decisions/0004-server-side-cube-proxy)) |

### Cube's API scopes per role

Task 1.4.5 ([ADR 0034](/decisions/0034-api-scopes-per-role); owner decisions D-1.4-k and D-1.4-l). Cube asks
`contextToApiScopes` for the scopes of every request on every scope check, with no cache; a route whose scope the
request lacks answers `403 {"error":"API scope is missing: <scope>"}` (the body may also carry a request id in
development mode or for a playground token, neither of which CubeBI uses). The token refusals stay Cube's own:
`403 {"error":"Authorization header isn't set"}` without a token, `403 {"error":"Invalid token"}` for one that is not a
JWT, is signed with another secret or has expired.

| `cubebi.role` in the token | Scopes | Routes that opens in Cube |
|---|---|---|
| `viewer`, `explorer` | `meta`, `data` | `load`, `meta` (both forms), `cubesql` for plain statements only, `cubesql/params`, `dry-run`, `graphql-to-json`, `pre-aggregations/can-use` |
| `developer`, `admin` | `meta`, `data`, `sql` | also `sql`, `convert-query`, `sql-filters`, and the `cubesql` statements Cube pushes down |
| anything else: no `cubebi` claim, a claim that is not an object, a role that is not exactly one of the four strings | none | every scoped route refused |

`graphql` and `jobs` are given to no role (the platform forwards no route of theirs). The cancel route
(`DELETE running-query/:id`) asserts no scope. Scopes cannot separate routes that share one: a plain `cubesql`
statement, `cubesql/params` and `dry-run` share `data` with `load`, and `meta?extended`, `graphql-to-json` and
`pre-aggregations/can-use` share `meta` with plain `meta`; for those the line between roles stays the platform's gate
(above). The route and scope table is read from Cube 1.8.35's code, not a documented contract of Cube: a Cube upgrade
re-checks it (item 11 of "What must never change" in the [security page](/guide/security)).

### Access policies of the views

Defined in `cube/model/views/sales.yml` and `orders_overview.yml` (task 1.4.2, [ADR 0030](/decisions/0030-access-policies)),
with one hook beside them: `queryRewrite` in `cube/cube.js` (above) refuses what the policies alone let through. They
read the token's `cubeCloud.groups` (through `contextToGroups` and, in each policy's `conditions`, directly) and
`cubeCloud.userAttributes.country`:

| Identity (from the token) | Rows of `sales` and `orders_overview` | `sales.cost`, `gross_profit`, `gross_margin` |
|---|---|---|
| a country, not in `finance` | `country` equals the person's | masked (null) |
| a country and `finance` | `country` equals the person's | true values |
| `all-countries`, not in `finance` | every row | masked |
| `all-countries` and `finance` | every row | true values |
| no country (or no usable claims: no `cubeCloud`, a groups claim that is not a list or none) and not `all-countries` | none (a row filter that holds for no row; an empty answer, not an error) | masked |

Filtering on a masked measure gives no rows; ordering by it, ascending or descending, gives the same rows in the same
order with the measure null; a query of the masked measures alone gives one null row per row of the pre-aggregation in
the person's own scope (up to the limit), or an error. Through cubesql, `AVG`, `MIN` or `MAX` of a masked measure
(sent to Cube as a patched measure, which Cube 1.8.35 would render unmasked) and a statement that names no member
(`SUM(1)`, `COUNT(1)` or `COUNT(*)` on `sales`, which Cube would run with no row filter) are refused by `queryRewrite`;
on `orders_overview` the same statements read its measure `count` and give the person's own count, and `SELECT 1 FROM`
a view is answered by cubesql alone with constant rows, reading no data;
`COUNT(DISTINCT …)` and `SUM(…) FILTER (…)` of a measure are refused by cubesql itself. A join of `sales` to a
grouped subquery with `cost` in the condition gives a refusal, never rows, to a person without `finance`: cubesql
1.8.35 refuses it itself or keeps `cost` out of the join and reads it through an expression, which `queryRewrite`
refuses as masked. `queryRewrite` also refuses, for everyone, a join condition that names a member the query names
nowhere else (among its members and filters, which hold the row filter of the person's policy: Cube adds it before the
hook runs). cubesql 1.8.35 sends such a condition for a join to a grouped subquery whose key is named only in `ON`, so
these statements are refused today: a join keyed on `channel` (`SELECT MEASURE(s.revenue) AS r FROM sales s JOIN
(SELECT channel, MEASURE(count) AS n FROM orders_overview GROUP BY 1) t ON s.channel = t.channel`, inner or left), for
everyone; and the same join keyed on `country`, for a person in `all-countries` (with or without `finance`), whose
policy has no row filter naming `country`. A person limited to a country, or with no country, is answered that join on
`country` within their own scope (their country's revenue, or a null row). Naming the key in the query's own `SELECT`
(with `GROUP BY`) lets the join pass for everyone: `SELECT s.country, MEASURE(s.revenue) AS r FROM sales s JOIN (SELECT
country, MEASURE(count) AS n FROM orders_overview GROUP BY 1) t ON s.country = t.country GROUP BY 1` is answered with
the person's own revenue per country (no rows without a country). A query naming a cube instead
of a view is refused (the cubes are `public: false`). `verify.sh` checks all of it (the refusals for the identities
with a country and without `finance`, and for the one without a country, each by its refusal text: any other error
fails; and the joins), that `finance` still gets the true `MIN`, `MAX` and `AVG`, that a join on `country` answers
the person's own revenue, that the running `queryRewrite` in `<prefix>-cube` refuses a join condition naming a member
the query names nowhere else, and that every view `meta` lists gives no rows to a token with no group and no country (rule 6 of the
plan). The authorisation test matrix ([API tests](#api-tests), kind g) pins the join refusals and answers above per
identity, through cubesql.

### Query-log events

The hook keeps the generated SQL from `Load Request SQL` and writes a record when a request reaches a final event:
`Load Request Success`, or one of the error events `UserError`, `User Error`, `Cube SQL Error`,
`Orchestrator error`, `Internal Server Error` and `Forbidden` (event names as emitted by Cube 1.8.35; they are not
a documented contract, and `scripts/verify.sh` checks that failing REST and SQL requests, which it sends to Cube from
inside `<prefix>-platform`, are recorded once each, with `user_sub` `cubebi-verify`; it reads the rows through `psql`). Records are
keyed by request id, so a request yields one row; if Cube reports a success and then an error for the same
request, the error is kept. Batches go out every 2 seconds or at 50 records. If the receiver cannot be reached or
answers with a non-2xx status, the batch is dropped and the hook writes `Query log records dropped` to the
`cubebi-cube` container log (at most once a minute).

What a record keeps is bounded, because any caller can put text into a query (and through it into the generated
SQL and the error). Each field is measured as the bytes of UTF-8 of its JSON text, as it goes into the batch:

| Field | At most | Beyond that |
|---|---|---|
| `query` | 8192 bytes, and 100 levels of nesting | a placeholder takes its place (below) |
| `sql` | 4096 bytes | cut, and ends with ` [truncated]` |
| `error` | 2048 bytes | the same (before this bound, the first 4000 characters were kept) |
| `request_id`, `user_sub` | 256 bytes each | the same |
| `event`, `db_type` | 128 bytes each | the same |
| `api_type` | 64 bytes | the same |

**The placeholder.** A query is left out of its record, and a placeholder object stored in its place, when it is
nested more than 100 levels (objects and arrays, the query itself counting as one; far below the depth at which Node's
`JSON.stringify` gives up, about 3,837 levels in the receiver's Node 22 and about 4,000 in Cube's Node 24), when
`JSON.stringify` cannot write it (a circular value, a `BigInt`, a getter or `toJSON` that throws), or when its JSON
text is over 8192 bytes:

```json
{ "omitted": true, "reason": "too large", "bytes": 10079, "limit_bytes": 8192, "summary": { … } }
{ "omitted": true, "reason": "too deep", "depth_limit": 100, "summary": { … } }
{ "omitted": true, "reason": "not serialisable", "summary": { … } }
```

The depth is checked first, without recursion, so a query nested thousands of levels is "too deep", not "not
serialisable"; it is checked again on the serialised copy, since a `toJSON` method can return something deeper. The
`summary` says what was asked, never a filter value:

| Key | What it holds |
|---|---|
| `measures`, `dimensions`, `segments` | the member names |
| `timeDimensions` | `dimension`, and `granularity` and `dateRange` (a string or a pair) where they are short strings; a longer one is left out |
| `filters` | `member` (or the older `dimension`) and `operator` of each filter, following nested `and`/`or` up to 8 levels and looking at no more than 1000 entries; never `values` |
| `limit` | a number, or a short string |
| `order` | the member names (of an object or of `[member, direction]` pairs) |
| `sql` | for a SQL request over REST (`cubesql`; Cube passes `{"sql": "<statement>"}`), a prefix of the statement. It can hold literal values the caller wrote into the SQL |
| `queries` | for a multi-query request (an array), the summary of each of the first queries |
| `more` | for a list that was capped, how many entries were left out (for example `{"measures": 20}`) |
| `truncated` | `true` when anything was cut or left out |

Each list keeps at most 10 entries, each name at most 128 bytes and each short string at most 64 bytes (cut text ends
with ` [truncated]`), and the SQL prefix at most 2048 bytes. The whole placeholder is at most 4096 bytes of JSON; when
it would be larger, the caps shrink (5 entries, 64-byte names, 1024 bytes of SQL; then 2, 32 and 256) until it fits.
Lone surrogates and NUL in a name become U+FFFD, since Postgres `jsonb` refuses them and would refuse the record. The
summary reads only strings and numbers (never `String()` of an object); if building it throws (a getter or a `Proxy`
that throws), the placeholder is stored without it. A query that is still serialisable in full but shaped like a
placeholder (a top-level `omitted` key, whatever its value) is stored inside a wrapper,
`{"omitted": false, "reason": "shaped like a placeholder", "query": <the query>}`, so a stored query whose top-level
`omitted` is `true` is always one the hook made. The wrapper counts against the 8192 bytes.

With every field at its bound a record is under 16 KB of JSON, so a full batch of 50 stays under 800 KB (measured:
758,713 bytes in the worst case, with every query in full at 8192 bytes; with every query a placeholder at its largest,
524,613 bytes), well below the receiver's 1 MB body limit. Nothing the hook or its timer does can throw: the query is
checked and serialised inside a `try` when the record is made, and each record is serialised on its own when the batch
is sent. When a flush replaced a query or dropped a record, the hook writes one line `Query log records bounded` to the
`cubebi-cube` log with the counts (`queriesOmittedTooLarge`, `queriesOmittedTooDeep`,
`queriesOmittedNotSerialisable`, `recordsDroppedNotSerialisable`), never a record's content.

**The container-log line.** For warnings and errors (and every event at `info` or `trace`) the hook writes the event's
parameters to the `cubebi-cube` log as one JSON line, without `securityContext` and `token`. The query in that line is
the one the record keeps: in full up to the bounds above, else the placeholder with its summary. A line over 16384
bytes, or one whose other parameters cannot be serialised, is replaced by a short line with the event, `requestId`
and `error` (cut to 256 and 2048 bytes) and `logLine` saying why (`other fields omitted: over 16384 bytes`, or
`other fields omitted: not serialisable`); the first also keeps the bounded query, the second does not.

The receiver (`POST /internal/query-log`, at most 500 records a batch) builds each record's values on its own and
stores the batch with one insert. A record whose values cannot be built (`null`, or a `query` the receiver's
`JSON.stringify` cannot write; since the hook's depth bound of 100 levels, the hook no longer sends one, but a holder
of the internal token could) is skipped. If Postgres refuses a record because of its values (SQLSTATE class 22 or 23; for
example a query whose member name holds a NUL escape, which `jsonb` cannot store, and which any caller can send), it
inserts the records one by one and skips each refused one. The rest of the batch is stored either way. It then
answers 204, also when every record was skipped, and writes one line `Query log records skipped` with the counts and
the codes (the SQLSTATE codes, and `unbuildable` for a record whose values could not be built) to the
`cubebi-platform` log, never a record's content. A record that is a number or a boolean is stored as a row of
defaults; one that is a string or an array is refused by Postgres (its `at` becomes the text of a method, SQLSTATE
22007) and skipped. The batch is answered 500, and so dropped by the hook, when the database fails for another
reason (for example no connection); it is answered 413 and dropped if its body is over 1 MB, which the hook's bounds
prevent.
