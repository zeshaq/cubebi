# ADR 0075: Shared dashboard drafts and publication history

**Status:** Accepted · **Date:** 2026-12-24 · **Applies from:** epic 2.1

## Context

Readers need a stable dashboard while editors work. Two editors can change the same draft, so retrying
one change after a conflict could silently overwrite a colleague's work. This record updates the draft
write, retry and report deletion decisions in [ADR 0050](0050-dashboard-document).

## Decision

- Editors work on one shared draft. Readers see the last publication. Until the first publication, only editors
  can open the dashboard. Everyone with edit access may publish (D-2.1-a).
- The client sends individual edits. The server saves the resulting document as a unit.
  Each draft change, restore and publish carries the revision the editor saw. A stale write fails with HTTP 409.
  The editor must review the latest draft before retrying.
- Publishing a change stores a numbered JSON document and updates the tables used by older readers in the same
  transaction. Versions reference live reports (D-2.1-b). Deleting a report removes its tiles from the
  published document. Earlier versions and existing drafts can still reference the deleted report.
  This replaces the missing-tile behavior proposed in D-2.1-c.
- [History](/guide/dashboards#publish-and-restore) lists the latest 200 publications. Only people with full access
  can see publisher names (D-2.1-e). Restoring a version replaces the shared draft. Readers see the change only
  after an editor publishes it. Restoring the current publication discards unpublished changes.

## Consequences

Restoring a layout cannot recover a deleted report, undo a report edit or restore a grant. A
[portable file](0056-content-files) bundles the published layout with current report definitions.

## Alternatives considered

Automatically replaying a rejected edit assumes the same widget and context still exist. Keeping a separate
draft for each editor would require a merge step before publication. The shared draft lets editors review
the same layout and resolve conflicts as they arise.
