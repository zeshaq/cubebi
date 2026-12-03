# Backup and restore

What holds state, how to back it up, and how to restore it. The commands for the application database were tested
on 2026-12-02 by restoring a dump of the live database into a throwaway Postgres container: row counts matched,
tables were owned by the right role, and ID sequences continued correctly.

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

```sh
cd ~/cubebi
mkdir -p backups
docker exec cubebi-db pg_dump -U cubebi_admin -Fc bi_app > backups/bi_app-$(date +%F).dump
cp -p .env backups/env-$(date +%F)        # contains secrets: keep the backups folder private
```

`backups/` is git-ignored. Copy it off the host; a backup on the same disk protects against mistakes, not against
losing the machine.

Check that a dump is readable without restoring it:

```sh
docker exec -i cubebi-db pg_restore --list < backups/bi_app-<date>.dump | head
```

## Restore

Into a running stack, replacing the current app content:

```sh
cd ~/cubebi
docker compose stop platform                # stop writes while restoring
docker exec -i cubebi-db pg_restore -U cubebi_admin -d bi_app \
  --clean --if-exists --no-owner --role=bi_app < backups/bi_app-<date>.dump
docker compose start platform
./scripts/verify.sh
```

- `--clean --if-exists` drops and recreates the tables, so **current content is replaced**.
- `--no-owner --role=bi_app` makes the platform service's own role the owner of the restored tables.

On a new host, first follow the [rebuild runbook](/runbooks/rebuild) to section 3, then run the restore above
instead of seeding the demo.

**Secrets:** a database dump does not depend on the old `.env`. Restoring the old `.env` matters only if something
outside the stack holds the old SQL API password or tokens signed with the old API secret.

## Start completely clean

```sh
docker compose down -v      # DELETES both data volumes: warehouse, charts, dashboards, query log, pre-aggregations
```

Take a backup first. After this, the next `docker compose up` seeds the warehouse again from scratch.
