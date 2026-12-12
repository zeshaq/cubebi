# ADR 0030: Access policies on the sample model: own country's rows, finance's measures

**Status:** Accepted · **Date:** 2026-12-13 · **Applies from:** epic 1.4, package 2 (task 1.4.2) · **Amends:**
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
  `cubeCloud.groups`; `contextToGroups` in `cube/cube.js` is unchanged, and no `queryRewrite` or other hook is added.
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
- **Proof.** `scripts/verify.sh` signs tokens inside `cubebi-platform` for made-up `apitest-verify-…` subjects and
  checks six identities (finance with a country, a country alone, `all-countries`, `all-countries` with `finance`,
  finance without a country, nothing) through `load` and `cubesql`, served by `revenue_by_day` and not, against the
  database's own sums for the same rows; the refusals (a masked measure filtered on or ordered by, a `__user` switch, a
  cube instead of a view, another country, tokens without usable claims); and rule 6 of the plan by behaviour: every
  view `meta` lists gives no rows to a person with no group and no country, so a view added without a policy fails it.
  `tests/api/access-policies.test.mjs` checks the same six identities as `apitest-user-…` users that
  `scripts/test-api.sh` creates with groups and a country, through the proxy.

## Spike outcome (plan 1.4 package 2, stage 1)

On a throwaway copy, four shapes on copies of the views, six identities, `load` and `cubesql`, served and not:

- **The naive shape** (a masking policy for everyone with the country filter, an unmasked `finance` policy with the
  same filter, a masking `all-countries` policy) fails as step 1 of the plan foresaw: a `finance` person's measures are
  masked unless the query groups by `country` (the conditional mask of an aggregate), `all-countries` with `finance`
  stays masked, and a person without a country gets the row filter `country = 'undefined'` (the text), which returns
  no rows only because no country has that name.
- **Conditions** keep the masking policies away from `finance`: 32 of 32 judged calls right for two countries, with
  true values for `finance` and the rows of the person's own country only, with no filter from the caller. A
  `queryRewrite` hook (the plan's named option) was not needed.
- The plain conditions threw for a token without `cubeCloud` (point 1), and a person with no policy got an error
  (500 "hidden member", or "table not found" from `cubesql`) instead of an empty answer (point 2): hence the guards and
  policy 5, the orchestrator's answers to the spike's points.

## Consequences

- A person without a `country` who is not in `all-countries` sees no rows. On the live stack that is every account
  without a country, the first administrator excepted (it is in `all-countries`). An administrator gives a person a
  country or a group in the admin console; it takes effect at the person's next session check
  ([ADR 0025](/decisions/0025-sign-in-and-sessions)).
- Filtering on a masked measure gives no rows (`HAVING (NULL) > …` is never true), and ordering by it gives the same
  rows with the measure null: neither depends on the real value, so neither leaks it. A query of the masked measures
  alone returns one null row per underlying row of the person's own scope (Cube drops the aggregation once every
  selected member is a constant), or a Cube Store error for a person who sees every row; the row count covers only rows
  the person may see.
- Group membership is read in two places: by `contextToGroups` (for `group:`) and by the conditions (from the same
  claim, `cubeCloud.groups`). Both read only a list; a later package that renames the claim changes both.
- A recorded realm script cannot be rolled back by deploying an older commit (ADR 0023): after this deploy the first
  administrator stays in `all-countries`.
- Every new view needs its own policies; `verify.sh`'s rule-6 check fails until it has them.

## Alternatives considered

- **The naive shape** (no conditions): cannot express "true values, but only own rows" (spike, above).
- **A `queryRewrite` hook** that adds the person's country filter to every query, so that Cube sees the query's own
  filter imply the policy's and unmasks: code in `cube/cube.js` beside the policies, and a second place that decides
  rows; not needed once conditions separate the identities.
- **Policies on the cubes as well:** a view's row filters are AND-ed with its cubes', which would have to repeat the
  same rules; the cubes are private and refused to the API, so the views are the one surface (ADR 0006).
- **An error instead of an empty answer** for a person without usable claims (the plain conditions): fail-closed too,
  but an HTTP 500 "hidden member" in the app for a normal state; policy 5 gives an empty answer and keeps the views in
  `meta`.
