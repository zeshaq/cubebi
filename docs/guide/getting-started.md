# Getting started

CubeBI runs as one Docker Compose project. Everything is namespaced `cubebi-*` so it can share a host with
other stacks.

## Start with your role

| I want to… | Begin here | Check the result |
|---|---|---|
| Explore data and share a report | Sign in with an account allowed to save reports. In **Explore**, choose **Sales**, revenue and category. Run it, save the report and reopen it from **Reports**. [Make a dashboard](/guide/dashboards#create-a-dashboard) or [schedule the report](/guide/jobs#schedule-a-report). | Reopen the saved report with the same filters. Have a permitted reader open it with their own account and confirm that their country and cost restrictions still apply. |
| Model a business metric | See [the semantic model](/guide/semantic-model). As a Developer or Admin, open **Data model** and check where the member is used. An Admin can [edit a shared view draft](/guide/semantic-model#edit-a-view-draft). | Validate the change, inspect affected reports and review the exported YAML. Saving a draft leaves the running model unchanged. Test both permitted and refused results on a copy before applying a reviewed change. |
| Manage people and access | Follow [People and access](/runbooks/people-and-access). Assign a role, country and groups in Keycloak. Grant access to the saved report separately. | Check the account after a fresh sign-in. Test a restricted report as well as one the person can open. Review [the audit log](/guide/audit-log) and [job runs](/guide/jobs#view-jobs) as an Admin. |
| Operate a local installation | Follow [Standalone PostgreSQL](/runbooks/standalone) and check [the settings](/reference/configuration). Start with email and AI off. Compare [sizing options](/runbooks/sizing) on an isolated copy. | Verify sign-in and a representative dashboard. Check [service health](/runbooks/service-status), [monitor the worker](/runbooks/monitoring) and rehearse [backup and restore](/runbooks/backup-restore) before an upgrade. |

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
./scripts/verify.sh             # checks of the whole stack; should end with "All … checks passed."
```

On an existing install, run `./scripts/init-env.sh --add-missing` before `docker compose up`: it appends only the
generated keys `.env` lacks (never overwriting a value). Optional keys are not generated: the fourteen
`CUBEBI_OIDC_*`/`CUBEBI_COOKIE_PREFIX` keys are commented out in `.env.example` (another provider needs all five
`CUBEBI_OIDC_*` addresses plus `CUBEBI_OIDC_CLIENT_SECRET`; the platform lists missing settings and stops), and
`CUBEBI_TIME_ZONES` (default `UTC`, must include `UTC`, at most 16 names) and `CUBEBI_LINK_HOSTS` (empty by default)
come from the environment, not `.env.example`.

The standalone revenue rollup builds as one table after installation or a Cube Store reset.
Queries can wait while it builds. Run `./scripts/verify.sh` before accepting the installation.
The first successful revenue result must match PostgreSQL to the cent.

Open <http://127.0.0.1:18450>, exactly this address: it is the app's one address (decisions D-1.3-a and D-1.3-i of
the [sign-in plan](https://github.com/zeshaq/cubebi/blob/main/docs/plans/1.3-sign-in.md)). Keycloak's sign-in pages
and the app's sign-in (epic 1.3) work only there. A page load on any other name the proxy accepts (`localhost`,
`[::1]`, `127.0.0.1` without the port or with another port, a name in `CUBEBI_ALLOWED_HOSTS`) is redirected to the
same path on `http://127.0.0.1:18450` (a 307 that browsers do not cache), and Keycloak's pages under `/auth` answer
there only (403 on any other name).

**Why not `localhost`.** A browser resolves `localhost` to the IPv6 loopback `::1` as well, often first. The stack
listens on `127.0.0.1` only, so a person who types `localhost:18450` (or uses an old bookmark) connects to whatever
listens on `[::1]:18450` before any redirect can run. Another user of the machine the browser runs on could listen
there and show a look-alike of the sign-in page, or relay the real one, and so capture a password (and through a
relay, a session); the same at `[::1]:18456` with a look-alike of Keycloak's admin console, whose password is worth
more. No cookie of CubeBI or Keycloak is ever set for `localhost`, so such a listener receives none, but it can still
capture what is typed. `./scripts/verify.sh` fails while anything but `127.0.0.1` listens at port 18450 or 18456 on
this host (`./scripts/verify.sh --sockets-only` runs that check alone); it cannot see another machine, and it detects
a listener at the time it runs only, it does not prevent one. Use `http://127.0.0.1:18450` and
`http://127.0.0.1:18456`, and bookmark those.

**From another machine,** use an SSH tunnel with the local port 18450, then open `http://127.0.0.1:18450` there:

```sh
ssh -L 18450:127.0.0.1:18450 <host>
```

A tunnel on another local port (for example `ssh -L 9000:127.0.0.1:18450`) no longer works: the page is redirected to
`127.0.0.1:18450` on your machine. Through a tunnel the `[::1]` risk above belongs to your own machine, which
`verify.sh` cannot see: if `[::1]:18450` is taken there, `ssh` goes on with `127.0.0.1` alone, so open
`http://127.0.0.1:18450`, never `localhost`.

**Sign in.** The first deploy creates `owner` in realm `cubebi` once, with a temporary password from
`CUBEBI_FIRST_ADMIN_PASSWORD` in `.env`, with the `admin` role and the `all-countries` group. Open the app, sign in as
`owner`, choose a new password, then enter the e-mail address and name Keycloak asks for (the `UPDATE_PASSWORD` and
`VERIFY_PROFILE` required actions). See [The first administrator](/runbooks/rebuild#the-first-administrator)
for the once-only rule and lockout recovery. Later users are managed in Keycloak; demo users are not created on the
live install without the owner's word. Keycloak's admin console is at
<http://127.0.0.1:18456/auth/admin/> (realm `master`, user `admin`, `KEYCLOAK_ADMIN_PASSWORD` in `.env`); the proxy
accepts only `Host: 127.0.0.1:18456` there, and sign-in pages only on 18450.

For the local HTTP installation, use Chrome at `http://127.0.0.1:18450`. Safari does not keep the required
Secure cookies on plain HTTP. For a [standalone HTTPS installation](/runbooks/standalone#rehearse-https-with-local-keycloak),
use the HTTPS address supplied by your administrator. After two unsuccessful automatic sign-in attempts,
the client stops and shows the current hostname. Check that cookies are allowed for that site.
Clearing its cookies signs you out across tabs and can resolve duplicate cookies.

The client's files are public, but they show no data until `GET /api/me` succeeds. Every platform route then needs
the session except `GET /api/health`, the two sign-in GET routes and the internal query-log POST (which has its own
token). Every unsafe method also needs the session's CSRF token, the exact public `Origin` and, when the browser sends
it, `Sec-Fetch-Site: same-origin`. The client supplies these for its API and Cube calls. A session-check outage keeps
the current page and retries once after 10 seconds with a single "Try again" message; it does not redirect to sign-in.

The app's pages sit beside a navigation rail on the left: "Look" (Home, Dashboards, Reports) and, for roles that may build,
"Build" (Explore, Data model). Its foot holds the theme and the account menu (your name), and a button that collapses it
to icons; on a narrow screen the rail opens from the menu button at the top.

**Home** keeps reports and dashboards in folders. Open a folder to see what is in it; the links above its name lead back.
Use **New folder** to organize your work. You can move items and rename folders when your access permits. Only empty folders can be deleted. Folders go ten levels deep.

Admins can inspect **People** and **Groups** and open Keycloak to make changes. See [People and access](/runbooks/people-and-access).

A session ends after **30 minutes without a request**, and at most 10 hours after the password was given. The account
menu's **Sign out** ends this browser's session and makes its next sign-in require the password. Your sessions in other browsers
go on, but a later sign-in there that would reuse a Keycloak sign-in from before this sign-out also asks for the password
again. **Sign out everywhere** asks for confirmation, ends every CubeBI session of that user, revokes each browser's
Keycloak session, and makes the next sign-in in every browser require the password again.

After either action succeeds, CubeBI shows a signed-out page. You can close the tab or choose **Sign in**.
A request that finishes late leaves this page in place. If the session expires while you are still using
CubeBI, the next request for private content takes you to sign-in.

On first start Postgres seeds a sample retail warehouse: two years of orders, about 71k orders and 179k line items.
For the full procedure, including an exact copy of the original data, see the [rebuild runbook](/runbooks/rebuild).

## Ports and resources

| Resource | Value |
|---|---|
| Compose project | `cubebi` |
| Containers | `cubebi-db`, `cubebi-cubestore`, `cubebi-cube` (API), `cubebi-cube-refresh` (pre-aggregation builds), `cubebi-platform` (API, no published port), `cubebi-proxy` (the single entry), `cubebi-keycloak` (no published port), plus one-shots `cubebi-db-setup`, `cubebi-migrate` and `cubebi-realm` (run on every `up`, must exit 0; the proxy starts only after `cubebi-realm`) |
| Network | `cubebi-net`, pinned to `10.246.10.0/24` |
| Volumes | `cubebi-pgdata`, `cubebi-cubestore` |
| Web app (`cubebi-proxy`, Caddy: the client's files, and the API forwarded to `cubebi-platform`) | `127.0.0.1:18450`, plain HTTP |
| Keycloak admin console (`cubebi-proxy` second listener) | `127.0.0.1:18456` (`Host: 127.0.0.1:18456` only, realm `master`) |
| Cube REST API | `127.0.0.1:18451` (needs a JWT signed with `CUBEJS_API_SECRET` that also carries the claim `cubebi.role`, whose role decides Cube's API scopes, see [ADR 0034](/decisions/0034-api-scopes-per-role); without it the request gets Cube's scope refusal) |
| Postgres | `127.0.0.1:18452` |
| Cube SQL API (Postgres protocol) | closed since task 1.4.10: no published port (`18454` stays reserved, unused) and no sign-in ([ADR 0029](/decisions/0029-sql-protocol-closed)) |
| Web dev server / docs dev server | `18453` / `18455` |
| Internal only (never published) | `cubebi-platform:8080`, `cubebi-keycloak:8080` (its health/management port `9000` too), `cubebi-cube:4000` and `:15432` (SQL), `cubebi-cubestore:9999` |

## Everyday commands

```sh
docker compose ps                     # status
docker compose logs -f cube           # Cube logs
docker compose up -d --build platform proxy   # rebuild and redeploy the platform service and the client (in the proxy)
docker compose up -d --build cube cube-refresh   # apply model changes (built into Cube's image; ADR 0024)
docker compose up -d --build keycloak realm proxy  # realm changes (keycloak/realm/); realm re-runs and must exit 0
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
`docker compose down -v` deletes the data volumes: the sample warehouse, saved reports and dashboards.
:::

## Offline documentation

The optional documentation service uses the same port as the docs development server. From the repository root, start it on its own with

```sh
docker compose -f docker-compose.docs.yml up -d --build --wait docs
```

Open [the local guide](http://127.0.0.1:18455/). To run it with the full stack, use
`docker compose -f docker-compose.yml -f docker-compose.docs.yml up -d --build --wait` instead.
Use the same file arguments for later Compose operations.

Building downloads the pinned base images and locked npm packages. For an offline host, save the built
`cubebi-docs:local` image with `docker image save`, transfer it alongside the Compose file, and load it with
`docker image load`. Start with `--no-build --pull never` in place of `--build`. The read-only server binds to
loopback, has its own network and serves the public pages without authentication. The site works without internet
access. Links to external sites still need connectivity. The offline build omits Git timestamps.

## Developing

```sh
cd web && npm install && npm run dev     # UI on :18453; writes are CSRF-refused (its Origin is not 18450)
cd platform && npm install && npm test   # the platform service's unit tests (also: lint, typecheck, format:check)
cd docs && npm install && npm run dev    # this docs site on :18455
```

## Querying with SQL

Cube's SQL API (the Postgres wire protocol) is closed since task 1.4.10
([ADR 0029](/decisions/0029-sql-protocol-closed)): its port is not published and every sign-in is refused, so no
Postgres client or BI tool connects to CubeBI's Cube. Semantic SQL still works per person through the REST API, in the
app's session of a Developer or an Admin (the permission `cube.semantic-sql`,
[ADR 0031](/decisions/0031-roles-and-permissions)): `POST /cubejs-api/v1/cubesql` with `{"query": "SELECT channel, MEASURE(revenue) FROM sales GROUP BY 1"}`
(and `cubesql/params`, `convert-query` and `sql-filters`), which the platform forwards with the person's own Cube token.
SQL tools reach governed data through DataMesh (decision O17).

## Stop waiting for a query

In Explore, a report or a dashboard tile, choose **Stop waiting** to stop polling and ask CubeBI to remove your
outstanding work from Cube’s queue. The button appears after 30 seconds for most results. Leaving the view or
changing your query after that notice also requests cancellation. Delivery is best effort, especially when you close
the browser. Use **Retry** or **Try again** for a fresh attempt.

A database statement that already started can keep running. In a test with two viewers and one blocked query, Cube
removed one entry while PostgreSQL still showed an active lock wait. The second viewer got their answer on retry.
You can cancel only your own session’s requests.

## Query log

[Query history](query-history) records successful and failed requests on a best-effort basis. It shows status, API,
duration and pre-aggregation use when those measurements are available. The stored query summary contains selected
member names and counts of filters and time dimensions. SQL and error text are replaced with `[redacted]`.
The log omits filter values to keep data entered by users out of the saved summary. Developers and Admins can request generated SQL separately in Explore under their current
permissions. Opening a history entry cannot recover the original SQL.

Developers and Admins with `query-log.read` can request recent failures at
`GET /api/query-log?limit=100&status=error`. Viewers and Explorers receive `403`.
See [Roles and permissions](/reference/configuration#roles-and-permissions).

## Edit a saved query in Explore

On a phone, the report title, save controls and results appear first. Choose **Fields** to open the field list
and search it, **Design** to edit the chart or filters, and **Preview** to return to the result.
**Hide fields** collapses the list without clearing your choices.

In Explore, type or paste filter values separated by commas. Press Enter or move to another
field to apply the full list. Changing only the row limit keeps the saved report’s time zone,
offset, segments and filters. Explore identifies filters it cannot edit. You can remove one
explicitly or leave it in the query.

## Explore with Semantic SQL

Developers and Admins can choose **Semantic SQL** in Explore. Try this query against the sample data.

```sql
SELECT channel, MEASURE(count) AS orders
FROM orders_overview
WHERE channel = :ch
GROUP BY 1
```

Choose **Find parameters**, select the string type for `ch`, enter `Web` and press **Run** or Ctrl+Enter.
Each parameter takes one value. On a saved report choose **Apply parameters** to run with edited values. Use **Set as default** to store a value with the report. People with
access to the SQL report can read defaults. Enter a report name and save after a successful run.
Open a saved report from Reports, then choose **Edit SQL** to change its statement.

For statements without parameters, **Edit as fields** asks Cube for the corresponding builder query.
Check the preview and row limit before starting a new report. The reverse direction checks that Cube
can convert the statement back to the same fields. If a query cannot make that round trip, you can
start with blank SQL. Converting never changes the original saved report.

To use a parameter on a dashboard, add a filter and open the SQL tile settings. Under **SQL parameter
controls**, select a matching equality filter for the parameter. Pick one value. Without a mapping, the tile uses the
report default or prompts for a missing value. Exclude the tile from other active controls that
require a SQL rewrite. The current Cube version cannot rewrite a statement containing placeholders.

## Limitations today

Sign-in, server-side sessions and roles are in place. The realm role decides which features a person may use (task
1.5.1, [Roles and permissions](/reference/configuration#roles-and-permissions)): a Viewer reads and runs dashboards and
reports, an Explorer also saves them, and the generated SQL, semantic SQL and the query log need Developer or Admin. Content
permissions are enforced ([ADR 0041](/decisions/0041-content-permissions)). Owners, Admins and people with full access and a writable role can manage grants through the [HTTP API](/reference/http-api#content-permissions). The app also offers [sharing controls](#sharing). A person can only use the content controls their access level allows. A report written in Semantic SQL runs for a Developer or Admin only,
and a dashboard's date range does not apply to its tile. Cube
receives a short-lived token for each person since task 1.4.1 ([ADR 0028](/decisions/0028-per-user-cube-tokens)), and
since task 1.4.2 the access policies use it on the sample model: each person sees their own country's rows (the group
`all-countries` every country's), and only the group `finance` sees the true cost and margin
([access policies](/reference/configuration#access-policies-of-the-views)). The app is bound to `127.0.0.1`, serves plain
HTTP and must not be exposed beyond the loopback address before HTTPS arrives with task 6.1.5
([ADR 0021](/decisions/0021-caddy-single-entry)). Another local user's loopback listener can receive or replace the
session cookie until then ([ADR 0025](/decisions/0025-sign-in-and-sessions)).


## Sharing

Choose **Only me** or **Everyone can view** when saving a new item at the top level. Subfolders inherit access from their parent. Admins can still open private content. During **View as** with a lower role, the app explains when creating content requires full access for everyone.

Open **Share** on a report, dashboard or folder you fully control. Look up an exact username after the person has signed in once, enter a group name exactly as it appears in Keycloak, or choose everyone. Select view, edit or full access. A person's role still limits what they can do. Removing a direct grant can leave inherited access in place. Review who gains access before moving an item into a shared folder.

**Shared with me** on Home lists items shared directly with you or one of your groups. Open a shared folder to see its contents. If a link no longer opens, ask the owner to check your access. Sharing a dashboard does not automatically share its reports. Even when both are shared, each person sees only the rows and measures their own data policies permit.
