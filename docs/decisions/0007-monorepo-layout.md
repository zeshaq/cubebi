# ADR 0007: One repository, one top-level folder per area

**Status:** Accepted · **Date:** 2026-12-02 · **Applies from:** Phase 0

## Context

The project will grow to several services, a data model, integrations and documentation, worked on by a small
team and by AI coding agents.

## Decision

A single private repository, `zeshaq/cubebi`. Each deployable part or area of work gets a top-level folder
(`cube/`, `db/`, `web/`, `scripts/`, `docs/`; later `platform/`, `agent/`, `worker/`, `integrations/<name>/`).
One `docker-compose.yml` at the root defines the stack.

## Consequences

- A change that spans model, server and docs is one pull request.
- Documentation, roadmap and decisions are versioned with the code they describe.
- CI must build only what changed, using path filters, as the docs deploy already does.

## Alternatives considered

- **A repository per service:** cleaner boundaries, but cross-cutting changes and shared docs become harder.
