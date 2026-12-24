# ADR 0059: Workbooks as ordered report folders

**Status:** Accepted · **Date:** 2026-12-24 · **Applies from:** epic 2.8

## Context

Authors need several related reports in one place. A report may already appear on a dashboard or have
individual grants. Moving it into a [workbook](/guide/workbooks) should keep those connections.

## Decision

A workbook is a [folder](0040-folders) containing up to 50 reports and no dashboards or child folders.
Each tab displays one report under the reader's data permissions. The report's folder determines membership.
The workbook stores tab order separately. Reordering requires every current report ID exactly once, so
a stale list cannot undo a concurrent move.

Adding a tab to a dashboard draft references the original report. Duplicating a workbook creates a new
workbook and independent reports in tab order in one transaction, including the audit records.
The caller needs permission to read the source and create content. If any tab uses Semantic SQL,
the caller also needs permission to read SQL.

## Consequences

A copy starts private at Home. An API caller who specifies a destination folder needs edit access there
and the copy inherits its permissions. Direct grants, personal alerts and dashboard links stay with the originals.
Changes to a copy leave existing dashboard tiles untouched.

## Alternatives considered

A separate collection of shortcuts could put a report into multiple workbooks, but sharing the collection
would then require a second set of rules for the referenced reports. Using the existing folder tree keeps
one inheritance path and gives moves the same access review as other content.
