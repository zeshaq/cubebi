# ADR 0002: Isolation on the shared host

**Status:** Accepted · **Date:** 2026-12-02 · **Applies from:** Phase 0

## Context

The server runs many unrelated stacks (datamesh, labfordata, datalab and others). Three other Cube containers
already existed, every Docker subnet in 172.17–31.x was taken, and many ports were in use. The requirement was
that this project must not overlap with anything else.

## Decision

- Compose project `cubebi`; every container, volume, network and image is prefixed `cubebi-`.
- A dedicated bridge network `cubebi-net` pinned to `10.246.10.0/24`.
- Published ports only on `127.0.0.1`, in the `1845x` range (18450 web, 18451 Cube API, 18452 Postgres,
  18453 web dev server, 18454 Cube SQL API, 18455 docs dev server).
- Its own Postgres and sample data. It reads nothing from other stacks.

## Consequences

- Remote access needs an SSH tunnel until the reverse proxy and login exist (Phase 1).
- New services must take the next free `1845x` port after checking it is unused, and join `cubebi-net`.
- `scripts/verify.sh` checks that every published port is bound to localhost.

## Alternatives considered

- **Reusing the existing Superset, Trino or Keycloak from the datamesh stack:** less to run, but it couples the
  projects and breaks the isolation requirement.
- **Docker's default network allocation:** would have picked from the 192.168.x pool; a fixed subnet is
  predictable and documented.
