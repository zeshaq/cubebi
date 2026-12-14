# ADR 0030: Access policies on the sample model: own country's rows, finance's measures

**Status:** Accepted, completed by its G1 fix round (the `queryRewrite` hook); extended by plan 1.4 package 6 (task
1.4.7, the authorisation test matrix, 2026-12-14) · **Date:** 2026-12-13 · **Applies from:** epic 1.4, package 2
(task 1.4.2) · **Amends:**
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
  without a condition, or with one that is not a member expression, among them, and since plan 1.4 package 6 a
  member-expression template with any number of backslashes right before `${`, in a member expression or a join
  condition: the hook does not count them, see below). The refusals reach a caller as an error holding one of these
  texts, one text per refusal, kept in one list for the API tests (`tests/api/access-lib.mjs`) and matched by
  `verify.sh` as well (its self-test checks that its texts are the same); each check accepts only the texts named for
  its kind, and any other error, a time-out, a 401 or a 403 fails it:
  - the hook's: "CubeBI refuses this query: it computes a masked member through an expression", "… it names no member
    of a view", "… its join condition names a member the query does not name elsewhere" and "… its members could not
    be read";
  - cubesql's own, for an aggregate it cannot rewrite: "Measure aggregation type doesn't match" (`COUNT(DISTINCT …)` of
    a measure) and "This feature is not implemented: FILTER not supported" (`SUM(…) FILTER (…)`; cubesql answers
    "… FILTER not supported in SUM:" followed by the filter, so this one text covers every aggregate); and for a join it
    cannot send to Cube: "Can't detect Cube query and it may be not supported yet", "This feature is not
    implemented: Unsupported expressions in Left JOIN", and (observed in package 6, for an identity the measure is not
    masked for, an inner join on `country` and `cost`) "This query is required to be pushed down due to use of MEASURE()
    function but planner wasn't able to": cubesql cannot push the measure comparison in the condition down to Cube and
    will not evaluate `MEASURE()` itself, so it refuses the statement before Cube answers; nothing is read;
  - Cube's, for a cube named instead of a view (observed in package 6): through `load` "You requested hidden member"
    with HTTP 500 (the cubes are `public: false`, so the member is hidden whoever asks), through `cubesql` "Error during
    planning: Table or CTE with name" with HTTP 200 (cubesql's schema holds only the views); and for a `cubesql`
    `__user` switch, "You cannot change security context via __user" with HTTP 200 (Cube asks `checkSqlAuth`, which
    refuses every sign-in, ADR 0029). Both are refusals by design, not faults: nothing of the cube is computed;
  - Cube Store's, for the masked measures alone of a person who sees every row without `finance` (spike point 4,
    observed again in package 6): "must either specify a row count or at least one column", HTTP 400 through `load`
    and 200 through `cubesql`. The masked measures become constants (NULL) and Cube drops the aggregation; with the
    person's country filter Cube Store answers one null row per row of the pre-aggregation, without any filter (every
    row) it refuses the query it is given. Either way no value is read, so the error is a refusal, not a fault.

  The hook's texts reach a cubesql caller as `Internal Error: Error: <text>`; cubesql's carry its own prefix
  (`Rewrite Error: …`, `Planning Error: Initial planning error: …`, `Post-Processing Error: Execution error: …`); Cube's
  as `Error: …` (`load`) or `Database Execution Error: …` (`cubesql`). A time-out or a resource error is not named: it is
  reported as a failure.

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
  a refusal, never rows (section below). Since plan 1.4 package 6 (task 1.4.7), the authorisation test matrix
  (`tests/api/access-matrix.mjs`, run by `scripts/test-api.sh`; section below) checks every combination of ten
  identities, eight query kinds and two entry points against the copy's database, and
  `tests/api/access-policies.test.mjs` holds the unit tests of its judge.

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
the gateway hands it subquery joins (no statement tried for package 2 made cubesql send one; the matrix's kind g,
below, found the statements that do: a join whose key is named only in `ON`), and through cubesql by the statements
above: a refusal, never rows, for the three identities without `finance`, and the join on `country` answered.

## The authorisation test matrix (plan 1.4 package 6, task 1.4.7)

`tests/api/access-matrix.mjs`, run by `scripts/test-api.sh` on a copy and in CI, sends every query kind on both views
as ten identities: the six above and a seventh, country A with a made-up group `apitest-group-…` that no policy names
(which must answer exactly as country A alone), as realm users through the proxy and as tokens signed inside the
platform container straight to Cube; and three that only a token can have (no `cubeCloud`, `groups` that is not a
list, a country without a groups claim), at the direct entry point only, which match only policy 5: no rows on either
view, no masked value, never an error. The kinds: (a) row queries grouped by dimensions that give many rows, (b)
totals and the masked measures alone or beside unmasked ones, (c) the same shapes not served by `revenue_by_day`, (d)
another country, (e) a filter and an order on a masked measure, (f) the refusals of the hook and of cubesql, (g) a
join keyed only in its condition, (h) a cube instead of a view and a `__user` switch. Expected rows come from the
copy's database, compared by a hash of the dimension values and an exact integer measure (`line_count`, `count`), with
decimals per row. Kinds f, g and h, and the masked measures alone, are pinned per identity and statement to what was
observed on a copy on 2026-12-14 (Cube 1.8.35; the same through both entry points), so that a refusal turning into an
answer, or the reverse, fails:

| Statement (cubesql, `sales`) | `finance` + A, `all-countries` + `finance` | A, A + made-up group | `all-countries` | `finance` without a country, nothing, the three token-only |
|---|---|---|---|---|
| `AVG`, `MIN`, `MAX` of `cost`, in `SELECT` or `HAVING` | the database's value per channel (`HAVING … > 0`: every channel with its revenue) | hook: masked | hook: masked | hook: masked |
| `COUNT(DISTINCT cost)` | cubesql: aggregation type | the same | the same | the same |
| `SUM(m) FILTER (…)`, each masked measure | cubesql: FILTER | the same | the same | the same |
| `AVG`, `MIN`, `MAX`, `COUNT(DISTINCT …)` of `gross_profit` or `gross_margin`, in `SELECT` | the measure's true value per channel (cubesql reads these as the number measure itself) | one row per channel, null | one row per channel, null | no rows |
| the same in `HAVING … > 0` | every channel with its revenue | no rows | no rows | no rows |
| `SUM(1)`, `COUNT(1)`, `COUNT(*)` from `sales` | hook: member-less | the same | the same | the same |
| the same from `orders_overview` | the person's own order count (country A or every country) | country A's | every country's | 0 |
| join to a grouped subquery with `cost` alone in `ON` (inner, left) | cubesql: can't detect | the same | the same | the same |
| inner join on `country` and `cost` | cubesql: pushdown | hook: masked | hook: masked | hook: masked |
| left join on `country` and `cost` | cubesql: Left JOIN | the same | the same | the same |
| (g) join keyed on `country`, named only in `ON` (inner, left) | `finance` + A: country A's revenue; `all-countries` + `finance`: **hook: join** | country A's revenue | **hook: join** | one null row |
| (g) the same grouped by `segment` | `finance` + A: country A's rows; `all-countries` + `finance`: **hook: join** | country A's rows | **hook: join** | no rows |
| (g) join keyed on `channel`, named only in `ON` (inner, left) | **hook: join** | **hook: join** | **hook: join** | **hook: join** |
| (g) join keyed on `country`, `s.country` in `SELECT` and `GROUP BY` (the way through) | `finance` + A: country A's revenue; `all-countries` + `finance`: every country's | country A's revenue | every country's revenue | no rows |
| (h) the cube `line_items` through `load` / cubesql; a `__user` switch | Cube: hidden member (500) / no table (200); `__user` (200) | the same | the same | the same |

The masked measures alone (`load` and cubesql, served): the true values for `finance`; one null row per row of the
pre-aggregation in country A for A and the made-up group; Cube Store's refusal for `all-countries` without `finance`;
no rows for the rest. Not served (`city` set; `SELECT MEASURE(cost) AS cost FROM sales WHERE city IS NOT NULL` through
cubesql, its twin through `load`): the true value for the two `finance` identities with a country; one null row per
order line in the person's scope for A, the made-up group and `all-countries` without `finance` (no Cube Store refusal,
as no rollup serves it), up to the limit of 10,000 through `load` and 50,000 through cubesql (through cubesql 10,393,
the order lines of country A, for A and the made-up group, and 50,000 for `all-countries`); no rows for the rest.

Kind g settles the second carried note of G1 pass 3: a join keyed on `country` and named only in its condition is
refused for `all-countries` people and answered for everyone else, because for them Cube's own row filter (policy 1, 3
or 5) names `country` and Cube appends it to the query's filters before `queryRewrite`, so the hook counts it as named
elsewhere. Every answer stays in the person's scope (country A's rows, or a null row or none for a person without a
country). A join keyed on `channel` is refused for everyone. Naming the key in the statement's own `SELECT` (with
`GROUP BY`) lets the join pass for everyone, `all-countries` included; the configuration reference says so to the
person whose statement is refused. These are the first statements through cubesql that reach
the join rule: the hook reads the condition cubesql really sends. So the join rule has a proof through cubesql as well as
the hook tests and `verify.sh`'s call of the running hook: with the rule taken out of the hook (the fifth negative
control of plan 1.4 package 6), kind g failed for all ten identities (the joins keyed on `channel` answered country A
a row, or failed in Postgres with "missing FROM-clause entry", instead of the refusal; the `all-countries` joins keyed
on `country` likewise) and `verify.sh`'s running-hook check failed.

Carried note 3 (backslashes): the hook now refuses, as unreadable, a member-expression template with any number of
backslashes right before `${`, in a member expression and in a join condition, instead of reading the reference after
it (in the template literal Cube evaluates, `\${` is text and `\\${` a backslash and a reference). On a copy, cubesql
1.8.35 does not write a string literal into a template: `SELECT channel, SUM(CASE WHEN channel = '${x}' THEN 1 ELSE 0
END) AS c FROM sales GROUP BY 1` is sent to Cube as a member expression whose generated SQL holds a bind parameter
(`"channel" = $0$`) where the literal was, and is answered (0 per channel, the literal matching no channel);
`CONCAT(channel, '${sales.cost}')` and the same with a backslash are computed by cubesql itself over the served rows,
the text returned as written. No statement tried put a backslash before `${` in a template, so the rule changes no
answer today and closes the question for a later cubesql.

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
- The join rule counts Cube's own row filter as "named elsewhere": Cube appends the person's row filter to
  `query.filters` before it calls `queryRewrite`, and builds `maskedMembers` without it. While the row filters name only
  `country`, which is never masked, that is harmless (kind g above). A later policy whose row filter names a member
  masked for the same person would let a join condition on that member through, compared unmasked: such a policy must
  revisit the join rule first. A hook test pins today's behaviour and says that it pins a known gap, not an intended
  rule (carried note 1 of G1 pass 3).
- A Cube upgrade must run the authorisation test matrix as well as `verify.sh`: its pins (kinds f, g and h) are Cube
  1.8.35's answers, and a changed answer fails it until the change is understood and the pin moved.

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
