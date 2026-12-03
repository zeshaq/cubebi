# ADR 0020: Versioned migrations with our own runner

**Status:** Accepted · **Date:** 2026-12-03 · **Applies from:** Phase 1 (task 1.1.2)

## Context

Until task 1.1.2 the schema of `bi_app`, the database that holds the owner's saved charts and dashboards, came from
two places. `db/init/sql/app.sql` created `charts`, `dashboards` and `dashboard_items`, but only on the first start
of an empty data volume. The platform service created `query_log` at every start with `CREATE TABLE IF NOT EXISTS`.
Neither can change a table that already exists, and nothing recorded which schema a database had. Epic 1.6 turns
`charts` into `reports`, the first real change to existing tables holding the owner's content, so the schema needs a
history before then: numbered changes, applied once, in order, recorded in the database, and checked.

## Decision

- **Plain SQL files** in `platform/migrations/`, named `NNNN_name.sql` (four digits, then lower-case letters,
  digits and underscores). `0001_baseline.sql` is the schema as it stood, written with `IF NOT EXISTS` and the
  exact names of the existing constraints and indexes, so it changes nothing on an existing install and creates
  everything on a fresh one. Every later change is a new file with the next number. **An applied file is never
  edited**; a correction is a new migration.
- **Our own runner,** `platform/src/migrate.ts`, about 350 lines with its comments and no new dependency
  (it uses `pg`, which the platform already has). It runs in a one-shot container, `cubebi-migrate`, built from the
  platform image, after the database is healthy; the platform starts only when it has exited with status 0. The
  container starts the entry file `dist/migrate-main.js`, which always calls the runner and exits with its status,
  so it cannot exit 0 having done nothing. It reads `APP_DB_URL` only, connects as `bi_app` (so `bi_app` owns everything it creates),
  and never prints the URL or the password.
- **What the runner does**, on one connection:
  1. takes a **session-level Postgres advisory lock**, `pg_advisory_lock(109355813134953)` (the ASCII bytes of
     `cubebi` read as one number, `0x637562656269`). A second runner waits until the first has finished and then
     finds nothing to apply. The lock is released when the connection ends, also if the runner dies;
  2. creates `schema_migrations (version, name, checksum, applied_at)` if it is missing. The shape of that table is
     written in the runner (`CREATE_TABLE` in `migrate.ts`), not in a migration file, and it is **as frozen as an
     applied migration**: from the first deploy on, a change to that text would make a fresh install differ from
     an existing one. A change to the table is a new migration file;
  3. compares the files with the rows and **refuses**, with exit status 1 and nothing changed, when an applied
     file's checksum or name no longer matches, when the database holds a version no file has (it was migrated by
     newer code), or when a file that was never applied is numbered below the newest applied version. It also
     refuses a folder with anything in it that is not a migration file, two files with one version, and a file that
     is not valid UTF-8;
  4. applies each pending file **in its own transaction together with its `schema_migrations` row**: both are
     committed or neither is. A file that fails is rolled back and the runner exits 1, so a failed migration leaves
     no trace of itself (files applied before it stay applied). A file must not contain `COMMIT` or `ROLLBACK`, and
     the runner cannot prevent one: Postgres runs the file as one message, so a `COMMIT` in it commits what ran
     before it, and the statements after it run outside the runner's transaction and are committed too unless one
     fails. The runner **detects** such a file afterwards (the transaction id changed, the session is outside any
     transaction after an error, or its own transaction shows as committed), writes no `schema_migrations` row,
     exits 1 and says that the file was **not** rolled back as a whole and that `bi_app` must be checked by hand;
     the next run would apply the file again. A rehearsal meets this before the live database does.
- **The checksum** is SHA-256 over the file's **bytes** as read from disk, not over decoded or normalised text, so a
  change of line endings (LF to CRLF), of encoding or of trailing whitespace counts as a change and is refused.
- **No down-migrations.** The way back from a migration is a restore of the backup taken before the deploy
  ([Backup and restore](/runbooks/backup-restore)): the restore sets the current `public` schema of `bi_app` aside,
  restores the dump into a new, empty `public`, and brings the stack up with `docker compose up -d --wait`, whose
  migrations bring an older dump forward to the current schema; the set-aside schema is dropped only after the
  restore was checked, or put back if any step failed.
- `./scripts/verify.sh` checks that `cubebi-migrate` exited with code 0 and that `schema_migrations` is at the
  newest file in the platform image. `./scripts/test-migrations.sh`, run in CI, proves the refusals, the single
  application under two runners that wait for the lock at the same moment, and what a file with `COMMIT` leaves.
  `./scripts/test-restore-runbook.sh` runs the runbook's backup and restore blocks as written on a whole stack, in
  every rehearsal and in CI. A unit test pins the SHA-256 of every applied file, and `.gitattributes` keeps git from
  converting their line endings.

## Consequences

- The schema of `bi_app` has one source, in one language, in the same image and repository as the code that reads
  it; a reviewer sees a schema change as a plain SQL file in the pull request.
- A deploy runs the migrations before the new platform starts, so new code never meets an old schema. Old code is
  not protected from a new schema: rolling back the code after a migration means restoring the backup.
- `docker compose up` runs `cubebi-migrate` again each time; with nothing pending it only reads and exits 0. The
  container stays in state "exited", which `verify.sh` and the fingerprint guard expect.
- Every migration file is immutable once applied anywhere, including a deploy that was then rolled back; a mistake
  in one costs a further migration, never an edit.
- We maintain the runner and its tests ourselves, and it does less than a full tool: no down-migrations, no
  out-of-order application, no repeatable migrations, no dry run. Each of these would be added only when needed.

## Alternatives considered

- **`node-pg-migrate`:** mature and also Node. But it brings a dependency tree into the image that runs as the
  owner's database role, its migrations are JavaScript functions by default (SQL is an option), and it keeps its own
  table and lock conventions that we would document and test anyway. What we need is about a hundred lines of it.
- **`dbmate`:** a single Go binary with plain SQL files and a lock. But it is another image or binary to pin and
  update, it reads the URL from its own variable conventions, and its files carry up and down sections, while we
  decided on no down-migrations. The checks we want (a checksum of the applied file, refusing an unknown version)
  are not all built in.
- **Keep `CREATE TABLE IF NOT EXISTS` at start-up:** no new moving parts, but it cannot change an existing table,
  records nothing, and runs as part of every start of a long-running service.
