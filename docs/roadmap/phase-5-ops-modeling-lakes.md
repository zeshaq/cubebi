# Phase 5: Operations, model workflow and data lakes

**Milestone M5: Operable and extensible · Status: In progress · Rough effort: 6–9 weeks**

Four tracks. **5A** lets an operator see what is slow and why. **5B** gives model changes a branch,
a review and a safe path to production. **5C** connects lakehouse data sources. **5D** integrates CubeBI with DataMesh.

[Standalone Phase 5B](standalone#phase-5b-model-editing) covers the two shipped local views through [reviewed Git candidates](/guide/semantic-model#review-and-publish-a-model-change). The shared tasks below also cover the hosted repository, per-session branch switching and production deployment.

The [status collector](/runbooks/service-status) checks the configured TLS origin and enabled overlays (R14).
[Performance](/guide/query-performance) distinguishes expired history from retained buckets with zero recorded traffic (R15).

**Depends on:** 5A needs only Phase 0. 5B and 5C need Phase 1. 5D builds on epic 1.4 and the accepted DataMesh interfaces. **Research:**
[06 Monitoring](/cloud-vs-core/findings/06-admin-ai-ops), [04 Pre-aggregations](/cloud-vs-core/findings/04-preaggs-recipes),
[03 Model tooling](/cloud-vs-core/findings/03-data-modeling), [05 Data sources](/cloud-vs-core/findings/05-connect-deploy).

## Track 5A: Operations console (2–3 weeks)

### 5.1 Query history and performance

| ID | Task | Size | Depends on | Status |
|---|---|---|---|---|
| 5.1.1 | Enrich the query log: queue wait time, cache hit, pre-aggregation used (including for SQL API queries, by joining Cube's lower-level events) | M | | ✅ |
| 5.1.2 | Query history page: filter by user, status, API, duration, time; detail view with redacted query metadata, a SQL placeholder and sanitized error information | M | 5.1.1 | ✅ |
| 5.1.3 | Performance page: p50/p95 duration, slowest queries, share served from pre-aggregations, errors over time | M | 5.1.1 | ✅ |
| 5.1.4 | Usage analytics as cubes over our own tables (query log, audit log, AI usage), shown in a built-in dashboard | M | 5.1.1 | ✅ |
| 5.1.5 | Retention and redaction: configurable retention, partitioned table, filter values stripped from stored SQL | M | 5.1.1 | ✅ |

### 5.2 Pre-aggregation console

| ID | Task | Size | Depends on | Status |
|---|---|---|---|---|
| 5.2.1 | Enable Core's system endpoints (`CUBEJS_PLAYGROUND_AUTH_SECRET`) behind the platform only; add a `verify.sh` check that they are not reachable directly **Dropped 2026-12-08 (O13: CubeBI runs on DataMesh).** | S | | ☐ |
| 5.2.2 | Console: pre-aggregations, partitions, last build, size, preview; build and cancel **Dropped 2026-12-08 (O13: CubeBI runs on DataMesh).** | M | 5.2.1 | ☐ |
| 5.2.3 | Build history and failures from the refresh worker's events **Dropped 2026-12-08 (O13: CubeBI runs on DataMesh).** | S | 5.1.1 | ☐ |
| 5.2.4 | "Why wasn't a pre-aggregation used?" helper for a query **Dropped 2026-12-08 (O13: CubeBI runs on DataMesh).** | M | 5.2.2 | ☐ |
| 5.2.5 | Readiness after a fresh start: the app does not report ready, and tells the user why, until every pre-aggregation partition has been built. Monthly partitions previously allowed partial totals. Standalone uses one full rollup and checks the first successful total (R01). **Dropped 2026-12-08 (O13: CubeBI runs on DataMesh).** | M | 5.2.1 | ☐ |

### 5.3 Health

| ID | Task | Size | Depends on | Status |
|---|---|---|---|---|
| 5.3.1 | Status page for every service (`/readyz`, `/livez`, database, Cube Store, queue depth) | S | | ✅ |
| 5.3.2 | [Standalone service health notices](/runbooks/service-status#email-changes-to-an-administrator) through the Phase 4 mail worker | S | 5.3.1, 4.3.1 | ✅ |

## Track 5B: Model workflow (2–3 weeks)

### 5.4 Model in its own repository with branches

| ID | Task | Size | Depends on | Status |
|---|---|---|---|---|
| 5.4.1 | `cubebi-gitea` with the model and `agents/` folder as a repository; the platform reads from it **Reworked 2026-12-08 (O12):** governed measures are defined in DataMesh; CubeBI's editor proposes them through DataMesh's API as the person, and a measure keeper publishes them there. CubeBI's own repository holds only its ungoverned model. | M | 1.2.1 | ☐ |
| 5.4.2 | `repositoryFactory` and `schemaVersion` so Cube serves the production branch, and a chosen branch for a developer's session (`contextToAppId`), without restarts | L | 5.4.1, 1.4.1 | ☐ |
| 5.4.3 | Separate pre-aggregation schema per branch so development builds never overwrite production | S | 5.4.2 | ☐ |

### 5.5 Editing and review

| ID | Task | Size | Depends on | Status |
|---|---|---|---|---|
| 5.5.1 | In-app model editor: file tree, YAML editor, compile and show errors, try a query on the branch **Reworked 2026-12-08 (O12):** governed measures are defined in DataMesh; CubeBI's editor proposes them through DataMesh's API as the person, and a measure keeper publishes them there. CubeBI's own repository holds only its ungoverned model. The [standalone query preview](/guide/semantic-model#try-a-query-before-saving) tries renamed fields and date intervals against the running view. Operators can [compile a downloaded draft](/guide/semantic-model#compile-a-downloaded-view) on a disposable copy. The editor [locates validation errors](/guide/semantic-model#find-a-validation-error) in the submitted YAML. In-app branch compilation is still open. | L | 5.4.2 | ☐ |
| 5.5.2 | Commit, open a merge request, merge to production and record changes. Standalone admins can [compare and restore earlier drafts](/guide/semantic-model#review-earlier-drafts) and [review concurrent edits](/guide/semantic-model#resolve-a-save-conflict). Each new draft save records the actor, view and revision in the audit log. Admins can [download a single-view Git patch](/guide/semantic-model#download-a-git-patch) for a review branch. Standalone review records approval and publication in the audit log. The [operator command](/guide/semantic-model#review-and-publish-a-model-change) creates a local branch. Remote merges and production changes remain separate. | M | 5.5.1 | ☐ |
| 5.5.3 | Model checks on every merge request: compile, certified queries still run, evals (manual). The [standalone API suite](/guide/semantic-model#review-a-downloaded-view) checks shipped query results against PostgreSQL for each access scope. CI also [compiles Sales and Orders drafts](/reference/testing#check-a-downloaded-model-view) and checks renamed fields across all seven sample identities. On a pull request, CI also compiles the actual changed standalone views against the test merge’s first parent. Provider evaluations remain manual. | M | 5.5.2, 3.5.3 | ☐ |
| 5.5.4 | Content validator: list reports, dashboards, alerts and certified queries that a change would break. The [standalone preview](/guide/semantic-model#check-certified-queries) names affected public certified examples and their removed members. [Semantic SQL](/guide/semantic-model#review-semantic-sql) includes field hints and linked dashboard tiles. The [offline check](/guide/semantic-model#check-local-certified-queries) covers names in local and restricted examples. The [content preview](/guide/semantic-model#review-affected-content) traces calculated fields and Top N settings and separates unconfirmed JSON references. Approval and publication check every page for confirmed matches, including saved alert measures and published widgets missing from the link index. Review SQL, unsupported examples and formula results by hand. | M | 5.5.2 | ☐ |
| 5.5.5 | Catalogue and lineage page from `/v1/meta?extended`: members, their SQL, joins, where they are used **Reworked 2026-12-08 (O10):** CubeBI's own layer only (measures, views, where used); tables and lineage link to DataMesh's catalogue. | M | | ✅ |

## Track 5C: Data-lake integrations (2–3 weeks for the first engine)

Each integration lives in `integrations/<name>/` with its own README, Compose overlay and tests, and follows the
isolation rules: its own `cubebi-` containers, no dependence on other stacks on the host.

### 5.6 Foundations for more than one source

| ID | Task | Size | Depends on | Status |
|---|---|---|---|---|
| 5.6.1 | Decide O4 (first engines) and record the ADR **Dropped 2026-12-08 (O14: CubeBI runs on DataMesh).** | S | | ☐ |
| 5.6.2 | Multiple data sources in Cube (`CUBEJS_DATASOURCES`, per-source settings, `data_source` on cubes); the sample warehouse stays the default **Dropped 2026-12-08 (O14: CubeBI runs on DataMesh).** | M | | ☐ |
| 5.6.3 | Connection settings stored encrypted in the platform, with a test-connection action and a `driverFactory` that reads them **Dropped 2026-12-08 (O14: CubeBI runs on DataMesh).** | M | 5.6.2, 1.5.1 | ☐ |

### 5.7 First lakehouse

| ID | Task | Size | Depends on | Status |
|---|---|---|---|---|
| 5.7.1 | Isolated test lakehouse in the stack: `cubebi-minio` plus sample Iceberg or Parquet tables generated from the sample warehouse **Dropped 2026-12-08 (O14: CubeBI runs on DataMesh).** | M | 5.6.1 | ☐ |
| 5.7.2 | Query engine for it (default: `cubebi-trino` with an Iceberg catalogue) and the Cube driver configuration **Dropped 2026-12-08 (O14: CubeBI runs on DataMesh).** | M | 5.7.1, 5.6.2 | ☐ |
| 5.7.3 | Cubes and a view over the lake tables; the same dashboards work against it **Dropped 2026-12-08 (O14: CubeBI runs on DataMesh).** | M | 5.7.2 | ☐ |
| 5.7.4 | Pre-aggregations for lake sources: partitioned rollups, export bucket where the engine supports it, `rollup_join` across the lake and Postgres **Dropped 2026-12-08 (O14: CubeBI runs on DataMesh).** | M | 5.7.3 | ☐ |
| 5.7.5 | Guide: connecting your own lakehouse (network, credentials, catalogue, performance) **Dropped 2026-12-08 (O14: CubeBI runs on DataMesh).** | S | 5.7.4 | ☐ |

### 5.8 Further engines (each optional)

| ID | Task | Size | Depends on | Status |
|---|---|---|---|---|
| 5.8.1 | DuckDB over Parquet/Iceberg on object storage (no separate engine to run) **Dropped 2026-12-08 (O14: CubeBI runs on DataMesh).** | M | 5.6.2 | ☐ |
| 5.8.2 | JDBC-based sources: a `-jdk` Cube image variant, pinned, for Databricks and others **Dropped 2026-12-08 (O14: CubeBI runs on DataMesh).** | M | 5.6.2 | ☐ |
| 5.8.3 | dbt: custom Cube image with `cube_dbt`; generate cubes from a dbt manifest **Dropped 2026-12-08 (O14: CubeBI runs on DataMesh).** | M | 5.6.2 | ☐ |

### 5.9 Documentation and close-out

| ID | Task | Size | Depends on | Status |
|---|---|---|---|---|
| 5.9.1 | Operator guide (console, retention, health); modeler guide (branches, review); integration guides | M | all | ☐ |
| 5.9.2 | `scripts/verify.sh` extended per track; build-log entry and ADRs; tick this page | S | all | ☐ |

## Track 5D: CubeBI on DataMesh

CubeBI's live install runs as an application package that DataMesh starts and runs (O20, O21): CubeBI's front, its
platform, its own database and a migration step, built by DataMesh from a CubeBI commit it pins. People sign in
through DataMesh's identity provider; governed measures come only through DataMesh's measures service, as the person,
with no cache. CubeBI's own Keycloak, Cube and sample data stay in its development stack. A release goes live after
DataMesh's acceptance run of that commit. Integration work can proceed independently of Phases 2 to 4.

### 5.10 CubeBI on DataMesh

The owner confirmed acceptance of **DataMesh 19c** on 2026-12-25. CubeBI still needs production review (5.10.6) and a recorded lab acceptance run for the release commit (5.10.5).

| ID | Task | Size | Depends on | Status |
|---|---|---|---|---|
| 5.10.1 | HTTPS front: `cubebi-proxy` serves HTTPS with a certificate and key given as settings, and accepts only its configured host and port (part of 6.1.5) | M | 1.4.8 | ✅ |
| 5.10.2 | Stand-ins for DataMesh's interfaces in CubeBI's CI: an identity provider with DataMesh's sign-in behaviour, and a measures-service stand-in with its token and query-shape rules. Exercise concurrent dashboard reads and throttling against the accepted service limits. | M | 1.4.8 | ✅ |
| 5.10.3 | Governed measures through DataMesh's measures service, asked as the person with a token for that service alone, fresh for every call; no cache; features that need CubeBI's own SQL are off for governed data (was 1.4.9). Carried from plan 1.4 package 8 (task 1.4.6, O18): a request to governed data is refused while the session holds a "view as" context, and never carries one. Bound concurrent reads per person, cancel obsolete queries and respect server backoff on limited retries of safe reads. Never retry access refusals. | L | 1.4.1, 1.4.8, 5.10.2 | ✅ |
| 5.10.4 | Releases for DataMesh: build steps and lock files a build at a pinned commit can follow, the list of what the build downloads (for the owner's approval), the package's settings and secrets by name, and a read-only check command CubeBI ships in each release. From epics 4.1 and 4.2 on, the release also names the worker (the platform's image, another command, no port) and the renderer (its image, no network, the limits of plan 4.1), the browser image the renderer is built on, by digest, in the list of downloads, and the small in-memory volumes through which the renderer talks to the platform and the worker, which must therefore run on the same host. Carried from 1.4.8's review (G1, 2026-12-19): the proxy removes only cookies named `cubebi_…` on the way to CubeBI's own Keycloak, so a package that keeps that Keycloak in the stack and sets another `CUBEBI_COOKIE_PREFIX` must make the proxy's rule follow the prefix, or leave that Keycloak out | M | 5.10.1 | ✅ |
| 5.10.5 | The live switch: DataMesh's acceptance run of a CubeBI release on its lab, its report filed, and the release taken live by DataMesh, only once Phase 1 is complete (O22). Reconcile identity-provider changes: stored ownership and user grants use subjects without issuer; prevent collisions from inheriting existing access and handle orphaned subjects before the live switch (1.6.3). | S | 5.10.3, 5.10.4, Phase 1, 5.10.6 | ☐ |
| 5.10.6 | Before production: restore the comprehensive review and release verification procedure, independently review the production candidate and data-access guarantees, run full rebuild/upgrade/restore and CI checks, address material findings, and complete the deferred hardening evidence (owner decision 2026-12-23). Verify the four dashboard release blockers (6.7.1–6.7.4) on the candidate. | M | 5.10.3, 5.10.4 | ☐ |

The [HTTPS front](/guide/security#https-front) is opt-in. The offline tests in `tests/datamesh/` exercise
sign-in, token exchange, separate users, concurrent loads, throttling and cancellation. The fixtures passed against
synthetic limits and the accepted 19c settings. Deployment values stay private. The
[release runbook](/runbooks/datamesh-release) covers the product declaration, pinned inventory, build,
settings and read-only checks. The governed platform uses external sign-in and measures without local Cube or Keycloak.

The [5.10.6 review record](/history/datamesh-review) tracks the code candidate, independent
review, local checks and remaining deployment evidence. The [load procedure](/runbooks/datamesh-release#record-the-governed-load-run)
requires an approved DataMesh lab. For 5.10.6, include the [dashboard regression checks](/roadmap/phase-6-hardening-packaging#_6-7-dashboard-hardening)
and a sustained multi-user run against the governed service. The local demo load test does not establish DataMesh capacity.

## Exit criteria

1. **5A:** from the console alone, an operator can find the slowest query of the day, see its SQL and whether a
   pre-aggregation served it, and rebuild a pre-aggregation partition.
2. **5B:** a model change goes branch → checks → review → production without restarting Cube, and the validator
   lists the content it would break before it merges.
3. **5C:** a view backed by the lakehouse answers through the same APIs and dashboards, is accelerated by a
   pre-aggregation, and obeys the same access policies.
4. The query log keeps no more than the configured retention and stores no filter values.
5. **5D:** on DataMesh, a person sees only the governed measures DataMesh allows them, proven by DataMesh's acceptance
   run of a CubeBI release, whose report is filed in this repository.

## Out of scope for this phase

A visual (diagram) modeler, an access-policy viewer, syncs to Snowflake Semantic Views or Databricks Metric Views,
per-user OAuth to data sources. See the [backlog](backlog).

## Change log

- 2026-12-02: Page created.
- 2026-12-02: Added task 5.2.5 (readiness after a fresh start) with the owner's agreement: when asked how to
  proceed after the rehearsal failed, the owner chose the option that included adding this task. Found by the
  rebuild rehearsal: for about ten
  seconds after first start, queries were answered from a pre-aggregation with only some partitions built.
- 2026-12-08: Scope cut on the owner's word after O10 ("cubebi will always run on Datamesh") and O11–O15 (defaults): track 5C (5.6–5.8) and the pre-aggregation console (5.2) dropped; 5.5.5 reworked; track 5B reworked: the model editor proposes governed measures to DataMesh, which computes them in one place. Tasks are marked, not deleted, so the record stays.
- 2026-12-12: Track 5D (epic 5.10, CubeBI on DataMesh) added on the owner's word (O20, O21).
- 2026-12-14: 5.10.5 waits for Phase 1 to be complete, on the owner's word (O22, "option B").
- 2026-12-22: O20 widened by two parts, decided by the orchestrator under the owner's standing approval and reported to the owner (plan 4.1, decision 8): from epics 4.1 and 4.2 on, the live CubeBI also has a **worker** (the platform's image with another command) and a **renderer** (an image of its own, without any network). They run CubeBI's own jobs only: its schedules, alerts, deliveries and downloads. Everything else in O20, and O14, stays as decided. Task 5.10.4 names both parts. Nothing changes on the live install before a release that holds them has passed the acceptance run.

- 2026-12-23: Added 5.10.6 as a prerequisite of the DataMesh live switch after the owner approved a lightweight development workflow. The full production verification is deferred to that checkpoint.
- 2026-12-25: Recorded DataMesh 19c acceptance and added dashboard coverage to 5.10.2, 5.10.3 and 5.10.6.
- 2026-12-25: Completed the 19c fixtures and release handoff (5.10.2, 5.10.4). Live compatibility and capacity remain subject to lab acceptance.
- 2026-12-26: Implemented 5.10.3 with sealed credentials, per-call exchange, grouped loads, cancellation, bounded queues and refusal tests. The simulator verifies the HTTP path. Live service capacity and compatibility remain for 5.10.6 and lab acceptance.
- 2026-12-26: Admin Usage (5.1.4) aggregates daily activity with PostgreSQL GROUP BY CUBE inside the platform. Cube Core gains no access to private app tables. Query history (5.1.5) now has bounded retention and redaction.
- 2027-01-01 · Added paging through affected content and a separate list of public certified examples and missing members to validation and save for 5.5.4. The offline test detects a stale index and also checks eligible restricted examples.
- 2027-01-01 · For 5.5.3 the core API suite ran both shipped examples against the sample Cube and compared scoped results with PostgreSQL. All 388 access checks passed on the rehearsal copy.
- 2027-01-01 · For 5.5.1, an administrator can validate an unsaved draft and [try its field names](/guide/semantic-model#try-a-query-before-saving) in a ten-row preview. The current Cube view supplies the data.
- 2027-01-01 · For 5.5.4, [affected content](/guide/semantic-model#review-affected-content) shows matched fields and active delivery counts with links to review the relevant report or dashboard. Validation does not disclose individual subscriptions. SQL still needs manual review.
- 2027-01-02 · For 5.5.1 and 5.5.3, the editor gives an operator a command after download. It compiles the draft, queries renamed fields and checks certified results, country access and cost masking on a fresh synthetic warehouse.
- 2027-01-02 · For 5.5.4 the model editor links affected dashboards to SQL reports in published tiles and nested drafts. Field hints cover simple single-view queries. Complex statements still require review.
- 2027-01-02 · For 5.5.2, added shared revision history and line comparisons for the two standalone views. An older revision can be loaded as unsaved text. [Audit log](/guide/audit-log#model-draft-saves) records each new save in the same transaction.
- 2027-01-02 · For 5.5.4, added an offline check of local certified queries against a downloaded draft. Audience-restricted examples are included without sending their names or conditions to the editor.
- 2027-01-02 · For 5.5.4, distinguish field references from literal text in saved JSON. Report rows identify formulas and Top N settings that need attention. Linked dashboards and alerts inherit confirmed and unconfirmed matches.
- 2027-01-02 · For 5.5.1, admins can jump from a validation message to the problem in their draft. A failed save preserves the editor text and the existing revision.
- 2027-01-02 · For 5.5.2, saved revisions can be downloaded as a Git patch for the selected standalone view. A new validation checks the saved bytes and bundled original. Unchanged views produce no patch.
- 2027-01-02 · For 5.5.1, the model preview groups dates by day, week, month, quarter or year. Renamed fields use the current view and the reader’s existing access.
- 2027-01-02 · For 5.5.2, resolve a competing save from the editor. The admin compares both sets of edits and explicitly saves against the newer revision.

- 2027-01-02 · [Standalone model editing](standalone#phase-5b-model-editing) now covers patch compilation, review by a second administrator, audited candidate publication, local Git branch creation and pull request checks on the changed model. Shared hosted branches and production work remain separate.
