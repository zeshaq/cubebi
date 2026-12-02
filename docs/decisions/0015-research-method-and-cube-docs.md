# ADR 0015: How the Cloud-vs-Core research was done, and how Cube's docs are handled

**Status:** Accepted · **Date:** 2026-12-02 · **Applies from:** Phase 0

## Context

Planning required knowing, for every Cube Cloud feature, whether Core already has it. Cube's docs mix both
products and rarely say which plan a feature needs.

## Decision

- Download the full documentation as markdown (337 pages) and the four OpenAPI specs.
- Split it into eight slices and give each to a research agent with one shared brief
  ([the brief](/cloud-vs-core/method/agent-brief)).
- Decide availability from the Core v1.8.35 code in the running container, not from the docs' labels.
- The lead session re-checks the claims that plans depend on directly against the code before publishing.
- Cube's documentation snapshot stays in `docs/cloud-vs-core/source/`, git-ignored and unpublished. The findings
  are our own analysis and are published.

## Consequences

- Findings cite files in the snapshot by path, so they can be checked.
- The findings describe Cube as of 2026-12-02 and Core v1.8.35. They must be re-checked when Cube is upgraded.
- We may copy behaviour and wire formats, not text, code or branding.

## Alternatives considered

- **Reading the docs by hand:** too slow for 337 pages and error-prone on Core/Cloud boundaries.
- **Trusting plan badges in the docs:** several were wrong in both directions (see section 4 of the research).
