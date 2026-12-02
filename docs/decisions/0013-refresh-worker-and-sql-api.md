# ADR 0013: Separate refresh worker; SQL API with a shared user for now

**Status:** Accepted · **Date:** 2026-12-02 · **Applies from:** Phase 0

## Context

In the first stack one Cube container both answered queries and built pre-aggregations. The SQL API was off.

## Decision

- `cubebi-cube` serves the APIs with `CUBEJS_REFRESH_WORKER=false`.
- `cubebi-cube-refresh` runs the same image and model with the refresh worker on, and publishes no ports.
- The SQL API (Postgres protocol) is enabled on `127.0.0.1:18454` with one user, `cubebi`, whose password is in
  `.env`. Per-user credentials arrive with identity in Phase 1 (task 1.4.3).
- Shared Cube settings live in one YAML anchor in `docker-compose.yml`.

## Consequences

- Pre-aggregation builds no longer compete with interactive queries, and the API container can be restarted
  without interrupting builds.
- Until Phase 1, anyone with the SQL password sees all data. The port is localhost-only.

## Alternatives considered

- **Keeping one container:** simpler, but the docs and Cube's own production guidance separate the two roles.
