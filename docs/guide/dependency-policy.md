# Dependency scanning

This page states the policy for the dependency scan workflow. It covers what the scan runs, what blocks a merge, and what it does not claim.

## What the scan runs

The scan workflow runs `npm audit` on `platform`, `web`, and `agent`. It also runs a Trivy filesystem scan and reports `CRITICAL` findings.

Trivy also scans all 11 distinct runtime images for local standalone CubeBI, including the docs, agent and relay images and the digest-pinned PostgreSQL and Cube Store images. CI reports only `HIGH` and `CRITICAL` counts per image. It keeps raw reports out of public logs and artifacts.

## What blocks

A critical `npm audit` advisory blocks the scan workflow unless its package name or its GHSA or CVE id is listed in `tests/operations/audit-allowlist.json` under `critical`. Advisories rated high, moderate, or low do not block the workflow.

Trivy filesystem and image findings are report-only pending review against the pinned base images. The job fails if CI cannot inventory the images or complete a scan.

## The allowlist

An entry in `tests/operations/audit-allowlist.json` under `critical` needs a reason and a review date in the commit message that adds it. The entry should be removed, or reviewed again, when its review date passes or when the advisory is fixed.

## Scope

The workflow runs on a disposable hosted runner without repository secrets. It builds or pulls images and never starts or pushes them. The shared review task [6.1.7](/roadmap/phase-6-hardening-packaging) remains open. The [standalone v1.0 decision](/runbooks/standalone-v1-assessment#decisions-required-before-production) removes independent sign-off for that release. The scan and merge rules still apply.

## Merge rule

A red scan workflow is a merge blocker under the same rule as the other required checks, once the workflow is required. This page does not claim that the scan workflow is already required on GitHub.
