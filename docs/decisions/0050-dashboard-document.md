# ADR 0050: The dashboard document

**Status:** Accepted, draft writes, conflicts and report deletion superseded by [ADR 0075](0075-dashboard-history) · **Date:** 2026-12-23 · **Applies from:** epic 2.1, package 1 (task 2.1.1)

D-2.1-a, D-2.1-b, D-2.1-c and D-2.1-e below were taken by the orchestrator on 2026-12-22, under the owner's standing approval of
recommended answers (2026-12-04, [operating model](/design/operating-model)), and reported to the owner.

## Context

A dashboard is a row with a name, a description and a date range, and rows for its tiles, each full or half width. Phase 2 needs
free places, texts, controls, groups and tabs, a draft beside what readers see, old versions, and a file that can be exported, kept in git
and applied again. The roadmap asks for a schema of our own that follows the shape Cube Cloud publishes.

## Decision

**What this package builds:** the format, its validator and the [reference page](/reference/dashboard-format). Nothing uses them yet.

- **One JSON document per dashboard,** checked by one JSON Schema (draft 2020-12) with unknown keys refused everywhere.
- **12 columns of whole cells,** rows of 40 px with gaps of 16 px. These numbers belong to the format version, so no dashboard can disagree with
  the canvas. Heights are bounded, since a document without bounds could make a page of any length for every reader.
- **Children lie inside their container:** tabs, then a group, then a leaf, and nothing deeper. An orphan or a cycle cannot be written. The height of a
  `grid` or `tabs` must follow from its content, so a child never lies outside.
- **A report is named by a `uid`,** a UUID in lower case, not by its serial id. The `uid` is a random name and not a secret: whoever may see a
  dashboard may see it, also for a report they may not view, whose name and query stay hidden.
- **Widget ids are names that stay.** Links, cross-filters and the agent will use them.
- **The document holds what the author set.** What a viewer chose is separate state, defined by task 2.3.4.
- **Defined now, stored when drawn.** `parseDashboard` judges the whole format; `acceptDashboard`, for saving, also refuses the types and settings this release does
  not draw. Each has a flag file of its own, so later packages switch theirs on without meeting in one file, and may still correct the shape
  of what could not be stored.
- **Ajv 8 judges the schema,** pinned exactly, on the server only. It compiles a schema to code, which the page's `script-src 'self'`
  forbids; it gets the schema of this repository and never one from a request. Rules a schema cannot express are code beside it.
- **Refusals name a path and a rule, never a value,** because messages reach logs and screens.

**What package 4 of the plan builds on it** (tasks 2.1.2 and part of 2.1.3):

- **Storage:** the document as `jsonb`, in a draft and in numbered versions that are only added; the `uid` columns; a migration that turns today's
  dashboards into documents and keeps the old tables.
- **Editing changes the draft; readers see the last published version (D-2.1-a).** A new dashboard is invisible to people who may only view until it is first
  published. Everyone who may edit may publish.
- **A published version does not freeze its reports (D-2.1-b).** They show as they are now.
- **A report in use may be deleted (D-2.1-c).** Its place says "This report was deleted".
- **Who published a version (D-2.1-e)** is shown to people with `full` access to the dashboard only; those with `edit` see number and time.
- **Two editors:** a save names the revision it was made from and is refused when the draft has moved on. The page then applies its one change again.

### Where it departs from Cube Cloud's published shape

Taken over: a list of widgets with an id, a type and a position in `x`, `y`, `w`, `h` on 12 columns, and definitions for filters, time grains, field switchers and
cross-filters. Different:

| Cube Cloud | Here | Why |
|---|---|---|
| Type names in capitals, such as `CHART`, `TIME_GRAIN`, `FIELD`, `CONTAINER` | `chart`, `time-grain`, `field-switcher`, and `stack`, `grid`, `tabs` for the containers | One name per thing the user sees |
| Free-form `config` per widget and free-form `settings` | Named keys, each checked | A file must be judged before it is applied |
| Containers up to 4 levels | Children inside their container, 3 levels | No recursion, and all that the builder will draw |
| Layouts per screen width, with column counts, row height and margins in the document | One layout; narrow screens show one column | No second layout to keep in step |
| Themes and styles per widget | None | Not in this phase |

A dashboard file of Cube Cloud is therefore not read here, and ours is not read there.

## Consequences

- One document is written at once, so a change to one tile sends the whole dashboard, and "which dashboards use this report" searches documents.
- The server gains five runtime packages: Ajv and four it pulls in. The bill of materials has to follow them.
- The operators are the 21 Cube publishes. The pinned Cube also takes `in`, `notIn` and `onTheDate`, which its documentation does not name; they are refused here.
- A change of meaning after documents are stored needs a new format version and a function that brings old ones forward.
- A stored document may come to hold a report that was deleted or that the reader may not view. The format does not know; the server answers for it when
  it reads the dashboard.

## Alternatives considered

- **Tables per widget, as today.** The database would check the links to reports. But each new widget type needs a migration, and a draft, a version and
  an export each need a copy of many rows.
- **A flat list with parent ids.** Moving a widget changes one field, but orphans, cycles and depth need checks of their own.
- **Serial report ids.** Shorter, but they mean nothing on another install, so every import would rewrite the document.
- **A validator of our own.** No new package, but more risky code than a widely used one, and other tools could not read the schema.
- **Versions that freeze their reports.** Closer to a snapshot. Reports have no history to freeze, and people expect a corrected report to show everywhere.
