# Backup and restore

What holds state, how to back it up, and how to restore it. The marked blocks of commands for the application
database and the Keycloak database below (each starts with a `# runbook-block:` line) are run exactly as written, in
bash, by
`./scripts/test-restore-runbook.sh`, with nothing added: against a throwaway copy of the stack in every rehearsal
(`./scripts/rehearse-rebuild.sh`), where the only changes are the copy's names (`cubebi-rb-…` for `cubebi-…`), its
folder and the six variables that point `./scripts/verify.sh` at the copy, and against CI's own stack, unchanged, on
every pull request that changes code or this page. It checks the success path twice in a row, a dump older than the
code, a backup that holds a set-aside schema, and every row of the table under "If a step fails" below except a stop
at `docker compose stop platform` or at the rename, which it cannot cause from outside the block (the rename is one
transaction, so a stop there moves nothing). For the Keycloak database it checks the same: two restores in a row, a
put-back after a restore that completed, `KEYCLOAK_DUMP` unset, an unreadable dump, damaged data, a dump from a newer
Keycloak, a restore run again while a set-aside database exists, and the refusal of `cubebi-db-setup` to start Keycloak
on an empty `keycloak` beside a set-aside one; after every failure the realms, their users and the app's content are
what they were. The restore blocks' check of the stack's images, and the Keycloak restore's version check, are also
tested with a stand-in `docker` (`./scripts/test-restore-runbook.sh --self-test`).

**For standalone HTTPS with deliveries**, follow the [isolated procedure](version-upgrade#verify-the-isolated-https-profile) before backup, restore or rollback. Keep the overlay list and verified images. The commands on this page target the development stack and can restart services. Keep the HTTPS entry and worker stopped until you [match receipts](version-upgrade#reconcile-delivery-receipts) and resolve any uncertainty.

On the base development stack with the [optional worker](../guide/jobs), stop it before a restore or put-back with
`docker compose -f docker-compose.yml -f docker-compose.worker.yml stop worker`. Start it again only
after verifying both databases and matching the restored schedules and accepted requests to the
independent delivery record. Never resend confirmed work. The backup and restore omit the
disposable `cubebi_jobs` schema. Restore onto a working installation at the target revision, including
its queue schema from migration 0015. The worker rebuilds queue entries from the restored public tables.
Restoring a backup can repeat work completed since that backup.

The blocks run in the main checkout (slot 0). While slot worktrees exist (plan 1.1 package 8,
[ADR 0027](/decisions/0027-parallel-builders)) the scripts have no default slot, so export `CUBEBI_SLOT=0` in the shell
before pasting a block that runs `./scripts/verify.sh`; the test passes the slot to the blocks itself.

No block opens the database `bi_app` as the superuser `cubebi_admin` ([ADR 0038](/decisions/0038-ops-read-role)): a
block that only looks up schema names runs as the read role `cubebi_ops`, and everything else (the dump, the counts of
set-aside schemas, the swap, the restore) as the database's owner `bi_app`. The sessions on `postgres` and `keycloak`
still run as `cubebi_admin`. `./scripts/verify.sh` reads the blocks on this page and fails on a session that breaks that
rule or that it cannot follow; ADR 0038 names the forms it does not read. The look-ups need the role `cubebi_ops`, which
`cubebi-db-setup` creates on every `up`: on a stack without `cubebi_ops`, use the page of the commit the stack runs. The backup block does not need it.

The test refuses a block that starts a command it does not know, or that could leave the folder or the stack it was
given (`cd`, `pushd`, `eval`, `source`, another shell, a `-C` option): keep the blocks to the commands they use now. A
change to a marked block is reviewed as code, at the standard tier or above.

## Backup and restore commands

For standalone HTTPS, use the [staged procedure](version-upgrade#verify-the-isolated-https-profile).
For the base stack, use a trusted, unchanged checkout of the deployed revision. Stop the optional worker and follow the checks for
the chosen database below. In an exported rehearsal copy, set its numbered `CUBEBI_SLOT` and run
`./scripts/backup.sh`. Keep the printed stamp. For an approved live operation in the main checkout only,
use slot 0 and place `--live` immediately after the script name on **each** invocation.

The backup contains the app and Keycloak dumps (including realm state), private environment file, a source archive
and a SHA-256 manifest in `backups/`. The archive contains committed sources including the model and Compose
configuration. A rehearsal archives only its exported model and configuration. Save uncommitted changes, external
mounts and certificates separately. Protect the complete set off-host. Checksums detect damage but cannot
establish the origin of a backup. Inspect a trusted archive in a new private directory and compare its configuration
and matching environment file before deploying. The restore command never replaces the working tree or `.env`.

After a fresh safety backup, choose the **original** stamp and run only the relevant command during maintenance.
Replace STAMP with the exact value from that backup.

- `./scripts/restore.sh --confirm bi_app STAMP` swaps application data and runs migrations and verification.
- `./scripts/restore.sh --confirm keycloak STAMP` restores identity state and checks the running stack.

The scripts run the marked blocks below. Follow the matching validation, put-back and cleanup steps before
resuming writes. Keep the set-aside data until validation succeeds. Rebuild Cube Store.

## Daily backups and retention

The optional systemd user timer runs at **02:00 UTC**. A missed run starts when the user manager next runs.
It keeps the newest **14 successful scheduled sets** locally. The count includes the current set. Manual
sets, incomplete backups and off-host copies are outside this policy. Keep a separate, encrypted off-host
copy with independent retention. A local timer cannot protect against losing the machine.

Use the account that owns the checkout, its private settings and Docker access. The service expects
`%h/cubebi`. For any other path, set `WorkingDirectory` to the absolute checkout path in a service override.
The user manager must remain available while logged out. Check the host's user service configuration first.
On a host running the optional worker, arrange a maintenance window to stop it before each backup and
resume it afterward. The timer never stops services itself and fails while the worker runs.

Install only on the approved host, from the trusted deployed revision. These commands opt into live backups.
The first command group installs the units without enabling them.

```sh
mkdir -p ~/.config/systemd/user
install -m 0644 scripts/systemd/cubebi-backup.{service,timer} ~/.config/systemd/user/
systemctl --user daemon-reload
systemctl --user cat cubebi-backup.service
```

Use `systemctl --user edit cubebi-backup.service` for overrides. For example, to change the directory
and retain 21 sets, enter the following.

```ini
[Service]
WorkingDirectory=/srv/cubebi
Environment=KEEP=21
```

Check the directory and retention count before starting. A smaller count takes effect on the next successful run.

```sh
systemctl --user start cubebi-backup.service
journalctl --user -u cubebi-backup.service -n 20
systemctl --user enable --now cubebi-backup.timer
systemctl --user list-timers cubebi-backup.timer
```

Monitor the service result and age of the latest completed set. Alert on failures or missing runs. Use
`systemctl --user disable --now cubebi-backup.timer` before recovery or to stop scheduling. Let any
active backup finish. Reinstall the unit files and reload systemd after upgrading them.

For a rehearsal copy, use its slot and run `./scripts/backup.sh --scheduled 14` directly. The count must
be between 2 and 365. The script holds the restore lock while checking the new set and re-reading every
scheduled set. Allow enough time and space for one additional full backup and the integrity checks.
Only a successful check creates the private `scheduled-STAMP` marker that registers the set for pruning.
If an older set is damaged, a marker is invalid or the clock moves backwards, the job fails before pruning.
Keep the files, check the clock and investigate the failure. Quarantine a broken set with its marker outside
`backups/` after securing an independent copy. A new unmarked set stays manual. If deletion is interrupted,
the remaining marker flags the partial set on the next run. Removing files does not securely erase their contents.

For clean-host recovery use the [offline drill](/runbooks/offline-bundle#recover-on-a-clean-host).

## What holds state

| State | Where | Back it up? |
|---|---|---|
| Saved reports, dashboards, folders, query log | Database `bi_app` in `cubebi-db` (volume `cubebi-pgdata`) | **Yes** |
| Sign-in sessions | Table `sessions` in `bi_app` ([ADR 0025](/decisions/0025-sign-in-and-sessions)) | **No.** The backup keeps the table but never a row, and a restore empties it: everyone signs in again |
| Sign-out cut-offs | Table `signed_out_everywhere` in `bi_app` | **Yes.** Every sign-out writes one. An older restore loses later cut-offs; repeat "Sign out everywhere" for anyone who signed out after the backup |
| Audit log | Table `audit_log` in `bi_app` ([ADR 0032](/decisions/0032-audit-log)) | **Yes**, in every backup. Kept forever and append-only; a restore puts it back to the backup's time (see the restore's notes) |
| Realms, users, the administrator, the realms' signing keys, the client secret | Database `keycloak` in `cubebi-db` (volume `cubebi-pgdata`) | **Yes**, and it holds secrets: keep it like `.env` |
| Secrets | `.env` in the repository folder (not in git) | **Yes**, somewhere safe and separate |
| Sample warehouse | Database `warehouse` in `cubebi-db` | No. Recreate it with the same `SEED_ANCHOR_DATE` |
| A real warehouse (later) | Your own data source | Yes, with that system's own tools |
| Pre-aggregations | Volume `cubebi-cubestore` | No. The refresh worker rebuilds them |
| Model, app, configuration, docs | Git | Already versioned |

Later phases add state: the model repository, chat history, schedules. Each phase updates this page.

## Back up

In bash, with the repository folder as the current folder:

```sh
# runbook-block: backup
(
  set -euo pipefail -o noclobber      # stop at the first error; never overwrite an existing file
  umask 077                           # the backups are readable by you only
  mkdir -p backups
  chmod 700 backups                   # also when the folder was made by hand: it holds secrets
  stamp="$(date -u +%Y%m%dT%H%M%SZ)-$(git rev-parse --short HEAD 2>/dev/null || echo nogit)"
  docker exec cubebi-db pg_dump -U bi_app -Fc --exclude-schema='restore_saved_*' --exclude-schema=cubebi_jobs \
    --exclude-table-data=public.sessions bi_app > "backups/bi_app-$stamp.dump"   # sessions: the table, never a row
  docker exec -i cubebi-db pg_restore --list < "backups/bi_app-$stamp.dump" > /dev/null
  docker exec cubebi-db pg_dump -U cubebi_admin -Fc keycloak > "backups/keycloak-$stamp.dump"   # signing keys, client secret
  docker exec -i cubebi-db pg_restore --list < "backups/keycloak-$stamp.dump" > /dev/null
  cat .env > "backups/env-$stamp"     # contains secrets: keep the backups folder private
  echo "Backup written, and the tables of contents read: backups/bi_app-$stamp.dump, backups/keycloak-$stamp.dump" \
    "and backups/env-$stamp"
)
```

Each backup gets a name of its own, from the time in UTC and the commit checked out in the repository folder, so it
never replaces an earlier one (`noclobber` refuses to write over a file that exists). The `bi_app` dump, the
`keycloak` dump and the copy of `.env` of one backup share that name (the same stamp and commit), so the three belong
together. That commit is the one the
stack runs only if the stack was deployed from this checkout and nothing was checked out since; a folder that is not
a git checkout gives `nogit`. The subshell stops at the first command that fails, including `pg_dump` itself, and
then the last line is not printed: a file it left behind is not a usable backup.

The backup keeps the table `sessions` but none of its rows (`--exclude-table-data=public.sessions`): a session belongs
to the browser that holds its cookie, and a backup is no place for one (the refresh token in a row is sealed, but the
key is in the env copy beside it). Backups taken before 2026-12-05 come from before the table existed.

The backup leaves out set-aside schemas (`restore_saved_…`, see [Restore](#restore)): such a schema holds the content
from before a restore, which the backup taken at step 1 of that restore already has. Backups taken before
2026-12-03 did not leave it out; see [Two set-aside schemas](#two-set-aside-schemas). It dumps the database named
`keycloak` only, so a set-aside Keycloak database (`keycloak_saved_…`, see
[Restore the Keycloak database](#restore-the-keycloak-database)) is never in a backup either. Backups taken before
2026-12-05 have no `keycloak` dump.

**The `keycloak` dump holds secrets.** It is Keycloak's whole database: the realms' private signing keys, the client
secret of `bi-platform`, the users and the hashes of their passwords (the administrator's among them). Whoever has the
file can sign tokens that CubeBI will trust. Handle `backups/` like `.env`: the block makes it readable by you only
(mode 700, files 600), never copy it to a shared place or another machine without encrypting it, and delete old
backups you no longer need.

`pg_restore --list` reads the dump's **table of contents** only. It proves that `pg_restore` can read the file's header and its
catalogue of objects; it does not read the rows, so a dump whose data is damaged
passes it. Only a restore reads the data, which is why the restore below keeps the current content until the restore
has succeeded.

`backups/` is git-ignored. Copy it off the host, encrypted; a backup on the same disk protects against mistakes, not
against losing the machine.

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

The restore and put-back blocks (of both databases) end with `docker compose up -d --wait`, which applies this
folder's `docker-compose.yml` to every service and starts the images `cubebi-platform:local`, `cubebi-proxy:local`,
`cubebi-cube:local`, `cubebi-db-setup:local`, `cubebi-keycloak:local` and `cubebi-realm:local` as they are (it builds
nothing). So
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

Both restore blocks check, before they change anything, that every image the stack builds exists
(`cubebi-platform:local`, `cubebi-proxy:local`, `cubebi-cube:local`, `cubebi-db-setup:local`, `cubebi-keycloak:local`,
`cubebi-realm:local`) and that each container started from one runs the image that name has now (`cubebi-migrate` and
`cubebi-platform` the platform image, `cubebi-proxy` the proxy's, `cubebi-cube` and `cubebi-cube-refresh` Cube's,
`cubebi-db-setup`, `cubebi-keycloak` and `cubebi-realm` their own), and stop with a message otherwise. They cannot see
which commit the images were built from; the steps above are for that.

### The procedure

**1. Take a backup of the current content** with the backup block above. The set-aside schema already keeps it inside the
database; the backup is a second copy outside it.

**2. Name the dump to restore**, for example (to restore the Keycloak database as well, see
[Restore the Keycloak database](#restore-the-keycloak-database)):

```sh
DUMP=backups/bi_app-20261203T101500Z-4bf8e83.dump
```

**3. Look at the current counts** (read-only; run it again after the restore to compare):

```sh
# runbook-block: counts
docker exec -i cubebi-db psql -X -v ON_ERROR_STOP=1 -U bi_app -d bi_app <<'SQL'
SELECT s.nspname AS schema,
  (xpath('/row/n/text()', query_to_xml(format('SELECT count(*) AS n FROM %s',
    coalesce(to_regclass(format('%I.reports', s.nspname)), to_regclass(format('%I.charts', s.nspname)))), false, true, '')))[1]::text::int AS reports,
  (xpath('/row/n/text()', query_to_xml(format('SELECT count(*) AS n FROM %I.dashboards', s.nspname), false, true, '')))[1]::text::int AS dashboards,
  (xpath('/row/n/text()', query_to_xml(format('SELECT count(*) AS n FROM %I.dashboard_items', s.nspname), false, true, '')))[1]::text::int AS tiles,
  CASE WHEN to_regclass(format('%I.folders', s.nspname)) IS NULL THEN 'none (before migration 0008)'
    ELSE (xpath('/row/n/text()', query_to_xml(format('SELECT count(*) AS n FROM %I.folders', s.nspname), false, true, '')))[1]::text
  END AS folders
FROM pg_namespace s
WHERE (s.nspname = 'public' OR s.nspname LIKE 'restore\_saved\_%')
  AND coalesce(to_regclass(format('%I.reports', s.nspname)), to_regclass(format('%I.charts', s.nspname))) IS NOT NULL
  AND to_regclass(format('%I.dashboards', s.nspname)) IS NOT NULL
  AND to_regclass(format('%I.dashboard_items', s.nspname)) IS NOT NULL
ORDER BY s.nspname;
SQL
```

It prints one line per schema that holds the app's tables: `public` (what the app shows) and, after a restore, the
set-aside `restore_saved_…` (what it showed before). `./scripts/verify.sh` checks that the stack works; it does not
look at the saved reports and dashboards, so these counts, and the app itself, are how you check the content. The
reports were the table `charts` until migration 0007 (task 1.6.1): the blocks count and accept either name, so content
from before it is seen too. Folders came with migration 0008 (task 1.6.2): for a schema from before it the last column
says "none (before migration 0008)" instead of a count.

**4. Restore:**

Dashboard presets are part of the app database from migration 0011. Treat backups as sensitive because
the saved filter values may name customers. Restoring an older dump starts with an empty preset list.
Restoring a newer dump restores both shared and private presets, including their owners.

**A restore puts content permissions back to the dump's time.** Access revoked since then is back. After a dump from before migration 0009
everyone has full access to everything in it. Check the grants before people sign in.

```sh
# runbook-block: restore
(
  set -euo pipefail
  : "${DUMP:?set DUMP to the dump to restore first (step 2); nothing was changed}"
  docker exec -i cubebi-db pg_restore --list < "$DUMP" > /dev/null   # the table of contents reads (not the data)
  # What the dump holds, from its table of contents: the app's three tables in public (reports was charts
  # before migration 0007, which cubebi-migrate applies to such a dump below), and not Keycloak's table
  # migration_model (the keycloak dump of a backup sits beside the bi_app dump, with the same stamp).
  holds="$(docker exec -i cubebi-db pg_restore --list < "$DUMP" |
    docker exec -i cubebi-db psql -X -q -At -v ON_ERROR_STOP=1 -U bi_app -d bi_app \
      -c "CREATE TEMP TABLE toc_lines (line text)" \
      -c "\copy toc_lines from pstdin with (format csv, delimiter E'\x01', quote E'\x02')" \
      -c "SELECT CASE WHEN EXISTS (SELECT 1 FROM toc_lines WHERE line ~ ' TABLE [^ ]+ migration_model ') THEN 'keycloak'
            WHEN EXISTS (SELECT 1 FROM toc_lines WHERE line ~ ' SCHEMA - cubebi_jobs ') THEN 'queue'
            WHEN (SELECT count(DISTINCT replace(substring(line FROM
                ' TABLE public (reports|charts|dashboards|dashboard_items) '), 'charts', 'reports'))
              FROM toc_lines) = 3 THEN 'app' ELSE 'other' END")"
  case "$holds" in
    app) ;;
    queue)
      echo "This dump includes the disposable worker schema. Use the backup block above. Nothing was changed." >&2
      exit 1 ;;
    keycloak)
      echo "$DUMP is a keycloak dump (it holds Keycloak's table migration_model): restore it with the" \
        "restore-keycloak block (Restore the Keycloak database). Nothing was changed." >&2
      exit 1 ;;
    *)
      echo "$DUMP does not hold the app's tables reports (or charts), dashboards and dashboard_items in schema public" \
        "($holds): is it a bi_app dump? Nothing was changed." >&2
      exit 1 ;;
  esac
  saved="$(docker exec cubebi-db psql -X -At -v ON_ERROR_STOP=1 -U cubebi_ops -d bi_app \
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
  setup_image="$(docker image inspect -f '{{.Id}}' cubebi-db-setup:local 2>/dev/null)" || setup_image=none
  kc_image="$(docker image inspect -f '{{.Id}}' cubebi-keycloak:local 2>/dev/null)" || kc_image=none
  realm_image="$(docker image inspect -f '{{.Id}}' cubebi-realm:local 2>/dev/null)" || realm_image=none
  migrate_runs="$(docker container inspect -f '{{.Image}}' cubebi-migrate 2>/dev/null)" || migrate_runs=none
  platform_runs="$(docker container inspect -f '{{.Image}}' cubebi-platform 2>/dev/null)" || platform_runs=none
  proxy_runs="$(docker container inspect -f '{{.Image}}' cubebi-proxy 2>/dev/null)" || proxy_runs=none
  cube_runs="$(docker container inspect -f '{{.Image}}' cubebi-cube 2>/dev/null)" || cube_runs=none
  refresh_runs="$(docker container inspect -f '{{.Image}}' cubebi-cube-refresh 2>/dev/null)" || refresh_runs=none
  setup_runs="$(docker container inspect -f '{{.Image}}' cubebi-db-setup 2>/dev/null)" || setup_runs=none
  kc_runs="$(docker container inspect -f '{{.Image}}' cubebi-keycloak 2>/dev/null)" || kc_runs=none
  realm_runs="$(docker container inspect -f '{{.Image}}' cubebi-realm 2>/dev/null)" || realm_runs=none
  if [ "$image" = none ] || [ "$proxy_image" = none ] || [ "$cube_image" = none ] || [ "$setup_image" = none ] ||
    [ "$kc_image" = none ] || [ "$realm_image" = none ] ||
    [ "$migrate_runs" != "$image" ] || [ "$platform_runs" != "$image" ] || [ "$proxy_runs" != "$proxy_image" ] ||
    [ "$cube_runs" != "$cube_image" ] || [ "$refresh_runs" != "$cube_image" ] || [ "$setup_runs" != "$setup_image" ] ||
    [ "$kc_runs" != "$kc_image" ] || [ "$realm_runs" != "$realm_image" ]; then
    echo "The containers do not all run the images cubebi-platform:local, cubebi-proxy:local, cubebi-cube:local," \
      "cubebi-db-setup:local, cubebi-keycloak:local and cubebi-realm:local as they are now (or one of them does not" \
      "exist), so the start at the end of this block would not bring back the stack that runs now. Use the folder" \
      "and the commit the stack was deployed from (see Before you start). Nothing was changed." >&2
    exit 1
  fi
  saved="restore_saved_$(date -u +%Y%m%d_%H%M%S)"
  docker compose stop platform                                       # no writes while the content is swapped
  docker exec -i cubebi-db psql -X -v ON_ERROR_STOP=1 -v saved="$saved" -U bi_app -d bi_app <<'SQL'
BEGIN;
ALTER SCHEMA public RENAME TO :"saved";
CREATE SCHEMA public AUTHORIZATION pg_database_owner;
GRANT USAGE ON SCHEMA public TO PUBLIC;
COMMENT ON SCHEMA public IS 'standard public schema';
COMMIT;
SQL
  echo "The current content is set aside in schema $saved."
  docker exec -i cubebi-db pg_restore -U bi_app -d bi_app --exclude-schema=cubebi_jobs --no-owner --no-privileges --single-transaction < "$DUMP"
  # No restore brings a session back, whatever the dump holds: empty sessions before anything starts (a dump from
  # before the table existed has none; cubebi-migrate then creates it empty).
  docker exec -i cubebi-db psql -X -q -v ON_ERROR_STOP=1 -U bi_app -d bi_app <<'SQL'
DO $$
BEGIN
  IF to_regclass('public.sessions') IS NOT NULL THEN
    DELETE FROM public.sessions;
  END IF;
END
$$;
SQL
  echo "No session was restored: everyone signs in again."
  docker compose up -d --wait                                        # migrations first; the platform starts only if they succeed
  ./scripts/verify.sh
  echo "Restored $DUMP. The previous content is still in schema $saved: look at the app, then drop it (step 6)."
)
```

- It stops before changing anything when `DUMP` is unset or names a file that cannot be read, when `pg_restore`
  cannot read the dump's table of contents, when that table of contents does not list the app's tables `reports`
  (or `charts`, their name before migration 0007), `dashboards` and `dashboard_items` in `public` or lists Keycloak's
  table `migration_model` (a `keycloak` dump given by mistake: its message names the restore-keycloak block; it is read into a temporary table of the `psql` session,
  so nothing is written to the database), when a set-aside schema from an earlier restore still exists (the message
  says which block to use), or when a container does not run the image its `cubebi-…:local` name has now, or one of
  those images does not exist (see [Before you start](#before-you-start-the-folder-and-the-commit-the-stack-runs)).
- The rename and the new `public` are one transaction: either the current content is set aside and an empty `public`
  exists, or nothing changed. The new `public` is exactly as a new database has it (owned by `pg_database_owner`,
  which in `bi_app` is its owner `bi_app`, with `USAGE` for everyone), so `bi_app` can create tables in it.
- The swap runs as `bi_app` too: it owns the database, so it is a member of `pg_database_owner` and may rename and create
  `public`. The new `public` gives the read role `cubebi_ops` its rights back by itself: `USAGE` is everyone's there,
  `SELECT` comes from `bi_app`'s default privileges as the tables are created, and the `up` at the end grants both again.
- `pg_restore` runs as `bi_app` itself, so `bi_app` owns every restored table and sequence, and in one transaction:
  if the data is damaged, nothing of the dump is restored and `public` stays empty.
- **No session comes back.** Right after `pg_restore`, and before anything starts, the block empties `sessions` if the
  restored schema has it, so a dump taken some other way (with session rows) brings none back; a dump from before the
  table existed has none, and `cubebi-migrate` then creates it empty. Everyone signs in again after a restore.
- **A restore can bring back an older sign-out cut-off.** Every sign-out writes one, and a cut-off made after the backup
  is then lost. Sessions are emptied, but a browser whose Keycloak session survived could otherwise sign in without a
  password. After restoring an older dump, use **Sign out everywhere** again for anyone who signed out since that backup.
- **The set-aside schema keeps the sessions from before the restore.** Its `sessions` table still holds the rows that
  were live then (sealed refresh tokens, CSRF tokens) until step 6 drops the schema, or the put-back block empties them
  as it puts the content back. Nothing reads them there, and no backup holds them (the backup leaves set-aside schemas
  out). The platform's purge of expired sessions works on `public.sessions` only and never reaches them, so they stay
  there, expired or not, for as long as step 6 or the put-back is not run.
- **A restore puts the audit log back to the backup's time.** `audit_log` is restored with the rest of `bi_app`, so the
  records written after the backup go with the rest of the data; the backup taken at step 1 still holds them. (The
  log's trigger refuses changes to its rows, not the restore's moves of whole schemas.)
- `docker compose up -d --wait` is the path every deploy takes: it runs `cubebi-migrate` first, and starts the
  platform only if the migrations exited with status 0. A dump taken before versioned migrations existed has no
  `schema_migrations`; the baseline `0001` changes nothing in it and is recorded. A dump from before migration 0007 holds
  the table `charts`; `cubebi-migrate` renames it to `reports`, with every row and id. In a dump from before migration
  0008 nothing is in a folder, so every report and dashboard is then at Home. A dump taken by
  a newer version of CubeBI than the one running is refused by the migrations (exit 1); `up` then fails and the platform stays stopped.
- `./scripts/verify.sh` checks the running stack (200 checks, 204 on a copy), not the restored rows: use the counts (step 3) and the
  app.

**5. Look at the app** (`http://127.0.0.1:18450`) and at the counts (step 3).

**6. When the restored content is right, drop the set-aside schema.** This deletes the content from before the
restore (the backup of step 1 still has it), its audit log's records included: the audit log's trigger refuses
`UPDATE`, `DELETE` and `TRUNCATE` of rows, not `DROP SCHEMA … CASCADE`. The block refuses when `public` does not hold the app's tables, as after
a restore that stopped before the dump was in: the set-aside schema is then the only copy in the database, and the
put-back block is the one to use.

```sh
# runbook-block: drop-saved
(
  set -euo pipefail
  saved="$(docker exec cubebi-db psql -X -At -v ON_ERROR_STOP=1 -U cubebi_ops -d bi_app \
    -c "SELECT string_agg(nspname, ' ') FROM pg_namespace WHERE nspname LIKE 'restore\_saved\_%'")"
  case "$saved" in
    "") echo "No set-aside schema: nothing to drop." ;;
    *" "*) echo "More than one set-aside schema ($saved): see Two set-aside schemas. Nothing was changed." >&2; exit 1 ;;
    *)
      docker exec -i cubebi-db psql -X -v ON_ERROR_STOP=1 -v saved="$saved" -U bi_app -d bi_app <<'SQL'
BEGIN;
DO $$
BEGIN
  IF coalesce(to_regclass('public.reports'), to_regclass('public.charts')) IS NULL OR to_regclass('public.dashboards') IS NULL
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
schema back to `public`, in one transaction that also empties its `sessions` (no session comes back with it: everyone
signs in again), and then brings the stack up the deploy way. Before it changes anything
it prints what it is about to drop and what it puts back, with their counts. When there is no set-aside schema (the
restore stopped before it moved anything), it only brings the stack up.

Put-back deletes too: after a restore that completed, what `public` holds is the restored content, and anything
created in the app since, with the audit records written since (its `DROP SCHEMA … CASCADE` drops `public`'s
`audit_log` whole, which the audit log's trigger does not stop). Use it then only when you mean to go back to the content
from before the restore; the backup of step 1 does not hold those records either, so take one first if they matter.

```sh
# runbook-block: put-back
(
  set -euo pipefail
  saved="$(docker exec cubebi-db psql -X -At -v ON_ERROR_STOP=1 -U cubebi_ops -d bi_app \
    -c "SELECT string_agg(nspname, ' ') FROM pg_namespace WHERE nspname LIKE 'restore\_saved\_%'")"
  case "$saved" in
    "") echo "No set-aside schema: the content was never moved, so there is nothing to put back." ;;
    *" "*) echo "More than one set-aside schema ($saved): see Two set-aside schemas. Nothing was changed." >&2; exit 1 ;;
    *)
      docker exec -i cubebi-db psql -X -At -v ON_ERROR_STOP=1 -v saved="$saved" -U bi_app -d bi_app <<'SQL'
SELECT format('%s schema %s, which holds %s.',
  CASE WHEN s.nspname = 'public' THEN 'About to drop' ELSE 'and put back' END, s.nspname,
  CASE WHEN coalesce(to_regclass(format('%I.reports', s.nspname)), to_regclass(format('%I.charts', s.nspname))) IS NULL
         OR to_regclass(format('%I.dashboards', s.nspname)) IS NULL
         OR to_regclass(format('%I.dashboard_items', s.nspname)) IS NULL THEN 'none of the app tables'
    ELSE format('%s report(s), %s dashboard(s), %s tile(s) and %s',
      (xpath('/row/n/text()', query_to_xml(format('SELECT count(*) AS n FROM %s',
        coalesce(to_regclass(format('%I.reports', s.nspname)), to_regclass(format('%I.charts', s.nspname)))), false, true, '')))[1],
      (xpath('/row/n/text()', query_to_xml(format('SELECT count(*) AS n FROM %I.dashboards', s.nspname), false, true, '')))[1],
      (xpath('/row/n/text()', query_to_xml(format('SELECT count(*) AS n FROM %I.dashboard_items', s.nspname), false, true, '')))[1],
      CASE WHEN to_regclass(format('%I.folders', s.nspname)) IS NULL THEN 'no table of folders (before migration 0008)'
        ELSE (xpath('/row/n/text()', query_to_xml(format('SELECT count(*) AS n FROM %I.folders', s.nspname), false, true, '')))[1]::text || ' folder(s)' END)
  END)
FROM pg_namespace s
WHERE s.nspname IN ('public', :'saved')
ORDER BY s.nspname <> 'public';
SQL
      docker compose stop platform
      docker exec -i cubebi-db psql -X -v ON_ERROR_STOP=1 -v saved="$saved" -U bi_app -d bi_app <<'SQL'
BEGIN;
DROP SCHEMA IF EXISTS public CASCADE;
ALTER SCHEMA :"saved" RENAME TO public;
DO $$
BEGIN
  IF to_regclass('public.sessions') IS NOT NULL THEN
    DELETE FROM public.sessions;   -- no session comes back with the content: everyone signs in again
  END IF;
END
$$;
COMMIT;
SQL
      echo "Put back the content of schema $saved as public, without its sessions." ;;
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

**Secrets:** a `bi_app` dump does not depend on the old `.env`. A `keycloak` dump does, until the realm driver has
run: see [Secrets in a restored Keycloak database](#secrets-in-a-restored-keycloak-database). Restoring the old `.env`
matters only if something outside the stack holds tokens signed with the old API secret. (Cube's SQL API, whose
password was in `.env` too, is closed since task 1.4.10; an old `.env` may still hold the unused `CUBEJS_SQL_PASSWORD`.)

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
  newest="$(docker exec cubebi-db psql -X -At -v ON_ERROR_STOP=1 -U cubebi_ops -d bi_app \
    -c "SELECT coalesce(max(nspname), '') FROM pg_namespace WHERE nspname LIKE 'restore\_saved\_%'")"
  case "$OLDER" in
    "$newest") echo "$OLDER is the newest set-aside schema (or there is none): use step 6 or the put-back block for it. Nothing was changed." >&2; exit 1 ;;
    restore_saved_*) ;;
    *) echo "$OLDER is not the name of a set-aside schema. Nothing was changed." >&2; exit 1 ;;
  esac
  docker exec -i cubebi-db psql -X -v ON_ERROR_STOP=1 -v older="$OLDER" -U bi_app -d bi_app <<'SQL'
BEGIN;
DO $$
BEGIN
  IF coalesce(to_regclass('public.reports'), to_regclass('public.charts')) IS NULL OR to_regclass('public.dashboards') IS NULL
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

## Restore the Keycloak database

Into a running stack, replacing every realm, user, client and key Keycloak has (the database `keycloak`, task 1.2.1).
The app's content in `bi_app` is not touched; restore it with the blocks above when you mean to go back to the same
point in time (the two dumps of one backup share their name, and either restore may come first).

**Nothing is deleted until you say so.** The current database is not dropped: with Keycloak stopped it is renamed
aside, to `keycloak_saved_<UTC date>_<UTC time>`, with everything in it, and a new, empty `keycloak` owned by the role
`keycloak` takes its place. The dump is restored into it as `keycloak`, and the stack is brought up the deploy way. If
any step fails, the put-back block returns the set-aside database. Only when you have signed in to the restored
Keycloak do you drop the set-aside database, with a block of its own.

While a set-aside database exists beside a `keycloak` that is missing or holds no realm (a restore that stopped
before the dump was in), `cubebi-db-setup` refuses to start Keycloak (exit 3), so no `up` and no deploy can put a new,
empty realm in front of the half-done restore: finish the restore or put the database back first.

Use the folder and the commit the stack runs, as for the app's database
([Before you start](#before-you-start-the-folder-and-the-commit-the-stack-runs)).

**1. Take a backup** with the backup block above. The set-aside database keeps the current realms inside `cubebi-db`;
the backup is a second copy outside it.

**2. Name the dump to restore**, for example:

```sh
KEYCLOAK_DUMP=backups/keycloak-20261205T101500Z-4bf8e83.dump
```

**3. Restore:**

```sh
# runbook-block: restore-keycloak
(
  set -euo pipefail
  : "${KEYCLOAK_DUMP:?set KEYCLOAK_DUMP to the keycloak dump to restore first (step 2); nothing was changed}"
  docker exec -i cubebi-db pg_restore --list < "$KEYCLOAK_DUMP" > /dev/null   # the table of contents reads (not the data)
  saved="$(docker exec cubebi-db psql -X -At -v ON_ERROR_STOP=1 -U cubebi_admin -d postgres \
    -c "SELECT string_agg(datname, ' ') FROM pg_database WHERE datname LIKE 'keycloak\_saved\_%'")"
  if [ -n "$saved" ]; then
    echo "A set-aside Keycloak database from an earlier restore exists ($saved). If that restore failed, or you have" \
      "not signed in to the Keycloak it restored, put it back (the put-back-keycloak block). Drop it (step 5) only" \
      "after you have signed in. Nothing was changed." >&2
    exit 1
  fi
  image="$(docker image inspect -f '{{.Id}}' cubebi-platform:local 2>/dev/null)" || image=none
  proxy_image="$(docker image inspect -f '{{.Id}}' cubebi-proxy:local 2>/dev/null)" || proxy_image=none
  cube_image="$(docker image inspect -f '{{.Id}}' cubebi-cube:local 2>/dev/null)" || cube_image=none
  setup_image="$(docker image inspect -f '{{.Id}}' cubebi-db-setup:local 2>/dev/null)" || setup_image=none
  kc_image="$(docker image inspect -f '{{.Id}}' cubebi-keycloak:local 2>/dev/null)" || kc_image=none
  realm_image="$(docker image inspect -f '{{.Id}}' cubebi-realm:local 2>/dev/null)" || realm_image=none
  migrate_runs="$(docker container inspect -f '{{.Image}}' cubebi-migrate 2>/dev/null)" || migrate_runs=none
  platform_runs="$(docker container inspect -f '{{.Image}}' cubebi-platform 2>/dev/null)" || platform_runs=none
  proxy_runs="$(docker container inspect -f '{{.Image}}' cubebi-proxy 2>/dev/null)" || proxy_runs=none
  cube_runs="$(docker container inspect -f '{{.Image}}' cubebi-cube 2>/dev/null)" || cube_runs=none
  refresh_runs="$(docker container inspect -f '{{.Image}}' cubebi-cube-refresh 2>/dev/null)" || refresh_runs=none
  setup_runs="$(docker container inspect -f '{{.Image}}' cubebi-db-setup 2>/dev/null)" || setup_runs=none
  kc_runs="$(docker container inspect -f '{{.Image}}' cubebi-keycloak 2>/dev/null)" || kc_runs=none
  realm_runs="$(docker container inspect -f '{{.Image}}' cubebi-realm 2>/dev/null)" || realm_runs=none
  if [ "$image" = none ] || [ "$proxy_image" = none ] || [ "$cube_image" = none ] || [ "$setup_image" = none ] ||
    [ "$kc_image" = none ] || [ "$realm_image" = none ] ||
    [ "$migrate_runs" != "$image" ] || [ "$platform_runs" != "$image" ] || [ "$proxy_runs" != "$proxy_image" ] ||
    [ "$cube_runs" != "$cube_image" ] || [ "$refresh_runs" != "$cube_image" ] || [ "$setup_runs" != "$setup_image" ] ||
    [ "$kc_runs" != "$kc_image" ] || [ "$realm_runs" != "$realm_image" ]; then
    echo "The containers do not all run the images cubebi-platform:local, cubebi-proxy:local, cubebi-cube:local," \
      "cubebi-db-setup:local, cubebi-keycloak:local and cubebi-realm:local as they are now (or one of them does not" \
      "exist), so the start at the end of this block would not bring back the stack that runs now. Use the folder" \
      "and the commit the stack was deployed from (see Before you start). Nothing was changed." >&2
    exit 1
  fi
  # The version Keycloak recorded in the dump (its table migration_model) against the one it recorded in the running
  # database: a dump from a newer Keycloak is refused, because the Keycloak that runs here cannot read it safely.
  versions="$(docker exec -i cubebi-db pg_restore --data-only --table=migration_model -f - < "$KEYCLOAK_DUMP" |
    docker exec -i cubebi-db psql -X -q -At -v ON_ERROR_STOP=1 -U cubebi_admin -d keycloak \
      -c "CREATE TEMP TABLE dump_lines (line text)" \
      -c "\copy dump_lines from pstdin with (format csv, delimiter E'\x01', quote E'\x02')" \
      -c "\copy dump_lines from pstdin with (format csv, delimiter E'\x01', quote E'\x02')" \
      -c "WITH v AS (SELECT
            (SELECT max(string_to_array(substring(split_part(line, E'\t', 2) FROM '^[0-9]+(?:\.[0-9]+)*'), '.')::int[])
               FROM dump_lines WHERE line ~ E'^[^\t]+\t[^\t]+\t[0-9]+$') AS dump,
            (SELECT max(string_to_array(substring(version FROM '^[0-9]+(?:\.[0-9]+)*'), '.')::int[])
               FROM public.migration_model) AS running)
          SELECT CASE WHEN dump IS NULL OR running IS NULL THEN 'unknown' WHEN dump > running THEN 'newer' ELSE 'ok' END
            || ' ' || coalesce(array_to_string(dump, '.'), 'none') || ' ' || coalesce(array_to_string(running, '.'), 'none')
          FROM v")"
  case "$versions" in
    "ok "*) echo "Keycloak versions (the dump's, the running database's): $versions" ;;
    "newer "*)
      echo "The dump was taken by a newer Keycloak than the one running here (the dump's version, then the running" \
        "one: $versions). Restore it with that Keycloak version deployed. Nothing was changed." >&2
      exit 1 ;;
    *)
      echo "The Keycloak version of the dump or of the running database cannot be read ($versions): is this a" \
        "keycloak dump, and does database keycloak hold Keycloak's tables? Nothing was changed." >&2
      exit 1 ;;
  esac
  saved="keycloak_saved_$(date -u +%Y%m%d_%H%M%S)"
  docker compose stop keycloak                                        # nothing holds the database while it is swapped
  docker exec -i cubebi-db psql -X -v ON_ERROR_STOP=1 -v saved="$saved" -U cubebi_admin -d postgres <<'SQL'
ALTER DATABASE keycloak RENAME TO :"saved";
CREATE DATABASE keycloak OWNER keycloak;
REVOKE ALL ON DATABASE keycloak FROM PUBLIC;
SQL
  echo "The current Keycloak database is set aside as $saved; keycloak is a new, empty database."
  docker exec -i cubebi-db pg_restore -U keycloak -d keycloak --no-owner --no-privileges --single-transaction < "$KEYCLOAK_DUMP"
  docker compose up -d --wait                                         # cubebi-db-setup, Keycloak, then the realm driver
  ./scripts/verify.sh
  echo "Restored $KEYCLOAK_DUMP. The previous Keycloak database is still there as $saved: sign in to the admin" \
    "console, then drop it (step 5)."
)
```

- It stops before changing anything when `KEYCLOAK_DUMP` is unset or names a file that cannot be read, when
  `pg_restore` cannot read the dump's table of contents, when a set-aside Keycloak database from an earlier restore
  still exists, when a container does not run the image its `cubebi-…:local` name has now (or one of those images does
  not exist), and when the dump was taken by a newer Keycloak than the one that wrote the running database, or either
  version cannot be read (a file that is not a `keycloak` dump, for example a `bi_app` dump). The versions are the
  ones Keycloak records in its own table `migration_model` (the newest row), read from the dump with
  `pg_restore --data-only` into a temporary table of the `psql` session; nothing is written to a database. A dump from
  an older Keycloak is accepted: Keycloak migrates it forward when it starts.
- `docker compose stop keycloak` stops only Keycloak (the sign-in pages answer with an error until the end of the
  block); the app keeps running. The rename, the new database and its privileges come next. `CREATE DATABASE` cannot
  share a transaction with the rename, so a stop between the two leaves the set-aside database and no `keycloak`;
  the put-back block handles that too.
- `pg_restore` runs as `keycloak` itself, so `keycloak` owns every restored table and sequence, and in one
  transaction: if the data is damaged, nothing of the dump is restored and `keycloak` stays empty.
- `docker compose up -d --wait` is the path every deploy takes: `cubebi-db-setup` finds the restored `keycloak`
  holding realms and reconciles the role's password; Keycloak starts on the restored database (and migrates an older
  one); `cubebi-realm` signs in, applies realm scripts the dump does not record yet, and sets the values that differ
  per install from this `.env` and this folder's `docker-compose.yml` (rule 4 of the 1.2 plan): `master`'s
  `frontendUrl`, and `bi-platform`'s redirect URIs and secret. `./scripts/verify.sh` then checks the realm against its
  scripts.

**4. Sign in** to the admin console (`http://127.0.0.1:18456/auth/admin/`) as `admin`, and look at the realms and their
users.

**5. When the restored Keycloak is right, drop the set-aside database.** This deletes the realms and users from before
the restore (the backup of step 1 still has them). The block refuses while `keycloak` holds no realm, as after a
restore that stopped before the dump was in: the set-aside database is then the only copy, and the put-back block is
the one to use.

```sh
# runbook-block: drop-saved-keycloak
(
  set -euo pipefail
  saved="$(docker exec cubebi-db psql -X -At -v ON_ERROR_STOP=1 -U cubebi_admin -d postgres \
    -c "SELECT string_agg(datname, ' ') FROM pg_database WHERE datname LIKE 'keycloak\_saved\_%'")"
  case "$saved" in
    "") echo "No set-aside Keycloak database: nothing to drop." ;;
    *" "*) echo "More than one set-aside Keycloak database ($saved): keep the newest, see below. Nothing was changed." >&2; exit 1 ;;
    *)
      realms="$(docker exec cubebi-db psql -X -At -v ON_ERROR_STOP=1 -U cubebi_admin -d keycloak \
        -c "SELECT count(*) FROM public.realm" 2>/dev/null)" || realms=0
      if [ "$realms" = 0 ]; then
        echo "Database keycloak holds no realm, so $saved may be the only copy of the realms and users: put it back" \
          "instead (the put-back-keycloak block). Nothing was changed." >&2
        exit 1
      fi
      docker exec -i cubebi-db psql -X -v ON_ERROR_STOP=1 -v saved="$saved" -U cubebi_admin -d postgres <<'SQL'
DROP DATABASE :"saved";
SQL
      echo "Dropped database $saved." ;;
  esac
)
```

### If a step fails: put the Keycloak database back

If the restore block stopped with an error, or the restored Keycloak is not what you expected, run this block from the
same folder. It works from every point the restore can stop at: it stops Keycloak, drops what is in `keycloak` (an
empty database, a half-done or refused restore, or, after a restore that completed, the restored realms), or nothing
when `keycloak` is missing, renames the set-aside database back to `keycloak`, and brings the stack up the deploy way.
Before it changes anything it prints what it is about to drop and what it puts back, with the number of realms and
users in each. When there is no set-aside database (the restore stopped before it moved anything), it only brings the
stack up. It refuses, changing nothing, when the set-aside database holds no realm while `keycloak` holds some: the
restore block always sets aside a database with realms, so such a database was made by hand, and putting it back would
replace the realms with nothing.

Put-back deletes too: after a restore that completed, `keycloak` holds the restored realms and everything changed in
them since. Use it then only when you mean to go back to the Keycloak from before the restore.

```sh
# runbook-block: put-back-keycloak
(
  set -euo pipefail
  saved="$(docker exec cubebi-db psql -X -At -v ON_ERROR_STOP=1 -U cubebi_admin -d postgres \
    -c "SELECT string_agg(datname, ' ') FROM pg_database WHERE datname LIKE 'keycloak\_saved\_%'")"
  case "$saved" in
    "") echo "No set-aside Keycloak database: it was never moved, so there is nothing to put back." ;;
    *" "*) echo "More than one set-aside Keycloak database ($saved): keep the newest, see below. Nothing was changed." >&2; exit 1 ;;
    *)
      counts="SELECT format('%s realm(s) (%s) and %s user(s)', count(*), string_agg(name, ', ' ORDER BY name), (SELECT count(*) FROM public.user_entity)) FROM public.realm"
      now_holds="$(docker exec cubebi-db psql -X -At -v ON_ERROR_STOP=1 -U cubebi_admin -d keycloak -c "$counts" 2>/dev/null)" ||
        now_holds="no realm (it is missing, empty or not a Keycloak database)"
      saved_holds="$(docker exec cubebi-db psql -X -At -v ON_ERROR_STOP=1 -U cubebi_admin -d "$saved" -c "$counts" 2>/dev/null)" ||
        saved_holds="no realm"
      now_realms="$(docker exec cubebi-db psql -X -At -v ON_ERROR_STOP=1 -U cubebi_admin -d keycloak \
        -c "SELECT count(*) FROM public.realm" 2>/dev/null)" || now_realms=0
      saved_realms="$(docker exec cubebi-db psql -X -At -v ON_ERROR_STOP=1 -U cubebi_admin -d "$saved" \
        -c "SELECT count(*) FROM public.realm" 2>/dev/null)" || saved_realms=0
      if [ "$saved_realms" = 0 ] && [ "$now_realms" != 0 ]; then
        echo "$saved holds no realm, while keycloak holds $now_holds: putting it back would replace the realms with" \
          "nothing. The restore block never sets aside such a database; look at it, and drop it yourself if it is not" \
          "needed. Nothing was changed." >&2
        exit 1
      fi
      echo "About to drop database keycloak, which holds $now_holds."
      echo "and put back database $saved, which holds $saved_holds."
      docker compose stop keycloak
      docker exec -i cubebi-db psql -X -v ON_ERROR_STOP=1 -v saved="$saved" -U cubebi_admin -d postgres <<'SQL'
DROP DATABASE IF EXISTS keycloak;
ALTER DATABASE :"saved" RENAME TO keycloak;
SQL
      echo "Put back database $saved as keycloak." ;;
  esac
  docker compose up -d --wait
  ./scripts/verify.sh
)
```

| Where the Keycloak restore stopped | State it leaves | What to do |
|---|---|---|
| `KEYCLOAK_DUMP` unset or unreadable, table of contents unreadable, the stack does not run this folder's images, a dump from a newer Keycloak or no version to read | Nothing changed; Keycloak still runs | Correct the cause; "put it back" would only bring the stack up |
| A set-aside Keycloak database from an earlier restore exists | Nothing changed by this run | What the message says: "put it back" if that restore failed or was not checked, step 5 only after signing in |
| `docker compose stop keycloak`, the rename or the new database | Keycloak stopped; nothing moved, or the database set aside with no `keycloak` or an empty one | "Put it back" |
| `pg_restore` (damaged data, wrong file) | Realms set aside, `keycloak` empty, Keycloak stopped; any `up` stops at `cubebi-db-setup` (exit 3) | "Put it back" (step 5 refuses here) |
| `docker compose up` (Keycloak cannot start on the dump, or the realm driver refuses it) | Realms set aside, the dump in `keycloak` | "Put it back", or, for the administrator's password, see below |
| `./scripts/verify.sh`, or the realms look wrong | Realms set aside, the dump in `keycloak`, Keycloak running | "Put it back" (it stops Keycloak first) |

Two set-aside Keycloak databases cannot come from a dump (a dump holds one database). If you made a second one by
hand, the blocks refuse; keep the newest name (the latest date and time), which holds the realms from just before the
last restore, and drop the older one yourself only after you have checked it is not needed.

### Secrets in a restored Keycloak database

A `bi_app` dump does not depend on the old `.env`; a `keycloak` dump does, until the realm driver has run. It holds
the realms' signing keys, `bi-platform`'s client secret, `master`'s `frontendUrl` and the administrator's password as
they were at the time of the backup. The `up` at the end of the restore block runs `cubebi-realm`, which sets
`bi-platform`'s secret and redirect URIs and `master`'s `frontendUrl` from this `.env` and this folder again, so a dump
taken with older `.env` values, or on another install, is brought back in line. The signing keys stay those of the
dump: tokens signed before the backup are valid again, and tokens signed since are not. CubeBI sessions are not restored
(the `bi_app` restore empties them), so everyone signs in again.

**The first administrator after an older restore.** The env copy also retains `CUBEBI_FIRST_ADMIN_PASSWORD`. If the dump
holds `cubebi_first_admin`, the driver leaves the restored `owner` entirely alone, even if it is missing or disabled. If
the dump predates that marker and has no `owner`, the driver creates one with the current env value as a temporary
password; if an `owner` exists, it preserves that account's password, enabled state and required actions and only adds
the role and marker. Thus the initial password can work again when a dump restores the temporary credential from before
the first password change, but it never replaces a different pre-existing owner's password. An abandoned password update
leaves a restored temporary credential valid too. See [The first administrator](/runbooks/rebuild#the-first-administrator).

The driver signs in with `KEYCLOAK_ADMIN_PASSWORD`, so it cannot fix the administrator's password: when the dump
holds another one (it was changed in `.env` or in the console after the backup), `up` stops at `cubebi-realm` ("the
bootstrap admin temp-admin could not sign in either"; the realms are restored). A failed `up` leaves the running
`cubebi-proxy` alone, so from then on the sign-in pages on `/auth` serve the restored realms with the dump's
per-install values (its `bi-platform` redirect URIs and secret, `master`'s `frontendUrl`), not yet reconciled, so do not
leave it so. Either put
the old value back into `.env` (the `env-…` file of the same backup has it, unless it was changed in the console),
or create a temporary admin with Keycloak stopped and let the driver set the password from `.env`
([ADR 0022](/decisions/0022-keycloak-behind-the-proxy#rotating-the-administrator-s-password)):

```sh
docker compose stop keycloak
docker compose run --rm --no-deps keycloak \
  bootstrap-admin user --optimized --no-prompt --username temp-admin --password:env KC_BOOTSTRAP_ADMIN_PASSWORD
docker compose up -d --wait
./scripts/verify.sh
```

`--password:env` names a variable of the container's own environment, which holds `KEYCLOAK_BOOTSTRAP_ADMIN_PASSWORD`
from `.env`, so no password enters your shell or a command line. The driver's sign-in as `admin` is refused, it signs
in as `temp-admin`, sets `admin`'s password from `.env` and removes `temp-admin`; then go on with step 4. This path is
tested by `./scripts/test-keycloak.sh` on throwaway containers, not by the runbook test.

## Start completely clean

```sh
docker compose down -v      # DELETES both data volumes: warehouse, reports, dashboards, query log, pre-aggregations,
                            # and Keycloak's database: every realm, user, password, one-time-code set-up and key
```

Take a backup first (it holds both databases). After this, the next `docker compose up` seeds the warehouse again
from scratch, the migrations create the tables of `bi_app` again, and `cubebi-realm` creates realm `cubebi` again from
its scripts and creates the once-only `owner`; every other realm user (the demo users and everyone added in the
console), their passwords and one-time-code set-ups, and the signing keys are gone, and only the `keycloak` dump of a
backup brings them back.
After a clean start, figures can be partial for a short while; see
[Rebuild from scratch, section 4](/runbooks/rebuild#_4-seed-the-demo-and-verify).
