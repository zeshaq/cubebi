# ADR 0080 · Private report answers in the standalone Inbox

**Status** Accepted · **Date** 2027-01-01 · Extends [the Inbox](0073-inbox) and [personal deliveries](0079-dashboard-deliveries).

## Context

A scheduled report analysis already runs under the subscriber’s identity and spending limits. The owner had to open the schedule to find the result. A second copy in the Inbox could remain visible after a report change or after the original answer expires.

## Decision

Keep only the latest answer on the delivery and bind it to its run. A successful delivery adds an owner-only notice in the transaction that records success. The notice stores two numbers, the delivery and run IDs. Migration 0036 leaves earlier answers without a run link. The worker clears the link when it clears expired answers.

The Inbox list can resolve a report name without fetching any text. A separate request for one notice checks the session, issuer, role, groups, country, report access, report version, active schedule, run status, enabled AI and 24-hour lifetime in the current request. The browser renders plain text and discards it on close. An earlier notice cannot open a newer result.

## Consequences

Reading the answer makes no provider call. A failed delivery adds no answer notice. When sending email or writing a notice fails after the worker saves the answer, the schedule can still show it. Check the mailbox before repeating a run.

The standalone feature uses the existing bounded analysis of a saved JSON report. It creates no Chat history, adds no recipients and leaves the provider and delivery switches off by default.
