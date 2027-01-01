# ADR 0085 · Personal dashboard attachments

**Status** Accepted · **Date** 2027-01-02 · Extends [dashboard reminders](0082-dashboard-reminders) and [private dashboard links](0079-dashboard-deliveries).

## Context

Opening an Inbox link checks current access. An email attachment can be read outside CubeBI and survives a later change of permissions. Sending one needs a separate choice by the operator and the subscriber.

## Decision

The operator adds the [file overlay](/runbooks/standalone#test-scheduled-files-locally) on standalone PostgreSQL. Each schedule starts with no attachment. The owner can choose a PDF, PNG or CSV files in place of the generic reminder. The private Inbox entry remains a link. The API accepts no destination. Migration 0041 records the format, the complete list of published chart and report versions and a digest of the subscriber ID and account email. This digest lets the worker reject a different address. Treat it as personal data. Each replacement assigns a new delivery ID. Older tabs cannot run or replace the new file choice.

The worker resolves the owner in local Keycloak and requires the approved address to be verified. It checks the running job, current schedule, published dashboard, saved access context, download permission and every report. A dashboard must have one to forty readable JSON charts. For every page read it resolves the same person again and rechecks the approval. SQL, other objects, extended metadata, cookies and supplied destinations are outside the worker protocol. The worker uses the same dashboard projection, signed Cube identity and data policies as the app.

Both callers acquire the same PostgreSQL advisory lock before issuing a ticket. The renderer stays offline and starts a fresh browser. Only its supervisor accepts a job. The worker ticket exists only in memory, with a two-minute expiry and a 200-read limit. Only the worker writes its return socket. The renderer chooses between two fixed, read-only socket mounts. Closing the job revokes its ticket. A lost lock or incomplete render discards the result.

### CSV files for active tabs

Migration 0042 extends the format choice and records the visible chart IDs for CSV. Existing PDF and PNG approvals are unchanged. The entire published report list still determines access. The renderer requires a matching set of visible, ready charts and asks each chart for the result of its current query. The shared spreadsheet writer preserves masked cells and guards text that could execute as a formula. The worker validates the complete response, assigns `tile-<id>.csv` filenames and sends a single email. A missing chart, mismatched selection or invalid file fails the run before submission.

## Consequences

The worker rechecks the owner and access after rendering and before submitting the file. It records `dashboard.download` for the owner before passing the bytes to SMTP. This records authorization to release a download. Check the job result and the receiving mailbox for delivery. The relay receives generic text with one PDF, one PNG or the complete set of CSV attachments. The render response is limited to 10 MiB, including JSON framing for CSV. No AI answer is attached. No generated file is kept in the application database or Inbox.

A busy renderer, unavailable directory or failed relay fails the run. The worker makes no automatic second submission. It checks the owner again before committing the Inbox notice. An address, permission or system change after the last check cannot recall mail already accepted by the relay. Check for a message before requesting another run. Use link-only delivery wherever copies outside CubeBI are inappropriate.
