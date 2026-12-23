# Upgrade and measure a standalone deployment

Record the source and target commit IDs, image digests and target `VERSION`. Development builds can share a version. Older installations such as `phase-0` have only a Git revision. Keep the previous images, matching settings and model available for recovery.

## Prove the change on a copy

On a development host with a free slot 0, run from the main checkout. This replaces that slot's rehearsal copy. Substitute the installed revision for `phase-0` when testing a different upgrade.

```sh
export CUBEBI_SLOT=0 TMPDIR=/tmp/cubebi-scratch/slot0
./scripts/rehearse-rebuild.sh --upgrade-from phase-0 "$(git rev-parse HEAD)"
```

On 24 December 2026 the upgrade from `phase-0` to `63df85c` applied migrations through 0013, preserved the seeded content hash across redeployment and passed all 209 verification checks. Rehearse each new target separately.

## Cutover and rollback

1. Review migration, realm and configuration changes using the [release checklist](/guide/releases). Pause writes, take [matching backups](backup-restore) and check that recovery works before stopping the old services. Keep volumes intact.
2. In the clean deployment checkout at the selected target, retain the original environment and run `./scripts/init-env.sh --add-missing`. Review the new keys privately. Run `docker compose up -d --build --wait` with the same project name and overlays. Compose gates the platform on successful migration. Check `docker compose ps -a` for failed jobs before continuing.
3. Run `./scripts/verify.sh`. Check login and dashboard values as a restricted viewer and an editor before enabling writes.
4. On failure keep writes paused and stop the new services. Restore the previous revision, images and settings. If database or realm state changed, [restore both databases](backup-restore#restore) from the pre-upgrade backups on compatible versions before restarting the previous release. Never downgrade migration records by hand. Verify again and account for any writes lost since backup.

## Replay dashboard traffic

On an isolated, seeded rehearsal with demo users, export its slot, copy URL (`CUBEBI_URL`) and private `DEMO_USERS_PASSWORD`. Use Node 22 and run `node scripts/dashboard-load.mjs 16 6` for 16 distinct sessions and six views each. Keep credentials out of shell history. Run only when the copy is stable.

Local API measurements on the upgrade copy used the seven-tile dashboard with default, Web and last-six-month filters. Sign-in and browser painting are excluded. Runs shared the host with other tests and used progressively warmer caches. These short samples do not establish capacity.

| Users | Successful views | Failures | Median | p95 | Views/s |
| ---: | ---: | ---: | ---: | ---: | ---: |
| 1 | 3 | 0 | 198 ms | 1040 ms | 2.09 |
| 8 | 48 | 0 | 510 ms | 1329 ms | 12.38 |
| 16 | 96 | 0 | 337 ms | 2049 ms | 15.57 |
