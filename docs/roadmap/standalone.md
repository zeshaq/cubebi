# Standalone PostgreSQL progress

This page tracks the local edition separately from the [shared roadmap](progress). A standalone installation uses the bundled views, a local warehouse and the operator’s Git repository. DataMesh acceptance belongs to its own track.

**Next up** is [Batch 4 · Home and global search](standalone-ui#batch-4). See [planned UI work](standalone-ui) and [progress by batch](progress#standalone-ui).

## Phase 1 identity and content

[Build `b005599`](/history/build-log#standalone-access-and-delivery) passed the local rebuild, API and browser checks for 1.8.3. The [security guide](/guide/security) maps the checks to the implementation.

| What the checks cover | Decisions |
|---|---|
| A current sign-in is required for private content. Cube receives the identity of the signed-in user. | [Sessions](/decisions/0025-sign-in-and-sessions) and [per-user Cube tokens](/decisions/0028-per-user-cube-tokens) |
| A dashboard grant lets the reader open content. Country filters and finance masking still apply to that reader. | [Access policies](/decisions/0030-access-policies) and [content permissions](/decisions/0041-content-permissions) |
| The platform enforces the caller’s role and records administrative actions and permission changes. | [Roles](/decisions/0031-roles-and-permissions) and [audit log](/decisions/0032-audit-log) |

The [shared Phase 1](phase-1-identity-content#phase-1-verification) still requires a separate private environment record under 1.8.11.

## Phase 2 dashboard usability

Three usability batches merged after the private candidate.

- [Batch 1](https://github.com/zeshaq/cubebi/pull/230) updated [Number comparisons](/reference/charts/recommendation#number-comparisons). Tiles explain unavailable measures and excluded dates, and omit changes across partial periods.
- [Batch 2](https://github.com/zeshaq/cubebi/pull/231) added [mobile report shortcuts](/guide/getting-started#edit-a-saved-query-in-explore), kept keyboard focus in full-screen Share and improved column labels on narrow screens.
- [Batch 3](https://github.com/zeshaq/cubebi/pull/232) separated [member and view matches](/guide/semantic-model#data-model-page), put [query details](/guide/query-history#find-a-query) within reach on phones and added [AI configuration status](/guide/ai-usage#ai-status) alongside usage.

The [standalone UI roadmap](standalone-ui) tracks the next seven batches. The first-time schedule warning is [task 2.13.4](standalone-ui#batch-5).

## Phase 3 Chat

[The OpenAI baseline](/history/evals/2027-01-02-openai) met [standalone O5](/decisions/0087-openai-evaluations) with 90 verified numerical answers and 66 independent reviews. [Check a changed build](/reference/testing#measure-standalone-chat-with-openai) on a trusted machine before submitting new evidence. The hosted workflow verifies the saved decisions and never receives a provider key. AI remains optional and disabled by default.

## Phase 4 schedules and alerts

The [standalone delivery checks](/history/build-log#standalone-access-and-delivery) cover the local part of 4.8.3. Repeat the [scheduled file test](/runbooks/standalone#test-scheduled-files-locally) on an isolated sample.

- [Daily alerts](/decisions/0078-daily-alerts) recheck the owner and track crossings independently of manual checks.
- [Dashboard files](/decisions/0085-dashboard-attachments) require the owner’s approval and verified address. [Named Inbox recipients](/decisions/0086-dashboard-inbox-readers) open links under their own access.
- [Recurring questions](/decisions/0083-recurring-questions) and [dashboard summaries](/decisions/0084-dashboard-summaries) use the approved provider and recheck access before publishing a private answer.

The [shared delivery channels](phase-4-scheduling-alerts#_4-3-channels) remain separate.

## Phase 5B model editing

The standalone workflow is complete through publication of a reviewed Git candidate for Sales and Orders overview.

| Step | What an administrator or operator can verify | Status |
|---|---|---|
| Edit and preview | [Validate YAML, locate errors and try a query](/guide/semantic-model#edit-a-view-draft) with the current user’s access. Compare, restore or reconcile saved revisions. | Complete |
| Inspect dependencies | [Review affected content](/guide/semantic-model#review-affected-content) across reports, alerts, published dashboards, drafts and certified examples. Review SQL hints manually. | Complete |
| Compile on a copy | [Check the downloaded patch](/guide/semantic-model#download-a-git-patch) in disposable Cube, Cube Store and PostgreSQL containers. Each check has separate storage for rollups. | Complete |
| Decide a review | [Submit, request changes or approve](/guide/semantic-model#review-and-publish-a-model-change) as separate administrators. Check the [audit record](/guide/audit-log#model-draft-saves). | Complete |
| Publish a candidate | Confirm dependencies again, record publication and create a local Git branch from the matching checked patch. The operator controls the remote pull request. | Complete |
| Check the pull request | [Compile the proposed views](/reference/testing#check-a-downloaded-model-view) and compare certified results with synthetic PostgreSQL across seven identities. | Complete |

The editor previews queries against the running model. The patch checker compiles the actual proposed model separately. The shared [Track 5B](phase-5-ops-modeling-lakes#track-5b-model-workflow-2–3-weeks) also describes hosted Git, switching a running Cube session between branches and restart-free deployment. Those capabilities remain open. Standalone deployments use reviewed images.

## Release preparation

The [R18 evaluation](/history/evals/2027-01-01-calendar) passed on its recorded build. On 2 January 2027 the owner removed independent security clearance (R19) for standalone v1.0. The [upgrade and worker rollback tests](/runbooks/standalone-v1-assessment#standalone-1-0-0-rc-1) passed on the same candidate. The [production hold](/runbooks/standalone-v1-assessment#decisions-required-before-production) remains in effect.

### Candidate 1.0.0-rc.1

The private Linux amd64 candidate uses local PostgreSQL and Keycloak. Its [operator checklist](https://github.com/zeshaq/cubebi/blob/main/CHANGELOG.md) covers migrations through 0046, realm scripts through 0007 and recovery. The eleven-image profile includes the optional agent and relay with AI off. Candidate preparation leaves release and deployment approval pending.

The [candidate results](/runbooks/standalone-v1-assessment#standalone-1-0-0-rc-1) cover offline recovery, both upgrade baselines, first-party Linux browsers, dashboard accuracy, eight paced users and 156 Chat trials. The owner deferred the eight-hour test and release signing. Keep the candidate private and unsigned. Revisit signing when preparing to distribute CubeBI.
