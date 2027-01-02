# Platform design: self-hosted Cube Cloud on Cube Core

**Status:** accepted · **Date:** 2026-12-02 · **Background:** [Cloud vs Core research](/cloud-vs-core/)

CubeBI rebuilds Cube Cloud's product layer as services around an unmodified Cube Core. It runs entirely on the
customer's host. Optional features can contact a configured AI provider and SMTP server.

## Decisions

| # | Decision | Choice | Consequence |
|---|---|---|---|
| D1 | Deployment target | **Docker Compose on one host** | One `docker-compose.yml`, images pinned by digest, releases shipped as an offline bundle. No Kubernetes work for now. |
| D2 | Tenancy | **One organisation per install** | No tenant IDs in content tables and one Cube app ID. Data security comes only from groups and user attributes. |
| D3 | Identity | **Keycloak** | Local users, groups, attributes and MFA, with optional LDAP/AD federation later. The platform turns Keycloak identities into per-user Cube JWTs. |
| D4 | AI | **Messages API, agent loop hosted locally** | The [selected provider](/decisions/0077-ai-provider) can receive prompts, recent history and limited results. Tools and access checks run locally. The product works fully with AI turned off. |
| D5 | Engine | **Cube Core, unmodified** | Customisation only through `cube.js` hooks and the model. Cube upgrades are image bumps. |

### What "offline" means here

- **Offline operation** requires leaving external mail and AI off. Model calls use the selected host through a [restricted relay](/guide/network-isolation). Base services still have an outbound network route.
- **AI off = fully functional BI.** Explore, dashboards, deliveries and alerts never depend on the model.
- **Supply chain:** images come from a mirror registry and are pinned by digest. npm and Python dependencies are
  baked into images at build time, and Cube image signature verification remains a release requirement.

## Architecture

This diagram includes planned services. The [standalone profile](/runbooks/standalone) uses local PostgreSQL
and Keycloak. Its worker, agent, document renderer and mail relay are optional. The installation can run
without an external model provider or a model repository service.

```
 users ──► cubebi-proxy ──── React UI (built files): Explore · Workbooks · Dashboards · Chat · Admin
           (Caddy, single entry; TLS from task 6.1.5)
                │ /api, /cubejs-api             /auth (sign-in, 18450) and the admin console (18456)
                └───────────────────────────────┐        │
                                                ▼        ▼
 cubebi-keycloak ◄──── OIDC ────────── cubebi-platform (control plane, BFF)
                                        sessions, users/groups/attributes,
                                        reports, dashboards, folders, ACLs,
                                        audit log, mints per-user Cube JWTs
          ┌──────────────────┬──────────────────┼────────────────────┬──────────────────┐
          ▼                  ▼                  ▼                    ▼                  ▼
   cubebi-cube         cubebi-agent        cubebi-worker        cubebi-renderer    cubebi-gitea
   cubebi-cube-refresh Model API           job queue: deliveries, headless Chromium model repo +
   cubebi-cubestore    (only egress) +     alerts, agent tasks,   PNG / PDF          branches
                       Cube tools          pre-agg jobs → SMTP
                                                │
                     cubebi-db (Postgres: warehouse sample, platform, keycloak, query log)
```

| Service | Replaces this Cloud feature | Notes |
|---|---|---|
| `cubebi-cube` + `cubebi-cube-refresh` + `cubebi-cubestore` | Managed semantic layer | API and refresh worker are separate containers. Hooks: `checkAuth`, `checkSqlAuth`, `contextToGroups`, `queryRewrite`, `logger`. |
| `cubebi-platform` | Users, roles, content, sharing, audit, settings | Backend-for-frontend. The browser never holds a Cube token. **Reports** are the central object (dashboard tiles, deliveries and alerts reference them). Folder permissions are view/edit/full; for each person, group and everyone the closest folder wins, and a person gets the highest of these ([ADR 0041](/decisions/0041-content-permissions)), capped by role. |
| `cubebi-keycloak` | SSO, SCIM | Realm `cubebi`; groups and attributes come through token mappers. Production mode, its own database `keycloak` (set up by the one-shot `cubebi-db-setup`), `master` reconciled by the one-shot `cubebi-realm`; no published port: the sign-in pages are reached at `/auth` on 18450 and the admin console on a second proxy listener, `127.0.0.1:18456` ([ADR 0022](/decisions/0022-keycloak-behind-the-proxy)). |
| `cubebi-proxy` | Cloud UI (and its single address) | Caddy, the single entry for browsers (`127.0.0.1:18450`; Cube's API and Postgres also publish ports on `127.0.0.1` for operators and tools; Cube's SQL API no longer does, since task 1.4.10, [ADR 0029](/decisions/0029-sql-protocol-closed)): serves the React client built from `web/`, forwards `/api` and `/cubejs-api` to the platform and Keycloak's sign-in pages under `/auth` (a path guard and an allow-list), serves Keycloak's admin console on its second listener (`127.0.0.1:18456`, `Host: 127.0.0.1:18456` only), refuses unknown host names and sets the security headers. Dashboards use Cloud's published file format (grid of widgets, controls, cross-filters). |
| `cubebi-agent` | Analytics Chat, dashboard analysis, scheduled AI summaries | Optional local agent with read-only Chat tools. See [AI design](#ai-design). |
| `cubebi-worker` | Scheduled tasks | The [optional worker](/guide/jobs) dispatches report, dashboard and recurring question deliveries from a [PostgreSQL queue](/decisions/0072-worker-queue). [Report alerts](/guide/report-alerts) run on demand or daily with the optional alerts overlay. |
| `cubebi-renderer` | PNG/PDF downloads and exports | Headless Chromium on the web app's print routes. |
| `cubebi-gitea` (planned) | Model repository and branches | Standalone supports [local view drafts](/guide/semantic-model#edit-a-view-draft). Download a draft for review and build the model into the image. |

The former `cubebi-web` container was split into `cubebi-platform` and `cubebi-proxy`:
[ADR 0018](/decisions/0018-platform-service) and [ADR 0021](/decisions/0021-caddy-single-entry).

### Standalone scheduling

The platform saves the schedule and its owner. The worker checks the current account and applicable content access before delivery.
SMTP reminders link to a report or the Inbox and go only to the owner's verified address. Opening the link requires sign-in and a fresh access check.
With the [scheduled file overlay](/decisions/0085-dashboard-attachments), a subscriber can opt in to a PDF, a PNG or one CSV per visible chart. A job uses a short-lived ticket and an offline renderer. It checks all approved reports, the account and the recipient again before sending. A sent file cannot be recalled.
An optional AI answer stays on the owner's delivery. A [recurring question](/decisions/0083-recurring-questions) uses a fresh conversation each time. The Inbox retrieves only the latest answer under the owner's current permissions.
An interrupted delivery can have reached the mailbox even when its result is missing. The worker does
not retry that delivery. [Check both the run and the mailbox](/guide/jobs#check-delivery-after-a-restart-or-restore)
before requesting another one.

A [dashboard delivery](/decisions/0079-dashboard-deliveries) shares the report queue and its per-person quota. A successful run commits an Inbox pointer with the run. The Inbox resolves the saved controls only for the current owner with matching identity, content access and published version. The dashboard checks each tile again on opening.

For [named Inbox recipients](/decisions/0086-dashboard-inbox-readers), the worker resolves each local identity and checks dashboard grants separately. Each eligible person gets a pointer to the published dashboard. An Inbox lock serializes publication with that person’s permanent opt-out. Only the schedule owner can receive a saved view, answer or attachment.

A successful [scheduled report analysis](/decisions/0080-report-answers) writes an Inbox reference to the specific run. Opening an answer checks current report access and the owner’s data scope in one snapshot. The schedule holds the only saved copy of the latest answer. The Inbox never stores the prompt or the result.

A [conditional analysis](/decisions/0081-prompt-conditions) checks one report measure before any model reservation. It uses the alert evaluator with private comparison history bound to the delivery. The worker checks access again after the query and after any model call. A successful check commits the comparison state and any answer with the job outcome.

The [daily alerts worker](/decisions/0078-daily-alerts) queries Cube for the owner using current local directory claims. It checks the account, report and schedule again before writing the outcome, any Inbox pointer and the successful run in one transaction. The Inbox resolves a recent crossing only with matching access. Daily and manual baselines are independent.

## Identity and data security

1. Users sign in through Keycloak (OIDC authorization code + PKCE, as the confidential client `bi-platform`). Every fact
   about the provider (its issuer and five addresses, the client, the scope, the claim and role names, and the cookies'
   prefix) is a setting whose default is CubeBI's own Keycloak (task 1.4.8,
   [ADR 0035](/decisions/0035-identity-provider-settings)), so a deployment can sign people in through another provider
   without a code change; sessions carry their issuer. Switching an install to another provider is task 5.10.5.
   `cubebi-platform` keeps the session on the server (table `sessions`, the refresh token sealed) and gives the browser
   only an opaque HTTP-only cookie and the session's CSRF token; it checks the session with Keycloak after every 60
   seconds of use, expires sessions after 30 minutes idle or 10 hours after the password, and signs out by revoking the
   refresh token. Every sign-out records a per-user cut-off under the callback's advisory lock; plain sign-out deletes its
   current row and same-Keycloak-`sid` pre-cut-off replacements, leaving other browsers' different `sid` rows usable (their
   next sign-in on an older Keycloak session asks for the password), while
   sign-out everywhere deletes and revokes every session.
   Identity is the token's `sub`
   ([ADR 0025](/decisions/0025-sign-in-and-sessions)). Before body parsing, default deny leaves only health, the two
   sign-in GETs and the token-protected internal query-log POST public; every unsafe app or Cube-proxy request also
   requires CSRF and the exact public Origin. The React client redirects with its hash route preserved, propagates CSRF
   to Cube calls, offers sign-out from the user menu, and handles session-check outages without a redirect loop.
   `cubebi-realm` creates the once-only `owner` with a temporary password and admin role; the runbook covers first
   sign-in and recovery.
2. For every Cube call, the platform mints a short-lived JWT:
   `{ sub, cubeCloud: { groups: [...], userAttributes: {...} } }`. Built in task 1.4.1
   ([ADR 0028](/decisions/0028-per-user-cube-tokens)): a new token for every forwarded request, HS256, five minutes, for
   the person of the session, with `iat` and `exp` and nothing else (`userAttributes` holds only `country`), except
   `cubebi.role`, the role the gate decided for the request (under a view-as context, the admin's own role, while the
   gate decides with the context's; task 1.4.6, [ADR 0036](/decisions/0036-view-as)), which Cube's `contextToApiScopes`
   maps to API scopes (task 1.4.5, [ADR 0034](/decisions/0034-api-scopes-per-role)): `viewer` and `explorer` get `meta` and `data`, `developer`
   and `admin` also `sql`, a token without a role none, and no role `graphql` or `jobs`. Groups and
   country come from the ID token through fail-closed claim rules: a missing or malformed groups claim gives no groups,
   never a guess.
   Cube's SQL protocol is closed (task 1.4.10, [ADR 0029](/decisions/0029-sql-protocol-closed)): no published port, and
   `checkSqlAuth` in `cube/cube.js` refuses every sign-in, so the only way into CubeBI's Cube is a token the platform
   signs for a person (or `verify.sh` signs inside the platform container). Semantic SQL stays per person through the
   REST routes `cubesql`, `cubesql/params`, `convert-query` and `sql-filters`; SQL tools reach governed data through
   DataMesh (decision O17).
3. Cube's `contextToGroups` reads the groups, and access policies in the model enforce row- and member-level
   security for every user, including the AI agent, deliveries and alerts, which run as the owner.
4. Content permissions (who can open a dashboard) are separate from data permissions (what rows they see). Sharing
   content never widens data access.
5. A role decides which features a person may use; the admin role holds one feature, "view as", that reads CubeBI's
   own data as any context, audited (task 1.4.6, [ADR 0036](/decisions/0036-view-as); built-in roles since task 1.5.1,
   [ADR 0031](/decisions/0031-roles-and-permissions)). Under a view-as context, which an admin starts for one of their
   own sessions, that session is decided with the context's role and its tokens carry the context's groups and country,
   under the admin's own subject and role. The four realm roles reach the platform in the ID token's `roles`
   claim; fail-closed claim rules keep the known ones, the highest counts, and a person with none is a Viewer. One
   permission table in `platform/src/permissions.ts` names, for every method and route pattern, the permission it needs
   (Viewer: view dashboards and reports and run their queries; Explorer: also Explore and saving; Developer: also semantic
   SQL, the generated SQL, dry runs, the Model page and the query log; Admin: everything). A gate after the session,
   default-deny and CSRF checks refuses what the role does not hold (403, a fixed body) and answers 404 to anything the
   table does not list; the Cube proxy decides its own permission on the decoded path it forwards. The role reaches Cube
   only as the token's `cubebi.role`, which `contextToApiScopes` alone reads, so Cube also refuses a scoped route the role
   does not hold; no policy or model file reads it, and it never adds rows or unmasks a member (task 1.4.5,
   [ADR 0034](/decisions/0034-api-scopes-per-role)). The client hides what the role cannot use, from the permissions
   `GET /api/me` returns.
6. CubeBI keeps its own audit log of what happens in CubeBI (task 1.7.1, [ADR 0032](/decisions/0032-audit-log)); queries
   on governed data are audited by DataMesh (O15). The table `audit_log` holds one record per event with a known person:
   sign-in, a failed sign-in after Keycloak vouched for the person, sign-out, sign-out everywhere, a session ended by
   Keycloak, every content change and every refusal by role (later also permission changes and admin actions). A record
   holds who (the subject and the username at the time), what, when, the outcome and the object, never a secret, query
   text or warehouse value. Records are kept forever (D-1.7-a) and append-only: the platform only inserts them, a
   trigger refuses every update, delete and truncate, and `verify.sh` checks that trigger on every run. A content change
   and its record commit together; a sign-in that cannot be recorded fails; a sign-out is never blocked by its record.
   Admins search it in the app and through `GET /api/audit-log` (task 1.7.2). Changes made in Keycloak's admin console (roles, groups, attributes) are not in
   `audit_log`: the realm script `0006_admin_events.sh` (task 1.7.3) turns on Keycloak's own admin events in realm
   `cubebi`, a second store in the `keycloak` database that records the operation, the resource path (with the ids of
   the users and groups changed), the time and the administrator's user id, client and IP address, but not which role
   or which attribute value changed, nor a group's name (details off, D-1.7-g); a group-membership event also holds the
   changed user's username and e-mail (D-1.7-k), and an event that disables or enables a user the enabled flag's old and
   new value (D-1.7-l). They are kept forever (D-1.7-h) unless the administrator clears them.

## AI design

AI is off by default. Keep it off in production. On an isolated [development copy](/guide/ai-check#development-setup),
a [relay](/guide/network-isolation#the-optional-agent-path) limits HTTPS requests to the selected provider.
To stop requests, set `AI_ENABLED=false` and recreate the platform,
agent and any [scheduled AI worker](/runbooks/standalone#enable-scheduled-ai-on-a-development-copy).

### From Chat to the provider

[Chat](/guide/chat-history) shows the installation's [selected provider](/decisions/0077-ai-provider)
before submission. The platform and local agent both verify the selection. The agent uses the Messages API over HTTPS with
Anthropic by default or DeepSeek Flash with thinking disabled. With [OpenAI](/decisions/0087-openai-evaluations)
it calls the Responses API using GPT-5.4 mini, sets `store: false` and validates each complete reply
before forwarding it. Only Anthropic can make a fallback attempt. Continuing a chat after a switch can send earlier messages to the new provider.

Requests can include the question, up to 48 KiB of recent text history, guidance, tool definitions, visible
catalogue metadata, Semantic SQL and tool results. Sharing dashboard titles, fields and control values
requires opt-in. Scheduled summaries can send instructions and results while the owner is signed out.
The provider key goes in a header. Cube tokens, platform secrets and sign-in cookies stay out of the prompt.
See [AI and your data](/guide/ai-and-your-data) for transfer and retention details.

For Anthropic Chat, the agent marks static instructions and tools for ephemeral caching. DeepSeek
automatically caches matching prefixes. PostgreSQL stores conversations and capped tool results locally.
Administrators can review [AI usage](/guide/ai-usage) by user and UTC date.

### Tool access

The local [tool dispatcher](/guide/agent-tools) checks the caller's effective role on every invocation.
Cube applies data policies using the caller's short-lived signed token. All roles can use `list_views`
for visible metadata. Only Developers and Admins can run Semantic SQL SELECTs with `query` or convert
SQL to an editable chart query with `to_chart`. [Rules, skills and certified examples](/guide/agent-config)
guide the model. They grant no access.

Chat has no report tools. A host must bind them to a platform session, and the report API rechecks
permissions. Saving a report or applying a dashboard proposal requires confirmation.
[Check AI](/guide/ai-check) sends a fixed prompt and visible catalogue metadata without query rows.

### Known limits

Each question allows up to four model calls with up to four tools each. The [row cap](/guide/ai-and-your-data#row-limits)
applies per query result sent to the model (1–100 rows, default 100). A 64 KiB budget can shorten each
result further. At the default cap, 16 queries can return 1,600 rows in total. Later calls can resend results.
Treat truncated results as samples and check converted charts because conversion supports only a subset
of single-view queries.

### Evaluation

The offline runner previews cost and tests exact grading and structured judge responses against fixtures.
The offline preflight checks the expected tool sets for ten personas. Passing these checks cannot establish model
quality. Live Chat and judge runs on an isolated copy, a baseline, a pass threshold and a CI check for
score regressions remain goals.

## Phases

| Phase | Scope | Done when |
|---|---|---|
| **0 Foundations** ✅ done | Separate refresh worker; telemetry off everywhere; SQL API (`18454`) with one shared user (per-user `checkSqlAuth` moves to Phase 1); `contextToGroups`; proxy the unused Core endpoints (`cubesql`, `convert-query`, `sql-filters`, `running-query`); query log from Cube events | Telemetry off and no outbound connection observed (enforced by network policy from task 3.1.2); SQL API works and rejects bad credentials; every query lands in `query_log` |
| **1 Platform + Keycloak** | Login, users/groups/attributes, per-user JWTs, the shared SQL login removed (task 1.4.10, [ADR 0029](/decisions/0029-sql-protocol-closed)), reports, folders, permissions, audit | A user in group X sees only X's rows in every surface |
| **2 Dashboards v2** | Cloud dashboard format, grid builder, controls + URL state, cross-filtering, drill-through, versions | A dashboard round-trips as a file in Git |
| **3 Agent** | Chat with the tools above, `agents/` config, evals; then the Dashboard Agent | Eval pass rate meets the agreed bar; works with AI off |
| **4 Worker + renderer** | Deliveries, alerts, PNG/PDF export, scheduled agent tasks | An alert fires exactly once when its condition starts to hold |
| **5 Ops + modeling** | Query history UI, pre-aggregation console, Gitea branches, data-lake integrations | — |
| **6 Packaging** | Offline release bundle, upgrade runbook, backup/restore | Fresh install from the bundle on a host with no internet |
