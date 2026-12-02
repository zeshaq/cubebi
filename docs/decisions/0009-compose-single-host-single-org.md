# ADR 0009: Docker Compose on one host, one organisation per install

**Status:** Accepted · **Date:** 2026-12-02 · **Applies from:** Phase 1+

## Context

The platform design needed a deployment target and a tenancy model before any service was written.

## Decision

- Version 1.0 runs as one Docker Compose project on a single host.
- One install serves one organisation. There are no tenant IDs in our tables and one Cube application.

## Consequences

- No Kubernetes work, simple backup and restore, and an offline bundle that is just images plus Compose files.
- No high availability; capacity is whatever the host has. A sizing guide comes in Phase 6.
- Data separation between teams comes from groups and attributes, not tenants.
- Multi-organisation and Kubernetes packaging are in the backlog and would be new decisions.

## Alternatives considered

- **OpenShift/Kubernetes from the start:** the host has the tooling, but it multiplies packaging work before
  there is a product.
- **Multi-tenant:** every table, cache key and token would carry a tenant; rejected as premature.
