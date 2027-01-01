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
2. Block incoming traffic and pause writes. Stop the HTTPS entry and worker using the
   [staged procedure](#stage-the-isolated-restart) below. Record in-flight jobs and collect
   receipts from the local test sink. [Capture the delivery ledger](#reconcile-delivery-receipts)
   at the backup boundary and again before any rollback. Preserve the original volumes,
   old images, TLS material and private settings. Take matching backups of both databases
   and prove recovery on a separate empty copy. Include a plan for warehouse data and
   work accepted after the backup.
   The [base backup and restore blocks](backup-restore) select the development stack and
   restart services. Do not run those blocks unchanged on the isolated profile. Stop if a
   tested recovery procedure for the selected overlays is unavailable.
3. Use the target archive and [stage the restart](#stage-the-isolated-restart).
   Keep external access blocked throughout verification.
4. Once the worker and entry are running, run the checks below from the target tree.
   For a slot copy, set the matching `CUBEBI_SLOT`, scratch `TMPDIR` and `CUBEBI_PREFIX`
   (for example `cubebi-rb7` for slot 7). Use the copy’s renamed Compose files and the
   test issuer trusted by curl. The example includes both SMTP overlays with AI off.
   Omit flags for absent relays.

```sh
./scripts/verify-base-isolation.sh --standalone --smtp --directory-smtp --check-state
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
Repeat the same staged restart for rollback.

### Stage the isolated restart

The delivery worker can dispatch as soon as it starts. A database restore can make a
previously delivered message look pending again. Keep both the worker and the entry
stopped until you reconcile the restored records with the receiving system.

Use Bash in the installation directory. Keep the project name and exact overlay list
for every command. This example uses the isolated HTTPS profile with AI off. Append
any configured SMTP overlays to the array before the first command. Block external
traffic first and keep it blocked even when the loopback listener returns.

```bash
stack=(docker compose -f docker-compose.yml -f docker-compose.worker.yml
  -f docker-compose.deliveries.yml -f docker-compose.standalone-https.yml
  -f docker-compose.isolated.yml)
"${stack[@]}" stop https-entry worker
"${stack[@]}" ps -a
```

Confirm both services are stopped. Complete the backup or recovery step with writes
paused. Stop the old services before changing revisions. In the selected installation,
recheck the project, overlay list and settings. Verify every local image ID against the
chosen archive before starting anything. If a tag points elsewhere, stop.

```bash
"${stack[@]}" up -d --no-build --pull never --wait platform cube-refresh realm proxy
"${stack[@]}" ps -a
```

Check that `db-setup`, `migrate` and `realm` exited successfully. Verify both ledgers,
migration checksums, database contents, grants and [sign-out cutoffs](#check-sign-out-cutoffs-across-a-restore). Confirm neither
`worker` nor `https-entry` is running. [Reconcile delivery receipts](#reconcile-delivery-receipts)
before starting the worker. **If any outcome is uncertain, keep dispatch stopped.**

After reconciliation, start the worker.

```bash
"${stack[@]}" up -d --no-build --pull never --wait worker
```

Confirm worker health and check the run ledger and sink again. If they agree,
start the loopback entry.

```bash
"${stack[@]}" up -d --no-build --pull never --wait https-entry
```

Run the [full HTTPS checks](#verify-the-isolated-https-profile) now. They require a
healthy worker and entry. Keep writes paused until all comparisons pass.

### Check sign-out cutoffs across a restore

Keep the worker and entry stopped. Compare the restored sign-out cutoffs and
grants with the backup **before** signing in to test the copy. Confirm that the
application restored zero sessions. Compare the cutoffs again against the last
pre-rollback record. A sign-out after backup advances the user’s cutoff, even
when only one browser signs out. Restoring both databases can lose that change.

For a synthetic rehearsal, retain both snapshots. Use the test account’s
**Sign out everywhere** action on the isolated copy, verify that the new
cutoff is later than the intervening sign-out and confirm the session has
ended. Record that action separately from the restore comparison. For a real
recovery, keep access closed until the owner has resolved any intervening
revocations and permission changes for every affected user.

### Reconcile delivery receipts

Capture the ledger at backup and again before any rollback. On both upgrade
and restore, capture it before and after worker startup. At each point, record
the UTC cutoff and compare each expected delivery with the independent local
receiver log through that cutoff. Retain the snapshots, acceptance records
and receiver log outside the restored databases.

Use the following read-only transaction in an authorized `psql -X` session on
`bi_app` with `ON_ERROR_STOP` enabled. It covers application migrations 0032 and
0033. Keep the output private. Record the source revision and image IDs with it.

```sql
BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;
SET LOCAL TIME ZONE 'UTC';
SELECT transaction_timestamp() AS captured_at, max(version) AS version
FROM public.schema_migrations;

SELECT d.id AS delivery_id, d.report_id, d.email AS mail_enabled,
       d.run_now, d.pending_request_id, s.id AS schedule_id,
       s.state, s.next_run_at
FROM public.report_deliveries d
LEFT JOIN public.schedules s ON s.kind = 'delivery' AND s.target_id = d.id
  AND s.owner_sub = d.owner_sub AND s.issuer = d.issuer
ORDER BY d.id;

SELECT id AS run_id, schedule_id, target_id AS delivery_id, request_id,
       trigger, planned_for, started_at, ended_at, status, reason
FROM public.job_runs
WHERE kind = 'delivery'
ORDER BY id;
COMMIT;
```

- A manual request can exist **before it has a run**. Follow its
  `pending_request_id` while `run_now` is true, then its `request_id` in the
  run history. Include runs whose schedule was deleted. On 0033 the worker
  carries `pending_accepted_at` into `planned_for` for manual requests.
  Recovery can mark requests older than six hours as `missed`.
  That status cannot tell you whether the receiver saw it before rollback.
- Compare scheduled work by schedule, delivery and planned UTC time. Check
  `next_run_at` for occurrences that could run again on restart. A scheduled
  run may have no request ID until claimed. After restore, the database can
  reuse numeric IDs assigned since backup.
- For each expected email, correlate the run with the local receiver's
  receipt ID, test recipient, report and time window. Report mail does not
  include the CubeBI request ID. Require a unique match in both directions.
  Keep dispatch stopped for missing history or IDs needed to match a request,
  uncertain sends or unmatched receipts. Account for cancellations, refusals
  and work without email separately. A successful run alone cannot prove receipt.

Suppose a manual request was pending at backup. The receiver logged it once
after backup, then the platform accepted a second request before rollback.
Restoring the backup makes the first request pending again and loses the second.
If the first runs again, the log shows two receipts for two requests. Equal
counts hide a duplicate for the first and a missing receipt for the second.

On a disposable rehearsal, check that a **Remove schedule** action for a
pending manual request preserves the cancellation record. On schema 0033,
look for the original request ID and planned time, a null schedule ID, no
start time, status `refused` and reason `target_gone`. Match that record to
the request and its earlier receipt. Keep the receipt in the reconciliation
even though the restored history shows a refusal. Removing the schedule
also stops future occurrences. Never apply this action to other schedules
without a decision about their future runs.

Keep the worker stopped if the restored state could repeat a delivery or
omit accepted work. Record the affected requests and agree on a resolution
with the owner. Verify the result against the retained receipts before
dispatch resumes. After worker startup, check the ledger and new receipts
again before opening access.

## Cutover and rollback

1. Review migration, realm and configuration changes using the [release checklist](/guide/releases). Rehearse the exact upgrade and rollback on a copy first. Keep the original volumes intact.
2. For the isolated profile, follow the [HTTPS procedure](#verify-the-isolated-https-profile) from the start, including the pause before backup. Retain the original environment, run `./scripts/init-env.sh --add-missing` in the selected target and review new keys privately before starting target services. Avoid rebuilding or starting all services together.
3. On the development stack only, use the [development rehearsal](#prove-the-change-on-a-copy) and `./scripts/verify.sh`. On either profile, check login and dashboard values as a restricted viewer and an editor before enabling writes.
4. On failure, block access, stop dispatch and keep writes paused. Stop the new services. Restore the previous revision, images and settings. If database or realm state changed, restore both databases from matching pre-upgrade backups on compatible versions. Never downgrade migration records by hand. Repeat reconciliation before dispatch and verify again before reopening access.

## Replay dashboard traffic

On an isolated, seeded rehearsal with demo users, export its slot, copy URL (`CUBEBI_URL`) and private `DEMO_USERS_PASSWORD`. Use Node 22 and run `node scripts/dashboard-load.mjs 16 6` for 16 distinct sessions and six views each. Keep credentials out of shell history. Run only when the copy is stable.

Local API measurements on the upgrade copy used the seven-tile dashboard with default, Web and last-six-month filters. Sign-in and browser painting are excluded. Runs shared the host with other tests and used progressively warmer caches. These short samples do not establish capacity.

| Users | Successful views | Failures | Median | p95 | Views/s |
| ---: | ---: | ---: | ---: | ---: | ---: |
| 1 | 3 | 0 | 198 ms | 1040 ms | 2.09 |
| 8 | 48 | 0 | 510 ms | 1329 ms | 12.38 |
| 16 | 96 | 0 | 337 ms | 2049 ms | 15.57 |
