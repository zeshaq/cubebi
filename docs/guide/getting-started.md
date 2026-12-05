# Getting started

CubeBI runs as one Docker Compose project. Everything is namespaced `cubebi-*` so it can share a host with
other stacks.

## Prerequisites

- Docker with Compose v2.39.0 or later (this host runs v5.1.1). `docker-compose.yml` sets `build.provenance`, which
  older Compose versions refuse with a schema error at the first `docker compose` command; check with
  `docker compose version`
- `openssl` to generate secrets

## First run

```sh
git clone git@github.com:zeshaq/cubebi.git && cd cubebi
./scripts/init-env.sh           # writes .env with new random secrets
docker compose up -d --build --wait
./scripts/seed-demo.sh          # once: creates the "Sales overview" demo dashboard
./scripts/verify.sh             # 104 checks of the whole stack; should end with "All 104 checks passed."
```

For a short time whenever the pre-aggregation is built from nothing, queries can return **partial totals with no
error**. That happens after the first start and again whenever the Cube Store volume (`cubebi-cubestore`) is
recreated. The refresh worker builds the pre-aggregation one month at a time, and until it has built the last month
Cube answers from the months built so far. This takes well under a minute on the sample data, longer on a busy
host. `./scripts/verify.sh` waits for the build to finish and then checks that the pre-aggregated revenue total
equals the total computed directly from the database. A fix in the app (not reporting ready until the first build
is complete) is roadmap task 5.2.5.

Open <http://127.0.0.1:18450>. To reach it from another machine, use an SSH tunnel:
`ssh -L 18450:127.0.0.1:18450 <host>`.

On first start Postgres seeds a sample retail warehouse: two years of orders, about 71k orders and 179k line items.
For the full procedure, including an exact copy of the original data, see the [rebuild runbook](/runbooks/rebuild).

## Ports and resources

| Resource | Value |
|---|---|
| Compose project | `cubebi` |
| Containers | `cubebi-db`, `cubebi-cubestore`, `cubebi-cube` (API), `cubebi-cube-refresh` (pre-aggregation builds), `cubebi-platform` (API, no published port), `cubebi-proxy` (the single entry) |
| Network | `cubebi-net`, pinned to `10.246.10.0/24` |
| Volumes | `cubebi-pgdata`, `cubebi-cubestore` |
| Web app (`cubebi-proxy`, Caddy: the client's files, and the API forwarded to `cubebi-platform`) | `127.0.0.1:18450`, plain HTTP |
| Cube REST API | `127.0.0.1:18451` (needs a JWT signed with `CUBEJS_API_SECRET`) |
| Postgres | `127.0.0.1:18452` |
| Cube SQL API (Postgres protocol) | `127.0.0.1:18454`, user `cubebi`, password `CUBEJS_SQL_PASSWORD` from `.env` |
| Web dev server / docs dev server | `18453` / `18455` |

## Everyday commands

```sh
docker compose ps                     # status
docker compose logs -f cube           # Cube logs
docker compose up -d --build platform proxy   # rebuild and redeploy the platform service and the client (in the proxy)
docker compose up -d --build cube cube-refresh   # apply model changes (built into Cube's image; ADR 0024)
docker compose down                   # stop (data is kept)
```

::: warning Upgrading an install from before the platform service
Until task 1.1.4 the app ran in a container named `cubebi-web`. The service is now `platform` (container
`cubebi-platform`), and the old container still holds port 18450, so the first upgrade must remove it:
`docker compose up -d --build --wait --remove-orphans`. Without `--remove-orphans` the new container cannot
publish the port.

The upgrade to the proxy (task 1.1.5) needs nothing more: the same command recreates `cubebi-platform` without a
published port and then starts `cubebi-proxy` on 18450. That change orphans no container, so `--remove-orphans` is
needed again only by an install that still runs `cubebi-web`.
:::

::: danger
`docker compose down -v` deletes the data volumes: the sample warehouse, saved charts and dashboards.
:::

## Developing

```sh
cd web && npm install && npm run dev     # UI on :18453, proxies to the running stack
cd platform && npm install && npm test   # the platform service's unit tests (also: lint, typecheck, format:check)
cd docs && npm install && npm run dev    # this docs site on :18455
```

## Querying with SQL

Any Postgres client or BI tool can query the semantic layer through the SQL API:

```sh
PGPASSWORD=<CUBEJS_SQL_PASSWORD> psql -h 127.0.0.1 -p 18454 -U cubebi -d db \
  -c "SELECT channel, MEASURE(revenue) FROM sales GROUP BY 1 ORDER BY 2 DESC"
```

## Query log

Every query (REST, SQL API and the web app) is recorded in the `query_log` table of the `bi_app` database: status,
API, duration, whether a pre-aggregation served it, the generated SQL and any error. Failed requests are recorded
too, one row per request. Recent entries are at
`GET /api/query-log?limit=100&status=error`.

## Limitations today

There is no login. The app is bound to localhost, serves plain HTTP and trusts anyone who can reach it: do not
expose it beyond localhost before HTTPS arrives with task 6.1.5 ([ADR 0021](/decisions/0021-caddy-single-entry)).
It answers only requests addressed to `localhost`, `127.0.0.1`, `[::1]` or a name listed in `CUBEBI_ALLOWED_HOSTS`
in `.env` (host names only, without ports), which stops other web pages from reaching it through your browser.
The SQL API uses one shared
user. Identity is Phase 1 of the
[build plan](/cloud-vs-core/#_5-recommended-build-order-for-cubebi).
