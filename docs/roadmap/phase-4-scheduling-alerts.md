# Phase 4: Scheduling, deliveries and alerts

**Milestone M4: BI that comes to you · Status: In progress · Rough effort: 4–6 weeks**

Dashboards arrive by email or chat on a schedule, alerts fire when a number crosses a line or looks unusual, and
anything on screen can be downloaded as an image or PDF.

**Depends on:** Phases 1 and 2. Epic 4.7 also needs Phase 3. **Research:**
[02 Deliveries, alerts, scheduled tasks](/cloud-vs-core/findings/02-explore-analyze),
[07 Platform API](/cloud-vs-core/findings/07-embedding-cloud-apis).

## Standalone PostgreSQL

The [standalone UI roadmap](standalone-ui) tracks [first-time schedule wording](standalone-ui#batch-5), [Inbox mentions](standalone-ui#batch-9) and [KPI following, personal digests and Jobs status](standalone-ui#batch-10) separately from the shared channels.

The [local release](/runbooks/standalone) supports daily, weekly and monthly saved-report schedules and immediate runs, verified-address SMTP links, and budgeted private summaries. The worker resolves the subscriber through the local directory before each run. A confirmed disabled account stops the schedule until its owner saves it again. A temporary directory error fails the run and counts toward the failure limit. This covers the standalone report subset of 4.1.4, 4.3, 4.4 and 4.7. The dashboard options are described below. DataMesh channels remain separate.

The standalone fixes for R02–R06 keep the acceptance time and outcome of each manual run through queueing, restart and cancellation. The [schedule dialog](/guide/jobs#schedule-a-report) distinguishes a missed scheduled run from a successful manual one. Inactive schedules show their reason and those stopped for lost access release quota.

[Dashboard schedules](/guide/jobs#schedule-a-dashboard) cover standalone tasks 4.4.1 and 4.4.2. Readers can save controls, schedule daily, weekly or monthly delivery or request an extra run. With permission, readers can [download the saved view](/guide/downloads#download-a-scheduled-view) from the Inbox on demand. With explicit approval, the worker sends [PDF, PNG or CSV files](/guide/jobs#receive-a-dashboard-file-by-email) to the subscriber’s own verified address. [Named local recipients](/guide/jobs#send-an-inbox-link-to-colleagues) receive an Inbox link with their own access.

Standalone report prompts and [recurring questions](/guide/jobs#schedule-a-question) run as their owner within the existing model spending limits. A recurring question starts fresh and delivers its latest answer to the private Inbox. Conversation history stays separate.

## Epics and tasks

### 4.1 Worker

| ID | Task | Size | Depends on | Status |
|---|---|---|---|---|
| 4.1.1 | Decide O6. `worker/` service (`cubebi-worker`) with a Postgres-backed job queue: retries with back-off, timeouts, concurrency limits **Reworked 2026-12-08 (O14):** a small job runner for CubeBI's own jobs only; no channel or queue design beyond that. | M | 1.1.4 | ✅ |
| 4.1.2 | Schedules: four forms (hourly, daily, weekly, monthly) with a time zone, next-run preview, pause and resume, missed-run policy after downtime | M | 4.1.1 | ✅ |
| 4.1.3 | Run history with status, duration and error; admin page; a failed run is told to the owner in the inbox (4.6) | M | 4.1.2 | ✅ |
| 4.1.4 | Every job runs as its owner: the worker asks the platform for the owner's Cube token; a disabled owner stops the job **Reworked 2026-12-08 (O12):** the job reaches governed data through DataMesh as its named person; a person losing access stops the job. | M | 4.1.1, 1.4.1 | ☐ |

### 4.2 Renderer

| ID | Task | Size | Depends on | Status |
|---|---|---|---|---|
| 4.2.1 | `cubebi-renderer`: headless Chromium (Playwright) with fonts baked in; no outbound network | M | | ✅ |
| 4.2.2 | Print routes in the web app that render a dashboard or report with the same components, sized for paper | M | 2.2.1 | ✅ |
| 4.2.3 | Short-lived [render tickets](/decisions/0085-dashboard-attachments) bound to the person who receives the file and to one report or dashboard | S | 4.1.4 | ✅ |
| 4.2.4 | Download buttons: PNG and PDF for a tile and a whole dashboard; a permission that controls who may download | S | 4.2.2, 1.5.1 | ✅ |
| 4.2.5 | Visual checks in CI: rendered demo dashboard compared with a stored reference | S | 4.2.2 | ✅ |

### 4.3 Channels

| ID | Task | Size | Depends on | Status |
|---|---|---|---|---|
| 4.3.1 | Email over SMTP; `cubebi-mailpit` as the development mail catcher; HTML template with inline images **Replaced 2026-12-08 (O14):** deliveries and alerts are sent through DataMesh; CubeBI keeps only the request to it. | M | 4.1.1 | ☐ |
| 4.3.2 | Webhook channel (works with Teams, Mattermost and Slack-style incoming webhooks); file-drop channel to a mounted folder **Replaced 2026-12-08 (O14):** deliveries and alerts are sent through DataMesh; CubeBI keeps only the request to it. | M | 4.1.1 | ☐ |
| 4.3.3 | Channel settings in the admin area; test-send **Replaced 2026-12-08 (O14):** deliveries and alerts are sent through DataMesh; CubeBI keeps only the request to it. | S | 4.3.1 | ☐ |

### 4.4 Dashboard deliveries

| ID | Task | Size | Depends on | Status |
|---|---|---|---|---|
| 4.4.1 | Standalone dashboard schedules with saved controls, personal PDF, PNG, CSV per visible tile or link only, and [Inbox links for named recipients](/decisions/0086-dashboard-inbox-readers) | M | 4.1.2, 4.2.2, 4.3.1 | ✅ |
| 4.4.2 | [Run now](/guide/jobs#send-an-inbox-link-to-colleagues) for eligible local viewers with a permanent leave action. Excludes distribution groups and external addresses. | S | 4.4.1, 1.6.3 | ✅ |
| 4.4.3 | Scheduled refresh without sending (keeps caches and pre-aggregations warm before the working day) using Cube's Orchestration API with the `jobs` scope, server-side only **Dropped 2026-12-08 (O13: CubeBI runs on DataMesh).** | S | 4.1.2 | ☐ |

### 4.5 Alerts

Alert behaviour follows the rules documented for Cube Cloud, because the details decide whether alerts are
trusted or ignored.

| ID | Task | Size | Depends on | Status |
|---|---|---|---|---|
| 4.5.1 | An alert on a report's measure: above/below a threshold, change versus the previous period, or "is unusual" | M | 4.1.2 | ✅ |
| 4.5.2 | Evaluation rules: use the last complete period; fire only when the condition starts to hold, not on every check while it holds, and not when it stops | M | 4.5.1 | ✅ |
| 4.5.3 | "Is unusual": outside median ± 3 × MAD, needing at least 8 earlier values; reports without a time dimension keep their last 30 checks as history | M | 4.5.2 | ✅ |
| 4.5.4 | Alert state and history per alert; "check now"; the message says what crossed, by how much, with a link in the standalone Inbox | S | 4.5.2, 4.6.1 | ✅ |
| 4.5.5 | Tests with synthetic series: fires once on entry, stays quiet while true, re-arms after recovery | S | 4.5.2 | ✅ |

[Report alerts](/guide/report-alerts#daily-checks) keep the latest 30 outcomes for each manual and daily series. The standalone worker sends the alert owner an Inbox message with the measure, size of the crossing and a report link. External channels remain separate.

### 4.6 Inbox

| ID | Task | Size | Depends on | Status |
|---|---|---|---|---|
| 4.6.1 | In-app notifications: alert fired, delivery failed, something shared with you; unread count; mark as read | M | 1.6.4 | ✅ |

### 4.7 Scheduled agent tasks

| ID | Task | Size | Depends on | Status |
|---|---|---|---|---|
| 4.7.1 | [Schedule a personal question](/guide/jobs#schedule-a-question) as its owner within spend limits and deliver the answer to the standalone Inbox | M | 3.3.2, 4.1.4 | ✅ |
| 4.7.2 | [Conditional standalone prompts](/guide/jobs#run-a-prompt-only-when-a-condition-holds) run only when an alert-style condition holds on the saved report. | S | 4.7.1, 4.5.2 | ✅ |
| 4.7.3 | Optional [private AI summary](/guide/jobs#add-a-private-dashboard-summary) above the download controls of a standalone dashboard delivery | S | 4.4.1, 3.9.3 | ✅ |

### 4.8 Documentation and close-out

| ID | Task | Size | Depends on | Status |
|---|---|---|---|---|
| 4.8.1 | User guide for deliveries and alerts; admin guide for channels and the worker; architecture update. [Standalone delivery and worker](/guide/jobs), [alert checks](/guide/report-alerts), [SMTP setup](/runbooks/standalone#test-scheduled-mail-locally) and [architecture](/design/platform#standalone-scheduling) for the supported profile. | M | all | ✅ |
| 4.8.2 | [`scripts/verify.sh --scheduled-copy`](/runbooks/standalone#test-scheduled-files-locally) verifies one alert per crossing and delivers PDF, PNG and chart CSV files to isolated Mailpit | S | all | ✅ |
| 4.8.3 | [Standalone results and decisions](standalone#phase-4-schedules-and-alerts) are recorded. Close the shared phase after the remaining channels and governed execution checks. | S | all | ☐ |

## Exit criteria

1. A scheduled delivery of the demo dashboard arrives as a PDF that matches the on-screen dashboard.
2. An alert fires exactly once when its condition starts to hold, and again only after it has recovered.
3. A delivery holds only the data of the person who receives it, an alert only its owner's. Once CubeBI knows that a person is disabled, or 24 hours after the provider last confirmed their rights, nothing runs for them and no file reaches them.
4. A failed job is visible in the run history and the owner is told.
5. The renderer and worker make no outbound connections other than to configured channels.

## Out of scope for this phase

Deliveries to Google Sheets, a native Slack app, SMS. See the [backlog](backlog).

## Change log

- **2026-12-24.** The [worker](/guide/jobs) provides dispatch, retry and recovery. Reports has a preview of the next five runs. The [inbox](/guide/inbox) handles direct shares. Per plan 4.4 package 6 this completes the inbox interface. Alert and delivery writers remain with their respective features. The worker has no production job handlers yet.

- 2026-12-02: Page created.
- 2026-12-08: Scope changed on the owner's word after O10 ("cubebi will always run on Datamesh") and O11–O15 (defaults): channels (4.3) replaced by DataMesh's; 4.4.3 dropped (no pre-aggregations on DataMesh data); 4.1 reduced to CubeBI's own jobs, run as the person through DataMesh. Rendering, deliveries, alert rules, the inbox and scheduled AI tasks stay.
- 2026-12-22: Changes decided by the orchestrator under the owner's standing approval and reported to the owner (plans 4.1 and 4.4, gate P):
  (1) **4.1.2:** a schedule is one of four forms (hourly, daily, weekly, monthly) with a time zone; no cron expression now. A cron text can be added later as a further form.
  (2) **4.1.3 and 4.2.3:** the owner is told of a failed run in the inbox, and a render ticket is bound to the person who receives the file.
  (3) **4.4.2:** recipients are people of this install; external addresses are not built, with or without an Admin's permission, until the owner decides otherwise. Each recipient gets the file made with their own access, so "per-recipient data" is no longer out of scope.
  (4) **Exit criterion 3** is reworded to match; its 24 hours are the owner's own answer of 2026-12-22 (plan 4.4).

- 2027-01-01 · For 4.5.4, added owner-only check history and crossing amounts on standalone reports. History follows the same access and query changes as the numerical baseline. No schedules or notifications were added.
- 2027-01-01 · Completed standalone 4.5.4 with opt-in daily checks and private Inbox links. Tested independent manual checks, delayed runs, lost access, recovery and a failed notice write on an isolated database.
- 2027-01-01 · For 4.4.1 and 4.4.2, added [private dashboard deliveries](/decisions/0079-dashboard-deliveries) with saved controls, immediate runs, access checks and cancellation. Tested a disabled account, revoked access, changed filters and failed Inbox writes on a copy.
- 2027-01-01 · For 4.7.1, the Inbox can open a private report answer after a successful scheduled or manual delivery. The access and spending tests use simulated model replies.
- 2027-01-01 · Completed 4.7.2 for standalone reports. Checked true, false and missing results, independent comparisons, changed access and rejection of a stale attempt to remove a condition.
- 2027-01-01 · For 4.4.1, added on-demand PDF and PNG to current scheduled dashboard notices. The interactive ticket uses the recipient’s active session. Unattended rendering remains open under 4.2.3.
- 2027-01-01 · For 4.4.1, opening a dashboard link now lets the recipient [save the current rows of one tile](/guide/downloads#save-the-rows-from-one-tile). The browser writes the CSV after a fresh access and revision check. Automatic attachments and other recipients remain open.
- 2027-01-01 · For 4.4.1 and 4.4.2, added optional [Inbox reminders](/decisions/0082-dashboard-reminders) to the subscriber’s verified address. Mail carries no dashboard details. Attachments and additional recipients remain open.
- 2027-01-02 · Completed standalone 4.7.1. [Recurring personal questions](/decisions/0083-recurring-questions) deliver the latest answer to the owner’s Inbox. The isolated worker tests use simulated model responses. Dashboard summaries and DataMesh channels remain separate.
- 2027-01-02 · Completed standalone 4.7.3. [Optional dashboard summaries](/decisions/0084-dashboard-summaries) require explicit provider approval and current access to every report. They stay in the owner’s Inbox for up to 24 hours. Email reminders and downloads omit the analysis.
- 2027-01-02 · Completed the standalone render ticket and mail catcher checks for 4.2.3 and 4.8.2. [Personal file delivery](/decisions/0085-dashboard-attachments) adds an optional PDF or PNG to 4.4.1. Tested the saved view, masking, report revisions, revoked access, a changed address and opting out after the operator disables files.
- 2027-01-02 · For standalone 4.4.1, added a CSV per visible tile in one email. The schedule shows the chart names and filenames. The isolated mail test compares the delivered country and return rate with PostgreSQL and checks both masked columns. Additional recipients remain open.
- 2027-01-02 · Completed the standalone path for 4.4.1 and 4.4.2. Only owners receive private views and files. Other recipients get the published link with independent access checks and can [leave permanently](/guide/inbox#dashboard-links).
- 2027-01-02 · Linked standalone delivery improvements to 2.13.4, 2.17.2 and 2.18.1–2.18.3. The shared Phase 4 scope is unchanged.
