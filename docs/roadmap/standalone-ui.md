---
pageClass: standalone-ui
---

# Standalone UI roadmap

**Next up is [Batch 4](#batch-4).** A returning Viewer who remembers “weekly sales” should be able to find the right report, recognize it and open it again from Home.

The 2 January 2027 review compared twelve everyday CubeBI workflows with Power BI, Tableau, Looker, Qlik Sense and Metabase. [Batches 1–3](standalone#phase-2-dashboard-usability) have merged. The following work is planned for standalone PostgreSQL with local Keycloak. The [private candidate](standalone#candidate-1-0-0-rc-1) and shared milestone scope stay unchanged.

| Batch | Priority | What the user can do |
|---|---|---|
| [4](#batch-4) | Critical | Find saved work across the workspace and return to favorites or recent items. |
| [5](#batch-5) | High | Start with a useful dashboard or build a first report from an example. |
| [6](#batch-6) | High | Set a personal starting view and see who owns and reviewed a result. |
| [7](#batch-7) | High | Understand which tiles changed and undo a selection. |
| [8](#batch-8) | Medium | Choose a suitable chart and customize it without losing the original. |
| [9](#batch-9) | Medium | Discuss a published tile and mention a colleague who can open it. |
| [10](#batch-10) | Medium | Follow a KPI, receive a personal digest and preview a dashboard on a phone. |

Work in batch order. **Depends on** lists prerequisites, so independent items can proceed if another task is blocked. The [size estimates](/roadmap/#how-to-read-this) are for planning. An open task shows ☐. Mark it ✅ here when the implementation and checks merge. The [tree](tree) and [progress page](progress#standalone-ui) count these tasks separately from the shared milestones.

## Critical priority

### 2.12 Batch 4 · Home and global search {#batch-4}

Today, the reader first has to choose a folder, content type or [Inbox](/guide/inbox). Start with one search that works even before a person has opened or starred anything.

| ID | Task | Size | Depends on | Status |
|---|---|---|---|---|
| 2.12.1 | Search accessible reports, dashboards, [workbooks](/guide/workbooks) and folders by name. Return type and visible location, filter by type and page through matches. Recheck access on open. | M | 1.6.3, 2.8.1 | ☐ |
| 2.12.2 | Redesign Home around search and add the same search to app navigation. Support keyboard selection, clear search, loading, no matches and retry. Keep folders and Inbox within reach. | M | 2.12.1 | ☐ |
| 2.12.3 | Let each person star and unstar content. Put Favorites and Recent on Home. Record successful opens by reference only and offer a way to clear history. | M | 2.12.1, 2.12.2 | ☐ |

**Check** with 50 mixed items, including two similarly named sales reports. Rename, move, delete and revoke access to items. Results, counts, suggestions, Favorites and Recent must reveal no inaccessible names, paths or snippets. Switch accounts in one browser and repeat.

**Proposed usability target.** Ask five returning users to find the intended report. Aim for four to succeed within 30 seconds and reopen it from Home in at most two actions. Record the observed times separately.

## High priority

### 2.13 Batch 5 · Guided first use and templates {#batch-5}

| ID | Task | Size | Depends on | Status |
|---|---|---|---|---|
| 2.13.1 | Provide three editable business question templates per bundled view. Preview the measure, grouping and date range. Use only permitted fields and model joins, and save privately on request. | M | 2.0.4 | ☐ |
| 2.13.2 | Guide new Viewers to a dashboard they can open and their Inbox. Offer Explorers a template or a blank Explore session. Explain what to do if nothing is shared. | S | 2.12.2, 2.13.1 | ☐ |
| 2.13.3 | Show field definitions beside the Explore picker and link to [existing usage details](/guide/semantic-model#data-model-page) where the role permits. Keep field lookup distinct from content search. | S | 2.0.4 | ☐ |
| 2.13.4 | Distinguish creating a [dashboard schedule](/guide/jobs#schedule-a-dashboard) from replacing one. Show cadence, time zone and destination. Warn about invalidating earlier links only when replacing a saved view. | S | 4.4.1 | ☐ |

**Check** that a new Viewer can open a dashboard, change a date and reset it. Ask a first-time Explorer to build and privately save “Orders by Channel” without coaching or AI. Check create, edit and cancel on a disposable schedule with external delivery off.

### 2.14 Batch 6 · Personal defaults and trusted content {#batch-6}

| ID | Task | Size | Depends on | Status |
|---|---|---|---|---|
| 2.14.1 | Let a Viewer set, replace and clear a private dashboard default without granting `content.write`. Respect explicit link choices and provide a reset to the published view. | M | 2.3.5, 2.3.6 | ☐ |
| 2.14.2 | Show permitted owner details in lists, results and the dashboard. Distinguish the publication date, last known data refresh and unavailable freshness information. | M | 2.12.2, 2.1.3 | ☐ |
| 2.14.3 | Define who can endorse a published version, when endorsement expires and which model or report changes invalidate it. Show a Reviewed badge, reviewer and date in search and on the dashboard. Record endorsements and withdrawals. | L | 2.14.2 | ☐ |

**Check** with two readers. One reader’s preference must leave the other reader, [named views](/guide/dashboards#links-and-saved-views) and publication unchanged. Ignore invalid choices after access or control changes. Compare a newly refreshed, unreviewed dashboard with a reviewed one. Republish a changed version and verify that the old badge does not carry over. Endorsement is optional and never blocks publication.

### 2.15 Batch 7 · Filter history and cross-filtering {#batch-7}

| ID | Task | Size | Depends on | Status |
|---|---|---|---|---|
| 2.15.1 | Explain [active selections](/guide/dashboards#filters-switchers-and-cross-filtering) on each tile. Show their source, whether they filter or highlight, and why a tile stays unchanged. | M | 2.3.2, 2.4.3 | ☐ |
| 2.15.2 | Add visible history, Undo and Redo for selections. Keep chips, Reset, copied links and browser Back and Forward consistent. Offer one-step recovery when no rows match. | M | 2.3.4, 2.4.1 | ☐ |

**Check** a date change followed by a channel selection on a dashboard with mapped and excluded tiles. Undo only the channel, redo it, undo again and make a different choice. The old redo path should disappear. Never infer hidden values or treat restricted data as an empty result.

## Medium priority

### 2.16 Batch 8 · Chart guidance and customization {#batch-8}

| ID | Task | Size | Depends on | Status |
|---|---|---|---|---|
| 2.16.1 | Extend [chart recommendations](/reference/charts/recommendation) beside the result. Explain compatible choices, missing fields and incompatible units. Keep the table available. | M | 2.6.6 | ☐ |
| 2.16.2 | Preview and reset changes to series colors, labels, axes and reference lines before saving. Keep model formats and accessible contrast in both themes. | M | 2.6.2, 2.6.7 | ☐ |

**Check** totals, a time series, long categories, mixed units, masked measures and empty or truncated results. Confirm that cancel leaves the original intact and a saved style survives reopening. Validate demand before expanding the [chart catalogue](backlog#likely-next-after-1-0).

### 2.17 Batch 9 · Contextual discussions and mentions {#batch-9}

| ID | Task | Size | Depends on | Status |
|---|---|---|---|---|
| 2.17.1 | Pilot comments, replies and resolution on one published dashboard. Reference the publication and tile, show when the context changed and load data under each reader’s current access. | L | 2.1.3, 1.6.3 | ☐ |
| 2.17.2 | Allow mentions of eligible colleagues and send a private [Inbox](/guide/inbox#when-access-changes) link. Check eligibility at suggestion, send and open. A mention never grants access. | M | 2.17.1, 4.6.1 | ☐ |

**Check** with two readers who see different rows. Verify that the thread includes only the discussion and references, with no automatic snapshots, rows or private filter values. Keep comment text out of notifications. Remove a tile, revoke access and revisit an old link. Confirm that a stale thread cannot expose the old data or silently attach to a replacement tile.

### 2.18 Batch 10 · KPI following, digests and mobile previews {#batch-10}

| ID | Task | Size | Depends on | Status |
|---|---|---|---|---|
| 2.18.1 | Offer Follow on eligible KPIs. Show the saved measure, scope, period, cadence, next run and destination. Reuse [report checks](/guide/report-alerts#daily-checks) and support pause and unfollow. | M | 4.5.4 | ☐ |
| 2.18.2 | Combine chosen KPIs into one opt-in private Inbox digest per person and interval. Recheck access on delivery and open. Preserve separate threshold alerts and existing schedules. | L | 2.18.1, 4.6.1 | ☐ |
| 2.18.3 | Distinguish a disabled worker, no runs and an unavailable status in [Jobs](/guide/jobs#view-jobs). Keep earlier outcomes visible when available. | S | 4.1.3 | ☐ |
| 2.18.4 | Let authors switch between desktop and phone previews before [publishing](/guide/dashboards#publish-and-restore). Use the responsive layout with tabs, controls, long labels and keyboard navigation. | M | 2.2.1, 2.1.3 | ☐ |

**Check** a digest with two KPIs, then pause one, revoke the other and retry a run after a restart. Verify no duplicate or unauthorized delivery. Compare the preview at 320 and 390 pixels with the published reading order, controls and labels. Check desktop and print output too. Record physical phone checks separately from browser resizing. Consider phone-specific tile order only if readers need a different sequence.

## Checks across batches

- Use isolated sample data. Exercise affected roles, account changes, [View as](/guide/view-as), restricted rows, masked measures and revoked grants. Preserve the distinction between a draft and a publication, a missing value and zero, and content permission and data access.
- Check keyboard focus, light and dark themes, desktop and narrow screens. Keep the first-use path usable with AI off. Keep optional [Chat answers](/guide/chat-history) traceable to their data, controls and period, and [provider status](/guide/ai-usage#ai-status) separate from paid checks.
- Record implementation checks and any user observations separately. The usability targets above are proposals. No user study result or release date is implied.

<style>
.standalone-ui .vp-doc td {
  vertical-align: top;
  padding: 8px 12px;
}
@media (max-width: 639px) {
  /* Keep the headers available to screen readers and give the task the full row. */
  .standalone-ui .vp-doc thead {
    position: absolute;
    clip-path: inset(50%);
    width: 1px;
    height: 1px;
    overflow: hidden;
  }
  .standalone-ui .vp-doc tbody { display: block; }
  .standalone-ui .vp-doc tr {
    display: grid;
    grid-template-columns: 1fr auto auto;
    padding: 10px 0;
  }
  .standalone-ui .vp-doc td { border: none; padding: 3px 8px; }
  .standalone-ui .vp-doc td:first-child { font-weight: 600; }
  .standalone-ui .vp-doc table:first-of-type td:first-child::before { content: "Batch "; }
  .standalone-ui .vp-doc table:first-of-type td:last-child,
  .standalone-ui .vp-doc table:not(:first-of-type) td:nth-child(2) {
    grid-column: 1 / -1;
    grid-row: 2;
  }
  .standalone-ui .vp-doc table:not(:first-of-type) td:nth-child(3)::before { content: "Size "; }
  .standalone-ui .vp-doc td:nth-child(4) {
    grid-column: 1 / -1;
    grid-row: 3;
    color: var(--vp-c-text-2);
  }
  .standalone-ui .vp-doc td:nth-child(4)::before { content: "Depends on "; }
}
</style>
