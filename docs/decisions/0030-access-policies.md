# ADR 0030: Access policies on the sample model: own country's rows, finance's measures

**Status:** Accepted, completed by its G1 fix round (the `queryRewrite` hook) · **Date:** 2026-12-13 · **Applies
from:** epic 1.4, package 2 (task 1.4.2) · **Amends:**
[ADR 0023](/decisions/0023-realm-as-versioned-scripts) (the first administrator gets a group)

## Context

From task 1.4.1 ([ADR 0028](/decisions/0028-per-user-cube-tokens)) every call the platform forwards to Cube carries a
token for the person: `sub`, `cubeCloud.groups` (a sorted list, empty when the person is in no group or the claim is
malformed) and `cubeCloud.userAttributes.country` (only when the session has one). Task 1.4.10
([ADR 0029](/decisions/0029-sql-protocol-closed)) closed the shared SQL login, so the token is the only way in. Task
1.4.2 uses it on CubeBI's own sample data (governed data goes through DataMesh, O12): a person sees only their own
country's rows (every row in the group `all-countries`), and `cost`, `gross_profit` and `gross_margin` are masked for
anyone outside the group `finance`, while a `finance` person still sees only their own rows.

Cube 1.8.35 combines access policies **per member** (`server-core/dist/src/core/CompilerApi.js`,
`applyRowLevelSecurity`): a member's rows are the OR of the row filters of the policies that grant it (a policy without
a row filter imposes none), and a member is masked when any granting policy lists it under `member_masking` unless some
granting policy gives it full access with no row filter. Full access *with* a row filter renders
`CASE WHEN <filter> THEN value ELSE mask END`, which for an aggregate measure is rendered fully masked unless the
filter names only members the query groups by. The plan therefore started with a spike (approach step 1), with the
question whether "true values, but only own rows" for `finance` can be expressed at all.

## Decision

- **Two groups.** `finance` (since the realm's first script) unmasks the three measures; `all-countries` (new, the realm
  script `0005_all_countries.sh`) lifts the country filter. Neither implies the other. The groups reach Cube as
  `cubeCloud.groups`; `contextToGroups` in `cube/cube.js` is unchanged. One hook is added beside the policies, for what
  they cannot hold alone: `queryRewrite` (below).
- **The policies are disjoint by their conditions.** Each policy has `conditions` that decide, from the token alone,
  which identity it is for, so a `finance` person never matches a policy that masks. On the view `sales`, in this
  order:
  1. `group: "*"`, the person has a usable country and is not in `finance`: every member, the three measures masked
     (`member_level.excludes` and `member_masking.includes`), rows where `country` equals the person's.
  2. `group: all-countries`, not in `finance`: the same members and masks, every row.
  3. `group: finance`, the person has a usable country: every member unmasked, rows of the person's country.
  4. `group: all-countries`, in `finance`: every member unmasked, every row.
  5. `group: "*"`, no usable country and not in `all-countries`: the three measures masked and a row filter that can
     hold for no row (`country` set **and** not set). The answer is empty, never an error and never all rows (rule 2
     of the plan); the masks are defence in depth, so that a fault in the filter could never show the measures.

  `orders_overview` has policies 1 (unmasked), 2 (`all-countries`, every row) and 5 (unmasked, no row): nothing in it
  is masked, so `finance` changes nothing there. The cubes stay `public: false`; a query naming a cube is refused.
- **Guarded conditions.** A YAML `{…}` expression is a Python subset (no comparison, no `in`), transpiled to
  JavaScript; a condition must return a boolean, and Cube evaluates every policy's conditions on every request, also
  to decide what `meta` lists. An unguarded `userAttributes.country` throws for a token without `cubeCloud`, and then
  every query of that token fails, on every view. So each condition is one guarded expression:
  `not not (securityContext.cubeCloud and Array.isArray(securityContext.cubeCloud.groups) and securityContext.cubeCloud.userAttributes and securityContext.cubeCloud.userAttributes.country)`
  for "a usable country", and `… Array.isArray(securityContext.cubeCloud.groups) and securityContext.cubeCloud.groups.includes('finance')`
  (or `'all-countries'`) for a group. A token without `cubeCloud`, with a groups claim that is not a list, or without
  one, matches only policy 5: no rows, no error.
- **The owner's rows.** The first administrator sees every row through `all-countries`, not through its realm role (a
  role is not a group in the token, and roles are epic 1.5's). On an existing realm, `0005_all_countries.sh` adds the
  account the marker `cubebi_first_admin` names (by id) and `demo-admin` when they exist; on a fresh realm 0005 runs
  before the driver's first-administrator step, which then puts the account it creates or adopts in the group before
  it writes the marker. `scripts/seed-users.sh` creates `demo-admin` in `all-countries`.
- **`queryRewrite` refuses what the policies let through** (the G1 review's B1 and S1, confirmed on a copy; the
  owner's D-1.4-b). Cube 1.8.35 masks a member only where the query names it. cubesql sends `AVG`, `MIN` or `MAX` of a
  measure as a member expression (a `PatchMeasure` over the source measure); Cube lists the source in `maskedMembers`
  and then renders the patched measure from its real SQL, unmasked. And Cube builds the row filter from the members a
  query names, so a statement that names none (`SELECT COUNT(*) FROM sales`, `SELECT 1 FROM sales`) runs with no row
  filter. The hook in `cube/cube.js` runs after the policies (the gateway calls it with `maskedMembers` on the query)
  and refuses a query that holds a member expression whose source is a member the query masks (the source of a
  `PatchMeasure`, or a member a template names as `${view.member}`), a query that names no member of its own, and
  (since G1 pass 2, S1; D-1.4-e) a query whose join condition (`subqueryJoins[].on`, cubesql's join of a view to a
  grouped subquery) names a member the query does not also name outside the condition: Cube collects a query's members,
  and so builds `maskedMembers` and the row filter, without the join conditions, and renders a condition from the
  members' real SQL, so a masked member named only there would be compared unmasked. Named outside as well, the member
  is collected and, when masked, refused by the first rule. Every other query comes back unchanged, so an ordinary query keeps its masked nulls, and `finance` (nothing masked) still
  gets the true `AVG`, `MIN` and `MAX`. Fail closed: a query whose members the hook cannot read is refused (a join
  without a condition, or with one that is not a member expression, among them). The refusals reach a cubesql caller
  as an error holding one of these texts, which `verify.sh` and the API tests match (any other error fails their
  checks):
  - the hook's: "CubeBI refuses this query: it computes a masked member through an expression", "… it names no member
    of a view", "… its join condition names a member the query does not name elsewhere" and "… its members could not
    be read";
  - cubesql's own, for an aggregate it cannot rewrite: "Measure aggregation type doesn't match" (`COUNT(DISTINCT …)` of
    a measure) and "This feature is not implemented: FILTER not supported" (`SUM(…) FILTER (…)`); and for a join it
    cannot send to Cube: "Can't detect Cube query and it may be not supported yet" and "This feature is not
    implemented: Unsupported expressions in Left JOIN".

  The hook's texts reach the caller as `Internal Error: Error: <text>`; cubesql's carry its own prefix (`Rewrite
  Error: …`, `Planning Error: Initial planning error: …`).

  It defines
  no `checkAuth` (hard rule 3) and patches nothing in Cube. `tests/cube/query-rewrite-hook.test.mjs` tests it without
  Cube.
- **Proof.** `scripts/verify.sh` signs tokens inside `cubebi-platform` for made-up `apitest-verify-…` subjects and
  checks six identities (finance with a country, a country alone, `all-countries`, `all-countries` with `finance`,
  finance without a country, nothing) through `load` and `cubesql`, served by `revenue_by_day` and not, against the
  database's own sums for the same rows; the refusals (a masked measure filtered on or ordered by, a `__user` switch, a
  cube instead of a view, another country, tokens without usable claims); and rule 6 of the plan by behaviour: every
  view `meta` lists gives no rows to a person with no group and no country, so a view added without a policy fails it.
  Since the G1 fix round also: `AVG`, `MIN`, `MAX`, `COUNT(DISTINCT …)` and `SUM(…) FILTER (…)` of each masked measure
  through cubesql, in `SELECT` and in `HAVING`, for a country without `finance`, `all-countries` without `finance` and
  the person without a country (null, an error or no rows, never a value); `SUM(1)`, `COUNT(1)` and `COUNT(*)` on each
  view for the same three (an error, nulls, or on `orders_overview` the person's own count); `finance` with a country still gets the
  database's own `MIN` and `MAX` of cost; ordering by a masked measure ascending and descending gives the same rows in
  the same order; an empty answer fails a person who should see rows; and the masked measures alone give one null row
  per row of the pre-aggregation in the person's own scope. Since G1 pass 2: an error passes these checks only when it
  holds one of the refusal texts above, and a join of `sales` to a grouped subquery with `cost` in the condition gives
  a refusal, never rows (section below). `tests/api/access-policies.test.mjs` checks the same six
  identities as `apitest-user-…` users that `scripts/test-api.sh` creates with groups and a country, through the
  proxy, and the same refusals.

## Spike outcome (plan 1.4 package 2, stage 1)

On a throwaway copy, four shapes on copies of the views, six identities, `load` and `cubesql`, served and not:

- **The naive shape** (a masking policy for everyone with the country filter, an unmasked `finance` policy with the
  same filter, a masking `all-countries` policy) fails as step 1 of the plan foresaw: a `finance` person's measures are
  masked unless the query groups by `country` (the conditional mask of an aggregate), `all-countries` with `finance`
  stays masked, and a person without a country gets the row filter `country = 'undefined'` (the text), which returns
  no rows only because no country has that name.
- **Conditions** keep the masking policies away from `finance`: 32 of 32 judged calls right for two countries, with
  true values for `finance` and the rows of the person's own country only, with no filter from the caller. A
  `queryRewrite` hook that adds the person's country filter (the plan's named option) was not needed for that. The
  spike's statements read measures only as `MEASURE(x)`; it did not try another aggregate of a masked measure or a
  statement that names no member, so it did not see B1 and S1 below.
- The plain conditions threw for a token without `cubeCloud` (point 1), and a person with no policy got an error
  (500 "hidden member", or "table not found" from `cubesql`) instead of an empty answer (point 2): hence the guards and
  policy 5, the orchestrator's answers to the spike's points.

## G1 findings B1 and S1, confirmed on a copy (fix round 1)

Sent through cubesql on slot 1's copy of the reviewed tree (`416384d`, no hook), as made-up identities:

| Statement | Country A without `finance` | `all-countries` without `finance` | No group, no country |
|---|---|---|---|
| `AVG(cost)`, `MIN(cost)`, `MAX(cost)` per channel | **real values** (`MAX` 4505.24, the database's) | **real values** | (not sent for B1) |
| the same in `HAVING … > 0` | **4 rows** (the real value tested) | **4 rows** | |
| `COUNT(DISTINCT cost)`, `SUM(cost) FILTER (…)` | error (cubesql: aggregation type does not match; `FILTER` not supported) | error | |
| `AVG`, `MIN`, `MAX`, `COUNT(DISTINCT …)` of `gross_profit` or `gross_margin` | null; in `HAVING` no rows | null; no rows | |
| `SUM(1)`, `COUNT(1)`, `COUNT(*)` FROM `sales` | **179308** (every country's line count) | **179308** | **179308** |
| the same FROM `orders_overview` | 4160 (own country: mapped to the count measure) | | 0 |
| `SELECT 1 FROM sales` or `orders_overview` | 50000 rows of `1` | 50000 rows of `1` | 50000 rows of `1` |

B1 holds for `cost`, so through it `gross_profit` and `gross_margin` (revenue is visible), and S1 holds for `sales`
(a global count, also for a person who must see nothing). Both are closed by `queryRewrite`; with it the same
statements answer with an error ("CubeBI refuses this query"), and the new checks fail on a copy without it.
`SELECT 1 FROM <view>` is not a leak: cubesql answers it alone, with constant rows up to its limit, without asking Cube
(the query log holds no generated SQL for it, and `OFFSET 179000` on `sales`, which holds 179,308 rows, still gives
50,000 rows). `SUM(1)` and `COUNT(*)` on `orders_overview` are read as its measure `count`, a member, so the row filter
applies and the person gets only their own order count.

## G1 pass 2 S1, probed on a copy (fix round 2)

The finding: a masked member named only in a join condition (`subqueryJoins[].on`) is not in `maskedMembers`, because
Cube collects a query's members (`allMembersConcat`: measures, dimensions, segments, filters, time dimensions) without
the custom subquery joins, and renders the condition from the members' real SQL. Probed through cubesql on slot 1's
copy of `cea4ed0` (the hook before the join rule), with tokens signed in the copy's platform container for made-up
`apitest-fr2b-…` subjects, country A without `finance`, `all-countries` without `finance`, and `finance` with country A
as the control:

| Statement (`sales s` joined to `t`) | Country A, no `finance` | `all-countries`, no `finance` | `finance` + country A |
|---|---|---|---|
| `t` a grouped subquery of `sales`, any condition (on `channel` alone included), inner or left | cubesql: "Can't detect Cube query" | the same | the same |
| `t` = `(SELECT country, MEASURE(count) AS n FROM orders_overview GROUP BY 1)`, `ON s.country = t.country`, inner or left | 1 row, Germany's revenue | 12 rows | 1 row |
| the same `t`, `ON s.cost > t.n` (inner, left) | cubesql: "Can't detect Cube query" | the same | the same |
| the same `t`, `ON s.country = t.country AND s.cost > t.n` (also `> 0`, `> 1e12`, `gross_profit`, with `MEASURE(s.cost)` selected), inner | hook: masked member through an expression | the same | an error, or 0 rows |
| the same, left | cubesql: "Unsupported expressions in Left JOIN" | the same | the same |

No statement answered a person without `finance` a row. The generated SQL in the query log shows why: the join on
`country` reaches Cube as a subquery join (`INNER JOIN (SELECT … GROUP BY 1) AS "t" ON ("customers".country =
"t"."country")`, with the row filter inside the subquery too), but cubesql 1.8.35 never puts a measure into the join
condition: with `cost` beside the key it sends an ungrouped scan of every member of the view joined on `country` alone
and evaluates `cost > n` itself, and that scan names `cost` (masked) through member expressions, which the first rule
refuses. So the path was closed by cubesql and the existing rule, not by a rule of CubeBI for join conditions. The hook
now refuses, whatever cubesql sends, a join condition that names a member the query does not name elsewhere
(D-1.4-e), so a later cubesql that pushes such a condition is refused instead of answered. It is proved by the hook
tests, and on the stack by `verify.sh` calling the running `queryRewrite` in the Cube container with queries shaped as
the gateway hands it subquery joins (cubesql cannot be made to send one today), and through cubesql by the statements
above: a refusal, never rows, for the three identities without `finance`, and the join on `country` answered.

## Consequences

- A person without a `country` who is not in `all-countries` sees no rows. On the live stack that is every account
  without a country, the first administrator excepted (it is in `all-countries`). An administrator gives a person a
  country or a group in the admin console; it takes effect at the person's next session check
  ([ADR 0025](/decisions/0025-sign-in-and-sessions)).
- Filtering on a masked measure gives no rows (`HAVING (NULL) > …` is never true), and ordering by it, either way,
  gives the same rows in the same order with the measure null: neither depends on the real value. A query of the masked
  measures alone returns one null row per row of the pre-aggregation in the person's own scope, up to the limit (Cube
  drops the aggregation once every selected member is a constant), or a Cube Store error for a person who sees every
  row; the row count covers only rows the person may see. Another aggregate of a masked measure through cubesql, and a
  statement that names no member, are refused (an error, not a null), and so is a join condition that names a member
  the query does not name elsewhere. These hold for Cube 1.8.35: an upgrade of Cube
  must run `verify.sh`'s access checks before it is merged, since a new kind of member expression would be refused (the
  hook fails closed) but a new way to read a member unmasked would need a new check.
- Group membership is read in two places: by `contextToGroups` (for `group:`) and by the conditions (from the same
  claim, `cubeCloud.groups`). Both read only a list; a later package that renames the claim changes both.
- A recorded realm script cannot be rolled back by deploying an older commit (ADR 0023): after this deploy the first
  administrator stays in `all-countries`.
- Every new view needs its own policies; `verify.sh`'s rule-6 check fails until it has them.

## Alternatives considered

- **The naive shape** (no conditions): cannot express "true values, but only own rows" (spike, above).
- **A `queryRewrite` hook** that adds the person's country filter to every query, so that Cube sees the query's own
  filter imply the policy's and unmasks: code in `cube/cube.js` beside the policies, and a second place that decides
  rows; not needed once conditions separate the identities. (The hook added in the fix round only refuses; it decides
  no rows.)
- **For B1 and S1, deny instead of mask** (the three measures only excluded for non-finance, so any query naming them
  is refused) **or take `cubesql` off the proxy:** not chosen by the owner (D-1.4-b); the first changes the agreed
  "null" to "refused" for every query, the second takes semantic SQL from everyone.
- **Policies on the cubes as well:** a view's row filters are AND-ed with its cubes', which would have to repeat the
  same rules; the cubes are private and refused to the API, so the views are the one surface (ADR 0006).
- **An error instead of an empty answer** for a person without usable claims (the plain conditions): fail-closed too,
  but an HTTP 500 "hidden member" in the app for a normal state; policy 5 gives an empty answer and keeps the views in
  `meta`.
