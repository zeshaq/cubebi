# ADR 0031: Built-in roles and the permission matrix

**Status:** Accepted · **Date:** 2026-12-14 · **Applies from:** epic 1.5, package 1 (task 1.5.1)

**Later (2026-12-19):** since task 1.4.8 the claim that carries role names and the provider's name for each role are settings (defaults `roles` and the roles' own names); the rules below apply to the mapped names unchanged ([ADR 0035](/decisions/0035-identity-provider-settings)).

**Later (2026-12-18):** since task 1.4.5 the role reaches Cube as the token's `cubebi.role`, for its API scopes only, and "no data widening" is held by the checks [ADR 0034](/decisions/0034-api-scopes-per-role) names; this record's decision is not rewritten.

**Later (2026-12-21):** since task 1.6.1 the saved charts are reports: in the table below read `/api/reports` for `/api/charts` and
`#/reports/<id>` for `#/chart/<id>`. `cube.semantic-sql` has a second use, saving a report whose query is Semantic SQL, decided in
the route from the body and not by the gate, and the client now uses `cubesql` to run such a report
([ADR 0039](/decisions/0039-report-object)). This record's decision is not rewritten.

**Later (2026-12-23):** since task 1.6.3 a second rule runs after the gate: content permissions decide which report, dashboard or folder the
person may view, edit or manage, capped by the role ([ADR 0041](/decisions/0041-content-permissions)). The table below is unchanged.

## Context

Realm `cubebi` has carried the realm roles `admin`, `developer`, `explorer` and `viewer` since its first script
([ADR 0023](/decisions/0023-realm-as-versioned-scripts)), and the client `bi-platform` writes them into the ID token as
the claim `roles` (its scope holds these four only, `fullScopeAllowed` off, so no other realm role reaches the claim).
The platform stored the strings of that claim in the session row and returned them from `GET /api/me`, and no route
looked at them: every signed-in person could read and write every chart and dashboard, read the whole query log, and
send every Cube request the proxy forwards, the generated SQL and the model's internals (`meta?extended`) included.

Three owner decisions of 2026-12-14 settle what a role means:

- **D-1.5-a.** A person who signs in with none of the four roles is treated as a **Viewer**, and so is one whose `roles`
  claim is missing, is not a list, holds an entry that is not a string, or holds no known role. Unknown string entries
  are ignored. (Offered against "No access".)
- **D-1.5-b.** The permission matrix. Roles stack, and the highest role a person holds counts. Viewer: view dashboards
  and charts, and run their queries. Explorer: also the Explore page, saving, editing and deleting charts and dashboards.
  Developer: also semantic SQL (by D-1.5-f), the generated SQL, dry runs, the Model page and the query log. Admin:
  everything, including the admin area (task 1.5.2) and the audit search (task 1.7.2). (Offered against "Query log
  admin-only".) As decided first, semantic SQL was the Explorer's.
- **D-1.5-f.** Semantic SQL (`cube.semantic-sql`: `cubesql`, `cubesql/params`, `convert-query`, `sql-filters`) is the
  Developer's, not the Explorer's. (The owner's answer "SQL to Developer", offered against "Known limit for now" and
  "Refuse EXPLAIN only", after the package 1 build found what `EXPLAIN` shows; the reason is in the section "Semantic
  SQL is the Developer's" below.) An Explorer keeps the Explore page and
  saving.

A role decides which features of CubeBI a person may use. Which rows they see stays the access policies' in Cube
([ADR 0030](/decisions/0030-access-policies)), whatever the role.

## Decision

- **One place for the claim.** `platform/src/roles.ts`, beside the groups and country rules of
  `platform/src/cubeIdentity.ts`, holds the claim's name (`roles`), the order of the four roles and the rules:
  the sorted known roles of a list of strings, exact and case-sensitive (`Admin` and `/admin` are not roles), and an
  empty list for anything else (`["admin", 7]` is `[]`). `idClaims` stores that result in the session row at sign-in and
  at every session check. The role of a request is derived on **every request** from the row by the same rules: the
  highest role held, or Viewer for none.
- **One permission table in code** (`platform/src/permissions.ts`). Named permissions, each with the lowest role that
  holds it: `signed-in`, `content.read`, `cube.query`, `cube.meta`, `cube.cancel` (Viewer); `content.write` (Explorer);
  `cube.semantic-sql`, `cube.sql`, `cube.meta-extended`, `query-log.read` (Developer; `cube.semantic-sql` by D-1.5-f);
  `admin` (Admin, no route yet). One entry per method and route pattern of the platform's routes (`HEAD` listed beside `GET`, with the same
  permission), with the patterns in one list the route registrations use too; and one Cube entry per member of the proxy's
  `CUBE_PATHS`. The full table is in the [configuration reference](/reference/configuration#roles-and-permissions).
- **Fail closed on routes (rule 1).** A gate, mounted after the session middleware, default deny and the CSRF check and
  before every route, passes the four public pairs and then matches the request with the router's own matcher. No
  matched entry: the gate's own `404 {"error":"Not found"}`, the body the tests already pinned, naming nothing. A matched
  entry above the role: `403 {"error":"Not allowed for your role"}`, `no-store`, the same body for every route and role, so
  a refusal never names the role needed or the person's (rule 5). The client keys its message on that body, never on the
  status alone, since the CSRF refusal is a 403 too.
- **The permission is decided on the string that is acted on (rule 2).** The generic Cube route is "decided in the
  proxy": the gate passes it to the proxy's handler, which decides on the **decoded** path it forwards, never the raw
  URL (`%73ql` is `sql`, `cubesql%2Fparams` is `cubesql/params`). `forwardToCube` takes the decided permission as a
  required argument and forwards nothing without one the role holds, so a later route cannot forward undecided. `meta`
  needs `cube.meta` only with **no query string at all** (an empty `?` counts as one) and `cube.meta-extended` with any:
  Cube parses the query string with Express 4's `qs`, which reads `extended[]=1` and `extended%5B%5D=1` as `extended`,
  while the platform parses with Express 5's simple parser, so a decision that read the keys could be passed by a
  spelling the two parse differently. The client sends `meta` without a query string, so nothing breaks.
- **No data widening (rule 4): a role never reaches Cube.** The token the platform signs for Cube
  ([ADR 0028](/decisions/0028-per-user-cube-tokens)) is unchanged; no access policy and nothing in `cube/` changes. A
  role only removes features; it can never add rows or unmask a member.
  **Later (ADR 0036, 2026-12-19):** a role decides which features a person may use; the admin role holds one feature,
  "view as", that reads CubeBI's own data as any context, audited (task 1.4.6,
  [ADR 0036](/decisions/0036-view-as)). The decision's own text above is not rewritten.
- **The client follows the server (rule 6).** It hides what the role cannot use from the `permissions` `GET /api/me` now
  returns (with `role`), never from role names: the Explore page and the save, edit, delete and "add to dashboard"
  controls without `content.write`, the "Generated SQL" tab and the Model page without `cube.sql`. A role without
  `content.write` opens a saved chart in a new read-only chart view (`#/chart/<id>`), and a Viewer's dashboard date range
  is applied to the view without saving. Hiding is convenience; the gate is the control.
- **Semantic SQL is the Developer's (D-1.5-f).** See the next section for the reason. No page of the client uses the
  four routes, so nothing in the client changes for it.
- **The first administrator.** `verify.sh` checks that the account the marker `cubebi_first_admin` names holds the realm
  role `admin` among its effective realm roles, at every live verify, so a lowered first administrator shows (a deleted
  account passes with an information line, as the other first-administrator checks do).

## Semantic SQL is the Developer's

D-1.5-b first gave semantic SQL to the Explorer and the generated SQL to the Developer. The package 1 build found that
the two overlap: **cubesql's `EXPLAIN` showed an Explorer the generated SQL for some statements.** Checked on slot 1's
copy (2026-12-14, Cube 1.8.35, as `demo-explorer` through the proxy, while `cube.semantic-sql` was still the
Explorer's): for a statement cubesql turns into a Cube query (`EXPLAIN SELECT channel, MEASURE(revenue) FROM sales
GROUP BY 1`, also with a filter, an order and a limit, or a subquery it flattens), `EXPLAIN`, `EXPLAIN ANALYZE` and
`EXPLAIN VERBOSE` show only that Cube query (its measures, dimensions, filters and order). For a statement cubesql pushes
down as SQL (a function or a `CASE` on a member, such as `EXPLAIN SELECT UPPER(city) AS c, MEASURE(revenue) FROM sales
GROUP BY 1`), the plan holds the **generated SQL**: on the warehouse, the model's tables, joins and measure expressions
(`sales.order_items` joined to `orders`, `products` and `customers`, `quantity * unit_price * (1 - discount)`), or, where
the pre-aggregation serves it, the Cube Store table `prod_pre_aggregations.line_items_revenue_by_day` and its columns.
The access policy's row filter appears as a condition with a placeholder (`"customers".country = $1`); no value and no
row is shown, so it widened what an Explorer learned about the model, not the data they saw.

The gate cannot refuse `EXPLAIN` alone without reading the SQL text, and rule 2 rules out decisions on parsing that Cube
may do differently. The owner
chose between leaving it as a known limit, refusing `EXPLAIN` only, and moving semantic SQL to the Developer, and chose
the last (D-1.5-f): the permission `cube.semantic-sql` and its four routes need Developer, decided on the decoded path
as before, so no SQL text is read and the Developer, who holds the generated SQL anyway, is the lowest role that can send
`EXPLAIN`. An Explorer, a Viewer and a person with no role get the gate's `403 {"error":"Not allowed for your role"}` on
every spelling of the four routes (`cubesql%2Fparams` included). No page of the client uses them; the coming semantic SQL
tab (task 2.7.3) and the AI agent's `query` tool (task 3.2.2) plan with them, and their tasks decide how they meet this
permission.

## Consequences

- Every request after the public pairs is allowed or refused by the role, from one table: a route added without an
  entry answers 404 to everyone, and the unit tests fail (they walk the Express router and compare it with the table,
  and compare the Cube entries with `CUBE_PATHS` exactly).
- **The Model page is hidden for display only.** It reads plain `meta`, which every role needs for its charts; what it
  shows is what every person's charts already rely on. The model's internals behind `meta?extended` are refused by the
  server below Developer.
- **A change of role takes effect at the next session check**, raised or lowered: at most about 70 seconds
  ([ADR 0025](/decisions/0025-sign-in-and-sessions)), on the first request once a minute has passed. Nothing caches a
  role beyond the session row. A row written before this change holds the strings the old code kept and is read by the
  new rules, so its role can only be one its stored strings name; its first check after the deploy rewrites it by the
  rules (the same window as for groups in ADR 0028). The owner accepted that window with the plan. This is the server;
  the client reads the permissions once per page load, so an open page keeps the old role's navigation and controls
  until it is reloaded (the server still allows and refuses by the new role).
- **A Viewer can still send any `load` query through the API**, not only the queries of their dashboards: a role limits
  features, not data, and the rows stay the policies'. Task 1.4.5 adds API scopes inside Cube itself
  (`contextToApiScopes`: who may use `meta`, `data`, `sql`, `jobs`), so that Cube, not only the platform, refuses what a
  role does not hold. That needs a decision on what the token carries, which this record leaves to task 1.4.5.
- **`load` still names the pre-aggregation table to every role.** Cube's answer to `load` carries
  `usedPreAggregations`, keyed by the Cube Store table of the pre-aggregation that served the query
  (`prod_pre_aggregations.line_items_revenue_by_day`, one of the things cubesql's `EXPLAIN` showed, above), and the
  Explore page shows the table's name beside the result (an Explorer's page; a Viewer gets the name in the `load`
  answer through the API). The gate decides on the route, not on what Cube's answer holds, and `load` is a Viewer's.
  The key is a table's name; the routes that return generated SQL need `cube.sql` and `cube.semantic-sql` (the
  section above). What else Cube puts in a `load` answer was not probed.
- `HEAD` of a route answers as its `GET`; any method the table does not list for a pattern (also `OPTIONS`, and `HEAD`
  of the public `GET /api/health` with a session) is the gate's 404.
- The API tests' users now need roles: `scripts/test-api.sh` gives each the lowest role its tests need and adds five role
  users and `tests/api/roles.mjs`, which checks the whole table as each role, the unmatched and encoded requests, that
  refusals change no content, and a role raised and lowered. That adds kcadm runs (each starts a JVM) and time to CI's
  `stack` job, whose limit goes from 20 to 30 minutes (since plan 1.4 package 10 the API tests run in CI jobs of their own,
  `api`, and `stack`'s limit is 15 minutes). On slot 1's copy (2026-12-14, the same host, one after the
  other) the API stage of the rehearsal took 552 s for the unchanged `HEAD` and 866 s with this change: the role program
  155 s, the five users and twelve role assignments 26 s (users created 67 s against 41 s), the clean-up of the five
  more users about 4 s, and the rest the host's own variance between the two runs (the unchanged session cases took 443 s
  against 349 s, the matrix 118 s against 83 s). The change adds 33 `kcadm.sh` runs to the API stage (5 user creations,
  12 `add-roles`, 6 for the two role changes, 10 for deleting the five users) and 2 to each `verify.sh` run.
- The audit log of refusals is plan 1.7 package 1's; content permissions per object are task 1.6.3; custom roles and
  DataMesh's claim names (task 1.4.8) are out of scope. Task 1.4.8 points the claim names of `roles.ts` and
  `cubeIdentity.ts` at DataMesh's in one place.

## Alternatives considered

- **No access for a person without a role** (D-1.5-a's other offer): safer by default, but locks out every user created
  without a role; the owner chose Viewer.
- **The query log for administrators only** (D-1.5-b's other offer): the owner chose Developer.
- **Deciding the Cube permission on the raw URL, or `meta` by the keys of the query string**: both let a spelling that
  Cube reads differently pass under a lower permission (rule 2).
- **A role claim in the Cube token, with checks in `cube.js`**: widens what reaches Cube and changes the token of
  ADR 0028; left to task 1.4.5.
- **Hiding in the client only**: not a control; the gate is.
- **Semantic SQL for the Explorer, with `EXPLAIN`'s generated SQL as a known limit** (D-1.5-f's first other offer): an
  Explorer would see the model's tables, joins and measure expressions, which D-1.5-b gives to Developers; the owner
  chose to move semantic SQL instead.
- **Refusing `EXPLAIN` only, below Developer** (D-1.5-f's second other offer): needs a decision on the SQL text, which
  rule 2 rules out (the platform would parse a statement Cube may read differently).
