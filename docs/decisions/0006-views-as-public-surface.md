# ADR 0006: Views are the public surface of the model

**Status:** Accepted · **Date:** 2026-12-02 · **Applies from:** Phase 0

## Context

Cube lets clients query cubes directly, or curated views built from cubes.

## Decision

All cubes are `public: false`. Users, the app and (later) the AI agent see only views (`sales`,
`orders_overview`), which pick members, give them friendly names and fix the join paths. Pre-aggregations are
defined on cubes and stored in Cube Store.

## Consequences

- Joins cannot be chosen wrongly by a client, and internal columns stay hidden.
- Access policies, descriptions and AI context are written once, on the views.
- A query can only combine members that live in the same view; that is by design.

## Alternatives considered

- **Exposing cubes:** more flexible for exploration, but ambiguous join paths and a larger surface to secure.
