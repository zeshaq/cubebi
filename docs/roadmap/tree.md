---
title: Roadmap as a tree
lastUpdated: false
---

<script setup>
import RoadmapTree from './RoadmapTree.vue'
</script>

# Roadmap as a tree

The whole [roadmap](/roadmap/) on one page: each phase, its epics and their tasks, with what is done. The tree is
generated from the roadmap pages every time the site is built, so it always shows what those pages say; to change
it, edit the phase page. How much is done, by tasks and by size-weighted effort, is counted on
[Roadmap progress](/roadmap/progress).

## How the levels fit together

- A **milestone** is an outcome a user can see, such as "Secure multi-user BI". Each milestone is delivered by one
  **phase**: the work that produces it. A phase ends with its phase review (gate G3) and the tag `phase-N`.
- A phase is split into **epics**. An epic is one feature area, a coherent piece of work, for example 1.2
  "Keycloak".
- An epic is split into **tasks**. A task is one numbered roadmap item (`phase.epic.task`, for example `1.4.2`),
  ticked on its phase page when it is done. A task is retired by striking out its ID cell on the phase page
  (`~~1.2.3~~`); it keeps its number, is shown struck through with the word "retired", and is not counted.
- A task is built as one or more **work packages**. A work package is a unit of building and review, delivered as
  one pull request. As a rule it carries one task, but a plan may combine tasks of the same epic that cannot be
  proven separately, or split a large task over several packages, in which case the task is ticked with its last
  part. For example, task 1.2.1 (Keycloak in the stack) is built over packages 1 and 3 of epic 1.2: package 1 puts
  Keycloak behind the proxy, package 3 adds its backup and restore.

Work packages are not in the tree. They are listed in the plans, which are kept in the repository (`docs/plans/`)
and not published on this site; the story of each package, including what went wrong, is in the
[build log](/history/build-log). How a package moves from plan to merge is described in
[How we work](/guide/workflow#the-loop-for-one-work-package).

## The tree

Counts are done tasks of all tasks; a phase shows the status written on its page. The first epic with an unfinished
task is open, and its phase; open any other node to see its tasks.

<RoadmapTree />
