# CubeBI

A self-contained BI tool on [Cube](https://cube.dev): a semantic layer over Postgres,
pre-aggregations in Cube Store, and a web app for exploring data, saving reports and
building dashboards.

See the [development handoff](HANDOFF.md) for the December 2026 checkpoint and restart instructions.

## Isolation on this server

Everything is namespaced so it can't collide with other projects here:

| Resource   | Value |
|------------|-------|
| Compose project | `cubebi` |
| Containers | `cubebi-db`, `cubebi-cubestore`, `cubebi-cube`, `cubebi-cube-refresh`, `cubebi-platform`, `cubebi-keycloak`, `cubebi-proxy` (and the one-shot `cubebi-migrate`, `cubebi-db-setup` and `cubebi-realm`) |
| Network    | `cubebi-net` — 10.246.10.0/24 (pinned; 172.17–31.x are used by other stacks) |
| Volumes    | `cubebi-pgdata`, `cubebi-cubestore` |
| Images built here | `cubebi-platform:local`, `cubebi-proxy:local`, `cubebi-cube:local`, `cubebi-keycloak:local`, `cubebi-realm:local`, `cubebi-db-setup:local` |
| Ports (localhost only) | 18450 web app and Keycloak's sign-in pages (`cubebi-proxy`) · 18451 Cube API · 18452 Postgres · 18453 Vite dev server · 18454 reserved, unused (Cube's SQL API until task 1.4.10, [ADR 0029](docs/decisions/0029-sql-protocol-closed.md)) · 18455 docs dev server · 18456 Keycloak's admin console (`cubebi-proxy`) |

Its Postgres holds its own sample data; nothing points at datamesh, labfordata or datalab.

## Run

```sh
cd ~/cubebi
./scripts/init-env.sh           # first time only: writes .env
docker compose up -d --build --wait
./scripts/seed-demo.sh          # once: creates the "Sales overview" dashboard
./scripts/verify.sh             # 200 checks of the whole stack (204 on a copy, 202 in CI)
```

Upgrading an install from before the platform service (when the app ran in `cubebi-web`): run
`docker compose up -d --build --wait --remove-orphans` once, so the old container gives up port 18450. The later
move of port 18450 from `cubebi-platform` to `cubebi-proxy` orphans nothing; the same command does it.

Open http://127.0.0.1:18450, the app's one address, never `localhost` (which a browser may resolve to `::1`, where
the stack does not listen and another user of the machine could; see
[getting started](docs/guide/getting-started.md)). A page load on any other accepted name is redirected there, and
Keycloak's sign-in pages answer only there. From another machine: `ssh -L 18450:127.0.0.1:18450 <this-host>`, with
the local port 18450 (a tunnel on another local port is redirected to 18450 and stops working), then open
http://127.0.0.1:18450 there. The app redirects to Keycloak and back; no data route is usable without the resulting
server-side session, and every write also requires the session's CSRF token and exact public Origin. The first deploy
creates `owner` once with a temporary password from `CUBEBI_FIRST_ADMIN_PASSWORD` in `.env`; sign in, change it, and
complete the requested e-mail and name. Chrome is the supported browser until HTTPS. Keycloak's admin console is at
http://127.0.0.1:18456/auth/admin/ (user `admin`,
password `KEYCLOAK_ADMIN_PASSWORD` in `.env`); it answers only to that exact address.

Upgrading an install to a commit that adds `.env` keys (the first administrator adds `CUBEBI_FIRST_ADMIN_PASSWORD`):
run `./scripts/init-env.sh --add-missing` first; it appends only the missing keys and prints their names.

Stop with `docker compose down`. **`docker compose down -v` deletes the data volumes** (sample
warehouse, saved reports and dashboards) and re-seeds from scratch on next start.

## Architecture

```
browser ──► cubebi-proxy (Caddy, plain HTTP on 127.0.0.1:18450)
              ├─ static React app (Explore · Reports · Dashboards · Data model)
              ├─ /internal/*     404, never forwarded
              ├─ /auth/*         realm cubebi's sign-in pages only ──► cubebi-keycloak (not published)
              ├─ 127.0.0.1:18456 Keycloak's admin console only (a second listener)
              └─ /api/*, /cubejs-api/* ──► cubebi-platform (Node/Express, TypeScript, :8080, not published)
                   ├─ /api/*          reports, dashboards, query log ──► Postgres db "bi_app"
                   └─ /cubejs-api/v1/{load,meta,sql,dry-run,cubesql,cubesql/params,
                                      convert-query,sql-filters,running-query/:id}
                        proxied with a server-signed JWT ──► cubebi-cube (:4000)
                                                              ├─ Postgres db "warehouse" (read-only role)
                                                              └─ cubebi-cubestore (pre-aggregations)
```

The Cube API secret stays on the server; the browser never sees it. Endpoints not in that list return 404. The
proxy refuses (403), on every path, requests whose `Host` header is not `localhost`, `127.0.0.1`, `[::1]` or a name
in `CUBEBI_ALLOWED_HOSTS`, so a web page cannot reach the app by pointing its own domain at 127.0.0.1; on those names
other than `127.0.0.1:18450` a page load is redirected there (307, not cached) and `/auth` is refused. It sets a
Content-Security-Policy and three other security headers ([ADR 0021](docs/decisions/0021-caddy-single-entry.md)).
It serves plain HTTP: do not expose it beyond the loopback address before HTTPS (task 6.1.5).

## The semantic layer

`cube/model/` is the single place where business logic lives:

- `cubes/` — tables, joins, measures (e.g. `revenue`, `gross_margin`) and dimensions. Marked
  `public: false`.
- `views/` — the curated surface the app shows (`sales`, `orders_overview`).
- `line_items.revenue_by_day` — a rollup built in Cube Store and refreshed hourly. Queries that
  match it show a ⚡ badge in Explore.

Cube runs in production mode and does not watch model files, and its model is built into its image. After any
change to `cube/model/` or `cube/cube.js`, run `docker compose up -d --build`. To use your own data, add a database to `db/` or point
`CUBEJS_DB_*` at it, then write cubes and views for it.

## Develop

`platform/` is the server (TypeScript); `web/` is the React client, which the proxy image (`proxy/`, Caddy) builds
and serves.

```sh
cd web && npm install && npm run dev   # http://127.0.0.1:18453 (writes refused: another Origin)
cd platform && npm install && npm test # unit tests; also npm run lint, typecheck, format:check
docker compose up -d --build platform proxy  # ship it
```

## Calling Cube directly

Port 18451 is Cube's REST API. It needs a JWT signed with `CUBEJS_API_SECRET` from `.env`
(HS256). Pass the token in the `Authorization` header to `/cubejs-api/v1/load`. The token must also carry the claim
`cubebi.role` (`viewer`, `explorer`, `developer` or `admin`), and the role decides Cube's API scopes (see
[ADR 0034](docs/decisions/0034-api-scopes-per-role.md)); without it every request gets Cube's scope refusal,
`403 {"error":"API scope is missing: …"}`.

## Not included yet

Still ahead: content permissions per report and dashboard (epic 1.6), the admin area (task 1.5.2) and HTTPS (task
6.1.5). Until HTTPS, plain HTTP keeps the loopback-cookie risks recorded in ADR 0025; do not expose the app beyond its
documented address.

Already in place: built-in roles (task 1.5.1) decide which features a person may use (Viewer, Explorer, Developer and
Admin, with the query log for Developer and Admin; see [roles and
permissions](docs/reference/configuration.md#roles-and-permissions)). Access policies on the sample model limit each
person to their own country's rows, or every country's in the group `all-countries` (task 1.4.2). Cube receives a token
for each person (task 1.4.1), so the query log names who asked.

## Project records

- [Contributing to CubeBI](CONTRIBUTING.md) covers proposals, local checks and pull requests.
- **Roadmap:** `docs/roadmap/` (milestones, phases, tasks, open decisions)
- **Decisions:** `docs/decisions/` (why it is built this way)
- **Build log:** `docs/history/build-log.md` (how it was built, including what went wrong)
- **Runbooks:** `docs/runbooks/` (rebuild from scratch, backup and restore)
- **Reference:** `docs/reference/` (exact versions, every setting, port and endpoint)
- **Working rules:** `docs/guide/workflow.md`, and `CLAUDE.md` for AI agents

## Research

`docs/cloud-vs-core/README.md` cross-references every Cube Cloud feature against Cube Core v1.8.35. It covers what
Core already provides, what has to be built, effort estimates and a phased build plan. Per-feature detail is in
`docs/cloud-vs-core/findings/`.

Docs site: https://cubebi.pages.dev. It is built from `docs/` with VitePress and redeployed by
`.github/workflows/deploy-docs.yml` on every push to `main`; other branches get preview URLs, and pushing a tag
deploys nothing.

## Licence

CubeBI's own code and documentation are released under the Apache License 2.0; the full text is in
[`LICENSE`](LICENSE). Cube Core, which CubeBI uses unmodified, is also under Apache-2.0. The research pages in
`docs/cloud-vs-core/` draw on Cube's public documentation, which stays under Cube's own terms; its local snapshot is
git-ignored and never published. The licence covers CubeBI's own work only.
