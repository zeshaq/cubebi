# ADR 0032: The audit log

**Status:** Accepted · **Date:** 2026-12-15 · **Applies from:** epic 1.7, package 1 (task 1.7.1); Keycloak's admin
events from package 3 (task 1.7.3)

**Later (2026-12-21):** migration 0007 (task 1.6.1, [ADR 0039](/decisions/0039-report-object)) adds the actions `report.create`,
`report.update` and `report.delete` and the object type `report`. The `chart.*` actions stay in both checks as history: their
rows are kept, and no new one is written.

**Later (2026-12-23):** migration 0009 (task 1.6.3, [ADR 0041](/decisions/0041-content-permissions)) adds `report.move`, `dashboard.move` and
`folder.move`, which hold the ids of the old and the new folder, and `report.grant`, `dashboard.grant` and `folder.grant`, which hold a
principal and its levels: for a person their subject, so such a record names a second person. A refusal about one piece of content
is the `refused` record of a refusal by role, and the two share the limit of one per entry in 60 seconds.

## Context

Until task 1.7.1, CubeBI kept no audit trail. The platform wrote a fixed-pattern auth log to its container log, which
names no person except the subject in the groups-claim warning, is not kept and cannot be searched; the query log
(`query_log`) records Cube queries with the subject and stays as it is.

Two owner decisions frame the log:

- **O15** (2026-12-08, the default): CubeBI keeps its own logs for its screens; queries on governed data are audited by
  DataMesh, with the person and the application. So CubeBI's audit log records what happens in CubeBI itself:
  sign-in and sign-out, content changes, refusals by role, and later permission changes and admin actions. It does not
  copy queries, and it ships nothing to DataMesh.
- **D-1.7-a** (2026-12-14, the owner's answer "Keep forever", offered against 365 days and 90 days): audit records are
  kept with no deletion and are append-only. A retention rule can be added later as a setting.

Plan 1.5's D-1.5-b gives the search of the log (task 1.7.2) to Admins.

The platform's database role `bi_app` owns every table it uses: the migrations run as `bi_app` (`cubebi-migrate`,
[ADR 0020](/decisions/0020-versioned-migrations)). An owner can always grant back a privilege revoked from it, so
"append-only" cannot rest on revoking `UPDATE` and `DELETE` from that role.

## Decision

**A table of its own, written by one writer.** Migration `0004_audit_log.sql` creates `public.audit_log`: an identity
id, the time (`now()`), the person (`actor_sub`, `actor_name`), the `action`, the `outcome` (`ok`, `refused`,
`failed`), the object's type (`chart`, `dashboard`, `dashboard_item`, `route`) and id, and `detail` (JSON), with
`CHECK` constraints on the action, the outcome and the object type, and indexes on `at` and `(actor_sub, at)`.
`platform/src/audit.ts` is the only code that writes it; later packages (permission changes, task 1.6.3; admin actions,
plan 1.5 package 2) write through it. The reference lists every action and its `detail`
([Audit log](/reference/configuration#audit-log)).

**Rule 1: append-only.** The writer's one statement is an `INSERT`; nothing in the platform updates or deletes an audit
row, and the search of task 1.7.2 only selects ("Reading the log", below). A statement-level trigger, `audit_log_append_only`, runs
`public.audit_log_append_only()` `BEFORE UPDATE OR DELETE OR TRUNCATE` and raises the fixed error `audit_log is
append-only`, for every role, the owner included. The tests' clean-up never deletes an audit row either.

**Later (ADR 0036, 2026-12-19), to rule 2 below:** a `view-as.start` record holds names of a fixed form taken from the
request (the context's group names and country, task 1.4.6, [ADR 0036](/decisions/0036-view-as)), the one exception to
"never a request body, only fixed codes and numbers". The form keeps out markup, control characters and anything long;
it does not keep out words: an admin can write words of their own, up to 20 names of 64 characters, into this log, which
is kept forever.

**Rule 2: no secrets, no data.** A record holds who, what, when, the outcome, and the object's type and id; never a
token, cookie, code, state, password, session id or its hash, an IP address, query text, generated SQL, a row or value of
the warehouse, a request body or an error message. For the person it holds the subject and the username as they are at
the time, nothing else: no display name and no e-mail claim. Under another identity provider a username may itself be an
e-mail address; it is still stored as the username. Every field is from a fixed list, or checked against a stated rule,
before the insert: `auditRecord()` refuses anything else, and `writeAudit()` inserts only records it built. An insert
that reports no row without an error (a rule that does `INSTEAD NOTHING`, or a `BEFORE INSERT` row trigger that returns
null) counts as a failed write (`not_stored`), not as a record written. The writer checks only the count the insert
reports, not what the table holds: a rule that inserts elsewhere, or a `BEFORE INSERT` trigger that rewrites the row,
still reports one row, and is for `verify.sh`'s catalogue checks to find (the table's only trigger is the append-only
one, and it has no rule). A refusal is
named by its permission table entry (`POST /api/charts`, `cube sql`), never by the raw path. The outcome and the object
type are fixed per action.

**Rule 3: which writes block what.**

- A content change and its record are written in one transaction: a failed audit insert rolls the change back, and the
  route answers 500 with the fixed body. No change without its record. A change that changes nothing (an update or
  delete of something that does not exist) writes no record and keeps its answer.
- A sign-in's record is written in the session store's sign-in transaction, so a sign-in that cannot be recorded fails,
  as when the store fails.
- A sign-out, a sign-out everywhere, and a session ended by a check are never blocked by the audit write: the record is
  written after the session is gone, a failure is logged by its code only (`audit write failed: <code>`), and the answer
  is unchanged. A refusal (403) and a failed sign-in are answered the same whether or not their record could be written.

**Rule 4: bounded writes.** A record is written per event, never per row read. Only events with a known person are
written: a signed-in session, or a subject Keycloak vouched for in a callback. An unauthenticated request never writes
a record, so `./scripts/verify.sh`, which never signs in, writes none. Refusals are written at most once per session and
table entry within 60 seconds of that pair's last record; the bound is kept in process, in a map of at most 10,000 pairs
that drops its oldest pair when full. The pair is marked before the insert, so a refusal whose insert fails is logged
once (`audit write failed: <code>`) and that pair's next record is tried after 60 seconds: a failing database does not
turn every refusal into a log line.

**What "failed sign-in" covers.** A wrong password never reaches the platform: it stays at Keycloak, whose login events
are off. The platform sees only callbacks, and most of a callback's failures come before any person is known (no state,
no cookie, two cookies, an unreadable or another state, expired, denied, the redeem's own errors, and an answer without
an ID token or without `auth_time`); `GET /api/auth/callback` is public, so anyone can cause those. They stay in the
auth log only. Only the four failures after the code is redeemed carry a subject Keycloak vouched for, and only they are
`sign-in-failed` records: `no_sid`, `no_refresh_token`, `auth_time` (after the one retry) and `store`.

**Kept forever (D-1.7-a).** Nothing deletes an audit row. The personal data `audit_log` keeps is exactly the subject and
the username of rule 2, so a later retention or erasure rule has a clear target. Every backup of `bi_app` holds the log; a
restore puts it back to the backup's time ([Backup and restore](/runbooks/backup-restore)).

**A new action needs a migration.** `audit_log_action_check` lists the actions; a later package that adds one adds a
migration that widens the `CHECK`, together with the writer's list.

## Consequences

- **The owner role can still undo the rule.** `bi_app` owns the table, so it can disable, drop or replace the trigger or
  its function, add a constraint, or drop the table. The platform never does, and `./scripts/verify.sh` checks on every
  run, live and on a copy, that the table is owned by `bi_app` with exactly its columns and three `CHECK` constraints,
  that the trigger is enabled, `BEFORE`, per statement, for exactly `UPDATE`, `DELETE` and `TRUNCATE`, with no column
  list and no `WHEN` condition, calling `public.audit_log_append_only()`, that it is the table's only trigger and the
  table has no rule (either could make every insert store nothing without an error), and that the function's source
  has the SHA-256 of the migration's. That readout runs with a search path of `pg_catalog` only (`PGOPTIONS`, which
  holds against an `ALTER DATABASE … SET` of the owner) and returns nothing, so all four checks fail, when that path is
  not in force; its comparisons and concatenations have operands of one type. So it resolves no function, operator or
  type of `public`, where `bi_app` can create them: an operator of `bi_app`'s cannot answer the comparison of the
  trigger's function or the count of rules (G1 pass 3, S1). It reads only the catalogue at the moment it runs. A change
  that is still there at the next run is found, not prevented. A change
  undone between two runs (the trigger disabled, rows deleted, the trigger enabled again) leaves the catalogue as it was
  and is not found: nothing checks that the `id` values have no gaps. A separate owner role for `audit_log`
  (owned by another role, with `bi_app` granted `INSERT` and `SELECT` only) is the later hardening.
- **Writes outside the platform bypass the log.** `scripts/seed-demo.sh`, a restore, and SQL typed into `bi_app` write
  content with no audit record. The restore runbook's `DROP SCHEMA … CASCADE` (dropping a set-aside schema, or `public`
  in a put-back) removes that schema's audit rows too; the trigger does not stop `DROP` or `ALTER SCHEMA … RENAME`.
- **Changes made in Keycloak's console are not in `audit_log`.** CubeBI does not see role, group or attribute changes
  made in Keycloak's admin console. Since task 1.7.3, Keycloak's own admin events record them in realm `cubebi` (below),
  which narrows the gap without closing it: what they do not say is carried to the [known limitations page](/guide/limitations) (task 1.8.9).
  Under O3, CubeBI's admin area is read-only, so the "admin actions" this log will record may be an empty set until that
  area writes anything.
- **A failed audit write is visible.** A content change answers 500 while `audit_log` cannot be written, or an insert
  stores no row; a sign-in fails. Sign-outs, ended sessions and refusals go on, with a log line per lost record.
- **Write volume is bounded** by rule 4 for unauthenticated requests (none) and for one session's refusals (one per
  table entry and minute, while the map holds fewer than 10,000 pairs). The bound is per session, not per person: a
  person can hold many sessions, and a signed-in person writes one row per sign-in, and an Explorer one per content
  change, at the speed of their requests. The table grows with use, without limit, by D-1.7-a.

## Reading the log

*Added with task 1.7.2 (plan 1.7 package 2, 2026-12-20).*

**Who.** Admins (D-1.5-b of plan 1.5), through `GET /api/audit-log` and the page [Audit log](/guide/audit-log). The gate decides
with the effective role, so an admin under a lower role's "view as" context ([ADR 0036](/decisions/0036-view-as)) is refused as
that role would be, and the refusal is recorded.

**The search.** By subject (exact), by a part of the username (literal, whatever its case), by action, by outcome and by a window
of time (the start in it, the end not), newest first, at most 200 records, with a flag that says when more match. A time
needs its zone, so a search means the same on every host. Every value is checked before the database is asked, and is
bound, never part of the statement ([reference](/reference/configuration#the-search)).

**Reading writes nothing.** A search is not an audited event: a record per search would make the log grow by being read, and would
bury what it is for. So the log does not say who read it.

**The names in the query log.** `GET /api/query-log`, which Developers read, gives each row a `username`: the one in the latest
`sign-in` record of the row's subject, or `null` without one. The source is this log and not the sessions, because a session's
row goes at sign-out, and an old query must still name its person. It is the name at the latest sign-in, not at the time of the
query. With it **usernames, and nothing else of `audit_log`, are readable by Developers**, who could already read the subjects
and the queries. Under another identity provider a username may be an e-mail address (rule 2).

**Cost.** The search by name reads the whole table, which is kept forever: accepted while the log is small. An index on
`lower(actor_name)` would be a migration of its own.

## Keycloak's admin events (task 1.7.3)

**Context.** Role, group and attribute changes made in Keycloak's admin console never reach the platform, so
`audit_log` cannot hold them. Until task 1.7.3 nothing recorded them: realm `cubebi` had Keycloak's admin events off.

**Decision.** The realm script `0006_admin_events.sh` ([ADR 0023](/decisions/0023-realm-as-versioned-scripts), its
note of 2026-12-15) turns Keycloak's admin events on in realm `cubebi`, with their details off, no expiration, and login
events off. This **narrows** the gap; it does not close it.

**A second store, outside rules 1 to 4.** Keycloak's admin events are not `audit_log`, and the rules above do not cover
them:

- They hold an IP address: Keycloak always records `authDetails.ipAddress` and cannot be told not to. Behind the proxy
  it is the address the proxy saw and passed on in `X-Forwarded-For`, which for a connection from the host is the
  Docker network's gateway (`10.246.10.1` on the live stack, `10.246.31.1` on slot 1's copy in the spike), not the
  person's address and not the proxy's own; a person who comes in through an SSH tunnel shows the same gateway.
  `kcadm.sh` run inside the Keycloak container with `docker exec` (`verify.sh`'s reads, the tests) records `127.0.0.1`;
  the realm driver (`cubebi-realm`) and `scripts/seed-users.sh` (a short-lived container on the stack's network) record
  their own container's address on that network, which changes from one run to the next.
- A group-membership event also holds the changed user's username and e-mail address (D-1.7-k, below).
- A user update that disables or enables the user also holds the enabled flag's old and new value (D-1.7-l, below).
- They are not append-only: the master realm's administrator they record can clear them ("Clear admin events"), turn
  them off or set an expiration in the console. `./scripts/verify.sh` finds the settings changed at its next run (its
  check of `0006`'s settings); it does not find a clearing.
- They live in Keycloak's database (`keycloak`, table `admin_event_entity`), not in `bi_app`.

**D-1.7-g: details off** (2026-12-15, taken by the orchestrator on the owner's behalf under the owner's instruction of
that day). Keycloak's "include representation" (`adminEventsDetailsEnabled`) stays off, so an event does not hold the
changed object's JSON. Reason: a representation can hold more than a name and a role (a user's attributes and e-mail, a
client's configuration), and whether every Keycloak release masks every secret in it (a regenerated client secret, an
identity provider's client secret) is not something this repository can check on every upgrade. The price: an event
does not say which role was granted, which group's name, or which attribute changed. Turning details on is a later choice, after a
spike of its own. Offered against: details on, with a spike of the representations of a password reset, a client
secret regeneration and an identity provider change.

**D-1.7-h: kept forever** (2026-12-15, the same standing). No expiration. What is kept forever: for every change made in
realm `cubebi` through the admin API, the administrator's user id, realm and client, the IP address Keycloak sees for the
request, the time, the operation, and the resource path, which holds the ids of the users and groups changed, those of
deleted accounts included, for a group-membership change that user's username and e-mail (D-1.7-k), and for a user
disabled or enabled the flag's old and new value (D-1.7-l). Admin events are few (people change roles rarely). Offered against: 365 days and 90 days, as
for D-1.7-a; not taken, because a role change is most useful long after it was made. Unlike `audit_log`'s, these
records can be cleared by the administrator. In Keycloak 26.8.2 the expiration is the realm attribute
`adminEventsExpiration` (in seconds), which the admin console writes and the scheduled clean-up reads; it must stay
absent, and its name is checked again at every Keycloak upgrade ([Bill of materials](/reference/versions)).

**D-1.7-k: the username and e-mail in group-membership events** (2026-12-15, taken by the orchestrator on the owner's
behalf under the owner's instruction of that day, after the build's spike stopped on it). Keycloak 26.8.2 writes the
changed user's username and e-mail address into every group-membership admin event, in a `details` map with exactly the
keys `email` and `username` (for a user without an e-mail address, `username` alone, as the build's realm tests found),
whatever `adminEventsDetailsEnabled` says; no setting stops it. It is accepted and kept
forever with the rest. Reasons: group membership decides what rows and members a person sees (`all-countries`,
`finance`), so whose membership changed is the record's point, and the username is what `audit_log` keeps forever too;
the e-mail is the same value Keycloak already holds for every live account, and the events hold no secret. The cost:
for a deleted account, its username and e-mail stay in these events, and rule 2's exclusion of an e-mail from
`audit_log` does not reach them. Offered against: an expiration for all admin events (Keycloak has none for this field
alone), which a later realm script can still set; and dropping the package. The owner can overrule it: a later realm
script can set `adminEventsExpiration`, and the administrator can clear the events.

**D-1.7-l: the enabled flag in user-update events** (2026-12-16, decided by the owner: "Yes, accept"). Disabling or
enabling a user through the admin API writes an `UPDATE` of `users/<id>` whose `details` hold exactly
`previous_enabled` and `updated_enabled`, each the string `true` or `false` (Keycloak 26.8.2's `UserResource`, and only
when `enabled` changes). No name, e-mail, attribute value, representation or secret is in them. Accepted like D-1.7-k:
whether an account was switched off, and when, is what such a record is for.

**What an event holds** (Keycloak 26.8.2, details off; spike question 2 of plan 1.7 package 3). Every event has exactly
the keys `authDetails`, `id`, `operationType`, `realmId`, `resourcePath`, `resourceType` and `time`, and in
`authDetails` exactly `clientId` (the internal id of the client used: `admin-cli` for `kcadm.sh`, the admin console's
own client for the console), `ipAddress`, `realmId` (`master`'s) and `userId` (the master administrator's). A
group-membership event has one key more, `details`, with exactly `email` and `username`, or `username` alone for a user
without an e-mail address (D-1.7-k). A user update that changes `enabled` has `details` with exactly `previous_enabled`
and `updated_enabled`, each `true` or `false` (D-1.7-l); any other `details`, on any event, is outside what was
accepted. No event has a
`representation`, and none in the spike held a role or group name, a first or last name, an attribute value, a password
or a secret (a password reset and a client secret regeneration included). `scripts/test-realm.sh` (case AE3) checks the
`details` rules (after disabling and enabling a user of its own) and the missing representation on every event of its
realm, with made-up events that each break one rule as its refusal cases, and the API test checks the key names of the
role-mapping events its role changes leave.

| Change in the console | What an event identifies | What it does not |
|---|---|---|
| A realm role granted or removed | that user's realm role mappings changed (`CREATE` or `DELETE` on `users/<id>/role-mappings/realm`), by whom, when | which role |
| A group membership changed | that user joined or left a group (`users/<id>/groups/<group id>`), and the user's username and e-mail (`details`, D-1.7-k) | the group's name (its id is in the path) |
| `country` or another attribute changed | that user was updated (`UPDATE` on `users/<id>`) | which attribute, old or new value; a `country` change looks like an e-mail edit |
| A user disabled or enabled | that user was updated (`UPDATE` on `users/<id>`), and the enabled flag's old and new value (`details`, `previous_enabled` and `updated_enabled`, D-1.7-l) | anything else changed in the same save |
| A user created or deleted | the user's id | the username |
| A password reset | `ACTION` on `users/<id>/reset-password` | the password |
| A client created, deleted, or its secret regenerated | `CREATE` or `DELETE` on `clients/<id>`, `ACTION` on `clients/<id>/client-secret` | the client's name and the secret |

**Further limits** (carried to the [known limitations page](/guide/limitations), task 1.8.9, as open items):

- **Who.** The realm driver, `scripts/seed-users.sh` and every person using the console sign in as the same master
  account `admin`. An event tells the console from `kcadm.sh` by client, not one person from another. Realm `master`'s
  admin events stay off, so a second master administrator, or a change of the administrator's password, leaves no
  record.
- **Another identity provider.** Under task 1.4.8 (another identity provider), role and group changes happen in that
  provider, and these events record none of them.
- **Login events stay off** (`eventsEnabled`), and `verify.sh` pins that: CubeBI records its own sign-ins in
  `audit_log`; a wrong password stays at Keycloak, unrecorded.

**Which events the stack itself makes** (found on slot 1's copies; all by `admin-cli` from the realm driver's container,
spike question 5). Turning admin events on is not itself recorded; the driver's record of `0006` (a realm attribute) is
the first event, an `UPDATE` of the realm. On an upgrade that is the only one. On a fresh install the driver's next steps
follow: an `UPDATE` of `clients/<id>` (the per-install redirect URIs and secret of `bi-platform`), and for the first
administrator `owner` a `CREATE` of the user, a `CREATE` of its realm role mappings, a `CREATE` of its group membership
(`details` with `username` alone: `owner` has no e-mail address) and an `UPDATE` of the realm (the marker): six events.
A deploy with nothing new to apply writes none (`scripts/test-realm.sh` counts them around a second driver run; the
upgrade rehearsal's second deploy wrote none), nor does a `verify.sh` run. `scripts/seed-users.sh` (one
`partialImport`) writes one `CREATE` per user it adds, with the resource type `REALM` and the path `users/<id>`.

**How to read them.** In the admin console (`http://127.0.0.1:18456/auth/admin/`, realm `cubebi`): "Events", the tab
"Admin events" (with filters by resource path, operation and time). Or, read-only, with the administrator's password
passed by name and never on a command line:

```sh
KC_CLI_PASSWORD="$(grep '^KEYCLOAK_ADMIN_PASSWORD=' .env | cut -d= -f2-)" docker exec -e KC_CLI_PASSWORD cubebi-keycloak \
  /opt/keycloak/bin/kcadm.sh get admin-events -r cubebi -q max=100 \
  --no-config --server http://localhost:8080/auth --realm master --user admin
```

The listing answers the newest event first and, without `-q max=…`, at most 100 events (Keycloak's default page size,
found on a copy with 108 events); page further with `-q first=100` or a larger `max`. Add `-q resourcePath=users/<id>/role-mappings/realm` (or another path; `*` matches any part) to read one
person's changes, and `-q operationTypes=CREATE` and so on to narrow further.

**Backup and restore.** They are rows of the `keycloak` database, backed up and restored with it as a whole-database
dump ([Backup and restore](/runbooks/backup-restore)); no test compares them across a restore. A restore puts them back
to the backup's time: events after it are gone. A dump from before `0006` leaves admin events off until the next deploy
applies `0006` again (the dump holds no record of it).

**Keycloak's log.** It gains no line for an admin event: the realm's listener `jboss-logging` writes a successful event at
the debug level, below the log level Keycloak runs at (spike question 4).

## Alternatives considered

- **A second database role that owns `audit_log`**, with `bi_app` granted `INSERT` and `SELECT` only. Stronger, but it
  needs a role that the first-start script and `cubebi-db-setup` create and the migrations can use, which is more than
  this task. Recorded above as the later hardening; the trigger and the `verify.sh` checks are the rule until then.
- **Writing refusals and sign-outs in the request's path.** A sign-out that waits for its record can be blocked by the
  audit log, which plan 1.7 rule 3 forbids; a refusal's answer would depend on the database.
- **Recording every failed callback.** Anyone can cause them without a person, so they would let an unauthenticated
  client fill the table (rule 4); they stay in the auth log.
- **Shipping the records to DataMesh.** Out of scope (O15): DataMesh audits governed queries, CubeBI its own screens.
