# Phase 0: Foundations

**Milestone M0 · Status: ✅ Complete (2026-12-02)**

A working single-user BI tool on Cube Core, kept apart from everything else on the host, with the repository,
docs site, research and plan that the rest of the project builds on. The story of how each piece was built,
including the mistakes, is in the [build log](/history/build-log).

## Epics and tasks

### 0.1 Stack and isolation

| ID | Task | Status | Where |
|---|---|---|---|
| 0.1.1 | Survey the host; reserve names, subnet and ports ([ADR 0002](/decisions/0002-isolation-on-shared-host)) | ✅ | initial commit |
| 0.1.2 | Compose stack: Postgres, Cube, Cube Store, web | ✅ | initial commit |
| 0.1.3 | Sample retail warehouse seeded on first start | ✅ | initial commit |
| 0.1.4 | Secrets generated into `.env`; `.env.example` documents each key | ✅ | initial commit |

### 0.2 Semantic layer

| ID | Task | Status | Where |
|---|---|---|---|
| 0.2.1 | Cubes: `line_items`, `orders`, `customers`, `products` with joins | ✅ | initial commit |
| 0.2.2 | Public views: `sales`, `orders_overview`; cubes private ([ADR 0006](/decisions/0006-views-as-public-surface)) | ✅ | initial commit |
| 0.2.3 | Pre-aggregation `revenue_by_day` in Cube Store | ✅ | initial commit |

### 0.3 Web app v0

| ID | Task | Status | Where |
|---|---|---|---|
| 0.3.1 | Server: Cube proxy with server-signed tokens, REST API for charts and dashboards ([ADR 0004](/decisions/0004-server-side-cube-proxy)) | ✅ | initial commit |
| 0.3.2 | Explore: query builder with filters, time grouping, sort, generated SQL | ✅ | initial commit |
| 0.3.3 | Charts: 8 types on ECharts with a validated palette, light and dark ([ADR 0005](/decisions/0005-web-stack)) | ✅ | initial commit |
| 0.3.4 | Saved charts; dashboards with half/full tiles and a date-range override | ✅ | initial commit |
| 0.3.5 | Data model page; demo dashboard seed script | ✅ | initial commit |

### 0.4 Repository and docs site

| ID | Task | Status | Where |
|---|---|---|---|
| 0.4.1 | Private GitHub monorepo `zeshaq/cubebi` ([ADR 0007](/decisions/0007-monorepo-layout)) | ✅ | initial commit |
| 0.4.2 | VitePress docs site in `docs/` | ✅ | `fb5fc45` |
| 0.4.3 | Auto-deploy to Cloudflare Pages from GitHub Actions with a Pages-only token ([ADR 0008](/decisions/0008-docs-site-and-deploys)) | ✅ | `fb5fc45` |

### 0.5 Research and design

| ID | Task | Status | Where |
|---|---|---|---|
| 0.5.1 | Cross-reference all 337 Cube docs pages against Core v1.8.35 ([method](/cloud-vs-core/method/)) | ✅ | initial commit |
| 0.5.2 | Platform design with decisions D1–D5 | ✅ | `802c545` |

### 0.6 Core foundations

| ID | Task | Status | Where |
|---|---|---|---|
| 0.6.1 | Separate refresh worker container ([ADR 0013](/decisions/0013-refresh-worker-and-sql-api)) | ✅ | PR #1 |
| 0.6.2 | Cube SQL API on `127.0.0.1:18454` (one shared user for now) | ✅ | PR #1 |
| 0.6.3 | `contextToGroups` so group-based access policies can match | ✅ | PR #1 |
| 0.6.4 | Query log from Cube's logger hook into `bi_app.query_log` ([ADR 0012](/decisions/0012-query-log-via-logger-hook)) | ✅ | PR #1 |
| 0.6.5 | Proxy the Core endpoints the next phases need (`cubesql`, `convert-query`, `sql-filters`, `running-query`) | ✅ | PR #1 |
| 0.6.6 | **Security fix:** remove the custom `checkAuth` that disabled JWT signature checks | ✅ | PR #1 |

### 0.7 Project records and reproducibility

| ID | Task | Status | Where |
|---|---|---|---|
| 0.7.1 | This roadmap | ✅ | PR #2 |
| 0.7.2 | Decision records (ADRs) for every choice made so far | ✅ | PR #2 |
| 0.7.3 | Build log of how Phase 0 was built | ✅ | PR #2 |
| 0.7.4 | Runbooks: rebuild from scratch, backup and restore | ✅ | PR #2 |
| 0.7.5 | Images pinned by digest; bill of materials ([ADR 0014](/decisions/0014-reproducible-builds)) | ✅ | PR #2 |
| 0.7.6 | Sample data reproducible from an anchor date (`SEED_ANCHOR_DATE`) | ✅ | PR #2 |
| 0.7.7 | `scripts/verify.sh`: automated checks of a running stack (31 at first; 38 after the G3 fixes) | ✅ | PR #2 |
| 0.7.8 | `scripts/init-env.sh` and `scripts/rehearse-rebuild.sh`: a full rebuild from committed files, proven on a temporary copy | ✅ | PR #2 |
| 0.7.9 | `scripts/fetch-cube-docs.sh` to recreate the research source snapshot | ✅ | PR #2 |
| 0.7.10 | `CLAUDE.md` and [How we work](/guide/workflow) | ✅ | PR #2 |
| 0.7.11 | Independent review gates G1–G4 and the reviewer definition in `.claude/agents/` ([ADR 0016](/decisions/0016-independent-review-gates)) | ✅ | PR #2 |
| 0.7.12 | Operating model: orchestrator, Opus builders, Fable reviewer; builder definition and guard scripts ([operating model](/design/operating-model), [ADR 0017](/decisions/0017-orchestrator-builder-reviewer)) | ✅ | PR #2 |

### 0.8 Phase review

| ID | Task | Status | Where |
|---|---|---|---|
| 0.8.1 | Gate G3, first pass: independent review of the whole phase (`docs/history/reviews/2026-12-02-g3-phase-0.md`). Verdict: changes required (3 blockers, 7 should-fix) | ✅ | PR #2 |
| 0.8.2 | Fix all ten findings (B1–B3, S1–S7), with new `verify.sh` checks where behaviour changed ([build log](/history/build-log)) | ✅ | PR #2 |
| 0.8.3 | Gate G3, confirming second pass: the reviewer checks that the blockers are closed. All ten findings confirmed closed on 2026-12-02 (`docs/history/reviews/2026-12-02-g3-confirm-g1-adoption-pass-1.md`, part A) | ✅ | PR #3 |
| 0.8.4 | Fix the one new problem that pass found (N1): a caller could keep a successful query out of the query log by reusing a request id. The proxy now mints every request id and appends the caller's as a suffix | ✅ | PR #3 |

## Exit criteria

| Criterion | Evidence |
|---|---|
| Telemetry is off, and no outbound connection was observed. Not enforced by network policy until task 3.1.2 | `scripts/verify.sh`, Isolation section: telemetry settings, and a snapshot of established TCP connections from each container. DNS, UDP and short-lived connections are not seen |
| The Cube API rejects missing, malformed and wrongly signed tokens | `scripts/verify.sh`, Access controls section |
| The SQL API works and rejects bad credentials | `scripts/verify.sh`, SQL API section |
| Every query lands in the query log, once | `scripts/verify.sh`, Query log section: a successful query, plus a failing REST query, a failing SQL statement and a request Cube reports twice, each recorded exactly once as an error |
| A rebuild reproduces the original dataset exactly | Fingerprint check in `scripts/verify.sh`, which fails on a mismatch when the rehearsal seeds with the reference anchor (`CUBEBI_EXPECT_REFERENCE=1`); method in the [rebuild runbook](/runbooks/rebuild) |
| The repository alone rebuilds a working stack | `scripts/rehearse-rebuild.sh` passed on 2026-12-02 after the G3 review fixes (38 of 38 checks, dataset identical to the reference), and removed its copy completely |

## Known gaps carried into later phases

| Gap | Goes to |
|---|---|
| No automated test suite and no CI for code (only the docs deploy) | 1.1.3 |
| Schema changes run from the web server at startup, not from versioned migrations | 1.1.2 |
| No login; the app trusts anyone who can reach it | 1.3 |
| The SQL API has one shared user | 1.4.10 (the SQL protocol closed; 1.4.3 retired) |
| Query-log entries from the SQL API never show pre-aggregation use (Cube omits the field) | 5.1.1 |
| The query log grows without limit and stores generated SQL unredacted | 5.1.5 |
| Whenever the pre-aggregation is built from nothing (after the first start, and whenever the Cube Store volume is recreated), queries return partial totals with no error until the build completes (well under a minute on the sample data). `scripts/verify.sh` waits for the build to complete; the app itself does not yet | 5.2.5 |
| Server and client are plain JavaScript | 1.1.4 |
| Outbound traffic is observed, not enforced: `cubebi-net` is an ordinary bridge network | 3.1.2 |
| Closed in 1.8.2. The access checks exercise `contextToGroups` with finance, all-countries and malformed groups. | 1.4.2, 1.8.2 |
| The palette validator used for 0.3.3 is not in the repository, so the palette cannot be re-checked from it | 2.6.7 |
| The G3 review did not look at the running UI or review `styles.css` | First G1 or G2 review of a UI change in Phase 1 (epic 1.3) |
| The G3 review did not re-run backup and restore | 6.2.2 |
| "Never push straight to `main`" and "CI is green" (merge conditions under the owner's standing instruction) are not enforced technically until branch protection for `main` and the `phase-*` tags is turned on, a setting for the owner. CI is the docs deploy only until code CI arrives | Owner (branch protection); 1.1.3 (code CI) |
| The G3 review did not exercise the docs CI workflow or the GitHub and Cloudflare settings | The docs deploy when PR #2 is merged (step 10 of the [loop for one work package](/guide/workflow#the-loop-for-one-work-package)); code CI arrives with 1.1.3 |

## Change log

- 2026-12-02: Gate G3 first pass returned "changes required". Added task 0.7.11 and epic 0.8; reworded the
  outbound-traffic and query-log exit criteria to match their evidence; added the review's unfixed notes to the
  known gaps.
- 2026-12-02: Added task 0.7.12. The project adopted the [operating model](/design/operating-model)
  (orchestrator, Opus builders, Fable reviewer, gate P and tiered G1; [ADR 0017](/decisions/0017-orchestrator-builder-reviewer)),
  with the builder definition and the two guard scripts. Links to filed review reports became repository paths,
  because those reports are no longer published.
- 2026-12-02: Operating model revision 4, within task 0.7.12: the owner's standing instruction lets the
  orchestrator merge pull requests and tag phases once every gate has passed (ADR 0017, rule change 10), and the
  fingerprint now treats other projects' containers and volumes that changed as a warning with their names, for
  both roles.
- 2026-12-02: Gate G3 confirming pass (combined with the G1 review of the operating-model adoption): all ten
  Phase 0 findings confirmed closed, so task 0.8.3 is done and the phase status no longer carries a pending pass.
  Added task 0.8.4 for the one new problem the pass found (N1, request ids in the query log), fixed in pull request #3
  (pull requests #1 and #2 were merged before it, on the owner's word; see the build log). Added the
  branch-protection gap to the known gaps.
