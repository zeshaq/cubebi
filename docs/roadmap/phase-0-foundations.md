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
| 0.7.7 | `scripts/verify.sh`: 31 automated checks of a running stack | ✅ | PR #2 |
| 0.7.8 | `scripts/init-env.sh` and `scripts/rehearse-rebuild.sh`: a full rebuild from committed files, proven on a temporary copy | ✅ | PR #2 |
| 0.7.9 | `scripts/fetch-cube-docs.sh` to recreate the research source snapshot | ✅ | PR #2 |
| 0.7.10 | `CLAUDE.md` and [How we work](/guide/workflow) | ✅ | PR #2 |

## Exit criteria

| Criterion | Evidence |
|---|---|
| The stack runs with no outbound traffic | `scripts/verify.sh`, Isolation section |
| The Cube API rejects missing, malformed and wrongly signed tokens | `scripts/verify.sh`, Access controls section |
| The SQL API works and rejects bad credentials | `scripts/verify.sh`, SQL API section |
| Every query lands in the query log | `scripts/verify.sh`, Query log section |
| A rebuild reproduces the original dataset exactly | Fingerprint check in `scripts/verify.sh`; method in the [rebuild runbook](/runbooks/rebuild) |
| The repository alone rebuilds a working stack | `scripts/rehearse-rebuild.sh` passed on 2026-12-02 |

## Known gaps carried into later phases

| Gap | Goes to |
|---|---|
| No automated test suite and no CI for code (only the docs deploy) | 1.1.3 |
| Schema changes run from the web server at startup, not from versioned migrations | 1.1.2 |
| No login; the app trusts anyone who can reach it | 1.3 |
| The SQL API has one shared user | 1.4.3 |
| Query-log entries from the SQL API never show pre-aggregation use (Cube omits the field) | 5.1.1 |
| The query log grows without limit and stores generated SQL unredacted | 5.1.5 |
| Server and client are plain JavaScript | 1.1.4 |
