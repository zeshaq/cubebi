# ADR 0001: Cube Core, unmodified, as the engine

**Status:** Accepted · **Date:** 2026-12-02 · **Applies from:** Phase 0

## Context

The project started as "a BI tool with cube.dev". Cube has an open-source engine (Cube Core, Apache-2.0)
and a paid hosted product (Cube Cloud) that adds dashboards, AI agents and administration. The research showed
that the engine capabilities are almost all in Core, while the product layer is Cloud-only.

## Decision

Use Cube Core as the semantic layer and query engine, and never patch it. We customise only through its
supported surfaces: the data model, `cube.js` configuration hooks and environment variables. Everything else is
built as our own services around it.

## Consequences

- Cube upgrades are an image bump followed by `scripts/verify.sh`.
- We depend on some Core behaviour that Cube does not document (`/v1/meta?extended`, the `/cubejs-system`
  endpoints, the rewrite of `groups`/`userAttributes` to `securityContext.cubeCloud`). Each needs a check in
  `scripts/verify.sh`, and Cube stays pinned by digest.
- We reimplement Cloud behaviour and wire formats, never Cube's code, documentation or branding.

## Alternatives considered

- **Cube Cloud:** all features immediately, but it is hosted, paid, and not self-contained. Rejected because the
  goal is a self-hosted product.
- **Cube Core plus an existing open-source BI tool (Superset, Metabase) over the SQL API:** the fastest route to
  mature dashboards. Rejected because the goal became building our own product; it remains possible alongside,
  since the SQL API is enabled.
- **Forking Cube:** rejected; it would make every upgrade a merge.
