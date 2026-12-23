# ADR 0005: Web stack: React, Vite, Express, ECharts

**Status:** Accepted, amended by [ADR 0018](/decisions/0018-platform-service), [ADR 0019](/decisions/0019-typescript-for-new-code) and
[ADR 0053](/decisions/0053-charts) (2026-12-22: the colour of a series that the author renamed) · **Date:** 2026-12-02 · **Applies from:** Phase 0

## Context

The first version of the UI needed a query builder, charts, saved charts and dashboards, built quickly and kept
small.

## Decision

- **Client:** React 19 built with Vite; plain CSS with light and dark variables; hash-based routing with no
  router library; `@cubejs-client/core` for queries (it handles Cube's "Continue wait" responses).
- **Server:** Node 22 with Express 5, `pg` and `jsonwebtoken`. One process serves the API, the Cube proxy and the
  built client.
- **Charts:** ECharts, rendered as SVG, with a categorical palette that passes a colour-blindness and contrast
  validator in both themes. Series colours are assigned by sorted series name, so a value keeps its colour across
  charts. Every chart has a table view.
- **Image:** two-stage Docker build; the runtime image has only production dependencies and runs as a non-root
  user.

## Consequences

- Small and easy to read, but plain JavaScript, with no tests and no component library. Phase 1 revisits
  TypeScript and the server split (decisions O1 and O2 in the roadmap).
- Cube Cloud draws charts with Vega-Lite. If AI-generated chart specifications matter later, we either teach the
  model our ECharts options or add Vega-Lite for that case.
- The 1.4 MB bundle is acceptable for now; splitting is a Phase 6 task.

## Alternatives considered

- **Next.js or another full framework:** more than a localhost tool needed.
- **Recharts / Chart.js:** fewer chart types and less control over marks than ECharts.

## Amendment (2026-12-03)

Decisions O1 and O2 are made: the server moves to a separate TypeScript platform service behind a reverse proxy, and new code is TypeScript ([ADR 0018](/decisions/0018-platform-service), [ADR 0019](/decisions/0019-typescript-for-new-code)).
