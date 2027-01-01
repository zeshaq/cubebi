# ADR 0079 · Personal dashboard links on standalone PostgreSQL

**Status** Accepted · **Date** 2027-01-01 · Extends [the worker queue](0072-worker-queue) and [the Inbox](0073-inbox).

## Context

A reader wants to revisit a filtered dashboard at a regular time. A dashboard can include tiles with separate access rules. A saved filter can itself contain a private value. The dashboard, membership and country can change between saving, running and opening a link.

## Decision

The standalone delivery worker supports one personal schedule per published dashboard. The owner is the sole recipient. Saving captures the same control string as a preset and the published version. The public update time guards against saving from an older browser tab. Only editors receive draft revision fields.

Migration 0035 extends the existing `report_deliveries` table. A row targets exactly one report or dashboard. A dashboard row cannot carry mail, a model prompt or an answer. Both kinds share the same queue, pending run rules, owner quota and cleanup trigger. Separate audit actions distinguish report IDs from dashboard IDs.

For a dashboard run the worker resolves the current account in the local directory. It checks the role, groups, country, active schedule, published version and dashboard permission in the publication transaction. The successful run and a unique notice with just the delivery and run IDs commit together. Identity or version changes stop the schedule for review.

The Inbox resolves the notice against the successful run, current schedule, signed-in owner, issuer and access. It never returns the saved controls for an unavailable notice. Replacing the schedule gives it a new ID. Opening a link uses normal dashboard and tile access and live data queries.

## Consequences

A reader can remove a schedule or review and replace it after a change. A link already opened can remain in browser history. The dashboard still checks permission on each visit. The Inbox does not retain a historical image. Relative times such as last month are evaluated on opening.

## Alternatives considered

An attachment would need a separate renderer identity and rules for distributing files. Sending to another person would also require evaluating that person's permissions and preferences. Those remain separate work.
