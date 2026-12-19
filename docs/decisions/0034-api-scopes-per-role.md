# ADR 0034: API scopes per role inside Cube

**Status:** Accepted (D-1.4-k and D-1.4-l answered by the owner on 2026-12-18) · **Date:** 2026-12-18 · **Applies
from:** epic 1.4, package 7 (task 1.4.5) · **Changes:** [ADR 0028](/decisions/0028-per-user-cube-tokens) (the token's
payload) and [ADR 0031](/decisions/0031-roles-and-permissions) (how "no data widening" is held)

## Context

Since task 1.5.1 a person's role decides which features of CubeBI they may use, and the platform's gate refuses
everything above it before a request reaches Cube ([ADR 0031](/decisions/0031-roles-and-permissions)). Cube itself
served every scoped route to every valid token: its default scopes (`graphql`, `meta`, `data`, `sql`) applied to all.
Task 1.4.5 asks Cube to refuse, on every scoped route, an API scope the person's role does not hold, through the hook
`contextToApiScopes`, and to fail closed for a token that names no role. Cube can only decide scopes from what the token
carries, and the token carried no role (ADR 0028, ADR 0031's rule "a role never reaches Cube").

The owner answered two questions on 2026-12-18 ("yes to all", each with the option the plan was written for):

- **D-1.4-k: the role reaches Cube, in the token, for API scopes only.** The platform adds one claim, `cubebi.role` (one
  of `viewer`, `explorer`, `developer`, `admin`: the role the gate decided for the request's session), to the token it
  signs for Cube, and `cube/cube.js` maps the role to scopes. The other offer, a list of scopes in the token, also sends
  what the role decides to Cube, and lets any holder of the signing secret name its own scopes with nothing in Cube to
  say what a role may hold. The claim sits under `cubebi`, not `cubeCloud`, so that nothing Cube reads by itself (groups,
  user attributes, access policies) changes meaning. It rewords items 8 and 12 of the security page's "What must never
  change". The third offer was to leave the task unbuilt and keep the gate as the only control.
- **D-1.4-l: what the answer to `load` tells a Viewer stays a recorded limit.** The answer holds, beyond the rows and
  their annotation, the query as Cube ran it (so the row filter of the person's own policy with their own country),
  the pre-aggregation that served it, and descriptive fields (the list the plan put to the owner, and what the probe
  below found). They tell a person the shape of their own restriction and names of the model, never a row they may not
  see, and nothing is removed from answers. The other offer, the platform removing the policy's filter and the
  pre-aggregation's id from answers to people below Explorer, would read and rewrite every `load` answer in the proxy:
  a package of its own.

## Decision

**Later (ADR 0036, 2026-12-19):** under a view-as context (task 1.4.6, D-1.4-y, [ADR 0036](/decisions/0036-view-as)) the
token carries the role the gate decided for the request; under a view-as context, the admin's own role, while the gate
decides with the context's: by design two roles within one request, an exception to the sentence "so the gate and Cube
never decide on two different roles within one request" below, taken by the orchestrator for the owner. It only ever
gives Cube the higher role of a person who really holds it, and the admin role's scopes hold every lower role's (fact (e)
of plan 1.4 package 8). The decision's own text is not rewritten, and the comment at the scopes hook in `cube/cube.js`
is read with this exception.

**The token.** The payload the platform signs for Cube is exactly `{ sub, cubeCloud: { groups, userAttributes },
cubebi: { role }, iat, exp }` (`platform/src/cubeIdentity.ts`). The role is the value the gate compared for that
request, from the same session row (`platform/src/cubeProxy.ts` passes it to the signer), so the gate and Cube never
decide on two different roles within one request. Nothing else is added; the lifetime stays five minutes; a role change
still takes effect at the next session check.

**The hook.** `contextToApiScopes` in `cube/cube.js`, between the marker comments `api-scopes: begin` and `api-scopes:
end`, maps the role alone:

| Role in the token | Scopes | Routes that opens in Cube |
|---|---|---|
| `viewer`, `explorer` | `meta`, `data` | `load`, `meta` (both forms), `cubesql` for plain statements only, `cubesql/params`, `dry-run`, `graphql-to-json`, `pre-aggregations/can-use` |
| `developer`, `admin` | `meta`, `data`, `sql` | also `sql`, `convert-query`, `sql-filters`, and the `cubesql` statements Cube pushes down |
| anything else: no `cubebi` claim, a claim that is not an object, a role that is not exactly one of the four strings | none | every scoped route refused |

The role is looked up in a table with no inherited keys (`__proto__`, `constructor` and `toString` get nothing); the hook
returns a new list on every call, never throws (a throw would be Cube's 500), never takes a scope from the default list
Cube hands it, and reads nothing but `cubebi.role`. `graphql` and `jobs` are given to no role: the platform forwards no
route of theirs and nothing in CubeBI uses them.

**The backstop.** Both Cube services set `CUBEJS_DEFAULT_API_SCOPES: meta,data` in `docker-compose.yml`. With the hook
defined it restricts nothing (Cube only passes it to the hook); a `cube.js` deployed without the hook would still not
open `sql`, `graphql` or `jobs`.

**Where the claim is read.** Only in the marked block: `tests/cube/api-scopes-hook.test.mjs` fails on the name
`cubebi` anywhere else in `cube/cube.js` or anywhere under `cube/model/`, and when it finds no block, more than one, or
no model file. So no access policy, model file, `contextToGroups` or `queryRewrite` reads the role, and it cannot add
rows or unmask a member; `verify.sh` also checks that one identity gets the same rows and the same masked members on
`load` as `viewer` and as `admin`. These two checks take the place of ADR 0031's proof "a role never reaches Cube".

### What Cube does, read from its code (step 1 of the plan)

From Cube 1.8.35's installed code (`@cubejs-backend/api-gateway`, `dist/src/gateway.js` and `sql-server.js`; file and
line in the build log). The table is not a documented contract of Cube.

| Route | Scope Cube asserts |
|---|---|
| `GET`/`POST /v1/load`, `/v1/subscribe` | `data` |
| `GET`/`POST /v1/sql` (and its `format=sql` form) | `sql` |
| `GET`/`POST /v1/sql-filters` | `sql`, then `meta` |
| `GET`/`POST /v1/dry-run` | `data` |
| `POST /v1/convert-query` | `sql` |
| `DELETE /v1/running-query/:id` | none |
| `GET /v1/meta` (plain and `?extended`) | `meta` |
| `POST /v1/graphql-to-json` | `meta` |
| `POST /v1/cubesql` | `data`, before the body is read |
| `POST /v1/cubesql/params` | `data`, then `meta` |
| `POST /v1/pre-aggregations/can-use` | `meta` |
| `POST /v1/pre-aggregations/jobs` | `jobs`, before the body is read |
| `/graphql` | `graphql` |
| `/readyz`, `/livez` | none (no token) |
| `/cubejs-system/…`, `/v2` | not registered here (only with a playground secret, or Cube's internal native gateway) |

The SQL interface behind `cubesql` calls back into the gateway: `meta` (scope `meta`) and `sqlApiLoad` (`data`) for a
plain statement; `sql` and `preAggregationMatch` (both `sql`) for a statement Cube pushes down, before the access
policies and the query hook run; `stream` and `sqlGenerators` assert none (they are reached only after the route's own
`data`). The refusals: no token `403 {"error":"Authorization header isn't set"}`; a value that is not a JWT, a JWT
signed with another secret or an expired one `403 {"error":"Invalid token"}`; a missing scope `403 {"error":"API scope
is missing: <scope>"}` (whose body may carry a request id in development mode or for a playground token, neither of which
CubeBI uses). Cube calls the hook on every scope check, with the security context and its default list, with no cache;
a result that is not a list, or a scope name it does not know, is a 500. An empty `CUBEJS_DEFAULT_API_SCOPES` is an
empty list (every scoped route refused without a hook); an unknown name in it is inert.

### What scopes cannot do

- A plain `cubesql` statement, `cubesql/params` and `dry-run` share `data` with `load`; extended metadata,
  `graphql-to-json` and `pre-aggregations/can-use` share `meta` with plain metadata. For those the line between roles
  stays the platform gate's alone. A Viewer can still send any `load` query the policies allow (ADR 0031's first limit,
  now worded so).
- A `cubesql` statement that Cube pushes down needs `sql`, so a token below Developer gets the scope refusal for it
  inside Cube too. Seen on a copy: `SELECT SUM(1) AS v FROM sales` answers a `viewer` or `explorer` token 200 with an
  error line `Internal Error: API scope is missing: sql`, and a `developer` or `admin` token 200 with an error line
  holding the query hook's refusal (it names no member of a view). `EXPLAIN SELECT UPPER(city) AS c, MEASURE(revenue)
  FROM sales GROUP BY 1` answers a `viewer` token 200 with the error line `Internal Error: API scope is missing: sql`,
  and a `developer` token 200 with cubesql's schema line and no error line.
- The cancel route asserts no scope: any token Cube's own check accepts is served there, with or without a role.

### The `load` answer (D-1.4-l), as probed

The probe on the final copy read every key of the answer at every depth, by name and type (never a row value), for
three identities (Germany outside `finance`; `all-countries` with `finance`; one that matches only the fail-closed
policy), each for a query `revenue_by_day` serves and one it does not, and the error answers. The list is in the
build log's entry for task 1.4.5; in short:

- A served `load` answer holds `query` (`measures`, `dimensions`, `timeDimensions`, `filters`, `order`, `limit`,
  `timezone`, and `rowLimit`), `annotation` (per member: title, short title, type, format, description, drill members),
  `data`, `lastRefreshTime`, `usedPreAggregations` (keyed by the Cube Store table, with `preAggregationId`, `type` and
  `lastUpdatedAt`), `dataSource`, `dbType`, `extDbType`, `external` and `slowQuery`. `query.filters` holds the row filter
  of the person's own policy: `sales.country equals <their country>`, or for the fail-closed policy the filter that
  holds for no row (`set` and `notSet` together); nothing for an unrestricted person.
- Not in the answer, although the list put to the owner named them: `maskedMembers` (a masked member is seen only as
  nulls in the rows), `queryType`, `pivotQuery` and `total` (those are Cube's for other forms of query).
- Keys D-1.4-l did not name, reported to the owner: `query.rowLimit` (Cube's own row limit); `type` (`UserError`) beside
  `error` on a 400 answer; `requestId` on cubesql's error lines (Cube's own id of that request, with a `-span-N`
  suffix, also outside development mode); and the hidden-member error, which carries a link to Cube's documentation
  (a host name). None holds SQL, a table or column of the warehouse, an address, a connection setting, an environment
  value or another person's subject; the database error seen (a NUL character in a filter) carries only Postgres's
  message, `invalid byte sequence for encoding "UTF8": 0x00`. "Continue wait" was not provoked.

## Consequences

- **The route and scope table is not a documented contract of Cube.** A Cube upgrade re-checks it with this record's
  table (item 11 of "What must never change"), with `verify.sh`'s scope checks and the role program's `scope` lines.
- **A roll-back of the platform alone** (a platform from before this change beside a Cube with the hook) leaves every
  proxied request refused by Cube, `403 API scope is missing: …`: the client shows its ordinary error state for that
  403. Roll back both together. Between the recreation of Cube and of the platform at a deploy, a token signed by the
  old platform has no role and is refused for some seconds.
- **Anything else that signs a token for Cube must add the claim.** `verify.sh` and `scripts/test-api.sh` sign their
  own (each with the lowest role its requests need: the data checks, the access identities and the matrix
  `developer`, for the statements Cube pushes down). A deployment that signs its own tokens for this Cube must add
  `cubebi.role`. A `verify.sh` from a branch older than this change fails against a stack that has it until `main` is
  merged into that branch. The failure of a missed signer is a refusal, never an opening.
- **The four token-refusal checks of `verify.sh` match Cube's token-refusal text**, and the forged and the expired
  token name the role `admin`: otherwise the scope refusal (also a 403) would keep them green on a Cube that no longer
  verified tokens. No list of accepted refusals (in `verify.sh` or `tests/api/access-lib.mjs`) holds the scope
  refusal's text. A control with Cube's token verification defeated is not run: it needs a custom `checkAuth` or
  `CUBEJS_DEV_MODE`, which hard rules 3 and 4 forbid, on a copy too.
- The scope refusals of `verify.sh` leave rows for made-up `apitest-verify-scope-…` subjects in the query log on every
  run (Cube's logger reports a scope refusal as `Forbidden`).

## Alternatives considered

- **A list of scopes in the token.** Sends the same decision to Cube, but lets any holder of the signing secret name
  its own scopes, with nothing in Cube to say what a role may hold. Not taken (D-1.4-k).
- **No task: the gate as the only control.** Leaves every scoped route open to every valid token inside Cube. Not
  taken (D-1.4-k).
- **Removing the policy's filter and the pre-aggregation's id from `load` answers below Explorer.** A proxy that reads
  and rewrites every answer; a package of its own. Not taken (D-1.4-l).
