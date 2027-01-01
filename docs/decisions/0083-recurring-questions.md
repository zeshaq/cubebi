# ADR 0083 · Recurring personal questions on standalone PostgreSQL

**Status** Accepted · **Date** 2027-01-02 · Extends [the worker queue](0072-worker-queue), [provider selection](0077-ai-provider) and [private answers](0080-report-answers).

## Context

A reader wants to ask the same question each week without building a report first. Replaying a conversation could send earlier messages or a shared dashboard to the provider after their owner expected sharing to end.

## Decision

An eligible owner writes a separate question in **Chat → Schedule question**. Each run starts with that text alone. The schedule has no thread ID, dashboard context, report query or email recipient. The platform requires an explicit provider header when saving or requesting a run. An owner can remove a schedule from Inbox after an operator disables AI.

Migration 0039 adds a third target to the delivery queue. A partial unique index permits one question per owner and issuer. The settings include the approved provider and the role, groups and country at save time. A replacement receives a new ID. Writes must name the previous ID and a first save must send a null ID. Report, dashboard and question schedules share the quota, queue, run history and cancellation rules.

The worker resolves the current local account and checks the saved permissions and provider before the first turn. It repeats these checks before continuing a tool exchange and before saving the answer. Each turn uses the existing AI spending reservation and row limit. The worker stops the schedule on confirmed loss of access. It never retries the provider on a different destination.

The answer, notice and successful run commit together. A notice holds just the delivery and run IDs. Inbox checks the owner, issuer, saved scope, active schedule, successful run and age before returning plain text. The latest answer is available for up to one day.

## Consequences

Deleting a conversation leaves the separate schedule in place. Removing the schedule clears its question and answer. Usual audit and spending records remain. Only the owner can open the latest answer in CubeBI. The operator can disable recurring AI separately from interactive Chat. The feature remains off by default.
