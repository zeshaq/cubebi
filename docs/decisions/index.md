# Decision records

Each significant choice is written down once, at the time it is made, with its reasons and the alternatives that
were rejected. Records are never rewritten. If a decision changes, a new record supersedes the old one and the old
one's status is updated to say so.

| # | Decision | Status | Date |
|---|---|---|---|
| [0001](0001-cube-core-as-engine) | Cube Core, unmodified, as the engine | Accepted | 2026-12-02 |
| [0002](0002-isolation-on-shared-host) | Isolation on the shared host | Accepted | 2026-12-02 |
| [0003](0003-one-postgres-two-databases) | One Postgres server, separate databases and roles | Accepted | 2026-12-02 |
| [0004](0004-server-side-cube-proxy) | The browser reaches Cube only through our server | Accepted (the token's subject changed by 0028) | 2026-12-02 |
| [0005](0005-web-stack) | Web stack: React, Vite, Express, ECharts | Accepted, amended by 0018 and 0019 | 2026-12-02 |
| [0006](0006-views-as-public-surface) | Views are the public surface of the model | Accepted | 2026-12-02 |
| [0007](0007-monorepo-layout) | One repository, one top-level folder per area | Accepted | 2026-12-02 |
| [0008](0008-docs-site-and-deploys) | Docs site on Cloudflare Pages, deployed by GitHub Actions | Accepted | 2026-12-02 |
| [0009](0009-compose-single-host-single-org) | Docker Compose on one host, one organisation per install | Accepted | 2026-12-02 |
| [0010](0010-keycloak-identity) | Keycloak for identity | Accepted, realm configuration amended by 0023 | 2026-12-02 |
| [0011](0011-claude-api-self-hosted-agent) | AI through the Claude API, with the agent loop on our host | Accepted, amended by 0077 | 2026-12-02 |
| [0012](0012-query-log-via-logger-hook) | Query log through Cube's logger hook | Accepted | 2026-12-02 |
| [0013](0013-refresh-worker-and-sql-api) | Separate refresh worker; SQL API with a shared user for now | Accepted (the SQL API part superseded by 0029) | 2026-12-02 |
| [0014](0014-reproducible-builds) | Reproducible builds: pinned images, anchored data, a verify script | Accepted | 2026-12-02 |
| [0015](0015-research-method-and-cube-docs) | How the Cloud-vs-Core research was done, and how Cube's docs are handled | Accepted | 2026-12-02 |
| [0016](0016-independent-review-gates) | Independent review by the most capable model at fixed gates | Accepted, amended by 0017 | 2026-12-02 |
| [0017](0017-orchestrator-builder-reviewer) | Orchestrator, Opus builders and a Fable reviewer | Accepted, amended by 0026 and 0027 | 2026-12-02 |
| [0018](0018-platform-service) | A separate platform service | Accepted | 2026-12-03 |
| [0019](0019-typescript-for-new-code) | TypeScript for new code | Accepted, amended by 0033 (exception accepted by the owner on 2026-12-17, D-2.0-b) | 2026-12-03 |
| [0020](0020-versioned-migrations) | Versioned migrations with our own runner | Accepted | 2026-12-03 |
| [0021](0021-caddy-single-entry) | Caddy as the single entry, on plain HTTP on localhost | Accepted, amended by 0022 | 2026-12-03 |
| [0022](0022-keycloak-behind-the-proxy) | Keycloak behind the proxy | Accepted (note of 2026-12-05: the sign-in base on `127.0.0.1`) | 2026-12-04 |
| [0023](0023-realm-as-versioned-scripts) | The realm as versioned scripts | Accepted, amended by 0030 (the group all-countries) | 2026-12-04 |
| [0024](0024-cube-configuration-in-an-image) | Cube's configuration and model built into an image | Accepted | 2026-12-03 |
| [0025](0025-sign-in-and-sessions) | Sign-in and sessions | Accepted, being completed by epic 1.3 (package 1: sessions, sealing, cookie, CSRF) | 2026-12-05 |
| [0026](0026-kimi-second-builder) | Kimi as a second builder, in a container, through one launcher | Retired 2026-12-23 | 2026-12-11 |
| [0027](0027-parallel-builders) | Parallel builders: up to three slots, the main checkout the orchestrator's | Accepted, amended by 0042 | 2026-12-11 |
| [0028](0028-per-user-cube-tokens) | A short-lived Cube token per person, from fail-closed claim rules | Accepted | 2026-12-12 |
| [0029](0029-sql-protocol-closed) | Cube's SQL protocol closed; semantic SQL only over the REST API | Accepted | 2026-12-12 |
| [0030](0030-access-policies) | Access policies on the sample model: own country's rows, finance's measures | Accepted | 2026-12-13 |
| [0031](0031-roles-and-permissions) | Built-in roles and the permission matrix | Accepted | 2026-12-14 |
| [0032](0032-audit-log) | The audit log: CubeBI's own, append-only, kept forever | Accepted | 2026-12-15 |
| [0033](0033-ui-components) | Our own interface parts on plain React and CSS variables | Accepted; its exception to 0019 accepted by the owner on 2026-12-17 (D-2.0-b) | 2026-12-16 |
| [0034](0034-api-scopes-per-role) | API scopes per role inside Cube | Accepted (D-1.4-k and D-1.4-l answered by the owner on 2026-12-18) | 2026-12-18 |
| [0035](0035-identity-provider-settings) | The identity provider as settings | Accepted (D-1.4-o to D-1.4-s and D-1.4-u taken for the owner on 2026-12-19) | 2026-12-19 |
| [0036](0036-view-as) | "View as" for admins | Accepted (D-1.4-x to D-1.4-aa taken for the owner on 2026-12-19) | 2026-12-19 |
| [0037](0037-browser-driver-in-a-container) | The interface checks drive a browser in a container of ours | Accepted (D-1.1-u1 taken for the owner on 2026-12-20) | 2026-12-20 |
| [0038](0038-ops-read-role) | A read role for `bi_app`, and no superuser session on it | Accepted | 2026-12-21 |
| [0039](0039-report-object) | The report object | Accepted | 2026-12-21 |
| [0040](0040-folders) | Folders | Accepted | 2026-12-22 |
| [0041](0041-content-permissions) | Content permissions and inheritance | Accepted | 2026-12-23 |
| [0042](0042-nine-slots-and-building-ahead) | Nine slots, and building ahead | Accepted (D-1.1-w1 to w5 the owner's, w6 to w10 taken for the owner on 2026-12-22) | 2026-12-22 |
| [0043](0043-admin-directory) | Read-only directory for administrators | Accepted | 2026-12-23 |
| [0050](0050-dashboard-document) | The dashboard document | Accepted, draft writes, conflicts and report deletion updated in 0075 | 2026-12-23 |
| [0051](0051-english-client) | English client text and extraction | Accepted | 2026-12-24 |
| [0053](0053-charts) | Chart types and options | Accepted | 2026-12-22 |
| [0056](0056-content-files) | Portable dashboards create private copies | Accepted | 2026-12-24 |
| [0059](0059-workbooks) | Workbooks as ordered report folders | Accepted | 2026-12-24 |
| [0073](0073-inbox) | The inbox | Accepted | 2026-12-24 |
| [0075](0075-dashboard-history) | Shared dashboard drafts and publication history | Accepted | 2026-12-24 |
| [0076](0076-provider-client-authentication) | Client authentication for DataMesh | Accepted | 2026-12-25 |
| [0077](0077-ai-provider) | One AI provider per installation | Accepted | 2026-12-26 |
| [0078](0078-daily-alerts) | Private daily report alerts on standalone PostgreSQL | Accepted | 2027-01-01 |
| [0079](0079-dashboard-deliveries) | Personal dashboard links on standalone PostgreSQL | Accepted | 2027-01-01 |
| [0080](0080-report-answers) | Private report answers in the standalone Inbox | Accepted | 2027-01-01 |
| [0081](0081-prompt-conditions) | Conditional prompts on standalone reports | Accepted | 2027-01-01 |
| [0082](0082-dashboard-reminders) | Email reminders for personal dashboard deliveries | Accepted | 2027-01-01 |
| [0083](0083-recurring-questions) | Recurring personal questions on standalone PostgreSQL | Accepted | 2027-01-02 |
| [0084](0084-dashboard-summaries) | Private summaries for scheduled dashboards | Accepted | 2027-01-02 |
| [0085](0085-dashboard-attachments) | Personal dashboard attachments | Accepted | 2027-01-02 |
| [0086](0086-dashboard-inbox-readers) | Dashboard links for named Inbox recipients | Accepted | 2027-01-02 |
| [0087](0087-openai-evaluations) | OpenAI and standalone Chat acceptance | Accepted | 2027-01-02 |

Decisions still open are listed in the [roadmap](/roadmap/#decisions-needed-before-a-phase-starts).

## Writing a new record

1. Copy the most recent file to the next number: `NNNN-short-title.md`.
2. Fill in **Context** (what forced a choice), **Decision** (what we do, in the present tense), **Consequences**
   (good and bad) and **Alternatives considered** (and why not).
3. Add it to the table above and to the sidebar in `docs/.vitepress/config.mts`.
4. Merge it in the same pull request as the change it explains.
