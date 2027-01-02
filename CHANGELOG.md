# Changelog

Release notes follow the repository tags. For upgrade steps see [Releases](docs/guide/releases.md).

## Unreleased

## 1.0.0-rc.1 — Standalone PostgreSQL candidate, 2027-01-02

Private acceptance build for Linux amd64 with local Keycloak. The bundle's `REVISION` identifies the source commit. Release approval and deployment remain pending.

### Operator checklist

- Use the [offline installer](docs/runbooks/offline-bundle.md) on a clean host. The eleven-image profile includes the optional agent and relay. Keep AI and outbound mail off during installation. The renderer, scheduled file delivery overlay and Mailpit are outside the bundle.
- Apply application migrations 0001–0046 and realm scripts 0001–0007. An installation at 0033 adds 0034–0046. These cover alerts, dashboard deliveries, scheduled answers, model review and OpenAI provider selection. Recheck the owner, recipient, provider and consent before enabling deliveries.
- Back up the application, Keycloak, settings and warehouse before upgrading. Follow the [staged restart and rollback procedure](docs/runbooks/version-upgrade.md). Restore the prior version with matching backups on separate storage. Reconcile receipts before enabling the worker or reopening HTTPS.
- For first-release testing, upgrade tagged `phase-0` content separately from the worker rollback using archived `705ecb3` images. The tag predates the worker. See the [acceptance record](docs/runbooks/standalone-v1-assessment.md).

### Standalone changes

- Review local model drafts, preview their impact, test queries and export a reviewed Git candidate.
- Schedule dashboard reminders and conditional report answers. Recheck recipient access when delivering private results.
- Select OpenAI for optional Chat and scheduled summaries. Changing providers requires fresh approval for affected AI schedules.

### Added

- Isolate [standalone HTTPS](docs/guide/network-isolation.md) on a fresh copy with separate TCP forwarders for loopback access and optional SMTP. Existing installations keep their network settings.

- Select DeepSeek Flash for standalone chat, model checks and scheduled summaries. Migration 0032 records each AI schedule’s provider. Review and save existing AI schedules again when switching providers.
- Package the optional agent and relay with `scripts/build-bundle.sh --with-ai`. The default installation keeps AI disabled. [Release builds](docs/runbooks/offline-bundle.md) require a trusted upstream identity for both Cube images.

- Document [known limitations](docs/guide/limitations.md) and their follow-ups. Preview evaluation costs and rehearse grading with offline fixtures. Route the optional development agent through a restricted HTTPS relay. Base services have outbound access by default.

- Preview suggested dashboard changes, summarize a dashboard and investigate tile changes in Chat. Administrators can export certified query candidates and configure how many rows each result shares with AI.

- Chat can use dashboard titles and current controls with permission. Add slash workflows, suggested questions, answer feedback and a history meter. Query results support SQL inspection, Explore, private reports and dashboard drafts.

- Store private chat history, validate agent configuration and record model usage. Add approval-based report tools and a streaming model adapter. The optional AI overlay now enables streaming chat for signed-in users and can send query rows to the selected provider. Review data sharing before enabling it.
- Add a dashboard chat panel, conditional guidance, spending limits, administrator usage summaries, chat retention and bulk deletion.

- Add local Semantic SQL and chart conversion tools for the future chat service. The admin AI check remains metadata-only.

- Administrators can opt into an AI connection check that suggests a question from visible model metadata. The feature is disabled by default.

- Create workbooks in Home, reorder report tabs and share them through folder permissions.
- Save private report alerts and check for thresholds, changes or unusual values on demand. Enable [daily checks](docs/runbooks/standalone.md#enable-daily-report-alerts) for an Inbox link and the size of each new match.
- Duplicate a workbook or a single report and add a workbook tab to a dashboard draft.
- Find reports and published dashboards that use a model member. Optionally link to the DataMesh catalogue.
- Import a dashboard file from the CLI as a private copy with a one-use browser approval.
- Developers and Admins can filter query history and open a slow query from Performance. Migration 0018 adds queue wait and cache information where Cube reports it.
- Admins can inspect job runs and schedules. With migration 0019 the worker tells owners about terminal failures in their inbox.
- Inbox notifications for direct shares, with unread counts and access checks when opened.
- A next-five-runs preview on Reports and an optional PostgreSQL worker with retry, recovery and operator controls. The [standalone delivery profile](docs/runbooks/standalone.md) supports daily and manual report links. Enable mail only after checking the relay and recipient.
- Operator service status reports with private health checks and queue depth. Migrations 0015–0017 add queue, schedule, job and notification storage.
- Stop waiting now requests cancellation of the caller's own Cube queue entries. Database execution may continue after removal from the queue.

- Export a dashboard and its reports as JSON and import private copies. Validate portable files offline.
- Enable the optional renderer for role-controlled dashboard, tile and report downloads in PNG and PDF. Migration 0014 records download audits.
- Install a standalone bundle offline, measure dashboard traffic and check the demo dashboard in CI with keyboard, accessibility and visual tests.

- Explore now supports calculated fields, Semantic SQL and typed parameters. Dashboards can specify a time zone.
- Optional offline documentation service, browser asset checks and lazy page loading.

- Keycloak identity: realm `cubebi` as numbered, idempotent scripts; sign-in through `cubebi-proxy` at `/auth` on 18450, admin console only on `127.0.0.1:18456`; demo users, groups and attributes (1.2.1–1.2.4).
- Sign-in and sessions: OIDC authorization-code flow with PKCE, server-side Postgres sessions, HTTP-only cookies, CSRF, idle expiry and "sign out everywhere" (1.3.1–1.3.4).
- Per-user data security: a short-lived Cube JWT per user carrying groups and attributes; access policies and masking on the sample model; API scopes per role; admin "view as" (own data only); identity provider as settings (1.4.1, 1.4.2, 1.4.5, 1.4.6, 1.4.8).
- Built-in roles Admin, Developer, Explorer and Viewer with a permission matrix; read-only admin directory linking to Keycloak (1.5.1, 1.5.2).
- Content model: reports as the central object, folders, content permissions (view/edit/full, inherited from folders), share dialog, "shared with me" (1.6.1–1.6.4).
- Audit trail: append-only `audit_log`, admin search page, user names in the query log, Keycloak admin events on (1.7.1–1.7.3).
- Engineering baseline: separate `platform/` TypeScript service, Caddy proxy as single entry, versioned migrations run by a one-shot container, unit/API/UI test harnesses and CI (1.1.1–1.1.5, 1.1.10).
- Dashboard work (Phase 2): UI foundations, v1 dashboard format with draft/published versions and restore, grid builder, filter/time/field controls, presets, URL state, cross-filtering and highlighting, drill-down/drill-through and value menu, new chart types and pivot/conditional tables, Top N and period comparisons, auto-refresh and presentation mode (2.0–2.7.2, 2.10).
- Documentation: architecture and semantic-model guides, security page, developer guide and HTTP API reference, roadmap tree/progress pages, Apache-2.0 licence (1.8.4–1.8.8, 1.8.12, 1.8.13).

### Changed

- Move Cube from v1.8.35 (`00e19f87245d`) to v1.8.36 (`a6163d16186d`) in `cube/Dockerfile` and Cube Store from v1.8.35 (`d8ace7adce38`) to v1.8.36 (`0a66090be248`) in `docker-compose.yml`. This is the first pair with signed upstream provenance. Use the [bundle verification procedure](docs/runbooks/offline-bundle.md#verify-cube-images-before-a-release-build). The patch changes SQL streaming and removes the old Cube CLI. CubeBI keeps the SQL protocol closed and its existing access policies. Rehearse the upgrade from `06bc28a` on an isolated copy and check the access matrix. Before any deployment, preserve matching backups. Roll back both pins together and restore matching data if storage is incompatible.

- Build the standalone revenue summary in one table to avoid partial totals while individual months refresh. Check complete coverage on a disposable copy before enabling alerts.
- Keep manual delivery outcomes tied to the accepted request. Preserve filter values, saved report settings and unsaved dashboard notes. Keep compact charts and their labels inside the printable area. Parameterized SQL reports explain why print and rendered downloads are unavailable.
- Validate offline view downloads, show affected public certified queries and draft dependencies in impact checks, and show gaps in retained history. The [standalone acceptance record](docs/runbooks/standalone-acceptance.md) lists the tested scope and remaining release checks.

- Saved charts became reports: `charts` renamed to `reports`, `dashboard_items.chart_id` to `report_id` (1.6.1).
- Cube configuration and model are built into the `cubebi-cube` image at deploy time, not mounted from the working tree (1.2.5).
- The `platform/` service replaced the web server; `cubebi-proxy` now serves the UI, API and Keycloak sign-in on one origin (1.1.4, 1.1.5).

### Removed

- The shared Cube SQL login and published SQL API port 18454 (reserved, unused); `cubesql` remains available per user through the REST API (1.4.10). Personal access tokens were retired (1.4.3, 1.4.4).

### Upgrading

- The standalone upgrade from `phase-0` uses application migrations 0001–0034 and Keycloak realm scripts 0001–0007. Rehearse [saved content and worker rollback](docs/runbooks/standalone-v1-assessment.md#first-release-recovery-baseline) separately.
- Migration 0034 adds daily alert state and Inbox pointers. Stop the worker before upgrading. The optional alerts overlay gives it the Cube signing secret. Review schedules before restarting.
- Migration 0033 carries the acceptance time across delivery handoff. For standalone HTTPS, [stop the worker and entry](docs/runbooks/version-upgrade.md#stage-the-isolated-restart) before backup or rollback. Retain receipts outside the restored databases. Reconcile every request before dispatch. Returning across the migration requires matching database backups, images and configuration.

- Back up the application database, Keycloak, configuration and warehouse before upgrading. Review new environment settings and reserve port 18456 for the Keycloak admin console.
- Migrations 0002–0013 add sessions, audit history, report and dashboard changes, folders and permissions. Check grants on existing content after migration 0009. Migration 0013 records the initial publication of existing dashboards.
- Keep the old commit and a matching backup together. An earlier build may refuse a newer database.

## [phase-0] — 2026-12-02

Initial release notes for the `phase-0` tag: a working single-user BI tool on Cube Core (Phase 0, M0 Foundations, complete 2026-12-02).

### Added

- Document [known limitations](docs/guide/limitations.md) and their follow-ups. Preview evaluation costs and rehearse grading with offline fixtures. Route the optional development agent through a restricted HTTPS relay. Base services still have outbound access.

- Compose stack: Postgres (warehouse + `bi_app`), Cube, Cube Store and web app, isolated under the `cubebi-` prefix on `10.246.10.0/24` (0.1.1–0.1.4).
- Sample retail warehouse seeded reproducibly from an anchor date (0.1.3, 0.7.6).
- Semantic layer: cubes `line_items`, `orders`, `customers`, `products`, public views `sales` and `orders_overview`, and the `revenue_by_day` pre-aggregation (0.2.1–0.2.3).
- Web app v0: server-side Cube proxy with signed tokens, Explore query builder, eight chart types, saved charts, dashboards, data-model page and demo seed (0.3.1–0.3.5).
- Separate refresh worker, Cube SQL API on `127.0.0.1:18454`, query log into `bi_app.query_log`, and proxied Core endpoints (0.6.1–0.6.5).
- Repository, VitePress docs site and Cloudflare Pages deploy, Cube Cloud vs Core research (337 pages), platform design and ADRs, build log, runbooks, pinned images, `scripts/verify.sh` and rebuild rehearsal (0.4.1–0.5.2, 0.7.1–0.7.12).

### Security

- Removed a custom `checkAuth` that disabled JWT signature checks; the Cube API rejects missing, malformed and wrongly signed tokens (0.6.6).

### Compatibility

- Single-user only: no login. The SQL API used one shared user (removed in Unreleased, 1.4.10). Cube Core v1.8.35, PostgreSQL 16.
