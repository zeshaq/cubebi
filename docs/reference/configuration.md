# Configuration reference

Every setting, port, endpoint and table in the stack as of Phase 0. Update this page in the same pull request as
any change to them.

## Secrets and settings in `.env`

Created by `scripts/init-env.sh`; documented in `.env.example`; never committed.

| Key | Used by | Purpose |
|---|---|---|
| `POSTGRES_PASSWORD` | `cubebi-db` | Password of the superuser `cubebi_admin` (setup, backup, restore) |
| `CUBE_READER_PASSWORD` | `cubebi-db`, Cube | Password of `cube_reader`, Cube's read-only login to `warehouse` |
| `APP_DB_PASSWORD` | `cubebi-db`, `cubebi-web` | Password of `bi_app`, the web app's login to its own database |
| `CUBEJS_API_SECRET` | Cube, `cubebi-web` | Signs and verifies the JWTs the web app sends to Cube. At least 32 characters |
| `CUBEBI_INTERNAL_TOKEN` | Cube, `cubebi-web` | Shared secret for the query-log receiver |
| `CUBEJS_SQL_PASSWORD` | Cube | Password of the SQL API user `cubebi` |
| `SEED_ANCHOR_DATE` | `cubebi-db`, first start only | Last day of the sample data, `YYYY-MM-DD`. Empty means today |

Changing a database password in `.env` after the first start does not change it in Postgres; alter the role too.

## Settings fixed in `docker-compose.yml`

| Setting | Value | Why |
|---|---|---|
| `CUBEJS_DEV_MODE` | `false` | Development mode disables authentication |
| `CUBEJS_TELEMETRY`, `CUBESTORE_TELEMETRY` | `false` | No outbound traffic |
| `CUBEJS_REFRESH_WORKER` | `false` on `cubebi-cube`, `true` on `cubebi-cube-refresh` | Builds are separated from queries |
| `CUBEJS_PG_SQL_PORT` | `15432` (API container only) | SQL API |
| `CUBEJS_SQL_USER` | `cubebi` | SQL API user until Phase 1 |
| `CUBEJS_SCHEDULED_REFRESH_TIMEZONES` | `UTC` | Time zone for pre-aggregation partitions |
| `CUBEJS_LOG_LEVEL` | `warn` | Container logs show warnings and errors; the query log is separate |
| `CUBEBI_QUERY_LOG_URL` | `http://web:8080/internal/query-log` (API container only) | Where the logger hook sends records |

## Ports

All published on `127.0.0.1` only.

| Port | Service | Protocol |
|---|---|---|
| 18450 | `cubebi-web` | HTTP: UI and API |
| 18451 | `cubebi-cube` | HTTP: Cube REST API (JWT required) |
| 18452 | `cubebi-db` | Postgres |
| 18453 | web dev server (`npm run dev` in `web/`) | HTTP |
| 18454 | `cubebi-cube` | Postgres wire protocol: Cube SQL API |
| 18455 | docs dev server (`npm run dev` in `docs/`) | HTTP |
| 1855x | Temporary copy made by `scripts/rehearse-rebuild.sh` | |

Network `cubebi-net`: `10.246.10.0/24` (the rehearsal uses `10.246.11.0/24`).

## Script environment variables

| Variable | Default | Used by |
|---|---|---|
| `CUBEBI_URL` | `http://127.0.0.1:18450` | `verify.sh`, `seed-demo.sh` |
| `CUBE_URL` | `http://127.0.0.1:18451` | `verify.sh` |
| `CUBEBI_PREFIX` | `cubebi` | `verify.sh` (container name prefix) |
| `CUBEBI_SUBNET` | `10.246.10.0/24` | `verify.sh` |
| `KEEP` | `0` | `rehearse-rebuild.sh` (1 leaves the copy running) |

## Web app HTTP API

Served by `cubebi-web`. No authentication yet (Phase 1).

| Method and path | Purpose |
|---|---|
| `GET /api/health` | Liveness; checks the database |
| `GET, POST /api/charts` | List, create saved charts |
| `GET, PUT, DELETE /api/charts/:id` | Read, replace, delete one |
| `GET, POST /api/dashboards` | List (with tile counts), create |
| `GET, PUT, DELETE /api/dashboards/:id` | Read with tiles, update name/description/date range, delete |
| `POST /api/dashboards/:id/items` | Add a chart as a tile (`chart_id`, `width` 1 or 2) |
| `PUT, DELETE /api/dashboards/:id/items/:itemId` | Change width, remove |
| `PUT /api/dashboards/:id/order` | Reorder tiles (`itemIds`) |
| `GET /api/query-log?limit=&status=` | Recent query-log rows; `status` is `success` or `error`; `limit` up to 1000 |
| `POST /internal/query-log` | Receiver for Cube's logger hook; needs the `X-Cubebi-Internal` header |

### Cube endpoints forwarded by the proxy

Under `/cubejs-api/v1/`, with a server-signed token. Anything not listed returns 404.

`load` · `meta` · `sql` · `dry-run` · `cubesql` · `cubesql/params` · `convert-query` · `sql-filters` ·
`DELETE running-query/:id`

## Databases

| Database | Role | Tables |
|---|---|---|
| `warehouse` | `cube_reader` (read-only) | Schema `sales`: `customers`, `products`, `orders`, `order_items` |
| `bi_app` | `bi_app` (owner) | `charts`, `dashboards`, `dashboard_items`, `query_log` |

`charts`, `dashboards` and `dashboard_items` are created by `db/init/sql/app.sql` on first start. `query_log` is
created by the web server at startup. Versioned migrations replace both in Phase 1 (task 1.1.2).

## Cube configuration hooks in `cube/cube.js`

| Hook | What it does |
|---|---|
| `contextToGroups` | Returns `securityContext.cubeCloud.groups`, so `group:` access policies can match |
| `logger` | Builds one query-log record per request and posts it to the web app in batches |
| *(no `checkAuth`)* | Deliberately absent: a custom one replaces Cube's JWT verification ([ADR 0004](/decisions/0004-server-side-cube-proxy)) |
