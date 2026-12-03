# Backup and restore

What holds state, how to back it up, and how to restore it. The blocks of commands for the application database
below are run exactly as written, in bash, by `./scripts/test-restore-runbook.sh`, with nothing added: against a
throwaway copy of the stack in every rehearsal (`./scripts/rehearse-rebuild.sh`), where the only changes are the
copy's container names (`cubebi-rb-…` for `cubebi-…`) and its folder, and against CI's own stack, unchanged, on every
pull request. It checks the success path twice in a row and every failure listed under "If a step fails" below.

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

From the repository folder (`cd ~/cubebi`), in bash:

```sh
# runbook-block: backup
(
  set -euo pipefail -o noclobber      # stop at the first error; never overwrite an existing file
  umask 077                           # the backups are readable by you only
  mkdir -p backups
  stamp="$(date -u +%Y%m%dT%H%M%SZ)-$(git rev-parse --short HEAD 2>/dev/null || echo nogit)"
  docker exec cubebi-db pg_dump -U cubebi_admin -Fc bi_app > "backups/bi_app-$stamp.dump"
  docker exec -i cubebi-db pg_restore --list < "backups/bi_app-$stamp.dump" > /dev/null
  cat .env > "backups/env-$stamp"     # contains secrets: keep the backups folder private
  echo "Backup written, and its table of contents reads: backups/bi_app-$stamp.dump and backups/env-$stamp"
)
```

Each backup gets a name of its own, from the time in UTC and the commit checked out in the repository folder, so it
never replaces an earlier one (`noclobber` refuses to write over a file that exists). That commit is the one the
stack runs only if the stack was deployed from this checkout and nothing was checked out since; a folder that is not
a git checkout gives `nogit`. The subshell stops at the first command that fails, including `pg_dump` itself, and
then the last line is not printed: a file it left behind is not a usable backup.

`pg_restore --list` reads the dump's **table of contents** only. It proves that `pg_restore` can read the file's header and its
catalogue of objects; it does not read the rows, so a dump whose data is damaged
passes it. Only a restore reads the data, which is why the restore below keeps the current content until the restore
has succeeded.

`backups/` is git-ignored. Copy it off the host; a backup on the same disk protects against mistakes, not against
losing the machine.

## Restore

Into a running stack, replacing the current app content. The schema of `bi_app` belongs to the migrations
([ADR 0020](/decisions/0020-versioned-migrations)), and a dump may be older than the schema the code expects, so the
restore puts the dump into an empty `public` schema of `bi_app` and then runs the migrations, which bring an older
dump up to the current version. (A plain `pg_restore --clean` would drop and recreate only the tables the dump holds
and leave newer tables in place, with their rows.)

**Nothing is deleted until you say so.** The current `public` schema is not dropped: it is renamed aside, to
`restore_saved_<UTC date>_<UTC time>`, with every table and row in it, and a new, empty `public` is created in the same
transaction. If any later step fails, the "put it back" block returns the set-aside schema. Only when you have looked
at the restored app do you drop the set-aside schema, with a block of its own.

Run every block from the repository folder (`cd ~/cubebi`), in bash, at the commit the stack runs. Each block that
changes something is a subshell with `set -euo pipefail`: it stops at the first command that fails, by itself.

**1. Take a backup of the current content** with the backup block above. The set-aside schema already keeps it inside the
database; the backup is a second copy outside it.

**2. Name the dump to restore**, for example:

```sh
DUMP=backups/bi_app-20261203T101500Z-4bf8e83.dump
```

**3. Look at the current counts** (read-only; run it again after the restore to compare):

```sh
# runbook-block: counts
docker exec -i cubebi-db psql -X -v ON_ERROR_STOP=1 -U cubebi_admin -d bi_app <<'SQL'
SELECT s.nspname AS schema,
  (xpath('/row/n/text()', query_to_xml(format('SELECT count(*) AS n FROM %I.charts', s.nspname), false, true, '')))[1]::text::int AS charts,
  (xpath('/row/n/text()', query_to_xml(format('SELECT count(*) AS n FROM %I.dashboards', s.nspname), false, true, '')))[1]::text::int AS dashboards,
  (xpath('/row/n/text()', query_to_xml(format('SELECT count(*) AS n FROM %I.dashboard_items', s.nspname), false, true, '')))[1]::text::int AS tiles
FROM pg_namespace s
WHERE (s.nspname = 'public' OR s.nspname LIKE 'restore\_saved\_%')
  AND to_regclass(format('%I.charts', s.nspname)) IS NOT NULL
  AND to_regclass(format('%I.dashboards', s.nspname)) IS NOT NULL
  AND to_regclass(format('%I.dashboard_items', s.nspname)) IS NOT NULL
ORDER BY s.nspname;
SQL
```

It prints one line per schema that holds the app's tables: `public` (what the app shows) and, after a restore, the
set-aside `restore_saved_…` (what it showed before). `./scripts/verify.sh` checks that the stack works; it does not
look at the saved charts and dashboards, so these counts, and the app itself, are how you check the content.

**4. Restore:**

```sh
# runbook-block: restore
(
  set -euo pipefail
  : "${DUMP:?set DUMP to the dump to restore first (step 2); nothing was changed}"
  docker exec -i cubebi-db pg_restore --list < "$DUMP" > /dev/null   # the table of contents reads (not the data)
  saved="$(docker exec cubebi-db psql -X -At -v ON_ERROR_STOP=1 -U cubebi_admin -d bi_app \
    -c "SELECT string_agg(nspname, ' ') FROM pg_namespace WHERE nspname LIKE 'restore\_saved\_%'")"
  if [ -n "$saved" ]; then
    echo "A set-aside schema from an earlier restore exists ($saved): drop it or put it back first. Nothing was changed." >&2
    exit 1
  fi
  saved="restore_saved_$(date -u +%Y%m%d_%H%M%S)"
  docker compose stop platform                                       # no writes while the content is swapped
  docker exec -i cubebi-db psql -X -v ON_ERROR_STOP=1 -v saved="$saved" -U cubebi_admin -d bi_app <<'SQL'
BEGIN;
ALTER SCHEMA public RENAME TO :"saved";
CREATE SCHEMA public AUTHORIZATION pg_database_owner;
GRANT USAGE ON SCHEMA public TO PUBLIC;
COMMENT ON SCHEMA public IS 'standard public schema';
COMMIT;
SQL
  echo "The current content is set aside in schema $saved."
  docker exec -i cubebi-db pg_restore -U bi_app -d bi_app --no-owner --no-privileges --single-transaction < "$DUMP"
  docker compose up -d --wait                                        # migrations first; the platform starts only if they succeed
  ./scripts/verify.sh
  echo "Restored $DUMP. The previous content is still in schema $saved: look at the app, then drop it (step 6)."
)
```

- It stops before changing anything when `DUMP` is unset or names a file that cannot be read, when `pg_restore`
  cannot read the dump's table of contents, or when a set-aside schema from an earlier restore still exists.
- The rename and the new `public` are one transaction: either the current content is set aside and an empty `public`
  exists, or nothing changed. The new `public` is exactly as a new database has it (owned by `pg_database_owner`,
  which in `bi_app` is its owner `bi_app`, with `USAGE` for everyone), so `bi_app` can create tables in it.
- `pg_restore` runs as `bi_app` itself, so `bi_app` owns every restored table and sequence, and in one transaction:
  if the data is damaged, nothing of the dump is restored and `public` stays empty.
- `docker compose up -d --wait` is the path every deploy takes: it runs `cubebi-migrate` first, and starts the
  platform only if the migrations exited with status 0. A dump taken before versioned migrations existed has no
  `schema_migrations`; the baseline `0001` changes nothing in it and is recorded. A dump taken by a newer version of
  CubeBI than the one running is refused by the migrations (exit 1); `up` then fails and the platform stays stopped.
- `./scripts/verify.sh` checks the running stack (42 checks), not the restored rows: use the counts (step 3) and the
  app.

**5. Look at the app** (`http://localhost:18450`) and at the counts (step 3).

**6. When the restored content is right, drop the set-aside schema.** This is the only step that deletes content:

```sh
# runbook-block: drop-saved
(
  set -euo pipefail
  saved="$(docker exec cubebi-db psql -X -At -v ON_ERROR_STOP=1 -U cubebi_admin -d bi_app \
    -c "SELECT string_agg(nspname, ' ') FROM pg_namespace WHERE nspname LIKE 'restore\_saved\_%'")"
  case "$saved" in
    "") echo "No set-aside schema: nothing to drop." ;;
    *" "*) echo "More than one set-aside schema ($saved); drop the one you mean by hand. Nothing was changed." >&2; exit 1 ;;
    *)
      docker exec -i cubebi-db psql -X -v ON_ERROR_STOP=1 -v saved="$saved" -U cubebi_admin -d bi_app <<'SQL'
DROP SCHEMA :"saved" CASCADE;
SQL
      echo "Dropped schema $saved." ;;
  esac
)
```

### If a step fails: put it back

If the restore block stopped with an error, or the restored app is not what you expected, run this block. It works
from every point the restore can stop at: it drops what is in `public` (an empty schema, a half-done or refused
restore) and renames the set-aside schema back to `public`, in one transaction, and then brings the stack up the
deploy way. When there is no set-aside schema (the restore stopped before it moved anything), it only brings the
stack up.

```sh
# runbook-block: put-back
(
  set -euo pipefail
  saved="$(docker exec cubebi-db psql -X -At -v ON_ERROR_STOP=1 -U cubebi_admin -d bi_app \
    -c "SELECT string_agg(nspname, ' ') FROM pg_namespace WHERE nspname LIKE 'restore\_saved\_%'")"
  case "$saved" in
    "") echo "No set-aside schema: the content was never moved, so there is nothing to put back." ;;
    *" "*) echo "More than one set-aside schema ($saved); put back the one you mean by hand. Nothing was changed." >&2; exit 1 ;;
    *)
      docker compose stop platform
      docker exec -i cubebi-db psql -X -v ON_ERROR_STOP=1 -v saved="$saved" -U cubebi_admin -d bi_app <<'SQL'
BEGIN;
DROP SCHEMA IF EXISTS public CASCADE;
ALTER SCHEMA :"saved" RENAME TO public;
COMMIT;
SQL
      echo "Put back the content of schema $saved as public." ;;
  esac
  docker compose up -d --wait
  ./scripts/verify.sh
)
```

| Where the restore stopped | State it leaves | What to do |
|---|---|---|
| `DUMP` unset or unreadable, table of contents unreadable, earlier set-aside schema exists | Nothing changed; the platform still runs | Correct the cause; "put it back" only brings the stack up |
| `docker compose stop platform` or the rename | Nothing moved (the rename is one transaction); the platform may be stopped | "Put it back" brings the stack up |
| `pg_restore` (damaged data, wrong file) | Content set aside, `public` empty, platform stopped | "Put it back" |
| `docker compose up` (the migrations refused the dump) | Content set aside, the dump in `public`, platform stopped | "Put it back" |
| `./scripts/verify.sh`, or the app looks wrong | Content set aside, the dump in `public`, platform running | "Put it back" (it stops the platform first) |

The set-aside schema also counts as content for a backup: a backup taken while it exists holds it too. Drop it or
put it back before the next backup you mean to keep.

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
