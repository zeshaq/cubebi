# Phase 1: Identity and the content model

**Milestone M1: Secure multi-user BI · Status: In progress (started 2026-12-03; epics 1.2 through 1.7 done, 1.1 and 1.8 in progress) · Rough effort: 5–7 weeks**

People sign in. What they can open is governed by folders and sharing; what data they see is governed by their
groups and attributes, enforced by Cube on every query. This phase blocks all later ones.

**Depends on:** Phase 0. **Research:** [06 Admin](/cloud-vs-core/findings/06-admin-ai-ops),
[02 Content](/cloud-vs-core/findings/02-explore-analyze), [03 Data modeling](/cloud-vs-core/findings/03-data-modeling)
(access policies).

## Epics and tasks

### 1.1 Engineering baseline

Before adding identity, give the codebase the structure it needs to grow safely.

| ID | Task | Size | Depends on | Status |
|---|---|---|---|---|
| 1.1.1 | Decide O1 and O2 (platform split, TypeScript) and record the ADRs | S | | ✅ |
| 1.1.2 | Versioned SQL migrations for `bi_app` (replace the startup `migrate()` and `db/init/sql/app.sql`), run by a one-shot container | M | 1.1.1 | ✅ |
| 1.1.3 | Test harness: unit tests, API tests against the Compose stack, and a CI workflow that builds images, starts the stack and runs `scripts/verify.sh` | M | 1.1.1 | ✅ |
| 1.1.4 | Create `platform/` (control-plane service) from `web/server`; `web/` keeps the React client. Lint, format and type-check in CI | M | 1.1.1 | ✅ |
| 1.1.5 | `cubebi-proxy` (Caddy): one origin for UI, API and Keycloak, on plain HTTP on localhost; security headers. HTTPS, a public host name and `Strict-Transport-Security` are part of task 6.1.5 | M | 1.1.4 | ✅ |
| 1.1.6 | Close the items deferred from the Phase 0 review: a `verify.sh` check with a time dimension, accurate wording on when partial totals occur, and no docs deploy on tag pushes | S | | ✅ |
| 1.1.7 | Former second builder integration (retired 2026-12-23, ADR 0026) | M | 1.1.3 | ✅ |
| 1.1.8 | Parallel builders: one git worktree per independent package, numbered throwaway copies (`rehearse-rebuild.sh --slot N`), the fingerprint guard per worktree and the push/fetch freeze limited to branches with an agent running. Merges, deploys and G3 stay serial | M | 1.1.7 | ✅ |
| 1.1.9 | No superuser session in database `bi_app` runs code of the `bi_app` role: every `psql … -U cubebi_admin -d bi_app` that the scripts and the runbooks open (`scripts/verify.sh`, `scripts/test-restore-runbook.sh`, `scripts/test-api.sh`, `scripts/rehearse-rebuild.sh`, and the restore runbook's blocks in `docs/runbooks/backup-restore.md`, the restore's and the put-back's `DELETE FROM public.sessions` included) runs as a role without superuser rights, or reads only system catalogues with a search path of `pg_catalog`; its plan lists every such session it finds, so that an operator, function, trigger or view planted by someone holding the `bi_app` credential, or carried in a dump, cannot run with the superuser's rights (G1 pass 3 of plan 1.7 package 1, S2, reworded after pass 4's S1; added on the owner's behalf, 2026-12-15, D-1.7-f) | S | 1.7.1 | ✅ |
| 1.1.10 | A browser driver for interface checks, kept in the repository: one script that drives headless Chrome against a slot's copy (signs in as the demo users, runs each page's checks, takes the light and dark screenshots), so that an interface package adds its checks to it and no longer writes a driver of its own in a scratch folder. Its plan also decides the shorter proof for a fix round that changes only the client: which checks stand in for the full rehearsal in that round, with the full rehearsal and CI still run on the head that is merged (added on the owner's word, 2026-12-18, from the measured cost of epic 2.0's builds). Carried here from plan 1.4 package 10: whether the API tests' session cases need to be faster, and the time of CI's `restore` job (26m56s of 35 minutes) | M | | ✅ |
| ~~1.1.11~~ | ~~Trial of a cheaper Claude model as builder: one light- or standard-tier package built through a second builder definition on Claude Sonnet, under the same limits, guards and gates as `opus-builder`, with its fix rounds and its cost compared with an Opus build of the same size; security-tier packages stay with `opus-builder`. It changes the rule that a builder is `opus-builder` or Kimi (`CLAUDE.md`, the operating model, ADR 0017), so it is planned and reviewed at the security tier (added on the owner's word, 2026-12-18)~~ Moved 2026-12-22 to the [backlog](backlog) on the owner's word | ~~S~~ | | retired |
| 1.1.12 | Shorten `CLAUDE.md`, which every agent loads whole: the long notes on each command move to a reference page it links to; no rule, limit or merge condition is removed or reworded. Security tier, because the file holds the rules; after 1.1.10 (added on the owner's word, 2026-12-18) | S | | ✅ |
| 1.1.13 | Nine build slots instead of three, building ahead on a finished package before it is merged, packages with disjoint files side by side whatever they change, and documentation merged while agents work (added on the owner's word, 2026-12-22) | M | 1.1.8 | ✅ |
| 1.1.14 | Three API faults: a null report description, an id above 2147483647 and a fractional query-log `limit` answer 400 and name the value, instead of 500 (added on the owner's word, 2026-12-22; plan 2.7, "API faults") | S | 1.6.2 | ✅ |
| 1.1.15 | Lightweight Codex development: project and optional agent configuration, direct build/test/PR loop, with Claude compatibility and deferred comprehensive review before DataMesh production (owner decision 2026-12-23). | S | 1.1.8 | ✅ |

### 1.2 Keycloak

| ID | Task | Size | Depends on | Status |
|---|---|---|---|---|
| 1.2.1 | Add `cubebi-keycloak` (pinned image, own `keycloak` database in `cubebi-db`, no published port): sign-in pages through `cubebi-proxy` at `/auth` on 18450, the admin console only on a second proxy listener on `127.0.0.1:18456`; the `keycloak` database backed up and restored like `bi_app` | L | 1.1.5 | ✅ |
| 1.2.2 | Realm `cubebi` as numbered, idempotent scripts in git, applied by a one-shot container on every deploy and checked against the live realm: the platform client, roles, the user profile, token mappers for groups and attributes | M | 1.2.1 | ✅ |
| 1.2.3 | Demo users, groups and attributes for the sample data (for example `country`, `finance`), created by a seed script | S | 1.2.2 | ✅ |
| 1.2.4 | Password policy, brute-force protection, optional MFA; runbook for LDAP/AD federation | S | 1.2.2 | ✅ |
| 1.2.5 | The live Cube runs its configuration and model from an image built at deploy time, not from the working tree (`cube/` is no longer mounted); built before 1.2.1 | S | 1.1.5 | ✅ |

### 1.3 Sign-in and sessions

| ID | Task | Size | Depends on | Status |
|---|---|---|---|---|
| 1.3.1 | OIDC authorization-code flow with PKCE in the platform; callback, logout, token refresh | M | 1.2.2 | ✅ |
| 1.3.2 | Server-side sessions in Postgres; HTTP-only, SameSite cookies; CSRF protection on state-changing requests | M | 1.3.1 | ✅ |
| 1.3.3 | Every platform route requires a session; the UI redirects to sign-in and shows the user menu | S | 1.3.2 | ✅ |
| 1.3.4 | Session expiry, idle timeout and "sign out everywhere" | S | 1.3.2 | ✅ |

### 1.4 Per-user data security

| ID | Task | Size | Depends on | Status |
|---|---|---|---|---|
| 1.4.1 | Mint a short-lived Cube JWT per user: `sub`, `cubeCloud.groups`, `cubeCloud.userAttributes`. Remove the shared service token from the proxy | M | 1.3.2 | ✅ |
| 1.4.2 | Access policies on the sample model: a row filter by user attribute and a masked member for non-finance groups | M | 1.4.1 | ✅ |
| ~~1.4.3~~ | ~~Per-user SQL API: `checkSqlAuth` validates personal access tokens against the platform; remove the shared user~~ Retired 2026-12-12 (O17): on DataMesh, SQL tools reach governed data through DataMesh; see 1.4.10 | ~~M~~ | | retired |
| ~~1.4.4~~ | ~~Personal access tokens: create, list, revoke; hashed at rest~~ Retired 2026-12-12 (O17) | ~~S~~ | | retired |
| 1.4.5 | API scopes per role with `contextToApiScopes` (who may use `meta`, `data`, `sql`, `jobs`). Carried into this package, the next at the security tier (epic 2.0's closing review, 2026-12-18): the descriptions of `tests/web/` in `CLAUDE.md`, `docs/guide/workflow.md` and the header of `ci.yml` name only the first two test files | S | 1.4.1, 1.5.1 | ✅ |
| 1.4.6 | "View as" for admins (security-context testing: the admin chooses a role, groups and a country, not a person; plan 1.4, D-1.4-x), audited; on CubeBI's own data only (O18). Built in three packages of plan 1.4: the server part (package 8), the API tests in CI jobs of their own (package 10, which answers the CI time of package 8), then, after the browser driver (plan 1.1 package 9, the first part of 1.1.10), the client part (package 9), which ticks the task. Package 8 (the server part: the routes, the session's context, the audit records, the API tests) is built ([ADR 0036](/decisions/0036-view-as)); package 9 (the entry, the panel, the banner and the other tabs; [View as](/guide/view-as)) ends the task | M | 1.4.1, 1.7.1 | ✅ |
| 1.4.7 | Authorisation test matrix: users × queries across REST and cubesql on CubeBI's own data, run in CI; the governed path is proven by DataMesh's own journey run against CubeBI | M | 1.4.2, 1.4.10 | ✅ |
| 1.4.8 | The identity provider as settings, so that CubeBI can sign in through DataMesh's: every endpoint, the client, the certificate authority, the cookie name and the claim and group names are settings; CubeBI's own Keycloak stays the default for development, CI and the copies (O11, O16). The live switch is 5.10.5. Carried from 1.4.5's review (G1, 2026-12-19): the comments in `scripts/verify.sh` that still say the access identities' tokens hold only the subject, the groups and the country (they also hold the role `developer`), and the advice to roll the platform and Cube back together, which belongs in a runbook | M | 1.3.1 | ✅ |
| ~~1.4.9~~ | ~~Governed measures through DataMesh's measures service, asked as the person~~ Moved 2026-12-12 to task 5.10.3 (O21) | ~~L~~ | | retired |
| 1.4.10 | Remove CubeBI's shared SQL login and its published port from the live stack; `cubesql` through the REST API stays, per user (O17) | S | 1.4.1 | ✅ |

### 1.5 Roles and administration

| ID | Task | Size | Depends on | Status |
|---|---|---|---|---|
| 1.5.1 | Built-in roles (Admin, Developer, Explorer, Viewer) and a permission matrix in code, enforced by middleware | M | 1.3.2 | ✅ |
| 1.5.2 | Decide O3. Admin area: users, groups and attributes (read-only lists, with links to Keycloak for changes) | M | 1.5.1 | ✅ |
| 1.5.3 | Runbook: adding users, groups and attributes; mapping them to access policies | S | 1.5.2 | ✅ |

### 1.6 Content model

| ID | Task | Size | Depends on | Status |
|---|---|---|---|---|
| 1.6.1 | **Reports** become the central object: migrate `charts` to `reports` (query as JSON or Semantic SQL, visual config, owner, timestamps, version counter); dashboards reference reports | M | 1.1.2 | ✅ |
| 1.6.2 | Folders: tree, create, rename, move, delete (decide and record the delete rule); a home page that lists them | M | 1.6.1 | ✅ |
| 1.6.3 | Content permissions: view / edit / full access, granted to users or groups, inherited from folders (closest folder wins), capped by role | L | 1.6.2, 1.5.1 | ✅ |
| 1.6.4 | Share dialog; "shared with me"; clear 403 pages | M | 1.6.3 | ✅ |
| 1.6.5 | Tests proving content access never widens data access (a shared dashboard still shows only the viewer's rows) | S | 1.6.3, 1.4.7 | ✅ |

### 1.7 Audit

| ID | Task | Size | Depends on | Status |
|---|---|---|---|---|
| 1.7.1 | `audit_log` table and writer: sign-in and sign-out, content changes and refusals by role; the writer that permission changes (1.6.3) and admin actions (1.5.2) use when they arrive (token creation dropped with O17: personal access tokens were retired) | M | 1.3.2, 1.5.1 | ✅ |
| 1.7.2 | Admin page to search the audit log; the query log shows real user names | S | 1.7.1 | ✅ |
| 1.7.3 | Keycloak admin events on in realm `cubebi`: a numbered realm script (ADR 0023) that turns them on, so role and group changes made in Keycloak's admin console are recorded; its plan decides whether the details (representations) are kept, given what they can hold, and how long Keycloak keeps the events; `verify.sh` checks the setting; ADR 0032 says what the events record and what they do not (with representations off, which role, group or attribute value changed is not recorded), and the rest stays open under 1.8.9 (added on the owner's word, 2026-12-15; reworded after gate P of plan 1.7 package 3) | S | 1.7.1 | ✅ |

### 1.8 Documentation and close-out

| ID | Task | Size | Depends on | Status |
|---|---|---|---|---|
| 1.8.1 | Update architecture, getting started, configuration reference and the rebuild runbook (Keycloak, proxy, new env keys, new ports) | S | all | ✅ |
| 1.8.2 | Extend `scripts/verify.sh`: unauthenticated requests rejected; a restricted demo user sees only their rows | S | 1.4.7 | ✅ |
| 1.8.3 | Build-log entry and ADRs for the phase; tick this page | S | all | ☐ |
| 1.8.4 | A page on the docs site showing the roadmap as a tree (phase, epic, task) with progress, generated from these pages, and explaining the levels including work packages (added on the owner's word, 2026-12-04) | S | | ✅ |
| 1.8.5 | A progress page on the docs site: how much of the roadmap is done, by task count and by size-weighted effort, per phase and per epic, generated from these pages (added on the owner's word, 2026-12-06) | S | 1.8.4 | ✅ |
| 1.8.6 | Licence: Apache-2.0 (`LICENSE`, a short notice in the README and on the docs site) (O19) | S | | ✅ |
| 1.8.7 | A security page: what protects data in CubeBI (the per-user Cube token, the views' access policies and masking, the query hook's refusals, the closed SQL login), the trust boundaries, what must never change, and the known gaps, each linked to its ADR; and `SECURITY.md`, how to report a vulnerability in this public repository (added on the owner's word, 2026-12-14) | S | 1.4.7 | ✅ |
| 1.8.8 | The architecture and semantic-model guides brought up to date with epic 1.4: per-user tokens, access policies and masking, the query hook, the closed SQL login, and how to add a view or measure safely (every view carries a policy) (added on the owner's word, 2026-12-14) | S | 1.4.7 | ✅ |
| 1.8.9 | A [known-limitations page](/guide/limitations): every accepted gap, carried note and "answered, not changed" item of the plans and reviews, each with its source and the task that would close it, and a step of the workflow that keeps it current (added on the owner's word, 2026-12-14) | S |  | ✅ |
| 1.8.10 | Releases: a changelog, release notes for each release, an upgrade guide for an existing install, and, for an operator who builds CubeBI from a pinned commit, the build steps, lock files and a list of everything downloaded (added on the owner's word, 2026-12-14) | M |  | ✅ |
| 1.8.11 | A private record, outside this public repository, of the details of the environments CubeBI is deployed into (addresses, names, contacts), kept in DataMesh's own private repository (O23) with a rule for who keeps it current; the repository says only that it exists (added on the owner's word, 2026-12-14) | S |  | ☐ |
| 1.8.12 | A developer guide: a module map of the platform service and the web client; how to add a route, a page, a migration, a realm script or a `verify.sh` check; and the request and response formats of the HTTP API (added on the owner's word, 2026-12-14) | M |  | ✅ |
| 1.8.13 | Docs that people can read: `docs/reference/configuration.md` split into the operator's reference and the test and tooling reference, and a short contributor guide (`CONTRIBUTING.md`) that sums up the working rules for a person rather than an agent (added on the owner's word, 2026-12-14) | M |  | ✅ |

## Exit criteria

1. Nothing in the API is reachable without signing in, apart from the health check and the two sign-in routes; the
   client's built files (code, no data) are served to anyone and show nothing until the person has signed in. Until
   task 6.1.5 (HTTPS) this keeps out anyone who reaches the app through its address, but not another user of the
   same host who can run a listener on a loopback port, because browsers send a host's cookies to every port of it
   (ADR 0025); task 6.1.5 re-checks it.
2. A demo user limited to one country sees only that country's rows in Explore, on dashboards and through `cubesql`
   on CubeBI's own data; the test matrix in CI proves it (O17). Governed data on DataMesh is Phase 5's track 5D (O21).
3. A member masked for a group never appears unmasked for that group through any API.
4. Sharing a dashboard with a user gives them the dashboard, not more data.
5. Sign-ins, permission changes and admin actions appear in the audit log.
6. A fresh clone plus the rebuild runbook reproduces all of the above, and `scripts/verify.sh` passes.

## Out of scope for this phase

SCIM provisioning, custom roles, a full in-app user administration, SAML set-up guides for specific identity
providers. See the [backlog](backlog).

## Phase 1 verification

For the local part of 1.8.3, see the [standalone results](standalone#phase-1-identity-and-content).
For the shared phase, check the [security evidence](/guide/security) against the exit criteria on this page.
Record the rebuild, API and browser results for the same commit in the build log. Review the decision records
for identity, row access, masking, sharing and audit. Confirm the private record for 1.8.11 with DataMesh
before closing the phase. Keep environment details in that private record.
On 2026-12-26 the owner confirmed that verification of this record is still pending.
See the [candidate review](/history/datamesh-review) for the local checks.

## Change log

- 2026-12-02: Page created.
- 2026-12-02: 1.1.5 now notes the web app's `Host` allow-list (`CUBEBI_ALLOWED_HOSTS`), added after the Phase 0 G3 review.
- 2026-12-03: Added task 1.1.6 with the owner's agreement: the session report of 2026-12-03 said Phase 1 would
  start with these deferred items, and the owner replied "start phase 1". Decisions O1 and O2 are made (the
  defaults: a separate platform service, TypeScript for new code), on the same exchange.
- 2026-12-03: Task 1.1.5 amended by the owner's decision: the proxy serves plain HTTP on localhost for now, and
  HTTPS with a public host name moves to task 6.1.5. Reason, raised at gate P: a local certificate authority would
  have to be trusted in the owner's browser, and its key would sit in a Docker volume on a shared host.
- 2026-12-03: Tasks 1.2.1 and 1.2.2 amended by the owner's decisions, asked after the research for the epic's plan
  showed that "localhost port 18456" and ADR 0021 (the proxy as the single entry) could not both stand: Keycloak
  publishes no port; its sign-in pages go through the proxy at `/auth` and its admin console only through a second
  proxy listener on `127.0.0.1:18456` with the same host check; the `keycloak` database is backed up from this epic
  on (not from task 6.2.1), because it will hold users and credentials; and the realm is kept as versioned scripts
  applied on every deploy, because a realm file is imported only on the first start and later edits would never
  reach an install. Task 1.2.1 grows from M to L. Plan: `docs/plans/1.2-keycloak.md`.
- 2026-12-03: Task 1.2.5 added on the owner's word ("yes", answering whether to add it). The live `cubebi-cube` and
  `cubebi-cube-refresh` mounted `./cube` from the repository folder, so a checked-out branch or a half-finished edit
  would go live the next time Cube restarted, without review or deploy. Built first in epic 1.2 (package 0 of
  `docs/plans/1.2-keycloak.md`).
- 2026-12-04: Task 1.8.4 added on the owner's word ("can you make a tree like page in the doc site explaining the
  roadmap"): a page showing the roadmap as a tree, generated from the phase pages. Plan: `docs/plans/1.8-documentation.md`.
- 2026-12-05: Exit criterion 1 reworded by decisions D-1.3-b and D-1.3-j of the epic 1.3 plan, taken under the owner's
  standing approval of 2026-12-04: the client's built files are not behind sign-in (they hold no data), and until task
  6.1.5 the criterion does not cover other users of the same host. Task 6.1.5 re-checks it. Plan:
  `docs/plans/1.3-sign-in.md`.
- 2026-12-06: Task 1.8.5 added on the owner's word ("can you keep that table in the site, with a little more
  detail", about a table of how much of the roadmap is done): a progress page generated from the phase pages, beside
  the tree. Plan: `docs/plans/1.8-documentation.md`, package 2.
- 2026-12-08: Tasks 1.3.2 and 1.3.3 completed by package 4 of `docs/plans/1.3-sign-in.md`. The owner answered
  "dont wait for me deploy" (replacing the old wait for a hand-created live user) and "yes" to the once-only realm-driver
  first administrator. Every route is now behind a session except the four public pairs; CSRF applies throughout, the
  client signs in/out, and `cubebi-realm` creates `owner` once with a temporary password.
- 2026-12-09: Task 1.3.4 completed by package 5 of `docs/plans/1.3-sign-in.md`. Sessions now end after 30 minutes idle;
  "Sign out everywhere" deletes and revokes every session of the user, and a per-user cut-off makes later sign-ins require
  a fresh password. Migration `0003_sign_out_everywhere.sql` was added; its live rollback requires the owner-decided restore.
- 2026-12-08: Task 1.1.7 added on the owner's word ("yes", to using Kimi Code as a builder with Fable keeping every
  review, to save Claude usage). Plan: `docs/plans/1.1-engineering-baseline.md`, package 7.
- 2026-12-11: Task 1.1.8 added on the owner's word ("yes add the task and plan it after package 7", to running
  builders in parallel on independent packages). It loosens the builder limits and the fingerprint guard, so its plan
  is security tier and states that agreement. Planned after package 7 of `docs/plans/1.1-engineering-baseline.md` merges.
- 2026-12-11: Task 1.1.7 completed by package 7 of `docs/plans/1.1-engineering-baseline.md` (pull request #26).
- 2026-12-12: Task 1.1.8 completed by package 8 of `docs/plans/1.1-engineering-baseline.md` (pull request #28).
- 2026-12-12: Epic 1.4 reshaped for DataMesh on the owner's word (O16 to O19): tasks 1.4.8 (sign-in through DataMesh's
  identity provider), 1.4.9 (governed measures through DataMesh) and 1.4.10 (remove the shared SQL login) added;
  1.4.3 and 1.4.4 retired; 1.4.6 limited to CubeBI's own data; 1.4.7 and exit criterion 2 reworded; task 1.8.6
  (licence, Apache-2.0) added.
- 2026-12-12: Task 1.8.6 completed by package 3 of `docs/plans/1.8-documentation.md` (the licence, Apache-2.0). Open decision O20 recorded (the live CubeBI as an application package run by DataMesh).
- 2026-12-12: O20 and O21 decided on the owner's word: the live CubeBI runs as a package DataMesh runs, and joining DataMesh is Phase 5's track 5D (epic 5.10). Task 1.4.9 moved to 5.10.3; 1.4.8 reworded (it closes with the settings; the live switch is 5.10.5); exit criterion 2 keeps CubeBI's own data.
- 2026-12-14: Tasks 1.8.7 to 1.8.13 added on the owner's word ("yes, add them as tasks under 1.8", after the
  orchestrator's review of the documentation for future development and maintenance): a security page and
  `SECURITY.md`; the architecture and semantic-model guides for epic 1.4; a known-limitations page; releases (changelog,
  release notes, upgrade guide, building from a pinned commit); a private record of deployment details outside this
  repository; a developer guide; and docs split and summed up for people. They are planned in `docs/plans/1.8-documentation.md`
  after task 1.4.7.
- 2026-12-14: Task 1.8.11's record lives in DataMesh's own private repository (O23), and production waits for Phase 1
  to be complete (O22), both on the owner's word.
- 2026-12-14: Task 1.7.1's wording: "token creation" dropped (O17 retired personal access tokens) and "refusals by role"
  added, as plan 1.4 announced and plan 1.7 sets out.
- 2026-12-14: Task 1.7.1 reworded again after gate P pass 1 of plan 1.7: permission changes and admin actions are
  written through its writer by 1.6.3 and 1.5.2; it depends on 1.5.1 as well.
- 2026-12-15: Task 1.7.3 added on the owner's word ("yes, add the admin events task"): plan 1.7 found that nothing
  records role and group changes made in Keycloak's console, because realm `cubebi` has admin events off.
- 2026-12-15: Task 1.1.9 added by the orchestrator on the owner's behalf, under the owner's instruction of the same day
  ("if there is a question, take your recommended answer"; plan 1.7, D-1.7-f), from G1 pass 3 of plan 1.7 package 1.
- 2026-12-15: Task 1.7.3's wording: it narrows the gap rather than closing it, as gate P of plan 1.7 package 3 found
  (passes 1 and 2); the events do not record which role, group or attribute value changed.
- 2026-12-18: Tasks 1.1.10 (a browser driver for interface checks in the repository, with the shorter proof for
  client-only fix rounds), 1.1.11 (trial of a cheaper Claude model as builder for one light- or standard-tier package)
  and 1.1.12 (a shorter `CLAUDE.md`) added on the owner's word ("yes to all", to the orchestrator's recommendations on
  keeping the builders' token use down). They are process tasks: no exit criterion of the phase names them. The
  owner also answered D-1.4-k and D-1.4-l for task 1.4.5 the same day (plan 1.4, revision 12), so its build may start.
- 2026-12-19: Task 1.4.5's review (G1, security) left two small items, carried on task 1.4.8, the next package that
  changes `scripts/verify.sh`.
- 2026-12-19: Task 1.4.5 completed by package 7 of `docs/plans/1.4-data-security.md` (pull request #54), live the same day.
- 2026-12-19: Task 1.4.6 reworded and split (plan 1.4, revisions 16 and 17, packages 8 and 9): the admin chooses a security
  context (a role, groups and a country), not a person (D-1.4-x, taken for the owner under the standing instruction);
  the server part is built first, the client part after task 1.1.10.
- 2026-12-19: Task 1.4.6's first package (plan 1.4 package 8, the server part) left two small items from its review
  (G1, security, pass 2), carried to the next package that changes the platform's files (task 1.7.2 as planned): the
  comment at `cubeIdentity()` that a null country key "means nobody has a country" gains the view-as exception, and the
  security page's `file:line` references get a check kept in the repository (the fix round's lived in a scratch
  folder), so that added lines cannot make them stale unnoticed.
- 2026-12-19: Task 1.4.6's server part (plan 1.4 package 8) merged (pull request #60) and live the same day. CI's
  `stack` job took 25m35s on its head, against a limit of 30 minutes: the plan of task 1.1.10 also decides where the
  API programs run in CI, so that the job stays clear of its limit on a slow runner.
- 2026-12-19: The CI time of task 1.4.6's server part is answered by a package of its own (plan 1.4 package 10: the
  API tests in two CI jobs), built next, and no longer by the plan of task 1.1.10. A `stack` job over 25 minutes
  means a plan revision before the merge (plan 1.5 package 1); the server part was merged with 25m35s before that
  revision was written, which the orchestrator recorded as its mistake and reported to the owner.
- 2026-12-19: Plan 1.4 revision 20 (gate P pass 13 on package 10): the limits of CI's `stack` and `api` jobs become the
  line past which a plan revision is due, so an overrun fails CI. Two questions go to the plan of task 1.1.10: whether
  the session cases need to be faster, and the time of CI's `restore` job (26m56s of 35 minutes).
- 2026-12-19: Task 1.4.6's second package built (plan 1.4 package 10): the API tests leave CI's `stack` job and run in two
  jobs of their own, `api (core)` and `api (roles)`, whose limits, like `stack`'s, are the line past which a plan revision
  is due. It ticks nothing; the client part (package 9) is still to come, after task 1.1.10.
- 2026-12-19: Plan 1.4 package 10 left three small items from its review to the next change of `scripts/test-api.sh` or
  `scripts/slots.sh`: a permanent test that the scan of the audit records finds a planted value (the cases were run once,
  from a scratch folder), the refusal's text checked in the self-test's older address cases, and one header sentence of
  `test-api.sh` ("before anything else is done") that is no longer exact. The security tier's path list in the
  [workflow](/guide/workflow) should also name `scripts/test-api.sh`, which now decides what CI runs.
- 2026-12-20: Plan 1.4 package 10 merged (pull request #63): CI runs nine jobs, `stack` took 7m46s and the two `api` jobs
  12m57s and 11m17s. Task 1.1.10 planned as package 9 of plan 1.1; its plan answers the two questions carried to it
  (neither the session cases nor `restore` needs work now).
- 2026-12-20: Task 1.1.10 split in two packages of plan 1.1: package 9 (the browser driver) goes ahead; package 10 (a quick
  copy and the shorter proof of a client-only fix round) waits for the owner, because it adds a form to a builder limit
  (D-1.1-u2).
- 2026-12-20: The owner agreed to the quick copy for builders (D-1.1-u2), so package 10 of plan 1.1 no longer waits for a
  decision; it is built after package 9. The client part of "view as" (1.4.6) needs package 9 only, not the tick of 1.1.10.
- 2026-12-20: Task 1.1.10's first package built (plan 1.1 package 9): `./scripts/test-ui.sh` and `tests/ui/`, run by every
  rehearsal. It ticks nothing; package 10 (the quick copy and the short proof) does.
- 2026-12-20: The browser driver's first runs found three faults of the client, carried to the client part of "view as" (1.4.6, plan
  1.4 package 9): the dashboard's "More actions" menu opens off the left edge at 390 px; the donut legend is too dark in the dark
  theme; axis labels collide at 390 px.
- 2026-12-20: The browser driver (plan 1.1 package 9, the first part of 1.1.10) merged (pull request #65). The owner answered the open points
  of package 10 the same day. Gates wait until 2026-12-24: the reviewer's model is over its usage limit, so no plan or
  package can be approved before.
- 2026-12-20: The gates do not wait until 2026-12-24 after all: on the owner's word the reviewer runs as a separate process with an API
  key, with the same definition and model. Package 10 of plan 1.1 (the quick copy) is approved at gate P.
- 2026-12-20: Task 1.1.10 done (plan 1.1 packages 9 and 10: the browser driver, pull request #65; the quick copy and the short proof, #68). The client
  part of "view as" (1.4.6, plan 1.4 package 9) is approved at gate P and built next.
- 2026-12-20: Task 1.7.2 built (plan 1.7 package 2): the audit search for Admins, the user names in the query log, and CI's API
  tests in four jobs (`core`, `roles`, `audit`, `view-as`). With it the two small items carried from 1.4.6 (the comment at
  `cubeIdentity()`, the check of the security page's references), and, of the three that plan 1.4 package 10 carried to the next
  change of `scripts/test-api.sh` or `scripts/slots.sh`, the header sentence. The other two were taken in its fix round 1
  (2026-12-21): a permanent test that the scan of the audit records finds a planted value (in every run of
  `scripts/test-api.sh`), and the refusal's text in the older address cases of the self-test of `scripts/slots.sh`. None of
  the three is carried any more.
- 2026-12-21: Task 1.1.9 built (plan 1.1 package 11, [ADR 0038](/decisions/0038-ops-read-role)): no script or runbook opens `bi_app` as
  the superuser; reads run as the new role `cubebi_ops`, everything else as `bi_app`, and two checks of `verify.sh` keep it so.
- 2026-12-22: Task 1.1.11 (the trial of a cheaper builder model) moved to the [backlog](backlog) on the owner's word: it exists to
  save usage, which is not short now, and it would hold up the phase. The rest of the phase is planned for up to three builders
  at a time. The owner agreed to one exception to "Parallel packages": docs-only packages may run beside a package with a
  migration, for 1.8.8 and 1.8.12 beside 1.6.2, and 1.8.10 beside 1.6.3 (plan 1.6, D-1.6-j).
- 2026-12-22: Task 1.1.13 added on the owner's word. They agreed to five changes of the working rules, to get more done early:
  (1) nine build slots instead of three; (2) building ahead: the next package starts on a finished one before that one is merged, and is
  updated and proven again when a review changes it; (3) packages that share no files run side by side, also when one of them changes the
  database, CI or the guard scripts, with one database change in work per chain; (4) documentation pull requests are merged while agents
  work, live deploys still wait for a pause; (5) a standing acceptance of a failed fingerprint comparison when the orchestrator can prove that one of its own
  agents caused it and that nothing was harmed, each one reported. The rules pages change with the task, at the security
  tier; until then the changes rest on this entry. Planning of phases 2 to 4 starts at once; what is built of it waits as open pull requests for the tag of phase 1.
- 2026-12-22: First half of task 1.1.13 built (plan 1.1 package 12, [ADR 0042](/decisions/0042-nine-slots-and-building-ahead)): nine slots in the
  scripts and guards, the guard copies from `origin/main`, tickets and a free-disk line for rehearsals. The rules pages are package 13, which ticks the task.
- 2026-12-22: Task 1.8.12 built (plan 1.8 package 6): the [developer guide](/guide/developer) and the [HTTP API](/reference/http-api)
  page. Their sidebar entries wait for the first later package that opens the site's configuration (follow-up F1 of plan 1.8).
- 2026-12-22: Task 1.8.8 built (plan 1.8 package 5): the architecture guide follows a request from a person to their rows, and the
  semantic-model guide says who sees what and how to add a measure, a dimension or a view without showing anyone more.
- 2026-12-22: The owner answered the open questions of the plans ("yes to all", each with its reasons and risk before them):
  (1) the failed fingerprint comparison of slot 0 after gate P of the plans of phases 1 to 4 is accepted, and the same cause for the three builds
  then running (1.6.2, 2.6.7, 4.5.1): another session of the owner's fetched in the main checkout at 13:09, which moved `origin/main` and
  remote-tracking refs; the other refs were the orchestrator's own logged commits and pushes; (2) gate P pass 2 of plans 2.3, 2.6 (tables) and 2.8
  counts, though each reviewer wrote one scratch file outside the repository; (3) scheduled jobs and alerts may use access rights confirmed within
  the last 24 hours while a person is signed out (plan 4.4); (4) a 15-minute key, approved in the browser, for the command-line dashboard tool (plan 2.8,
  Q1); (5) task 1.1.14 added, built right after folders; (6) the three readings of plan 1.1 package 13: the objects-only fetch of `main` while agents
  work, a review that counts after a failed comparison whose cause is proven harmless and lies outside what was reviewed, and packages without shared files side
  by side also when they change the Docker setup, the agents' instructions or the rule pages.
- 2026-12-23: The owner changed the models: "I dont want to use fable anymore, replace fable with opus5.6 xhigh and for regular works opus 5.6 low". From this
  day every review and gate runs on Claude Opus 5.6 at effort `xhigh` and every build on Claude Opus 5.6 at effort `low` (at every tier, as "regular works" is read here). The orchestrator sets both at
  each launch. Until the rules pages change with task 1.1.13 (plan 1.1 package 13, point 9), this entry replaces their sentences on the reviewer's model: a
  review counts when its report names Opus 5.6 and the launch's record shows `xhigh`. Nothing else about the gates changes, and reviews before this day stand.
- 2026-12-23: Task 1.1.14 built (plan 2.7, "API faults"): a null report description and a fractional query-log `limit` answer 400 and
  name the field. Ids above 2147483647 had been fixed by folders (1.6.2); their missing API cases were added.
- 2026-12-23: First half of task 1.6.3 built (plan 1.6 package 3, [ADR 0041](/decisions/0041-content-permissions)): view, edit and full access is
  stored and checked on every report, dashboard and folder. Everything stays open to everyone until the second half, package 4, lets
  people give and take access; that one ticks the task.

- 2026-12-23: The owner asked Codex to take over development and retain the Claude configuration for future reversion. Task 1.1.15 and plan 1.1 package 14 record the proposed transition. The previous Claude rehearsal was stopped on the owner’s instruction; the permissions work remains in slot 1.

- 2026-12-23: The owner approved the lightweight Codex development loop. Formal reviews, mandatory fingerprints, full per-package rehearsals and detailed model evidence are deferred to DataMesh production readiness (5.10.6). Claude remains available, and the former second builder was retired later that day; package 13 remains separately preserved.

- 2026-12-23: Completed task 1.6.3 (package 4): grant routes, exact people lookup, private API creation, deliberate adoption of folder access, access-aware controls and the associated audit records. The targeted content API and report browser checks passed. The share dialog follows in 1.6.4.

- 2026-12-23: 1.8.2 checks route coverage against the permission table. Data checks use demo-equivalent claims, without signing in as a demo user.
- 2026-12-23: Sharing and content refusal pages (1.6.4), data-policy proofs (1.6.5), Admin directory (1.5.2) and the [people runbook](/runbooks/people-and-access) (1.5.3). [ADR 0043](/decisions/0043-admin-directory) records the separate read-only client.

- 2026-12-23: The [Codex pool](/guide/workflow#source-builders-and-test-workers) separates 20 source builders from four reserved test workers. The original single-digit test resources and Claude workflow remain available. This does not close the remaining process work in 1.1.13.

- 2026-12-23: Task 1.8.13 split the [operator configuration](/reference/configuration) and
  [test and tooling](/reference/testing) references. Existing bookmarks still work. The contributor guide is in `CONTRIBUTING.md`.
- 2026-12-26: The owner retired Muse. All 32 source builder slots use Codex with GPT-6.3 Astra. Claude advisory review and the four test workers remain available.
- 2026-12-26: Task 1.1.3 split the realm suite into three parallel CI jobs alongside Keycloak. Local rehearsals still run the full sequence. Compare hosted timings before considering additional hardware.
- 2026-12-26: Task 1.1.3 added effort-based Codex routing, six concurrent pool builds by default, focused source excerpts, grouped advisory diffs and local builder token reporting by roadmap task. Measure savings on comparable completed work.
- 2027-01-02 · For 1.3.3 and 1.3.4, a late response from a previous session no longer starts sign-in after the user signs out. A current session that expires still redirects to sign-in.
- 2027-01-02 · For 1.8.3, fixed [commit rehearsals](/runbooks/rebuild) under a private caller umask. A fresh PostgreSQL container read the mounted initialization scripts and seeded 71,480 orders. The scratch directory and later private files retained their restricted permissions.
