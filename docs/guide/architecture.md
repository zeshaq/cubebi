# Architecture

```
browser ──► cubebi-proxy  (Caddy, plain HTTP on 127.0.0.1:18450; Host allow-list, security headers)
              ├─ React app (built files): the app's pages
              ├─ /internal/*  404, never forwarded
              ├─ /auth/*  path guard, then only realm cubebi's auth/logout/login-actions and login/common resources ──► cubebi-keycloak (:8080, no published port)
              │             (token, certs, userinfo and realm master are not forwarded; the platform reaches them inside cubebi-net)
              │             └─ its own database "keycloak" in cubebi-db
              ├─ second listener 127.0.0.1:18456 (Host 127.0.0.1:18456 only): realm master's admin console and Admin REST API only ──► cubebi-keycloak
              └─ /api/*, /cubejs-api/* ──► cubebi-platform  (Node/Express, TypeScript, :8080, no published port)
                   ├─ /api/auth/*, /api/me     sign-in (code flow + PKCE), sessions ──► table "sessions" in "bi_app"
                   │                           token, keys, revocation ──► provider inside cubebi-net (Keycloak by default)
                   ├─ People/Groups (directory) ──► bi-directory service account ──► Keycloak Admin API inside cubebi-net
                   ├─ /api/*                   content, query log, audit search, view as ──► Postgres db "bi_app"
                   ├─ /cubejs-api/v1/{load,meta,sql,dry-run,cubesql,cubesql/params,convert-query,sql-filters,running-query}
                   │    proxied with a per-person JWT ──► cubebi-cube (Cube Core API, :4000; SQL protocol closed)
                   │                                          ├─ Postgres db "warehouse" (read-only role)
                   │                                          └─ cubebi-cubestore (pre-aggregations)
                   └─ /internal/query-log ◄── logger hook in cube/cube.js, inside cubebi-net (batched, token)
                                              cubebi-cube-refresh builds pre-aggregations on a schedule
```

## Components

| Service | Image | Role |
|---|---|---|
| `cubebi-db` | `postgres:16-alpine` | One Postgres server with a database per purpose. `warehouse` holds the business data; Cube reads it as `cube_reader`, a read-only role. `bi_app` holds the app's tables, among them `folders`, `content_grants`, `reports`, `dashboards`, `sessions`, `query_log` and `audit_log`; its schema comes only from the migrations in `platform/migrations/` (`schema_migrations` records which are applied). The platform uses it as its owner, `bi_app`; the checks of `scripts/verify.sh` read it as the read role `cubebi_ops` ([ADR 0038](/decisions/0038-ops-read-role)). `keycloak` belongs to Keycloak and its own role. |
| `cubebi-cube` | `cubebi-cube:local`, built from `cube/` on `cubejs/cube:v1.8.35` | Semantic layer in production mode. Compiles the model built into its image (`cube/cube.js` and `cube/model/`, [ADR 0024](/decisions/0024-cube-configuration-in-an-image)), checks the token of every request, applies the views' access policies and masks, plans SQL and serves the REST API, including semantic SQL over REST (`cubesql`, `cubesql/params`, `convert-query`, `sql-filters`, which run on Cube's SQL interface inside the container). Its SQL protocol (the Postgres wire protocol on `:15432`) has no published port and refuses every sign-in (`checkSqlAuth` in `cube/cube.js`, [ADR 0029](/decisions/0029-sql-protocol-closed)). Does not build pre-aggregations. |
| `cubebi-cube-refresh` | `cubebi-cube:local`, the same image | Refresh worker: builds and refreshes pre-aggregations, so builds never compete with user queries. |
| `cubebi-cubestore` | `cubejs/cubestore:v1.8.35` | Stores and serves pre-aggregation rollups. |
| `cubebi-proxy` | built from `proxy/` on `caddy:2.11.9-alpine` (and the client from `web/`) | The single entry ([ADR 0021](/decisions/0021-caddy-single-entry)): serves the built React app, forwards `/api` and `/cubejs-api` to the platform, answers `/internal/…` with 404, refuses unknown `Host` names on every path and sets the four security headers outside `/auth` (under `/auth`, Keycloak's own CSP, frame and referrer headers are kept where sent). HTTP/1.1 only; on the way to Keycloak it strips the app's `cubebi_*` cookies and client-supplied `X-Forwarded-Port`/`-Prefix`/`-Ssl` and `Forwarded` headers. The app's one address is `http://127.0.0.1:18450`: a page load on any other accepted name is redirected there (307) and `/auth` answers only there. Plain HTTP on `127.0.0.1` until task 6.1.5. |
| `cubebi-platform` | built from `platform/` | The platform service: sign-in and sessions ([ADR 0025](/decisions/0025-sign-in-and-sessions)), the permission gate ([ADR 0031](/decisions/0031-roles-and-permissions)), the API, the Cube proxy, the audit log ([ADR 0032](/decisions/0032-audit-log)), "view as" ([ADR 0036](/decisions/0036-view-as)), the query-log receiver, and the People/Groups directory. It publishes no port; it reaches the provider's token, keys and revocation endpoints inside the network (Keycloak by default), and reads People/Groups through the `bi-directory` service account on the internal Keycloak Admin API. |
| `cubebi-migrate` | the platform image | One-shot: applies the migrations of `bi_app` (`platform/migrations/`) as `bi_app`, then exits; `cubebi-platform` starts only after it exited with status 0 ([ADR 0020](/decisions/0020-versioned-migrations)). |
| `cubebi-keycloak` | `cubebi-keycloak:local`, built from `keycloak/` on `quay.io/keycloak/keycloak:26.8.2` | CubeBI's own identity provider, and the default one: the provider is a setting ([ADR 0035](/decisions/0035-identity-provider-settings)). Runs in production mode (`start --optimized`, plain HTTP until task 6.1.5), with its own database `keycloak`. Publishes no port: its sign-in pages are reached through the proxy at `/auth` on 18450, its admin console on the proxy's second listener `127.0.0.1:18456` ([ADR 0022](/decisions/0022-keycloak-behind-the-proxy)). `KC_HOSTNAME` is the public `/auth` base and `KC_HOSTNAME_ADMIN` the admin base; `X-Forwarded-*` is trusted only from the proxy's fixed `10.246.10.250`; the management port `9000` (health) is never published or proxied. Unless another provider is set, people sign in to CubeBI through it ([sign-in](#sign-in)). |
| `cubebi-db-setup` | `cubebi-db-setup:local`, built from `db/setup/` on the Postgres image | One-shot: creates Keycloak's role and database in `cubebi-db` if missing and reconciles the role's password, and gives `bi_app` its read role `cubebi_ops` ([ADR 0038](/decisions/0038-ops-read-role)), on every `up`, before Keycloak starts; refuses while an unfinished restore of `keycloak` is visible. |
| `cubebi-realm` | `cubebi-realm:local`, built from `keycloak/` (the driver in `keycloak/realm/`) | One-shot realm driver: after Keycloak is healthy, signs in to `master`, keeps the permanent administrator and removes the temporary one, applies and checks the numbered scripts (`0001`–`0007`), sets per-install values (master's `frontendUrl`; `bi-platform`'s redirect/post-logout URIs and secret; `bi-directory`'s secret), and creates realm `cubebi`'s `owner` once (marker `cubebi_first_admin`, temporary password, admin role, group `all-countries`). The proxy starts only after it exited with status 0. |

## Sign-in

How sign-in and sessions work ([ADR 0025](/decisions/0025-sign-in-and-sessions)). The identity provider is a setting
([ADR 0035](/decisions/0035-identity-provider-settings)): with none of its addresses set, it is CubeBI's own Keycloak,
which the steps below describe. Another provider is used only when all five of its addresses are set; with only some of
them set, the platform stops at start and names the missing ones. Another provider also requires
`CUBEBI_OIDC_CLIENT_SECRET`. The remaining provider settings and `CUBEBI_COOKIE_PREFIX` are optional.
The settings are in the [configuration reference](/reference/configuration#the-identity-provider).

1. `GET /api/auth/login` makes a `state`, a `nonce` and a PKCE verifier, seals them into a short-lived cookie, and sends
   the browser to realm `cubebi`'s sign-in page at `http://127.0.0.1:18450/auth/…` (through the proxy; on another
   accepted `Host` it redirects to the one address first, and an already-signed-in browser goes straight back).
   The client `bi-platform` is confidential, standard flow only, PKCE `S256`, scope `openid` only (no `offline_access`),
   with ID-token mappers for `groups`, `country` and `roles`.
2. After the password, Keycloak sends the browser to `GET /api/auth/callback` (only on the one address). The platform
   redeems the code at the token endpoint inside the network, checks the ID token's signature and claims, and creates
   a session: a row in `sessions` keyed by the SHA-256 of a random cookie value, holding the refresh token sealed.
   The browser gets only that cookie (and the session's CSRF token from `GET /api/me`), never a token. Cookie names
   come from `CUBEBI_COOKIE_PREFIX` (default `cubebi`: `<prefix>_session`, `<prefix>_signin_<8 hex>`,
   `<prefix>_signed_out`); a non-default prefix is refused with CubeBI's own Keycloak, whose proxy strips only
   `cubebi_*` cookies.
3. A session whose last check is over 70 seconds old is checked with a refresh before it is served (a 60–70 second
   check may be served while another request checks), so a user disabled or signed out in Keycloak loses the app
   within about 70 seconds.
4. `POST /api/auth/logout` records the user's cut-off and deletes the current row plus same-Keycloak-`sid` replacements
   at or before it under the callback's advisory lock, then revokes the original and replacement tokens after commit.
   Different `sid` browsers survive; the cut-off is the user's, so their next sign-in on an older Keycloak session asks
   for the password. A sealed marker cookie—and a deleted-row cookie during the revocation window—makes
   the next sign-in ask for the password. Sessions also end after 30 minutes idle or 10 hours after the password.
5. `POST /api/auth/logout-everywhere` upserts the user's cut-off and deletes every session under one advisory lock, then
   revokes every sealed refresh token in parallel. A later callback must have a strictly newer whole-second `auth_time`,
   with one `prompt=login` retry; the account menu confirms the action first.
6. The client loads `GET /api/me` before showing data, keeps the current hash route across sign-in, displays the
   account menu (at the foot of the navigation rail), and ends on a local signed-out view. A 401 redirects to sign-in;
   a 403 is shown as an error. Only the exact session-check 503 body gets one automatic retry after 10 seconds and a
   shared "Try again" message, without dropping the page. Two automatic sign-in redirects in a minute without a session stop with browser/cookie recovery guidance.

## Default deny and CSRF

After the Host guard and before `express.json`, the platform resolves a session, applies default deny, then CSRF. Only
`GET /api/health`, `GET /api/auth/login`, `GET /api/auth/callback` and `POST /internal/query-log` are public; the last
keeps its own internal token check. Every other route, Cube proxy routes included, needs a session. Every method other
than GET, HEAD and OPTIONS except that internal POST needs `X-CSRF-Token`, the exact public `Origin` and, if sent,
`Sec-Fetch-Site: same-origin`. Sign-out alone loads an overdue row without the Keycloak check but still requires CSRF.
Routing is case-sensitive and strict. The built client remains public code; it renders no data without `/api/me`.
After the CSRF check, a role gate (task 1.5.1, [ADR 0031](/decisions/0031-roles-and-permissions)) decides every other
request by the person's role, from one table of routes and permissions: a route the table does not list is 404 to
everyone, and one above the person's role is `403 {"error":"Not allowed for your role"}`. Each role may do everything
the roles below it may:

| Role | What it adds |
|---|---|
| Viewer (also a person with no role) | Reading dashboards and reports, and running their queries (not semantic SQL) |
| Explorer | Saving, changing and deleting them |
| Developer | The generated SQL and dry runs, semantic SQL, Cube's `meta` with a query string, and the query log |
| Admin | The audit search, and starting and stopping "view as" |

One permission is decided after the gate, in the reports route, because only the request's body shows that it is needed:
saving a report whose query is semantic SQL needs Developer ([ADR 0039](/decisions/0039-report-object)). The table
itself is `ROUTE_TABLE` in `platform/src/permissions.ts`; the roles and permissions are described in
[Roles and permissions](/reference/configuration#roles-and-permissions).

## Request flow

1. The browser sends a query. It is either a Cube query (measures, dimensions, time dimension, filters), sent to `load`,
   or, for a report written in semantic SQL, that text, sent to `cubesql` ([ADR 0039](/decisions/0039-report-object)).
2. `cubebi-proxy` passes it to `cubebi-platform`. Both refuse (403) a request whose `Host` header is not a name they
   expect, which blocks DNS-rebinding pages ([configuration](/reference/configuration#host-check)).
3. The platform checks the session and the role, and forwards the request to Cube with a token (a JWT) it signs itself
   for this person and this request. The API secret that signs it never reaches the browser, and the platform only
   allows an explicit list of Core endpoints. The platform (not the proxy) gives each request it forwards to Cube its
   own id and appends a valid caller-supplied `x-request-id` to it, so the query log keeps one row per request.
4. Cube checks the token and the API scope, applies the view's access policies and masks, and lets the query hook refuse
   what they do not cover. [From a person to their rows](#from-a-person-to-their-rows) follows these steps one by one.
5. Cube compiles the query against the model. It answers from a Cube Store rollup when one matches, and otherwise
   generates SQL for Postgres.
6. The React app renders the result with ECharts. Every chart also has a table view; a report in semantic SQL is shown
   as a table.
7. Cube's `logger` hook sends the request's outcome (SQL, [queue wait, cache hit and pre-aggregation use](/decisions/0074-query-metrics), duration and errors) to `query_log`:
   one row per request, for failed REST and SQL requests as well as successful ones. It records only the user's
   `sub`, never other token claims, and keeps tokens and claims out of the container log.

## From a person to their rows

What a person sees is decided in a fixed order. Each step has its own decision record; the
[security page](/guide/security) names the code and the checks behind each one.

1. **The session.** The browser sends the session cookie; it never holds a sign-in token. The platform finds the
   session, and in it the person's roles, groups and country, as the identity provider gave them at sign-in or at the
   last session check. Without a session the answer is 401 and nothing is sent to Cube
   ([ADR 0025](/decisions/0025-sign-in-and-sessions)).
2. **The gate.** The person's role decides whether they may use this feature at all. If not, the answer is 403 and
   nothing is sent to Cube ([ADR 0031](/decisions/0031-roles-and-permissions)).
3. **The token.** The platform signs a new token for every request it forwards, valid for five minutes. It carries `sub`
   (who asks), `cubeCloud.groups`, `cubeCloud.userAttributes.country` (left out when the person has none) and
   `cubebi.role`; never a name or an e-mail address. A groups claim that cannot be read gives no groups, not some
   ([ADR 0028](/decisions/0028-per-user-cube-tokens)).
4. **Cube's token check.** Cube verifies the token itself, with its built-in check. `cube/cube.js` defines no
   `checkAuth`, on purpose: such a hook would replace that check
   ([ADR 0004](/decisions/0004-server-side-cube-proxy)).
5. **The API scopes.** The hook `contextToApiScopes` turns `cubebi.role` into the kinds of Cube route the request may
   use. A token without a known role gets none. Nothing else in Cube reads the role
   ([ADR 0034](/decisions/0034-api-scopes-per-role)).
6. **The view's access policies and masks.** They read the groups and the country from the token, add the person's row
   filter, if they have one, to the query, and mask the measures the person may not read: they come back as null
   ([ADR 0030](/decisions/0030-access-policies)).
7. **The query hook.** `queryRewrite` runs after the policies and refuses what they alone would let through: a query
   that computes a masked member through an expression, one that names no member of a view, one whose join condition
   names a member the query names nowhere else, and one whose members it cannot read. Every other query passes
   unchanged ([ADR 0030](/decisions/0030-access-policies)).
8. **The query log.** Cube reports the request to the platform, and its record holds the token's `sub` as `user_sub`, so
   the log says who asked. Logging never blocks a query, so a record can be missing
   ([ADR 0012](/decisions/0012-query-log-via-logger-hook)).

**Role, group and country decide different things.** A role decides features. Inside Cube it opens or closes kinds of
route, but it never adds a row and never unmasks a measure. Which rows a person sees, and whether they see the masked
measures, is decided by their country and their groups:

| What the token carries | What it decides |
|---|---|
| Country | The person sees the rows of that country. With no country (and not in `all-countries`) they see no rows |
| Group `all-countries` | Lifts the country filter: every row |
| Group `finance` | Lifts the masks on cost, profit and margin, for the rows the person sees anyway |

**"View as"** is the one feature of a role that changes this ([ADR 0036](/decisions/0036-view-as)). An admin chooses a
context: a role, groups and a country. While it is active, the gate decides that session's requests with the context's
role, and the token carries the context's groups and country. The token's `sub` and `cubebi.role` stay the admin's own,
so the query log still names the admin. Starting and stopping a context are decided with the admin's real role, and
both are written to the audit log. How to use it: [View as](/guide/view-as).

**Two ways do not start at the session.** Both are published on `127.0.0.1` only, so whoever is on the machine that runs
the stack can reach them. Both are among the [trust boundaries](/guide/security#trust-boundaries) of the security page:

- **Cube's API port** (`127.0.0.1:18451`). It needs a valid token, signed with the API secret. From Cube's token check
  on, every step above applies; the session, the gate and the proxy's checks do not. Whoever holds that secret chooses
  the groups, the country and the role the token carries.
- **Postgres** (`127.0.0.1:18452`). It needs the password of a database role, and nothing else protects it. Whoever has
  one reads all that role may read: no access policy, no mask and no audit record applies.

Cube's SQL protocol is not a third way: it has no published port and refuses every sign-in
([ADR 0029](/decisions/0029-sql-protocol-closed)).

## Platform service and client

- **Platform service** (`platform/src`, TypeScript with `strict` on, [ADR 0018](/decisions/0018-platform-service)
  and [ADR 0019](/decisions/0019-typescript-for-new-code)): Express 5, `pg`, `jsonwebtoken` (the tokens for Cube),
  `openid-client` (sign-in) and `undici` (loaded only when the identity provider's certificate authority is set as a
  file, [ADR 0035](/decisions/0035-identity-provider-settings)). Provides sign-in and sessions, the REST API for the
  app's content, the query log and the audit search, "view as", the Cube proxy and the query-log receiver. It reads
  `CUBEBI_TIME_ZONES` (`UTC` always included, at most 16 names; also passed to Cube as
  `CUBEJS_SCHEDULED_REFRESH_TIMEZONES`) and `CUBEBI_LINK_HOSTS` (empty by default, at most 50 exact hosts) and returns
  both from `GET /api/me`. The proxy serves the built client. The browser revalidates `index.html` and caches hashed assets for a year. Caddy negotiates
  gzip or Zstandard for those assets only. Routes load on demand from this same origin. A `Host` allow-list
  applies to every request, followed by the session (default deny), CSRF and the permission gate, all before the body
  is parsed. Unexpected errors return a generic 500. It checks its environment variables at start and stops with a
  message that names a missing or malformed one, without its value. It shuts down cleanly on `SIGTERM`. The code in
  `platform/src/` is split by concern: configuration, database, host guard, sign-in, sessions, CSRF, roles, permissions,
  the identity and token for Cube, the Cube proxy, the audit log, "view as", validation and errors. The handlers of the
  API routes are in `platform/src/routes/`; `platform/src/app.ts` puts the middleware and the routes in order; and
  `platform/src/server.ts` is the entry point. `migrate.ts` is the migration runner of `bi_app` and `migrate-main.ts`
  its entry file, run by the one-shot `cubebi-migrate` before the service starts; the service itself never changes the
  schema. Unit tests (Vitest) in `platform/test/`; `npm test`, `npm run lint`, `npm run typecheck` and
  `npm run format:check` run in CI.
- **Client** (`web/client/src`): React 19 with Vite, and `@cubejs-client/core`, which retries Cube's
  "Continue wait" responses for you. Pages use hash routing. The interface is built from CubeBI's own parts in
  `web/client/src/ui/`, on plain React and CSS variables, with no component library
  ([ADR 0033](/decisions/0033-ui-components)). A page or button the person's role cannot use is hidden, from the
  permissions `GET /api/me` returns (`can` in `web/client/src/api.js`). That is a convenience: the server's gate decides.
  The navigation and the permission each entry needs are the list `NAV` in `web/client/src/ui/Shell.jsx`.
- **Charts:** a palette checked for colour-blindness and contrast, in light and dark modes. Each series keeps the
  same colour wherever it appears, and long series lists are capped at 8.
