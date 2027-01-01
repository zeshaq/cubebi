# ADR 0082 · Email reminders for personal dashboard deliveries

**Status** Accepted · **Date** 2027-01-01 · Extends [personal dashboard links](0079-dashboard-deliveries).

## Context

Someone who checks email more often than CubeBI can miss a scheduled link. A dashboard title, an address with saved filters and a generated file can each reveal information outside the application.

## Decision

The subscriber can opt into a short reminder. It contains a fixed sign-in link to the Inbox. The sender accepts only the configured public origin and the subscriber’s current verified email address from the local directory. A dashboard schedule accepts no recipient, mail body, attachment, provider or prompt. Existing schedules keep reminders off. Migration 0038 stores this preference separately from report email.

The worker checks the current account, published version, saved identity, active schedule and dashboard permission before contacting the relay. It releases its database locks before the network call. It resolves the account again after sending and checks the delivery again when publishing the notice. Opening the Inbox and exporting from it use the usual signed-in checks.

## Consequences

A refused or failed send fails the run. A relay can accept a reminder even if the worker later fails to commit the Inbox notice. The generic message grants no access and makes no claim that a particular view remains available. The worker does not retry the send automatically. The owner can check the run history and mail before requesting another run or turn reminders off to continue with Inbox delivery alone.
