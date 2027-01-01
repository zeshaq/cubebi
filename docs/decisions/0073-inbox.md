# ADR 0073 — The inbox

**Accepted 2026-12-24** for task 4.6.1.

## Decision

When somebody creates a direct user grant, write a shared notice for that user in the same transaction. Raising an existing grant, sharing with yourself or granting to a group or everyone creates no notice. CubeBI cannot enumerate all the members of a group. The grant already has an audit record.

Store the subject, object reference, kind, count and timestamps. Never persist a display name or message in a notice. A shared notice has empty detail. A deletion clears the reference. Look up the current name through the same content access rule used by the lists, in a single snapshot. A missing or inaccessible object has no name, ID or link in the answer. In view-as mode hide the inbox and refuse changes.

A partial unique index keeps one unread notice per person, kind and object. Repeating a share while unread increments the count and gives the row a fresh ID. This keeps a pending mark-all request from marking a newer share as read. Marking a notice read retains it in the list. The API uses the ID as a descending cursor.

## Consequences

The unread count refreshes on navigation, window focus and changes from the inbox. Polling an unattended tab would keep the session alive. A count may therefore lag behind another person's change.

Clean up in batches at startup and every ten minutes, dropping items last updated over 90 days ago and those beyond each person's newest 500. The audit log retains the underlying grant history.

Later migrations add owner-only job failures (0019) and [new daily alert matches](0078-daily-alerts) (0034). The Inbox resolves the latter against the current report and retained daily history.
