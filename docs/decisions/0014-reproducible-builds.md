# ADR 0014: Reproducible builds: pinned images, anchored data, a verify script

**Status:** Accepted · **Date:** 2026-12-02 · **Applies from:** Phase 0

## Context

The owner wants to be able to rebuild the system exactly as it is, and to see later how it was built. Three
things stood in the way: image tags can be republished, the sample data depended on the day it was seeded, and
correctness had only been checked by hand.

## Decision

- Every image is pinned by digest, in `docker-compose.yml` and `web/Dockerfile`. npm dependencies are locked by
  `package-lock.json` and installed with `npm ci`.
- The sample data takes an anchor date (`SEED_ANCHOR_DATE`, default today). With the pinned Postgres image the
  same anchor gives byte-identical data; `2026-12-02` reproduces the original dataset.
- `scripts/verify.sh` checks a running stack (31 checks at the time of writing), including a fingerprint of the
  sample data.
- Versions and digests are listed in the [bill of materials](/reference/versions).

## Consequences

- Upgrading an image means changing tag and digest together, running the verify script and updating the bill of
  materials.
- GitHub Actions used by the docs deploy are pinned by major version tag only; tightening that is a Phase 6
  task.
- The docs snapshot from Cube cannot be reproduced exactly, because Cube's site changes; the fetch script notes
  this.

## Alternatives considered

- **Tags only:** simpler to read, but `postgres:16-alpine` and `node:22-alpine` move with every patch release.
- **Committing a database dump of the sample data:** exact, but large and opaque compared with a seeded
  generator.

## Amendment (2026-12-02)

After the Phase 0 review (gate G3, findings S2 and S3 and notes; report: `docs/history/reviews/2026-12-02-g3-phase-0.md`):

- `scripts/verify.sh` now has **38 checks**.
- **The fingerprint is enforced in the rehearsal.** Before, a fingerprint mismatch only printed a note, so the
  check could not fail. With `CUBEBI_EXPECT_REFERENCE=1` a mismatch is a failure, and
  `scripts/rehearse-rebuild.sh` sets it whenever it seeds with the reference anchor `2026-12-02`.
- **`npm ci` without fallback.** `web/Dockerfile` used to fall back to `npm install` if `npm ci` failed, which
  would have built a drifted lockfile with unpinned versions. It now runs `npm ci` only, so the build fails
  instead.
- **Init-complete marker.** The database's first-start script ends by creating `cubebi_init_complete` (the time
  and the seed anchor) in the `postgres` database, and the health check requires it. A first start that failed
  or was interrupted no longer reports healthy with a partial dataset. `SEED_ANCHOR_DATE` is validated (format,
  then a real date) before anything is created.
