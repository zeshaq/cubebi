# Dependency scanning

This page states the policy for the dependency scan workflow. It covers what the scan runs, what blocks a merge, and what it does not claim.

## What the scan runs

The scan workflow runs `npm audit` on `platform`, `web`, and `agent`. It also runs a Trivy filesystem scan and reports `CRITICAL` findings.

## What blocks

A critical `npm audit` advisory blocks the scan workflow unless its package name or its GHSA or CVE id is listed in `tests/operations/audit-allowlist.json` under `critical`. Advisories rated high, moderate, or low do not block the workflow.

Trivy `CRITICAL` findings are printed in the workflow output and do not block. Blocking on Trivy findings waits until each finding has been reviewed against the pinned base image. This is the current policy. It is not a claim that the pinned images are free of findings.

## The allowlist

An entry in `tests/operations/audit-allowlist.json` under `critical` needs a reason and a review date in the commit message that adds it. The entry should be removed, or reviewed again, when its review date passes or when the advisory is fixed.

## Scope

The scan does not use repository secrets. It does not build or push images.

## Merge rule

A red scan workflow is a merge blocker under the same rule as the other required checks, once the workflow is required. This page does not claim that the scan workflow is already required on GitHub.
