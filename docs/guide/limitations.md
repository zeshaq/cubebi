# Known limitations

Use this register to check what CubeBI can guarantee before relying on a feature. Each row gives the effect, a practical response, a source and the roadmap task that would close the gap. **No roadmap task** means the gap remains open without a scheduled fix. **Accepted, by design** records a deliberate choice. **Backlog** means outside version 1.0.

For access, data and secrets, this page summarises only published material. The [security guide](/guide/security#known-gaps) explains the controls. [Report a vulnerability privately](/guide/security#reporting-a-vulnerability). Do not post a reproduction, deployment details or an unpublished weakness here.

## Security

One line each. The text, the evidence and the reasoning are on the
[Security page](/guide/security#known-gaps).

| Limitation | What a person can do | Recorded in | Closes with |
|---|---|---|---|
| Plain HTTP on loopback. Cookies are shared between ports of the same host. `localhost` and `[::1]` are not the app's address | Use only `127.0.0.1:18450`. Do not expose the install beyond localhost | [Security](/guide/security#known-gaps) | [6.1.5](/roadmap/phase-6-hardening-packaging) |
| The base HTTP profile has no platform rate limits. The HTTPS profile limits platform sign-in and API requests. The account lockout can be used against a person | An administrator re-enables a locked user in the console | [Security](/guide/security#known-gaps) | [6.1.5](/roadmap/phase-6-hardening-packaging) |
| Realm `master` has no brute-force detection and records no admin events | Guard the generated administrator password as a secret | [Security](/guide/security#known-gaps) | No roadmap task |
| Under another cookie prefix, the app's cookies reach its own Keycloak | Keep the default cookie prefix while its own Keycloak is in the stack | [Security](/guide/security#known-gaps) | [5.10.4](/roadmap/phase-5-ops-modeling-lakes) |
| The audit log's owner role can undo its append-only protection. Writes outside the platform are not recorded | Run `scripts/verify.sh` regularly. Make content changes through the app | [Security](/guide/security#known-gaps) | No roadmap task |
| Changes in Keycloak's console are recorded by Keycloak, not in `audit_log` | Read Keycloak's admin events in the console. See the audit rows below | [Security](/guide/security#known-gaps) | No roadmap task |
| Content grants follow a group's exact name, not an immutable directory id. Person lookup uses observed sign-ins. Ownership is stored without an issuer | Review grants before renaming or reusing group names. Reconcile ownership before switching identity provider | [ADR 0041](/decisions/0041-content-permissions) | [5.10.5](/roadmap/phase-5-ops-modeling-lakes) |
| Content permissions hide saved content, not queries that were run. Serial ids make 403 and 404 distinguishable | Do not rely on hiding a report to hide what its query asked | [ADR 0041](/decisions/0041-content-permissions) | No roadmap task |
| A restore brings old access back. A dump from before migration 0009 opens everything in it | Re-apply grants after a restore and check access before reopening the install | [Backup and restore](/runbooks/backup-restore) | No roadmap task |
| A Viewer can send any `load` query, not only the queries of their dashboards | Rely on the access policies for rows. The role gate, not Cube, draws this line | [Security](/guide/security#known-gaps) | No roadmap task |
| A `load` answer also reveals descriptive fields and pre-aggregation metadata of the person's own query | Treat query answers as information about the person's own restriction, not about other rows | [Security](/guide/security#known-gaps) | No roadmap task |
| Changes in Keycloak take about 70 seconds to apply. A Cube token lives five minutes | Allow about 70 seconds after a role, group or country change before judging it | [Security](/guide/security#known-gaps) | Accepted, by design |
| "View as" can read every row some context can read. Its trail and form have limits | Use it only for testing. Check the audit log for starts and stops | [Security](/guide/security#known-gaps) | No roadmap task |
| The query hook's join rule counts Cube's own row filter as named elsewhere | Keep row filters on members that are never masked | [ADR 0030](/decisions/0030-access-policies) | No roadmap task |

## Audit and Keycloak admin events

Task 1.7.3 turned Keycloak's admin events on in realm `cubebi`. That narrows
the gap. It does not close it. The limits below are recorded in
[ADR 0032](/decisions/0032-audit-log).

| Limitation | What a person can do | Recorded in | Closes with |
|---|---|---|---|
| Console and script changes appear as one master account. Another identity provider's changes are not recorded. Sign-in events are off, so a wrong password is recorded nowhere | Record who made a console change in the change record. Rely on `audit_log` only for CubeBI's own actions | [ADR 0032](/decisions/0032-audit-log) | No roadmap task |
| Keycloak's events do not say which role or attribute value changed. Its administrator can clear them. No test compares them across a restore | Read the resource path and time, not the changed value. Keep a backup before console changes | [ADR 0032](/decisions/0032-audit-log) | No roadmap task |
| The audit log is kept forever and grows without limit. A name search reads the whole table | Search by time window or action first | [ADR 0032](/decisions/0032-audit-log) | No roadmap task |
| Nothing checks that audit record numbers have no gaps | Treat a missing number as a prompt to inspect, not as proof of a lost record | [ADR 0032](/decisions/0032-audit-log) | No roadmap task |
| Refusals are recorded at most once a minute per route and session, not per person. Sign-out and refusal records are best effort: a failed write does not stop the answer | Do not treat a missing `refused` record as proof nobody was refused | [ADR 0032](/decisions/0032-audit-log) | No roadmap task |
| Reading the audit log is not recorded. Developers see usernames in the query log, which may be e-mail addresses with another identity provider | Treat the query log as naming people. Do not store usernames elsewhere | [ADR 0032](/decisions/0032-audit-log) | No roadmap task |
| The restore runbook's test leaves `audit_log` empty in two of its cases | Never run that test on a stack whose audit records must be kept. Use a copy | [Build log](/history/build-log) | No roadmap task |

## Backup, restore and roll-back

| Limitation | What a person can do | Recorded in | Closes with |
|---|---|---|---|
| Local retention cannot protect against host loss. | Keep an encrypted, independently retained off-host copy. | [Backup and restore](/runbooks/backup-restore) | Operations |
| Listing a dump proves its table of contents, not its data | Drill a restore onto a clean copy before trusting a backup | [Backup and restore](/runbooks/backup-restore) | [6.2.2](/roadmap/phase-6-hardening-packaging) |
| A restore loses later sign-out cut-offs, puts the audit log back to the backup's time, and the set-aside schema keeps old session rows until it is dropped | Repeat "sign out everywhere" for anyone who signed out after the backup | [Backup and restore](/runbooks/backup-restore) | No roadmap task |
| Migrations and realm scripts are one-way. | Take a backup before each upgrade and follow the rollback instructions. | [Upgrade and load tests](/runbooks/version-upgrade) | Accepted, by design |
| After restoring an older Keycloak backup, passwords are those of the backup, the first administrator's initial one possibly included | Change the first administrator's password after such a restore | [Backup and restore](/runbooks/backup-restore) | No roadmap task |

## Secrets and accounts

| Limitation | What a person can do | Recorded in | Closes with |
|---|---|---|---|
| `.env` and its backup copies hold every secret, the first administrator's initial password included | Protect `.env` and every backup copy as one secret. Change the initial password at first sign-in | [ADR 0023](/decisions/0023-realm-as-versioned-scripts), [ADR 0025](/decisions/0025-sign-in-and-sessions) | [6.1.6](/roadmap/phase-6-hardening-packaging) |
| Keycloak keeps the client secret in plain text in its database | Treat a dump of the `keycloak` database as holding secrets | [ADR 0023](/decisions/0023-realm-as-versioned-scripts) | No roadmap task |
| Changing a database password in `.env` alone stops the next deploy | Follow the rotation runbook when it exists. Until then, change the role and the setting together | [ADR 0038](/decisions/0038-ops-read-role) | [6.1.6](/roadmap/phase-6-hardening-packaging) |
| Losing `CUBEBI_SESSION_KEY` ends every session | Keep a backup copy of `.env`. People sign in again | [ADR 0025](/decisions/0025-sign-in-and-sessions) | Accepted, by design |
| One database belongs to one identity provider's issuer. Changing it is a new install as far as people's identities go | Plan an identity-provider change as a fresh install for stored identities | [ADR 0035](/decisions/0035-identity-provider-settings) | No roadmap task |

## Sign-in and sessions

| Limitation | What a person can do | Recorded in | Closes with |
|---|---|---|---|
| A failed sign-out at Keycloak can still leave a previous person's re-authentication page in a shared browser | Delete the host's cookies before handing over a shared browser | [ADR 0025](/decisions/0025-sign-in-and-sessions) | No roadmap task |
| Signing out in one tab while another tab finishes signing in can leave the other signed in | Sign out in every tab of the browser | [ADR 0025](/decisions/0025-sign-in-and-sessions) | No roadmap task |
| After a reload during a Keycloak outage, a page may be unable to sign out until Keycloak recovers | Wait for the sign-in service, then sign out. The server-side session still ends on its own limits | [ADR 0025](/decisions/0025-sign-in-and-sessions) | No roadmap task |
| There is no back-channel sign-out | Rely on the periodic session check. Changes apply within about 70 seconds | [ADR 0025](/decisions/0025-sign-in-and-sessions) | Accepted, by design |
| Standalone v1.0 supports first-party HTTPS on [three default Linux profiles](/runbooks/standalone-v1-assessment#browser-checks-with-the-private-pilot-certificate). Native Safari and embedded sign-in are outside scope. | Use an approved version. Recheck changes to browser privacy settings. Cross-site display preferences varied by engine. | [ADR 0022](/decisions/0022-keycloak-behind-the-proxy) | [6.1.5](/roadmap/phase-6-hardening-packaging) |
| An open page shows the old role's navigation until it is reloaded. The server already uses the new role | Reload the page after a role change | [Demo users](/guide/demo-users) | No roadmap task |
| A role or group whose name contains `/` or a few other characters cannot be opened in the admin console | Use names without those characters | [ADR 0022](/decisions/0022-keycloak-behind-the-proxy) | No roadmap task |
| Keycloak administrators have a separate impersonation feature. | Review Keycloak admin events for console actions separately from CubeBI's View as log. | [ADR 0032](/decisions/0032-audit-log) | Accepted, by design |
| The in-app directory is read-only and limited to Keycloak. It cannot predict all group-derived country restrictions. | Edit at the identity provider and verify access through Cube. | [ADR 0043](/decisions/0043-admin-directory) | Accepted, by design |

## Queries and Cube

| Limitation | What a person can do | Recorded in | Closes with |
|---|---|---|---|
| A cold revenue rollup can delay queries. Each refresh rebuilds the entire table. | Verify startup totals against PostgreSQL and time refreshes with representative data. | [Rebuild](/runbooks/rebuild) | Standalone |
| Cube Core defaults to 10,000 rows for a load without an explicit limit and caps queries at 50,000. Features may apply smaller limits. | Aggregate or narrow the request. | [Core APIs](/cloud-vs-core/findings/08-core-apis-integrations) | No roadmap task |
| Some `cubesql` joins and aggregates are refused | Rephrase the query, or run it as a JSON query where possible | [ADR 0030](/decisions/0030-access-policies) | No roadmap task |
| A query of masked measures alone returns empty values, not a refusal | Treat empty masked values as masked, not as zero | [ADR 0030](/decisions/0030-access-policies) | Accepted, by design |
| A person without a country sees no rows, by design | Give the person a country or the `all-countries` group | [ADR 0030](/decisions/0030-access-policies) | Accepted, by design |
| Query history contains user identifiers and member names | Restrict Developer access and set a retention window. Protect backups separately because older dumps can retain query text. | [Configuration](/reference/configuration) | [5.1.5](/roadmap/phase-5-ops-modeling-lakes) |
| Query-log events are lost while their receiver cannot be reached | Treat the query log as best effort during an outage | [Configuration](/reference/configuration) | No roadmap task |

## Content and reports

| Limitation | What a person can do | Recorded in | Closes with |
|---|---|---|---|
| Home has no search across content types, favorites or recent items. | Browse folders, check **Shared with me** or follow the direct share in Inbox. | [Sharing](/guide/getting-started#sharing) | [2.12.1–2.12.3](/roadmap/standalone-ui#batch-4) |
| No earlier version of a report is kept, and two people's edits are not compared | Coordinate edits. Re-check a report after a colleague saves | [ADR 0039](/decisions/0039-report-object) | No roadmap task |
| Folder changes briefly serialise even when the folders are unrelated. | Retry a conflicting edit after refreshing the folder. | [ADR 0040](/decisions/0040-folders) | Accepted, by design |
| After a move, the old folder owner can lose inherited access to the contents | Re-grant after a move when the owner must keep full access | [ADR 0041](/decisions/0041-content-permissions) | Accepted, by design |
| Deleting a report removes its tiles everywhere, including dashboards the person cannot see | Check the report's use before deleting it | [ADR 0041](/decisions/0041-content-permissions) | No roadmap task |
| Old bookmarks of `#/charts` open the dashboards | Use the current report addresses | [ADR 0039](/decisions/0039-report-object) | Accepted, by design |

## Operations and the checks themselves

| Limitation | What a person can do | Recorded in | Closes with |
|---|---|---|---|
| One host, one organisation, no high availability | Run it as a single-host install. Plan capacity on one machine | [ADR 0009](/decisions/0009-compose-single-host-single-org) | Backlog |
| Trivy findings are report-only. The [standalone v1.0 decision](/runbooks/standalone-v1-assessment#decisions-required-before-production) removed independent clearance. | Review findings privately before accepting a release | [Dependency scanning](/guide/dependency-policy) | [6.1.7](/roadmap/phase-6-hardening-packaging) |
| Directory federation (LDAP, Active Directory) is described, not built or tested | Use the runbook as a guide only. Do not rely on it for production | [Directory federation](/runbooks/directory-federation) | No roadmap task |
| The visual regression check covers the demo dashboard in Chromium. Other browsers and layouts can differ. | Inspect other layouts and browsers separately. | [Phase 4](/roadmap/phase-4-scheduling-alerts) | No roadmap task |
| The listener check sees this host at the moment it runs, not the machine at the other end of a tunnel | Re-run it on the machine where the browser runs | [ADR 0025](/decisions/0025-sign-in-and-sessions) | No roadmap task |
| Drift from the realm scripts, the migrations or the audit log's protection is found at the next `verify.sh` run, not when it happens | Run `scripts/verify.sh` regularly | [ADR 0023](/decisions/0023-realm-as-versioned-scripts), [ADR 0032](/decisions/0032-audit-log) | No roadmap task |
| The scan for superuser sessions reads text and cannot follow everything | Review scripts by hand when adding a database session | [ADR 0038](/decisions/0038-ops-read-role) | No roadmap task |

## Dashboards, Explore and charts

Phase 2 is complete, so most of this area is finished work. What remains is
mostly accepted behaviour of the format and of Semantic SQL reports.

| Limitation | What you can do instead | Source | Closes with |
|---|---|---|---|
| Viewers cannot set a personal opening view for a dashboard. | Apply a saved view or bookmark the current link privately. The address may contain filter values. | [Links and saved views](/guide/dashboards#links-and-saved-views) | [2.14.1](/roadmap/standalone-ui#batch-6) |
| Importing a portable dashboard file creates a private copy and cannot update an existing dashboard in place. Repeated imports create further copies, and the imported draft must be reviewed, published and shared again. | Export first, import to a new copy, then publish and grant access on the destination. | [ADR 0056](/decisions/0056-content-files). [Phase 2](/roadmap/phase-2-dashboards) | No roadmap task |
| A published version does not freeze its reports: published tiles show the current report. Restoring a layout cannot recover a deleted report, undo a report edit or restore a grant. History keeps the latest 200 publications. | Keep a portable export if you need the report definitions as they were. | [ADR 0075](/decisions/0075-dashboard-history). [ADR 0050](/decisions/0050-dashboard-document) | Accepted, by design |
| Narrow screens collapse the dashboard into one column. CubeBI dashboard files use their own format. | Preview at the intended screen width and use the portable format between CubeBI installations. | [ADR 0050](/decisions/0050-dashboard-document) | Accepted, by design |
| A dashboard date range does not apply automatically to Semantic SQL reports. Drill is unavailable. | Developers and Admins can edit SQL in Explore. Map a dashboard filter to an SQL parameter when appropriate. | [Semantic SQL](/guide/getting-started#explore-with-semantic-sql), [Drill](/guide/drill) | No roadmap task |
| Charts draw on one value axis (a scatter uses two directions) and at most eight series. | Split measures of different units into separate charts. | [ADR 0053](/decisions/0053-charts) | Accepted, by design |
| When the model omits a currency code, as the sample model and Semantic SQL results do, amounts fall back to USD. | Add a currency code in the model for a governed measure. | [Phase 2](/roadmap/phase-2-dashboards) | No roadmap task |
| Tables display inline images only for marked dimensions. Remote images are never fetched automatically. | Use supported data URLs or links to permitted hosts. | [Formatting cells](/reference/charts/#formatting-cells) | Accepted, by design |

## AI agent

| Limitation | What you can do instead | Source | Closes with |
|---|---|---|---|
| The optional agent uses a restricted HTTPS relay. Base services have outbound routes by default. The [isolated private pilot](/runbooks/standalone#isolated-private-pilot-27-december-2026) passed on its own network. | Keep AI off in production pending release acceptance. Check the host firewall, DNS and relays on each installation. | [Network isolation](/guide/network-isolation), [Phase 3](/roadmap/phase-3-ai-agent) | 3.1.2 |
| The lab confirmed prompt cache reads for DeepSeek Flash. Other chat providers remain unverified. | Budget for uncached input until usage records confirm cache reads for your provider. | [Flash usage](/history/evals/2026-12-30#scoring-and-accounting) | 3.3.4 complete for Flash |
| The [OpenAI baseline](/history/evals/2027-01-02-openai) passed all five standalone targets on synthetic data. It excludes browser sign-in and the deployed relay. | Keep AI disabled. The final candidate needs a separately authorized evaluation. Offline tests cannot measure model quality. | [R18 evaluation](/history/evals/2027-01-01-calendar), [release assessment](/runbooks/standalone-v1-assessment#decisions-required-before-production) | 3.6.3, 3.6.4 |
| A cheaper model for small tasks (titles, suggested questions) has not been measured. | Budget without assuming a discount. | [Phase 3](/roadmap/phase-3-ai-agent) | 3.7.3 |
| Chats are locked when access or the data model changes, and stay locked until access is the same again: only the title and date remain, and the chat cannot be read or continued. A model change other than descriptive text also locks earlier chats. | Start a new chat after an access or model change. | [Chat and history](/guide/chat-history). [Phase 3](/roadmap/phase-3-ai-agent) | Accepted, by design |
| Answers are samples when truncated: results are capped per query and per question, and a converted chart is a conservative subset that cannot be proven equivalent for every expression. Cancellation at Cube is best effort. | Aggregate or use a smaller limit before concluding. Inspect converted fields. | [Agent tools](/guide/agent-tools). [AI and your data](/guide/ai-and-your-data) | Accepted, by design |
| Spending limits use estimated costs and cannot guarantee a ceiling on the provider invoice. | Review provider billing separately. | [AI usage](/guide/ai-usage) | Accepted, by design |
| Deleting a chat locally does not remove provider copies, and billing records are kept after deletion. | Treat provider retention as outside CubeBI's control. | [Chat and history](/guide/chat-history). [AI and your data](/guide/ai-and-your-data) | Accepted, by design |
| The [Chat verification command](/guide/ai-check#check-chat-on-a-rehearsal-copy) uses a scripted model and synthetic sessions. It cannot measure live answer quality. | Keep live model evaluations separate and use an approved destination and budget. | [Phase 3](/roadmap/phase-3-ai-agent) | 3.6.2 |

## Scheduling, deliveries, alerts and downloads

| Limitation | What you can do instead | Source | Closes with |
|---|---|---|---|
| The first dashboard schedule shows a warning about replacing a view even when none exists. | The first save creates your schedule. On later saves, check the controls because replacing the saved view invalidates earlier Inbox links. | [Schedule a dashboard](/guide/jobs#schedule-a-dashboard) | [2.13.4](/roadmap/standalone-ui#batch-5) |
| The optional standalone worker supports one personal schedule per saved JSON report or published dashboard. Choose daily, weekly or monthly delivery. | Enable the [delivery overlays](/runbooks/standalone) and verify the mailbox before scheduling email. | [Schedules and worker](/guide/jobs) | 4.4.1 |
| Only four schedule forms exist (hourly, daily, weekly, monthly). There is no cron text, working-day or holiday rule. After downtime only the latest due time within six hours runs, and five consecutive failures stop a schedule. | Choose the closest form. Expect at most one catch-up run. | [Schedules and worker](/guide/jobs). [Phase 4](/roadmap/phase-4-scheduling-alerts) | No roadmap task |
| The [local Keycloak HTTPS profile](/runbooks/standalone#rehearse-https-with-local-keycloak) is for fresh copies. Verify the deployment certificate, network and mail relay before rollout. | Keep production SMTP disabled. Test link delivery on a copy using [Mailpit](/runbooks/standalone#test-scheduled-mail-locally). | [Delivery settings](/reference/configuration#standalone-delivery-settings) | 6.1.5 |
| Scheduled reports require the local Keycloak directory. | External sign-in and governed accounts cannot use these schedules. | [Standalone PostgreSQL](/runbooks/standalone) | 4.1.4 |
| Report alerts support manual checks and optional daily Inbox notices. Each history holds up to 30 outcomes. Semantic SQL, raw rows, multiple queries and comparison ranges are unsupported. | Use a saved Cube query. Each person can save up to 20 visible conditions. Email alerts are unavailable. | [Report alerts](/guide/report-alerts) | 4.5.4 |
| A fixed date filter can exclude the alert period and leave checks with no rows. | Save the alert on a report without a fixed date filter. | [Report alerts](/guide/report-alerts). `docs/plans/4.4-deliveries-alerts.md` (package 2, answered, not changed) | No roadmap task |
| Email contains a link. Attachments and per-recipient render tickets remain open. | Download a file interactively and check permissions before sharing it. | [Phase 4](/roadmap/phase-4-scheduling-alerts), [Downloads](/guide/downloads) | 4.4.1, 4.4.2, 4.2.3 |
| PDF downloads show at most 500 rows per table and images show 100. | Export CSV for data analysis. | [Downloads](/guide/downloads) | Accepted, by design |
| The job queue is not backed up or restored: dispatch entries are rebuilt from stored runs on restart, and a restored database cannot prove whether an external action happened after a backup. The worker still shares the application database role. | Stop dispatch before restoring. [Reconcile each receipt](/runbooks/version-upgrade#reconcile-delivery-receipts) before restarting. | [ADR 0072](/decisions/0072-worker-queue) | No roadmap task |
| The Inbox refreshes on navigation and when you return to the tab. Group shares do not notify every member. | Open the Inbox to refresh it and check group access separately. | [Inbox](/guide/inbox) | Accepted, by design |

## Operations, model workflow and governed data

| Limitation | What you can do instead | Source | Closes with |
|---|---|---|---|
| A short retention period can leave gaps in query totals on the Usage page. Older metrics may have no recorded value. | Check the retention window and distinguish unavailable values from measured zeros. | [Usage](/guide/query-history#usage) | Operational limit |
| Health mail needs a running worker, directory and mail relay. Only an explicit check can announce a change. | Monitor these dependencies separately and inspect unknown states locally. | [Operator notices](/runbooks/service-status#email-changes-to-an-administrator) | Operational limit |
| The standalone editor covers the two shipped views. A [query preview](/guide/semantic-model#try-a-query-before-saving) uses the running model and draft labels. Impact checks cover the shipped public examples. SQL, local examples and external consumers require manual review. | [Verify the patch and publish a candidate](/guide/semantic-model#review-and-publish-a-model-change) with a second Admin. Compilation runs in disposable containers. Deployment is separate. | [View drafts](/guide/semantic-model#edit-a-view-draft) | 5.5.1, 5.5.4 |
| Production integration and acceptance are pending. | Use only sample data on the development stack. | [Phase 5](/roadmap/phase-5-ops-modeling-lakes) | 5.10.2, 5.10.3, 5.10.5, 5.10.6 |

## Hardening and packaging

| Limitation | What you can do instead | Source | Closes with |
|---|---|---|---|
| Public-host acceptance remains open. The shared release still requires independent security review. | Keep the install on loopback only. See [Security](/guide/security). | [Phase 6](/roadmap/phase-6-hardening-packaging) | 6.1.5 and 6.1.7 |
| The [v1.8.36 upstream images](/runbooks/standalone-v1-assessment#signed-cube-images) passed publisher verification. Earlier v1.8.35 packages have no such evidence. | [Verify the private transfer](/runbooks/offline-bundle#verify-a-signed-test-candidate). For releases, [require the vendor identity](/runbooks/offline-bundle#verify-cube-images-before-a-release-build). | [Phase 6](/roadmap/phase-6-hardening-packaging) | 6.3.2 |

## Resolved

Older reviews and plans mention these items. See the linked decisions and phase pages for their current status.

| Item | Closed by | Evidence |
|---|---|---|
| Phase 0 gate G3 findings B1–B3, S1–S7, and the new problem N1 (request ids in the query log) | Phase 0 epic 0.8 | [Phase 0](/roadmap/phase-0-foundations) |
| No automated test suite and no code CI | 1.1.3 | [Phase 1](/roadmap/phase-1-identity-content) |
| Schema changes run from the web server at startup, not from versioned migrations | 1.1.2 | [Phase 1](/roadmap/phase-1-identity-content) |
| No login. The app trusted anyone who could reach it | Epic 1.3 | [Phase 1](/roadmap/phase-1-identity-content) |
| The SQL API had one shared user | 1.4.10. The SQL protocol now refuses every sign-in | [ADR 0029](/decisions/0029-sql-protocol-closed) |
| Personal access tokens and the per-user SQL login | Retired by decision O17. SQL tools reach governed data through the external platform | [Phase 1](/roadmap/phase-1-identity-content) |
| Server and client were plain JavaScript | 1.1.4 split the platform service and adopted TypeScript for new server code. The client stays JavaScript by decision | [Phase 1](/roadmap/phase-1-identity-content) |
| Access checks did not exercise `contextToGroups` with finance, all-countries and malformed groups | 1.4.2 and 1.8.2 | [Phase 0](/roadmap/phase-0-foundations) |
| A report's owner was recorded but not enforced. Semantic SQL reports could be overwritten by a lower role | 1.6.3 | [ADR 0041](/decisions/0041-content-permissions) |
| Semantic SQL reports were made through the API only | 2.7.3 | [Phase 2](/roadmap/phase-2-dashboards) |
| Query-log entries from the SQL API never showed pre-aggregation use | 5.1.1 | [Phase 5](/roadmap/phase-5-ops-modeling-lakes) |
| The palette validator used for 0.3.3 was not in the repository | 2.6.7 | [Phase 2](/roadmap/phase-2-dashboards) |
| Scripts and runbooks opened `bi_app` as the superuser | 1.1.9 | [ADR 0038](/decisions/0038-ops-read-role) |
| Small items carried from the "view as" and CI packages (a comment, a reference check, two test cases) | Closed in task 1.7.2. None carried any more | [Phase 1](/roadmap/phase-1-identity-content) |
| No documented upgrade procedure | 6.2.3 | [Upgrade and load tests](/runbooks/version-upgrade) |
| Trial of a cheaper builder model (1.1.11) | Moved to the [backlog](/roadmap/backlog). A process trial, not a product limitation | [Phase 1](/roadmap/phase-1-identity-content) |

### Later phases

| Item | Resolution |
|---|---|
| Epic 2.0 carried items: a stored `null` filter blanking Explore, focus loss when removing the last filter, and a row limit of 0 or a fraction being mishandled. The null-filter case was answered, not fixed, at the epic's closing review. | Fixed by plan 2.7 package 5. Tasks 2.7.1 and 2.7.6 are done. See [Phase 2](/roadmap/phase-2-dashboards). |
| Dashboard selecting, retrying and keyboard focus. The chart view's missing "still working" state and stop. | Done in 2.2.1 and 2.7.6. See [Phase 2](/roadmap/phase-2-dashboards). |
| Chart series order could not be stored without storing all series. Tables and charts could disagree about missing values. The pivot ran on every render. | Done in 2.6.2 and 2.6.4. Plan 2.7 package 5 records the rendering cost as closed. See [ADR 0053](/decisions/0053-charts). |
| Dashboard drafts, conflicts and report deletion as first described in ADR 0050. | Superseded by [ADR 0075](/decisions/0075-dashboard-history): one shared draft, a 409 on a stale write, and deletion removes tiles from the published document. |
| The `tests/web/` descriptions naming only the first test files. | Closed at the epic 2.0 review: the pointer was added to the Phase 1 page. Record-keeping only. |
| Pre-aggregation console (5.2), data-lake integrations (5.6 to 5.8) and scheduled pre-aggregation refresh (4.4.3). | Dropped on the owner's word on 2026-12-08, because CubeBI runs on the external platform. Marked, not deleted, on the phase pages. |
| The accessibility pass for the main flows | Done in 6.6.3. See [Phase 6](/roadmap/phase-6-hardening-packaging). |
