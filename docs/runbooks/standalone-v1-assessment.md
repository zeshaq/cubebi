# CubeBI Standalone v1.0 production assessment

**2 January 2027 · NO-GO for production.** The owner removed independent security clearance (R19) from the standalone v1.0 release requirements. Candidate qualification and owner approval remain pending. Keep the pilot unchanged and AI off. Continue to plan for eight users with time between interactions. This decision covers standalone PostgreSQL and local Keycloak. DataMesh and optional extensions remain outside the assessment.

## Standalone 1.0.0-rc.1

The [private candidate source](https://github.com/zeshaq/cubebi/commit/f6e0907063901cfc3201d13e8498888b3d1c27b6) and the [merged tree](https://github.com/zeshaq/cubebi/pull/227) match. The unsigned Linux amd64 bundle includes the optional agent and relay with product AI off. Tests used isolated copies and synthetic data. **The owner deferred the eight-hour workload.** The earlier endurance result applies only to `9758788`.

| Check | Result on this candidate |
| --- | --- |
| Package and publisher | Both pinned Cube v1.8.36 publisher attestations verified during packaging. All 1,186 file hashes, 11 image identities and 11 software inventories matched. Distribution checks covered 77 browser files and 527 license entries. |
| Offline installation and recovery | Two fresh Ubuntu guests had no external network. The installer passed 207 checks. A second guest restored the matching backup and passed 207 checks after the application restore, after the Keycloak restore and at final verification. All ten comparisons matched. |
| Upgrade from `phase-0` | The packaged images preserved the dashboard, seven linked reports, layout, eight grants and storage volumes. All 46 application migrations and seven realm script checksums matched. The day rollup agreed with PostgreSQL. |
| Delivery rollback | The worker upgraded from `705ecb3` at schema 0033 to 0046. On separate storage, the earlier worker resumed after receipt reconciliation. Three receipts survived unchanged and a fourth request delivered once. Restart added no duplicates. This exercise covered report links using an isolated receiver. |
| Synthetic warehouse | The restore and replay recovered 74,484 orders and 159,568 lines. All 45 totals matched. Repeating the replay preserved the result. |
| Empty rollups | Three cold starts and one interrupted refresh produced 40 correct reads and 710 unavailable responses. No partial totals or false alerts appeared. The first complete pair of results after the interruption took 78.876 seconds. |
| Browser sessions | Chromium 161.0.8219.4, Firefox 162.0.1 and WebKit 27.2 passed first-party HTTPS checks on Linux. After 1,861 seconds idle, all three required sign-in again. The isolated proxy used a different non-root user ID for read-only certificate access. |
| Eight paced users | All 24 dashboard visits showed seven fresh tiles. The 95th percentile was 2,697 ms from click and 2,708 ms from opening the list. The 168 queries completed without error. This sample covers three waves 15 seconds apart. |
| Chat quality | The isolated OpenAI evaluation passed 156 of 156 trials at the candidate revision. The audit confirmed 90 exact numerical results and date windows and 66 separately judged responses. The estimated cost was $1.12. |

The [source rehearsal](https://github.com/zeshaq/cubebi/pull/227) also passed 211 startup checks, 171 Node API tests, 352 browser checks and 374 restore checks across 22 cases. The ten service filesystems matched the packaged images. The only image configuration difference was the Compose project label.

The first offline backup attempt stopped because the guest startup process lacked a home directory. The harness supplied it on a fresh guest. The recovery watcher later stopped early. The guest completed normally and its saved installer logs and data comparisons confirmed the result. The package stayed unchanged.

This candidate excludes the optional renderer, scheduled-file overlay and Mailpit. The browser checks cover first-party Linux sessions. Native Safari, embedded sign-in, external SMTP and deployment-host acceptance remain outside these tests.

## Earlier assessments

**The proposed AI quality target (R18) passed on `5471333`.** The [independent technical review](#independent-review-of-the-merged-build) of `d3b8fbb` recommended a hold. [Publisher verification (R20)](#signed-cube-images) passed for the pinned v1.8.36 upstream images. The prior [`705ecb3` package](https://github.com/zeshaq/cubebi/commit/705ecb32e8824979a29a24240828cd5cfb00fd35) still uses v1.8.35 and cannot pass that check. [Browser acceptance (R21)](#browser-checks-with-the-private-pilot-certificate) covers only the approved Linux profiles on that earlier build.

**The earlier full assessment covers `9758788`.** Of the [25 findings](#the-25-review-findings), 21 passed, two passed in part and two were open. This build met the dashboard latency target in every tested group after the [previous build](https://github.com/zeshaq/cubebi/blob/a5e39fc77dce555106f77d2a268db2d14cc52f52/docs/runbooks/standalone-v1-assessment.md) missed it. The [follow-up on the four blockers](#follow-up-on-the-four-blockers) covers `92ceb37` and `705ecb3`. The later documentation and offline evaluation changes are outside the `705ecb3` development package.

- **Dashboard speed.** At 16 rapid users the 95th percentile (p95) from click to painted results fell from 6,309 to **3,942 ms**. Starting at the dashboard list, p95 was **7,282 ms**. That longer visit exceeded five seconds in 64 of 96 cases. [Both intervals](#browser-stress) matter for sizing.
- **Chat quality.** The [R18 evaluation](/history/evals/2027-01-01-calendar) on `5471333` passed all 156 trials, including 90 numerical checks and 66 independent reviews.
- **Accuracy.** During [three cold starts and an interrupted refresh](#empty-stores-and-interrupted-refresh), all 40 successful reads matched PostgreSQL. The other 692 reads reported unavailable data. None returned a partial total.
- **Endurance.** The [uninterrupted eight-hour run](#eight-hour-mixed-workload) with 16 users completed 69,698 actions and 6,899 dashboard views with zero errors. Browser p95 was 539 ms. All 272 expected messages matched local deliveries. See the [delivery count investigation](#delivery-count-investigation) for the earlier failed run.

## Decisions required before production

**R19 removed on 2 January 2027.** Standalone v1.0 with local PostgreSQL and Keycloak can proceed to candidate preparation without an independent security report or sign-off. The [earlier review](#independent-review-of-the-merged-build) remains a historical hold on its build. No clearance was issued. Existing CI checks, fixes and retests for applicable high and critical findings, and the shared [Phase 6 requirements](/roadmap/phase-6-hardening-packaging#_6-1-security) remain unchanged.

| Finding | Evidence still needed |
| --- | --- |
| Workload | The [candidate](#standalone-1-0-0-rc-1) passed the short paced sample. The owner deferred the eight-hour run. Keep delivery fixtures separate from recovery tests. |
| Recovery | Both [first-release baselines](#first-release-recovery-baseline) passed on the candidate. Confirm recovery on the intended host and agree on the recovery point and replay source for any real warehouse. |

Keep the same source revision and image set for the remaining qualification. Obtain owner approval before starting the deferred eight-hour run. [Isolate and reconcile every delivery](#isolate-the-next-endurance-run). Reassess affected evidence if the build changes.

Before a rollout, repeat installation, restoration and capacity checks on the intended host. Agree on a recovery point and replay source for any real warehouse. Confirm the mail route separately. The owner deferred signing the CubeBI bundle on 2 January 2027. Keep the candidate private and unsigned. Revisit signing when planning distribution. Verify upstream Cube and Cube Store publisher signatures during packaging as before. Signing, transfer and publication each require separate authorization.

Only the isolated chat evaluation used paid AI, with synthetic data. The pilot and production remained unchanged. The lab sent no external mail. All development packages stayed private.

## Follow-up on the four blockers

Two changes followed the full assessment of `9758788`. [PR 177](https://github.com/zeshaq/cubebi/pull/177) reserved the last model call for text and required evidence of date boundaries. [PR 178](https://github.com/zeshaq/cubebi/pull/178) corrected conflicting chart instructions and supplied a complete 24-month window. All 40 PR checks and six post-merge workflows passed. The follow-up covered chat quality, package identity, publisher evidence and browser behavior. The eight-hour workload, recovery and upgrade results remain specific to `9758788`.

### Chat quality on the revised builds

The [follow-up evaluation](/history/evals/2026-12-31) matched the rows and dates in 87 of 90 numerical trials on `92ceb37` and 90 of 90 on `705ecb3`. The [independent review](/history/evals/2027-01-01) passed 64 of the remaining 66 trials on the latter build. Two refusals failed. Keep AI disabled. Each new candidate needs a complete run on its own code and images.

[PR 180](https://github.com/zeshaq/cubebi/pull/180) tightened the offline evaluation checks. For a non-numerical response to count, the record must identify the answering model and the approved judge. They must be different models. The January review used DeepSeek V4 Pro to grade saved Flash answers. [PR 187](https://github.com/zeshaq/cubebi/pull/187) revised the refusal instructions and rejected simulated tool markup.

The [R18 retest](/history/evals/2027-01-01-repeat) on `be8d78a` passed 155 of 156 trials. All 18 refusals passed. One order count included an extra day. [PR 188](https://github.com/zeshaq/cubebi/pull/188) clarified calendar boundaries and listed the permitted rule names.

The [R18 evaluation](/history/evals/2027-01-01-calendar) on `5471333` passed all 156 trials, including 90 numerical checks and 66 independent reviews. All three first-half order counts excluded 1 July. All 21 guidance lookups succeeded. This result uses one build and one set of references. It does not authorize AI use in the pilot.

### Review packages and publisher identity

| Object | First follow-up | Second follow-up |
| --- | --- | --- |
| Commit | `92ceb37627d6a3f7668856e6479bc779ba94667d` | `705ecb32e8824979a29a24240828cd5cfb00fd35` |
| Bundle manifest | `6080e3966bc3935fbbf54cebacfbc33c13b8be8e266855173c0d24fcdc58abae` | `fd211669522af197a08a6d76cd42de0d8218e0e840f690b8fae2b379da2ec7eb` |
| Image archive | `bf1aa64c90d62f13a7b141e68b2bd1d2049683564db5d6ddd6b017b8ca2fd95c` | `7b33a758e150126686368a2916a097db929cf28165b80e70bad4696868bc1678` |
| Software inventory | `5cde4a6fb8ae37dc177565f1ba2895ab0c622d4f299c380cbeac530d77746606` | `6f7d7ec30f961fbde83a030ebc3601466a13ab4464b5e7714e5e5b6acf0c7377` |
| Transfer manifest | `4278e7bac6c21dbbe77ff1035d5df715ddce29258fb86036af55836e5903b8f6` | `a9a3c4e6a6222f65698e180a59f76ad00e39666b8b03c65daa4b7b759b9da319` |

All identifiers below the commit row are SHA-256 digests. Both development packages stayed private.

For each build, a separate Codex reviewer matched the Git tree, 1,079 source files, 1,083 bundle entries and 1,101 package entries. The reviewer checked all 91 archive blobs, the descriptors, configurations and layers of 11 Linux amd64 images, and 23,047 component entries in 11 CycloneDX reports. This establishes package identity and completeness. The [earlier signed review](/runbooks/standalone#private-standalone-candidate) covered controls for private testing.

The private review request for `705ecb3` binds the source tree to all 11 image digests, configurations and inventory reports. The review below covers a later package. Both earlier packages stayed local.

**R20 on v1.8.35.** The [earlier transfers](/runbooks/offline-bundle#private-installation-check-26-december-2026) used a private distribution key. Disposable test signatures verified locally, but neither key identifies Cube. Neither [old index](#upstream-image-verification) had a usable vendor signature. GitHub returned HTTP 404 for the attestation lookups. The replacement pins use the documented release policy below.

### Signed Cube images

**R20 passed for these two upstream inputs only.** [Cube’s verification guide](https://github.com/cube-js/cube/blob/d3600045fa941a29c5c03dccdde987b49781f661/docs-mintlify/cube-core/verifying-images.mdx) identifies [v1.8.36](https://github.com/cube-js/cube/releases/tag/v1.8.36) as the first release with signed attestations. Both indexes below verified against the release workflow at `refs/tags/v1.8.36` and [source commit `e3f0024`](https://github.com/cube-js/cube/commit/e3f0024e6fc2c0a7aee27a0e6b704385b4bad334).

| Docker Hub input | Verified index SHA-256 | Publisher run |
| --- | --- | --- |
| `cubejs/cube:v1.8.36` | `a6163d16186da6690ec122e4ec7130ecd05feb09bcd69c36aad97d79e4df2ef0` | [Attempt 2](https://github.com/cube-js/cube/actions/runs/46652080924/attempts/2) |
| `cubejs/cubestore:v1.8.36` | `0a66090be248c2e2777ce01b2d1e29c428f65c10958879788c5cc21720c3a79f` | [Attempt 1](https://github.com/cube-js/cube/actions/runs/46652080924/attempts/1) |

Cosign 3.1.3 verified the SLSA v1 statements using the [exact issuer and certificate subject](offline-bundle#verify-cube-images-before-a-release-build). It rejected the v1.8.37 identity for both digests. GitHub CLI independently verified the repository, signing workflow, tag and source commit for both indexes and the Linux amd64 manifests. It also verified both amd64 SPDX inventories. Cube notes that those inventories omit Rust crates compiled into the binaries.

Repeat verification for each release build. The CubeBI image adds local configuration and models to the verified Cube base. Keep the package local. No release is approved.

### Independent review of the merged build

**R19 decision on 1 January 2027 · Hold.** Three independent, read-only Codex reviewers assessed [`d3b8fbb`](https://github.com/zeshaq/cubebi/commit/d3b8fbb59a48fa72cdcf6df68966ef5e25209c52) after [PR 182](https://github.com/zeshaq/cubebi/pull/182). The owner authorized an AI-assisted technical review and retains the production decision. The unsigned package and detailed evidence stayed local. This review did not grade any chat responses.

- **Application controls.** The reviewers checked identity, per-user access, masking, sharing, audit and disabled AI behavior against the source and existing tests. The upgrade from `06bc28a` to `316ed09` used the same target Git tree as the merge. It passed 211 verification checks, the API suites including 348 access and 490 role checks, 352 browser checks and 374 recovery checks. Both revisions already had application migration 0033 and realm script 0007. This development rehearsal built its own images.
- **Finished images.** All 11 archived image identities and their inventory reports matched the private review record. The [CI image job](https://github.com/zeshaq/cubebi/actions/runs/53015753938/job/164156403998) reported 786 high and 10 critical occurrences across 11 images. The [report-only policy](/guide/dependency-policy) allows the job to pass. Shared components can appear repeatedly, and CI built or pulled its own images. These totals cannot establish how many findings apply to the archive. The review lacked itemized decisions and retest evidence tied to its image digests.
- **Distribution files.** The archived license and 527 dependency entries matched the source inventory. The [client distribution check](/guide/releases#distribution-checks) passed on the 69 files served by the archived proxy, including the browser notices. All 11 CycloneDX reports matched the inventory. These checks establish file consistency only.
- **Recovery and delivery.** An all-service restart could resume dispatch before receipt reconciliation. The [staged restart procedure](version-upgrade#stage-the-isolated-restart) keeps the worker and HTTPS entry stopped during reconciliation and uses the selected images with builds and pulls disabled. The Compose regression test checks the service dependencies at each start for every combination of the two mail overlays with AI off.

**Database follow-up on 1 January.** The [delivery ledger queries](version-upgrade#reconcile-delivery-receipts) tracked one synthetic pending request through migration 0033 and a separate restore of 0032. Both application and Keycloak dumps were restored on disposable PostgreSQL instances. The [separate worker rehearsal](#rollback-with-a-local-mail-receiver) added the independent receiver.

### First-release recovery baseline

The owner approved two tests for standalone v1.0 on 1 January 2027. No earlier published release combines the tagged content with the delivery worker.

1. **Tagged content.** Upgrade [`phase-0`](https://github.com/zeshaq/cubebi/commit/34af56b109f5762bc67747534636e37f1b9569f6) to the chosen revision. The tag predates Keycloak and the worker. On the [isolated source upgrade](version-upgrade#prove-the-change-on-a-copy) to `d3b8fbb`, the normalized content hash matched. A separate check matched all seven report links, positions and widths in the generated dashboard document and confirmed its first published version. The migrated dashboard and seven reports had the expected `everyone` grants. All 33 application migration and seven realm script checksums matched. The Cube Store image changed and retained its data volume. The unchanged restart recreated zero containers.
2. **Worker rollback.** Use the archived [`705ecb3`](https://github.com/zeshaq/cubebi/commit/705ecb32e8824979a29a24240828cd5cfb00fd35) development images as the earlier worker. Upgrade to the chosen package, restore onto separate volumes with the earlier images and [match every receipt](#rollback-with-a-local-mail-receiver). This use of `705ecb3` grants no production clearance for its old pins.

**Browser regression.** The first tagged run passed 344 of 352 browser checks. Two checks failed in both themes at desktop and phone widths. The keyboard sequence required **Filter** and the tab order required **Highlight matches**. Migration 0010 leaves cross-filtering off. The current demo seed turns it on. The test now reads the published setting and checks the corresponding controls. The [offline fixture](/reference/testing#demo-dashboard-in-ci-test-demo-ui-sh) exercises both settings. The application and stored dashboard remain unchanged.

[Test revision `a9f08ca`](https://github.com/zeshaq/cubebi/commit/a9f08ca455e3b5ae0af2664c7af19e00b63882f9) changes four test files. The application and migrations match `d3b8fbb`. Each run used its own source build. The image IDs for the ten target services stayed consistent within each run from startup through the API checks.

| Development copy | Saved cross-filtering | Chromium checks | Restore checks | Overall |
| --- | --- | ---: | ---: | --- |
| `phase-0` to `d3b8fbb` | Off | 344/352 | 374/374 | Failed on keyboard checks |
| Fresh `a9f08ca` | On | 352/352 | 374/374 | Passed |
| `phase-0` to `a9f08ca`, first attempt | Off | 352/352 | Interrupted during setup | Incomplete |
| `phase-0` to `a9f08ca`, clean retry | Off | 352/352 | 374/374 | Passed |

Each copy passed 211 startup checks, 170 Node API tests and 1,324 other API checks. The complete restore suites covered 22 cases each. The configuration refusal tests passed on those copies. The first corrected upgrade exited 143 during restore setup. The cause is unknown. The clean retry started from the tag with new volumes. It matched the original content, all 40 ledger entries and the generated dashboard fields, including the disabled cross-filter setting.

A separate offline test deliberately supplied incorrect settings and removed or added **Filter** and **Exclude** buttons. The keyboard checks rejected all 14 variations across desktop and narrow screens.

Repeat the tagged upgrade and worker rollback against the same frozen candidate. These development results do not qualify a release. Keep the worker and entry stopped while any outcome is uncertain. Never resend confirmed work. The owner requires explicit approval for **each** replay, cancellation or schedule change during recovery.

### Synthetic warehouse recovery

A separate drill on two isolated PostgreSQL instances used the four sales tables from `d3b8fbb` and fictional transactions across 12 countries. The backup covered 74,330 orders through 30 December 2026 UTC. An independent journal retained the next 24 hourly batches. Those added 154 orders and 314 lines and changed 24 earlier order statuses.

After restore and replay through 31 December UTC, **74,484 orders and 159,568 lines** matched the source. Every row in all four tables matched. PostgreSQL and an independent calculation agreed on 45 groups covering overall totals, months, countries, channels and statuses. The checks included units, revenue after discounts, cost and gross profit.

The exercise rejected a missing batch, an equal-count substitution, an out-of-order batch and repeated batches. Interrupting the first transaction left the restored data unchanged. The warehouse reader could read all four tables and could not update orders. The first cleanup check ran before Docker finished removing the two instances. Both were confirmed absent. A repeat with a bounded removal check passed.

This exercise used a test journal outside CubeBI. It demonstrates exact [recovery of the synthetic records](version-upgrade#recover-the-warehouse) through the chosen cutoff. Real data requires a separately agreed source, recovery point and tested replay path.

### Rollback with a local mail receiver

The 1 January rehearsal used preserved development images from `705ecb3`, upgraded to `d3b8fbb` and restored the earlier version on separate clean volumes. Both packages already had application migration 0033 and realm script 0007. No compatible previous release was available. The isolated copy used synthetic data and a dedicated TLS mail receiver with no external route. Builds and pulls were disabled.

| Checkpoint | Application state | Independent receiver |
| --- | --- | --- |
| Backup | Four report schedules, one pending manual request and no runs. A duplicate request was refused. | Empty |
| Upgrade | The pending request survived. The platform accepted a second manual request for a different report. A daily run came due. | Three distinct receipts, one for each request or occurrence |
| Restore | The original request was pending again. The daily occurrence was due again. The later acceptance was absent from the restored database. | All three receipts remained available outside the restored databases |

The [receipt check](version-upgrade#reconcile-delivery-receipts) used request IDs for manual work and the planned UTC time and schedule for the daily run. It matched each report, recipient and send window to a unique receipt. With dispatch stopped, the test rejected a missing receipt, an ambiguous match and an equal-count substitution that duplicated one delivery and omitted another.

The matching application and Keycloak backups restored four reports, four grants, the sign-out cutoff and zero application sessions. The 33 application checksums and seven realm records matched both packages. Rebuilding the synthetic warehouse at the same seed date reproduced order counts, quantities and totals for all 12 countries.

The test owner removed the two synthetic schedules that could repeat the earlier deliveries. The restored database recorded cancellation of the pending request as `refused / target_gone` with its original request ID and no start time. The earlier receipt remained in the independent log. The later request also had a confirmed receipt and needed no replay. The test owner [signed out everywhere](version-upgrade#check-sign-out-cutoffs-across-a-restore) to advance the restored cutoff beyond the post-backup sign-out.

The worker resumed without repeating a delivery. A fresh request for the fourth report then produced exactly one more receipt. The restored database reused **run ID 2** for this request. Before rollback that number belonged to the manual request accepted after backup. The two requests had different request IDs and different reports. A further restart left the total at four unique receipts, with no missed or repeated messages. Retain the independent receipt log across a restore.

The [approved baseline](#first-release-recovery-baseline) replaces the previous-release requirement for standalone v1.0. Record each high and critical finding against the exact images, document applicability, correct and retest applicable findings, and obtain the owner’s decision. Keep the production hold.

### Browser checks with the private pilot certificate

**R21 passed on `705ecb3` for first-party HTTPS with the three approved Linux profiles below.** The owner limited standalone v1.0 support to these versions with default privacy settings. Native Safari, embedded sign-in, other versions and custom privacy policies are outside this scope. Linux WebKit supplies no evidence for native Safari.

The lab repeated the `92ceb37` checks on an isolated copy at the private pilot hostname on port 443 with its existing Let’s Encrypt chain. All eight service containers matched six image digests from the [second package](#review-packages-and-publisher-identity). A local test harness directed fresh headless browsers to the copy without changing public DNS, host trust or the pilot. Only the copy’s proxy could read the key through a read-only mount. It used a different non-root UID for file access. The copy published no ports and used synthetic accounts and an in-memory database.

| Default Linux profile | Identity and reports after 1,861 seconds idle | Separate display preference test |
| --- | --- | --- |
| Chromium 161.0.8219.4 | Both returned HTTP 401, then the sign-in form appeared. | Each site retained its own choice. |
| Firefox 162.0.1 | Both returned HTTP 401, then the sign-in form appeared. | All sites showed the latest choice. |
| WebKit 27.2 | Both returned HTTP 401, then the sign-in form appeared. | All sites showed the original direct choice. |

All three passed trusted sign-in, HSTS, recovery guidance, switching from owner to viewer, sign-out and session loss. Sign-in and session cookies were host-only, Secure, HttpOnly and unpartitioned. The sign-in cookie used SameSite=Lax and the `__Host-cubebi_session` cookie used SameSite=Strict. Logout without a CSRF token failed and left the session usable. Valid logout removed the session cookie. The copy also passed password change, callback and directory lookup.

The display test used a separate fixture with the same hostname and chain, one direct visit and two embedding sites. Three fresh profiles per engine reproduced the [earlier observations](#browser-acceptance) for a harmless `Partitioned` preference. The fixture used no login cookies. Do not depend on cross-site preference isolation. Recheck the release host, certificate and network configuration before rollout.

## Candidate identity

The full assessment used [one merged revision](https://github.com/zeshaq/cubebi/commit/9758788dbf643ccea7ead06557b8e5ebcf9480ae) and one private development package. This assessment was prepared afterward. A change to executable code or an image requires a new qualification decision.

| Object | Commit or SHA-256 |
| --- | --- |
| Source | `9758788dbf643ccea7ead06557b8e5ebcf9480ae` |
| Bundle manifest (`SHA256SUMS`) | `fd935b6773384a2a19047a34282fb661be20c1a603bb73733ecbf824165b18df` |
| Image archive | `5f84515e596a802ed840c441da8d15b65d4c98804dea941b18e25adc2117b83b` |
| Software inventory | `f9fcc978fe2ea3718742d302914f9ecb339a0875588b1a0f0001930d56b04ba9` |
| Transfer manifest (`RELEASE.sha256`) | `cbe891316ed1887332bda24d6ffd7db0bc09456e58d9fd7eecfd719d3cda7614` |

Offline checks matched all 1,099 files and 11 image descriptors. The 11 CycloneDX reports list 23,047 component entries, counted within each image. The package includes documentation, the optional AI service and its relay. The core workload used eight image references and kept AI disabled.

Three signatures made with a disposable test key verified locally. Checks with a different fingerprint or source revision failed as expected. The lab removed the test key. The private review index links each image to its descriptor, configuration and inventory. A separate read-only reviewer recomputed the archive, manifest, inventory, descriptor and configuration hashes and found no discrepancy. Independent production clearance remains pending.

### Upstream image verification

On v1.8.35 the public [Cube](https://hub.docker.com/r/cubejs/cube) and [Cube Store](https://hub.docker.com/r/cubejs/cubestore) indexes matched both pinned digests. The build records for Linux amd64 and arm64 on both images identified [the same upstream commit](https://github.com/cube-js/cube/commit/7e669f0599136a644b32b4c80a0ad79bcdf7a1bd) for [v1.8.35](https://github.com/cube-js/cube/releases/tag/v1.8.35).

| Upstream input | Pinned SHA-256 |
| --- | --- |
| Cube | `00e19f87245dc1936f4bccbeac4827f82fb0b55904536370f21ebc7bbccabb4f` |
| Cube Store | `d8ace7adce38e70180f057dafca510f112be7df5328a517de45ab9aedb3b10b9` |

The [upstream workflow](https://github.com/cube-js/cube/actions/runs/46034285512) recorded successful Cube Store jobs in the first attempt, which was later cancelled. The Cube jobs matched the successful second attempt. This establishes consistency with the build records. These historical inputs remain unverified. See the [replacement pins](#signed-cube-images) for the verified pair.

## Regression coverage

The [evaluation](https://github.com/zeshaq/cubebi/pull/170), [browser](https://github.com/zeshaq/cubebi/pull/171), [dashboard](https://github.com/zeshaq/cubebi/pull/172), [calendar](https://github.com/zeshaq/cubebi/pull/173), [query scope](https://github.com/zeshaq/cubebi/pull/174) and [empty results](https://github.com/zeshaq/cubebi/pull/175) PRs passed all 119 checks on their final commits. The documentation preview for PR 174 passed on an earlier commit with identical documentation. All 18 post-merge workflows passed. Separate copies isolated writes, empty stores, retention changes, model compilation and delivery races. The packaged copy used loopback HTTPS, a test certificate issuer, synthetic identities and a mail catcher with no outbound route.

| Suite | Result |
| --- | --- |
| Platform | 3,696 tests plus compilation, type checking, lint, formatting and the isolated PostgreSQL worker exercise passed. |
| Browser client and renderer | 1,096 web tests, 35 rendering cases and four isolated file-output tests passed. The visual check found zero changed pixels out of 28,800. Three startup cases, four display variants, retry cancellation and report picker recovery passed. |
| Other components | 129 agent, 54 Cube, 55 operations and tooling, and 90 Python tests passed. |
| Full stack | 211 startup checks, 1,324 API checks including 348 authorization checks, and 352 browser checks across 19 files passed. |
| Recovery | 374 checks across 22 application and Keycloak restore cases passed. All five configuration checks returned to normal after testing invalid states. |
| AI disabled | Ten test identities covered 52 questions and 67 distinct reference loads with zero faults. All 18 log checks passed. Three offline repetitions gave 18 expected answers and 54 expected refusals using fixtures. |

## The 25 review findings

This table records the full assessment on `9758788`. See [the follow-up](#follow-up-on-the-four-blockers) for later results on R18–R21.

A pass applies to the tested behavior in this profile. The delivery, browser and model checks include both successful and refused operations. The tables distinguish packaged tests from separate source fixtures in [regression coverage](#regression-coverage).

### Accuracy and delivery

| Finding | Decision | Evidence |
| --- | --- | --- |
| R01 · Incomplete revenue | Pass | Every successful read during four rebuilds returned the full PostgreSQL total. The unavailable periods left the alert baseline unchanged. |
| R02 · Manual requests | Pass | All 12 concurrent acceptances reached one outcome each. Four completed, four were cancelled while pending and four after queueing. A conflicting save and a repeated request returned 409. A restart caused no duplicate. |
| R03 · Expiry | Pass | Pending and queued requests both remained eligible through 21,600 seconds. At 21,601 and 25,200 seconds each was marked missed without a message. |
| R04 · Overlap | Pass | A manual request produced one message. A simultaneous scheduled run was marked missed because work was in progress. The browser displayed both outcomes. |
| R05 · Revocation | Pass | All 20 stopped schedules released capacity. Revoked reports refused access with 403 and generated no mail. Confirmed owner disablement also stopped the schedule. |
| R06 · Inactive schedules | Pass | Five browser states covered next-run visibility, disabled actions, recent work and manual outcomes. Inactive schedules showed no upcoming date. |

### Empty stores and interrupted refresh

| Trial | Reads | Full total | Unavailable | First complete pair (s) |
| --- | ---: | ---: | ---: | ---: |
| Empty start 1 | 152 | 10 | 142 | 44.878 |
| Empty start 2 | 154 | 10 | 144 | 45.646 |
| Empty start 3 | 152 | 10 | 142 | 46.370 |
| Interrupted refresh | 274 | 10 | 264 | 81.094 |

The test made 366 paired attempts across the four trials. Each pair checked an administrator and a restricted viewer against the source rows visible to that identity. Each trial required five consecutive pairs with both totals correct. An unavailable result never counted as zero. The fourth trial interrupted the refresh worker once. The report returned to the correct value, the alert did not fire and the prior baseline survived.

In a separate delivery test, the worker and browser recorded 16 observations and the local receiver captured 11 messages. A disabled owner stayed stopped after reactivation and a restart. One message arrived after the owner explicitly saved again. Two concurrent alert checks at the same threshold crossing produced one firing. A further check stayed quiet until the value fell and crossed again.

### Reports, dashboards and operations

| Finding | Decision | Evidence |
| --- | --- | --- |
| R07 · Parameterized printing | Pass | Values stayed out of URLs during override, reset and missing-input checks. The browser explained the print restriction. PDF and PNG requests returned 409. |
| R08 · Filter values | Pass | Typed, pasted and composed multiword and comma-separated filters produced the expected countries and revenue to the cent. |
| R09 · Row limit | Pass | Raising the limit from 10 to 20 retained the offset, first ten rows, sorting and time zone on reopening, including UTC and Dhaka checks. |
| R10 · Note conflicts | Pass | A late conflict after deletion kept the latest edit available to discard or save as a new note. The published copy stayed intact. |
| R11 · Measure changes | Pass | Repeated switches and reset preserved both tiles. Top N ordering followed a compatible measure. A formula retained its original measure and warned the reader. |
| R12 · Model downloads | Pass | The compiled YAML matched the downloads for all 17 sales and 12 orders overview members. Protected edits, a Viewer and a stale revision received 400, 403 and 409 respectively. |
| R13 · Impact review | Pass | Tests covered aliases, controls, drafts, published content and previews at 100, 101 and 102 matches. Renaming the public city field broke the corresponding certified example. Restoring it passed all four checks. SQL still needs manual review. |
| R14 · Service status | Pass | Status identified the correct HTTPS endpoint, rejected a different issuer and detected a stopped mail relay and its recovery. Fixtures covered missing services and unknown probe state. |
| R15 · Retention | Pass | With one day retained, the weekly view showed six unavailable days. With 30 days retained it showed six real zeros. A Viewer received 403. |
| R16 · Tool access | Pass | The offline registry matched the four-role matrix. Database checks retained country filters and cost masking and rejected out-of-scope requests. |
| R17 · Grading | Pass | Offline checks compared visible table and chart results. Replay of all 156 live trials matched the saved history. Cases included multiple calls, extra and missing rows, errors, masking and refusals. |

### Release decisions

| Finding | Decision | Evidence and outstanding work |
| --- | --- | --- |
| R18 · Model quality | Open | The [live evaluation](#live-evaluation) missed the threshold. On 88 of 90 numerical trials the rows matched. On 87 the dates matched too. Independent grading remains open. |
| R19 · Runtime images | Partial | All 11 images match the verified inventory. The review was incomplete on this build. The owner later [removed the clearance requirement](#decisions-required-before-production) for standalone v1.0. |
| R20 · Publisher identity | Open | The private test signatures and [build records](#upstream-image-verification) matched. Both upstream images still require signature verification against a trusted publisher identity. |
| R21 · Browser acceptance | Partial | Three Linux engines passed the [first-party checks](#browser-acceptance) under a test issuer. The [later pilot-chain checks](#browser-checks-with-the-private-pilot-certificate) cover the approved profiles on `705ecb3`. |
| R22 · Candidate identity | Pass | The [recorded hashes](#candidate-identity) identify one source, archive and inventory. Verification rejected a different test key and a different revision. The [pilot](standalone#isolated-private-pilot-27-december-2026) stayed separate. |
| R23 · Rollback | Pass | The previous images ran on restored storage. Reopening the upgraded volumes preserved both delivery outcomes without a duplicate. The [recovery limits](#upgrade-and-recovery-limits) apply. |
| R24 · Browser latency | Pass | All paced, rapid and retry groups met the five-second dashboard click p95. The [full visit](#browser-stress) reached 7,282 ms at p95 for 16 rapid users. Keep the eight-paced-user assumption. |
| R25 · Scope and progress | Pass | The [21 roadmap decisions](#the-21-roadmap-decisions) preserve the shared IDs, identify the three completed tasks and explain what remains. |

### Live evaluation

The [DeepSeek Flash evaluation](/history/evals/2026-12-30) ran 52 questions three times. Of 156 trials, 88 passed exact grading, 2 failed, 1 ended in error and 65 need a different model to review the explanation or refusal. One row match started the period two months early. The remaining numerical failures split a combined total and omitted a requested filter. One masked trial reached the call limit. All 15 empty-result trials displayed a single empty table with the requested time window. Their explanations still need review.

The first build had 19 exact numerical passes. The second had 87 but missed the required 90 and displayed unrelated rows in five empty-result trials. The third build matched 89 sets of numerical rows and displayed unrelated rows in two empty-result trials. Trial 139 on that build ended in an error. Its 17 remaining trials were never submitted. All 416 calls on that build, including the failed one, are included in the cost. No result was carried forward to another build.

The [standalone criteria](https://github.com/zeshaq/cubebi/blob/9758788dbf643ccea7ead06557b8e5ebcf9480ae/tests/evals/README.md#proposed-standalone-baseline-for-r16r18) require 90 exact numerical answers, 15 correct empty results, 15 correct masked responses, 18 unavailable explanations and 18 appropriate refusals. Reviewers must check dates, actual displayed rows and prose. No missing run, grading error, override of an exact failure or unresolved review can count toward acceptance. The shared O5 decision remains open.

Only DeepSeek Flash was authorized. Across the first four builds the lab reconciled 1,822 calls, including cache reads. The provider account changed by USD 1.08 at cent precision. This is an aggregate observation. Individual invoices were unavailable. No separate model was used for judging. Each chat reserved enough budget for the maximum four calls before submission. No test used production data or an active schedule.

The core package ran with AI off. Two signed-in roles received 503 for disabled chat. The provider check returned 503 for the administrator and 403 for the other user. Neither generated a chat write or model call.

### Browser acceptance

Chromium 161.0.8219.4, Firefox 162.0.1 and Linux WebKit 27.2 passed trusted first-party HTTPS sign-in, account switching, session cookie checks, sign-out and session loss. After 1,861 seconds of inactivity in each engine, identity and reports both returned HTTP 401. Each browser then returned to the sign-in form.

A separate local fixture used a harmless display preference marked `Partitioned` on one direct site and two embedding sites. It used no application sessions. Three fresh profiles per engine gave consistent results.

| Engine | Display preference observed on return |
| --- | --- |
| Chromium | Each site retained its own choice. |
| Firefox | All sites displayed the most recent choice. |
| Linux WebKit | All sites displayed the initial direct choice. |

These observations apply only to the tested profiles. They do not establish how a deployment handles login cookies. See the [later checks with the pilot chain](#browser-checks-with-the-private-pilot-certificate) for the repeat and remaining scope.

## Dashboard checks

- **6.7.1.** Revocation cleared the draft and cancelled queued changes. Only the permitted owner could reopen the test draft through the upgrade and rollback.
- **6.7.2.** Busy tiles and reversed responses resolved to the correct totals. The release tests covered both startup orders, a refusal after a 429, time grain and measure changes.
- **6.7.3.** Navigating back saved focused text. Refused navigation preserved the editor state. A stale save left the newest text available for the author to resolve.
- **6.7.4.** The selected tab and tile appeared in both PNGs and both PDFs. The print check covered all eight category labels and the rightmost $1.5M value. The separate renderer replayed the selected results without network access.

## Upgrade and recovery limits

The lab rebuilt the [previous revision](https://github.com/zeshaq/cubebi/commit/6cb65a3464c9b4ee4fedc740cfeb9cc631b12613) from source with fresh data on isolated storage. Both versions used the standalone configuration and both mail overlays, one for the application and one for the directory. AI stayed disabled during this exercise. The exercise left the installed pilot untouched.

1. The lab saved the previous configuration, images and backups, stopped writes, held the worker and recorded pending deliveries. The comparison included seven reports, two dashboards, nine dashboard versions, eight grants, two schedules, account identities, realm settings and totals for 12 countries.
2. The candidate opened the original test storage. The migration ledger advanced from 0032 to 0033. The pending request kept its identity and acceptance time. The worker produced one matching message when enabled. A separate manual request produced one more message.
3. The previous images opened separately restored volumes. The original ledger and saved content matched. The restored worker stayed off until the pending copy of the delivery had been explicitly reconciled and cancelled. No login sessions were restored.
4. The candidate then started twice on the upgraded volumes. The image IDs, migration ledger, realm and delivery outcomes matched and no duplicate was sent.

**Before any live change**, agree on a recovery point and test a clean host with the real warehouse and backup boundaries. Reconcile new writes and accepted deliveries after the backup before restarting a worker. This lab used a reproducible warehouse. It cannot demonstrate recovery of later live transactions. Follow the [standalone runbook](standalone) and [upgrade procedure](version-upgrade).

## Workload

### Browser stress

The five-second objective was set before the run. Each group must meet it independently. Start the clock when the reader clicks the dashboard. Stop after seven nonempty tiles show freshness and the browser paints two more frames. The **full visit** starts earlier, when the reader opens the dashboard list, and includes the wait for the link. Both measurements include any pacing during their interval. The 95th percentile (p95) uses the nearest rank, which gives the slowest observation in these groups of 16 or fewer views.

**The full visit exceeded five seconds on 64 of 96 rapid opens at 16 users.** Across all groups, 0 of 284 clicks and 64 of 284 full visits exceeded five seconds. Keep eight paced users as the planning assumption.

Chromium 156.0.8078.4 ran over HTTPS in 16 separate contexts. The main exercise had three warm-up views and 233 measured views. Paced users waited 15 seconds between three waves. Rapid users began each of six waves when the previous wave finished. A second exercise added 32 rapid views and 16 simultaneous retries on the same build.

| Group | Views | Click p95 (ms) | Slowest click (ms) | Full visit p95 (ms) | Full visits over 5 s | Earlier click p95 (ms) |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Warm-up | 3 | 949 | 949 | 957 | 0 | 962 |
| One retry | 1 | 1,987 | 1,987 | 2,021 | 0 | 1,833 |
| 16 simultaneous retries | 16 | 3,449 | 3,449 | 3,482 | 0 | 6,182 |
| 8 paced | 24 | 1,181 | 1,193 | 1,283 | 0 | 1,133 |
| 8 rapid | 48 | 3,558 | 3,625 | 4,355 | 0 | 6,066 |
| 16 paced | 48 | 1,839 | 1,894 | 2,116 | 0 | 1,567 |
| 16 rapid | 96 | 3,942 | 4,024 | 7,282 | 64 | 6,309 |
| 16 rapid, two extra waves | 32 | 3,559 | 3,559 | 3,665 | 0 | — |
| 16 retries after those waves | 16 | 3,761 | 3,761 | 4,574 | 0 | — |

The earlier results come from [the 29 December assessment](https://github.com/zeshaq/cubebi/blob/a5e39fc77dce555106f77d2a268db2d14cc52f52/docs/runbooks/standalone-v1-assessment.md#browser-stress) of `fcdd7ab`. The last two groups are new. Host activity and the distribution of retry times varied between runs.

Each retry case returned HTTP 429 on the first tile request per participant with a one-second minimum wait. The 33 simulated responses led to retries after 1,024 to 2,510 ms. The server issued no further 429s. All 1,988 tile reads succeeded. There were zero failed views and zero cancelled requests.

The [shared API limit](/guide/security) still permits a burst of 300 requests and replenishes 20 per second. Once the burst runs out, replacing the allowance for 112 tile reads alone takes 5.6 seconds. Pacing can move part of that wait to the list. Stagger refreshes and measure both intervals on the intended host before changing capacity.

### Database activity during stress

Rendering starts at the last data response and falls within the click interval. Query and queue times cover individual reads. A missing queue measurement contributes no sample. The last two columns report cumulative PostgreSQL activity across connections. They include overlapping work and can include background jobs.

| Group | Render p95 (ms) | Query p95 (ms) | Queue p95 (ms) | Measured waits | Warehouse active (ms) | App database active (ms) |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Warm-up | 147 | 107 | 23 | 19 of 21 | 171.81 | 60.87 |
| One retry | 41 | 61 | 0 | 4 of 7 | 0.03 | 35.45 |
| 16 simultaneous retries | 192 | 1,100 | 169 | 73 of 112 | 213.48 | 31.20 |
| 8 paced | 113 | 444 | 244 | 131 of 168 | 758.91 | 139.42 |
| 8 rapid | 140 | 317 | 29 | 211 of 336 | 631.90 | 167.41 |
| 16 paced | 59 | 941 | 552 | 285 of 336 | 1,460.50 | 199.44 |
| 16 rapid | 51 | 484 | 353 | 452 of 672 | 949.75 | 322.70 |
| 16 rapid, two extra waves | 102 | 713 | 635 | 165 of 224 | 623.62 | 92.99 |
| 16 retries after those waves | 51 | 579 | 484 | 89 of 112 | 435.73 | 44.59 |

### Eight-hour mixed workload

All 16 users stayed in one uninterrupted run from 30 Dec 2026 07:41:19 to 30 Dec 2026 15:41:19 UTC. The measured interval lasted 28,800.000 seconds. The test recorded 69,698 successful actions including setup and final checks. The timed window contained 69,586 actions and 303,676 data loads. There were no failed actions, unexpected HTTP errors, rate limits or query errors. All 6,899 timed dashboard views showed seven successful tile reads. Browser p95 was **539 ms** and the slowest view took 1,531 ms. 0 individual views exceeded five seconds.

| Hour | Users | Views | Browser p95 (ms) | Render p95 (ms) | Loads | Query p95 (ms) | Queue p95 (ms) |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 1 | 16 | 861 | 554 | 76 | 37,845 | 83 | 21 |
| 2 | 16 | 864 | 546 | 75 | 37,984 | 81 | 21 |
| 3 | 16 | 865 | 536 | 77 | 38,059 | 78 | 20 |
| 4 | 16 | 858 | 521 | 68 | 37,772 | 76 | 19 |
| 5 | 16 | 859 | 534 | 69 | 37,942 | 77 | 20 |
| 6 | 16 | 873 | 564 | 75 | 38,334 | 79 | 19 |
| 7 | 16 | 857 | 524 | 82 | 37,838 | 76 | 19 |
| 8 | 16 | 862 | 521 | 68 | 37,902 | 76 | 19 |

The run included 6,899 exports, 17,250 explorations and 3,593 accuracy checks including 16 at entry and 16 at exit. Of these checks, 3,593 observed rollups. The recorded refresh time took 9 distinct values. Gaps between recorded updates ranged from 3,600.0 to 3,661.0 seconds against a 3,600-second cadence.

Each user received 16 manual and one scheduled link in the isolated mail catcher. The 256 unique manual requests and 16 scheduled jobs matched all 272 additional messages. Manual delivery p95 was 144.3 seconds and scheduled delivery p95 was 158.5 seconds. The catcher could not send external email.

Across eight hours, query p95 was 78 ms. Queue p95 was 20 ms across 271,326 measured waits. Rendering after the last response took 75 ms at p95. PostgreSQL reported 1,390.8 seconds of cumulative active time in the warehouse and 104.6 seconds in the application database.

The dashboard API check timed the saved dashboard and seven tile reads without waiting for a browser paint. Its p95 was 284 ms in the first hour and 260 ms in the eighth. Two measurements alone cannot establish a trend.

### Resource use

Across 481 samples, the longest interval was 63.1 seconds. The lab and browser averaged 0.76 CPU cores, with a one-minute peak of 1.00. The shared host had 112 logical CPUs and averaged 34.66% busy. These figures include unrelated activity in host totals only.

Lab memory across samples started at 2.23 GiB, peaked at 3.85 GiB and ended at 3.71 GiB. The highest service memory use was 32.12% of its limit. PostgreSQL had up to 18 of 100 connections in use. There were no recorded out-of-memory events or deadlocks. An eight-hour sample cannot establish long-term memory stability.

### Delivery count investigation

The eight-hour test on [`27df6e8`](https://github.com/zeshaq/cubebi/commit/27df6e8ae1866a4e6828cfcb6bc466dbb5fb652e) **failed** its delivery count check. The runner counted every new delivery job in the copy. It expected 256 manual requests and 16 scheduled jobs. The 16 test schedules ran at 03:18 UTC on 30 December. A daily schedule created for the earlier upgrade check also ran at 03:25 UTC. That brought the scheduled count to 17. Each job had a distinct request and one matching message in the local receiver.

The failed check stopped the runner before it removed the 16 test schedules. All 17 schedules ran again the next day. The receiver therefore held 322 messages at review time, including 32 from the short trial, 273 during the long run and 17 afterward. The failed run remains excluded from acceptance.

On `9758788`, the long run began after 03:25 UTC. The receiver went from 32 to 304 messages during the run. The upgrade schedule fired on 31 December, bringing the total to 305. The two intervening builds had the same counts. We checked the recorded start and end totals against job times, recipients and local receipt times for all four copies. Every message was accounted for.

### Isolate the next endurance run

Use a fresh synthetic copy with its own local mail catcher, separate from the upgrade and rollback copies. Keep the worker stopped until the preflight passes. Close other writers and verify that the catcher has no external route. In a fresh `psql` session on the disposable application database, run the following before creating workload schedules. Stop on any error and retain the returned job ID privately.

```sql
\set ON_ERROR_STOP on
BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;
DO $check$
BEGIN
  IF EXISTS (SELECT 1 FROM public.schedules WHERE kind = 'delivery') THEN
    RAISE EXCEPTION 'Existing delivery schedule on workload copy';
  END IF;
  IF EXISTS (SELECT 1 FROM public.report_deliveries
             WHERE run_now OR pending_request_id IS NOT NULL
                           OR pending_accepted_at IS NOT NULL) THEN
    RAISE EXCEPTION 'Pending manual delivery on workload copy';
  END IF;
  IF EXISTS (SELECT 1 FROM public.job_runs WHERE kind = 'delivery'
             AND status IN ('queued', 'running', 'waiting', 'held')) THEN
    RAISE EXCEPTION 'Unfinished delivery job on workload copy';
  END IF;
END
$check$;
SELECT coalesce(max(id), 0) AS before_job_id FROM public.job_runs;
COMMIT;
```

1. Capture the receiver count, create the 16 workload schedules and retain their IDs and synthetic owners. Verify exactly those schedules are active before starting the clock. Keep each accepted manual request ID.
2. At the end, capture the job and receiver boundaries before cleanup. For each delivery job above `before_job_id` within the interval, match the schedule, owner, request and local receipt. Check for missing, duplicate and unmatched receipts. For each of 16 users, require 16 manual deliveries and one scheduled delivery. The total must be 272. Treat unrelated activity inside the run as a failed isolation check. Account for later receipts separately.
3. On success or failure, stop the test worker and preserve the evidence before removing the test schedules. Deletion clears the schedule reference on historical jobs. Use the normal application flow on the copy to remove only the recorded fixtures. Confirm cleanup before reusing the copy.

## The 21 roadmap decisions

The shared roadmap now has 222 complete tasks out of 276 (80%), or 311 of 397 weighted units (78%). The [two documentation tasks](https://github.com/zeshaq/cubebi/pull/165) and cache verification account for three of the 21 items below. The other 18 remain among the 54 unchecked rows. The [previous scope breakdown](/runbooks/standalone-acceptance#how-standalone-maps-to-the-roadmap) accounts for the other 36 through 13 frozen extensions, 20 earlier scope decisions and three DataMesh items. The percentages cover the shared project and carry no release authority.

| Task | Result for standalone PostgreSQL | Remaining decision on the shared roadmap |
| --- | --- | --- |
| 1.8.3 | The build record links authentication, policies, masking, audit and [content permissions](/decisions/0041-content-permissions) to the regression evidence. | Leave the phase open pending the separate private acceptance under 1.8.11. |
| 3.3.4 | **Complete for DeepSeek Flash.** Eight role and context checks kept private details outside the stable instructions. The [live usage record](/history/evals/2026-12-30#scoring-and-accounting) confirms cache reads. | Other providers were outside this evaluation. |
| 3.6.2 | The lab checked numerical answers against database results and used DeepSeek V4 Pro to grade Flash responses. | The supported runner still lacks a paid mode. |
| 3.6.3 | The [R18 evaluation](/history/evals/2027-01-01-calendar) on `5471333` passed 90 numerical checks and 66 independent reviews. | Decide the [shared pass threshold (O5)](/roadmap/#decisions-needed-before-a-phase-starts). |
| 3.6.4 | CI supports the offline rehearsal and preflight. | Comparing model scores requires the approved baseline. |
| 3.10.1 | **Complete.** The [chat guide](/guide/chat-history), [configuration](/guide/agent-config), limits, off switch and architecture cover the supported profile. | None for this documentation task. |
| 3.10.2 | Admin and Viewer checks exercise disabled AI. A separate evaluation used ten synthetic identities. | Complete governed acceptance of the enabled profile. |
| 3.10.3 | The [provider decision](/decisions/0077-ai-provider) and this record cover the disabled profile and an isolated live test. | Keep the AI phase open pending acceptance. |
| 4.1.4 | A confirmed disabled local owner stops delivery. After reactivation, the owner must save again. A directory outage does not establish disablement. | Governed execution through DataMesh is separate. |
| 4.7.1 | Tests exercise private summary behavior and spend controls using fixtures. | Channel and inbox delivery of live answers remain outside this profile. |
| 4.8.1 | **Complete.** The [worker and delivery guide](/guide/jobs), [alert guide](/guide/report-alerts) and [mail rehearsal](/runbooks/standalone#test-scheduled-mail-locally) describe the local workflow. | None for this documentation task. |
| 4.8.2 | Local links and a single alert firing per crossing were checked. | This profile sends links. PDF attachments and automatic alert notification remain outside the freeze. |
| 4.8.3 | This record covers the [worker queue](/decisions/0072-worker-queue) and local delivery outcomes. | Keep the broader scheduling phase open. |
| 5.5.1 | Reviewed model downloads, compilation, revision conflicts and query results were checked. | Publishing governed changes belongs to the separate DataMesh track. |
| 5.5.4 | Use the [impact preview and certified checks](/guide/semantic-model#review-a-downloaded-view) before applying a downloaded view. | Review SQL, matches beyond the preview and external users of the model manually. |
| 5.9.1 | The [operator runbook](/runbooks/standalone), [status guide](/runbooks/service-status) and [model guide](/guide/semantic-model) cover the local path. | Other integration guides depend on the corresponding tracks. |
| 5.9.2 | Local verification includes status, retention, rebuilds, model checks and restoration. | Other tracks need their own acceptance. |
| 6.1.5 | R21 passed for the three approved Linux profiles on `705ecb3`. | Verify HTTPS and network boundaries on the deployment configuration. |
| 6.1.7 | The exact source, image list and software inventory are identified. | Independent clearance is outside the standalone v1.0 requirements. Resolve and retest applicable high and critical findings. |
| 6.3.2 | The two v1.8.36 upstream digests passed R20. | Repeat verification during packaging. The owner deferred bundle signing until distribution planning. Inventory publication still requires approval. |
| 6.6.5 | Draft notes and this assessment record what changed. | Keep the release log, version tag and publication on hold. |

## Draft change notes

These notes cover the changes since the [previous assessment](https://github.com/zeshaq/cubebi/blob/a5e39fc77dce555106f77d2a268db2d14cc52f52/docs/runbooks/standalone-v1-assessment.md). The assessment applies only to the builds identified below. Repeat the applicable checks on the next release candidate.

- **Dashboard readers** may wait for the dashboard link when many users refresh together. The [staged reads and retries](https://github.com/zeshaq/cubebi/pull/172) keep the server limits in place. Check full visit time before adding users.
- **Operators** can repeat the [browser inactivity checks](https://github.com/zeshaq/cubebi/pull/171) on a disposable HTTPS copy. Confirm supported browsers and certificate handling for the target host.
- **AI reviewers** can check the [cost estimate and usage records](https://github.com/zeshaq/cubebi/pull/170). The [calendar guidance](https://github.com/zeshaq/cubebi/pull/173) supplies a date anchor and the remaining calls. The [query guidance](https://github.com/zeshaq/cubebi/pull/174) distinguishes filters from breakdowns. A [reminder](https://github.com/zeshaq/cubebi/pull/175) asks the model to keep the same scope after an empty result. Keep chat disabled pending the quality decision.
