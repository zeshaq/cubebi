# Image upgrades

Every third-party image is pinned by tag **and** digest (`image:tag@sha256:…`). A tag alone is never enough:
tags are rebuilt upstream (Keycloak `26.8.2` was rebuilt several times), so a rebuild must not change what a
checkout deploys. Change the tag and digest together, in every file that names the image, in one pull request,
and update the bill of materials in `docs/reference/versions.md` in the same pull request. One image bump per
pull request, so a failure has one cause and one rollback.

Never test a bump on the live stack, and never delete live data to test one: no `docker compose down -v`, no
removal of the `cubebi-pgdata` or `cubebi-cubestore` volumes, no restore against the live databases. Prove the
bump on an isolated copy first. If storage or schemas changed, plan to restore the matching backup before restarting old images.

## Getting the digest

```sh
docker pull <image>:<new-tag>
docker image inspect <image>:<new-tag> --format '{{json .RepoDigests}}'
```

Record the digest of the multi-platform index, exactly as the current pins do. Then check that every occurrence
of the old image was changed:

```sh
git grep -nF -e '<old-tag>' -e '<old-digest>'
git grep -n 'node-version' -- .github/workflows

```

## Which files move

| Image | Files to change together |
|---|---|
| Cube `cubejs/cube` | `cube/Dockerfile` (the `FROM`); `docker-compose.yml` (`cubestore` service, `cubejs/cubestore`, kept on the same Cube version) |
| Postgres `postgres:16-alpine` | `docker-compose.yml` (`db` service); `db/setup/Dockerfile` (same tag and digest) |
| Keycloak `quay.io/keycloak/keycloak` | All three `FROM` lines of `keycloak/Dockerfile` (`builder`, `server`, `realm`), identical tag and digest |
| Node `node:22-alpine` | `platform/Dockerfile` and `agent/Dockerfile` (both stages), `egress/Dockerfile`, `docs/Dockerfile`, `renderer/Dockerfile` and `proxy/Dockerfile` (client or site build), `scripts/test-api.sh` (`NODE_IMAGE`), `tests/ui/Dockerfile`, `tests/realm/idp-flow.mjs`, `tests/realm/oidc-flow.mjs`, `tests/web/egressCompose.test.mjs`, `CLAUDE.md` docs-build command, `.github/workflows/ci.yml` (`node-version`) |
| Caddy `caddy:*-alpine` | `docs/Dockerfile` and `proxy/Dockerfile` (second `FROM`) |

The platform, agent and egress images run Node directly. Keep package managers and
their installed tools out of those final stages. Test the worker, migrations and
pass-through services too, since they reuse the platform image. Only the
PostgreSQL setup utility drops `gosu`. The database keeps its upstream entry point.
Check the completed archive, including the two optional AI images, before release.
A clean source check alone does not establish the contents of the final images.

## Proving it on a copy

Use an unused slot and its own scratch directory; the rehearsal builds a throwaway stack from the previous
version and upgrades it to the working tree, then runs `verify.sh` on the copy. It never
writes to the live stack.

```sh
CUBEBI_SLOT=N TMPDIR=<scratch folder> ./scripts/rehearse-rebuild.sh --upgrade-from <previous tag or commit> --worktree
```

If KEEP=1 left a copy, remove it afterwards with `./scripts/rehearse-rebuild.sh --remove` (same `CUBEBI_SLOT`). The copy must
pass before the live deploy. Per-image extra checks:

- **Cube:** `node --test 'tests/cube/*.test.mjs'` (hooks, before the rehearsal) and re-check the undocumented
  Core behaviour in [ADR 0001](/decisions/0001-cube-core-as-engine) and section 2 of the
  [research overview](/cloud-vs-core/). Pre-aggregations rebuild themselves; do not delete `cubebi-cubestore`.
- **Postgres:** `CUBEBI_SLOT=N TMPDIR=<scratch folder> ./scripts/test-migrations.sh` (throwaway database).
  Within one major version (16.x → 16.y), `db/init` runs only on an empty data directory, so existing data is
  untouched. A major bump (16 → 17) is a dump-and-restore, never a new major on the old `cubebi-pgdata`:
  dump `bi_app` and `keycloak` first, restore them into the new major, recreate `warehouse` with the same
  `SEED_ANCHOR_DATE`, and re-record the reference-data fingerprint in `docs/reference/versions.md`
  ([Backup and restore](/runbooks/backup-restore)).
- **Keycloak:** `./scripts/test-realm.sh` (throwaway `cubebi-kctest-…` containers). Keycloak migrates its
  `keycloak` database on first start, one-way: an older Keycloak refuses a dump taken after the migration.
  Back up `keycloak` before the first start of the new version, on the copy and on live. Also confirm the
  admin-events expiration is still stored as the realm attribute `adminEventsExpiration` (26.8.2); if a
  release renames it, `verify.sh` and `keycloak/realm/0006_admin_events.sh` would pass unnoticed — read the
  new release's `EventsTab.tsx` or set an expiration on the copy and check where it lands.

## Deployment and rollback

For standalone HTTPS with delivery enabled, use the [staged upgrade and rollback procedure](/runbooks/version-upgrade#verify-the-isolated-https-profile) with the original overlay list. Reconcile accepted work with the receiver while the worker and entry are stopped. Keep the verified images available for rollback.

On the base development stack, preserve the old commit, images, model, configuration and a verified [backup](/runbooks/backup-restore). Include a separate warehouse backup if the data cannot be regenerated. Follow the [rebuild runbook](/runbooks/rebuild) in a maintenance window. Check the deployed versions, sign-in, representative queries and stored reports.

If verification fails, stop writes. On the base stack with unchanged storage and schemas, return to the previous pins and rebuild. For incompatible migrations, restore the matching pre-upgrade backup onto compatible storage first. Never start an older Postgres binary on a data directory upgraded to a new major version. Rehearse the complete recovery on a copy before reopening access.

## Release note

Every bump adds a note to `docs/reference/versions.md` (the table row, plus the date) and to the release notes:

```text
<image>: <old tag> (<old digest, first 12 chars>) -> <new tag> (<new digest, first 12 chars>)
Files: <list>. Verified on a copy: rehearse-rebuild --upgrade-from <ref> (+ <extra checks run>).
Backup before deploy: <stamp>. Rollback: <pin revert | restore of <stamp> dumps>.
```

State what changed upstream that matters (Cube behaviour, Postgres major, Keycloak migration) and what was
deliberately not changed. A bump with no verification evidence is not merged.
