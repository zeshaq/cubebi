# ADR 0012: Query log through Cube's logger hook

**Status:** Accepted · **Date:** 2026-12-02 · **Applies from:** Phase 0 · **Note (2026-12-03):** the decision
stands, but `cubebi-web` no longer exists. Since [ADR 0018](/decisions/0018-platform-service) the receiver of the
records is `cubebi-platform` (`/internal/query-log`, inside the network only), and since
[ADR 0021](/decisions/0021-caddy-single-entry) `cubebi-proxy` answers `/internal/…` with 404, so the receiver cannot be
reached through the published address.

## Context

Query history, performance views and usage analytics all need a record of every query. Core offers two feeds:
the `logger` configuration hook, and `CUBEJS_AGENT_ENDPOINT_URL`, which ships every internal event to a
collector.

## Decision

Use the `logger` hook in `cube/cube.js`. It keeps the generated SQL from the `Load Request SQL` event, joins it
to the request's final event (success or one of three error types) by request ID, and posts one compact record
per request to `cubebi-web`, in batches, authenticated with a shared internal token. Records are stored in
`bi_app.query_log`. Only the caller's `sub` is stored from the token.

## Consequences

- One row per request, with status, API type, duration, pre-aggregation use, SQL and error.
- Logging can never fail a query: the hook swallows its own errors and drops records if the receiver is down.
- The log has no retention limit yet and stores generated SQL in full (Phase 5 tasks 5.1.5).
- Events from the SQL API do not say whether a pre-aggregation was used (task 5.1.1).
- The hook depends on Cube's event names, which are not a documented contract; `scripts/verify.sh` checks that
  queries are recorded.

## Alternatives considered

- **`CUBEJS_AGENT_ENDPOINT_URL`:** ships everything, unredacted and in Cube's own framing; more to receive,
  store and secure than we need.
- **Parsing container logs:** fragile and loses structure.

## Amendment (2026-12-02)

The Phase 0 review (gate G3, finding B3; report: `docs/history/reviews/2026-12-02-g3-phase-0.md`) showed that failed
requests were missing from the log, and that one request could produce two rows. The decision stands; these
details change:

- **Final events.** A record is written on `Load Request Success` or on any of these error events, as emitted by
  Cube 1.8.35: `UserError`, `User Error`, `Cube SQL Error`, `Orchestrator error`, `Internal Server Error`,
  `Forbidden`. The original list had only three of the error events, so gateway validation errors, SQL API
  errors and scope refusals left no row.
- **One row per request; errors win.** Pending records are kept per request id until the batch is sent. Cube can
  report a success and then an error for the same request (seen for a query on a hidden member); the client saw
  the error, so the error is kept and a later success does not replace it.
- **Delivery failures are reported.** Logging still never fails a query, but a batch that cannot be delivered
  (receiver down, or a non-2xx answer) is no longer dropped silently: the hook writes `Query log records dropped`
  with the count and reason to the `cubebi-cube` container log, at most once a minute.
- `scripts/verify.sh` now checks that a failing REST query, a failing SQL statement and a request Cube reports
  twice are each recorded exactly once, as an error.
- The hook also strips the `token` field, as well as `securityContext`, from what it writes to the container log
  (finding S5), so rejected tokens are not logged.
