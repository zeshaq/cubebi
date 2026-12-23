# ADR 0036: "View as" for admins

**Status:** Accepted (D-1.4-x to D-1.4-aa taken by the orchestrator for the owner on 2026-12-19, under the owner's
standing instruction to take the recommended option; each reported to the owner and open to change before the build's
merge) · **Date:** 2026-12-19 · **Applies from:** epic 1.4, package 8 (task 1.4.6, the server part; the client part is
package 9) · **Changes:** [ADR 0031](/decisions/0031-roles-and-permissions) ("No data widening (rule 4)", restated),
[ADR 0032](/decisions/0032-audit-log) (rule 2: one detail taken from a request body),
[ADR 0034](/decisions/0034-api-scopes-per-role) (an exception to one sentence of its decision) and
[ADR 0028](/decisions/0028-per-user-cube-tokens) (the token's groups and country under a context)

**Later (2026-12-20, package 9, the client part; D-1.4-af to D-1.4-ah, taken by the orchestrator for the owner, reported and open to
change before that package's merge):** the form is in a side panel, not in a dialog (a dialog only asks "are you sure?", pattern
3 of the [interface patterns](/design/ui-patterns#view-as)) (af); a start and a stop load the page again, and another tab
that holds unsaved changes is not loaded away but shows a notice, with the banner following (ag); no timer asks whether the
context still holds, since a request every so often would keep a session that is left alone from ending: the page asks on what
the person does (ah). So the sentences below that say there is no menu entry and no banner describe the time between the
two packages.

**Later (2026-12-23):** since task 1.6.3 ([ADR 0041](/decisions/0041-content-permissions)) a context also decides which content opens: by its role
and groups, and never by the admin's own ownership or personal grants. What the admin creates under a context is still theirs.

## Context

Task 1.4.6 asks for "view as user": an admin checks what a person would see, so that access policies and role limits
can be tested without a second account. Owner decision O18 keeps it, on CubeBI's own data only, after the audit log
(task 1.7.1). CubeBI keeps no list of people and their groups: it knows a person's groups only while that person is
signed in, and since task 1.4.8 the identity provider is a setting whose directory CubeBI has no right to read
([ADR 0035](/decisions/0035-identity-provider-settings)). Plan `docs/plans/1.4-data-security.md`, package 8, builds the
server part: the routes, the session's context, the audit records and the tests through the API.

## Decisions taken for the owner (2026-12-19)

- **D-1.4-x: the admin chooses a context, not a person.** The context is a role (one of the four), up to 20 group names
  and at most one country. A context also tests a combination no existing person has. Not taken: choosing a person from
  the provider's directory (it needs an administrative credential for the provider, which CubeBI will not hold for
  another organisation's provider), and choosing among the people signed in right now (it shows an admin who is at
  work, and the list is empty most of the time).
- **D-1.4-y: the context applies to the platform's role gate and to the groups and the country in the token for Cube,
  for that one session; the role in the token stays the admin's own.** While it is active, the platform decides every
  route of that session with the context's role, and the token it signs for Cube carries the context's groups and
  country. The admin sees what a person of that role in those groups sees, menus and refusals included: the gate refuses
  before anything is forwarded, and what the gate lets through for a role, Cube's API scopes allow for the admin role
  too (fact e below). The two routes that start and stop it are decided with the admin's real role. The token's subject
  stays the admin's own, so the query log and Cube's own log name who really asked. No item of the security page's
  "What must never change" is reworded: item 8 still says the token carries "the person's role", and item 12 holds as
  written. Not taken: the context's role in the token as well (it would make Cube's own scope refusals follow the
  context, which changes no answer through the app, and it would reword item 8, which is the owner's to agree to, as
  D-1.4-k was; it stays open to the owner as a later, small change); and changing only the token and not the gate (a
  Viewer's refusals could then not be tested).
  **This is an exception to a sentence of ADR 0034.** Its decision says the role in the token "is the value the gate
  compared for that request, from the same session row …, so the gate and Cube never decide on two different roles
  within one request", and D-1.4-k, which the owner answered, is recorded there as "the role the gate decided for the
  request's session". Under a context the gate compares the context's role and the token carries the admin's own: two
  roles within one request, by design. The sentence is not on the "What must never change" list, and the exception only
  ever gives Cube the higher role of a person who really holds it. ADR 0034 carries a "Later" line; its own text is not
  rewritten. **The comment in `cube/cube.js` at the scopes hook stays as it is** (nothing under `cube/` changes and the
  Cube image is not rebuilt): it is read with this exception.
- **D-1.4-z: the audit record holds the context.** `view-as.start` records the role, the group names and the country.
  Until now an audit record's detail held only fixed codes and numbers (ADR 0032, rule 2), so that no free text and no
  request body reached the log. A group name is text the admin types: this package adds two detail kinds, a list of
  names and one name or null, and accepts for a context only names of a fixed form. **The form keeps out markup, control
  characters and anything long; it does not keep out words**: an admin can write words of their own, up to 20 names of
  64 characters, into a log that is kept forever (D-1.7-a). ADR 0032 carries a "Later" line that says so. Not taken:
  recording only the role and a count of groups (the log would not say what was viewed).
- **D-1.4-aa: it ends when the admin stops it, when the session ends in any way, or when the admin is no longer an
  admin, and each of those ends writes a `view-as.stop` record with its reason** (a sign-in that replaces the session's
  row among them). No time limit of its own: a session lives ten hours at most, and package 9's banner will be on every
  page. Starting while one is active is refused; the admin stops first.
- **D-1.4-ab:** the read-only commands of gate P passes 11 and 12 accepted under the owner's standing instruction.

## Decision

**The context and its form** (`platform/src/viewAs.ts`). Exactly `{ role, groups, country }`: `role` one of `viewer`,
`explorer`, `developer`, `admin`; `groups` 0 to 20 names, no duplicate, stored sorted; `country` one name or `null`, the
key always present. A name is 1 to 64 characters: ASCII letters and digits, and inside the name also space, `.`, `_`, `:`
and `-`. A name that matches `verify.sh`'s scan for token-shaped values (`eyJ`, then two further parts ended by dots, of
letters, digits, `_` and `-`) is refused too: stored, it would make the check "sessions can hold no token in clear" fail
on the live stack for as long as the context lasts, and leaving `view_as` out of the scan would weaken the guard; so a
hit of the scan on `view_as` always means a row changed by hand or a fault. Anything else is 400 and changes nothing; a
body over the platform's size limit 413. The stored value is read through the same validator at every request; one that
fails it is decided as Viewer with no group and no country (rule 2 of the plan, fail closed), and `GET /api/me` then
shows that fail-closed context, never the stored value.

**Where it lives and where it is read.** Migration `0006_view_as.sql`: `sessions.view_as jsonb`, nullable with no
default, with a check that a value is a JSON object; the audit log's action check is replaced by one that also lists
`view-as.start` and `view-as.stop` (the append-only trigger is not touched, no row is changed). One function,
`identityFor(session)`, returns what a request is decided with: the role for the gate, and the groups and the country
for the token. Without a context those are the session's own; **only when the session holds a context and its real role
is `admin` at that request** are they the context's. The gate (`requirePermission`), the Cube proxy (`forwardToCube`,
`cubeTokenFor`) and `GET /api/me` take them from it and from nowhere else (fact a). The token's `sub` is always the
session's own, its role always the real role; its shape does not change.

**The routes** (in the permission table with the permission `admin`, marked `realRole`, which the gate reads):
`POST /api/admin/view-as` (201 with the stored context; 409 when the session holds one) and `DELETE
/api/admin/view-as` (204; 409 when it holds none), both with the CSRF token. Each is one conditional statement on the
caller's own row (`… AND view_as IS NULL`, `… AND view_as IS NOT NULL`) in one transaction with its audit record, as a
content change is written: two starts at once give one 201 and one 409; a row that went meanwhile answers 401; when the
record cannot be written the transaction is rolled back and the answer is 500, so there is no context without its
`view-as.start` record and no stop by the admin without its `view-as.stop` record. `GET /api/me` gains `viewAs` and
`realRole`; `role` and `permissions` are the ones the session is decided with; `groups` and `roles` stay the person's
own. A person who is not an admin is refused as on every other route (403, a `refused` record that names the real
role); a start or stop under a context is decided with the real role, so it is never a `refused` record.

**The ends the admin does not make**, each one `view-as.stop` with its reason, only when the statement itself reports
that it removed a context: `role-lost` (the session check's `recordCheck` takes "the real role is admin" as a parameter,
clears `view_as` when it is not, and reports whether it changed a non-null value, read in the same statement under the
row's lock; after the fact); `signed-out` (the two sign-out statements return, per deleted row, whether it held one;
after the fact, beside the sign-out's own record); `session-ended` (the check's delete; after the fact, beside
`session-ended`); `expired` (the purge returns the person of every deleted row that held one; after the fact, with the
purge's time; `platform/src/server.ts` gives the purge an audit writer of its own on the same pool); `replaced` (the
sign-in transaction's delete of the row whose cookie came with the callback, in that transaction, as the sign-in's own
record, for the deleted row's person, never the person signing in: on a shared browser the cookie may be another
person's). A role that comes back does not bring the context back; until the next check the row still says `admin`, so a
context lasts as long as any change of role takes to reach a session (about a minute).

**The audit records** (ADR 0032's table): `view-as.start` (outcome ok, no object; detail `role`, `groups`, `country`) and
`view-as.stop` (outcome ok, no object; detail `reason`: `stopped`, `role-lost`, `signed-out`, `session-ended`,
`expired` or `replaced`). `auditRecord()` checks the names against the form above, so a record with any other text is
refused as before. The actor is the admin. Queries sent under a context are not audit records (no query is), and a
record holds no session identifier (ADR 0032, rule 2). A `refused` record written under a context names the context's
role with the admin as actor: it is read beside its `view-as.start`.

**The governed path stays outside (O18).** Nothing is built for it today (fact d). The rule, for the next builder: a
request to governed data is refused while the session holds a context, and never carries one (the line on roadmap task
5.10.3 says the same).

## The facts this rests on (step 1 of the plan, from `3db9b4f`)

File and line are in the build log's entry for package 8.

- **a.** Every place that decides a request's role or builds the token for Cube from a session: the gate in
  `platform/src/permissions.ts` (and its unused `roleOf`), the Cube proxy's `forwardToCube` and `cubeTokenFor` in
  `platform/src/cubeProxy.ts`, and `GET /api/me` in `platform/src/routes/auth.ts`; nothing else reads a session's role,
  groups or country. All of them now read `identityFor`.
- **b.** The statements that delete session rows or store claims (`recordCheck`, `deleteOne` with its two callers, the
  session check and the sign-in transaction, `deleteForPlainSignOut`, `deleteByUser`, `purgeExpired`) and how
  `session-ended` is written (after the fact, only when the delete removed the row): each now reports what step 5 needs.
- **c.** Nothing in `cube/cube.js`, the model or Cube's settings keys a result, a compiled model or a refresh on the
  token's `sub` alone: Cube 1.8.35's defaults give one application id and one orchestrator for every token; the
  applicable access policies are cached under a hash of the whole request context (the security context with its groups
  and user attributes); the SQL cache's key is the query after the access policies' filters and masks; the result cache
  is keyed by that SQL. The subject is read only by the query log's record.
- **d.** Every data source Cube reads is CubeBI's own: one Postgres data source, the sample warehouse of `cubebi-db`
  (`db/init/sql/warehouse.sql`), and CubeBI's own Cube Store for its pre-aggregations.
- **e.** For every route the platform forwards to Cube, the lowest role the permission table lets through against the
  scopes Cube asserts and `API_SCOPES_BY_ROLE` grants: the admin role's scopes (`meta`, `data`, `sql`) hold every lower
  role's, and no route passes the gate for a role whose scopes refuse it (the Viewer's and the Explorer's routes assert
  `data`, `meta` or nothing; every route that asserts `sql` is a Developer's). So an answer through the app under a
  context equals the real person's, although the token carries the admin role. Item 17 of the security page's "What must
  never change" makes this check standing.

## What the owner should know

- With this feature a realm role alone, `admin`, is enough to read every row and every unmasked member of CubeBI's own
  data that some combination of groups and country can read, whatever groups the admin is in. That is what "view as"
  means (O18); the audit log is the control.
- It ends two sentences as they stood: design principle 5, "Built-in roles decide which features a person may use, never
  which rows they see", and ADR 0031's "No data widening (rule 4)", "A role only removes features; it can never add rows
  or unmask a member". Both are restated: a role decides features; the admin role holds one feature, "view as", that
  reads CubeBI's own data as any context, audited.
- Under a context the gate decides with the context's role and Cube's API scopes with the admin's own; ADR 0034 said the
  two never differ within one request (D-1.4-y).
- The audit trail has limits (below). Until task 1.7.2 (the audit screen) the log is read with SQL only.
- Between this package and package 9 the feature has no menu entry and no banner: it is reachable through the API only,
  and an admin who starts a context that way sees the app of that context until they stop it or sign out.

## The limits of the audit trail

- A start whose stop record is missing: the record could not be written after the fact (a failed write is logged by its
  code only), or the rows went without the platform (a restore, a migration that empties the table). Such a context
  ended no later than the session's ten hours.
- An `expired` stop carries the purge's time (the purge runs every ten minutes), not the expiry's.
- The queries of the admin's other sessions in the same time cannot be told apart from the context's in the query log,
  which names the admin's subject for both.
- The log is read with SQL until task 1.7.2.

## Consequences

- Two limits of the form, stated on the security page: a real group whose name does not fit it cannot be tested, and
  neither can one whose name looks like a token to `verify.sh`'s scan.
- Any later change to the Cube entries of the permission table or to `API_SCOPES_BY_ROLE` re-checks fact e (item 17 of
  "What must never change").
- `GET /api/me` holds two more keys; the client (package 9) reads them for the menu entry and the banner.
- The way back is not a redeploy of an earlier commit: its `cubebi-migrate` refuses a database that holds 0006 and the
  platform waits for it. It is an owner-decided restore of `bi_app` from the backup taken before the deploy, which also
  puts the audit log back to that time ([rebuild runbook](/runbooks/rebuild)); short of that, a fix on top: with no
  context stored, every request is decided exactly as before.

## Not taken

Choosing a person (D-1.4-x); the context's role in the token (D-1.4-y, the owner's, later); recording only a count of
groups (D-1.4-z); a time limit of its own (D-1.4-aa); a list of people or of known groups to pick from; marking a query in
the query log as sent under a context (it would add a claim to the token, against rule 3 of the plan); a session
identifier in audit records (ADR 0032, rule 2); the governed path (task 5.10.3); per-object permissions (epic 1.6).
