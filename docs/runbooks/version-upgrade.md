# Upgrade and measure a standalone deployment

Record the source and target commit IDs, image digests and target `VERSION`. Development builds can share a version. Older installations such as `phase-0` have only a Git revision. Keep the previous images, matching settings and model available for recovery.

## Prove the change on a copy

On a development host with a free slot 0, run from the main checkout. This replaces that slot's rehearsal copy. Substitute the installed revision for `phase-0` when testing a different upgrade.

```sh
export CUBEBI_SLOT=0 TMPDIR=/tmp/cubebi-scratch/slot0
./scripts/rehearse-rebuild.sh --upgrade-from phase-0 "$(git rev-parse HEAD)"
```

On 24 December 2026 the upgrade from `phase-0` to `63df85c` applied migrations through 0013, preserved the seeded content hash across redeployment and passed all 209 verification checks. Rehearse each new target separately.

## Verify the isolated HTTPS profile

Use a disposable installation with synthetic data, the installed commit and the same
[HTTPS, isolation, worker and relay overlays](standalone#isolate-a-fresh-https-copy).
Keep the origin, issuer, seed date and volume names stable across the upgrade.
Keep mail on local test endpoints. Disable provider calls. The ordinary
`verify.sh` depends on development listeners that this profile removes.

1. Record the source and target revisions, the image manifest and the exact Compose file list.
   Record content IDs and counts, access grants, schedules, the warehouse totals for each test
   country and the applied schema and realm versions. Check both sign-in and sign-out.
2. Pause writes, worker dispatch and the entry point. Back up both databases and the matching
   private settings together using the [backup runbook](backup-restore). Keep TLS material and
   the old images under the same access controls. Verify that you can restore to another empty
   copy. Keep the original volumes intact.
3. Install the chosen images with the same overlays and settings. Allow only the versioned
   migration and realm jobs to update their ledgers. Check their exit codes and the checksums.
   Reuse the full Compose file list on every stop, start and redeploy. The base recovery helper
   selects only the development file.
4. Run the checks below from the target tree. For a slot copy, set the matching
   `CUBEBI_SLOT`, scratch `TMPDIR` and `CUBEBI_PREFIX` (for example `cubebi-rb7` for slot 7).
   Use the copy’s renamed Compose files and the test issuer trusted by curl. Omit flags
   for relay groups that are absent.

```sh
./scripts/verify-base-isolation.sh --standalone --smtp --directory-smtp --ai --check-state
./scripts/status.sh --copy --json
```

The first command checks the single loopback port, network membership, setup exits,
health checks, running image references and IDs against the tree and local images, and
every application migration checksum. Independently compare those IDs with the selected
archive. The second command checks internal probes and the public HTTPS name. Inspect
the result for failed, unknown or missing checks. A running process without a probe
still needs a functional check. On a standalone installation use slot 0, omit the
copy prefix and omit `--copy`.

Repeat the baseline comparisons after a second unchanged start. Test published and draft
content, changed permissions, masked measures, delivery to a local sink and model exports.
For a rollback exercise, use the **old** images and matching pre-upgrade backups on
separate clean volumes. Check the old ledger and all baseline comparisons before
reopening access. Never run an old application against a newer schema. A rollback to a
backup loses later writes. It cannot retract messages or other external effects.
Reconcile pending runs and sign-out cutoffs before re-enabling dispatch.

## Cutover and rollback

1. Review migration, realm and configuration changes using the [release checklist](/guide/releases). Pause writes, take [matching backups](backup-restore) and check that recovery works before stopping the old services. Keep volumes intact.
2. In the clean deployment checkout at the selected target, retain the original environment and run `./scripts/init-env.sh --add-missing`. Review the new keys privately. Run `docker compose up -d --build --wait` with the same project name and overlays. Compose gates the platform on successful migration. Check `docker compose ps -a` for failed jobs before continuing.
3. For the isolated profile, follow [the HTTPS checks](#verify-the-isolated-https-profile). On the development stack, run `./scripts/verify.sh`. Check login and dashboard values as a restricted viewer and an editor before enabling writes.
4. On failure keep writes paused and stop the new services. Restore the previous revision, images and settings. If database or realm state changed, [restore both databases](backup-restore#restore) from the pre-upgrade backups on compatible versions before restarting the previous release. Never downgrade migration records by hand. Verify again and account for any writes lost since backup.

## Replay dashboard traffic

On an isolated, seeded rehearsal with demo users, export its slot, copy URL (`CUBEBI_URL`) and private `DEMO_USERS_PASSWORD`. Use Node 22 and run `node scripts/dashboard-load.mjs 16 6` for 16 distinct sessions and six views each. Keep credentials out of shell history. Run only when the copy is stable.

Local API measurements on the upgrade copy used the seven-tile dashboard with default, Web and last-six-month filters. Sign-in and browser painting are excluded. Runs shared the host with other tests and used progressively warmer caches. These short samples do not establish capacity.

| Users | Successful views | Failures | Median | p95 | Views/s |
| ---: | ---: | ---: | ---: | ---: | ---: |
| 1 | 3 | 0 | 198 ms | 1040 ms | 2.09 |
| 8 | 48 | 0 | 510 ms | 1329 ms | 12.38 |
| 16 | 96 | 0 | 337 ms | 2049 ms | 15.57 |
