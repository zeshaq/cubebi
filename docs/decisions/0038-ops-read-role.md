# ADR 0038: A read role for `bi_app`, and no superuser session on it

**Status:** Accepted (the task was added for the owner on 2026-12-15, D-1.7-f) · **Date:** 2026-12-21 ·
**Applies from:** epic 1.1, package 11 (task 1.1.9)

## Context

The scripts and the restore runbook opened the database `bi_app` as `cubebi_admin`, the superuser. The role `bi_app` owns
that database and may create functions, operators, triggers and views in it, and a dump can carry them. A superuser session
that meets such an object runs its code with the superuser's rights: over every database, and over files of the server.
So whoever held `bi_app`'s password could wait for the next `./scripts/verify.sh` or restore and become the superuser
(plan 1.7 package 1, G1 pass 3, S2).

## Decision

- **No `psql`, `pg_dump` or `pg_restore` that a script or a runbook runs on `bi_app` is `cubebi_admin`.** There are two
  other roles, chosen by what the session does:
  - **`cubebi_ops`, a new read role,** for a session that only reads the catalogue or the schema `public`: the checks of
    `verify.sh`, the runbook's look-ups of set-aside schemas, `test-realm.sh`.
  - **`bi_app`, the owner,** for everything else: what writes or changes the schema (the API and browser tests, the
    restore, drop and put-back blocks), what reads a set-aside schema or needs a temporary table (the counts, the
    put-back's preview, the check of the dump's table of contents). Running `bi_app`'s own code as `bi_app` gains nothing.
- **Two sessions that only read still run as `bi_app`:** the backup block's `pg_dump` and the content hash of
  `rehearse-rebuild.sh`. Both run against a stack from before this record, where `cubebi_ops` does not exist yet: the
  deploy backs up before the `up` that creates the role, and an upgrade rehearsal hashes the older stack.
- **`cubebi_ops` has `LOGIN`, no other attribute and no password.** The scripts reach it over the container's local socket.
  The published port asks for a password (`scram-sha-256`), and a role without one is always refused. So there is no new
  secret and no `.env` key.
- **`cubebi-db-setup` creates it, on every `up`,** so an existing install gets it at its next deploy, and a role changed by
  hand is corrected. The grants (`CONNECT`, `USAGE` on `public`, `SELECT` on its tables and sequences) are made by `bi_app`
  itself, with default privileges for what a later migration creates. That session holds the migration runner's advisory
  lock, since `cubebi-migrate` may start at the same moment. It fails closed: a wrong `APP_DB_PASSWORD`, or migrations that
  hold the lock for 10 minutes, fail the `up`.
- **The default privileges name no schema.** An entry bound to `public` would follow that schema when a restore renames it
  aside, and the tables of the new `public` would be unreadable.
- **Two checks of `verify.sh` keep it so:** a scan of `scripts/`, `docs/runbooks/` and `db/` for a session that breaks the
  rule, and a probe of what the role may do, asked of the catalogue without trying a write.

## Consequences

- An object planted in `bi_app` runs with the rights of `cubebi_ops` or of `bi_app`, never the superuser's.
- `cubebi-db-setup` needs `APP_DB_PASSWORD`. Changing that password in `.env` alone now stops the `up` there, with a message,
  where before the migrations failed on it.
- The scan reads text, one file at a time, and refuses what it cannot follow: a session with no user that names `bi_app`, a
  default of `bi_app`, a default set through `${name:=…}`, a database in a variable outside the function that sets it, a
  user or database in the environment on the command's line, `pg_restore --create`, `pg_dumpall`,
  psql's `\c`, a connection string. A shortened long option and a user given by position count too. It does **not** find:
  - a command, an option or a name put together from pieces at run time, or a client whose name is in a variable or a
    substitution;
  - `PGUSER`, `PGDATABASE` or `PGSERVICE` set or exported on an earlier line than the command;
  - a helper sourced from another file and called with `bi_app` there;
  - a function that sets a variable of the function that called it;
  - one of the variables the scan allows as a database (`$saved` and the restore test's), when it gets `bi_app` from another
    variable or a command;
  - statements that reach `psql` from elsewhere: a file from outside `scripts/`, `docs/runbooks/` and `db/` (`-f` or `<`),
    or a pipe, such as a dump made with `--create`, which holds its own change to `bi_app`;
  - `dblink` inside a statement, or another client (`vacuumdb`, a driver).
- A session typed by hand is not found either. For the agents it is a limit instead: a builder's or a reviewer's session on
  `bi_app` runs as `cubebi_ops` or `bi_app`.
- Rights `cubebi_ops` has that no grant of ours gives:
  - it may connect to the database `postgres` and make temporary tables there, because that database keeps Postgres's
    default privileges for everyone;
  - `UPDATE` on the system view `pg_settings`, which every role has and which sets only the session's own settings;
  - creating large objects, which Postgres allows every role that can connect. `bi_app` uses none.
- A set-aside schema is `public` renamed, so it keeps its grants, and `cubebi_ops` can read one that was made after this
  record. No session relies on it: a schema set aside before has no such grants.
- The way back is the older commit and the same `up`. The role and its grants stay and do no harm: every restore uses
  `--no-privileges`.
- `cubebi_admin` still opens `postgres`, `warehouse` and `keycloak`, and the restore test's scratch databases, which hold a
  restored `bi_app` dump, on copies only.

## Alternatives considered

- **Keep the superuser with a search path of `pg_catalog`,** as the audit log's check did. It covers a read of the
  catalogue, not a read of a table (a view or a rule can stand in its place), nor a write that fires a trigger.
- **`bi_app` for every session.** Simpler, but a check that only reads would hold the right to change what it checks.
- **A password for `cubebi_ops`.** It would open the published port to one more role, and add a secret to keep, for sessions
  that all start inside the container.
- **The predefined role `pg_read_all_data`.** It reads every schema of every database the role can connect to, and it is a
  membership, where the check can now ask for none.
