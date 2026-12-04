# Backup and restore

What holds state, how to back it up, and how to restore it. The marked blocks of commands for the application
database below (each starts with a `# runbook-block:` line) are run exactly as written, in bash, by
`./scripts/test-restore-runbook.sh`, with nothing added: against a throwaway copy of the stack in every rehearsal
(`./scripts/rehearse-rebuild.sh`), where the only changes are the copy's names (`cubebi-rb-…` for `cubebi-…`), its
folder and the six variables that point `./scripts/verify.sh` at the copy, and against CI's own stack, unchanged, on
every pull request that changes code or this page. It checks the success path twice in a row, a dump older than the
code, a backup that holds a set-aside schema, and every row of the table under "If a step fails" below except a stop
at `docker compose stop platform` or at the rename, which it cannot cause from outside the block (the rename is one
transaction, so a stop there moves nothing). The restore block's check of the stack's image is tested with a
stand-in `docker` (`./scripts/test-restore-runbook.sh --self-test`).

The test refuses a block that starts a command it does not know, or that could leave the folder or the stack it was
given (`cd`, `pushd`, `eval`, `source`, another shell, a `-C` option): keep the blocks to the commands they use now. A
change to a marked block is reviewed as code, at the standard tier or above.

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

In bash, with the repository folder as the current folder:

```sh
# runbook-block: backup
(
  set -euo pipefail -o noclobber      # stop at the first error; never overwrite an existing file
  umask 077                           # the backups are readable by you only
  mkdir -p backups
  stamp="$(date -u +%Y%m%dT%H%M%SZ)-$(git rev-parse --short HEAD 2>/dev/null || echo nogit)"
  docker exec cubebi-db pg_dump -U cubebi_admin -Fc --exclude-schema='restore_saved_*' bi_app > "backups/bi_app-$stamp.dump"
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

The backup leaves out set-aside schemas (`restore_saved_…`, see [Restore](#restore)): such a schema holds the content
from before a restore, which the backup taken at step 1 of that restore already has. Backups taken before
2026-12-03 did not leave it out; see [Two set-aside schemas](#two-set-aside-schemas).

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

### Before you start: the folder and the commit the stack runs

Run every block in bash, with the repository folder as the current folder: the checkout the stack was deployed from.
Each block that changes something is a subshell with `set -euo pipefail`: it stops at the first command that fails,
by itself.

The restore and put-back blocks end with `docker compose up -d --wait`, which applies this folder's
`docker-compose.yml` to every service and starts the images `cubebi-platform:local`, `cubebi-proxy:local` and
`cubebi-cube:local` as they are (it builds nothing). So
**the folder must be at the commit the stack runs** before you use either block. Otherwise `up` brings up something
else: for example a migration container that the running image cannot start, which leaves the app down until the
right commit is checked out. To find that commit:

- The stack runs what the last deploy built from this folder (`docker compose up -d --build …`). On this host the
  orchestrator deploys the approved head of a pull request just before it merges it, so after a merge that is `main`.
- To check it, the first command below gives the time the running image was built, and the second lists the commits
  this folder was at and when it moved to each: the stack runs the commit the folder was at when the image was built.
  The third should list no changed tracked file.

  ```sh
  docker image inspect -f '{{.Created}}' cubebi-platform:local
  git reflog --date=iso -n 20
  git status --short
  ```

- If the folder is at another commit, check that commit out before you start, and check out your own work again
  afterwards.
- After a failed deploy ([Rebuild from scratch, section 3](/runbooks/rebuild#_3-start)), the image is the new one.
  Check out the commit the stack ran before and run its `docker compose up -d --build --wait` first: it builds that
  commit's image again (and fails when the database is already at a newer version, which the restore then corrects).

The restore block checks, before it changes anything, that every image the stack builds exists
(`cubebi-platform:local`, `cubebi-proxy:local`, `cubebi-cube:local`) and that each container started from one runs
the image that name has now (`cubebi-migrate` and `cubebi-platform` the platform image, `cubebi-proxy` the proxy's,
`cubebi-cube` and `cubebi-cube-refresh` Cube's), and stops with a message otherwise. It cannot see which commit the
images were built from; the steps above are for that.

### The procedure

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
    echo "A set-aside schema from an earlier restore exists ($saved). If that restore failed, or you have not" \
      "checked the app it restored, put it back (the put-back block). Drop it (step 6) only after you have" \
      "checked the restored app. With more than one, see Two set-aside schemas. Nothing was changed." >&2
    exit 1
  fi
  image="$(docker image inspect -f '{{.Id}}' cubebi-platform:local 2>/dev/null)" || image=none
  proxy_image="$(docker image inspect -f '{{.Id}}' cubebi-proxy:local 2>/dev/null)" || proxy_image=none
  cube_image="$(docker image inspect -f '{{.Id}}' cubebi-cube:local 2>/dev/null)" || cube_image=none
  migrate_runs="$(docker container inspect -f '{{.Image}}' cubebi-migrate 2>/dev/null)" || migrate_runs=none
  platform_runs="$(docker container inspect -f '{{.Image}}' cubebi-platform 2>/dev/null)" || platform_runs=none
  proxy_runs="$(docker container inspect -f '{{.Image}}' cubebi-proxy 2>/dev/null)" || proxy_runs=none
  cube_runs="$(docker container inspect -f '{{.Image}}' cubebi-cube 2>/dev/null)" || cube_runs=none
  refresh_runs="$(docker container inspect -f '{{.Image}}' cubebi-cube-refresh 2>/dev/null)" || refresh_runs=none
  if [ "$image" = none ] || [ "$proxy_image" = none ] || [ "$cube_image" = none ] ||
    [ "$migrate_runs" != "$image" ] || [ "$platform_runs" != "$image" ] || [ "$proxy_runs" != "$proxy_image" ] ||
    [ "$cube_runs" != "$cube_image" ] || [ "$refresh_runs" != "$cube_image" ]; then
    echo "The containers do not all run the images cubebi-platform:local, cubebi-proxy:local and cubebi-cube:local" \
      "as they are now (or one of them does not exist), so the start at the end of this block would not bring back" \
      "the stack that runs now. Use the folder and the commit the stack was deployed from (see Before you start)." \
      "Nothing was changed." >&2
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
  cannot read the dump's table of contents, when a set-aside schema from an earlier restore still exists (the message
  says which block to use), or when a container does not run the image its `cubebi-…:local` name has now, or one of
  those images does not exist (see [Before you start](#before-you-start-the-folder-and-the-commit-the-stack-runs)).
- The rename and the new `public` are one transaction: either the current content is set aside and an empty `public`
  exists, or nothing changed. The new `public` is exactly as a new database has it (owned by `pg_database_owner`,
  which in `bi_app` is its owner `bi_app`, with `USAGE` for everyone), so `bi_app` can create tables in it.
- `pg_restore` runs as `bi_app` itself, so `bi_app` owns every restored table and sequence, and in one transaction:
  if the data is damaged, nothing of the dump is restored and `public` stays empty.
- `docker compose up -d --wait` is the path every deploy takes: it runs `cubebi-migrate` first, and starts the
  platform only if the migrations exited with status 0. A dump taken before versioned migrations existed has no
  `schema_migrations`; the baseline `0001` changes nothing in it and is recorded. A dump taken by a newer version of
  CubeBI than the one running is refused by the migrations (exit 1); `up` then fails and the platform stays stopped.
- `./scripts/verify.sh` checks the running stack (102 checks, 105 on a copy), not the restored rows: use the counts (step 3) and the
  app.

**5. Look at the app** (`http://localhost:18450`) and at the counts (step 3).

**6. When the restored content is right, drop the set-aside schema.** This deletes the content from before the
restore (the backup of step 1 still has it). The block refuses when `public` does not hold the app's tables, as after
a restore that stopped before the dump was in: the set-aside schema is then the only copy in the database, and the
put-back block is the one to use.

```sh
# runbook-block: drop-saved
(
  set -euo pipefail
  saved="$(docker exec cubebi-db psql -X -At -v ON_ERROR_STOP=1 -U cubebi_admin -d bi_app \
    -c "SELECT string_agg(nspname, ' ') FROM pg_namespace WHERE nspname LIKE 'restore\_saved\_%'")"
  case "$saved" in
    "") echo "No set-aside schema: nothing to drop." ;;
    *" "*) echo "More than one set-aside schema ($saved): see Two set-aside schemas. Nothing was changed." >&2; exit 1 ;;
    *)
      docker exec -i cubebi-db psql -X -v ON_ERROR_STOP=1 -v saved="$saved" -U cubebi_admin -d bi_app <<'SQL'
BEGIN;
DO $$
BEGIN
  IF to_regclass('public.charts') IS NULL OR to_regclass('public.dashboards') IS NULL
     OR to_regclass('public.dashboard_items') IS NULL THEN
    RAISE EXCEPTION 'public does not hold the app tables, so the set-aside schema may be the only copy of the content: put it back instead (the put-back block). Nothing was changed.';
  END IF;
END
$$;
DROP SCHEMA :"saved" CASCADE;
COMMIT;
SQL
      echo "Dropped schema $saved." ;;
  esac
)
```

### If a step fails: put it back

If the restore block stopped with an error, or the restored app is not what you expected, run this block from the
same folder. It works from every point the restore can stop at: it drops what is in `public` (an empty schema, a
half-done or refused restore, or, after a restore that completed, the restored content) and renames the set-aside
schema back to `public`, in one transaction, and then brings the stack up the deploy way. Before it changes anything
it prints what it is about to drop and what it puts back, with their counts. When there is no set-aside schema (the
restore stopped before it moved anything), it only brings the stack up.

Put-back deletes too: after a restore that completed, what `public` holds is the restored content, and anything
created in the app since. Use it then only when you mean to go back to the content from before the restore.

```sh
# runbook-block: put-back
(
  set -euo pipefail
  saved="$(docker exec cubebi-db psql -X -At -v ON_ERROR_STOP=1 -U cubebi_admin -d bi_app \
    -c "SELECT string_agg(nspname, ' ') FROM pg_namespace WHERE nspname LIKE 'restore\_saved\_%'")"
  case "$saved" in
    "") echo "No set-aside schema: the content was never moved, so there is nothing to put back." ;;
    *" "*) echo "More than one set-aside schema ($saved): see Two set-aside schemas. Nothing was changed." >&2; exit 1 ;;
    *)
      docker exec -i cubebi-db psql -X -At -v ON_ERROR_STOP=1 -v saved="$saved" -U cubebi_admin -d bi_app <<'SQL'
SELECT format('%s schema %s, which holds %s.',
  CASE WHEN s.nspname = 'public' THEN 'About to drop' ELSE 'and put back' END, s.nspname,
  CASE WHEN to_regclass(format('%I.charts', s.nspname)) IS NULL OR to_regclass(format('%I.dashboards', s.nspname)) IS NULL
         OR to_regclass(format('%I.dashboard_items', s.nspname)) IS NULL THEN 'none of the app tables'
    ELSE format('%s chart(s), %s dashboard(s) and %s tile(s)',
      (xpath('/row/n/text()', query_to_xml(format('SELECT count(*) AS n FROM %I.charts', s.nspname), false, true, '')))[1],
      (xpath('/row/n/text()', query_to_xml(format('SELECT count(*) AS n FROM %I.dashboards', s.nspname), false, true, '')))[1],
      (xpath('/row/n/text()', query_to_xml(format('SELECT count(*) AS n FROM %I.dashboard_items', s.nspname), false, true, '')))[1])
  END)
FROM pg_namespace s
WHERE s.nspname IN ('public', :'saved')
ORDER BY s.nspname <> 'public';
SQL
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
| `DUMP` unset or unreadable, table of contents unreadable, the stack does not run this folder's image | Nothing changed; the platform still runs | Correct the cause; "put it back" would only bring the stack up |
| A set-aside schema from an earlier restore exists | Nothing changed by this run | What the message says: "put it back" if that restore failed or was not checked, step 6 only after its app was checked |
| `docker compose stop platform` or the rename | Nothing moved (the rename is one transaction); the platform may be stopped | "Put it back" brings the stack up |
| `pg_restore` (damaged data, wrong file) | Content set aside, `public` empty, platform stopped | "Put it back" (step 6 refuses here) |
| `docker compose up` (the migrations refused the dump) | Content set aside, the dump in `public`, platform stopped | "Put it back" |
| `./scripts/verify.sh`, or the app looks wrong | Content set aside, the dump in `public`, platform running | "Put it back" (it stops the platform first) |

On a new host, first follow the [rebuild runbook](/runbooks/rebuild) to section 3, then run the restore above
instead of seeding the demo.

**Secrets:** a database dump does not depend on the old `.env`. Restoring the old `.env` matters only if something
outside the stack holds the old SQL API password or tokens signed with the old API secret.

### Two set-aside schemas

Backups taken before 2026-12-03 did not leave set-aside schemas out. A backup taken then, between a restore and its
step 6, holds one, and restoring it brings that schema back beside the one the restore made. The drop and put-back
blocks then refuse ("More than one set-aside schema"). The newest name (the latest date and time) is the one this
restore set aside: the content from before it. The older one came with the dump: content from before an even older
restore, which the backups of that time hold. Look at the counts (step 3), name the older one:

```sh
OLDER=restore_saved_20261201_093000
```

and drop it with this block (by hand, once per older schema):

```sh
# runbook-block: drop-older
(
  set -euo pipefail
  : "${OLDER:?set OLDER to the older set-aside schema first; nothing was changed}"
  newest="$(docker exec cubebi-db psql -X -At -v ON_ERROR_STOP=1 -U cubebi_admin -d bi_app \
    -c "SELECT coalesce(max(nspname), '') FROM pg_namespace WHERE nspname LIKE 'restore\_saved\_%'")"
  case "$OLDER" in
    "$newest") echo "$OLDER is the newest set-aside schema (or there is none): use step 6 or the put-back block for it. Nothing was changed." >&2; exit 1 ;;
    restore_saved_*) ;;
    *) echo "$OLDER is not the name of a set-aside schema. Nothing was changed." >&2; exit 1 ;;
  esac
  docker exec -i cubebi-db psql -X -v ON_ERROR_STOP=1 -v older="$OLDER" -U cubebi_admin -d bi_app <<'SQL'
BEGIN;
DO $$
BEGIN
  IF to_regclass('public.charts') IS NULL OR to_regclass('public.dashboards') IS NULL
     OR to_regclass('public.dashboard_items') IS NULL THEN
    RAISE EXCEPTION 'public does not hold the app tables: put the newest set-aside schema back first. Nothing was changed.';
  END IF;
END
$$;
DROP SCHEMA :"older" CASCADE;
COMMIT;
SQL
  echo "Dropped schema $OLDER."
)
```

It refuses the newest set-aside schema, a name that is not a set-aside schema, and, like step 6, a `public` that does
not hold the app's tables. With one set-aside schema left, go on with step 5, step 6 or the put-back block as usual.

## Start completely clean

```sh
docker compose down -v      # DELETES both data volumes: warehouse, charts, dashboards, query log, pre-aggregations
```

Take a backup first. After this, the next `docker compose up` seeds the warehouse again from scratch, and the
migrations create the tables of `bi_app` again.
After a clean start, figures can be partial for a short while; see
[Rebuild from scratch, section 4](/runbooks/rebuild#_4-seed-the-demo-and-verify).
