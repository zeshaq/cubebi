# ADR 0072 · Worker and queue

Accepted on 24 December 2026 for tasks 4.1.1 and 4.1.2.

## Context

A restart can interrupt a scheduled job. Restoring a backup can bring old queue entries back. A worker must be able to distinguish repeatable work from an interrupted action that may already have had an external effect.

## Decision

Run a second command from the platform image as an [optional worker](/guide/jobs) with no port, only database settings and one advisory lock. Sharing the image lets future handlers reuse the platform's checks for the named person. The initial registry has no handlers and cannot reach governed data.

Store schedules and run outcomes in public tables. Use pg-boss for dispatch, with only a run ID in its messages. A separate schema avoids name collisions. Pin its construction SQL in the same versioned migration system as the service. Turn off runtime schema changes and pg-boss scheduling so there is one calculation for preview, missed runs and dispatch.

## Consequences

Backup and restore omit the queue. On startup, rebuild dispatch entries from run rows. Only handlers explicitly allowing retries may repeat after interruption, with limits on age and attempts. Handlers have to honour cancellation. A restored database cannot prove whether an external action happened after a backup.

The worker currently shares the application database role. Restrict it to the host and database network. A separate role needs dedicated grant and restore procedures. Person checks, notifications, child deliveries and renderer coordination belong to subsequent handler work.

## Standalone implementation note · 29 December 2026

The [standalone delivery overlays](/runbooks/standalone) enable daily report jobs with account and report permission checks. Delivery jobs have no automatic retry. An overlapping manual request can succeed while the daily run is marked missed with `still_running`. The [worker guide](/guide/jobs) covers checking both outcomes after a restart or restore.
