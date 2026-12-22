# Architecture

```
browser ──► cubebi-proxy  (Caddy, plain HTTP on 127.0.0.1:18450; Host allow-list, security headers)
              ├─ React app (built files): Explore · Reports · Dashboards · Data model
              ├─ /internal/*  404, never forwarded
              ├─ /auth/*  path guard, then only realm cubebi's sign-in pages ──► cubebi-keycloak (:8080, no published port)
              │             └─ its own database "keycloak" in cubebi-db
              ├─ second listener 127.0.0.1:18456 (Host 127.0.0.1:18456 only): Keycloak's admin console ──► cubebi-keycloak
              └─ /api/*, /cubejs-api/* ──► cubebi-platform  (Node/Express, TypeScript, :8080, no published port)
                   ├─ /api/auth/*, /api/me     sign-in (code flow + PKCE), sessions ──► table "sessions" in "bi_app"
                   │                           token, keys, revocation ──► cubebi-keycloak inside cubebi-net
                   ├─ /api/*                   reports, dashboards ──► Postgres db "bi_app"
                   ├─ /cubejs-api/v1/{load,meta,sql,dry-run,cubesql,convert-query,sql-filters,running-query}
                   │    proxied with a per-person JWT ──► cubebi-cube (Cube Core API, :4000; SQL protocol closed)
                   │                                          ├─ Postgres db "warehouse" (read-only role)
                   │                                          └─ cubebi-cubestore (pre-aggregations)
                   └─ /internal/query-log ◄── logger hook in cube/cube.js, inside cubebi-net (batched, token)
                                              cubebi-cube-refresh builds pre-aggregations on a schedule
```

## Components

| Service | Image | Role |
|---|---|---|
| `cubebi-db` | `postgres:16-alpine` | Two databases. `warehouse` holds the business data; Cube reads it as `cube_reader`, a read-only role. `bi_app` holds the app's metadata: `folders`, `reports`, `dashboards`, `dashboard_items`, the `query_log`, signed-in `sessions` and `signed_out_everywhere` cut-offs; its schema comes only from the migrations (`schema_migrations` records which are applied). |
| `cubebi-cube` | `cubebi-cube:local`, built from `cube/` on `cubejs/cube:v1.8.35` | Semantic layer in production mode. Compiles the model built into its image (`cube/cube.js` and `cube/model/`, [ADR 0024](/decisions/0024-cube-configuration-in-an-image)), plans SQL and serves the REST API, including semantic SQL over REST (`cubesql`, `cubesql/params`, `convert-query`, `sql-filters`, which run on Cube's SQL interface inside the container). Its SQL protocol (the Postgres wire protocol on `:15432`) has no published port and refuses every sign-in (`checkSqlAuth` in `cube/cube.js`, [ADR 0029](/decisions/0029-sql-protocol-closed)). Does not build pre-aggregations. |
| `cubebi-cube-refresh` | `cubebi-cube:local`, the same image | Refresh worker: builds and refreshes pre-aggregations, so builds never compete with user queries. |
| `cubebi-cubestore` | `cubejs/cubestore:v1.8.35` | Stores and serves pre-aggregation rollups. |
| `cubebi-proxy` | built from `proxy/` on `caddy:2.11.9-alpine` (and the client from `web/`) | The single entry ([ADR 0021](/decisions/0021-caddy-single-entry)): serves the built React app, forwards `/api` and `/cubejs-api` to the platform, answers `/internal/…` with 404, refuses unknown `Host` names on every path and sets the four security headers. The app's one address is `http://127.0.0.1:18450`: a page load on any other accepted name is redirected there (307) and `/auth` answers only there. Plain HTTP on `127.0.0.1` until task 6.1.5. |
| `cubebi-platform` | built from `platform/` | The platform service: sign-in and sessions ([ADR 0025](/decisions/0025-sign-in-and-sessions)), the API, the Cube proxy and the query-log receiver. It publishes no port; it reaches Keycloak's token, keys and revocation endpoints inside the network. |
| `cubebi-migrate` | the platform image | One-shot: applies the migrations of `bi_app` (`platform/migrations/`) as `bi_app`, then exits; `cubebi-platform` starts only after it exited with status 0 ([ADR 0020](/decisions/0020-versioned-migrations)). |
| `cubebi-keycloak` | `cubebi-keycloak:local`, built from `keycloak/` on `quay.io/keycloak/keycloak:26.8.2` | Identity provider in production mode (plain HTTP until task 6.1.5), with its own database `keycloak`. Publishes no port: its sign-in pages are reached through the proxy at `/auth` on 18450, its admin console on the proxy's second listener `127.0.0.1:18456` ([ADR 0022](/decisions/0022-keycloak-behind-the-proxy)). People sign in to CubeBI through it ([sign-in](#sign-in)); the realm driver also creates the once-only `owner` account. |
| `cubebi-db-setup` | `cubebi-db-setup:local`, built from `db/setup/` on the Postgres image | One-shot: creates Keycloak's role and database in `cubebi-db` if missing and reconciles the role's password, and gives `bi_app` its read role `cubebi_ops` ([ADR 0038](/decisions/0038-ops-read-role)), on every `up`, before Keycloak starts; refuses while an unfinished restore of `keycloak` is visible. |
| `cubebi-realm` | `cubebi-realm:local`, built from `keycloak/` (the driver in `keycloak/realm/`) | One-shot realm driver: after Keycloak is healthy, signs in to `master`, keeps the permanent administrator and removes the temporary one, applies and checks the numbered scripts, sets per-install values, and creates realm `cubebi`'s `owner` once (marker `cubebi_first_admin`, temporary password, admin role). The proxy starts only after it exited with status 0. |

## Sign-in

Since plan 1.3 package 2 ([ADR 0025](/decisions/0025-sign-in-and-sessions)):

1. `GET /api/auth/login` makes a `state`, a `nonce` and a PKCE verifier, seals them into a short-lived cookie, and sends
   the browser to realm `cubebi`'s sign-in page at `http://127.0.0.1:18450/auth/…` (through the proxy).
2. After the password, Keycloak sends the browser to `GET /api/auth/callback`. The platform redeems the code at
   Keycloak's token endpoint inside the network, checks the ID token's signature and claims, and creates a session: a
   row in `sessions` keyed by the SHA-256 of a random cookie value, holding the refresh token sealed. The browser gets
   only that cookie (and the session's CSRF token from `GET /api/me`), never a token.
3. A session last checked more than 60 seconds ago is checked again with a refresh at Keycloak before it is served, so
   a user disabled or signed out in Keycloak loses the app within about 70 seconds.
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
request by the person's realm role, from one table of routes and permissions: a route the table does not list is 404 to
everyone, and one above the person's role is `403 {"error":"Not allowed for your role"}`. A person with no role is a
Viewer: they may read and run dashboards and reports, but saving needs Explorer, and the generated SQL, semantic SQL,
Cube's `meta` with a query string and the query log need Developer. The table and the roles are in
[Roles and permissions](/reference/configuration#roles-and-permissions).

## Request flow

1. The browser builds a Cube query: measures, dimensions, time dimension, filters.
2. `cubebi-proxy` passes it to `cubebi-platform`, which forwards it to Cube with a JWT it signs itself. The API
   secret never reaches the browser, and the platform only allows an explicit list of Core endpoints. Before that,
   the proxy (and again the platform) refuses (403) any request whose `Host` header is not a name it expects, which
   blocks DNS-rebinding pages ([configuration](/reference/configuration#host-check)). The platform (not the proxy) gives each request it
   forwards to Cube its own id and appends a valid caller-supplied `x-request-id` to it, so the query log keeps one
   row per request.
3. Cube compiles the query against the model. It answers from a Cube Store rollup when one matches, and otherwise
   generates SQL for Postgres.
4. The React app renders the result with ECharts. Every chart also has a table view.
5. Cube's `logger` hook sends the request's outcome (SQL, timing, pre-aggregation use, errors) to `query_log`:
   one row per request, for failed REST and SQL requests as well as successful ones. It records only the user's
   `sub`, never other token claims, and keeps tokens and claims out of the container log.

## Platform service and client

- **Platform service** (`platform/src`, TypeScript with `strict` on, [ADR 0018](/decisions/0018-platform-service)
  and [ADR 0019](/decisions/0019-typescript-for-new-code)): Express 5, `pg`, `jsonwebtoken`. Provides the REST
  API for reports and dashboards, the Cube proxy and the query-log receiver. The proxy serves the built client.
  `index.html` is never cached; hashed assets are cached permanently. A `Host` allow-list applies to every
  request, followed by session default deny and CSRF before body parsing. Unexpected errors return a generic 500. It checks its environment variables at start and stops with a
  message that names a missing or malformed one, without its value. It shuts down cleanly on `SIGTERM`. Split by
  concern: `config.ts`, `db.ts`, `hostGuard.ts`, `cubeProxy.ts`, `errors.ts`, `validate.ts`, `app.ts` (the order
  of the middleware and routes), `routes/` and `server.ts` (the entry point). `migrate.ts` is the migration runner
  of `bi_app` and `migrate-main.ts` its entry file, run by the one-shot `cubebi-migrate` before the service starts; the service itself never changes
  the schema. Unit tests (Vitest) in
  `platform/test/`; `npm test`, `npm run lint`, `npm run typecheck` and `npm run format:check` run in CI.
- **Client** (`web/client/src`): React 19 with Vite, and `@cubejs-client/core`, which retries Cube's
  "Continue wait" responses for you. Pages use hash routing.
- **Charts:** a palette checked for colour-blindness and contrast, in light and dark modes. Each series keeps the
  same colour wherever it appears, and long series lists are capped at 8.
