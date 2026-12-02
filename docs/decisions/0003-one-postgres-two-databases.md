# ADR 0003: One Postgres server, separate databases and roles

**Status:** Accepted · **Date:** 2026-12-02 · **Applies from:** Phase 0

## Context

The stack needs a source of business data for Cube to query and somewhere to keep the app's own metadata
(saved charts, dashboards, the query log).

## Decision

Run one Postgres container with separate databases and logins:

- `warehouse`: the sample business data. Cube connects as `cube_reader`, which can only read.
- `bi_app`: application metadata, owned by the `bi_app` role used by the web server.
- `cubebi_admin` is the superuser and is used only for setup, backup and restore.

`PUBLIC` access to both databases is revoked.

## Consequences

- A bug or injection through Cube cannot write to business data or read app metadata.
- One container to back up. A real deployment replaces `warehouse` with the customer's own source.
- Later services (Keycloak, the worker) get their own database and role in the same server.

## Alternatives considered

- **Two Postgres containers:** stronger separation, more to operate. Not needed while the warehouse is sample
  data.
- **SQLite for app metadata:** simpler, but no concurrent writers and no path to the later services.
