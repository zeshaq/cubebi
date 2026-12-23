# ADR 0074 — Query metrics from lower-level Cube events

**Accepted 2026-12-24** for task 5.1.1.

## Decision

Extend the [query log](/decisions/0012-query-log-via-logger-hook) by joining Cube's lower-level events to the final
outcome using the exact `requestId`. SQL requests omit the REST pre-aggregation count. Neither interface reports
queue wait or result cache use in the final event.

- `queue_wait_ms` is the longest observed primary query wait. Parallel waits can overlap. Cube 1.8.35 reports
  `timeInQueue` on `Performing query`. Its query key has two parts for external execution and three for a regular
  query. Ignore refresh keys, pre-aggregation builds and waits accompanying an all-cache-hit response.
- `cache_hit` means Cube served the result from its query cache. Use `Using cache for` on the primary query.
  Finding an entry alone is insufficient because Cube may wait for a refresh. A miss, forced fetch, blocking
  renewal or direct external execution bypassing the result cache sets the request to false, even if another
  constituent query hit. This metric says nothing about caches within the database or Cube Store.
- `used_pre_aggregations` remains a boolean. Prefer the REST count when supplied. For SQL, infer use from a
  nonempty `sqlQuery.preAggregations` list on `Load Request SQL` if the request succeeded. A plan alone on a
  failed request does not establish use.

The hook keeps the existing bounded SQL and scalar observations for up to 5,000 unfinished requests. It discards
state on a new start with that ID, on completion or when the oldest entry must make room. It saves no extra
bindings, cache keys, claims or SQL parameters and runs no extra queries.

## Consequences

Migration 0018 leaves queue wait and cache hit null on older rows. Unobserved values also stay null, distinct
from a measured zero or a miss. Existing pre-aggregation flags remain unchanged. Events are local to the Cube
process and depend on the pinned version. On upgrades, check both REST and SQL against a rollup and repeat a
non-rollup query to exercise the result cache. Missing observations must never block a query.
