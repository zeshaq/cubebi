# ADR 0086 · Dashboard links for named Inbox recipients

**Status** Accepted · **Date** 2027-01-02 · Extends [personal dashboard links](0079-dashboard-deliveries) and [personal attachments](0085-dashboard-attachments).

## Context

An Explorer needs to remind colleagues to review the same published dashboard. A saved filter can contain a customer name. An answer, report export or rendered file can include measures or rows unavailable to a colleague. A dashboard grant alone gives no right to the underlying reports.

## Decision

On standalone PostgreSQL, the schedule owner can add up to 19 other accounts if the owner has `content.write`. This implements the [local Inbox path](/guide/jobs#send-an-inbox-link-to-colleagues) in plan 4.4. The existing people lookup accepts one exact username. Saving checks the latest sign-in against the chosen subject. A username change cannot redirect future deliveries to another account. The schedule stores subjects, never an additional destination address. Viewing the list requires the owner’s current permission to name people. An owner who loses that permission can still clear the entire list. A replacement assigns a new delivery ID. A save or **Run now** that omits or mismatches the current list approval fails. A shared schedule allows one manual request in five minutes, including after replacement.

The worker checks the owner, published version and saved access context as for a personal schedule. Only the owner’s work can use private controls, run queries, spend AI budget or submit mail. For each additional person it resolves the current standalone directory identity outside the database transaction. A missing, disabled or unconfirmed account is skipped. No file, query, answer or email is produced on that account’s behalf. The final transaction rechecks the run, owner, dashboard and list, applies each reader’s current dashboard access, and writes at most one Inbox pointer per person and run. It commits those pointers with the successful run. The sender sees no recipient outcome.

The Inbox checks the signed-in subject, issuer, membership, originating run, active schedule, current publication and content access before it returns the dashboard name and ID. The link has no query string. Each tile checks the person’s own access on opening. The attachment and answer routes accept only the owner’s notice. A recipient who needs a file can set up a personal schedule with separate approvals.

## Leaving

Migration 0043 initializes every list as empty. The new leave record is keyed by dashboard, schedule owner, issuer and recipient. A person can leave from their own matching notice even after losing access or while the schedule is stopped. Leaving marks matching notices read and records `dashboard.delivery.leave` in the same transaction. Its audit detail contains no list or filters.

Publishers acquire Inbox advisory locks in sorted order and check leaves again after obtaining them. A leave that commits first prevents delivery. A leave that follows delivery hides its link. Replacing or recreating a schedule cannot reset a leave. Deleting the dashboard removes the associated records. A replacement also invalidates the old notices, so the leave action uses a notice from the current schedule.

## Verification

`scripts/test-worker.sh` exercises direct and group grants, identity and role changes, unavailable recipients, a concurrent leave, replacement, the manual request limit and refusal of private downloads and answers. `scripts/test-demo-ui.sh` covers choosing a person, stale selections, removing names, opening a clean link and confirming **Leave schedule**.
