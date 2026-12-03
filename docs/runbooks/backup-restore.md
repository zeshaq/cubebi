# Backup and restore

What holds state, how to back it up, and how to restore it. The backup and restore commands for the application
database below are run exactly as written by `./scripts/test-migrations.sh` against a throwaway database, in CI on
every pull request: the restored rows match the dump, the restored tables belong to `bi_app`, and the migrations
bring the restored database up to the current schema.

Scheduled backups and one-command scripts are planned for Phase 6 (tasks 6.2.1 and 6.2.2). Until then this is
a manual procedure.

## What holds state

| State | Where | Back it up? |
|---|---|---|
| Saved charts, dashboards, query log | Database `bi_app` in `cubebi-db` (volume `cubebi-pgdata`) | **Yes** |
| Secrets | `.env` in the repository folder (not in git) | **Yes**, somewhere safe and separate |
| Sample warehouse | Database `warehouse` in `cubebi-db` | No. Recreate it with the same `SEED_ANCHOR_DATE` |
| A real warehouse (later) | Your own data source | Yes, with that system's own tools |
| Pre-aggregations | Volume `cubebi-cubestore` | No. The refresh worker rebuilds them |
| Model, app, configuration, docs | Git | Already versioned |

Later phases add state: the Keycloak database, the model repository, chat history, schedules. Each phase updates
this page.

## Back up

From the repository folder (`cd ~/cubebi`):

```sh
(
  set -euo pipefail -o noclobber      # stop at the first error; never overwrite an existing file
  umask 077                           # the backups are readable by you only
  mkdir -p backups
  stamp="$(date -u +%Y%m%dT%H%M%SZ)-$(git rev-parse --short HEAD)"
  docker exec cubebi-db pg_dump -U cubebi_admin -Fc bi_app > "backups/bi_app-$stamp.dump"
  docker exec -i cubebi-db pg_restore --list < "backups/bi_app-$stamp.dump" > /dev/null
  cat .env > "backups/env-$stamp"     # contains secrets: keep the backups folder private
  echo "Backup written and readable: backups/bi_app-$stamp.dump and backups/env-$stamp"
)
```

Each backup gets a name of its own, from the time in UTC and the commit the stack runs, so it never replaces an
earlier one (`noclobber` refuses to write over a file that exists). The subshell stops at the first command that
fails, including `pg_dump` itself, and then the last line is not printed: a file it left behind is not a usable
backup. `pg_restore --list` reads the whole dump's table of contents without restoring anything.

`backups/` is git-ignored. Copy it off the host; a backup on the same disk protects against mistakes, not against
losing the machine.

## Restore

Into a running stack, replacing the current app content. The schema of `bi_app` belongs to the migrations
([ADR 0020](/decisions/0020-versioned-migrations)), and a dump may be older than the schema the code expects, so a
restore empties the `public` schema of `bi_app`, restores the dump into it, and then runs the migrations, which
bring an older dump up to the current version. (A plain `pg_restore --clean` would drop and recreate only the tables
the dump holds and leave newer tables in place, with their rows.)

From the repository folder, name the dump to restore first, for example:

```sh
DUMP=backups/bi_app-20261203T101500Z-4bf8e83.dump
```

Then:

```sh
docker compose stop platform                       # stop writes while restoring
docker exec -i cubebi-db pg_restore --list < "$DUMP" > /dev/null   # the dump is readable, before anything is removed
docker exec -i cubebi-db psql -X -v ON_ERROR_STOP=1 -U cubebi_admin -d bi_app <<'SQL'
DROP SCHEMA public CASCADE;
CREATE SCHEMA public AUTHORIZATION pg_database_owner;
GRANT USAGE ON SCHEMA public TO PUBLIC;
COMMENT ON SCHEMA public IS 'standard public schema';
SQL
docker exec -i cubebi-db pg_restore -U bi_app -d bi_app --no-owner --no-privileges --single-transaction < "$DUMP"
docker compose run --rm --no-deps migrate          # brings an older dump up to the current schema
docker compose start platform
./scripts/verify.sh
```

- The `psql` step **removes the current content** of `bi_app`: every table, with its rows, including
  `schema_migrations`. It recreates the `public` schema exactly as a new database has it (owned by
  `pg_database_owner`, which in `bi_app` is its owner `bi_app`), so `bi_app` can create tables in it again.
- `pg_restore` runs as `bi_app` itself, so `bi_app` owns every restored table and sequence, and in one transaction:
  if it fails, nothing of the dump is restored and the schema stays empty; correct the cause and run it again.
- The migrations then run as they do at every start (`cubebi-migrate`). A dump taken before versioned migrations
  existed has no `schema_migrations`; the baseline `0001` changes nothing in it and is recorded. A dump taken by a
  newer version of CubeBI than the one running is refused (exit 1, nothing changed): run that version, or restore an
  older dump.
- `./scripts/test-migrations.sh` runs exactly these commands (and the backup commands above) against a throwaway
  database, so the procedure is tested on every pull request.

On a new host, first follow the [rebuild runbook](/runbooks/rebuild) to section 3, then run the restore above
instead of seeding the demo.

**Secrets:** a database dump does not depend on the old `.env`. Restoring the old `.env` matters only if something
outside the stack holds the old SQL API password or tokens signed with the old API secret.

## Start completely clean

```sh
docker compose down -v      # DELETES both data volumes: warehouse, charts, dashboards, query log, pre-aggregations
```

Take a backup first. After this, the next `docker compose up` seeds the warehouse again from scratch, and the
migrations create the tables of `bi_app` again.
After a clean start, figures can be partial for a short while; see
[Rebuild from scratch, section 4](/runbooks/rebuild#_4-seed-the-demo-and-verify).
