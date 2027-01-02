---
title: Roadmap progress
lastUpdated: false
---

<script setup>
import RoadmapProgress from './RoadmapProgress.vue'
</script>

# Roadmap progress

Shared milestone totals include DataMesh and the broader platform. [Standalone PostgreSQL progress](standalone) covers local identity, Chat, schedules, model editing and release preparation. [Standalone UI](#standalone-ui) has its own totals.

Each docs build counts completed tasks and weights effort by size. Update the task on its phase page or the [standalone UI roadmap](standalone-ui) to change the figures. The [roadmap tree](tree) lists the same tasks individually.

## Summary

<RoadmapProgress part="summary" />

## Standalone UI

These counts come from [Batches 4–10](standalone-ui). They use the same sizes and weights as the shared phases. The completed [first three batches](standalone#phase-2-dashboard-usability) predate this plan.

<RoadmapProgress part="standalone" />

## By phase

Each phase by tasks done and by weight (<RoadmapProgress part="weights" />; see [how it is counted](#how-it-is-counted)).

<RoadmapProgress part="phases" />

## By epic

<RoadmapProgress part="epics" />

## How it is counted

- **Done** means ticked (✅) on the task’s phase page or the [standalone UI roadmap](standalone-ui). There is no partial credit: a task that is partly built
  counts as not done, so an epic that has started can show 0 %. A task is often built over several work packages;
  how far each package got is in the [build log](/history/build-log), not here.
- **By tasks** counts every task the same.
- **By weight** counts each task by its [size](/roadmap/#how-to-read-this) (S up to 2 days, M up to a week, L up to
  2 weeks), with the weights <RoadmapProgress part="weights" />. The weights are a rough estimate of relative effort,
  not of time.
- **Phase 0** has no sizes, so it shows "no sizes" in every weighted cell and is left out of every weighted total.
  That is why the weighted totals cover phases 1 to 6, and why the summary gives phases 1 to 6 by tasks as well.
- **Retired tasks** (struck out on their phase page) are in neither done nor total.
- **Percentages** are rounded down: 29 of 50 is 58 %, 99.6 % shows as 99 %, and 100 % appears only when everything
  counted is done. "–" means there is nothing to count (a total of 0).
- **Open tasks by size** counts the tasks not yet done in each size; "none" means all are done.

### Compared with a count by packages

This page was added on 2026-12-06 to keep a table given in a working session, which counted in three ways this page
does not:

1. It had a row for epic 1.3 by work packages (2 of 6 done). Packages are listed in the plans, which are not
   published, so this page has no such row: epic 1.3 shows 0 of its 4 tasks until a package ticks one.
2. It gave epic 1.3's two finished packages partial credit, which put phase 1 by weight at about 37 %. This page
   gives none: on that day phase 1 was 21 of 61 by weight (34 %).
3. For the same reason it put phases 1 to 6 by weight at about 7 %; on that day this page gave 21 of 339 (6 %).
