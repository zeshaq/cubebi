# ADR 0056: Portable dashboards create private copies

**Status:** Accepted · **Date:** 2026-12-24 · **Applies from:** epic 2.9

## Context

The [dashboard document](0050-dashboard-document) points to live reports. A layout alone works when those
reports are already available. Moving a dashboard between installations requires the definitions too.

## Decision

Export a [single JSON file](/reference/dashboard-format#portable-files) containing the published document
and one definition per referenced report. Require read access to every report and permission to read any
Semantic SQL. Omit results, access grants, history and drafts. Queries and text may still contain sensitive values.

On import, create private reports and an unpublished dashboard in one transaction. Assign fresh identities.
Rewrite chart references and control exclusions together so that two charts using one report still share one copy.

The [CLI](/reference/http-api#portable-dashboard-files) requires interactive approval for the exact file.
The server checks permissions again on application. The command cannot overwrite an existing dashboard.

## Consequences

The owner must review the draft, publish it and grant access on the destination. Repeated imports create
additional copies. Compare content and relationships when testing a round trip. Identifier changes are expected.

## Alternatives considered

Importing by matching UUID could update a shared report used by another dashboard. Updating in place would
require a separate conflict policy and a way to review effects on other readers. A file per report would
allow independent edits but would make an incomplete bundle easier to apply.
