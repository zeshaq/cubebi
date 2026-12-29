# CubeBI Standalone v1.0 production assessment

**29 December 2026 · NO-GO for production.** Keep the pilot unchanged and AI disabled. The candidate still needs independent clearance, upstream publisher verification and acceptance on the intended host. Keep eight paced users as the planning assumption.

Of the [25 review findings](#the-25-review-findings), **20 passed, three passed in part and two remain open**. This assessment covers standalone PostgreSQL and local Keycloak. DataMesh and optional extensions remain outside the decision.

- During three cold starts and one interrupted refresh, all 40 successful reads matched PostgreSQL. The other 698 reads reported unavailable data. None returned a partial total.
- The [eight-hour exercise](#eight-hour-mixed-workload) with 16 users completed without errors. All 6,898 dashboard views finished within five seconds, with a 95th percentile (p95) of 549 ms. The local mail receiver captured each of the 272 expected messages once.
- At eight users, dashboard p95 was 1,133 ms paced and 6,066 ms rapid. At 16 users it was 1,567 ms paced and 6,309 ms rapid. See the [full workload](#workload) for the five-second criterion and retry cases.

## Decisions required before production

1. Have an independent reviewer assess the finished code and exact runtime images. Resolve any high-severity findings. Obtain a trusted publisher identity and verify both upstream images against it. Keep release signing and transfer under separate owner control.
2. Name the supported hosts and browsers. Verify the intended hostname and certificate chain, native Safari if supported, and the remaining cookie behavior. Confirm the mail route separately before sending any external message.
3. Demonstrate a clean installation and restore on the intended host with an agreed recovery point for the warehouse and accepted work. Repeat the workload before making a capacity commitment.
4. Keep AI disabled for this profile. Enabling AI would require a separate owner decision, budget and live evaluation.

The pilot stayed unchanged. There was no production rollout, release tag, distribution, external mail or paid model call.

## Candidate identity

This record covers [one merged source revision](https://github.com/zeshaq/cubebi/commit/fcdd7abd217a245c4979cbd7eefdc7b658873223) and one private development bundle. The assessment itself was prepared afterward. A change to executable code or any image requires a new qualification decision.

| Object | Commit or SHA-256 |
| --- | --- |
| Source | `fcdd7abd217a245c4979cbd7eefdc7b658873223` |
| Bundle manifest (`SHA256SUMS`) | `b841ca3e1c03f398543deb10abb96d09907bab6520e9f6da9dd509d766318e1d` |
| Image archive | `3f7a468edddd8a87a9e9d900fc10b4218e41ec09356f731719e0386f717151ec` |
| Software inventory | `05f010d0295844c9ed7360553a50c7bab08d0340bb9308b158727a9b4686213b` |
| Transfer manifest (`RELEASE.sha256`) | `358360ead213c83797ccd652ce696169f4c3112434f931497b68634c1587973c` |

Offline checks matched 1,085 files and nine image descriptors. The nine CycloneDX reports list 22,819 component entries, counted within each image. The lab verified three signatures made with a disposable test key, then removed the key. A different key fingerprint and a different source revision each failed verification. This was a development package without the AI service and its provider relay.

### Upstream image verification

Both [Cube](https://hub.docker.com/r/cubejs/cube) and [Cube Store](https://hub.docker.com/r/cubejs/cubestore) use [v1.8.35](https://github.com/cube-js/cube/releases/tag/v1.8.35). The review of those three pages did not establish a trusted image signing key or an exact certificate issuer and subject. Obtain that identity independently from the vendor and follow the [release build procedure](/runbooks/offline-bundle#verify-cube-images-before-a-release-build) on the connected build host. The test signatures establish only that the local files matched the test package.

| Upstream input | Pinned SHA-256 |
| --- | --- |
| Cube | `00e19f87245dc1936f4bccbeac4827f82fb0b55904536370f21ebc7bbccabb4f` |
| Cube Store | `d8ace7adce38e70180f057dafca510f112be7df5328a517de45ab9aedb3b10b9` |

## Regression coverage

All 20 checks passed on the final application PR. The merged source passed its three workflows. Separate copies isolated writes, empty stores, retention changes, model compilation and delivery races. The packaged copy used loopback HTTPS, a test certificate issuer, synthetic identities and a mail catcher with no outbound route.

The first offline print check stopped because the renderer could not read its test script. Granting read access to that script in the disposable harness let the complete dashboard check run again. The candidate, renderer and test cases stayed unchanged.

| Suite | Result |
| --- | --- |
| Platform | 3,695 tests plus compilation, type checking, lint, formatting and the isolated PostgreSQL worker exercise passed. |
| Browser client and renderer | 1,068 web tests, 35 rendering cases and four isolated file-output tests passed. The visual check found zero changed pixels out of 28,800. The three startup cases and four display variants passed. |
| Other components | 116 agent, 54 Cube, 55 operations and tooling, and 90 Python tests passed. |
| Full stack | 211 startup checks, 1,324 API cases including 348 authorization checks, and 352 browser checks across 19 files passed. |
| Recovery | 374 checks over 22 application and Keycloak restore cases passed. All five configuration checks returned to normal after testing invalid states. |
| AI disabled | Ten test identities covered 52 questions and 67 distinct data loads with zero faults. All 18 log-validation cases passed. Three offline repetitions yielded 18 expected answers and 54 expected refusals. These are fixture results only. |

## The 25 review findings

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
| Empty start 1 | 154 | 10 | 144 | 49.381 |
| Empty start 2 | 160 | 10 | 150 | 57.088 |
| Empty start 3 | 152 | 10 | 142 | 51.118 |
| Interrupted refresh | 272 | 10 | 262 | 81.493 |

The test made 369 paired attempts across the four trials. Each pair checked an administrator and a restricted viewer against the source rows visible to that identity. Each trial required five consecutive pairs with both totals correct. An unavailable result never counted as zero. The fourth trial interrupted the refresh worker once. The report returned to the correct value, the alert did not fire and the prior baseline survived.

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
| R17 · Grading | Pass | Offline checks compared visible table and chart results. Cases included multiple calls, extra and missing rows, errors, masking and refusals. |

### Release decisions

| Finding | Decision | Evidence and outstanding work |
| --- | --- | --- |
| R18 · Model quality | Open | No paid model call was made. Keep AI disabled. Before enabling AI, approve a budget, define criteria for each question class, run the 52 questions three times, reconcile usage and agree on a quality threshold. |
| R19 · Runtime images | Partial | The nine-image inventory matched this build. The platform image omitted package managers and the setup image omitted the unused privilege-switching tool. Obtain an independent review of the finished code and images and clear high-severity findings before release. |
| R20 · Publisher identity | Open | The lab verified its private package. The [upstream identity](#upstream-image-verification), final signing authority and permission to transfer remain outstanding. |
| R21 · Browser acceptance | Partial | Chromium 161.0.8219.4, Firefox 162.0.1 and Linux WebKit 27.2 passed first-party HTTPS sign-in, account switching, sign-out, session loss and 31 minutes of inactivity. Support for native Safari and partitioned cookies remains unverified. Repeat the applicable tests on the intended host and certificate. |
| R22 · Candidate identity | Pass | The [recorded candidate](#candidate-identity) identifies the exact development build, archive and inventory. The [live pilot](standalone#isolated-private-pilot-27-december-2026) is separate and unchanged. |
| R23 · Rollback | Pass | The previous images ran against separately restored storage. Reopening the upgraded volumes preserved the two delivery outcomes. The [recovery limits](#upgrade-and-recovery-limits) still apply. |
| R24 · Browser latency | Partial | Rapid refresh at eight and 16 users and the 16-user simultaneous retry case exceeded the five-second p95 limit. See [workload](#workload) for separate paced and rapid results. |
| R25 · Scope and progress | Pass | The [21 decisions](#the-21-roadmap-decisions) preserve the shared IDs, separate the two completed items and identify the evidence still needed. |

## Dashboard checks

- **6.7.1.** Revocation cleared the draft and cancelled queued changes. Only the permitted owner could reopen the test draft through the upgrade and rollback.
- **6.7.2.** Busy tiles and reversed responses resolved to the correct totals. The release tests covered both startup orders, a refusal after a 429, time grain and measure changes.
- **6.7.3.** Navigating back saved focused text. Refused navigation preserved the editor state. A stale save left the newest text available for the author to resolve.
- **6.7.4.** The selected tab and tile appeared in both PNGs and both PDFs. The print check covered all eight category labels and the rightmost $1.5M value. The separate renderer replayed the selected results without network access.

## Upgrade and recovery limits

The lab rebuilt the [previous revision](https://github.com/zeshaq/cubebi/commit/6cb65a3464c9b4ee4fedc740cfeb9cc631b12613) from source with fresh data on isolated storage. Both versions used the standalone configuration and both mail overlays, one for the application and one for the directory. AI stayed disabled throughout. The exercise left the installed pilot untouched.

1. The lab saved the previous configuration, images and backups, stopped writes, held the worker and recorded pending deliveries. The comparison included seven reports, two dashboards, nine dashboard versions, eight grants, two schedules, account identities, realm settings and totals for 12 countries.
2. The candidate opened the original test storage. The migration ledger advanced from 0032 to 0033. The pending request kept its identity and acceptance time. The worker produced one matching message when enabled. A separate manual request produced one more message.
3. The previous images opened separately restored volumes. The original ledger and saved content matched. The restored worker stayed off until the pending copy of the delivery had been explicitly reconciled and cancelled. No login sessions were restored.
4. The candidate then started twice on the upgraded volumes. The image IDs, migration ledger, realm and delivery outcomes matched and no duplicate was sent.

**Before any live change**, agree on a recovery point and test a clean host with the real warehouse and backup boundaries. Reconcile new writes and accepted deliveries after the backup before restarting a worker. This lab used a reproducible warehouse. It cannot demonstrate recovery of later live transactions. Follow the [standalone runbook](standalone) and [upgrade procedure](version-upgrade).

## Workload

### Browser stress

The five-second p95 objective applies to each group separately. A 429 response tells the browser to wait before retrying a rate-limited request. Time started at the dashboard click and ended after seven nonempty tiles showed freshness and the browser painted two more frames. Browser timing uses the nearest-rank 95th percentile, so for 16 or fewer observations p95 equals the maximum. The render interval starts at the last data response and is part of the browser time. Query and queue measurements cover individual reads.

Chromium 156.0.8078.4 used 16 independent contexts over HTTPS. Three warm-up views preceded 233 measured views. The retry cases simulated a 429 on the first tile request per participant, with a one-second minimum delay. Paced groups left 15 seconds between three waves. Rapid groups opened each of six waves as soon as the previous one finished. The same traffic limits applied throughout.

| Group | Views | Browser p95 (ms) | Five seconds | Slowest (ms) | Render p95 (ms) | Query p95 (ms) | Queue p95 (ms) | 429s¹ | Earlier p95 (ms) |
| --- | ---: | ---: | --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Warm-up | 3 | 962 | Met | 962 | 131 | 96 | 25 | 0 | 989 |
| One simulated 429 | 1 | 1,833 | Met | 1,833 | 44 | 41 | 0 | 1 | 4,268 |
| 16 simultaneous simulated 429s | 16 | 6,182 | Missed | 6,182 | 209 | 815 | 513 | 16 | 6,805 |
| 8 paced | 24 | 1,133 | Met | 1,163 | 56 | 509 | 247 | 0 | 1,103 |
| 8 rapid | 48 | 6,066 | Missed | 7,552 | 85 | 280 | 76 | 36 | 6,025 |
| 16 paced | 48 | 1,567 | Met | 1,583 | 85 | 770 | 505 | 0 | 1,800 |
| 16 rapid | 96 | 6,309 | Missed | 11,385 | 172 | 398 | 186 | 351 | 9,117 |

¹ Counts include the 17 deliberate responses. The first retry took 1,141 to 5,535 ms. All 236 views completed, accounting for 1,652 successful data loads. The earlier figures come from [the previous assessment](/runbooks/standalone-acceptance#browser-stress) of `7f921e5`. Host contention and retry timing varied between runs, so the difference cannot be attributed to one change.

None of the 72 paced views exceeded five seconds. In the rapid groups, 3 of 48 views at eight users and 44 of 96 at 16 users exceeded five seconds. The 16-user rapid group received 351 rate-limit responses. Its slowest completed view took 11.385 seconds.

The simultaneous retry case followed the isolated retry by 5.046 to 5.323 seconds, within the eight-second quiet period. The same first browser participated in both groups. Its second view took 6.182 seconds. The other 15 finished within 3.162 seconds. The full group counts toward the decision.

Chromium recorded 245 cancelled Cube requests (`ERR_ABORTED`). The trace does not identify the reason for each cancellation. Each completed view still recorded seven successful tile responses, matching the server totals. These transport events are separate from view failures and 429 responses.

The [shared API limit](/guide/security) allows a burst of 300 and replenishes 20 requests per second. With the burst exhausted, replenishing the 112 tile reads for a wave of 16 users takes 5.6 seconds before other traffic. Plan for eight paced users and stagger refreshes. Keep the rate limits in place and verify capacity on the intended host.

### Database activity during stress

PostgreSQL reports cumulative time spent active across connections. Concurrent work can overlap, and background jobs can contribute. These totals cannot be used as a per-view database latency. The queue column shows how many individual reads had a measured wait. Missing waits were excluded from the queue percentile.

| Group | Warehouse active (ms) | Application database active (ms) | Reads with queue timing |
| --- | ---: | ---: | ---: |
| Warm-up | 151.94 | 70.38 | 17 of 21 |
| One simulated 429 | 0.04 | 19.20 | 4 of 7 |
| 16 simultaneous simulated 429s | 530.84 | 36.17 | 98 of 112 |
| 8 paced | 699.78 | 159.32 | 125 of 168 |
| 8 rapid | 711.53 | 169.04 | 218 of 336 |
| 16 paced | 1,187.69 | 205.15 | 286 of 336 |
| 16 rapid | 2,063.37 | 321.52 | 500 of 672 |

### Eight-hour mixed workload

Sixteen separate accounts ran continuously from 07:26:15 to 15:26:15 UTC on 29 December 2026, with three to ten seconds between activities. The measured interval lasted 28,800.001 seconds. The test recorded 69,686 successful actions including setup and final checks. The timed window contained 69,574 actions and 303,632 data loads. There were no failed actions, unexpected HTTP errors, rate limits or query errors. All 6,898 timed dashboard views showed seven successful tile reads. Browser p95 was **549 ms** and the slowest view took 1,792 ms. Every view met the five-second objective.

| Hour | Users | Views | Browser p95 (ms) | Render p95 (ms) | Loads | Query p95 (ms) | Queue p95 (ms) |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 1 | 16 | 861 | 524 | 86 | 37,867 | 77 | 19 |
| 2 | 16 | 864 | 553 | 89 | 38,037 | 75 | 18 |
| 3 | 16 | 866 | 545 | 78 | 38,078 | 73 | 18 |
| 4 | 16 | 859 | 604 | 95 | 37,721 | 86 | 21 |
| 5 | 16 | 855 | 579 | 88 | 37,849 | 86 | 21 |
| 6 | 16 | 872 | 547 | 87 | 38,308 | 80 | 20 |
| 7 | 16 | 858 | 544 | 80 | 37,847 | 76 | 19 |
| 8 | 16 | 863 | 500 | 75 | 37,925 | 71 | 17 |

The timed run included 6,898 exports, 17,246 explorations and 3,560 accuracy checks. Another 16 checks at entry and 16 at exit brought the total to 3,592. All passed against the rollup. The checks covered country, units, revenue to the cent, Finance cost and masking for other roles. Nine distinct refresh timestamps appeared. Intervals ranged from 3,331 to 3,660 seconds against an hourly schedule.

The local receiver captured 16 manual links and one scheduled link per account. The 256 unique manual requests and 16 scheduled jobs matched 272 messages. A separate 800-second rehearsal had already produced 32 messages, bringing the receiver total to 304. Manual delivery p95 was 143.5 seconds and scheduled delivery p95 was 150.6 seconds. The catcher could not send external email.

Across eight hours, query p95 was 78 ms. Queue p95 was 19 ms across 269,792 measured waits. Rendering after the last response took 85 ms at p95. PostgreSQL reported 1,419.7 seconds of cumulative active time in the warehouse and 108.2 seconds in the application database.

The dashboard API check timed the saved dashboard and seven tile reads without waiting for a browser paint. Its p95 was 264 ms in the first hour and 245 ms in the eighth. Two measurements alone cannot establish a trend.

### Resource use

All 11 monitored services stayed healthy with no restarts. Across 481 samples, the longest interval was 63.1 seconds. The endurance lab and browser averaged 0.76 CPU cores, or 0.68% of the 112 logical CPUs, with a one-minute peak of 1.00 core. Overall host use averaged 41.82% and included other work.

Lab memory across samples started at 2.24 GiB, peaked at 3.79 GiB and ended at 3.69 GiB. The highest service memory use was 32.65% of its limit. PostgreSQL had up to 18 of 100 connections in use. There were no recorded out-of-memory events or deadlocks. An eight-hour sample cannot establish long-term memory stability.

## The 21 roadmap decisions

The shared roadmap moved from 219 to 221 complete tasks out of 276 (80%), or 310 of 397 weighted units (78%). This includes [two documentation tasks](https://github.com/zeshaq/cubebi/pull/165). Of the 21 items reviewed below, two are complete and 19 remain among the 55 unchecked rows. The [previous scope breakdown](/runbooks/standalone-acceptance#how-standalone-maps-to-the-roadmap) accounts for the other 36 through 13 frozen extensions, 20 earlier scope decisions and three DataMesh items. The percentages cover the shared project and carry no release authority.

| Task | Result for standalone PostgreSQL | Remaining decision on the shared roadmap |
| --- | --- | --- |
| 1.8.3 | The build record links authentication, policies, masking, audit and [content permissions](/decisions/0041-content-permissions) to the regression evidence. | Leave the phase open pending the separate private acceptance under 1.8.11. |
| 3.3.4 | Fixtures check stable instructions, user-specific context and recorded cache usage. | Confirm actual provider cache hits only after approval. |
| 3.6.2 | Offline grading, a cost preview and the database truth checks are available. | A live model and judge require an approved budget and isolated destination. |
| 3.6.3 | The expected answers and refusal cases are ready. | Obtain a real baseline, review disagreements and set the quality threshold. |
| 3.6.4 | CI supports the offline rehearsal and preflight. | Comparing model scores requires the approved baseline. |
| 3.10.1 | **Complete.** The [chat guide](/guide/chat-history), [configuration](/guide/agent-config), limits, off switch and architecture cover the supported profile. | None for this documentation task. |
| 3.10.2 | Admin and Viewer checks exercise disabled AI without a provider call. Dashboards work independently. | Verify a governed live answer separately if AI is approved. |
| 3.10.3 | This record covers the disabled profile and [provider decision](/decisions/0077-ai-provider). | Keep the AI phase open. |
| 4.1.4 | A confirmed disabled local owner stops delivery. After reactivation, the owner must save again. A directory outage does not establish disablement. | Governed execution through DataMesh is separate. |
| 4.7.1 | Tests exercise private summary behavior and spend controls using fixtures. | Channel and inbox delivery of live answers remain outside this profile. |
| 4.8.1 | **Complete.** The [worker and delivery guide](/guide/jobs), [alert guide](/guide/report-alerts) and [mail rehearsal](/runbooks/standalone#test-scheduled-mail-locally) describe the local workflow. | None for this documentation task. |
| 4.8.2 | Local links and a single alert firing per crossing were checked. | This profile sends links. PDF attachments and automatic alert notification remain outside the freeze. |
| 4.8.3 | This record covers the [worker queue](/decisions/0072-worker-queue) and local delivery outcomes. | Keep the broader scheduling phase open. |
| 5.5.1 | Reviewed model downloads, compilation, revision conflicts and query results were checked. | Publishing governed changes belongs to the separate DataMesh track. |
| 5.5.4 | Use the [impact preview and certified checks](/guide/semantic-model#review-a-downloaded-view) before applying a downloaded view. | Review SQL, matches beyond the preview and external users of the model manually. |
| 5.9.1 | The [operator runbook](/runbooks/standalone), [status guide](/runbooks/service-status) and [model guide](/guide/semantic-model) cover the local path. | Other integration guides depend on the corresponding tracks. |
| 5.9.2 | Local verification includes status, retention, rebuilds, model checks and restoration. | Other tracks need their own acceptance. |
| 6.1.5 | Trusted local HTTPS and three browser engines were exercised. | Resolve R21 on the intended host. |
| 6.1.7 | The exact source, image list and software inventory are identified. | Obtain independent clearance for R19. |
| 6.3.2 | A private verification exercise checked the archive, inventory and expected identity. | Resolve R20 before signing or transferring a release. |
| 6.6.5 | Draft notes and this assessment record what changed. | Keep the release log, version tag and publication on hold. |

## Draft change notes

These notes cover the changes since the [previous assessment](/runbooks/standalone-acceptance). The feature freeze remains in effect.

- **Dashboard readers.** A startup delay and a traffic limit can occur in either order. The browser tracks the two retry budgets separately for [queries](https://github.com/zeshaq/cubebi/pull/163) and [model reads](https://github.com/zeshaq/cubebi/pull/164). After eight seconds without a rate-limit retry, the [first limited read](https://github.com/zeshaq/cubebi/pull/168) adds up to 1.5 seconds to the requested delay. Later reads remain staggered. A permission refusal still stops the affected read.
- **Schedule owners.** When the directory confirms that the owner is disabled, the [delivery worker](https://github.com/zeshaq/cubebi/pull/167) stops the matching schedule. After access returns, review the report and save the schedule again to resume. The supported mail contains a link.
- **Model reviewers.** Run the [offline checks](https://github.com/zeshaq/cubebi/pull/166) against a downloaded view to identify certified queries that reference a removed or renamed public field. Check other consumers before making a change.
- **Operators.** The [updated guides](https://github.com/zeshaq/cubebi/pull/165) describe worker recovery, alerts, usage limits and the AI switch. Keep AI off for this profile.
