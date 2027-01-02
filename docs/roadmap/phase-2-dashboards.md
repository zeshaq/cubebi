# Phase 2: Dashboards and exploration

**Milestone M2: Dashboards people want to use · Status: Complete on 2026-12-24 · Rough effort: 6–9 weeks**

Dashboards use a responsive [grid canvas](/reference/dashboard-format#editing-and-viewing). Editors can publish shared drafts and restore
earlier versions. Readers can switch fields and time grains. Explore supports ranking and period comparisons.

The [dashboard hardening tasks](/roadmap/phase-6-hardening-packaging#_6-7-dashboard-hardening) track the
production review findings separately from this completed feature milestone.

The [standalone UI roadmap](standalone-ui) continues the numbering with epics 2.12–2.18 for Batches 4–10. Their [progress](progress#standalone-ui) is separate from M2.

The R07–R11 regression checks cover [parameterized print links](/guide/downloads), filter entry,
row-limit edits, [note recovery and measure switches](/guide/dashboards). These fixes leave
the feature milestone unchanged.

**Depends on:** Phase 1 (reports, permissions). **Research:** [01 Charts and dashboards](/cloud-vs-core/findings/01-charts-dashboards),
[02 Exploration](/cloud-vs-core/findings/02-explore-analyze).

## Epics and tasks

### 2.0 UI foundations

Added on the owner's word on 2026-12-16, after a hands-on study of how a commercial BI tool organises its interface
(patterns and workflows learned, nothing copied). Plan: `docs/plans/2.0-ui-foundations.md`.

| ID | Task | Size | Depends on | Status |
|---|---|---|---|---|
| 2.0.1 | Interface parts (tokens, buttons, menus, side panel, dialogs, toasts, the four states: loading, empty, error, no access), a pattern guide and a contrast test | M | | ✅ |
| 2.0.2 | App shell: a left navigation rail grouped by task, collapsible and usable on narrow screens; one page-header shape | M | 2.0.1 | ✅ |
| 2.0.3 | Dashboard view and edit modes: tile chrome with freshness, settings in a side panel (each change still saved at once), no endless spinners | M | 2.0.2 | ✅ |
| 2.0.4 | Explore in three columns: fields, result tabs, design panel | M | 2.0.3 | ✅ |

**Carried from epic 2.0** (its closing review, gate G2, 2026-12-18; reports in `docs/history/reviews/`):

- The descriptions of `tests/web/` in `CLAUDE.md`, `docs/guide/workflow.md` and the header of `ci.yml` still name only
  the first two test files; they are security-tier files and go into the next security-tier package.

### 2.1 Dashboard format

| ID | Task | Size | Depends on | Status |
|---|---|---|---|---|
| 2.1.1 | Define our dashboard schema, following Cube Cloud's published shape (widgets with x/y/w/h, widget types, filter, cross-filter, time-grain and field-switcher definitions). JSON Schema plus a validator | M | 1.6.1 | ✅ |
| 2.1.2 | Store dashboards in the new format; migrate existing ones | S | 2.1.1 | ✅ |
| 2.1.3 | Draft and published versions with revision history and restore | M | 2.1.2 | ✅ |

### 2.2 Builder

| ID | Task | Size | Depends on | Status |
|---|---|---|---|---|
| 2.2.1 | Grid canvas with drag and resize; responsive layout for narrow screens (separate view and edit modes: done in 2.0.3). Includes keyboard confirmation, save retry and focus fixes from 2.0. | L | 2.1.2 | ✅ |
| 2.2.2 | Widget types: chart (a report), text (Markdown), and layout groups (stack, grid) | M | 2.2.1 | ✅ |
| 2.2.3 | Tabs as a layout widget | M | 2.2.2 | ✅ |
| 2.2.4 | Decide O7. Keep all UI strings extractable; dashboard-level time zone | S | | ✅ |

### 2.3 Controls

| ID | Task | Size | Depends on | Status |
|---|---|---|---|---|
| 2.3.1 | Filter control: operators by member type, relative and absolute dates, searchable value lists with paging | L | 2.2.2 | ✅ |
| 2.3.2 | Mapping controls to widgets: which tiles a control applies to; tiles that cannot take a filter are flagged (checked with role-visible `/v1/meta` because `/v1/dry-run` requires developer access). Tiles built on Semantic SQL use `/v1/sql-filters` | M | 2.3.1 | ✅ |
| 2.3.3 | Time-granularity switcher and field switcher (swap a measure or dimension across tiles) | M | 2.3.2 | ✅ |
| 2.3.4 | URL state: every control value is encoded in the URL, so a link reproduces the view | M | 2.3.1 | ✅ |
| 2.3.5 | Defaults, including defaults taken from a user attribute; clear and reset | S | 2.3.4, 1.4.1 | ✅ |
| 2.3.6 | Presets (named combinations of control values), shared and per user | M | 2.3.4 | ✅ |

### 2.4 Cross-filtering

| ID | Task | Size | Depends on | Status |
|---|---|---|---|---|
| 2.4.1 | Click a mark to filter the other tiles; shown as removable chips; stored in the URL | M | 2.3.2, 2.3.4 | ✅ |
| 2.4.2 | Per-dashboard switch and per-tile opt-out | S | 2.4.1 | ✅ |
| 2.4.3 | Highlight mode (dim the rest; two queries per chart) | M | 2.4.1 | ✅ |

### 2.5 Drill

| ID | Task | Size | Depends on | Status |
|---|---|---|---|---|
| 2.5.1 | Drill-down on a value using `drill_members`, and time drill-down through granularities | M | 2.2.2 | ✅ |
| 2.5.2 | Drill-through: dimension `links` with a `dashboard:` target in the model, dashboard slugs, and a landing dashboard that applies the passed filters | M | 2.3.4 | ✅ |
| 2.5.3 | Value menu on a mark or cell (filter, exclude, drill, copy, open link) | S | 2.5.1, 2.4.1 | ✅ |

[Dashboard controls](/reference/dashboard-format#sharing-a-filtered-view) now support typed filters, profile defaults,
searchable values, saved views and highlighting. Use the [value menu](/guide/drill) to act on a mark or cell.
Filter settings show tile reach, exclusions and compatible aliases. Semantic SQL rewrites use Cube. Layout files require existing reports. [Portable files](/reference/dashboard-format#portable-files) include the reports. The CLI can create private copies with one browser approval per file. Updating an existing dashboard in place remains open.

### 2.6 Charts and tables

| ID | Task | Size | Depends on | Status |
|---|---|---|---|---|
| 2.6.1 | New chart types: scatter, combo (bars plus line on one axis scale), funnel, heatmap, KPI with period comparison | M | | ✅ |
| 2.6.2 | Chart options: series order and names, axis formats and ranges, stacking (normal, 100%), reference lines, data labels | M | | ✅ |
| 2.6.3 | Formats from the model (`format`, currency) used everywhere in place of the hard-coded USD formatter | S | | ✅ |
| 2.6.4 | Tables: column order, width and freeze; pivot; totals and subtotals; pagination | L | | ✅ |
| 2.6.5 | Tables: conditional formatting, in-cell bars, links and images from the model | M | 2.6.4 | ✅ |
| 2.6.6 | A chart-type recommendation when a query changes | S | | ✅ |
| 2.6.7 | Bring a palette validator (colour-blind separation, contrast on both surfaces) into the repository and run it in CI, so the palette in `web/client/src/theme.js` can be re-checked | S | | ✅ |

The [chart registry](/reference/charts/) now includes scatter, combo, funnel and heatmap. In Explore, Style suggests a
chart for the loaded result and lets the author choose which KPI periods to compare. These options travel with the report.

[Numeric formats](/reference/charts/formats) use the currency supplied by the model. The sample model and Semantic SQL
results omit currency codes, so they use USD. Time formats, SQL expressions, links and images are outside this change.

### 2.7 Explore upgrades

| ID | Task | Size | Depends on | Status |
|---|---|---|---|---|
| 2.7.1 | Top N with an "Other" bucket; fill missing dates; totals row. Includes the Explore follow-ups from 2.0.4. | M | | ✅ |
| 2.7.2 | Period-over-period comparison (a second query for the earlier period) | S | | ✅ |
| 2.7.3 | Semantic SQL tab: write `MEASURE()` SQL, run it through `cubesql`, convert to the builder with `/v1/convert-query` | M | | ✅ |
| 2.7.4 | SQL parameters (`:name`) on reports, driven by dashboard controls | M | 2.7.3, 2.3.2 | ✅ |
| 2.7.5 | Calculated fields in a report (ad-hoc expressions over existing members) | M | 2.7.3 | ✅ |
| 2.7.6 | Cancel a running query on the server. Explore and report views now show freshness, allow CSV downloads and let users stop waiting in the browser. | S | | ✅ |

### 2.8 Workbooks

| ID | Task | Size | Depends on | Status |
|---|---|---|---|---|
| 2.8.1 | Workbook: a named container with report tabs, living in a folder with permissions | M | 1.6.3 | ✅ |
| 2.8.2 | Duplicate a workbook or report; "add to dashboard" from a workbook | S | 2.8.1 | ✅ |

### 2.9 Dashboards as code

| ID | Task | Size | Depends on | Status |
|---|---|---|---|---|
| 2.9.1 | Export and import a dashboard, with its reports, as one file | M | 2.1.1 | ✅ |
| 2.9.2 | `apply` endpoint and a small CLI to push files from a repo; a `content/` folder in this repo with the demo dashboard; validation in CI | M | 2.9.1 | ✅ |

### 2.10 Live and presentation

| ID | Task | Size | Depends on | Status |
|---|---|---|---|---|
| 2.10.1 | Auto-refresh interval per dashboard ("last updated" per tile: done in 2.0.3, as the tile's freshness) | S | 2.2.1 | ✅ |
| 2.10.2 | Presentation (full-screen) mode | S | 2.2.1 | ✅ |

### 2.11 Documentation and close-out

| ID | Task | Size | Depends on | Status |
|---|---|---|---|---|
| 2.11.1 | User guide: building a dashboard, controls, cross-filtering, drill-through; reference for the dashboard file format | M | all | ✅ |
| 2.11.2 | UI test of the demo dashboard in CI (load, apply a control, cross-filter, drill through); keyboard and screen-reader pass | M | all | ✅ |
| 2.11.3 | Build-log entry and ADRs; tick this page | S | all | ✅ |

## Exit criteria

1. The demo dashboard is rebuilt in the new builder with at least one filter control, a time-grain switcher,
   cross-filtering and a drill-through to a detail dashboard.
2. Copying the URL reproduces the exact view, including control values and cross-filters.
3. A dashboard exported to a file, deleted, and re-applied from the file is identical.
4. All of it respects Phase 1: a restricted user sees restricted data in every tile and every control's value list.
5. Every chart keeps a table view and passes the palette validator in light and dark.

### Verification notes, 2026-12-24

- The [CI demo](/reference/testing#demo-dashboard-in-ci-test-demo-ui-sh) uses synthetic data. On desktop and narrow screens it selects France, quarterly grouping and a product cross-filter. Reopening the copied link restores the same headline query. Following the category link opens the filtered Sales overview.
- [Shared links](/reference/dashboard-format#sharing-a-filtered-view) carry explicit selections. Reader permissions and profile defaults still apply.
- The portable file test deletes the dashboard and report after export, applies the file, publishes and compares the entire exported file. Only the fresh dashboard and report IDs and the corresponding report reference differ, as specified in [ADR 0056](/decisions/0056-content-files).

## Out of scope for this phase

AI-generated charts belong to Phase 3 and PNG/PDF downloads to Phase 4. Later standalone work covers
[optional endorsement](standalone-ui#batch-6) and [tile discussions](standalone-ui#batch-9).
Additional charts, comments pinned to a data point and mandatory reviews remain in the [backlog](backlog).

## Change log

- 2026-12-02: Page created.
- 2026-12-02: Added 2.6.7 (palette validator in the repository), from the Phase 0 G3 review.
- 2026-12-16: Added epic 2.0 (UI foundations) on the owner's word.
- 2026-12-18: Epic 2.0's closing review (G2): the items it leaves open are listed under the 2.0 table and noted on 2.2.1 and 2.7.6.
- 2026-12-22: 2.7.2 names a second query in place of `compareDateRange` (plan 2.7, D-2.7-c).
- 2026-12-23: Note under 2.5: the rules of 2.4.1 and 2.5.1 are built, not yet used (plan 2.4 package 1).

- 2026-12-23: Stored v1 dashboards and added responsive canvas editing, groups, tabs and basic filters. Draft history is still open.

- 2026-12-23: Mapped controls using role-visible metadata (D-2.3-c). Added authorized SQL rewriting,
  dashboard drill-through and table formatting. Draft and publication history remain in 2.1.3.
- 2026-12-24: Recorded shared drafts and publication history in [ADR 0075](/decisions/0075-dashboard-history),
  portable copies in [ADR 0056](/decisions/0056-content-files) and workbooks in [ADR 0059](/decisions/0059-workbooks).
- 2026-12-25: Linked the eight dashboard review findings to epic 6.7. The original feature tasks remain complete.
- 2027-01-02 · Reserved epics 2.12–2.18 for the [standalone UI roadmap](standalone-ui) following the comparison of twelve BI workflows. M2 remains complete.
