# Roadmap

The plan for taking CubeBI from today's foundations to a shippable, self-hosted alternative to Cube Cloud.
It follows the [platform design](/design/platform) and draws on the [Cloud vs Core research](/cloud-vs-core/).

**Next for standalone PostgreSQL** is [Batch 4 · Home and global search](standalone-ui#batch-4). Start with task 2.12.1 so readers can find permitted content across folders and content types. The [standalone UI roadmap](standalone-ui) sets priorities and checks for Batches 4–10 after the [first three usability batches](standalone#phase-2-dashboard-usability). [Standalone UI progress](progress#standalone-ui) is counted separately from the shared milestones below.

**Standalone PostgreSQL.** [Phase 3 Chat](standalone#phase-3-chat) passed all 156 trials on the sample warehouse. [Standalone Phase 5B](standalone#phase-5b-model-editing) is complete through reviewed Git candidates. [Review and publish a model change](/guide/semantic-model#review-and-publish-a-model-change) covers the workflow. The owner selected a separate local release on 2026-12-26. Start with [the guide for your role](/guide/getting-started#start-with-your-role). The [standalone runbook](/runbooks/standalone) covers the local warehouse, daily report schedules, SMTP links, optional private AI summaries and in-app view drafts. Operators can [trace report requests](/runbooks/monitoring) and [compare the pilot profile](/runbooks/sizing). The [earlier standalone assessment](/runbooks/standalone-v1-assessment) record covers all 25 review findings on `9758788`. Twenty-one passed. The [follow-up on two builds](/runbooks/standalone-v1-assessment#follow-up-on-the-four-blockers) closes browser acceptance on `705ecb3` for [three Linux profiles only](/runbooks/standalone-v1-assessment#browser-checks-with-the-private-pilot-certificate). [Publisher verification](/runbooks/standalone-v1-assessment#signed-cube-images) passed for the replacement v1.8.36 images. The [independent review of `d3b8fbb`](/runbooks/standalone-v1-assessment#independent-review-of-the-merged-build) recommended a hold. The owner approved [separate tagged content and worker recovery tests](/runbooks/standalone-v1-assessment#first-release-recovery-baseline). The [private 1.0.0-rc.1 results](/runbooks/standalone-v1-assessment#standalone-1-0-0-rc-1) cover installation, recovery, accuracy, browsers, Chat and the paced sample. The owner deferred the eight-hour workload. The [R18 evaluation](/history/evals/2027-01-01-calendar) on `5471333` passed all 156 trials, including 90 numerical checks and 66 independent reviews. The owner [removed the independent security clearance requirement](/runbooks/standalone-v1-assessment#decisions-required-before-production) for standalone v1.0. Production remains on hold. The shared milestone totals still include DataMesh work. This local release does not require a DataMesh account or lab.

**Last updated:** 2027-01-02 · **Current position:** Phase 0 complete, merged and tagged `phase-0`. Phase 1 in progress: epics 1.2 (Keycloak), 1.3 (sign-in and sessions), 1.4 (per-user data security) and 1.7 (audit) are done. The engineering baseline includes the nine-slot infrastructure, API fault handling and the lightweight Codex workflow. Built-in roles, reports, folders, architecture and model guides, and the developer guide are complete. Sharing, access proofs and the read-only admin directory complete epics 1.5 and 1.6. Engineering and documentation work remains in Phase 1. Phase 2's interface foundations (2.0) are complete; mapped dashboard filters, drill-through, conditional table formatting, saved views, cross-highlighting, value actions, chart styles, pivot tables, number formats, presentation, automatic refresh, drill-down, paper-sized print views, draft publication and restore, field and time switchers, Top N and period comparisons are integrated. Explore supports [Semantic SQL](/guide/getting-started) and [calculated fields](/reference/charts/#calculated-fields). The [dashboard guide](/guide/dashboards) covers time zones and controls. The [offline documentation service](/guide/getting-started#offline-documentation) is optional. The AI grader and alert rules are available for offline tests.

The [AI check](/guide/ai-check) can suggest a sample question from visible model metadata using Anthropic, OpenAI or DeepSeek Flash. It is off by default. [Local agent tools](/guide/agent-tools) can query and convert Semantic SQL. [Private threads](/reference/http-api#chat-threads), [configuration validation](/guide/agent-config) and [usage recording](/guide/agent-safety) are in place. The [Chat page and dashboard panel](/guide/chat-history) stream responses with tool results. Users can share dashboard context, select workflows, rate answers and open query results in Explore or save them as reports. Administrators can set [spending limits and inspect usage](/guide/ai-usage). Chat supports certified examples, dashboard analysis and temporary filter previews. The [AI data guide](/guide/ai-and-your-data) explains sharing and the configurable row limit. Sample answers have been checked against Cube. An offline evaluation runner checks grading and budget stops. The [isolated HTTPS profile](/guide/network-isolation) keeps standalone services on private bridges. The [private pilot](/runbooks/standalone#isolated-private-pilot-27-december-2026) passed its network checks. Keep AI disabled until [release acceptance](/runbooks/standalone-v1-assessment#decisions-required-before-production). See [known limitations](/guide/limitations).

**Standalone schedules.** [Private dashboard deliveries](/guide/jobs#schedule-a-dashboard) support Inbox links, optional summaries and opt-in PDF, PNG or per-chart CSV files at the subscriber’s verified address. The [isolated mail test](/runbooks/standalone#test-scheduled-files-locally) checks all three formats on sample data.

**Dashboard hardening.** The [production review](phase-6-hardening-packaging#_6-7-dashboard-hardening) identified four release blockers (6.7.1–6.7.4) and four follow-ups (6.7.5–6.7.8). Development tests cover all eight items, including long labels and KPI sizing at phone widths. See the [candidate checks](/runbooks/standalone-v1-assessment#dashboard-checks) for 6.7.1–6.7.4. [Track 5D](phase-5-ops-modeling-lakes#_5-10-cubebi-on-datamesh) records DataMesh 19c acceptance and the remaining CubeBI checks.

The [DataMesh release handoff](/runbooks/datamesh-release) and offline 19c fixtures are ready. The governed client (5.10.3) passes offline integration checks. The [production review](/history/datamesh-review) is in progress.
The governed load run (5.10.6) and DataMesh lab acceptance (5.10.5) remain open.

**Development workflow (2026-12-23):** Codex uses the owner-approved [lightweight development loop](/guide/workflow#lightweight-codex-development-active). Comprehensive release verification is tracked by task 5.10.6 before DataMesh production. Previous plans and review records remain available.

[Portable dashboards](/reference/dashboard-format#portable-files), optional [PNG and PDF downloads](/guide/downloads), [offline installation](/runbooks/offline-bundle) and [upgrade and load tests](/runbooks/version-upgrade) are available. CI checks the demo dashboard in Chromium. The CLI creates private copies with browser approval. In-place updates remain open. The owner [deferred release signing for standalone v1.0](standalone#candidate-1-0-0-rc-1) until distribution planning.

The [Inbox](/guide/inbox) shows direct shares, dashboard links, private report answers, daily alert matches and job failures. Reports support [schedule previews](/guide/jobs#preview-in-the-browser).
The [worker guide](/guide/jobs#check-delivery-after-a-restart-or-restore) covers delivery after a restart. A [conditional report prompt](/guide/jobs#run-a-prompt-only-when-a-condition-holds) requests analysis only when its check matches.
Operators can [email service health changes](/runbooks/service-status#email-changes-to-an-administrator) and [investigate missing or slow results](/runbooks/service-status#stale-or-missing-results-and-elevated-latency).
The [AI design](/design/platform#ai-design) describes the optional provider boundary. Keep AI disabled for standalone qualification.

Admins can inspect [daily usage](/guide/query-history#usage). Query history defaults to 30 days. The [recovery commands](/runbooks/backup-restore#backup-and-restore-commands) cover both databases. Operators can enable [daily backups](/runbooks/backup-restore#daily-backups-and-retention) and [recover a matching offline release](/runbooks/offline-bundle#recover-on-a-clean-host).

The Monitor menu gives Developers and Admins [query history](/guide/query-history) and [performance metrics](/guide/query-performance). Admins can also inspect [job runs](/guide/jobs).

[Workbooks](/guide/workbooks) organize reports into tabs. The [model catalogue](/guide/semantic-model) links members to accessible content. [Report alerts](/guide/report-alerts#daily-checks) keep separate manual and daily histories. The optional worker sends a private Inbox link on each new match.
Readers can [schedule a dashboard view](/guide/jobs#schedule-a-dashboard) for their own Inbox.

## How to read this

- A **milestone** is an outcome a user can see. Each milestone is delivered by one **phase**.
- A phase is split into **epics** (a coherent piece of work) and **tasks**. Each task is built as one **work
  package** and delivered as one pull request, as a rule; a plan may combine tasks of the same epic that cannot
  be proven separately, or split a large task over several packages (the task is ticked with its last part), and
  says so. Plans live in `docs/plans/` in the repository and are not published here.
- Task IDs are `phase.epic.task`, for example `1.4.2`. They never change once published; retired tasks are struck
  out, not renumbered.
- The [roadmap as a tree](tree) shows every phase, epic and task on one page with its progress, and explains how
  the levels and work packages fit together.
- [Roadmap progress](progress) counts completed tasks and size-weighted effort for the shared milestones and the standalone UI batches separately.
- **Size** is effort for one engineer: **S** up to 2 days · **M** up to a week · **L** up to 2 weeks.
- Each phase page ends with **exit criteria**. A phase is done only when all of them are demonstrated and
  `scripts/verify.sh` covers the new behaviour.

## Milestones

| | Milestone | What the user gets | Phase | Rough effort | Status |
|---|---|---|---|---|---|
| M0 | **Foundations** | A working single-user BI tool on Cube Core, a repo, a docs site, and a researched plan | [Phase 0](phase-0-foundations) | done | ✅ Complete |
| M1 | **Secure multi-user BI** | Login, groups, per-user data security, folders and sharing, an audit trail | [Phase 1](phase-1-identity-content) | 5–7 weeks | [Standalone checks passed](standalone#phase-1-identity-and-content). Shared close-out pending. |
| M2 | **Dashboards people want to use** | A real dashboard builder: controls, cross-filtering, drill-through, richer charts and tables, dashboards as files | [Phase 2](phase-2-dashboards) | 6–9 weeks | ✅ Complete |
| M3 | **Ask your data** | A governed AI analyst that answers questions with charts, plus an agent on every dashboard | [Phase 3](phase-3-ai-agent) | 5–7 weeks | Complete for standalone |
| M4 | **BI that comes to you** | Scheduled deliveries, alerts, PDF and image exports, scheduled AI tasks | [Phase 4](phase-4-scheduling-alerts) | 4–6 weeks | [Standalone checks passed](standalone#phase-4-schedules-and-alerts). Shared channels pending. |
| M5 | **Operable and extensible** | Query history and performance views, a pre-aggregation console, a reviewed model workflow, data-lake sources | [Phase 5](phase-5-ops-modeling-lakes) | 6–9 weeks | In progress |
| M6 | **Version 1.0** | Hardened, backed up, upgradable, and installable from an offline bundle | [Phase 6](phase-6-hardening-packaging) | 3–5 weeks | In progress |

**Total remaining: roughly 29–43 engineer-weeks (7–10 months for one engineer).** These are planning estimates,
not commitments. They assume the scope on the phase pages and no rework from open decisions. Re-estimate each
phase when it starts.

The [standalone UI roadmap](standalone-ui) sets the next local priorities outside these estimates. The [post-1.0 backlog](backlog) lists unscheduled ideas.

## Order of work

```
 Phase 0 ──► Phase 1 ──┬──► Phase 2 ──┬──► Phase 4 ──┐
 (done)      identity  │    dashboards │   scheduling │
                       │               │              ├──► Phase 6 ──► 1.0
                       ├──► Phase 3 ───┘              │    hardening
                       │    AI agent                  │
                       └──► Phase 5 ──────────────────┘
                            5A ops console can start right after Phase 0
```

- **Phase 1 blocks everything.** Per-user identity is what makes sharing, the agent, deliveries and alerts safe.
- **Phases 2 and 3 can run in parallel** after Phase 1. The Dashboard Agent (epic 3.9) needs Phase 2's dashboard
  state.
- **Phase 4** needs reports and dashboards (Phases 1–2). Its scheduled agent tasks (epic 4.7) need Phase 3.
- **Phase 5** has four tracks. 5A (ops console) needs only Phase 0's query log. 5B (model workflow) and
  5C (data lakes) need Phase 1. With epic 1.4 complete and DataMesh 19c accepted, 5D (CubeBI on DataMesh,
  O20 and O21) can proceed independently of Phases 2 to 4.
- **Phase 6** ends with the 1.0 release. Work on security and dashboard hardening starts earlier so the
  production review in 5.10.6 can verify the fixes.

## Recommended sequence for one engineer

1. Phase 1 (everything).
2. Phase 2 epics 2.1–2.5 (schema, builder, controls, cross-filtering, drill). This is the visible core.
3. Phase 3 epics 3.1–3.6 (agent MVP with evals).
4. Phase 2 remainder, then Phase 3 epic 3.9 (Dashboard Agent).
5. Phase 4.
6. Phase 5A, then 5C (your data-lake work), then 5B.
7. Phase 6.

## Decisions needed before a phase starts

Each of these changes scope. They are recorded as ADRs when made (see [decisions](/decisions/)).
O3 to O9 were decided on 2026-12-05 on the owner's word ("take all defaults"); each one's ADR is written by the
epic that first implements it (O3 in epic 1.5, O7 in Phase 2, O5 and O8 in Phase 3, O6 in Phase 4, O4 in track 5C,
O9 in task 6.1.5).

| # | Decision | Needed by | Default if not decided |
|---|---|---|---|
| O1 | Split `web/server` into a separate `platform/` service now, or grow it in place? | 1.1 | Split now (matches the design) **Decided 2026-12-03: the default.** Exception 2026-12-17 (D-2.0-b, ADR 0033): the web client stays JavaScript/JSX. |
| O2 | Adopt TypeScript for server and client? | 1.1 | Yes, for new code; convert existing files as they are touched **Decided 2026-12-03: the default.** |
| O3 | User administration: build our own screens, or link to the Keycloak console for 1.0? | 1.5 | Link to Keycloak; read-only lists in the app **Decided 2026-12-05: the default.** |
| O4 | Which lakehouse engines first (Trino/Iceberg, DuckDB over Parquet, Databricks, Snowflake…)? | 5C | Trino + Iceberg on MinIO, in an isolated `cubebi-` test lakehouse **Decided 2026-12-05: the default. Superseded 2026-12-08 by O10 (see O14).** |
| O5 | Pass bar for the AI evals (for example 85% exact or judged-correct)? | 3.6 | On 2026-12-05 the owner chose to set the threshold after the first baseline. For standalone PostgreSQL, [ADR 0087](/decisions/0087-openai-evaluations) requires 156 passes on one build. The shared threshold remains open. |
| O6 | Job queue library for the worker (pg-boss, graphile-worker, or our own table)? | 4.1 | pg-boss **Decided 2026-12-05: the default.** |
| O7 | Languages and right-to-left support in the UI for 1.0? | 2.2 | English only; strings kept extractable **Decided 2026-12-05: the default.** |
| O8 | How strictly to control the AI's outbound connection (plain allow-list, or an egress proxy)? | 3.1 | A relay permits one [configured provider](/decisions/0077-ai-provider) on HTTPS. Anthropic is the default. DeepSeek is optional. |
| O9 | Where does the HTTPS certificate come from on an install with no internet access: supplied by the customer, or issued by a public authority (which needs outbound traffic)? | 6.1.5 | Supplied by the customer, including one issued by the customer's own authority **Decided 2026-12-05: the default.** |
| O10 | Does CubeBI run on its own data, or always on DataMesh? | 1.4 | **Decided 2026-12-08 on the owner's word: "cubebi will always run on Datamesh".** CubeBI is a registered application of DataMesh (the owner's governed data platform): governed data is reached only as the person who asks, and no pre-built summaries of governed data are kept. O11 to O15 follow from it (decided the same day: "Take the defaults") |
| O11 | Identity: who signs people in? | 1.4 | DataMesh's identity provider; CubeBI is registered there as an application. CubeBI's own Keycloak stays only for development and the throwaway copies. Epic 1.3 carries over: the code flow, sessions and the proxy stay, only the issuer changes **Decided 2026-12-08: the default.** |
| O12 | Data path: how does CubeBI reach governed data? | 1.4 | Only through DataMesh, as the person who asks, never through one shared database login. The sample warehouse becomes development data only **Decided 2026-12-08: the default.** Refined the same day after agreeing it with DataMesh: governed measures are computed in one place, DataMesh's measures service, which CubeBI asks as the person (over Cube's REST API, requested of DataMesh on the owner's word); CubeBI's own Cube keeps only CubeBI's own, ungoverned data |
| O13 | Pre-aggregations and Cube Store on governed data? | 1.4 | Off for governed data from DataMesh; kept only for CubeBI's own development data. Task 5.2.5 and the "partial totals" notes are reviewed against this **Decided 2026-12-08: the default.** |
| O14 | Scope that DataMesh already holds: lakehouse engines (track 5C, O4), scheduling and notifications (phase 4)? | 4.1 | Track 5C is dropped (DataMesh is the lake; O4 is superseded). Phase 4's scheduled work and outgoing notifications go through DataMesh's services, run as a named person **Decided 2026-12-08: the default.** |
| O15 | Audit: CubeBI's own query log or DataMesh's audit trail? | 1.7 | DataMesh's audit trail records governed queries with the person and the application; CubeBI keeps its own query log for its screens **Decided 2026-12-08: the default.** |
| O16 | Epic 1.4 on DataMesh: which tasks change? | 1.4 | **Decided 2026-12-12 on the owner's word ("Add both").** Two tasks are added: 1.4.8 (sign-in through DataMesh's identity provider on the live stack; CubeBI's own Keycloak stays for development and the throwaway copies) and 1.4.9 (governed measures read through DataMesh's measures service as the person, with no cache) |
| O17 | CubeBI's own SQL API and personal access tokens (1.4.3, 1.4.4)? | 1.4 | **Decided 2026-12-12 on the owner's word ("Retire, close SQL").** Both are retired: on DataMesh, SQL tools reach governed data through DataMesh itself. New task 1.4.10 removes CubeBI's shared SQL login from the live stack |
| O18 | "View as user" (1.4.6) on DataMesh? | 1.4 | **Decided 2026-12-12 on the owner's word ("Own data only").** Kept, limited to CubeBI's own data (CubeBI cannot act as another person on governed data), after the audit log (1.7.1) |
| O19 | CubeBI's licence (DataMesh admits an application only with one)? | 1.4.9 | **Decided 2026-12-12 on the owner's word: Apache-2.0** (Cube Core's licence). New task 1.8.6 adds it |
| O20 | Does the live CubeBI run as an application package that DataMesh starts and runs (on DataMesh's own network, with its secrets), instead of CubeBI's own stack? | 5.10 | **Decided 2026-12-12 on the owner's word: yes.** DataMesh runs CubeBI's front, platform, database and migration step, built by DataMesh from a CubeBI commit it pins; people sign in through DataMesh's identity provider; governed measures come only through DataMesh's measures service; CubeBI's own Keycloak, Cube and sample data stay in its development stack. A release goes live after DataMesh's acceptance run of that commit. **Widened 2026-12-22 by the orchestrator under the owner's standing approval:** two more parts, a worker and a renderer, for CubeBI's own jobs only (plan 4.1, decision 8) |
| O21 | Where does joining DataMesh go: in Phase 1, or as work of its own? | 5.10 | **Decided 2026-12-12 on the owner's word ("New epic in Phase 5").** Track 5D, epic 5.10 "CubeBI on DataMesh", independent of Phases 2 to 4, starts when DataMesh's side is ready; task 1.4.9 moves there (5.10.3) and Phase 1 closes on CubeBI's own data |
| O22 | When does CubeBI go to production (the live switch onto DataMesh, 5.10.5)? | 5.10 | **Decided 2026-12-14 on the owner's word ("option B").** Only after Phase 1 is complete, the documentation tasks 1.8.7 to 1.8.13 included, as well as epic 5.10; the estimate given was late January to February 2027. The shorter route (1.4.7, 1.4.8 and 5.10.1 to 5.10.5 only, about two to four weeks) was not taken |
| O23 | Where does the private record of deployment details (1.8.11) live? | 1.8 | **Decided 2026-12-14 on the owner's word: in DataMesh's own repository**, which is private; this repository says only that the record exists and where to ask for it |

## Risks

| Risk | Effect | Mitigation |
|---|---|---|
| We rely on Core behaviour Cube does not document (`/v1/meta?extended`, `/cubejs-system` endpoints, the `cubeCloud` claim rewrite) | A Cube upgrade could silently break a feature | Cube is pinned by digest. Each such dependency gets a check in `scripts/verify.sh`. Upgrades follow the runbook: bump, verify, then merge |
| Scope: 153 Cloud-only features exist | The project never finishes | Keep 1.0 scope fixed and track standalone improvements and unscheduled ideas separately |
| AI answer quality | Users stop trusting the agent | Evals gate every prompt or model change (epic 3.6); certified queries; the agent can only query governed views |
| One host, one Compose project | No high availability; capacity limits | Accepted for 1.0 (ADR 0009). [Load test and sizing guide](/runbooks/sizing) |
| Data leaves the host through the Claude API | Compliance concern for some customers | Row caps, audit of every call, a single off switch, an egress allow-list (epics 3.1, 3.8) |
| Security regressions like the `checkAuth` bug fixed on 2026-12-02 | Data exposure | Negative tests in `scripts/verify.sh` (wrong and missing tokens), authorisation test matrix in Phase 1, security review in Phase 6 |
| PDF/PNG rendering does not match the screen | Deliveries look wrong | Render the same React components through print routes; visual checks in CI (epic 4.2) |

## Reserved numbers

Numbers of database migrations (`platform/migrations/`) and realm scripts (`keycloak/realm/`) that are taken before the file is on `main`. The
orchestrator reserves a number here, by a pull request, before the package is built. Numbers reach `main` in rising order.

| File | Number | Package | State |
|---|---|---|---|
| Migration | 0008 | Plan 1.6, package 2 (folders) | On `main` |
| Migration | 0009 | Plan 1.6, package 3 (content permissions) | In work |
| Realm script | 0007 | Plan 1.5, task 1.5.2 (the directory client) | Implemented |

## Keeping this roadmap honest

- The roadmap lives in git next to the code. **The pull request that finishes a task ticks it on its phase page or the [standalone UI roadmap](standalone-ui).** Keep the current priority and status tables up to date.
- Status values: Not started · In progress · ✅ Complete · Dropped (with the reason).
- When scope changes, edit the phase page and add a line to its change log at the bottom.
- Work passes [independent review gates](/guide/workflow#independent-review-gates), run by a separate reviewer on
  Claude Opus 5.6: every epic's plan before building (gate P), every pull request at a tier set by its plan (G1),
  epics that spanned several pull requests (G2), and every phase before it is tagged (G3)
  ([ADR 0017](/decisions/0017-orchestrator-builder-reviewer)).
- Each merged pull request adds an entry to the [build log](/history/build-log), and each significant choice gets
  an [ADR](/decisions/). The rules are in [How we work](/guide/workflow).
