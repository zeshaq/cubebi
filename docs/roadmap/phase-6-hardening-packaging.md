# Phase 6: Hardening and packaging

**Milestone M6: Version 1.0 · Status: Not started · Rough effort: 3–5 weeks**

Make the product safe to hand to someone else: reviewed for security, backed up, upgradable, sized, documented,
and installable on a machine with no internet.

**Depends on:** all earlier phases. Security tasks in 6.1 should be pulled forward whenever an earlier phase
touches the same area.

## Epics and tasks

### 6.1 Security

| ID | Task | Size | Depends on | Status |
|---|---|---|---|---|
| 6.1.1 | Threat model for the whole stack: who can reach what, with which token. Written in the design pages for boundaries and for the token on each hop. | M | | ✅ |
| 6.1.2 | Authorisation review of every platform endpoint against the permission matrix; fix gaps; add tests | M | 6.1.1 | ☐ |
| 6.1.3 | Dependency and image scanning in CI (npm audit, Trivy); a policy for when a finding blocks a merge. Critical npm advisories block unless allowlisted. Trivy CRITICAL findings are reported and do not block yet. | S | 1.1.3 | ✅ |
| 6.1.4 | Container hardening: non-root users, read-only root filesystems, dropped capabilities, `no-new-privileges`, memory and CPU limits | M | | ☐ |
| 6.1.5 | Web hardening: HTTPS at the proxy with a real certificate and a public host name (`CUBEBI_PUBLIC_HOST`, added to `CUBEBI_ALLOWED_HOSTS`), `Strict-Transport-Security` for that name only; rate limits on sign-in and APIs; request size limits. The Content-Security-Policy and the other security headers arrive with task 1.1.5. From epic 1.3: re-check ADR 0025's cookie risks with HTTPS (including point 3's `Partitioned` route, which the `__Host-` prefix does not close), rename the session cookie `__Host-cubebi_session`, remove `openid-client`'s `allowInsecureRequests`, require an `https://` public URL, re-check Safari and Firefox, and re-check the `[::1]` risk of decision D-1.3-i once there is a real host name | M | 1.1.5 | ☐ |
| 6.1.6 | Secrets: rotation runbook for every key in `.env`; no secret in logs (checked by a test). The runbook names every key. A source test rejects secret environment values in console calls, and Cube proxy errors drop URL passwords. | S | | ✅ |
| 6.1.7 | Independent security review of the finished code; no open high-severity findings at release | M | 6.1.2 | ☐ |

### 6.2 Backup, restore and upgrades

| ID | Task | Size | Depends on | Status |
|---|---|---|---|---|
| 6.2.1 | `scripts/backup.sh` and `scripts/restore.sh`: all databases, the Keycloak realm, the model repository, configuration; Cube Store is rebuilt, not backed up | M | | ☐ |
| 6.2.2 | Scheduled backups with retention; a restore drill onto a clean host, checked by `scripts/verify.sh` | M | 6.2.1 | ☐ |
| 6.2.3 | Upgrade procedure: version file, migrations run before services start, rollback steps; tested by upgrading from the previous tag | M | 1.1.2 | ✅ |
| 6.2.4 | Policy for upgrading pinned images (Cube, Postgres, Keycloak): bump, verify, release note | S | | ✅ |

### 6.3 Offline release bundle

| ID | Task | Size | Depends on | Status |
|---|---|---|---|---|
| 6.3.1 | Build script that produces a versioned bundle: all images as an archive, Compose files, migrations, default model, docs, checksums | M | | ✅ |
| 6.3.2 | Sign the bundle and publish a software bill of materials; verify Cube's own image signatures at build time | S | 6.3.1 | ☐ |
| 6.3.3 | `install.sh`: load images, generate secrets, start, seed, run `verify.sh` | M | 6.3.1 | ✅ |
| 6.3.4 | Install test on a clean virtual machine with networking disabled (AI off) | M | 6.3.3 | ✅ |
| 6.3.5 | Check that the UI loads nothing from the internet (fonts, icons, scripts) | S | | ✅ |

### 6.4 Observability

| ID | Task | Size | Depends on | Status |
|---|---|---|---|---|
| 6.4.1 | Structured JSON logs with a request ID that follows a request through proxy, platform, Cube and worker | M | | ☐ |
| 6.4.2 | Metrics endpoint for the platform, worker and agent; log rotation and disk-usage guidance | S | 6.4.1 | ☐ |

### 6.5 Performance and sizing

| ID | Task | Size | Depends on | Status |
|---|---|---|---|---|
| 6.5.1 | Load test: a realistic mix of dashboard views for a target number of concurrent users; record the results | M | | ✅ |
| 6.5.2 | Tune query concurrency, connection pools and Cube Store; publish a sizing guide (users → CPU, memory, disk) | M | 6.5.1 | ☐ |
| 6.5.3 | Front-end performance: bundle splitting, lazy-loaded chart library, large-table virtualisation. The chart library is brought forward to Phase 2 (plan 2.6 charts, package 5, D-2.6-j); pages one by one, ECharts in parts and compression in the proxy stay here | S | | ✅ |

### 6.6 Documentation and release

| ID | Task | Size | Depends on | Status |
|---|---|---|---|---|
| 6.6.1 | Complete the guides: user, modeler, administrator, operator; every setting in the configuration reference | L | | ☐ |
| 6.6.2 | The docs site served from the stack itself, so it is available offline | S | | ✅ |
| 6.6.3 | Accessibility pass on the main flows (keyboard, contrast, screen reader) | M | | ✅ |
| 6.6.4 | Third-party notices (the licence file itself is task 1.8.6); a standing check of `LICENSE`'s hash; a check that no Cube documentation or branding ships in the product | S | | ☐ |
| 6.6.5 | Release notes, version tag `v1.0.0`, final build-log entry | S | all | ☐ |

## Exit criteria

1. A fresh machine with no internet installs from the bundle and passes `scripts/verify.sh`.
2. A restore from last night's backup onto a clean host passes `scripts/verify.sh` and shows the same content.
3. An upgrade from the previous tagged version keeps all content and passes `scripts/verify.sh`.
4. The security review has no open high-severity findings.
5. The load test meets the target agreed at the start of the phase, and the sizing guide is published.

## Change log

- 2026-12-02: Page created.
- 2026-12-03: Task 6.1.5 takes over HTTPS, the public host name and `Strict-Transport-Security` from task 1.1.5,
  by the owner's decision (see the phase 1 change log).
- 2026-12-05: Task 6.1.5 gains the five items the epic 1.3 plan carries to it (`docs/plans/1.3-sign-in.md`, "Carried
  to later epics"; decisions D-1.3-g and D-1.3-j, package 2 step 1): re-check ADR 0025's cookie risks with HTTPS, the
  `__Host-` cookie prefix, removing `allowInsecureRequests`, an `https://` public URL, Safari and Firefox, and (from
  revision 3, D-1.3-i) the `[::1]` risk once there is a real host name.
- 2026-12-06: Task 6.1.5's re-check of ADR 0025's cookie risks names point 3's `Partitioned` route, which the
  `__Host-` prefix does not close (G1 pass 3 of epic 1.3 package 1, note 4).
