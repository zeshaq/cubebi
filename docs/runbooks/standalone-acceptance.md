# Standalone production assessment

> This is the historical assessment of `7f921e5`. See the [latest standalone assessment](standalone-v1-assessment) for the current decision.

**29 December 2026 · NO-GO for production.** Keep the existing pilot unchanged, keep AI disabled and continue rehearsals on isolated copies. Use eight active users with time between actions as the planning assumption. Test on the intended host before promising capacity.

**20 of 25 findings passed on the isolated candidate.** Three passed in part and two remain open. The [finding table](#the-25-review-findings) gives the evidence for each decision.

All 40 successful reads during four summary rebuilds matched PostgreSQL. The other 690 reported missing data. In eight hours with 16 users, 69,704 actions completed without an error and all 272 expected deliveries reached the local catcher once.

For 95% of dashboard views to finish within five seconds, the pace of requests matters. The [mixed workload](#eight-hour-mixed-workload) met that target with a 95th percentile (p95) of 533 ms. With 16 users opening dashboards in rapid succession, p95 reached 9.117 seconds.

To reconsider production, resolve the following items against the exact build intended for deployment.

- Complete independent review of the finished images and their components. Clear high-severity findings. Establish the upstream Cube signing identity and verify both pinned images. Obtain approval for the final signing key and transfer.
- Verify the intended certificate, supported browsers and outstanding cookie behavior on the deployment profile. Defer support for any untested platform.
- Demonstrate installation and recovery on a clean host with the intended warehouse and backup boundaries. Reconcile pending work, accepted deliveries and any writes made after the backup. Agree on the recovery point before changing a live installation.
- Keep synchronized openings outside the capacity claim. Repeat the paced, rapid and sustained tests on the proposed host before expanding beyond eight paced users.
- If AI is to be enabled, obtain a separate budget and quality decision after the authenticated evaluation. A fixture score cannot establish model quality.

The exercise left the pilot unchanged. It involved no production deployment, release tag, package distribution, external email or paid model call.

## Candidate identity

The test used the [merged source](https://github.com/zeshaq/cubebi/commit/7f921e541cf049fd490ccebf4fc071376b52e5f0) and one private `0.1.0-dev` bundle. The following identifiers distinguish it from the [recorded pilot](standalone#isolated-private-pilot-27-december-2026) and earlier development runs. This page was added afterward.

| Object | Commit or SHA-256 |
| --- | --- |
| Tested source | `7f921e541cf049fd490ccebf4fc071376b52e5f0` |
| Bundle file list (`SHA256SUMS`) | `904989f49380f92d474c90bb0ce08aa9f91e06b6bf99baea166f25ddf19a2d70` |
| Image archive (`images.tar`) | `ef16a6f6a57f4ba834352a510b95e3662ce3351f2a34a01aab5d7cf0d95829e5` |
| Software inventory (`inventory.json`) | `140ca5085ff13c2207846384ea7cdb753c62afdd80c2651f18544903bc20a263` |
| Outer file list (`RELEASE.sha256`) | `d03c609608824698ff8b1559d2ae6b539ee8e3042e1ba6f2e3d3c8dcc5facb75` |

The offline verifier checked 1,096 files, 11 image tags and their descriptors, plus three Ed25519 signatures. A wrong key fingerprint and a wrong revision each failed verification. The 11 CycloneDX reports contain 23,047 component entries summed across images, including duplicates. The temporary signing key was removed. These checks establish integrity within the rehearsal. They cannot establish upstream identity or authorize release.

## Regression and scope

The [merged commit’s CI run](https://github.com/zeshaq/cubebi/actions/runs/52257564798) passed all 17 jobs. The dependency and documentation workflows also passed. The larger local checks covered the following areas. Counts for different suites overlap and should be read separately.

| Suite | Result |
| --- | --- |
| Platform | 3,685 tests passed, along with type, lint, format and build checks and a PostgreSQL worker exercise. |
| Client and rendering | 1,061 web tests, 35 rendering cases and four dashboard and tile file checks passed. The demo and release checks covered desktop and narrow screens. |
| Other components | 112 agent, 54 Cube, 55 operations and tooling, and 90 Python tests passed. |
| Full stack | 211 startup checks passed. The API suite included 1,324 session, permission, audit, impersonation and content checks. All 352 browser checks passed in 19 files at 1,280 and 390 px in light and dark themes. |
| Restore and configuration | All 374 checks passed across 22 restore cases for the application and Keycloak. Configuration checks refused the invalid states and all five passed again after recovery. |
| Evaluation controls | Ten temporary identities, 52 questions and 67 distinct data loads returned zero faults. Three repetitions of 24 offline fixtures matched 18 expected answers and 54 expected refusals in total. No model quality score was measured. |

An earlier build failed four browser checks because the test clock missed the randomized delay before a timed refresh. The corrected test exercised both callbacks and verified that access was checked before requesting tile data. All four cases passed on the tested commit.

The upgrade copy used synthetic data, local PostgreSQL, local Keycloak, a trusted test issuer and only one loopback HTTPS listener. The delivery, directory mail and agent network overlays were present. A private TLS mail catcher accepted only synthetic recipients, and no model provider was used. The status check found 14 healthy entries and two running services with unknown health (agent and egress). It detected both a wrong issuer and a stopped relay, then confirmed recovery.

The browser, workload, delivery and upgrade checks on the packaged installation used the same candidate images. Other checks used the same source revision on separate copies to isolate database writes, empty stores, fault cases, retention changes and model compilation. The tests include denied access as well as authorized actions. Passing tests on these profiles does not establish acceptance on a different host.

## The 25 review findings

A pass covers the stated behavior on the tested profile. The evidence comes from disposable installations and focused fixtures at the same source revision. The paid baseline, supply chain decisions and deployment checks remain separate.

### Data accuracy and delivery

| Finding | Decision | What was checked |
| --- | --- | --- |
| R01 · Partial revenue | Pass | One daily summary covers the full history. All successful reads matched PostgreSQL. Three empty starts and a failed build recovered automatically without false alerts or changes to the saved baseline. |
| R02 · Accepted requests | Pass | Accepted sends retained a unique request ID through dispatch and worker restart. Conflicting edits returned 409. Explicit cancellations and successful sends each had a single outcome. |
| R03 · Expiry | Pass | Pending and queued requests were eligible at 21,599 and 21,600 seconds after acceptance. Both expired at 21,601 and 25,200 seconds. Regular schedule catch-up stayed separate. |
| R04 · Overlap | Pass | The manual request succeeded and one link arrived. The overlapping scheduled tick recorded a separate missed run. Polling returned the outcome of the requested action. |
| R05 · Revoked access | Pass | All 20 stopped schedules released capacity after revocation. The lost reports returned 403 without exposing details or sending mail. A permitted schedule could use the free capacity. |
| R06 · Inactive schedules | Pass | The UI distinguished active, busy, paused, stopped and recently run schedules. It suppressed next-run dates for inactive schedules and kept unavailable actions disabled. |

### Empty stores and interrupted refresh

The alert threshold was 75% of expected revenue. Each pair of reads covered an unrestricted account and an account limited to the United Arab Emirates. During four rebuilds, 690 of 730 reads reported unavailable partitions (HTTP 400). **All 40 successful reads matched PostgreSQL to the cent.** No alert fired and no stored baseline changed. The report recovered automatically on every trial and still showed the expected value after a reload.

| Empty store | Read pairs | First complete pair (seconds) | Final consecutive correct pairs |
| --- | ---: | ---: | ---: |
| Clean start 1 | 76 | 47.710 | 5 |
| Clean start 2 | 76 | 45.388 | 5 |
| Clean start 3 | 77 | 46.370 | 5 |
| Worker failure and restart | 136 | 80.831 | 5 |

A healthy service can still be waiting for the summary table. Wait for a complete result for each affected role before enabling alerts. Provision the required time zones in both Cube services. The monthly country query was unavailable for `Asia/Dhaka` on the UTC-only profile. It returned the expected page after that zone was provisioned on a separate copy. A product detail query preserved the same zone on the HTTPS copy.

### Manual delivery

Twelve simultaneous requests each reached one outcome. Four completed, four were cancelled while pending and four were cancelled after queueing. Rechecking after a worker restart found no duplicate outcome. The wider delivery exercise captured ten messages across 15 observations. Each message stayed in the local catcher. The upgrade and workload exercises have separate delivery counts.

### Reports, dashboards and operations

| Finding | Decision | What was checked |
| --- | --- | --- |
| R07 · Parameterized print | Pass | The override from France to Germany, a reset and a required input kept values out of URLs. The UI explained why printing was disabled. PDF and PNG requests returned 409. |
| R08 · Filter editing | Pass | Typing, pasting, composing and correcting multiword and comma-separated values produced the expected filters, countries and revenue in cents. |
| R09 · Row limits | Pass | Changing the limit from 10 to 20 preserved offset 20, sort order, time zone and the first ten rows after reopening. Fixtures also covered segments and filters outside the editor. |
| R10 · Conflicting notes | Pass | A delayed 409 after another editor deleted the note left the newest text available to save or discard. Saving as a new note preserved the published version. |
| R11 · Metric switches | Pass | Two tiles survived repeated switches and reset. Compatible Top N ordering followed the selected measure. A formula kept its original binding and showed a warning. |
| R12 · Model export | Pass | Downloaded YAML matched the compiled files. The saved definitions retained all 17 sales and 12 orders overview members. Viewer access, protected changes and stale revisions returned 403, 400 and 409 respectively. |
| R13 · Model impact | Pass | Impact checks covered both views, nested drafts, published dashboards, aliases and controls. The UI flagged uncertain SQL dependencies. Tests covered 100, 101 and 102 matches. |
| R14 · Service status | Pass | Status checks covered HTTP, the HTTPS hostname, an untrusted issuer, a stopped and recovered relay and missing inventory. Services without probes retained unknown health. |
| R15 · Retention | Pass | One-day retention showed six unavailable buckets in a seven-day window. With 30 days retained the same window showed six genuine zero-traffic days. A Viewer received 403. |

### Evaluation and release

| Finding | Decision | What was checked or remains open |
| --- | --- | --- |
| R16 · Tool access | Pass | The built registry matched the four-role matrix. Authorized Developer personas kept their country filters and masking. Explorer attempts outside their permissions were denied. |
| R17 · Grading | Pass | The grader used the visible chart or table. Equal visible results scored alike. The suite covered multiple calls, errors, missing and extra rows, masking and refusals. |
| R18 · Model quality | Open | The [proposed baseline](/roadmap/phase-3-ai-agent#_3-6-evals) needs three repetitions of 52 questions, an approved cost cap and reconciliation against provider usage. No paid run was authorized. Keep AI off. |
| R19 · Runtime images | Partial | The final platform, agent and egress images omitted the Node package managers. The setup image omitted the unused user-switching tool. The final archive still needs independent review and high-severity clearance. |
| R20 · Publisher and signing | Open | Obtain Cube’s trusted key or exact signer and issuer for both pinned images. Verify the publisher and sign the approved release and inventory before distribution. A disposable signature cannot establish publisher trust. |
| R21 · Browser acceptance | Partial | Chromium 161.0.8219.4, Firefox 162.0.1 and Linux WebKit 27.2 passed trusted HTTPS, account switching, first-party session checks, sign-out and expiry after 31 minutes of inactivity. The separate partitioned-cookie case, native Safari and deployment-specific browser and certificate checks remain open. |
| R22 · Candidate identity | Pass | The upgrade, browser, model export, delivery and workload exercises used the recorded revision and inventory. The [pilot record](standalone#isolated-private-pilot-27-december-2026) remains separate. Record any future rollout independently. |
| R23 · Return path | Pass | The lab reproduced the isolated overlays, applied the migration and returned to the previous images on separate restored volumes. The recovery limits below still apply. |
| R24 · Browser latency | Partial | Rapid openings at 8 and 16 users and simultaneous retries at 16 users exceeded the five-second p95 target. See the [workload measurements](#workload). Rate limits stayed in place. Automatic refreshes start with a randomized delay of up to five seconds. |
| R25 · Scope and progress | Pass | The count below preserves shared task IDs. The updated [query log guide](/guide/getting-started#query-log) explains why stored SQL and error text stay redacted. |

## Dashboard checks

| Task | Result on the HTTPS copy |
| --- | --- |
| 6.7.1 · Permissions | Revoking edit access cleared the draft and cancelled queued writes. The draft owner could reopen the draft through the upgrade and return. A Viewer was denied. |
| 6.7.2 · Results and freshness | The browser marked tiles busy, handled responses in reverse order and restored the original totals. The release suite also exercised time grain and measure changes. |
| 6.7.3 · Navigation and conflicts | Back saved a focused description. A blocked navigation kept the editor address and list entry. A rejected save and a deleted note preserved the latest text until the writer acted. |
| 6.7.4 · Printing | Browser print media, both PNGs and both PDFs showed the selected category tab or its tile. The isolated renderer replayed the selected tab’s actual query results without network access. Both PDFs retained all eight category names and the rightmost value. |

An earlier rehearsal selected the correct tab but cut off the rightmost value in the PDF. The [print fix](https://github.com/zeshaq/cubebi/pull/161) constrains the print layout to the 273 mm between the margins on landscape A4. The check covers a compact chart that previously skipped alternating category names.

## Upgrade and recovery limits

The lab reproduced the previous installation from [`6cb65a3`](https://github.com/zeshaq/cubebi/commit/6cb65a3464c9b4ee4fedc740cfeb9cc631b12613). The rehearsal used separate storage throughout. Follow the [standalone runbook](standalone) and [upgrade instructions](version-upgrade) before applying these results to another installation.

1. Preserve the previous images, application and Keycloak backups and matching configuration. Stop writes and hold the worker. The comparison covered seven reports, two dashboards including a draft, nine dashboard versions, eight grants, two schedules, the identities of 17 demo accounts, all seven realm markers and warehouse totals by country.
2. Start the candidate with the same isolated overlays. The migration ledger advanced from 0032 to 0033. The pending request survived with its identity and acceptance time. Enabling the worker produced one matching local delivery. A second manual request produced one more.
3. Return to the previous images using separate restored storage and the original configuration. The ledger returned to 0032. The lab kept the restored worker stopped and explicitly cancelled the pending copy of the request before starting that worker. This prevented a second send when returning to the restored installation. Content, permissions and role-specific totals matched after a cold restart.
4. Reopen the upgraded volumes with the candidate images. The application, realm markers, image IDs and schedules matched. A second startup left the ledger and both delivery outcomes intact, without sending another message.

During the initial return, Chromium reported a network change and one login timed out. Repeating the verification on the same restored volumes passed for all four accounts. The repeat did not require a change to the application or the restored data.

**Recovery boundary.** Returning to the earlier backup loses later writes unless they are separately captured and reconciled. The rehearsal reseeded a deterministic warehouse and checked it against PostgreSQL totals. It did not recover a changing source warehouse, live sessions or the job queue. Retain the delivery audit outside the restored state and reconcile it before resuming the worker. Never start older software on an upgraded database as a substitute for restoring the matching backup.

## Workload

### Browser stress

The first attempt stopped during the second paced wave of eight. Chromium reported a network change and three views timed out. Those failures are recorded separately. For the complete repeat and the endurance run, the same Chromium binary ran in a dedicated container on the isolated network through the same HTTPS entry service. No application, rate limit or timeout was changed for the repeat.

The objective was a browser p95 of at most five seconds in each group. Timing began at the dashboard click and ended two animation frames after all seven tiles had nonempty results and freshness information. The render column measures the time from the last data response to that point, including browser scheduling. It is part of the browser time.

Chromium 156.0.8078.4 used 16 separate signed-in contexts through HTTPS. After three warm-up views, the test completed 233 views. Paced groups had three waves with 15 seconds between waves. Rapid groups had six waves, each starting as the previous wave finished. For the two retry groups, the browser returned a synthetic HTTP 429 on the first data read for each participating user. The requested minimum retry delay was one second. The normal request limits stayed in place. The previous browser p95 column covers the same six stress groups on [2211322](https://github.com/zeshaq/cubebi/commit/2211322a2f703e9ca002682aa2cc2e09efc8b991). These are separate runs on shared infrastructure. Changes in timing cannot be attributed to one code change.

| Group | Views | Previous browser p95 (ms) | Browser p95 (ms) | Slowest (ms) | Render p95 (ms) | Query p95 (ms) | Queue p95 (ms) |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Single-user warm-up | 3 | — | 989 | 989 | 149 | 102 | 20 |
| One delayed read | 1 | 4,997 | 4,268 | 4,268 | 48 | 62 | 0 |
| 16 simultaneous retries | 16 | 6,167 | 6,805 | 6,805 | 59 | 1,023 | 651 |
| 8 paced | 24 | 1,532 | 1,103 | 1,208 | 67 | 457 | 240 |
| 8 rapid | 48 | 5,961 | 6,025 | 6,289 | 89 | 328 | 34 |
| 16 paced | 48 | 1,925 | 1,800 | 1,818 | 83 | 906 | 568 |
| 16 rapid | 96 | 6,412 | 9,117 | 11,213 | 161 | 723 | 78 |
| 16 mixed, eight hours | 6,899 | — | 533 | 5,774 | 86 | 76 | 18 |

All 17 intentionally delayed reads recovered. Measured delays were 2,010–5,939 ms. The proxy returned 326 additional HTTP 429 responses, down from 336 in the earlier run. Of these, 41 occurred with eight rapid users and 285 with sixteen. All affected views recovered. The stress run logged 1,652 successful queries. Queue time was available on 1,267. A missing value is excluded from that percentile. Browser and render figures use nearest rank. Query and queue percentiles use PostgreSQL interpolation, rounded to milliseconds.

Chromium also logged 179 cancelled Cube requests (`ERR_ABORTED`). The trace cannot classify every cancellation. Each of the 236 completed views, including warm-ups, recorded exactly seven successful tile responses. The total agrees with the server query count. Browser timings include all retry delays.

Clients behind a single proxy share the [API budget](/guide/security) of 300 requests in a burst, refilling at 20 per second. Once the burst is exhausted, just the 112 tile reads for one wave of 16 dashboards need 5.6 seconds of refill. This excludes list and dashboard requests, processing and rendering. The browser respects the requested retry delay and adds a random wait before the next attempt. Shortening it risks another synchronized wave.

**Three groups exceeded five seconds.** Simultaneous retries reached 6.805 seconds at 16 users. Rapid openings reached 6.025 seconds at 8 users and 9.117 seconds at 16. The paced groups improved against the earlier run. Keep the planning assumption at eight paced users and stagger refreshes.

### Eight-hour mixed workload

The first endurance attempt stopped when the test runner received a termination signal after four hours and six minutes. The cause was unconfirmed. All 13 running services remained up. The partial record contained 35,717 successful actions and 155,685 queries without a logged error. The 144 manual and 16 scheduled deliveries matched the local message count. The new run started independently of the terminal. The results below cover the new, uninterrupted eight-hour window only.

The new run lasted 28,800.2 seconds, from 13:55 to 21:55 UTC on 28 December. Sixteen users waited 3 to 10 seconds between activities and signed in again at staggered intervals. The run included 31,052 dashboard data checks, 6,899 complete browser views, 17,249 Explore checks and 6,898 exports. All 128 sign-ins succeeded. One of the 6,899 views took longer than five seconds. It completed in 5.774 seconds, including 54 ms after the last tile response. Across 303,718 queries there were no recorded errors, unredacted SQL entries or unresolved rate limits.

Each of the 3,595 reference comparisons checked the assigned country, units and revenue in cents. Finance saw the expected cost. The other accounts saw a masked value. Every comparison used the daily summary and matched the warehouse. The browser observed 9 distinct summary timestamps, with 55.5 to 60.5 minutes between changes.

Each accepted manual request matched one successful delivery for the same person. The catcher received 256 manual and 16 scheduled messages with no missing or duplicate sends. Manual p95 was 144.728 s to start and 144.822 s to finish. Scheduled p95 was 157.369 s from due time to start and 157.452 s to finish. This includes waiting for a worker tick.

In a separate calibration before the print fix, 16 manual requests queued shortly before a scheduled wave. All 16 succeeded. Six overlapping scheduled sends were marked as missed with the reason `still_running`. The strict expectation of 32 sends failed and all 26 actual messages reconciled. On this candidate, a second calibration kept the worker settings and placed the regular wave about seven minutes after the manual wave. All 32 expected messages arrived. The eight-hour run retained that spacing. The worker claims up to two jobs per 20-second tick. Avoid scheduling the entire audience at once when a prompt notification matters.

### Timing and resource limits

| Hour | Queries | Query p95 (ms) | Queue p95 (ms) | Dashboard API p95 (ms) | Browser views | Browser p95 (ms) |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 1 | 37,904 | 72 | 17 | 250 | 863 | 508 |
| 2 | 38,036 | 75 | 18 | 258 | 862 | 520 |
| 3 | 38,045 | 80 | 19 | 269 | 866 | 544 |
| 4 | 37,734 | 75 | 18 | 259 | 859 | 536 |
| 5 | 37,920 | 76 | 18 | 261 | 858 | 537 |
| 6 | 38,340 | 77 | 18 | 262 | 872 | 545 |
| 7 | 37,849 | 76 | 19 | 259 | 860 | 525 |
| 8 | 37,890 | 77 | 19 | 261 | 859 | 552 |

The dashboard API time includes loading the saved dashboard and seven data responses. It excludes browser rendering. Its p95 was 250 ms in hour one and 261 ms in hour eight. The previous eight-hour run on [9e6da8a](https://github.com/zeshaq/cubebi/commit/9e6da8a10564beadbdf629657f2b05d89ad0af20) recorded 329 and 405 ms respectively. Two endpoint measurements alone cannot establish a trend.

PostgreSQL reported 1,383.3 s of cumulative active time for the warehouse and 104.1 s for the application database. Active time sums work across sessions and can overlap. It cannot isolate the database time of one view. Queue observations covered 269,866 of 303,718 logged queries. Peak observed PostgreSQL connections were 19 of 100 with 3 slots reserved for superusers. No connection was waiting for a lock at the sample times. The database recorded 8 temporary files. PostgreSQL I/O timing was off.

At 481 sample points, all 13 running services stayed up without a restart or an out-of-memory event. The lab and its browser runner averaged 0.75 logical CPUs on a shared 112-CPU host. The busiest sampled minute averaged 0.95 CPUs. Combined sampled memory peaked at 4.03 GiB. No service used more than 32.8% of its memory limit in the samples. The separate browser used up to 27.9% of its 6 GiB limit. Host I/O wait averaged 0.25%, with at least 2,734 GiB free. The test averaged 0.67% of total host CPU while the whole machine averaged 38.35% busy. Memory use across the lab and browser runner went from 2.54 GiB at the first sample to 3.90 GiB at the last.

Use the [sizing guide](sizing) to repeat the exercise on the intended host, with the expected data volume, roles, user mix and backup load. These measurements apply to a synthetic dataset and a shared development server.

## How standalone maps to the roadmap

The [shared roadmap](/roadmap/progress) tracks product work across deployments. This decision covers local PostgreSQL, local Keycloak, the isolated HTTPS profile and the report link worker. Keep the original task numbers when the standalone behavior differs. For example, local subscriptions deliver a link. A link in the mail catcher cannot close the PDF attachment requirement in 4.8.2.

The counts below come from the roadmap data loader at the tested revision. It excludes four struck-through IDs (1.1.11, 1.4.3, 1.4.4 and 1.4.9). It still counts unchecked rows whose text says “dropped” or “replaced.” Phase 0 has no effort weights. Other phases use 1, 2 and 4 points for S, M and L respectively.

| Milestone | Checked | Open | Total | Points completed / possible |
| --- | ---: | ---: | ---: | ---: |
| M0 | 39 | 0 | 39 | — |
| M1 | 52 | 2 | 54 | 83 / 85 |
| M2 | 45 | 0 | 45 | 82 / 82 |
| M3 | 30 | 8 | 38 | 46 / 56 |
| M4 | 12 | 15 | 27 | 21 / 42 |
| M5 | 11 | 28 | 39 | 23 / 75 |
| M6 | 30 | 4 | 34 | 51 / 57 |
| **Shared total** | **219** | **57** | **276** | **306 / 397** |

The roadmap shows 79% of tasks and 77% of weighted work complete. The newly checked task since the review is 6.1.3, which added CI coverage. Independent release review remains open under 6.1.7.

| Scope of the 57 unchecked rows | Count | IDs and treatment |
| --- | ---: | --- |
| Dedicated release decisions | 4 | 6.1.5, 6.1.7, 6.3.2 and 6.6.5. Check browser support, independent clearance, trusted transfer and release authority separately. |
| Standalone behavior to verify | 5 | 3.3.4, 3.6.2–3.6.4 and 5.5.4. Model impact has local coverage. Keep provider quality unapproved pending an authorized benchmark. |
| Partial local implementations | 3 | 4.1.4, 4.7.1 and 5.5.1. Current schedules, worker and saved model drafts cover only the local subset. |
| Documentation and verification | 9 | 1.8.3, 3.10.1–3.10.3, 4.8.1–4.8.3, 5.9.1 and 5.9.2. Keep cross-deployment completion separate from this record. |
| Optional expansion, frozen | 13 | 3.7.3, 4.2.3, 4.4.1–4.4.2, 4.5.4, 4.7.2–4.7.3, 5.3.2, 5.4.1–5.4.3 and 5.5.2–5.5.3. |
| Prior scope decisions | 20 | Seventeen dropped and three replaced across M4–M5. Standalone still needs the safety properties of 5.2.5 (complete totals) and 4.3.1 (reliable subscriptions). See R01–R06. |
| DataMesh | 3 | 1.8.11, 5.10.5 and 5.10.6 belong to separate acceptance. |

For a future candidate, repeat the failed-build case, manual request races, filter and print checks, editor conflicts, model round trips, history coverage, three-engine sign-in, upgrade and rollback, then compare paced, rapid and eight-hour workloads. Run against the same pinned package throughout. Preserve separate evidence for authorization refusals, request outcomes, missing data and jobs that overlap a regular schedule.
