# ADR 0012: Query log through Cube's logger hook

**Status:** Accepted · **Date:** 2026-12-02 · **Applies from:** Phase 0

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
