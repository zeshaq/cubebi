# ADR 0024: Cube's configuration and model built into an image

**Status:** Accepted · **Date:** 2026-12-03 · **Applies from:** Phase 1 (task 1.2.5)

## Context

Until task 1.2.5, `cubebi-cube` and `cubebi-cube-refresh` ran the pinned `cubejs/cube` image with the repository's
`cube/` folder bind-mounted at `/cube/conf`. So the live Cube read `cube.js` and the data model from whatever the
working tree held: a checked-out branch, or a half-finished edit, reached the next Cube start without any review or
deploy. Because Cube compiles the model only when it starts, a deploy also needed a separate
`docker compose restart cube cube-refresh`, which no check could confirm: gate G2 of epic 1.1 found that after a
deploy done by the written steps, `verify.sh` passed while the live Cube still ran an older `cube.js` (G2-S1).

Epic 1.2 adds containers that run scripts at every deploy (the database setup and the Keycloak realm). Its rule 2 says
no container reads a script or configuration from the working tree; this record makes that true for Cube first.

## Decision

- **An image of our own.** `cube/Dockerfile` starts `FROM` the pinned `cubejs/cube` image (the same tag and digest
  as before) and copies `cube.js` and `model/` into `/cube/conf`; nothing else changes, and Cube Core is not patched.
  Compose builds it as `cubebi-cube:local` (the `cube` service builds it; `cube-refresh` runs the same image with
  `pull_policy: never`, as `migrate` runs the platform's). The bind mount of `./cube` is gone.
- **The build context is `cube/`**, filtered by `cube/.dockerignore`, written as an allow-list: `*`, then `!cube.js`
  and `!model/`. Nothing else in `cube/` (the Dockerfile itself, a stray `.env`, an editor's backup) can enter the
  image.
- **A model change goes live through the deploy.** `docker compose up -d --build` rebuilds the image when `cube/`
  changed and recreates both Cube containers; there is no separate restart. Editing the checkout changes nothing that
  runs.
- **Checks that can fail**, in `scripts/verify.sh` ("Deployed configuration", also alone with `--deploy-only`):
  1. no container of the stack mounts a host folder, except `<prefix>-db`'s `db/init` (which Postgres reads once,
     on an empty data directory), nor a volume whose name does not start with `<prefix>-` (an anonymous volume
     included; added by the G1 review of package 1 of the 1.2 plan, B1);
  2. `<prefix>-cube` and `<prefix>-cube-refresh` run the image `<prefix>-cube:local`;
  3. every container started from a `cubebi-…:local` image runs the image id that tag names now, so an image
     rebuilt but not deployed is caught;
  4. for each Cube container, the file list and SHA-256 of `cube.js` and every model file inside it equal those of
     the tree `verify.sh` runs from, in both directions (a file missing from the image fails, not only a changed
     one). A difference fails with `CUBEBI_EXPECT_TREE=1`, which the rehearsal, CI and the orchestrator's deploy
     set; otherwise it is an information line, because a reviewer may run a branch's `verify.sh` against a stack
     that runs another commit.

  Their refusal cases run inside `scripts/rehearse-rebuild.sh` on its copy (a changed tree that is not deployed;
  an image rebuilt and not deployed) and in `verify.sh --self-test`, never by hand on a running stack.
- **The restore runbook's image check** covers every image the stack builds (`cubebi-platform:local`,
  `cubebi-proxy:local`, `cubebi-cube:local`), since its `docker compose up -d --wait` starts each as it is.

Rejected: a folder the deploy writes and mounts (a copy of `cube/` outside the checkout). It moves the problem to a
second folder that nothing versions, needs a step of its own to fill, and is harder to rehearse than an image that
Compose already builds and the rehearsal already renames.

## Consequences

- The live Cube runs exactly what was deployed; a branch checked out on the host changes nothing until the
  orchestrator deploys an approved head.
- Deploying a model change recreates both Cube containers. Cube Store keeps its volume, so pre-aggregations are not
  rebuilt from nothing; queries fail for the seconds Cube takes to start.
- One more image to build, and the Cube tag and digest now live in `cube/Dockerfile` instead of
  `docker-compose.yml` ([versions](/reference/versions)).
- The hook tests (`tests/cube/`) still load `cube/cube.js` from the tree; the image holds the same file, and check 4
  says so on every verified deploy.
- Epic 5's reviewed model workflow (several compiled models) will need its own answer; this record covers one model
  per install.
