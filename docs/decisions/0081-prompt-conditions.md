# ADR 0081 · Conditional prompts on standalone reports

**Status** Accepted · **Date** 2027-01-01 · Extends [private report answers](0080-report-answers).

## Context

A report owner wants to pay for analysis only while a measure satisfies a condition. Using the last result of an existing alert could reuse a stale value or a different person’s data. Sharing a comparison baseline would let a manual alert check change whether a prompt runs.

## Decision

A conditional delivery has an AI prompt, a measure, an alert rule and an independent comparison history. It delivers only to the owner’s Inbox. Migration 0037 adds optional fields on the existing delivery. A normal email or AI schedule keeps its current behavior.

A scheduled or immediate run reads the owner’s current account, role, groups and country, verifies the saved report version and access, and checks the condition against Cube. The worker rechecks access before sending any model request. Each match qualifies independently and uses the existing spending controls. The model receives the condition and numeric evidence with the report data. The Inbox and job log omit the checked values.

A nonmatch or missing data makes no model reservation. A completed check saves the comparison state and replaces or clears the answer in the same transaction as the run result. The comparison keeps up to 30 prior numeric observations for reports without a time grouping. A new schedule starts fresh. Removing a condition requires its current identifier to protect against a stale browser tab.

## Consequences

A successful run can mean that the rule was evaluated and no analysis was needed. The dialog shows the last completed check separately. This feature adds a Cube query to each conditional run and does not change the firing or recovery behavior of ordinary alerts. Only a worker that understands prompt conditions may process these schedules.
