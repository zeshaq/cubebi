# ADR 0084 · Private summaries for scheduled dashboards

**Status** Accepted · **Date** 2027-01-02 · Extends [personal dashboard links](0079-dashboard-deliveries), [private answers](0080-report-answers) and [Inbox reminders](0082-dashboard-reminders).

## Context

A dashboard owner can share the board without sharing every report. A reader may want a brief overview before opening the live view. The reader needs to approve recurring model use, see which controls will be sent and retain the option to receive a link alone.

## Decision

Migration 0040 adds an optional summary to an existing personal dashboard delivery. Every existing schedule stays unchanged. Approval requires an eligible standalone account, enabled scheduled AI, the currently configured provider and a complete set of readable published JSON reports. Replacing a schedule assigns a new delivery ID. Clients must include the existing approval ID when changing or running an approved schedule. A provider change requires a fresh save.

The preview shows the dashboard title, chart titles, visible field names and controls. Treat the saved text as untrusted input. Keep local item IDs, report IDs and versions separate from this description. The worker sends the description with a fixed instruction and starts a fresh tool conversation under the reader’s access. Tool requests can share model information, SQL and capped results. The worker applies the usual spending reservations and records model usage. It supplies no chat history, report definitions, credentials or cached chart rows as part of the description.

Before a call, before continuing a tool exchange and before publication, check the account, issuer, role, groups, country, dashboard publication, schedule and provider. Compare the entire set of published chart references, report versions and viewing permissions. An inaccessible or changed report blocks the whole summary. Finish database checks before contacting the agent or submitting an optional generic email reminder.

Commit the latest answer with the successful run and its dashboard notice. The notice stores only delivery and run IDs. The Inbox checks current access to the dashboard and every report before offering or returning an answer from the past 24 hours. The list omits the answer. Opening the summary requests plain text separately and displays it above the download controls.

## Consequences

A summary is an interpretation of data the model can query. Chart-specific calculations and saved filters may be missing. A reader should verify the result in the dashboard. A later change to a report can invalidate the summary while the dashboard link remains usable.

As with other private answers, the worker clears expired results during maintenance. Replacing or removing the schedule deletes its stored approval and result. Backups and the provider’s own retention rules still apply. Downloads and email reminders omit the summary. A failed summary fails that scheduled run. A reminder already accepted by the mail relay cannot be recalled if the final database update fails.
