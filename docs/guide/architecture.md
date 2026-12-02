# Architecture

```
browser ──► cubebi-web  (Node/Express, :18450)
              ├─ React app: Explore · Charts · Dashboards · Data model
              ├─ /api/*                        charts & dashboards ──► Postgres db "bi_app"
              ├─ /cubejs-api/v1/{load,meta,sql,dry-run,cubesql,convert-query,sql-filters,running-query}
              │    proxied with a server-signed JWT ──► cubebi-cube (Cube Core API, :4000; SQL API :15432)
              │                                          ├─ Postgres db "warehouse" (read-only role)
              │                                          └─ cubebi-cubestore (pre-aggregations)
              └─ /internal/query-log ◄── logger hook in cube/cube.js (batched, shared-token auth)
                                         cubebi-cube-refresh builds pre-aggregations on a schedule
```

## Components

| Service | Image | Role |
|---|---|---|
| `cubebi-db` | `postgres:16-alpine` | Two databases. `warehouse` holds the business data; Cube reads it as `cube_reader`, a read-only role. `bi_app` holds the app's metadata: `charts`, `dashboards`, `dashboard_items`, and the `query_log`. |
| `cubebi-cube` | `cubejs/cube:v1.8.35` | Semantic layer in production mode. Compiles `cube/model/`, plans SQL, serves REST and the SQL API. Does not build pre-aggregations. |
| `cubebi-cube-refresh` | `cubejs/cube:v1.8.35` | Refresh worker: builds and refreshes pre-aggregations, so builds never compete with user queries. |
| `cubebi-cubestore` | `cubejs/cubestore:v1.8.35` | Stores and serves pre-aggregation rollups. |
| `cubebi-web` | built from `web/` | Express server plus the React app. |

## Request flow

1. The browser builds a Cube query: measures, dimensions, time dimension, filters.
2. `cubebi-web` forwards it to Cube with a JWT it signs itself. The API secret never reaches the browser, and the
   proxy only allows an explicit list of Core endpoints. Before that, the server refuses (403) any request whose
   `Host` header is not a name it expects, which blocks DNS-rebinding pages
   ([configuration](/reference/configuration#host-check)). The proxy gives each request its own id and appends a
   valid caller-supplied `x-request-id` to it, so the query log keeps one row per request.
3. Cube compiles the query against the model. It answers from a Cube Store rollup when one matches, and otherwise
   generates SQL for Postgres.
4. The web app renders the result with ECharts. Every chart also has a table view.
5. Cube's `logger` hook sends the request's outcome (SQL, timing, pre-aggregation use, errors) to `query_log`:
   one row per request, for failed REST and SQL requests as well as successful ones. It records only the user's
   `sub`, never other token claims, and keeps tokens and claims out of the container log.

## Web app

- **Server** (`web/server/index.js`): Express 5, `pg`, `jsonwebtoken`. Provides the REST API for charts and
  dashboards, the Cube proxy, and static hosting. `index.html` is never cached; hashed assets are cached
  permanently. A `Host` allow-list applies to every request. Unexpected errors return a generic 500. It shuts down
  cleanly on `SIGTERM`.
- **Client** (`web/client/src`): React 19 with Vite, and `@cubejs-client/core`, which retries Cube's
  "Continue wait" responses for you. Pages use hash routing.
- **Charts:** a palette checked for colour-blindness and contrast, in light and dark modes. Each series keeps the
  same colour wherever it appears, and long series lists are capped at 8.
