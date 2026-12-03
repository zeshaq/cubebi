# Architecture

```
browser ──► cubebi-proxy  (Caddy, plain HTTP on 127.0.0.1:18450; Host allow-list, security headers)
              ├─ React app (built files): Explore · Charts · Dashboards · Data model
              ├─ /internal/*  404, never forwarded
              └─ /api/*, /cubejs-api/* ──► cubebi-platform  (Node/Express, TypeScript, :8080, no published port)
                   ├─ /api/*                   charts & dashboards ──► Postgres db "bi_app"
                   ├─ /cubejs-api/v1/{load,meta,sql,dry-run,cubesql,convert-query,sql-filters,running-query}
                   │    proxied with a server-signed JWT ──► cubebi-cube (Cube Core API, :4000; SQL API :15432)
                   │                                          ├─ Postgres db "warehouse" (read-only role)
                   │                                          └─ cubebi-cubestore (pre-aggregations)
                   └─ /internal/query-log ◄── logger hook in cube/cube.js, inside cubebi-net (batched, token)
                                              cubebi-cube-refresh builds pre-aggregations on a schedule
```

## Components

| Service | Image | Role |
|---|---|---|
| `cubebi-db` | `postgres:16-alpine` | Two databases. `warehouse` holds the business data; Cube reads it as `cube_reader`, a read-only role. `bi_app` holds the app's metadata: `charts`, `dashboards`, `dashboard_items`, and the `query_log`; its schema comes only from the migrations (`schema_migrations` records which are applied). |
| `cubebi-cube` | `cubebi-cube:local`, built from `cube/` on `cubejs/cube:v1.8.35` | Semantic layer in production mode. Compiles the model built into its image (`cube/cube.js` and `cube/model/`, [ADR 0024](/decisions/0024-cube-configuration-in-an-image)), plans SQL, serves REST and the SQL API. Does not build pre-aggregations. |
| `cubebi-cube-refresh` | `cubebi-cube:local`, the same image | Refresh worker: builds and refreshes pre-aggregations, so builds never compete with user queries. |
| `cubebi-cubestore` | `cubejs/cubestore:v1.8.35` | Stores and serves pre-aggregation rollups. |
| `cubebi-proxy` | built from `proxy/` on `caddy:2.11.9-alpine` (and the client from `web/`) | The single entry ([ADR 0021](/decisions/0021-caddy-single-entry)): serves the built React app, forwards `/api` and `/cubejs-api` to the platform, answers `/internal/…` with 404, refuses unknown `Host` names on every path and sets the four security headers. Plain HTTP on localhost until task 6.1.5. |
| `cubebi-platform` | built from `platform/` | The platform service: the API, the Cube proxy and the query-log receiver. It publishes no port. |
| `cubebi-migrate` | the platform image | One-shot: applies the migrations of `bi_app` (`platform/migrations/`) as `bi_app`, then exits; `cubebi-platform` starts only after it exited with status 0 ([ADR 0020](/decisions/0020-versioned-migrations)). |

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
  API for charts and dashboards, the Cube proxy, the query-log receiver, and static hosting of the built client.
  `index.html` is never cached; hashed assets are cached permanently. A `Host` allow-list applies to every
  request. Unexpected errors return a generic 500. It checks its environment variables at start and stops with a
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
