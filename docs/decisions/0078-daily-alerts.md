# ADR 0078 · Private daily report alerts on standalone PostgreSQL

**Status** Accepted · **Date** 2027-01-01 · Extends [the worker queue](0072-worker-queue) and [the Inbox](0073-inbox).

## Context

An alert belongs to one person, even when the whole team can read the report. A manual check just before a scheduled run could consume a crossing if they shared the same baseline. A notice copied into the Inbox could also outlive the permission to see the underlying data.

## Decision

Offer one daily schedule per saved condition on the standalone installation. The operator adds the [alerts overlay](/runbooks/standalone#enable-daily-report-alerts) to the existing worker and local directory configuration. Only a worker configured for daily alerts needs the Cube signing secret. Alerts use no mail relay or model.

The worker resolves the real owner in local Keycloak and checks report access. It queries Cube as that person outside a database transaction. For a grouped report, the last complete period is relative to the scheduled instant in the report's time zone. The six-hour catch-up limit also applies when the queue delays a run.

Before publishing, resolve the owner again and verify the report version, access, condition, data identity and active run. Commit the schedule's independent baseline, outcome history, any new Inbox pointer and run success together. A failed write leaves the crossing available for the next check. An interrupted run is not retried.

Keep up to 30 completed daily outcomes. For each new match in that window the schedule keeps the numbers needed to explain the crossing. The notification contains only the alert and run IDs. On read, resolve its report and numbers under current access in one snapshot. A missing or stale match has no report ID, title, link, measure or number in the response.

## Consequences

An active schedule keeps its baseline across a time change. Pausing, stopping or removing it clears the daily history. Saving a stopped schedule starts over. Losing report access, a disabled account or an ineligible report stops daily checks and clears their baseline. Deleting the condition or report cancels queued checks and removes the schedule. Manual checks keep working with the overlay disabled.

The worker gains access to a signing key in this profile. Treat it as a trusted service and restrict its runtime and configuration the same way as the platform. The feature covers only the owner's private Inbox. It introduces no recipients, exports or external channels.
