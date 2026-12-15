# ADR 0032: The audit log

**Status:** Accepted · **Date:** 2026-12-15 · **Applies from:** epic 1.7, package 1 (task 1.7.1)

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
row, and the search of task 1.7.2 will only select. A statement-level trigger, `audit_log_append_only`, runs
`public.audit_log_append_only()` `BEFORE UPDATE OR DELETE OR TRUNCATE` and raises the fixed error `audit_log is
append-only`, for every role, the owner included. The tests' clean-up never deletes an audit row either.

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

**What "failed sign-in" covers.** A wrong password never reaches the platform: it stays at Keycloak, whose realm events
are off. The platform sees only callbacks, and most of a callback's failures come before any person is known (no state,
no cookie, two cookies, an unreadable or another state, expired, denied, the redeem's own errors, and an answer without
an ID token or without `auth_time`); `GET /api/auth/callback` is public, so anyone can cause those. They stay in the
auth log only. Only the four failures after the code is redeemed carry a subject Keycloak vouched for, and only they are
`sign-in-failed` records: `no_sid`, `no_refresh_token`, `auth_time` (after the one retry) and `store`.

**Kept forever (D-1.7-a).** Nothing deletes an audit row. The personal data kept is exactly the subject and the
username of rule 2, so a later retention or erasure rule has a clear target. Every backup of `bi_app` holds the log; a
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
- **Changes made in Keycloak's console are not recorded.** Who records role and group changes made in Keycloak's admin
  console: today nothing does. Realm `cubebi` has Keycloak's admin events off (no realm script sets
  `adminEventsEnabled`), and CubeBI does not see those changes. This is a known gap, carried to the known-limitations
  page (task 1.8.9). Turning admin events on is a realm script and is not part of task 1.7.1. Under O3, CubeBI's admin
  area is read-only, so the "admin actions" this log will record may be an empty set until that area writes anything.
- **A failed audit write is visible.** A content change answers 500 while `audit_log` cannot be written, or an insert
  stores no row; a sign-in fails. Sign-outs, ended sessions and refusals go on, with a log line per lost record.
- **Write volume is bounded** by rule 4 for unauthenticated requests (none) and for one session's refusals (one per
  table entry and minute, while the map holds fewer than 10,000 pairs). The bound is per session, not per person: a
  person can hold many sessions, and a signed-in person writes one row per sign-in, and an Explorer one per content
  change, at the speed of their requests. The table grows with use, without limit, by D-1.7-a.

## Alternatives considered

- **A second database role that owns `audit_log`**, with `bi_app` granted `INSERT` and `SELECT` only. Stronger, but it
  needs a role that the first-start script and `cubebi-db-setup` create and the migrations can use, which is more than
  this task. Recorded above as the later hardening; the trigger and the `verify.sh` checks are the rule until then.
- **Writing refusals and sign-outs in the request's path.** A sign-out that waits for its record can be blocked by the
  audit log, which plan 1.7 rule 3 forbids; a refusal's answer would depend on the database.
- **Recording every failed callback.** Anyone can cause them without a person, so they would let an unauthenticated
  client fill the table (rule 4); they stay in the auth log.
- **Shipping the records to DataMesh.** Out of scope (O15): DataMesh audits governed queries, CubeBI its own screens.
