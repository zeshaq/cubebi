# Phase 6: Hardening and packaging

**Milestone M6: Version 1.0 · Status: In progress · Rough effort: 3–5 weeks**

Make the product safe to hand to someone else: reviewed for security, backed up, upgradable, sized, documented,
and installable on a machine with no internet.

**Depends on:** all earlier phases for the final release. Security (6.1) and dashboard hardening (6.7)
can proceed as soon as the affected features are available.

## Epics and tasks

### 6.1 Security

| ID | Task | Size | Depends on | Status |
|---|---|---|---|---|
| 6.1.1 | Threat model for the whole stack: who can reach what, with which token. Written in the design pages for boundaries and for the token on each hop. | M | | ✅ |
| 6.1.2 | Authorisation review of every platform endpoint against the permission matrix; fix gaps; add tests | M | 6.1.1 | ✅ |
| 6.1.3 | [Dependency and image scanning in CI](/guide/dependency-policy). Critical npm advisories block unless allowlisted. Trivy reports filesystem findings and scans all eleven standalone runtime images. | S | 1.1.3 | ✅ |
| 6.1.4 | Container hardening: non-root users, read-only root filesystems, dropped capabilities, `no-new-privileges`, memory and CPU limits | M | | ✅ |
| 6.1.5 | Web hardening: HTTPS at the proxy with a real certificate and a public host name (`CUBEBI_PUBLIC_HOST`, added to `CUBEBI_ALLOWED_HOSTS`), `Strict-Transport-Security` for that name only; rate limits on sign-in and APIs; request size limits. The Content-Security-Policy and the other security headers arrive with task 1.1.5. From epic 1.3: re-check ADR 0025's cookie risks with HTTPS (including point 3's `Partitioned` route, which the `__Host-` prefix does not close), rename the session cookie `__Host-cubebi_session`, remove `openid-client`'s `allowInsecureRequests`, require an `https://` public URL, re-check Safari and Firefox, and re-check the `[::1]` risk of decision D-1.3-i once there is a real host name | M | 1.1.5 | ☐ |
| 6.1.6 | Secrets: rotation runbook for every key in `.env`; no secret in logs (checked by a test). The runbook names every key. A source test rejects secret environment values in console calls, and Cube proxy errors drop URL passwords. | S | | ✅ |
| 6.1.7 | Independent security review of the finished code and release images. [Standalone v1.0 is exempt from independent clearance](/runbooks/standalone-v1-assessment#decisions-required-before-production). Resolve all applicable high and critical findings before release. | M | 6.1.2 | ☐ |

### 6.2 Backup, restore and upgrades

| ID | Task | Size | Depends on | Status |
|---|---|---|---|---|
| 6.2.1 | `scripts/backup.sh` and `scripts/restore.sh`: all databases, the Keycloak realm, the model repository, configuration; Cube Store is rebuilt, not backed up | M | | ✅ |
| 6.2.2 | Scheduled backups with retention; a restore drill onto a clean host, checked by `scripts/verify.sh` | M | 6.2.1 | ✅ |
| 6.2.3 | Upgrade procedure: version file, migrations run before services start, rollback steps; tested by upgrading from the previous tag | M | 1.1.2 | ✅ |
| 6.2.4 | Policy for upgrading pinned images (Cube, Postgres, Keycloak): bump, verify, release note | S | | ✅ |

### 6.3 Offline release bundle

| ID | Task | Size | Depends on | Status |
|---|---|---|---|---|
| 6.3.1 | Build script that produces a versioned bundle: all images as an archive, Compose files, migrations, default model, docs, checksums | M | | ✅ |
| 6.3.2 | Sign the bundle and publish a software bill of materials; verify Cube's own image signatures at build time | S | 6.3.1 | ☐ |
| 6.3.3 | `install.sh`: load images, generate secrets, start, seed, run `verify.sh` | M | 6.3.1 | ✅ |
| 6.3.4 | Install test on a clean virtual machine with networking disabled (AI off) | M | 6.3.3 | ✅ |
| 6.3.5 | Check that the UI loads nothing from the internet (fonts, icons, scripts) | S | | ✅ |

### 6.4 Observability

| ID | Task | Size | Depends on | Status |
|---|---|---|---|---|
| 6.4.1 | Structured JSON logs with a request ID that follows a request through proxy, platform, Cube and worker | M | | ✅ |
| 6.4.2 | Metrics endpoint for the platform, worker and agent; log rotation and disk-usage guidance | S | 6.4.1 | ✅ |

### 6.5 Performance and sizing

| ID | Task | Size | Depends on | Status |
|---|---|---|---|---|
| 6.5.1 | Load test: a realistic mix of dashboard views for a target number of concurrent users; record the results | M | | ✅ |
| 6.5.2 | Tune query concurrency, connection pools and Cube Store; publish a sizing guide (users → CPU, memory, disk) | M | 6.5.1 | ✅ |
| 6.5.3 | Front-end performance: bundle splitting, lazy-loaded chart library, large-table virtualisation. The chart library is brought forward to Phase 2 (plan 2.6 charts, package 5, D-2.6-j); pages one by one, ECharts in parts and compression in the proxy stay here | S | | ✅ |

### 6.6 Documentation and release

| ID | Task | Size | Depends on | Status |
|---|---|---|---|---|
| 6.6.1 | Complete the guides: user, modeler, administrator, operator; every setting in the configuration reference | L | | ✅ |
| 6.6.2 | The docs site served from the stack itself, so it is available offline | S | | ✅ |
| 6.6.3 | Accessibility pass on the main flows (keyboard, contrast, screen reader) | M | | ✅ |
| 6.6.4 | Third-party notices (the licence file itself is task 1.8.6); a standing check of `LICENSE`'s hash; a check that no Cube documentation or branding ships in the product | S | | ✅ |
| 6.6.5 | Release notes, version tag `v1.0.0`, final build-log entry | S | all | ☐ |

### 6.7 Dashboard hardening

Standalone follow-up, 2026-12-28. Dashboard reads and Cube queries now use
[bounded retries](/guide/dashboards) after short traffic-limit refusals.
As of 2026-12-29, a traffic limit during Cube startup no longer ends recovery early. The client keeps a separate count for each kind of retry.
The initial model field request now also recovers from traffic limits and temporary gateway errors before tiles load.
The report picker loads only in edit mode. After two seconds without a new traffic limit, one read per page can retry with a shorter random delay if no other traffic retry is waiting. Concurrent reads retain the wider delay. Server budgets are unchanged. See the [measured workload](/runbooks/standalone-v1-assessment#workload) before changing the eight-user planning assumption.
When the HTTPS server reports pressure, the standalone client spaces successive dashboard navigations. Rapid moves between dashboards also share an Inbox count refresh within ten seconds. Reads still check current permissions and data.

The 2026-12-25 review identified **four release blockers** (6.7.1–6.7.4) and **four follow-ups** (6.7.5–6.7.8).
Development regression tests cover all eight tasks. The [standalone acceptance](/runbooks/standalone-v1-assessment) record distinguishes the four blocker checks on the isolated copy from deployment acceptance.

| ID | Task | Size | Depends on | Status |
|---|---|---|---|---|
| 6.7.1 | **Blocker.** Verify that the editor enforces current permissions throughout a session. Cover draft and published views separately, including changes of access and delayed responses. | M | 1.6.3, 2.1.3 | ✅ |
| 6.7.2 | **Blocker.** Keep tile values, labels, freshness and actions tied to the same query. Announce loading and prevent stale interactions during date, metric and time-grain changes, including reset and out-of-order responses. | M | 2.3.3, 2.3.5 | ✅ |
| 6.7.3 | **Blocker.** Keep pending edits recoverable across navigation. Surface failed saves and revision conflicts, preserve the newer revision and let the editor recover or explicitly discard their changes. | M | 2.1.3 | ✅ |
| 6.7.4 | **Blocker.** Preserve the selected dashboard tab in Print view. Check a non-first tab against print media and the rendered PDF and PNG, including a single tile from that tab. | M | 2.2.3, 4.2.2, 4.2.4 | ✅ |
| 6.7.5 | **Follow-up.** Two rapid Create submissions should save one dashboard. Allow a deliberate retry after failure. Test clicks and keyboard submission. | S | 2.1.3 | ✅ |
| 6.7.6 | **Follow-up.** Keep temporary chat filters private. Disable print and download during a preview or confirm the saved scope before output. Test both dashboard and tile actions. | S | 3.9.2, 4.2.4 | ✅ |
| 6.7.7 | **Follow-up.** Cancel stalled downloads on timeout or navigation, release the controls and prevent late file saves. Test stalls before and during the response body. | S | 4.2.4 | ✅ |
| 6.7.8 | **Follow-up.** Fit axis labels, legends and KPI content to the plot area. Reduce space above the first KPI on phones. Check both axes, long labels, keyboard access and 200% zoom. | M | 2.2.1, 2.6.2 | ✅ |

Run the browser regressions on an isolated copy in both themes at desktop and phone widths. Use two sessions
for permission changes and two editor tabs for conflicts. Include delayed and failed queries and compare
print output with files from the renderer. Record the four blocker results in the
[production review](/roadmap/phase-5-ops-modeling-lakes#_5-10-cubebi-on-datamesh) under 5.10.6.

## Development checks

The dashboard tests in `tests/ui/pages/` exercise revoked access, rejected saves, navigation, delayed
queries and rapid creation. The offline browser suite checks temporary filters and stalled downloads.
The renderer fixture in `tests/ui/demo/render-output.mjs` checks a non-first tab in PDF and PNG.
The [candidate record](/history/datamesh-review) identifies the checks for all four blockers.
Run `scripts/test-demo-ui.sh --release` after the web build to include metric and grain changes and late replies.

The 6.1.2 matrix checks exact permission names across registered routes, CSRF on writes and Cube
requests under simulated roles. The independent review in 6.1.7 remains open for the shared release.
For 6.1.4, Compose limits cover the platform, proxy, optional application services, database setup,
migration and realm jobs, PostgreSQL, both Cube processes, Cube Store and Keycloak. Plan container recreation and verify existing volume ownership before upgrading. For 6.1.5, verify the release certificate,
browser cookie behaviour and network boundaries on the deployment configuration.

## Exit criteria

1. A fresh machine with no internet installs from the bundle and passes `scripts/verify.sh`.
2. A restore from last night's backup onto a clean host passes `scripts/verify.sh` and shows the same content.
3. An upgrade from the previous tagged version keeps all content and passes `scripts/verify.sh`.
4. Resolve and retest applicable high and critical findings. Standalone v1.0 requires no independent sign-off.
5. The load test meets the target agreed at the start of the phase, and the sizing guide is published.
6. The release candidate passes the dashboard regression checks for 6.7.1–6.7.4.

## Change log

- 2026-12-02: Page created.
- 2026-12-03: Task 6.1.5 takes over HTTPS, the public host name and `Strict-Transport-Security` from task 1.1.5,
  by the owner's decision (see the phase 1 change log).
- 2026-12-05: Task 6.1.5 gains the five items the epic 1.3 plan carries to it (`docs/plans/1.3-sign-in.md`, "Carried
  to later epics"; decisions D-1.3-g and D-1.3-j, package 2 step 1): re-check ADR 0025's cookie risks with HTTPS, the
  `__Host-` cookie prefix, removing `allowInsecureRequests`, an `https://` public URL, Safari and Firefox, and (from
  revision 3, D-1.3-i) the `[::1]` risk once there is a real host name.
- 2026-12-06: Task 6.1.5's re-check of ADR 0025's cookie risks names point 3's `Partitioned` route, which the
  `__Host-` prefix does not close (G1 pass 3 of epic 1.3 package 1, note 4).
- 2026-12-25: Added epic 6.7 for the dashboard production review and updated the phase status to reflect work already delivered.
- 2026-12-25: Verified the route matrix (6.1.2), constrained setup containers (6.1.4) and tested long chart labels, both axis orientations and keyboard access on narrow displays (6.7.8).
- 2026-12-26: Restricted remaining containers (6.1.4) and added guarded backup and single-database restore commands (6.2.1).
- 2026-12-26: Completed 6.2.2 with an opt-in daily timer, verified set retention and a [two-guest offline restore](/runbooks/offline-bundle#clean-host-recovery-drill-26-december-2026). For 6.1.5, added HTTPS cookie and IPv6 loopback regression checks. Public certificate, browser partitioning and deployment acceptance remain open.
- 2026-12-26: Added [local monitoring](/runbooks/monitoring) for 6.4.1 and 6.4.2, a measured optional [pilot profile and sizing guide](/runbooks/sizing) for 6.5.2 and [distribution checks](/guide/releases#distribution-checks) for 6.6.4. Verify sustained capacity on the target deployment.
- 2026-12-26: Completed 6.6.1 with [role guides](/guide/getting-started#start-with-your-role), [standalone settings](/reference/configuration#standalone-delivery-settings) and [delivery troubleshooting](/runbooks/standalone#check-a-missing-delivery). For 6.1.5, validate standalone HTTPS sign-in with the local Keycloak directory before enabling real email. The existing HTTPS profile requires an external identity provider.
- 2026-12-26: Added a separate [local Keycloak HTTPS rehearsal](/runbooks/standalone#rehearse-https-with-local-keycloak) for 6.1.5. It keeps the directory available to the worker with the same HTTPS issuer as the app. Verify a real certificate, release host, browser cookie behaviour and relay before enabling external email.
- 2026-12-26: For 6.3.2, rehearsed the [local CycloneDX inventory](/runbooks/offline-bundle#generate-a-local-software-bill-of-materials) on all nine images of an unsigned development bundle. Release signing, publication and verification of Cube’s upstream signatures remain open.
- 2026-12-26: Recorded [standalone test evidence and pending acceptance](/runbooks/standalone#test-candidate-and-release-acceptance) for `664b109`. Added [offline verification](/runbooks/offline-bundle#verify-a-signed-test-candidate) of the three test signatures. Tasks 6.1.5, 6.1.7, 6.3.2 and 6.6.5 remain open.

- 2026-12-26: For 6.1.5, confirmed trusted HTTPS sign-in forms on Chromium, Firefox and Linux WebKit on the private pilot. Verified SMTP submission and a streamed synthetic DeepSeek answer. Native Safari and the remaining cookie checks are still pending. The review of deployment guidance clarified HTTPS request limits and worker spending settings.
- 2026-12-26: For 6.3.2, added an optional eleven-image AI bundle, exact inventory checks and a release build mode requiring the vendor’s verified Cube and Cube Store identity. The pinned images still need verifiable vendor signatures. Keep 6.1.7 and 6.6.5 open for review of the final revision and publication.
- 2026-12-26: Recorded [inbox delivery and the independent review](/runbooks/standalone#subsequent-private-pilot) and the [signed eleven-image installation](/runbooks/offline-bundle#private-installation-check-26-december-2026). Reopened 6.1.3 because Trivy checks the filesystem only. The private review leaves 6.1.7 open. Native Safari and cookie checks, vendor verification and publication remain pending under 6.1.5, 6.3.2 and 6.6.5.
- 2026-12-27: The [isolated private pilot](/runbooks/standalone#isolated-private-pilot-27-december-2026) passed its network, relay and login-form checks. The [offline installation](/runbooks/offline-bundle#private-installation-check-27-december-2026) passed all 207 startup checks. Native Safari and cookie partitioning remain open under 6.1.5. These results do not clear the image checks, release review, vendor signatures or publication.
- 2026-12-27: For 6.1.5, the [standalone HTTPS rehearsal](/runbooks/standalone#rehearse-https-with-local-keycloak) now checks Chromium, Firefox and Linux WebKit with temporary trust stores. Sign-in recovery names the current site. The disposable copy passed first-party cookie, identity, CSRF refusal and account-menu sign-out checks. Native Safari, the separate partitioned cookie case and final target acceptance remain open.
- 2026-12-28: Completed 6.1.3 with a separate CI job for the nine built images and both digest-pinned upstream images. Missing images and scanner errors fail the job. Trivy findings remain report-only. Independent review and resolution of high-severity findings remain open under 6.1.7.
- 2026-12-28 · For 6.7.4, fit printed charts between the two 12 mm margins on landscape A4. Give compact dashboard charts enough height for the eight category labels in the regression case. Check the rightmost value in both dashboard and single-tile exports.
- 2026-12-29 · Recorded the [standalone acceptance](/runbooks/standalone-acceptance) decision on [`7f921e5`](https://github.com/zeshaq/cubebi/commit/7f921e541cf049fd490ccebf4fc071376b52e5f0). The deployment profile, independent review, trusted signing and publication decisions remain open.
- 2026-12-31 · The [standalone reassessment](/runbooks/standalone-v1-assessment) covers `9758788`. Each dashboard click group met the five-second p95 target. From list navigation, the 16-user rapid group reached 7,282 ms at p95. Keep planning for eight paced users. R18–R21 blocked that build.
- 2026-12-29 · The [standalone v1.0 assessment](https://github.com/zeshaq/cubebi/blob/a5e39fc77dce555106f77d2a268db2d14cc52f52/docs/runbooks/standalone-v1-assessment.md) covers [`fcdd7ab`](https://github.com/zeshaq/cubebi/commit/fcdd7abd217a245c4979cbd7eefdc7b658873223). The production hold remains. Keep 6.1.5, 6.1.7, 6.3.2 and 6.6.5 open for deployment-specific acceptance, independent clearance, publisher verification and release approval.
- 2026-12-31 · For 6.1.5, the [private hostname and certificate checks](/runbooks/standalone-v1-assessment#browser-checks-with-the-private-pilot-certificate) passed first-party sessions and inactivity on three Linux engines. The initial check left support scope open. For 6.1.7 and 6.3.2, the two new packages have verified inventories. Independent production clearance and trusted Cube signatures remain open.
- 2026-12-31 · [R21 passed on `705ecb3`](/runbooks/standalone-v1-assessment#browser-checks-with-the-private-pilot-certificate) for first-party HTTPS in default Linux Chromium 161.0.8219.4, Firefox 162.0.1 and WebKit 27.2. The owner limited support to those profiles. Native Safari is outside scope. Keep 6.1.5 open for deployment checks. R18–R20 still block final qualification. The next endurance run must [isolate delivery schedules](/runbooks/standalone-v1-assessment#isolate-the-next-endurance-run) from upgrade tests.
- 2026-12-31 · For 6.3.2, [R20 passed](/runbooks/standalone-v1-assessment#signed-cube-images) for the two v1.8.36 digests. The release build can verify Cube’s signed provenance before building. Bundle signing and inventory publication remain on hold. Keep 6.1.7 open and the R19 review material local. R18 grading remains pending.
- 2027-01-01 · For 6.1.7, the [technical review of `d3b8fbb`](/runbooks/standalone-v1-assessment#independent-review-of-the-merged-build) recommended a hold. Reconcile the image findings with the archived digests and document fixes and retests. Rehearse [staged recovery](/runbooks/version-upgrade#stage-the-isolated-restart) with prior delivery receipts before owner acceptance.
- 2027-01-01 · For 6.1.7, the [delivery ledger check](/runbooks/version-upgrade#reconcile-delivery-receipts) passed on isolated copies of schemas 0032 and 0033. R19 still requires independent image findings and retests, rollback with actual local receipts and owner acceptance.
- 2027-01-01 · For 6.1.7, the [receiver rehearsal](/runbooks/standalone-v1-assessment#rollback-with-a-local-mail-receiver) used two archived development packages. Two manual requests and one daily occurrence matched three distinct receipts. The restored worker resumed without repeating those messages. At that point the first-release baseline still needed an owner decision.
- 2027-01-01 · For 6.1.7, the owner approved [`phase-0` for content and archived `705ecb3` for worker rollback](/runbooks/standalone-v1-assessment#first-release-recovery-baseline). The tagged upgrade to `d3b8fbb` preserved the dashboard but failed eight browser checks. After correcting the test expectations, the fresh installation and clean tagged upgrade to `a9f08ca` passed. A separate [warehouse restore](/runbooks/standalone-v1-assessment#synthetic-warehouse-recovery) recovered all 74,484 synthetic orders. Repeat both baseline tests on the frozen candidate. R19 stays open for itemized image review, fixes and retests where applicable, and owner acceptance.
- 2027-01-01 · The owner resumed standalone PostgreSQL development and deferred R19 to release preparation. Keep 6.1.7 open. Review the final source and images, repeat the applicable checks and obtain owner acceptance before release. The pilot and production hold remain unchanged.
- 2027-01-02 · For 6.2.3, the [rollback ledger](/runbooks/version-upgrade#reconcile-delivery-receipts) now distinguishes report links, dashboard reminders and dashboard files. The read-only query passed on disposable schemas 0032, 0033 and 0044. Repeat receipt reconciliation on the frozen release candidate. R19 remains open.
- 2027-01-02 · The owner [removed R19](/runbooks/standalone-v1-assessment#decisions-required-before-production) for standalone v1.0. The shared review task stays open. Recovery tests, publisher verification and owner approval still apply.
- 2027-01-02 · The [private standalone 1.0.0-rc.1 tests](/runbooks/standalone-v1-assessment#standalone-1-0-0-rc-1) passed on `f6e0907` for offline installation, recovery, first-party Linux browsers, data accuracy, Chat and eight paced users. The owner deferred the eight-hour run. Keep deployment-host checks, signing and publication pending.
- 2027-01-02 · For 6.3.2, the owner deferred [standalone bundle signing](/roadmap/standalone#candidate-1-0-0-rc-1) until distribution planning. Keep the task open. Upstream publisher verification still applies.
