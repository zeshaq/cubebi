#!/usr/bin/env bash
# Tests of the migration runner (platform/src/migrate.ts, started as `node dist/migrate-main.js`) against a throwaway
# Postgres. Run locally and in CI:
#
#   TMPDIR=<scratch folder> ./scripts/test-migrations.sh
#
# What it does:
#   1. Builds the platform image from this tree under its own tag, cubebi-migtest-platform:local.
#   2. Starts a throwaway Postgres (the image pinned in docker-compose.yml) named cubebi-migtest-db on its own
#      internal network cubebi-migtest-net (10.246.12.0/24), with made-up passwords generated for this run and db/init mounted, so
#      the roles and the empty bi_app database are exactly what the first-start script makes.
#   3. Runs the runner (in the image, as bi_app, given only APP_DB_URL) against the cases below, with test-only
#      migration files mounted over /app/migrations where a case needs them:
#        A. a fresh bi_app: the tables are created, by bi_app and owned by it; a second run changes nothing;
#        B. a migration with invalid SQL: exit non-zero, and no trace of it (no table, no row, schema unchanged);
#        C. an applied file edited (only its line endings): refused, nothing changed, the pending file not applied;
#        D. the database at a version the files do not know: refused, nothing changed;
#        E. two runners started while a third session holds the runner's advisory lock, so that both are waiting
#           at the same moment (checked in pg_locks before the lock is released): each file applied once, both
#           exit 0;
#        G. a file that contains COMMIT (with more statements after it, and with a run-time error after it): the runner
#           exits non-zero and says the file was not rolled back as a whole; what really remains is checked (the
#           tables the file made, no schema_migrations row for it);
#        H. `node dist/migrate.js` (the module, not the entry file) exits 2 and says to use the entry file;
#           `node dist/migrate-main.js` without APP_DB_URL still runs the runner (a configuration error, exit 1);
#        S. the real 0002_sessions.sql, 0003_sign_out_everywhere.sql and 0004_audit_log.sql on a bi_app at 0001: the
#           tables, their owners, columns and indexes; then 0005_session_issuer.sql (plan 1.4 package 4) on that bi_app
#           at 0004 holding two session rows: it applies, leaves no session row, adds issuer (text, NOT NULL, no
#           default) and refuses a row without one; then 0006_view_as.sql (plan 1.4 package 8) on that bi_app at 0005
#           holding session and audit rows: it applies, keeps both, adds view_as (jsonb, nullable, last) whose check
#           refuses a value that is not a JSON object, and its new action check accepts view-as.start and view-as.stop
#           and still refuses an unknown action; then every statement of the session store (SESSION_SQL, read from
#           the built module dist/sessionStore.js, so these are the statements the platform runs), each run as bi_app
#           with PREPARE and EXECUTE and made-up values: create (with the expires_at and Max-Age it returns, plan 1.3
#           package 2) and load ("fresh"), load 61 and 69 seconds after the
#           last check ("due") and 71 seconds after ("overdue"), the claim (refused while fresh, won once, refused
#           again while claimed), the record of a check (the refresh token, claims and names), the touch at most once a
#           minute, an expired row ("none"),
#           expires_at from the earlier of now and auth_time, the CHECK constraints, two connections claiming the same
#           check while a third session holds the row (both seen waiting at once in pg_stat_activity, then exactly one
#           wins), the user's advisory lock (lockUser: a second transaction for the same sub waits until the first ends,
#           one for another sub does not), the delete of one and of a user's sessions, the latest sign-out cut-off,
#           the callback/sign-out race under the same advisory lock, and the purge (only expired or idle rows go);
#           every statement that reads or changes rows for use runs with the configured issuer, and with two rows of one
#           user under two issuers, load, claimCheck, recordCheck, touch, deleteForPlainSignOut and deleteByUser under
#           one issuer return and change only that issuer's row; and the view-as statements (plan 1.4 package 8): the
#           conditional start and stop (one change each, only on a row of the issuer in use), the held read, recordCheck
#           keeping a context for an admin and clearing it otherwise (reporting only a change it made, also when a start
#           commits while the check waits for the row's lock), and deleteOne, deleteByUser, deleteForPlainSignOut and
#           purgeExpired returning each deleted row's person and whether it held a context (the purge against rows with
#           and without one).
#           Times are set
#           back through SQL (rule 12 of plan 1.3: validated_at and next_check_at by the same amount), never by
#           sleeping.
#        T. the audit log (0004_audit_log.sql, plan 1.7 package 1): its columns, CHECK constraints, indexes, trigger and
#           function; the writer's one statement (AUDIT_SQL, read from the built module dist/audit.js) run as bi_app with
#           made-up values; the CHECKs refuse an action, outcome and object type outside their lists; as bi_app (the
#           table's owner) UPDATE, DELETE and TRUNCATE each fail with the trigger's text and change nothing, with WHERE
#           false too; and the trigger does not stop what the backup and restore runbook does to a schema (ALTER SCHEMA
#           ... RENAME, DROP SCHEMA ... CASCADE) nor a DROP TABLE;
#        R. 0007_reports.sql (plan 1.6 package 1) on a bi_app at 0006 that holds charts, tiles and chart.* audit rows, the
#           chart with the highest id deleted: the saved content is the same with the new columns at their defaults, the
#           audit rows are kept, the table, its sequence, primary key and foreign key carry the new names, the next id is
#           above the deleted one, the audit checks accept report.* and chart.* and refuse an unknown action and object
#           type, and query_kind takes only json and sql;
#        F. 0008_folders.sql (plan 1.6 package 2) on a bi_app at 0007 that holds reports, dashboards, tiles and audit rows of
#           both kinds: only it runs; the saved content is the same, everything at Home, and the audit rows are kept; the
#           table, its indexes and constraints; the refusals of a missing folder, a folder in use, a folder in itself, a
#           blank name and one of 201 characters; the audit checks with folder.*; a second run does nothing. Then the lock
#           of a move, with the statements of the built module (FOLDER_SQL): two opposite moves (A into B, B into A) wait
#           behind a third session's lock, both seen in pg_locks, and one commits and the other is refused; and a control,
#           the same two moves without the lock statement, both checked before either is written, which makes the cycle.
#           Then 0008 beside a request of the platform before it: a transaction that has locked a dashboard, as adding a tile
#           does first, waits until the runner waits for it and then adds the tile. Both end; and a control, the same file
#           without its LOCK TABLE statement, where Postgres ends one of the two with "deadlock detected";
#        P. 0009_content_permissions.sql (plan 1.6 package 3) on a bi_app at 0008 that holds folders in folders, filed and unfiled
#           reports and dashboards, tiles and audit rows: only it runs; the saved content is the same, and the grants are exactly
#           everyone full on each top-level folder and each unfiled report and dashboard; the audit rows are kept; the table's
#           refusals, its cascades, the audit log's indexes and actions; a second run does nothing. Then the count and the repair
#           of docs/runbooks/rebuild.md, as written there: three items without a grant are counted as 3, repaired, counted as
#           0, and a second repair changes nothing; the repair is the migration's three inserts. Then 0009 beside a tile added by the
#           platform before it (as in F). Then the lock order of a move and of a save that names a folder, with the statements
#           of the built modules: both wait for the table behind a third session, and neither holds the report's row yet; and a
#           control, where one of the two takes the row first, which Postgres ends with 40P01.
#        D. 0010_dashboard_documents.sql keeps repeated report links, order, widths and empty dashboards. Running the
#           migrations again leaves the UUIDs and documents unchanged.
#        L. 0012_dashboard_slugs.sql on a bi_app at 0011 holding dashboards: only it runs; the existing dashboards keep
#           their rows with slug NULL; slug is text, nullable, last, with no default, a UNIQUE constraint and a CHECK
#           of the slug shape and length; valid and 64-character slugs pass, malformed and over-long ones and a
#           duplicate are refused, and a second run changes nothing.
#        V. 0013_dashboard_versions.sql on a bi_app at 0012 holding dashboards: only it runs; the existing dashboards
#           keep their documents with draft NULL and revision and published_version 1, and each gets a version 1
#           snapshot of its document with published_by_name NULL; draft is jsonb nullable and revision and
#           published_version are int NOT NULL with default 1; dashboard_versions has the columns and primary key
#           (dashboard_id, number) and a foreign key on dashboard_id that cascades; a duplicate, a version for a
#           missing dashboard and a missing number, document or published_at are refused; and a second run
#           changes nothing.
#      In every case the runner's output must not contain the made-up password.
#   4. Removes everything it created (containers with their volumes, the network, the image, its folder), also on
#      failure.
#
# The backup and restore runbook is tested by scripts/test-restore-runbook.sh, which runs its blocks as written
# against a whole stack (a rehearsal copy, or CI's own stack); a bare Postgres has no Compose services to run them on.
#
# Every Docker object it creates is named cubebi-migtest-... (in slot N, cubebi-migtestN-... on 10.246.(12+20N).0/24;
# CUBEBI_SLOT and the slot binding of scripts/slots.sh, plan 1.1 package 8); it is never attached to cubebi-net. It
# refuses to start (exit 2) if any such object of its own slot exists already, and its cleanup touches only its own
# slot's names. --cleanup-only (the self-test of scripts/slots.sh, in test-prefix mode only) lists and removes its
# slot's objects and exits. No live container, volume or file is touched. Its folder of test-only
# migration files is made under $TMPDIR (default /tmp): set TMPDIR to the session's scratch folder.
#
# Exit status: 0 every case passed; 1 a case failed; 2 the test could not be set up.
# Needs: bash, docker, openssl, sha256sum. Takes a few minutes (most of it the image build and the sample
# warehouse of the first-start script).
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
# shellcheck source=scripts/slots.sh
. "$ROOT/scripts/slots.sh"
slot_bind "$ROOT" test-migrations.sh || exit 2
cd "$ROOT"
PFX="$(slot_family "$SLOT" migtest)"
TAG="$PFX-platform:local"
NET="$PFX-net"
# A subnet of its own, as test-keycloak.sh, test-realm.sh (10.246.13.0/24) and test-proxy.sh (10.246.14.0/24) have: on a
# host whose Docker address pools are used up, a network without one cannot be created.
SUBNET="$(slot_test_subnet "$SLOT" 12)"
DB="$PFX-db"
PG_IMAGE="$(sed -n 's/^ *image: \(postgres:[^ ]*@sha256:[0-9a-f]\{64\}\) *$/\1/p' docker-compose.yml | head -n 1)"

die() { echo "test-migrations: $*" >&2; exit 2; }
[ -n "$PG_IMAGE" ] || die "could not read the pinned postgres image from docker-compose.yml"
command -v openssl >/dev/null || die "openssl not found"

leftovers() {
  {
    docker ps -a --filter "name=^$PFX-" --format 'container {{.Names}}'
    docker network ls --filter "name=^$PFX-" --format 'network {{.Name}}'
    docker images --format 'image {{.Repository}}:{{.Tag}}' | grep -E "^image $PFX-" || true
  } | grep -E "^(container|network|image) $PFX-" || true
}
remove_objects() {
  local c
  for c in $(docker ps -a --filter "name=^$PFX-" --format '{{.Names}}'); do
    case "$c" in "$PFX"-*) docker rm -fv "$c" >/dev/null 2>&1 || true ;; esac
  done
  docker network rm "$NET" >/dev/null 2>&1 || true
  docker image rm "$TAG" >/dev/null 2>&1 || true
}
if [ "${1:-}" = --cleanup-only ]; then
  [ -n "$SLOT_TEST_PREFIX" ] || die "--cleanup-only is for the self-test of scripts/slots.sh (test-prefix mode) only"
  echo "objects of slot $SLOT: $(leftovers | paste -sd, -)"; remove_objects; echo "left: $(leftovers | paste -sd, -)"; exit 0
fi
left="$(leftovers)"
[ -z "$left" ] || die "objects of an earlier run exist; remove them first: $(printf '%s' "$left" | paste -sd, -)"

WORK="$(mktemp -d "${TMPDIR:-/tmp}/$PFX.XXXXXX")"
cleanup() {
  local rc=$?
  trap - EXIT
  remove_objects
  rm -rf -- "$WORK"
  left="$(leftovers)"
  if [ -n "$left" ]; then
    echo "test-migrations: could not remove: $(printf '%s' "$left" | paste -sd, -)" >&2
    [ "$rc" -ne 0 ] || rc=2
  else
    echo "Removed the throwaway containers, volumes, network, image and folder."
  fi
  exit "$rc"
}
trap cleanup EXIT

# Made-up values for this run only; nothing is read from .env.
POSTGRES_PASSWORD="$(openssl rand -hex 16)"
CUBE_READER_PASSWORD="$(openssl rand -hex 16)"
APP_DB_PASSWORD="$(openssl rand -hex 16)"
export POSTGRES_PASSWORD CUBE_READER_PASSWORD APP_DB_PASSWORD

pass=0; fail=0
ok() { pass=$((pass + 1)); printf '  PASS  %s\n' "$1"; }
bad() { fail=$((fail + 1)); printf '  FAIL  %s\n' "$1"; [ -z "${2:-}" ] || printf '        %s\n' "$2"; }
check() { if [ "$2" = "$3" ]; then ok "$1"; else bad "$1" "expected '$3', got '$2'"; fi; }

# sql <database> <statement>: one statement as the superuser, unaligned output.
sql() { docker exec -i "$DB" psql -X -v ON_ERROR_STOP=1 -U cubebi_admin -d "$1" -At -c "$2"; }
# app_sql <database> <statement>: the same as bi_app, the owner. Every session on the database bi_app itself runs as it,
# also here (ADR 0038; scripts/verify.sh checks it).
app_sql() { docker exec -i "$DB" psql -X -v ON_ERROR_STOP=1 -U bi_app -d "$1" -At -c "$2"; }
# snapshot <database>: a hash of the schema (pg_dump --schema-only, without its random \restrict line) and of the
# rows of schema_migrations.
snapshot() {
  {
    docker exec "$DB" pg_dump -U bi_app --schema-only -d "$1" | grep -vE '^\\(un)?restrict '
    app_sql "$1" "select coalesce(string_agg(version || ' ' || name || ' ' || checksum, ',' order by version), '-') from schema_migrations" 2>/dev/null || echo "(no schema_migrations)"
  } | sha256sum | cut -c1-64
}
# content_hash <database>: SHA-256 of the ordered rows of reports, dashboards, dashboard_items, dashboard_presets and folders, a database
# before 0007, 0008 or 0009 read as they leave it, and the grants as object, principal and level (as the rehearsal takes it,
# scripts/rehearse-rebuild.sh); only the hash is printed.
content_hash() {
  local presets="select '[]'"
  if [ "$(sql "$1" "select to_regclass('public.dashboard_presets') is not null")" = t ]; then
    presets="select coalesce(json_agg(t order by t.id), '[]') from dashboard_presets t"
  fi
  local reports=reports items=dashboard_items dashboards=dashboards folders="select coalesce(json_agg(t order by t.id), '[]') from folders t"
  local rows roots="select 'folder' as kind, id from folders where parent_id is null union all"
  local kind="case when folder_id is not null then 'folder' when report_id is not null then 'report' else 'dashboard' end as kind, coalesce(folder_id, report_id, dashboard_id) as id"
  rows="select $kind, principal_type, principal, level from content_grants"
  if [ "$(sql "$1" "select to_regclass('public.reports') is null")" = t ]; then
    reports="(select c.*, 'json'::text as query_kind, null::text as owner_sub, 1 as version from charts c)"
    items="(select id, dashboard_id, chart_id as report_id, position, width from dashboard_items)"
  fi
  if [ "$(sql "$1" "select to_regclass('public.folders') is null")" = t ]; then
    reports="(select r.*, null::int as folder_id from $reports r)"
    dashboards="(select d.*, null::int as folder_id from dashboards d)"; folders="select '[]'"; roots=""
  fi
  if [ "$(sql "$1" "select to_regclass('public.content_grants') is null")" = t ]; then
    dashboards="(select d.*, null::text as owner_sub from $dashboards d)"
    rows="select o.*, 'everyone' as principal_type, '' as principal, 'full' as level from ($roots
      select 'report' as kind, id from $reports r where folder_id is null union all select 'dashboard' as kind, id from $dashboards d where folder_id is null) o"
  fi
  docker exec "$DB" psql -X -U cubebi_admin -d "$1" -v ON_ERROR_STOP=1 -At \
    -c "select coalesce(json_agg(t order by t.id), '[]') from $reports t" \
    -c "select coalesce(json_agg(t order by t.id), '[]') from $dashboards t" \
    -c "select coalesce(json_agg(t order by t.id), '[]') from $items t" -c "$presets" -c "$folders" \
    -c "select coalesce(json_agg(g order by g.kind, g.id, g.principal_type, g.principal), '[]') from ($rows) g" | sha256sum | cut -c1-64
}
# newdb <name>: a database as the first-start script makes bi_app (owner bi_app, PUBLIC revoked, CONNECT and TEMP
# for bi_app), copied from the untouched bi_app that was saved as migtest_pristine.
newdb() {
  sql postgres "CREATE DATABASE $1 TEMPLATE migtest_pristine OWNER bi_app" >/dev/null
  sql postgres "REVOKE ALL ON DATABASE $1 FROM PUBLIC" >/dev/null
  sql postgres "GRANT CONNECT, TEMP ON DATABASE $1 TO bi_app" >/dev/null
}

# A folder of migration files the container's user (uid 1000) can read.
migdir() { # migdir <name> <file>...: copies the given files into $WORK/<name>
  local d="$WORK/$1"; shift
  mkdir -p "$d"; cp -- "$@" "$d/"; chmod 755 "$d"; chmod 644 "$d"/*
  printf '%s' "$d"
}

# runner <database> <migrations folder> [name]: runs the runner once, in the foreground. Sets OUT and RC, and fails
# a check if the output holds the made-up password.
runner() {
  local name="$PFX-run-${3:-1}"
  RC=0
  OUT="$(APP_DB_URL="postgres://bi_app:$APP_DB_PASSWORD@$DB:5432/$1" docker run --rm --name "$name" --network "$NET" \
    -e APP_DB_URL -v "$2:/app/migrations:ro" "$TAG" node dist/migrate-main.js 2>&1)" || RC=$?
  printf '%s\n' "$OUT" | sed 's/^/        | /'
  case "$OUT" in *"$APP_DB_PASSWORD"*) bad "the runner's output does not contain the password" ;; esac
}
owners() { # owners <database>: "<kind> <name> <owner>" for every table and sequence in public, and the schema
  app_sql "$1" "select string_agg(k || ' ' || n || ' ' || o, ',' order by k, n) from (
    select case c.relkind when 'r' then 'table' when 'S' then 'sequence' else c.relkind::text end k, c.relname n,
           pg_get_userbyid(c.relowner) o
    from pg_class c join pg_namespace s on s.oid = c.relnamespace
    where s.nspname = 'public' and c.relkind in ('r', 'S', 'v', 'm', 'p', 'f')
    union all select 'schema', nspname, pg_get_userbyid(nspowner) from pg_namespace where nspname = 'public') x"
}

echo "== Build the platform image as $TAG"
if ! docker build -q -t "$TAG" -f platform/Dockerfile . >"$WORK/build.log" 2>&1; then
  tail -n 30 "$WORK/build.log" >&2; die "the image could not be built"
fi

echo "== Start $DB ($PG_IMAGE) with db/init, on the internal network $NET"
docker network create --internal --subnet "$SUBNET" "$NET" >/dev/null || die "could not create $NET ($SUBNET)"
docker run -d --name "$DB" --network "$NET" \
  -e POSTGRES_USER=cubebi_admin -e POSTGRES_PASSWORD -e POSTGRES_DB=postgres \
  -e CUBE_READER_PASSWORD -e APP_DB_PASSWORD -e SEED_ANCHOR_DATE=2026-12-02 \
  -v "$ROOT/db/init:/docker-entrypoint-initdb.d:ro" "$PG_IMAGE" >/dev/null
ready=no
for _ in $(seq 1 120); do
  if docker exec "$DB" sh -c "pg_isready -q -h 127.0.0.1 -U cubebi_admin -d postgres &&
      psql -U cubebi_admin -d postgres -Atc 'SELECT 1 FROM cubebi_init_complete LIMIT 1'" 2>/dev/null | grep -qx 1; then
    ready=yes; break
  fi
  sleep 2
done
[ "$ready" = yes ] || { docker logs --tail 30 "$DB" >&2; die "the first-start script did not finish"; }
check "the first-start script leaves bi_app empty" "$(app_sql bi_app "select count(*) from pg_class c join pg_namespace s on s.oid = c.relnamespace where s.nspname = 'public'")" 0
sql postgres "CREATE DATABASE migtest_pristine TEMPLATE bi_app OWNER bi_app" >/dev/null

# Migration files: the real ones, and test-only files for the cases.
BASE="$ROOT/platform/migrations/0001_baseline.sql"
printf -- '-- test-only: a second migration with a new table\nCREATE TABLE public.migtest_extra (id serial PRIMARY KEY, note text NOT NULL);\n' >"$WORK/0002_extra.sql"
printf -- '-- test-only: invalid SQL after a valid statement\nCREATE TABLE public.migtest_partial (x int);\nINSERT INTO public.migtest_partial VALUES (1);\nSELEC nonsense;\n' >"$WORK/0002_broken.sql"
printf -- '-- test-only: a third migration\nCREATE TABLE public.migtest_more (x int);\n' >"$WORK/0003_more.sql"
printf -- '-- test-only: slow, so that two runners overlap\nSELECT pg_sleep(3);\nCREATE TABLE public.migtest_once (n int);\nINSERT INTO public.migtest_once VALUES (1);\n' >"$WORK/0002_slow.sql"
mkdir -p "$WORK/edited"; sed 's/$/\r/' "$BASE" >"$WORK/edited/0001_baseline.sql"   # the same text, CRLF line endings
M1="$(migdir m1 "$BASE")"
M12="$(migdir m12 "$BASE" "$WORK/0002_extra.sql")"
M12BAD="$(migdir m12bad "$BASE" "$WORK/0002_broken.sql")"
M123EDITED="$(migdir m123edited "$WORK/edited/0001_baseline.sql" "$WORK/0002_extra.sql" "$WORK/0003_more.sql")"
M12SLOW="$(migdir m12slow "$BASE" "$WORK/0002_slow.sql")"
SUM1="$(sha256sum "$BASE" | cut -c1-64)"

echo "Case A: a fresh bi_app, as the first-start script leaves it"
runner bi_app "$M1" a1
check "the runner exits 0" "$RC" 0
check "the tables exist, owned by bi_app, and the schema by pg_database_owner" "$(owners bi_app)" \
  "schema public pg_database_owner,sequence charts_id_seq bi_app,sequence dashboard_items_id_seq bi_app,sequence dashboards_id_seq bi_app,sequence query_log_id_seq bi_app,table charts bi_app,table dashboard_items bi_app,table dashboards bi_app,table query_log bi_app,table schema_migrations bi_app"
check "schema_migrations holds 0001 with the checksum of the file's bytes" \
  "$(app_sql bi_app "select string_agg(version || ' ' || name || ' ' || checksum, ',') from schema_migrations")" "0001 baseline $SUM1"
check "the indexes have the names of an existing install" \
  "$(app_sql bi_app "select string_agg(indexname, ',' order by indexname) from pg_indexes where schemaname = 'public'")" \
  "charts_pkey,dashboard_items_dashboard_id_position_idx,dashboard_items_pkey,dashboards_pkey,query_log_at_idx,query_log_pkey,query_log_status_idx,schema_migrations_pkey"
before="$(snapshot bi_app)"
runner bi_app "$M1" a2
check "a second run exits 0" "$RC" 0
check "  ... saying there is nothing to apply" "$(case "$OUT" in *"nothing to apply"*) echo yes ;; *) echo no ;; esac)" yes
check "  ... and changes nothing" "$(snapshot bi_app)" "$before"

echo "Case B: a migration with invalid SQL"
newdb migtest_b
runner migtest_b "$M1" b1
before="$(snapshot migtest_b)"
runner migtest_b "$M12BAD" b2
check "the runner exits non-zero" "$([ "$RC" -ne 0 ] && echo yes || echo no)" yes
check "  ... naming the file and saying it was rolled back" \
  "$(case "$OUT" in *"0002_broken.sql failed and was rolled back"*) echo yes ;; *) echo no ;; esac)" yes
check "no table of the failed file exists" "$(sql migtest_b "select count(*) from pg_tables where tablename = 'migtest_partial'")" 0
check "schema_migrations still holds 0001 only" "$(sql migtest_b "select string_agg(version, ',') from schema_migrations")" 0001
check "the schema is unchanged" "$(snapshot migtest_b)" "$before"

echo "Case C: an applied file edited (its line endings only), with a new file pending"
newdb migtest_c
runner migtest_c "$M12" c1
before="$(snapshot migtest_c)"
runner migtest_c "$M123EDITED" c2
check "the runner refuses with a non-zero exit" "$([ "$RC" -ne 0 ] && echo yes || echo no)" yes
check "  ... saying the file was changed after it was applied" \
  "$(case "$OUT" in *"0001_baseline.sql was changed after it was applied"*) echo yes ;; *) echo no ;; esac)" yes
check "nothing changed (schema and schema_migrations), and 0003 was not applied" "$(snapshot migtest_c)" "$before"

echo "Case D: the database is at a version the files do not know"
newdb migtest_d
runner migtest_d "$M12" d1
before="$(snapshot migtest_d)"
runner migtest_d "$M1" d2
check "the runner refuses with a non-zero exit" "$([ "$RC" -ne 0 ] && echo yes || echo no)" yes
check "  ... saying the database holds 0002_extra.sql, which it does not know" \
  "$(case "$OUT" in *"holds migration 0002_extra.sql, which this version of CubeBI does not know"*) echo yes ;; *) echo no ;; esac)" yes
check "nothing changed" "$(snapshot migtest_d)" "$before"

echo "Case E: two runners that wait for the lock at the same moment"
newdb migtest_e
# A third session takes the runner's advisory lock first, so both runners must wait for it together.
docker exec -d -e PGAPPNAME=migtest-holder "$DB" psql -X -U cubebi_admin -d migtest_e \
  -c "SELECT pg_advisory_lock(109355813134953), pg_sleep(120)"
held=no
for _ in $(seq 1 50); do
  [ "$(sql migtest_e "select count(*) from pg_locks l join pg_stat_activity a on a.pid = l.pid where l.locktype = 'advisory' and l.granted and a.application_name = 'migtest-holder'")" = 1 ] && { held=yes; break; }
  sleep 0.2
done
check "a third session holds the runner's advisory lock" "$held" yes
for n in 1 2; do
  APP_DB_URL="postgres://bi_app:$APP_DB_PASSWORD@$DB:5432/migtest_e" docker run -d --name "$PFX-run-e$n" \
    --network "$NET" -e APP_DB_URL -v "$M12SLOW:/app/migrations:ro" "$TAG" node dist/migrate-main.js >/dev/null
done
waiting=0
for _ in $(seq 1 150); do
  waiting="$(sql migtest_e "select count(*) from pg_locks where locktype = 'advisory' and not granted and database = (select oid from pg_database where datname = 'migtest_e')")"
  [ "$waiting" = 2 ] && break
  sleep 0.2
done
check "both runners wait for the lock at the same moment (two ungranted advisory locks in pg_locks)" "$waiting" 2
sql migtest_e "select pg_terminate_backend(pid) from pg_stat_activity where application_name = 'migtest-holder'" >/dev/null
codes=""; logs=""
for n in 1 2; do
  codes+="$(docker wait "$PFX-run-e$n")"
  logs+="$(docker logs "$PFX-run-e$n" 2>&1)"$'\n'
  docker rm -fv "$PFX-run-e$n" >/dev/null
done
printf '%s' "$logs" | sed 's/^/        | /'
check "both runners exit 0" "$codes" 00
check "schema_migrations holds 0001 and 0002, once each" \
  "$(sql migtest_e "select string_agg(version, ',' order by version) from schema_migrations")" "0001,0002"
check "the file ran once (one row in its table)" "$(sql migtest_e "select count(*) from migtest_once")" 1
check "one runner waited for the other and found nothing to apply" "$(printf '%s' "$logs" | grep -c 'nothing to apply')" 1
case "$logs" in *"$APP_DB_PASSWORD"*) bad "the runners' output does not contain the password" ;; esac

echo "Case G: a file that contains COMMIT"
printf -- '-- test-only: COMMIT in the middle, more statements after it\nCREATE TABLE public.migtest_before_commit (x int);\nCOMMIT;\nCREATE TABLE public.migtest_after_commit (x int);\n' >"$WORK/0002_commits.sql"
# The error must happen when the statement runs: a syntax error anywhere in the file stops Postgres from running any
# of it (the whole file is parsed first), which case B covers.
printf -- '-- test-only: COMMIT, then an error at run time\nCREATE TABLE public.migtest_committed (x int);\nCOMMIT;\nSELECT 1 / 0;\n' >"$WORK/0002_commitfails.sql"
M12COMMIT="$(migdir m12commit "$BASE" "$WORK/0002_commits.sql")"
M12COMMITFAILS="$(migdir m12commitfails "$BASE" "$WORK/0002_commitfails.sql")"
newdb migtest_g
runner migtest_g "$M1" g1
runner migtest_g "$M12COMMIT" g2
check "the runner exits non-zero" "$([ "$RC" -ne 0 ] && echo yes || echo no)" yes
check "  ... saying the file was not rolled back as a whole, never 'rolled back, so none of it is applied'" \
  "$(case "$OUT" in *"0002_commits.sql was NOT rolled back as a whole"*"without a schema_migrations row"*) case "$OUT" in *"none of it is applied"*) echo no ;; *) echo yes ;; esac ;; *) echo no ;; esac)" yes
check "what remains: both tables of the file exist (before and after its COMMIT)" \
  "$(sql migtest_g "select string_agg(tablename, ',' order by tablename) from pg_tables where tablename like 'migtest_%commit'")" \
  "migtest_after_commit,migtest_before_commit"
check "  ... and schema_migrations holds 0001 only (no row for the file)" \
  "$(sql migtest_g "select string_agg(version, ',' order by version) from schema_migrations")" 0001
newdb migtest_g2
runner migtest_g2 "$M1" g3
runner migtest_g2 "$M12COMMITFAILS" g4
check "a file that commits and then fails: the runner exits non-zero" "$([ "$RC" -ne 0 ] && echo yes || echo no)" yes
check "  ... saying it was not rolled back as a whole, and then failed" \
  "$(case "$OUT" in *"0002_commitfails.sql was NOT rolled back as a whole"*"and then failed"*) echo yes ;; *) echo no ;; esac)" yes
check "what remains: the table made before its COMMIT exists" \
  "$(sql migtest_g2 "select count(*) from pg_tables where tablename = 'migtest_committed'")" 1
check "  ... and schema_migrations holds 0001 only" \
  "$(sql migtest_g2 "select string_agg(version, ',' order by version) from schema_migrations")" 0001

echo "Case H: the runner's module started directly, and the entry file without configuration"
RC=0
OUT="$(docker run --rm --name "$PFX-run-h1" --network "$NET" "$TAG" node dist/migrate.js 2>&1)" || RC=$?
printf '%s\n' "$OUT" | sed 's/^/        | /'
check "node dist/migrate.js exits 2 (not 0 having done nothing)" "$RC" 2
check "  ... saying to start the entry file, dist/migrate-main.js" \
  "$(case "$OUT" in *"Start it with its entry file: node dist/migrate-main.js. Nothing was done."*) echo yes ;; *) echo no ;; esac)" yes
RC=0
OUT="$(docker run --rm --name "$PFX-run-h2" --network "$NET" "$TAG" node dist/migrate-main.js 2>&1)" || RC=$?
printf '%s\n' "$OUT" | sed 's/^/        | /'
check "node dist/migrate-main.js still runs the runner (without APP_DB_URL: a configuration error, exit 1)" \
  "$RC $(case "$OUT" in *"migrate: Configuration error"*) echo yes ;; *) echo no ;; esac)" "1 yes"
check "  ... and does not say the module was started directly" \
  "$(case "$OUT" in *"only exports the runner"*) echo yes ;; *) echo no ;; esac)" no

echo "Case S: the real session, sign-out-everywhere and audit-log migrations, and every store statement"
M123S="$(migdir m123s "$BASE" "$ROOT/platform/migrations/0002_sessions.sql" "$ROOT/platform/migrations/0003_sign_out_everywhere.sql" "$ROOT/platform/migrations/0004_audit_log.sql")"
SUM2="$(sha256sum "$ROOT/platform/migrations/0002_sessions.sql" | cut -c1-64)"
SUM3="$(sha256sum "$ROOT/platform/migrations/0003_sign_out_everywhere.sql" | cut -c1-64)"
SUM4="$(sha256sum "$ROOT/platform/migrations/0004_audit_log.sql" | cut -c1-64)"
newdb migtest_s
runner migtest_s "$M1" s1
runner migtest_s "$M123S" s2
check "on a bi_app at 0001, the runner applies 0002_sessions.sql, 0003_sign_out_everywhere.sql and 0004_audit_log.sql and exits 0" \
  "$RC $(case "$OUT" in *"applying 0002_sessions.sql, 0003_sign_out_everywhere.sql, 0004_audit_log.sql"*"applied 0002_sessions.sql"*"applied 0003_sign_out_everywhere.sql"*"applied 0004_audit_log.sql"*) echo yes ;; *) echo no ;; esac)" "0 yes"
check "schema_migrations holds 0001 to 0004 with the checksums of the files' bytes" \
  "$(sql migtest_s "select string_agg(version || ' ' || name || ' ' || checksum, ',' order by version) from schema_migrations")" \
  "0001 baseline $SUM1,0002 sessions $SUM2,0003 sign_out_everywhere $SUM3,0004 audit_log $SUM4"
check "the tables sessions, signed_out_everywhere and audit_log (and its identity sequence) are owned by bi_app, beside the others" "$(owners migtest_s)" \
  "schema public pg_database_owner,sequence audit_log_id_seq bi_app,sequence charts_id_seq bi_app,sequence dashboard_items_id_seq bi_app,sequence dashboards_id_seq bi_app,sequence query_log_id_seq bi_app,table audit_log bi_app,table charts bi_app,table dashboard_items bi_app,table dashboards bi_app,table query_log bi_app,table schema_migrations bi_app,table sessions bi_app,table signed_out_everywhere bi_app"
SESSION_COLUMNS_SQL="select string_agg(attname || ' ' || format_type(atttypid, atttypmod) || case when attnotnull then ' nn' else '' end, ',' order by attnum) from pg_attribute where attrelid = 'public.sessions'::regclass and attnum > 0 and not attisdropped"
SESSION_COLUMNS_0002="id_hash bytea nn,user_sub text nn,idp_sid text,username text nn,display_name text nn,email text nn,claims jsonb nn,csrf_token text nn,refresh_enc bytea nn,auth_time timestamp with time zone nn,created_at timestamp with time zone nn,last_seen_at timestamp with time zone nn,validated_at timestamp with time zone nn,next_check_at timestamp with time zone nn,expires_at timestamp with time zone nn"
check "at 0004, its columns are those of plan 1.3 package 1 step 1 (name, type, NOT NULL)" \
  "$(sql migtest_s "$SESSION_COLUMNS_SQL")" "$SESSION_COLUMNS_0002"

# Migration 0005 (plan 1.4 package 4, ADR 0035): on a bi_app at 0004 that holds session rows, it applies, deletes every
# session (a frozen migration cannot know an install's issuer) and adds issuer, text, NOT NULL, with no default.
for n in 0a 0b; do
  sql migtest_s "insert into public.sessions (id_hash, user_sub, idp_sid, username, csrf_token, refresh_enc, auth_time, validated_at, next_check_at, expires_at) values (decode('$(printf 'migtest-session-%s' "$n" | sha256sum | cut -c1-64)', 'hex'), 'migtest-sub-before-0005', null, 'u', 't', decode('01', 'hex'), now(), now(), now(), now() + interval '1 hour')" >/dev/null
done
check "at 0004 the table holds two session rows" "$(sql migtest_s "select count(*) from public.sessions")" 2
M12345S="$(migdir m12345s "$BASE" "$ROOT/platform/migrations/0002_sessions.sql" "$ROOT/platform/migrations/0003_sign_out_everywhere.sql" "$ROOT/platform/migrations/0004_audit_log.sql" "$ROOT/platform/migrations/0005_session_issuer.sql")"
SUM5="$(sha256sum "$ROOT/platform/migrations/0005_session_issuer.sql" | cut -c1-64)"
runner migtest_s "$M12345S" s3
check "on a bi_app at 0004, the runner applies 0005_session_issuer.sql (and only it) and exits 0" \
  "$RC $(case "$OUT" in *"applying 0005_session_issuer.sql"*"applied 0005_session_issuer.sql"*) echo yes ;; *) echo no ;; esac) $(case "$OUT" in *"applied 0002"*|*"applied 0003"*|*"applied 0004"*) echo again ;; *) echo once ;; esac)" "0 yes once"
check "schema_migrations holds 0005 with the checksum of the file's bytes" \
  "$(sql migtest_s "select version || ' ' || name || ' ' || checksum from schema_migrations where version = '0005'")" "0005 session_issuer $SUM5"
check "  ... no session row is left" "$(sql migtest_s "select count(*) from public.sessions")" 0
check "  ... the columns are those of 0002 with issuer (text, NOT NULL) last" "$(sql migtest_s "$SESSION_COLUMNS_SQL")" \
  "$SESSION_COLUMNS_0002,issuer text nn"
check "  ... issuer has no default" \
  "$(sql migtest_s "select count(*) from pg_attrdef d join pg_attribute a on a.attrelid = d.adrelid and a.attnum = d.adnum where d.adrelid = 'public.sessions'::regclass and a.attname = 'issuer'")" 0
check "  ... a row without an issuer is refused (NOT NULL)" \
  "$(docker exec -i "$DB" psql -X -v ON_ERROR_STOP=1 -U bi_app -d migtest_s -At -c "insert into public.sessions (id_hash, user_sub, username, csrf_token, refresh_enc, auth_time, validated_at, next_check_at, expires_at) values (decode('$(printf 'migtest-session-null' | sha256sum | cut -c1-64)', 'hex'), 's', 'u', 't', decode('01', 'hex'), now(), now(), now(), now())" 2>&1 | grep -c 'null value in column "issuer"')" 1
check "its indexes: the primary key, user_sub and expires_at" \
  "$(sql migtest_s "select string_agg(indexname, ',' order by indexname) from pg_indexes where tablename = 'sessions'")" \
  "sessions_expires_at_idx,sessions_pkey,sessions_user_sub_idx"
check "signed_out_everywhere has exactly user_sub (text primary key) and at (timestamptz not null)" \
  "$(sql migtest_s "select string_agg(attname || ' ' || format_type(atttypid, atttypmod) || case when attnotnull then ' nn' else '' end, ',' order by attnum) from pg_attribute where attrelid = 'public.signed_out_everywhere'::regclass and attnum > 0 and not attisdropped")" \
  "user_sub text nn,at timestamp with time zone nn"

# Migration 0006 (plan 1.4 package 8, ADR 0036): on a bi_app at 0005 that holds session and audit rows, it applies, keeps
# both, adds view_as (jsonb, nullable, no default) last with a check that a value is a JSON object, and replaces the
# audit log's action check by one that also lists view-as.start and view-as.stop. In a database of its own (migtest_v),
# since audit rows can never be removed and case T counts migtest_s's; then migtest_s is brought to 0006 as well.
M12345="$(migdir m12345 "$BASE" "$ROOT/platform/migrations/0002_sessions.sql" "$ROOT/platform/migrations/0003_sign_out_everywhere.sql" "$ROOT/platform/migrations/0004_audit_log.sql" "$ROOT/platform/migrations/0005_session_issuer.sql")"
newdb migtest_v
runner migtest_v "$M1" v1
runner migtest_v "$M12345" v2
for n in 0c 0d; do
  sql migtest_v "insert into public.sessions (id_hash, user_sub, idp_sid, username, csrf_token, refresh_enc, auth_time, validated_at, next_check_at, expires_at, issuer) values (decode('$(printf 'migtest-session-%s' "$n" | sha256sum | cut -c1-64)', 'hex'), 'migtest-sub-before-0006', null, 'u', 't', decode('01', 'hex'), now(), now(), now(), now() + interval '1 hour', 'https://migtest.example.invalid/realms/a')" >/dev/null
  sql migtest_v "insert into public.audit_log (actor_sub, actor_name, action, outcome) values ('migtest-sub-before-0006', 'u', 'sign-in', 'ok')" >/dev/null
done
ROWS_BEFORE_0006="$(sql migtest_v "select md5(string_agg(t::text, '|' order by id_hash)) from public.sessions t")/$(sql migtest_v "select md5(string_agg(t::text, '|' order by id)) from public.audit_log t")"
M123456S="$(migdir m123456s "$BASE" "$ROOT/platform/migrations/0002_sessions.sql" "$ROOT/platform/migrations/0003_sign_out_everywhere.sql" "$ROOT/platform/migrations/0004_audit_log.sql" "$ROOT/platform/migrations/0005_session_issuer.sql" "$ROOT/platform/migrations/0006_view_as.sql")"
SUM6="$(sha256sum "$ROOT/platform/migrations/0006_view_as.sql" | cut -c1-64)"
runner migtest_v "$M123456S" v3
check "on a bi_app at 0005 holding session and audit rows, the runner applies 0006_view_as.sql (and only it) and exits 0" \
  "$RC $(case "$OUT" in *"applying 0006_view_as.sql"*"applied 0006_view_as.sql"*) echo yes ;; *) echo no ;; esac) $(case "$OUT" in *"applied 0002"*|*"applied 0003"*|*"applied 0004"*|*"applied 0005"*) echo again ;; *) echo once ;; esac)" "0 yes once"
check "schema_migrations holds 0006 with the checksum of the file's bytes" \
  "$(sql migtest_v "select version || ' ' || name || ' ' || checksum from schema_migrations where version = '0006'")" "0006 view_as $SUM6"
check "  ... the session rows and the audit rows are kept as they were (two each; the sessions' hash taken without view_as)" \
  "$(sql migtest_v "select count(*) from public.sessions")/$(sql migtest_v "select count(*) from public.audit_log") $(sql migtest_v "select md5(string_agg(t::text, '|' order by id_hash)) from (select id_hash, user_sub, idp_sid, username, display_name, email, claims, csrf_token, refresh_enc, auth_time, created_at, last_seen_at, validated_at, next_check_at, expires_at, issuer from public.sessions) t")/$(sql migtest_v "select md5(string_agg(t::text, '|' order by id)) from public.audit_log t") $(sql migtest_v "select count(*) from public.sessions where view_as is not null")" \
  "2/2 $ROWS_BEFORE_0006 0"
check "  ... the columns are those of 0005 with view_as (jsonb, nullable) last, and view_as has no default" \
  "$(sql migtest_v "$SESSION_COLUMNS_SQL") $(sql migtest_v "select count(*) from pg_attrdef d join pg_attribute a on a.attrelid = d.adrelid and a.attnum = d.adnum where d.adrelid = 'public.sessions'::regclass and a.attname = 'view_as'")" \
  "$SESSION_COLUMNS_0002,issuer text nn,view_as jsonb 0"
va_set() { # va_set <jsonb literal>: sets view_as of the two rows as bi_app; prints UPDATE n or the check's name
  docker exec -i "$DB" psql -X -v ON_ERROR_STOP=1 -U bi_app -d migtest_v -At -c "update public.sessions set view_as = $1 where user_sub = 'migtest-sub-before-0006'" 2>&1 |
    sed -n 's/.*violates check constraint "\(sessions_view_as_check\)".*/\1/p; /^UPDATE/p'
}
check "  ... a view_as that is not a JSON object is refused (a list, a string, a number, JSON null), an object and SQL null pass" \
  "$(va_set "'[]'") $(va_set "'\"viewer\"'") $(va_set "'7'") $(va_set "'null'::jsonb") $(va_set "'{\"role\":\"viewer\",\"groups\":[],\"country\":null}'") $(va_set null)" \
  "sessions_view_as_check sessions_view_as_check sessions_view_as_check sessions_view_as_check UPDATE 2 UPDATE 2"
al_insert() { # al_insert <action>: an audit record of that action as bi_app; prints INSERT 0 1 or the check's name
  docker exec -i "$DB" psql -X -v ON_ERROR_STOP=1 -U bi_app -d migtest_v -At -c "insert into public.audit_log (actor_sub, actor_name, action, outcome) values ('migtest-sub-0006', 'u', '$1', 'ok')" 2>&1 |
    sed -n 's/.*violates check constraint "\(audit_log_action_check\)".*/\1/p; /^INSERT/p'
}
check "  ... the audit log's new action check accepts view-as.start, view-as.stop and sign-in, and still refuses an unknown action" \
  "$(al_insert view-as.start) / $(al_insert view-as.stop) / $(al_insert sign-in) / $(al_insert view-as.other) / $(al_insert token.create)" \
  "INSERT 0 1 / INSERT 0 1 / INSERT 0 1 / audit_log_action_check / audit_log_action_check"
check "  ... and the append-only trigger is still there and enabled" \
  "$(sql migtest_v "select tgenabled from pg_trigger where tgrelid = 'public.audit_log'::regclass and tgname = 'audit_log_append_only'")" O
runner migtest_s "$M123456S" s4
check "migtest_s (no session or audit row) is brought to 0006 as well, for the store's statements below" \
  "$RC $(sql migtest_s "select max(version) from schema_migrations") $(sql migtest_s "$SESSION_COLUMNS_SQL" | grep -c ',view_as jsonb$')" "0 0006 1"

# The statements, from the built module: one line per statement, "name<TAB>SQL" (each statement is one line).
declare -A SQL=()
while IFS=$'\t' read -r name text; do [ -z "$name" ] || SQL[$name]="$text"; done < <(docker run --rm \
  --name "$PFX-sql" --network none "$TAG" node -e \
  "import('/app/dist/sessionStore.js').then((m) => { for (const [k, v] of Object.entries(m.SESSION_SQL)) console.log(k + '\t' + v.replace(/\s+/g, ' ')); })")
check "the built module has the fifteen statements of the store (the three view-as ones of plan 1.4 package 8 among them)" \
  "$(printf '%s\n' "${!SQL[@]}" | LC_ALL=C sort | paste -sd, -)" "claimCheck,create,deleteByUser,deleteForPlainSignOut,deleteOne,load,lockUser,purgeExpired,readSignOutCutoff,recordCheck,touch,upsertSignOutCutoff,viewAsHeld,viewAsStart,viewAsStop"
# The configured issuer of these sessions, and another one (plan 1.4 package 4): every statement that reads or changes
# rows for use takes the issuer as its last parameter.
ISS='https://migtest.example.invalid/realms/a'
ISS2='https://migtest.example.invalid/realms/b'
# store <name> [EXECUTE arguments]: one statement of the store as bi_app (PREPARE of the module's SQL, then EXECUTE),
# in migtest_s. Prints the rows it returns and its command tag (UPDATE n, DELETE n, INSERT 0 n), not PREPARE's.
store() {
  docker exec -i -e PGAPPNAME="${APPNAME:-migtest-store}" "$DB" psql -X -v ON_ERROR_STOP=1 -U bi_app -d migtest_s -At \
    -c "PREPARE st AS ${SQL[$1]}" -c "EXECUTE st${2:+($2)}" 2>&1 | grep -vx PREPARE
}
# Made-up values. id <n>: a 32-byte id_hash; enc <n>: a made-up sealed value (version byte 1, 33 bytes).
id() { printf "decode('%s', 'hex')" "$(printf 'migtest-session-%s' "$1" | sha256sum | cut -c1-64)"; }
enc() { printf "decode('01%s', 'hex')" "$(printf 'migtest-sealed-%s' "$1" | sha256sum | cut -c1-64)"; }
enc_hex() { printf '\\x01%s' "$(printf 'migtest-sealed-%s' "$1" | sha256sum | cut -c1-64)"; }
# create <n> <user_sub> [auth_time expression]: the create statement with made-up values.
create() {
  store create "$(id "$1"), '$2', 'migtest-sid-$1', 'migtest-user-$1', 'Migtest $1', 'migtest-$1@example.invalid', '{\"roles\":[\"viewer\"]}', '$(printf 'c%.0s' $(seq 1 43))', $(enc "$1"), ${3:-now() - interval '5 minutes'}, '${4:-$ISS}'"
}
# state <n>: "state touch_due" of load, or "none" when it returns no row.
state() { store load "$(id "$1"), '${2:-$ISS}'" | awk -F'|' 'NF > 2 { print $(NF - 1), $NF; found = 1 } END { if (!found) print "none" }'; }
# checked_ago <n> <seconds>: as if the last check had been that long ago: validated_at and next_check_at both moved
# back by the same amount (rule 12 of plan 1.3), through SQL.
checked_ago() {
  sql migtest_s "update public.sessions set validated_at = now() - interval '$2 seconds', next_check_at = now() + interval '60 seconds' - interval '$2 seconds' where id_hash = $(id "$1")" >/dev/null
}

check "create: one row (INSERT 0 1)" "$(create 1 migtest-sub-a | tail -n 1)" "INSERT 0 1"
check "  ... returning expires_at and the cookie's Max-Age: whole seconds from now() to expires_at (auth_time 5 minutes ago)" \
  "$(create 1r migtest-sub-r | head -n 1 | awk -F'|' '{ print ($2 >= 35698 && $2 <= 35700) ? "ok" : "max_age " $2 }') $(sql migtest_s "select (expires_at - auth_time)::text from public.sessions where id_hash = $(id 1r)")" \
  "ok 10:00:00"
sql migtest_s "delete from public.sessions where id_hash = $(id 1r)" >/dev/null
check "load right after create: fresh, no touch due" "$(state 1)" "fresh f"
check "  ... the row holds next_check_at 60 s after validated_at, and expires_at 10 hours after auth_time (the earlier)" \
  "$(sql migtest_s "select (next_check_at - validated_at)::text || ' ' || (expires_at - auth_time)::text from public.sessions where id_hash = $(id 1)")" \
  "00:01:00 10:00:00"
check "claim while fresh: refused (UPDATE 0)" "$(store claimCheck "$(id 1), '$ISS'")" "UPDATE 0"
checked_ago 1 61
check "load 61 s after the last check: due" "$(state 1)" "due f"
checked_ago 1 69
check "load 69 s after the last check: due" "$(state 1)" "due f"
checked_ago 1 71
check "load 71 s after the last check: overdue" "$(state 1)" "overdue f"
check "claim while overdue: won, answering the sealed refresh token" "$(store claimCheck "$(id 1), '$ISS'" | paste -sd' ' -)" "$(enc_hex 1) UPDATE 1"
check "claim again at once: refused (the claim holds for 10 s)" "$(store claimCheck "$(id 1), '$ISS'")" "UPDATE 0"
check "  ... and the session is still overdue (never served before a check succeeds)" "$(state 1)" "overdue f"
check "record the check: UPDATE 1 (reporting that it ended no view-as context)" "$(store recordCheck "$(id 1), $(enc 1b), '{\"roles\":[\"admin\"]}', 'migtest-renamed', 'Migtest Renamed', 'renamed@example.invalid', '$ISS', true" | paste -sd' ' -)" "f UPDATE 1"
check "  ... load: fresh, with the new refresh_enc, claims and names" \
  "$(state 1) $(sql migtest_s "select encode(refresh_enc, 'hex') = '$(enc_hex 1b | cut -c3-)' and claims = '{\"roles\":[\"admin\"]}'::jsonb and username = 'migtest-renamed' and display_name = 'Migtest Renamed' and email = 'renamed@example.invalid' from public.sessions where id_hash = $(id 1)")" "fresh f t"
check "  ... and nobody can claim it" "$(store claimCheck "$(id 1), '$ISS'")" "UPDATE 0"
check "touch less than a minute after the last: nothing written (UPDATE 0)" "$(store touch "$(id 1), '$ISS'")" "UPDATE 0"
sql migtest_s "update public.sessions set last_seen_at = now() - interval '61 seconds' where id_hash = $(id 1)" >/dev/null
check "a minute later, load says a touch is due" "$(state 1)" "fresh t"
check "  ... touch writes once (UPDATE 1), then not again (UPDATE 0), and load no longer asks" \
  "$(store touch "$(id 1), '$ISS'") $(store touch "$(id 1), '$ISS'") $(state 1)" "UPDATE 1 UPDATE 0 fresh f"
create 1i migtest-sub-idle >/dev/null
sql migtest_s "update public.sessions set last_seen_at = now() - interval '29 minutes' where id_hash = $(id 1i)" >/dev/null
check "idle at 29 minutes: load is fresh with a touch due, and touch moves it forward" \
  "$(state 1i) $(store touch "$(id 1i), '$ISS'") $(state 1i)" "fresh t UPDATE 1 fresh f"
sql migtest_s "update public.sessions set last_seen_at = now() - interval '31 minutes' where id_hash in ($(id 1), $(id 1i))" >/dev/null
check "idle at 31 minutes: load is none; claim, record and touch all refuse the rows" \
  "$(state 1) $(state 1i) $(checked_ago 1 71; store claimCheck "$(id 1), '$ISS'") $(store recordCheck "$(id 1), $(enc 1c), '{}', 'u', '', '', '$ISS', false") $(store touch "$(id 1), '$ISS'")" \
  "none none UPDATE 0 UPDATE 0 UPDATE 0"
sql migtest_s "update public.sessions set last_seen_at = now(), expires_at = now() - interval '1 second' where id_hash = $(id 1)" >/dev/null
check "an expired row loads as none, and cannot be claimed, recorded or touched" \
  "$(state 1) $(checked_ago 1 71; store claimCheck "$(id 1), '$ISS'") $(store recordCheck "$(id 1), $(enc 1c), '{}', 'u', '', '', '$ISS', false") $(sql migtest_s "update public.sessions set last_seen_at = now() - interval '61 seconds' where id_hash = $(id 1)" >/dev/null; store touch "$(id 1), '$ISS'")" \
  "none UPDATE 0 UPDATE 0 UPDATE 0"
check "a session whose password was given 11 hours ago is created expired (least(now(), auth_time) + 10 hours): none" \
  "$(create 2 migtest-sub-a "now() - interval '11 hours'" | tail -n 1) $(state 2)" "INSERT 0 1 none"
create 3 migtest-sub-a "now() + interval '1 hour'" >/dev/null
check "an auth_time in the future: expires_at is 10 hours after now, not after auth_time" \
  "$(sql migtest_s "select (expires_at - created_at)::text from public.sessions where id_hash = $(id 3)")" "10:00:00"
check "the CHECK constraints refuse an id_hash that is not 32 bytes, and an empty user_sub" \
  "$(store create "decode('00', 'hex'), 's', null, 'u', '', '', '{}', 't', $(enc 4), now(), '$ISS'" | grep -c 'violates check constraint') $(create 5 '' | grep -c 'violates check constraint')" "1 1"
check "a second session with the same id_hash is refused (primary key)" \
  "$(create 3 migtest-sub-b | grep -c 'duplicate key value violates unique constraint')" 1

echo "Case S: two connections claim the same check at once; exactly one wins"
create 6 migtest-sub-c >/dev/null
checked_ago 6 65
check "the session is due" "$(state 6)" "due f"
# A third session holds the row (FOR UPDATE, in an open transaction), so both claims must wait for it together.
docker exec -d -e PGAPPNAME=migtest-row-holder "$DB" psql -X -U cubebi_admin -d migtest_s \
  -c "BEGIN" -c "SELECT 1 FROM public.sessions WHERE id_hash = $(id 6) FOR UPDATE" -c "SELECT pg_sleep(120)"
held=no
for _ in $(seq 1 50); do
  [ "$(sql migtest_s "select count(*) from pg_stat_activity where application_name = 'migtest-row-holder' and state = 'active' and query like '%pg_sleep%'")" = 1 ] && { held=yes; break; }
  sleep 0.2
done
check "a third session holds the row" "$held" yes
APPNAME=migtest-claim-1 store claimCheck "$(id 6), '$ISS'" >"$WORK/claim1.out" &
c1=$!
APPNAME=migtest-claim-2 store claimCheck "$(id 6), '$ISS'" >"$WORK/claim2.out" &
c2=$!
waiting=0
for _ in $(seq 1 100); do
  waiting="$(sql migtest_s "select count(*) from pg_stat_activity where application_name like 'migtest-claim-%' and wait_event_type = 'Lock'")"
  [ "$waiting" = 2 ] && break
  sleep 0.2
done
check "both claims wait for the row at the same moment (two sessions waiting on a lock in pg_stat_activity)" "$waiting" 2
sql migtest_s "select pg_terminate_backend(pid) from pg_stat_activity where application_name = 'migtest-row-holder'" >/dev/null
wait "$c1" || true
wait "$c2" || true
check "exactly one claim won (UPDATE 1, with the sealed refresh token) and the other lost (UPDATE 0)" \
  "$(cat "$WORK/claim1.out" "$WORK/claim2.out" | LC_ALL=C sort | paste -sd' ' -)" "UPDATE 0 UPDATE 1 $(enc_hex 6)"
check "  ... and the row's claim holds: a third claim is refused" "$(store claimCheck "$(id 6), '$ISS'")" "UPDATE 0"

echo "Case S: the advisory lock of a user's sign-ins (lockUser, plan 1.3 package 2 step 6)"
# A transaction that holds the lock of migtest-sub-x (the module's statement, then a long sleep), as a callback that
# creates a session does while it holds it.
docker exec -d -e PGAPPNAME=migtest-lock-holder "$DB" psql -X -U bi_app -d migtest_s -c "BEGIN" \
  -c "PREPARE lk AS ${SQL[lockUser]}" -c "EXECUTE lk('migtest-sub-x')" -c "SELECT pg_sleep(120)"
held=no
for _ in $(seq 1 50); do
  [ "$(sql migtest_s "select count(*) from pg_stat_activity where application_name = 'migtest-lock-holder' and state = 'active' and query like '%pg_sleep%'")" = 1 ] && { held=yes; break; }
  sleep 0.2
done
check "a transaction holds the lock of migtest-sub-x" "$held" yes
APPNAME=migtest-lock-same store lockUser "'migtest-sub-x'" >"$WORK/lock-same.out" &
ls_pid=$!
waiting=0
for _ in $(seq 1 100); do
  waiting="$(sql migtest_s "select count(*) from pg_stat_activity where application_name = 'migtest-lock-same' and wait_event_type = 'Lock' and wait_event = 'advisory'")"
  [ "$waiting" = 1 ] && break
  sleep 0.2
done
check "  ... a second one for the same sub waits for it (an advisory lock wait in pg_stat_activity)" "$waiting" 1
check "  ... one for another sub does not wait (done within 10 s, no error)" \
  "$(timeout 10 docker exec -i "$DB" psql -X -v ON_ERROR_STOP=1 -U bi_app -d migtest_s -At -c "PREPARE lk AS ${SQL[lockUser]}" \
      -c "EXECUTE lk('migtest-sub-y')" >/dev/null 2>&1; echo "exit $?")" "exit 0"
check "  ... and the one for the same sub is still waiting" "$(kill -0 "$ls_pid" 2>/dev/null && echo waiting)" waiting
sql migtest_s "select pg_terminate_backend(pid) from pg_stat_activity where application_name = 'migtest-lock-holder'" >/dev/null
ls_rc=0; wait "$ls_pid" || ls_rc=$?
check "  ... and goes on once the first transaction has ended (no error)" "$ls_rc $(grep -c ERROR "$WORK/lock-same.out" || true)" "0 0"

echo "Case S: the sign-out-everywhere cut-off, and its race with a callback"
check "no cut-off yet: readSignOutCutoff returns no row" "$(store readSignOutCutoff "'migtest-sub-race'")" ""
check "upsertSignOutCutoff inserts one row" "$(store upsertSignOutCutoff "'migtest-sub-race'")" "INSERT 0 1"
check "readSignOutCutoff returns its whole-second timestamp" \
  "$(store readSignOutCutoff "'migtest-sub-race'" | awk 'NF == 1 { print ($1 ~ /^[0-9]+$/) ? "whole seconds" : "bad"; found = 1 } END { if (!found) print "none" }')" \
  "whole seconds"
store upsertSignOutCutoff "'migtest-sub-race'" >/dev/null
check "a second upsert keeps one row for the user" \
  "$(sql migtest_s "select count(*) from public.signed_out_everywhere where user_sub = 'migtest-sub-race'")" 1
sql migtest_s "delete from public.signed_out_everywhere" >/dev/null

# Both transactions wait behind a third session holding the user's lock. Sign-out wins first; the callback then reads
# the committed cut-off under that lock and must not insert its older auth_time.
docker exec -d -e PGAPPNAME=migtest-race-holder "$DB" psql -X -U bi_app -d migtest_s -c "BEGIN" \
  -c "PREPARE lk AS ${SQL[lockUser]}" -c "EXECUTE lk('migtest-sub-race')" -c "SELECT pg_sleep(120)"
held=no
for _ in $(seq 1 50); do
  [ "$(sql migtest_s "select count(*) from pg_stat_activity where application_name = 'migtest-race-holder' and state = 'active' and query like '%pg_sleep%'")" = 1 ] && { held=yes; break; }
  sleep 0.2
done
check "a third transaction holds the callback/sign-out user's advisory lock" "$held" yes
cat >"$WORK/signout-race.sql" <<SQL
BEGIN;
PREPARE lk AS ${SQL[lockUser]};
EXECUTE lk('migtest-sub-race');
PREPARE up AS ${SQL[upsertSignOutCutoff]};
EXECUTE up('migtest-sub-race');
PREPARE del AS ${SQL[deleteByUser]};
EXECUTE del('migtest-sub-race', '$ISS');
COMMIT;
SQL
cat >"$WORK/callback-race.sql" <<SQL
BEGIN;
PREPARE lk AS ${SQL[lockUser]};
EXECUTE lk('migtest-sub-race');
PREPARE cutoff AS ${SQL[readSignOutCutoff]};
EXECUTE cutoff('migtest-sub-race');
SELECT NOT EXISTS (SELECT 1 FROM public.signed_out_everywhere
  WHERE user_sub = 'migtest-sub-race'
    AND floor(extract(epoch from at)) >= floor(extract(epoch from now() - interval '5 minutes'))) AS allowed \\gset
\\if :allowed
PREPARE ins AS ${SQL[create]};
EXECUTE ins($(id 20), 'migtest-sub-race', 'migtest-sid-20', 'migtest-user-20', 'Migtest 20', 'migtest-20@example.invalid', '{}', 't', $(enc 20), now() - interval '5 minutes', '$ISS');
\\endif
COMMIT;
SQL
docker exec -i -e PGAPPNAME=migtest-race-signout "$DB" psql -X -v ON_ERROR_STOP=1 -U bi_app -d migtest_s -At \
  <"$WORK/signout-race.sql" >"$WORK/signout-race.out" 2>&1 &
signout_pid=$!
sleep 0.5
docker exec -i -e PGAPPNAME=migtest-race-callback "$DB" psql -X -v ON_ERROR_STOP=1 -U bi_app -d migtest_s -At \
  <"$WORK/callback-race.sql" >"$WORK/callback-race.out" 2>&1 &
callback_pid=$!
waiting=0
for _ in $(seq 1 100); do
  waiting="$(sql migtest_s "select count(*) from pg_stat_activity where application_name in ('migtest-race-signout', 'migtest-race-callback') and wait_event_type = 'Lock' and wait_event = 'advisory'")"
  [ "$waiting" = 2 ] && break
  sleep 0.2
done
check "sign-out and callback wait together on that advisory lock" "$waiting" 2
sql migtest_s "select pg_terminate_backend(pid) from pg_stat_activity where application_name = 'migtest-race-holder'" >/dev/null
signout_rc=0; callback_rc=0; wait "$signout_pid" || signout_rc=$?; wait "$callback_pid" || callback_rc=$?
check "both transactions finish without an error" "$signout_rc $callback_rc" "0 0"
check "no session whose auth_time is before the cut-off remains after the race" \
  "$(sql migtest_s "select count(*) from public.sessions s where s.user_sub = 'migtest-sub-race' and floor(extract(epoch from s.auth_time)) <= (select floor(extract(epoch from at)) from public.signed_out_everywhere o where o.user_sub = s.user_sub)")" 0
check "the callback output contains no INSERT (the cut-off refused it)" "$(grep -c 'INSERT 0' "$WORK/callback-race.out" || true)" 0

echo "Case S: plain sign-out deletes current and same-sid pre-cut-off replacements, never other browsers"
# Rows 1, 1i, 2, 3 and 6 of the cases above are still in the table (another user each), so every read here is limited to
# the two users of this case.
for n in 21 22 23 24; do create "$n" migtest-sub-plain >/dev/null; done
create 25 migtest-sub-plain "now() + interval '1 hour'" >/dev/null
create 26 migtest-sub-plain-other >/dev/null
sql migtest_s "update public.sessions set idp_sid = 'migtest-sid-shared' where id_hash in ($(id 21), $(id 22), $(id 25), $(id 26))" >/dev/null
sql migtest_s "update public.sessions set idp_sid = null where id_hash = $(id 24)" >/dev/null
store upsertSignOutCutoff "'migtest-sub-plain'" >/dev/null
check "current A and same-sid B go (DELETE 2); a different sid, a null sid, a same-sid row after the cut-off and another user's same-sid row stay" \
  "$(store deleteForPlainSignOut "$(id 21), 'migtest-sub-plain', 'migtest-sid-shared', '$ISS'" | tail -n 1) $(sql migtest_s "select string_agg(encode(id_hash, 'hex'), ',' order by encode(id_hash, 'hex')) from public.sessions where user_sub in ('migtest-sub-plain', 'migtest-sub-plain-other')")" \
  "DELETE 2 $(for n in 23 24 25 26; do printf 'migtest-session-%s' "$n" | sha256sum | cut -c1-64; done | LC_ALL=C sort | paste -sd, -)"
check "  ... with a null sid only the current row goes (DELETE 1)" \
  "$(store deleteForPlainSignOut "$(id 24), 'migtest-sub-plain', null, '$ISS'" | tail -n 1) $(sql migtest_s "select count(*) from public.sessions where user_sub = 'migtest-sub-plain'")" \
  "DELETE 1 2"

echo "Case S: delete one, delete a user's sessions, purge expired and idle rows"
check "delete one: DELETE 1 (returning its person, and no context), then DELETE 0" "$(store deleteOne "$(id 6)" | paste -sd' ' -) $(store deleteOne "$(id 6)")" "migtest-sub-c|migtest-user-6|f DELETE 1 DELETE 0"
check "  ... and a check recorded for it afterwards finds no row (UPDATE 0)" "$(store recordCheck "$(id 6), $(enc 6), '{}', 'u', '', '', '$ISS', false")" "UPDATE 0"
sql migtest_s "delete from public.sessions" >/dev/null
for n in 7 8; do create "$n" migtest-sub-d >/dev/null; done
create 9 migtest-sub-e >/dev/null
check "delete a user's sessions: both of that user (DELETE 2), the other user's stays" \
  "$(store deleteByUser "'migtest-sub-d', '$ISS'" | tail -n 1) $(sql migtest_s "select string_agg(user_sub, ',') from public.sessions")" "DELETE 2 migtest-sub-e"
for n in 10 11 12 13; do create "$n" migtest-sub-f >/dev/null; done
sql migtest_s "update public.sessions set expires_at = now() - interval '1 second' where id_hash = $(id 10)" >/dev/null
sql migtest_s "update public.sessions set expires_at = now() - interval '1 hour' where id_hash = $(id 11)" >/dev/null
sql migtest_s "update public.sessions set expires_at = now() + interval '30 seconds' where id_hash = $(id 12)" >/dev/null
sql migtest_s "update public.sessions set last_seen_at = now() - interval '31 minutes' where id_hash = $(id 13)" >/dev/null
check "purge: only the two expired rows and one idle row go (DELETE 3)" "$(store purgeExpired | tail -n 1)" "DELETE 3"
check "  ... the unexpired ones stay, the one expiring in 30 seconds among them" \
  "$(sql migtest_s "select string_agg(encode(id_hash, 'hex'), ',' order by encode(id_hash, 'hex')) from public.sessions")" \
  "$(for n in 9 12; do printf 'migtest-session-%s' "$n" | sha256sum | cut -c1-64; done | LC_ALL=C sort | paste -sd, -)"
check "  ... and a second purge finds nothing (DELETE 0)" "$(store purgeExpired)" "DELETE 0"

echo "Case S: the view-as statements (plan 1.4 package 8, ADR 0036)"
sql migtest_s "delete from public.sessions" >/dev/null
CTX="'{\"role\":\"viewer\",\"groups\":[\"finance\"],\"country\":null}'"
create 40 migtest-sub-va >/dev/null
check "start: UPDATE 1 on a row without a context, then UPDATE 0 (one change only); held then reads t" \
  "$(store viewAsStart "$(id 40), $CTX, '$ISS'") $(store viewAsStart "$(id 40), $CTX, '$ISS'") $(store viewAsHeld "$(id 40), '$ISS'")" "UPDATE 1 UPDATE 0 t"
check "  ... the stored value is the object given" \
  "$(sql migtest_s "select view_as = $CTX::jsonb from public.sessions where id_hash = $(id 40)")" t
check "  ... a start or a stop under another issuer changes nothing (UPDATE 0), and held under it finds no row" \
  "$(store viewAsStop "$(id 40), '$ISS2'") $(store viewAsHeld "$(id 40), '$ISS2'" | grep -c .)" "UPDATE 0 0"
check "  ... a start with a value that is not a JSON object is refused by the column's check" \
  "$(create 44 migtest-sub-va >/dev/null; store viewAsStart "$(id 44), '[]', '$ISS'" | grep -c 'violates check constraint "sessions_view_as_check"')" 1
check "stop: UPDATE 1 on a row with a context, then UPDATE 0; held then reads f" \
  "$(store viewAsStop "$(id 40), '$ISS'") $(store viewAsStop "$(id 40), '$ISS'") $(store viewAsHeld "$(id 40), '$ISS'")" "UPDATE 1 UPDATE 0 f"
sql migtest_s "update public.sessions set last_seen_at = now() - interval '31 minutes' where id_hash = $(id 44)" >/dev/null
check "  ... an idle row: start, stop and held find no row in use" \
  "$(store viewAsStart "$(id 44), $CTX, '$ISS'") $(store viewAsStop "$(id 44), '$ISS'") $(store viewAsHeld "$(id 44), '$ISS'" | grep -c .)" "UPDATE 0 UPDATE 0 0"
store viewAsStart "$(id 40), $CTX, '$ISS'" >/dev/null
check "recordCheck of an admin (true) keeps the context and reports none ended (f)" \
  "$(store recordCheck "$(id 40), $(enc 40b), '{}', 'u', '', '', '$ISS', true" | paste -sd' ' -) $(sql migtest_s "select view_as is not null from public.sessions where id_hash = $(id 40)")" "f UPDATE 1 t"
check "recordCheck of a non-admin (false) clears it and reports it ended (t); a second one reports none (f)" \
  "$(store recordCheck "$(id 40), $(enc 40c), '{}', 'u', '', '', '$ISS', false" | paste -sd' ' -) $(sql migtest_s "select view_as is null from public.sessions where id_hash = $(id 40)") $(store recordCheck "$(id 40), $(enc 40d), '{}', 'u', '', '', '$ISS', false" | paste -sd' ' -)" \
  "t UPDATE 1 t f UPDATE 1"
create 45 migtest-sub-va >/dev/null
check "recordCheck of a non-admin without a context reports none ended (f)" \
  "$(store recordCheck "$(id 45), $(enc 45b), '{}', 'u', '', '', '$ISS', false" | paste -sd' ' -)" "f UPDATE 1"
# A start that commits while the check waits for the row's lock: the check sees it and reports that it ended it.
docker exec -d -e PGAPPNAME=migtest-va-holder "$DB" psql -X -U bi_app -d migtest_s -c "BEGIN" \
  -c "PREPARE st AS ${SQL[viewAsStart]}" -c "EXECUTE st($(id 45), $CTX, '$ISS')" -c "SELECT pg_sleep(5)" -c "COMMIT"
held=no
for _ in $(seq 1 50); do
  [ "$(sql migtest_s "select count(*) from pg_stat_activity where application_name = 'migtest-va-holder' and state = 'active' and query like '%pg_sleep%'")" = 1 ] && { held=yes; break; }
  sleep 0.1
done
APPNAME=migtest-va-check store recordCheck "$(id 45), $(enc 45c), '{}', 'u', '', '', '$ISS', false" >"$WORK/va-check.out" 2>&1 &
va_pid=$!
waiting=0
for _ in $(seq 1 100); do
  waiting="$(sql migtest_s "select count(*) from pg_stat_activity where application_name = 'migtest-va-check' and wait_event_type = 'Lock'")"
  [ "$waiting" = 1 ] && break
  sleep 0.1
done
va_rc=0; wait "$va_pid" || va_rc=$?
check "a start held uncommitted, a check waiting for the row's lock meanwhile; after the start commits the check reports the context it ended (t) and clears it" \
  "$held $waiting $va_rc $(paste -sd' ' "$WORK/va-check.out") $(sql migtest_s "select view_as is null from public.sessions where id_hash = $(id 45)")" "yes 1 0 t UPDATE 1 t"
sql migtest_s "delete from public.sessions" >/dev/null
for n in 41 43; do create "$n" migtest-sub-vp >/dev/null; store viewAsStart "$(id "$n"), $CTX, '$ISS'" >/dev/null; done
create 42 migtest-sub-vp >/dev/null
sql migtest_s "update public.sessions set expires_at = now() - interval '1 second' where id_hash in ($(id 41), $(id 42))" >/dev/null
check "purge against rows with and without a context: the two expired go (DELETE 2), each returning its person and whether it held one" \
  "$(store purgeExpired | LC_ALL=C sort | paste -sd' ' -)" "DELETE 2 migtest-sub-vp|migtest-user-41|t migtest-sub-vp|migtest-user-42|f"
check "  ... the unexpired row with a context stays" \
  "$(sql migtest_s "select string_agg(username || ' ' || (view_as is not null), ',') from public.sessions")" "migtest-user-43 true"
check "deleteOne of a row with a context returns t" "$(store deleteOne "$(id 43)" | paste -sd' ' -)" "migtest-sub-vp|migtest-user-43|t DELETE 1"
create 46 migtest-sub-vd >/dev/null; store viewAsStart "$(id 46), $CTX, '$ISS'" >/dev/null; create 47 migtest-sub-vd >/dev/null
check "deleteByUser returns each row's person and whether it held a context" \
  "$(store deleteByUser "'migtest-sub-vd', '$ISS'" | cut -d'|' -f3- | LC_ALL=C sort | paste -sd' ' -)" "DELETE 2 migtest-sub-vd|migtest-user-46|t migtest-sub-vd|migtest-user-47|f"
create 48 migtest-sub-vs >/dev/null; store viewAsStart "$(id 48), $CTX, '$ISS'" >/dev/null
check "deleteForPlainSignOut returns the row's person and whether it held a context" \
  "$(store deleteForPlainSignOut "$(id 48), 'migtest-sub-vs', null, '$ISS'" | cut -d'|' -f3- | paste -sd' ' -)" "migtest-sub-vs|migtest-user-48|t DELETE 1"
sql migtest_s "delete from public.sessions" >/dev/null

echo "Case S: sessions of two issuers (plan 1.4 package 4): a statement under one issuer reads and changes only its rows"
sql migtest_s "delete from public.sessions" >/dev/null
sql migtest_s "delete from public.signed_out_everywhere" >/dev/null
hex_of() { printf '\\x%s' "$(printf 'migtest-session-%s' "$1" | sha256sum | cut -c1-64)"; }
create 30 migtest-sub-two "" "$ISS" >/dev/null
create 31 migtest-sub-two "" "$ISS2" >/dev/null
check "the row of each issuer loads under its own issuer only (a load under the other finds no session)" \
  "$(state 30 "$ISS") / $(state 30 "$ISS2") / $(state 31 "$ISS2") / $(state 31 "$ISS")" "fresh f / none / fresh f / none"
checked_ago 30 71; checked_ago 31 71
check "claimCheck under one issuer: the other issuer's row is not claimed (UPDATE 0, no token) and its next_check_at is unchanged" \
  "$(store claimCheck "$(id 31), '$ISS'") $(sql migtest_s "select next_check_at <= now() from public.sessions where id_hash = $(id 31)")" "UPDATE 0 t"
check "  ... its own row is (the token, UPDATE 1), and the other row is still claimable under its own issuer" \
  "$(store claimCheck "$(id 30), '$ISS'" | paste -sd' ' -) / $(store claimCheck "$(id 31), '$ISS2'" | paste -sd' ' -)" \
  "$(enc_hex 30) UPDATE 1 / $(enc_hex 31) UPDATE 1"
check "recordCheck and touch under one issuer change no row of the other" \
  "$(store recordCheck "$(id 31), $(enc 31b), '{}', 'u', '', '', '$ISS', false") $(sql migtest_s "update public.sessions set last_seen_at = now() - interval '61 seconds' where id_hash = $(id 31)" >/dev/null; store touch "$(id 31), '$ISS'")" \
  "UPDATE 0 UPDATE 0"
sql migtest_s "delete from public.sessions" >/dev/null
create 32 migtest-sub-two "" "$ISS" >/dev/null
create 33 migtest-sub-two "" "$ISS2" >/dev/null
sql migtest_s "update public.sessions set idp_sid = 'migtest-sid-two' where id_hash in ($(id 32), $(id 33))" >/dev/null
store upsertSignOutCutoff "'migtest-sub-two'" >/dev/null
out="$(store deleteForPlainSignOut "$(id 33), 'migtest-sub-two', 'migtest-sid-two', '$ISS'")"
check "deleteForPlainSignOut under one issuer, given the other issuer's row as the current one: returns and deletes only its own issuer's same-sid row" \
  "$(printf '%s\n' "$out" | head -n 1 | cut -d'|' -f1) $(printf '%s\n' "$out" | tail -n 1) $(sql migtest_s "select string_agg(issuer, ',') from public.sessions where user_sub = 'migtest-sub-two'")" \
  "$(hex_of 32) DELETE 1 $ISS2"
sql migtest_s "delete from public.sessions" >/dev/null
sql migtest_s "delete from public.signed_out_everywhere" >/dev/null
create 34 migtest-sub-two "" "$ISS" >/dev/null
create 35 migtest-sub-two "" "$ISS2" >/dev/null
out="$(store deleteByUser "'migtest-sub-two', '$ISS'")"
check "deleteByUser under one issuer: returns and deletes only that issuer's row of the user; the other issuer's stays" \
  "$(printf '%s\n' "$out" | head -n 1 | cut -d'|' -f1) $(printf '%s\n' "$out" | tail -n 1) $(sql migtest_s "select string_agg(encode(id_hash, 'hex') || ' ' || issuer, ',') from public.sessions where user_sub = 'migtest-sub-two'")" \
  "$(hex_of 34) DELETE 1 $(hex_of 35 | cut -c3-) $ISS2"
check "a session cannot be created without an issuer through the statement (NULL refused)" \
  "$(store create "$(id 36), 's', null, 'u', '', '', '{}', 't', $(enc 36), now(), null" | grep -c 'null value in column "issuer"')" 1
sql migtest_s "delete from public.sessions" >/dev/null

echo "Case T: the audit log (0004_audit_log.sql, plan 1.7 package 1)"
# migtest_s is at 0004 (case S). The expected values are written here, as in scripts/verify.sh, not read from the file.
check "audit_log has exactly the columns of plan 1.7 step 1 (name, type, NOT NULL, default, identity)" \
  "$(sql migtest_s "select string_agg(a.attname || ' ' || format_type(a.atttypid, a.atttypmod) || case when a.attnotnull then ' not null' else ' null' end || coalesce(' default ' || pg_get_expr(d.adbin, d.adrelid), '') || case a.attidentity when 'a' then ' identity always' when 'd' then ' identity by default' else '' end, ',' order by a.attnum) from pg_attribute a left join pg_attrdef d on d.adrelid = a.attrelid and d.adnum = a.attnum where a.attrelid = 'public.audit_log'::regclass and a.attnum > 0 and not a.attisdropped")" \
  "id bigint not null identity always,at timestamp with time zone not null default now(),actor_sub text not null,actor_name text not null,action text not null,outcome text not null,object_type text null,object_id text null,detail jsonb not null default '{}'::jsonb"
check "its CHECK constraints are exactly action, outcome and object_type" \
  "$(sql migtest_s "select string_agg(conname, ',' order by conname) from pg_constraint where conrelid = 'public.audit_log'::regclass and contype = 'c'")" \
  "audit_log_action_check,audit_log_object_type_check,audit_log_outcome_check"
check "its indexes: the primary key, at, and (actor_sub, at)" \
  "$(sql migtest_s "select string_agg(indexname || ' ' || regexp_replace(indexdef, '^.* USING ', ''), ',' order by indexname) from pg_indexes where schemaname = 'public' and tablename = 'audit_log'")" \
  "audit_log_actor_sub_at_idx btree (actor_sub, at),audit_log_at_idx btree (at),audit_log_pkey btree (id)"
check "the trigger: enabled, BEFORE, per statement, UPDATE, DELETE and TRUNCATE only, no column list, no WHEN, the function public.audit_log_append_only()" \
  "$(sql migtest_s "select string_agg(t.tgname || ' ' || t.tgenabled::text || ' ' || t.tgtype || ' [' || t.tgattr::text || '] ' || (t.tgqual is null) || ' ' || n.nspname || '.' || p.proname || '(' || pg_get_function_identity_arguments(p.oid) || ') ' || l.lanname || ' ' || p.prorettype::regtype, ',') from pg_trigger t join pg_proc p on p.oid = t.tgfoid join pg_namespace n on n.oid = p.pronamespace join pg_language l on l.oid = p.prolang where t.tgrelid = 'public.audit_log'::regclass and not t.tgisinternal")" \
  "audit_log_append_only O 58 [] true public.audit_log_append_only() plpgsql trigger"
# The writer's one statement, from the built module (the statement the platform runs), as bi_app with made-up values.
AUDIT_INSERT="$(docker run --rm --name "$PFX-sql-audit" --network none "$TAG" node -e \
  "import('/app/dist/audit.js').then((m) => { const v = Object.values(m.AUDIT_SQL); if (v.length !== 1) process.exit(1); console.log(v[0]); })")"
check "the built module's audit statements: one, an INSERT into public.audit_log" \
  "$(case "$AUDIT_INSERT" in "INSERT INTO public.audit_log ("*) echo insert ;; *) echo "other" ;; esac)" insert
audit_insert() { # audit_insert <EXECUTE arguments>: the writer's statement as bi_app; prints its command tag or the error
  docker exec -i "$DB" psql -X -v ON_ERROR_STOP=1 -U bi_app -d migtest_s -At \
    -c "PREPARE ai AS $AUDIT_INSERT" -c "EXECUTE ai($1)" 2>&1 | grep -vx PREPARE
}
check "the writer's statement inserts a record as bi_app (INSERT 0 1)" \
  "$(audit_insert "'migtest-sub', 'migtest-user', 'chart.delete', 'ok', 'chart', '7', '{\"cascaded_items\":2}'")" "INSERT 0 1"
check "  ... and a sign-in record without an object (INSERT 0 1)" \
  "$(audit_insert "'migtest-sub', '', 'sign-in', 'ok', null, null, '{}'")" "INSERT 0 1"
check "the CHECKs refuse an action, an outcome and an object type outside their lists" \
  "$(audit_insert "'s', 'u', 'token.create', 'ok', null, null, '{}'" | grep -c 'violates check constraint "audit_log_action_check"') $(audit_insert "'s', 'u', 'sign-in', 'maybe', null, null, '{}'" | grep -c 'violates check constraint "audit_log_outcome_check"') $(audit_insert "'s', 'u', 'refused', 'refused', 'session', 'x', '{}'" | grep -c 'violates check constraint "audit_log_object_type_check"')" \
  "1 1 1"
check "  ... id and at are the table's own (identity always, now())" \
  "$(sql migtest_s "select count(*) filter (where id is not null and at <= now()) || '/' || count(*) from public.audit_log")" "2/2"
AUDIT_BEFORE="$(sql migtest_s "select md5(string_agg(t::text, '|' order by id)) from public.audit_log t")"
for stmt in "UPDATE public.audit_log SET actor_name = 'changed'" "UPDATE public.audit_log SET actor_name = actor_name WHERE false" \
  "DELETE FROM public.audit_log" "DELETE FROM public.audit_log WHERE false" "TRUNCATE public.audit_log"; do
  out="$(docker exec -i "$DB" psql -X -v ON_ERROR_STOP=1 -U bi_app -d migtest_s -At -c "$stmt" 2>&1)" || true
  check "as bi_app, the table's owner: $stmt fails with the trigger's text" \
    "$(printf '%s\n' "$out" | grep -c '^ERROR:  audit_log is append-only$')" 1
done
check "  ... and the rows are unchanged" "$(sql migtest_s "select md5(string_agg(t::text, '|' order by id)) from public.audit_log t")" "$AUDIT_BEFORE"
newdb migtest_t
runner migtest_t "$M123S" t1
sql migtest_t "insert into public.audit_log (actor_sub, actor_name, action, outcome) values ('s', 'u', 'sign-in', 'ok')" >/dev/null
check "the trigger does not stop the runbook's schema moves: ALTER SCHEMA public RENAME, then DROP SCHEMA ... CASCADE" \
  "$(docker exec -i "$DB" psql -X -v ON_ERROR_STOP=1 -U cubebi_admin -d migtest_t -At -c "ALTER SCHEMA public RENAME TO migtest_saved" \
       -c "CREATE SCHEMA public AUTHORIZATION pg_database_owner" -c "DROP SCHEMA migtest_saved CASCADE" 2>/dev/null | paste -sd' ' -) $(sql migtest_t "select count(*) from pg_class where relname = 'audit_log'")" \
  "ALTER SCHEMA CREATE SCHEMA DROP SCHEMA 0"
newdb migtest_u
runner migtest_u "$M123S" u1
check "  ... nor a DROP TABLE of audit_log (as bi_app)" \
  "$(docker exec -i "$DB" psql -X -v ON_ERROR_STOP=1 -U bi_app -d migtest_u -At -c "DROP TABLE public.audit_log" -c "DROP FUNCTION public.audit_log_append_only()" 2>&1 | paste -sd' ' -)" \
  "DROP TABLE DROP FUNCTION"

echo "Case R: 0007_reports.sql on a bi_app at 0006 that holds charts, tiles and chart.* audit rows"
M1234567="$(migdir m1234567 "$ROOT"/platform/migrations/000[1-7]_*.sql)"
SUM7="$(sha256sum "$ROOT/platform/migrations/0007_reports.sql" | cut -c1-64)"
newdb migtest_r
runner migtest_r "$M123456S" r1
app_sql migtest_r "insert into public.charts (name, description, query, viz) select 'migtest-' || n, 'd' || n, jsonb_build_object('measures', jsonb_build_array('sales.m' || n)), '{\"type\":\"bar\"}' from generate_series(1, 3) n;
  insert into public.dashboards (name) values ('migtest-dashboard');
  insert into public.dashboard_items (dashboard_id, chart_id, position, width) select d.id, c.id, c.id, 1 + c.id % 2 from public.dashboards d, public.charts c;
  delete from public.charts where id = (select max(id) from public.charts);
  insert into public.audit_log (actor_sub, actor_name, action, outcome, object_type, object_id) select 'migtest-sub', 'u', a, 'ok', 'chart', '1' from unnest(array['chart.create', 'chart.update', 'chart.delete']) a" >/dev/null
DELETED_ID="$(sql migtest_r "select last_value from public.charts_id_seq")"
CONTENT_0006="$(content_hash migtest_r)"
AUDIT_0006="$(sql migtest_r "select count(*) || ' ' || md5(string_agg(t::text, '|' order by id)) from public.audit_log t")"
check "before: two charts and two tiles are left, the deleted chart had the highest id, and three chart.* records" \
  "$(sql migtest_r "select (select count(*) from public.charts) || ' ' || (select count(*) from public.dashboard_items) || ' ' || (select max(id) < $DELETED_ID from public.charts) || ' ' || (select count(*) from public.audit_log)")" "2 2 true 3"
runner migtest_r "$M1234567" r2
check "the runner applies 0007_reports.sql (and only it) and exits 0" \
  "$RC $(case "$OUT" in *"at version 0006; applying 0007_reports.sql"*"applied 0007_reports.sql"*) echo yes ;; *) echo no ;; esac)" "0 yes"
check "schema_migrations holds 0007 with the checksum of the file's bytes" \
  "$(sql migtest_r "select version || ' ' || name || ' ' || checksum from schema_migrations where version = '0007'")" "0007 reports $SUM7"
check "the saved content is the same, with query_kind json, no owner and version 1 (the hash of every column)" "$(content_hash migtest_r)" "$CONTENT_0006"
check "the audit rows are kept as they were" \
  "$(sql migtest_r "select count(*) || ' ' || md5(string_agg(t::text, '|' order by id)) from public.audit_log t")" "$AUDIT_0006"
check "the tables and sequences: reports in place of charts, every one owned by bi_app" "$(owners migtest_r)" \
  "schema public pg_database_owner,sequence audit_log_id_seq bi_app,sequence dashboard_items_id_seq bi_app,sequence dashboards_id_seq bi_app,sequence query_log_id_seq bi_app,sequence reports_id_seq bi_app,table audit_log bi_app,table dashboard_items bi_app,table dashboards bi_app,table query_log bi_app,table reports bi_app,table schema_migrations bi_app,table sessions bi_app,table signed_out_everywhere bi_app"
check "the indexes and constraints: the new names, none of a chart, and the foreign key still cascades" \
  "$(sql migtest_r "select string_agg(conname || ' ' || contype::text || ' ' || confdeltype::text, ',' order by conname) from pg_constraint where conrelid = 'public.reports'::regclass and contype <> 'n' or conname = 'dashboard_items_report_id_fkey'") $(sql migtest_r "select count(*) from pg_class where relname like '%chart%'") $(sql migtest_r "select count(*) from pg_constraint where conname like '%chart%'")" \
  "dashboard_items_report_id_fkey f c,reports_pkey p  ,reports_query_kind_check c   0 0"
check "the next report's id is above the deleted chart's: the sequence was not restarted" \
  "$(app_sql migtest_r "insert into public.reports (name, query) values ('migtest-next', '{}') returning id > $DELETED_ID" | head -n 1)" t
r_try() { # r_try <statement>: as bi_app; prints INSERT 0 1, or the name of the check it violates
  docker exec -i "$DB" psql -X -v ON_ERROR_STOP=1 -U bi_app -d migtest_r -At -c "$1" 2>&1 |
    sed -n 's/.*violates check constraint "\([a-z_]*\)".*/\1/p; /^INSERT/p'
}
r_audit() { r_try "insert into public.audit_log (actor_sub, actor_name, action, outcome, object_type, object_id) values ('migtest-sub', 'u', '$1', 'ok', '$2', '1')"; }
check "the audit checks accept report.create, report.update, report.delete with the type report, and still chart.create with chart" \
  "$(r_audit report.create report) / $(r_audit report.update report) / $(r_audit report.delete report) / $(r_audit chart.create chart)" \
  "INSERT 0 1 / INSERT 0 1 / INSERT 0 1 / INSERT 0 1"
check "  ... and refuse an unknown action and an unknown object type" \
  "$(r_audit report.read report) / $(r_audit report.create folder)" "audit_log_action_check / audit_log_object_type_check"
check "  ... the append-only trigger is still there and enabled" \
  "$(sql migtest_r "select tgenabled from pg_trigger where tgrelid = 'public.audit_log'::regclass and tgname = 'audit_log_append_only'")" O
check "query_kind takes sql and refuses anything but json and sql" \
  "$(r_try "insert into public.reports (name, query, query_kind) values ('migtest-sql', '{\"sql\":\"SELECT 1\"}', 'sql')") / $(r_try "insert into public.reports (name, query, query_kind) values ('migtest-x', '{}', 'SQL')")" \
  "INSERT 0 1 / reports_query_kind_check"
runner migtest_r "$M1234567" r3
check "a second run finds nothing to apply" "$RC $(case "$OUT" in *"nothing to apply"*) echo yes ;; *) echo no ;; esac)" "0 yes"

echo "Case F: 0008_folders.sql on a bi_app at 0007 that holds reports, dashboards, tiles and audit rows"
M12345678="$(migdir m12345678 "$ROOT"/platform/migrations/000[1-8]_*.sql)"
SUM8="$(sha256sum "$ROOT/platform/migrations/0008_folders.sql" | cut -c1-64)"
newdb migtest_f
runner migtest_f "$M1234567" f1
app_sql migtest_f "insert into public.reports (name, description, query, query_kind, owner_sub, version) values ('migtest-1', 'd', '{\"measures\":[\"sales.m\"]}', 'json', null, 1), ('migtest-2', '', '{\"sql\":\"SELECT 1\"}', 'sql', 'migtest-sub', 4);
  insert into public.dashboards (name, date_range) values ('migtest-dashboard', 'last 24 months'), ('migtest-empty', null);
  insert into public.dashboard_items (dashboard_id, report_id, position, width) select d.id, r.id, r.id, 1 from (select min(id) id from public.dashboards) d, public.reports r;
  insert into public.audit_log (actor_sub, actor_name, action, outcome, object_type, object_id) select 'migtest-sub', 'u', t || '.' || v, 'ok', t, '1' from unnest(array['chart', 'report', 'dashboard']) t, unnest(array['create', 'update', 'delete']) v" >/dev/null
CONTENT_0007="$(content_hash migtest_f)"
f_audit_rows() { sql migtest_f "select count(*) || ' ' || md5(string_agg(t::text, '|' order by id)) from (select * from public.audit_log where actor_sub = 'migtest-sub') t"; }
AUDIT_0007="$(f_audit_rows)"
check "before: two reports, two dashboards, two tiles and nine audit records" \
  "$(sql migtest_f "select (select count(*) from public.reports) || ' ' || (select count(*) from public.dashboards) || ' ' || (select count(*) from public.dashboard_items) || ' ' || (select count(*) from public.audit_log)")" "2 2 2 9"
runner migtest_f "$M12345678" f2
check "the runner applies 0008_folders.sql (and only it) and exits 0" \
  "$RC $(case "$OUT" in *"at version 0007; applying 0008_folders.sql"*"applied 0008_folders.sql"*) echo yes ;; *) echo no ;; esac)" "0 yes"
check "schema_migrations holds 0008 with the checksum of the file's bytes" \
  "$(sql migtest_f "select version || ' ' || name || ' ' || checksum from schema_migrations where version = '0008'")" "0008 folders $SUM8"
check "the saved content is the same, with folder_id null and no folder (the hash of every column)" "$(content_hash migtest_f)" "$CONTENT_0007"
check "  ... every report and dashboard is at Home, and there is no folder" \
  "$(sql migtest_f "select (select count(*) from public.reports where folder_id is null) || ' ' || (select count(*) from public.dashboards where folder_id is null) || ' ' || (select count(*) from public.folders)")" "2 2 0"
check "the audit rows are kept as they were" "$(f_audit_rows)" "$AUDIT_0007"
check "the tables and sequences: folders added, every one owned by bi_app" "$(owners migtest_f)" \
  "schema public pg_database_owner,sequence audit_log_id_seq bi_app,sequence dashboard_items_id_seq bi_app,sequence dashboards_id_seq bi_app,sequence folders_id_seq bi_app,sequence query_log_id_seq bi_app,sequence reports_id_seq bi_app,table audit_log bi_app,table dashboard_items bi_app,table dashboards bi_app,table folders bi_app,table query_log bi_app,table reports bi_app,table schema_migrations bi_app,table sessions bi_app,table signed_out_everywhere bi_app"
check "the indexes: the primary key of folders and one on each of the three referencing columns" \
  "$(sql migtest_f "select string_agg(indexname || ' ' || regexp_replace(indexdef, '^.* USING ', ''), ',' order by indexname) from pg_indexes where schemaname = 'public' and (tablename = 'folders' or indexname like '%folder%')")" \
  "dashboards_folder_id_idx btree (folder_id),folders_parent_id_idx btree (parent_id),folders_pkey btree (id),reports_folder_id_idx btree (folder_id)"
check "the references: three, each to folders(id), validated, ON DELETE RESTRICT" \
  "$(sql migtest_f "select string_agg(conname || ' ' || convalidated || ' ' || pg_get_constraintdef(oid), ',' order by conname) from pg_constraint where contype = 'f' and confrelid = 'public.folders'::regclass")" \
  "dashboards_folder_id_fkey true FOREIGN KEY (folder_id) REFERENCES folders(id) ON DELETE RESTRICT,folders_parent_id_fkey true FOREIGN KEY (parent_id) REFERENCES folders(id) ON DELETE RESTRICT,reports_folder_id_fkey true FOREIGN KEY (folder_id) REFERENCES folders(id) ON DELETE RESTRICT"
f_try() { # f_try <statement>: as bi_app; prints its command tag, or the SQLSTATE and the constraint it violates
  docker exec -i "$DB" psql -X -v ON_ERROR_STOP=1 -v VERBOSITY=verbose -U bi_app -d migtest_f -At -c "$1" 2>&1 |
    sed -n 's/^ERROR:  \([0-9A-Z]*\):.*/\1/p; s/^CONSTRAINT NAME:  //p; /^\(INSERT\|UPDATE\|DELETE\) /p' | paste -sd' ' -
}
app_sql migtest_f "insert into public.folders (name, owner_sub) values ('migtest-parent', 's'); insert into public.folders (name, parent_id, owner_sub) select 'migtest-child', id, 's' from public.folders" >/dev/null
f_id() { sql migtest_f "select id from public.folders where name = 'migtest-$1'"; }
P_ID="$(f_id parent)"; C_ID="$(f_id child)"
GONE_ID="$(app_sql migtest_f "with d as (insert into public.folders (name, owner_sub) values ('migtest-gone', 's') returning id) select id from d" | head -n 1)"
app_sql migtest_f "delete from public.folders where id = $GONE_ID" >/dev/null
check "a missing folder is refused as a parent and as the place of a report and of a dashboard" \
  "$(f_try "update public.folders set parent_id = $GONE_ID where id = $P_ID") / $(f_try "update public.reports set folder_id = $GONE_ID") / $(f_try "update public.dashboards set folder_id = $GONE_ID")" \
  "23503 folders_parent_id_fkey / 23503 reports_folder_id_fkey / 23503 dashboards_folder_id_fkey"
check "a folder is not deleted while a folder, a report or a dashboard is in it (each alone), and is once empty" \
  "$(f_try "delete from public.folders where id = $P_ID") / $(f_try "update public.reports set folder_id = $C_ID where name = 'migtest-1'"; f_try "delete from public.folders where id = $C_ID") / $(app_sql migtest_f "update public.reports set folder_id = null" >/dev/null; f_try "update public.dashboards set folder_id = $C_ID where name = 'migtest-empty'"; f_try "delete from public.folders where id = $C_ID") / $(app_sql migtest_f "update public.dashboards set folder_id = null" >/dev/null; f_try "delete from public.folders where id = $C_ID")" \
  "23503 folders_parent_id_fkey / UPDATE 1"$'\n'"23503 reports_folder_id_fkey / UPDATE 1"$'\n'"23503 dashboards_folder_id_fkey / DELETE 1"
check "a folder in itself, a blank name and a name of 201 characters are refused; 200 characters (not bytes) pass" \
  "$(f_try "update public.folders set parent_id = id where id = $P_ID") / $(f_try "insert into public.folders (name, owner_sub) values ('', 's')") / $(f_try "insert into public.folders (name, owner_sub) values (E' \\t\\n', 's')") / $(f_try "insert into public.folders (name, owner_sub) values (repeat('x', 201), 's')") / $(f_try "insert into public.folders (name, owner_sub) values (repeat('ü', 200), 's')")" \
  "23514 folders_not_own_parent_check / 23514 folders_name_not_blank_check / 23514 folders_name_not_blank_check / 23514 folders_name_length_check / INSERT 0 1"
f_audit() { f_try "insert into public.audit_log (actor_sub, actor_name, action, outcome, object_type, object_id) values ('migtest-new', 'u', '$1', 'ok', '$2', '1')"; }
check "the audit checks accept folder.create, folder.update, folder.delete with the type folder, and still chart.update and report.update" \
  "$(f_audit folder.create folder) / $(f_audit folder.update folder) / $(f_audit folder.delete folder) / $(f_audit chart.update chart) / $(f_audit report.update report)" \
  "INSERT 0 1 / INSERT 0 1 / INSERT 0 1 / INSERT 0 1 / INSERT 0 1"
check "  ... and refuse an unknown action and an unknown object type" \
  "$(f_audit folder.read folder) / $(f_audit folder.create session)" "23514 audit_log_action_check / 23514 audit_log_object_type_check"
check "  ... the append-only trigger is still there and enabled" \
  "$(sql migtest_f "select tgenabled from pg_trigger where tgrelid = 'public.audit_log'::regclass and tgname = 'audit_log_append_only'")" O
before="$(snapshot migtest_f)"
runner migtest_f "$M12345678" f3
check "a second run finds nothing to apply and changes nothing" \
  "$RC $(case "$OUT" in *"nothing to apply"*) echo yes ;; *) echo no ;; esac) $([ "$(snapshot migtest_f)" = "$before" ] && echo same)" "0 yes same"

echo "Case F: two opposite moves at once (the statements of the built module dist/routes/folders.js)"
declare -A FSQL=()
while IFS=$'\t' read -r name text; do [ -z "$name" ] || FSQL[$name]="$text"; done < <(docker run --rm \
  --name "$PFX-sql-folders" --network none "$TAG" node -e \
  "import('/app/dist/routes/folders.js').then((m) => { for (const [k, v] of Object.entries(m.FOLDER_SQL)) console.log(k + '\t' + v.replace(/\s+/g, ' ')); })")
check "the built module has the statements of a move: lock, check and update" \
  "$([ -n "${FSQL[lock]:-}" ] && [ -n "${FSQL[check]:-}" ] && [ -n "${FSQL[update]:-}" ] && echo yes)" yes
app_sql migtest_f "delete from public.folders; insert into public.folders (name, owner_sub) values ('migtest-A', 's'), ('migtest-B', 's')" >/dev/null
A_ID="$(f_id A)"; B_ID="$(f_id B)"
# f_move <file> <folder> <new parent> <lock|barrier>: the handler's order as a psql script: the lock (or, for the control, no
# lock but a wait on advisory lock 162 between the check and the update), the check, then the update or a rollback.
f_move() {
  {
    echo "BEGIN;"
    [ "$4" = barrier ] || echo "${FSQL[lock]};"
    echo "PREPARE chk AS ${FSQL[check]};"
    echo "EXECUTE chk($2, $3) \\gset"
    [ "$4" = lock ] || echo "SELECT pg_advisory_xact_lock_shared(162);"
    echo "SELECT NOT :'own_branch'::boolean AND :levels <= 10 AS allowed \\gset"
    printf '%s\n' '\if :allowed' "PREPARE upd AS ${FSQL[update]};" "EXECUTE upd($2, null, true, $3);" "COMMIT;" '\echo moved' '\else' "ROLLBACK;" '\echo refused' '\endif'
  } >"$WORK/$1.sql"
}
# f_race <lock|barrier> <what the third session holds> <what both must wait for in pg_locks>: both moves at once behind the
# third session. Prints "<held> <sessions seen waiting> <exit codes> <outcomes, sorted> <folders not reachable from the root>".
f_race() {
  local held=no waiting=0 p1 p2 rc1=0 rc2=0 n
  app_sql migtest_f "update public.folders set parent_id = null" >/dev/null
  f_move move1 "$A_ID" "$B_ID" "$1"; f_move move2 "$B_ID" "$A_ID" "$1"
  docker exec -d -e PGAPPNAME=migtest-folder-holder "$DB" psql -X -U bi_app -d migtest_f -c "BEGIN" -c "$2" -c "SELECT pg_sleep(120)"
  for _ in $(seq 1 50); do
    [ "$(sql migtest_f "select count(*) from pg_stat_activity where application_name = 'migtest-folder-holder' and state = 'active' and query like '%pg_sleep%'")" = 1 ] && { held=yes; break; }
    sleep 0.2
  done
  docker exec -i -e PGAPPNAME=migtest-move-1 "$DB" psql -X -q -v ON_ERROR_STOP=1 -U bi_app -d migtest_f -At <"$WORK/move1.sql" >"$WORK/move1.out" 2>&1 & p1=$!
  docker exec -i -e PGAPPNAME=migtest-move-2 "$DB" psql -X -q -v ON_ERROR_STOP=1 -U bi_app -d migtest_f -At <"$WORK/move2.sql" >"$WORK/move2.out" 2>&1 & p2=$!
  for _ in $(seq 1 100); do
    waiting="$(sql migtest_f "select count(*) from pg_locks l join pg_stat_activity a on a.pid = l.pid where not l.granted and a.application_name like 'migtest-move-%' and $3")"
    [ "$waiting" = 2 ] && break
    sleep 0.2
  done
  sql migtest_f "select pg_terminate_backend(pid) from pg_stat_activity where application_name = 'migtest-folder-holder'" >/dev/null
  wait "$p1" || rc1=$?; wait "$p2" || rc2=$?
  n="$(sql migtest_f "with recursive r(id) as (select id from public.folders where parent_id is null union select f.id from r join public.folders f on f.parent_id = r.id) select (select count(*) from public.folders) - (select count(*) from r)")"
  echo "$held $waiting $rc1$rc2 $(cat "$WORK/move1.out" "$WORK/move2.out" | grep -xE 'moved|refused' | LC_ALL=C sort | paste -sd, -) $n"
}
check "with the lock: both moves wait for the table, then one is made and the other refused, and no folder is lost in a cycle" \
  "$(f_race lock "LOCK TABLE public.folders IN SHARE ROW EXCLUSIVE MODE" "l.locktype = 'relation' and l.relation = 'public.folders'::regclass")" "yes 2 00 moved,refused 0"
check "the control, the same moves without the lock, both checked before either is written: both are made, and both folders are lost in a cycle" \
  "$(f_race barrier "SELECT pg_advisory_xact_lock(162)" "l.locktype = 'advisory'")" "yes 2 00 moved,moved 2"

echo "Case F: 0008_folders.sql while the platform before it adds a tile"
mkdir -p "$WORK/unlocked"; grep -v '^LOCK TABLE ' "$ROOT/platform/migrations/0008_folders.sql" >"$WORK/unlocked/0008_folders.sql"
M8UNLOCKED="$(migdir m8unlocked "$ROOT"/platform/migrations/000[1-7]_*.sql "$WORK/unlocked/0008_folders.sql")"
# f_deploy <database> <migrations folder> [<folder it starts at>]: a bi_app at 0007 (or that folder's version) with one report and one dashboard; a session holds the dashboard's
# row as the foreign-key check of a new tile does, waits until another session (the runner) waits for a table, and adds the
# tile, whose own checks need dashboards and reports. Sets RESULT to "<the session was ready> <the runner's exit code, 0 or 1>
# <the session's outcome> <deadlocks reported> <tiles> <version>".
f_deploy() {
  local ready=no pid out n
  newdb "$1"
  runner "$1" "${3:-$M1234567}" l1
  app_sql "$1" "insert into public.reports (name, query) values ('migtest-r', '{}'); insert into public.dashboards (name) values ('migtest-d')" >/dev/null
  docker exec -i -e PGAPPNAME=migtest-old-platform "$DB" psql -X -q -v ON_ERROR_STOP=1 -U bi_app -d "$1" -At >"$WORK/$1.out" 2>&1 <<'SQL' & pid=$!
BEGIN;
SELECT id AS d FROM public.dashboards FOR KEY SHARE \gset
DO $$ BEGIN
  FOR n IN 1..600 LOOP
    IF EXISTS (SELECT FROM pg_locks l WHERE NOT l.granted AND l.locktype = 'relation' AND l.pid <> pg_backend_pid()) THEN RETURN; END IF;
    PERFORM pg_sleep(0.1);
  END LOOP;
  RAISE EXCEPTION 'nobody waited';
END $$;
INSERT INTO public.dashboard_items (dashboard_id, report_id) SELECT :d, id FROM public.reports;
COMMIT;
\echo added
SQL
  for _ in $(seq 1 100); do
    [ "$(sql "$1" "select count(*) from pg_stat_activity where application_name = 'migtest-old-platform' and state = 'active' and query like 'DO %'")" = 1 ] && { ready=yes; break; }
    sleep 0.1
  done
  runner "$1" "$2" l2
  wait "$pid" || true
  out="$(cat "$WORK/$1.out")"
  n="$(printf '%s\n%s\n' "$OUT" "$out" | grep -c 'deadlock detected' || true)"
  RESULT="$ready $RC $(case "$out" in added) echo added ;; *) echo failed ;; esac) $n $(sql "$1" "select count(*) from public.dashboard_items") $(sql "$1" "select max(version) from public.schema_migrations")"
}
f_deploy migtest_l "$M12345678"
check "the runner waits for the request, the tile is added, and 0008 is applied" "$RESULT" "yes 0 added 0 1 0008"
f_deploy migtest_m "$M8UNLOCKED"
check "the control, 0008 without its LOCK TABLE statement: Postgres ends one of the two (deadlock detected)" \
  "$(case "$RESULT" in "yes 1 added 1 1 0007" | "yes 0 failed 1 0 0008") echo "one of the two" ;; *) echo "$RESULT" ;; esac)" "one of the two"

echo "Case P: 0009_content_permissions.sql on a bi_app at 0008 that holds folders in folders, reports, dashboards, tiles and audit rows"
M123456789="$(migdir m123456789 "$ROOT"/platform/migrations/000[1-9]_*.sql)"
SUM9="$(sha256sum "$ROOT/platform/migrations/0009_content_permissions.sql" | cut -c1-64)"
newdb migtest_p
runner migtest_p "$M12345678" p1
# Two top-level folders; one holds a folder, which holds another. One report and one dashboard at Home, one of each in the
# top folder and in the deepest.
app_sql migtest_p "do \$\$ declare a int; b int; c int; r int; d int; begin
    insert into public.folders (name, owner_sub) values ('migtest-a', 'migtest-sub') returning id into a;
    insert into public.folders (name, owner_sub) values ('migtest-other', 'migtest-sub');
    insert into public.folders (name, parent_id, owner_sub) values ('migtest-b', a, 'migtest-sub') returning id into b;
    insert into public.folders (name, parent_id, owner_sub) values ('migtest-c', b, 'migtest-other') returning id into c;
    insert into public.reports (name, query, folder_id, owner_sub) values ('migtest-home', '{}', null, null), ('migtest-in-a', '{}', a, 'migtest-sub'), ('migtest-in-c', '{}', c, null);
    insert into public.dashboards (name, folder_id) values ('migtest-home', null), ('migtest-in-a', a), ('migtest-in-c', c);
    insert into public.dashboard_items (dashboard_id, report_id, position, width) select x.id, y.id, y.id, 1 from public.dashboards x, public.reports y;
    insert into public.audit_log (actor_sub, actor_name, action, outcome, object_type, object_id) select 'migtest-sub', 'u', t || '.' || v, 'ok', t, '1'
      from unnest(array['chart', 'report', 'folder', 'dashboard']) t, unnest(array['create', 'update', 'delete']) v;
  end \$\$" >/dev/null
CONTENT_0008="$(content_hash migtest_p)"
g_audit_rows() { sql migtest_p "select count(*) || ' ' || md5(string_agg(t::text, '|' order by id)) from (select * from public.audit_log where actor_sub = 'migtest-sub') t"; }
AUDIT_0008="$(g_audit_rows)"
runner migtest_p "$M123456789" p2
check "the runner applies 0009_content_permissions.sql (and only it) and exits 0" \
  "$RC $(case "$OUT" in *"at version 0008; applying 0009_content_permissions.sql"*"applied 0009_content_permissions.sql"*) echo yes ;; *) echo no ;; esac)" "0 yes"
check "schema_migrations holds 0009 with the checksum of the file's bytes" \
  "$(sql migtest_p "select version || ' ' || name || ' ' || checksum from schema_migrations where version = '0009'")" "0009 content_permissions $SUM9"
check "the saved content is the same, no dashboard has an owner, and the grants are exactly the open ones (the hash of 0008's content read so)" \
  "$(content_hash migtest_p)" "$CONTENT_0008"
G_GRANTS="select string_agg(coalesce('folder ' || f.name, 'report ' || r.name, 'dashboard ' || d.name) || ' ' || g.principal_type || ' [' || g.principal || '] ' || g.level || ' ' || coalesce(g.created_by, 'null'), ',' order by f.name, r.name, d.name) from public.content_grants g left join public.folders f on f.id = g.folder_id left join public.reports r on r.id = g.report_id left join public.dashboards d on d.id = g.dashboard_id"
G_OPEN="folder migtest-a everyone [] full null,folder migtest-other everyone [] full null,report migtest-home everyone [] full null,dashboard migtest-home everyone [] full null"
check "  ... by name: the two top-level folders, the unfiled report and the unfiled dashboard, and nothing inside a folder" "$(sql migtest_p "$G_GRANTS")" "$G_OPEN"
check "the audit rows are kept as they were" "$(g_audit_rows)" "$AUDIT_0008"
check "the new table and its sequence are owned by bi_app" \
  "$(owners migtest_p | tr ',' '\n' | grep content_grants | paste -sd, -)" "sequence content_grants_id_seq bi_app,table content_grants bi_app"
check "the audit log's indexes: those of 0004, and the newest sign-in under a name" \
  "$(sql migtest_p "select string_agg(indexname || ' ' || regexp_replace(indexdef, '^.* USING ', ''), ',' order by indexname) from pg_indexes where schemaname = 'public' and tablename = 'audit_log'")" \
  "audit_log_actor_sub_at_idx btree (actor_sub, at),audit_log_at_idx btree (at),audit_log_pkey btree (id),audit_log_sign_in_name_idx btree (actor_name) WHERE (action = 'sign-in'::text)"
g_try() { # g_try <statement>: as f_try, on this case's database
  docker exec -i "$DB" psql -X -v ON_ERROR_STOP=1 -v VERBOSITY=verbose -U bi_app -d migtest_p -At -c "$1" 2>&1 |
    sed -n 's/^ERROR:  \([0-9A-Z]*\):.*/\1/p; s/^CONSTRAINT NAME:  //p; /^\(INSERT\|UPDATE\|DELETE\) /p' | paste -sd' ' -
}
g_id() { sql migtest_p "select id from public.$1 where name = 'migtest-$2'"; }
G_R="$(g_id reports in-a)"; G_D="$(g_id dashboards in-a)"; G_F="$(g_id folders b)"
g_grant() { g_try "insert into public.content_grants (folder_id, report_id, dashboard_id, principal_type, principal, level) values ($1)"; }
check "a grant names exactly one object, a known kind of principal and level, and a name for everybody but everyone" \
  "$(g_grant "null, null, null, 'user', 's', 'view'") / $(g_grant "$G_F, $G_R, null, 'user', 's', 'view'") / $(g_grant "null, $G_R, null, 'role', 's', 'view'") / $(g_grant "null, $G_R, null, 'user', 's', 'none'") / $(g_grant "null, $G_R, null, 'user', '', 'view'") / $(g_grant "null, $G_R, null, 'everyone', 's', 'view'")" \
  "23514 content_grants_one_object_check / 23514 content_grants_one_object_check / 23514 content_grants_principal_type_check / 23514 content_grants_level_check / 23514 content_grants_principal_check / 23514 content_grants_principal_check"
check "one object and principal have one grant; the same name as a person and as a group are two" \
  "$(g_grant "null, $G_R, null, 'user', 's', 'view'") / $(g_grant "null, $G_R, null, 'user', 's', 'full'") / $(g_grant "null, $G_R, null, 'group', 's', 'full'") / $(g_grant "null, $G_R, null, 'everyone', '', 'view'") / $(g_grant "null, $G_R, null, 'everyone', '', 'view'") / $(g_grant "null, null, $G_D, 'user', 's', 'view'")" \
  "INSERT 0 1 / 23505 content_grants_object_principal_key / INSERT 0 1 / INSERT 0 1 / 23505 content_grants_object_principal_key / INSERT 0 1"
check "a deleted report, dashboard or folder takes its own grants with it and no other" \
  "$(g_grant "$(g_id folders c), null, null, 'user', 's', 'view'") / $(app_sql migtest_p "update public.reports set folder_id = null where name = 'migtest-in-c'; update public.dashboards set folder_id = null where name = 'migtest-in-c'" >/dev/null; g_try "delete from public.folders where name = 'migtest-c'") / $(g_try "delete from public.reports where id = $G_R") / $(g_try "delete from public.dashboards where id = $G_D") / $(sql migtest_p "$G_GRANTS")" \
  "INSERT 0 1 / DELETE 1 / DELETE 1 / DELETE 1 / $G_OPEN"
g_audit() { g_try "insert into public.audit_log (actor_sub, actor_name, action, outcome, object_type, object_id) values ('migtest-new', 'u', '$1', 'ok', '$2', '1')"; }
check "the audit checks accept the moves and the grants of a report, a folder and a dashboard, and still chart.update and view-as.start" \
  "$(for a in report folder dashboard; do g_audit "$a.move" "$a"; g_audit "$a.grant" "$a"; done | paste -sd/ -)/$(g_audit chart.update chart)/$(g_audit view-as.start route)" \
  "INSERT 0 1/INSERT 0 1/INSERT 0 1/INSERT 0 1/INSERT 0 1/INSERT 0 1/INSERT 0 1/INSERT 0 1"
check "  ... and refuse an unknown action and an unknown object type" \
  "$(g_audit report.share report) / $(g_audit report.grant grant)" "23514 audit_log_action_check / 23514 audit_log_object_type_check"
check "  ... the append-only trigger is still there and enabled" \
  "$(sql migtest_p "select tgenabled from pg_trigger where tgrelid = 'public.audit_log'::regclass and tgname = 'audit_log_append_only'")" O
before="$(snapshot migtest_p) $(content_hash migtest_p)"
runner migtest_p "$M123456789" p3
check "a second run finds nothing to apply and changes nothing" \
  "$RC $(case "$OUT" in *"nothing to apply"*) echo yes ;; *) echo no ;; esac) $([ "$(snapshot migtest_p) $(content_hash migtest_p)" = "$before" ] && echo same)" "0 yes same"

echo "Case P: the count and the repair of docs/runbooks/rebuild.md, as written there"
# g_block <count|repair>: the statements of that block of the runbook, from its first comment to the end of its here-document.
g_block() { sed -n "/^-- content without a grant: the $1\$/,/^SQL\$/{/^SQL\$/d;p}" "$ROOT/docs/runbooks/rebuild.md"; }
g_count() { g_block count | docker exec -i "$DB" psql -X -v ON_ERROR_STOP=1 -U bi_app -d migtest_p -At 2>&1; }
g_repair() { g_block repair | docker exec -i "$DB" psql -X -1 -v ON_ERROR_STOP=1 -U bi_app -d migtest_p -At 2>&1 | paste -sd' ' -; }
g_words() { grep -v '^--' | tr -s ' \n' ' ' | sed 's/ $//'; }
check "the repair is the three inserts of 0009_content_permissions.sql, word for word" \
  "$(g_block repair | g_words)" "$(sed -n '/^INSERT INTO public.content_grants/,$p' "$ROOT/platform/migrations/0009_content_permissions.sql" | g_words)"
check "  ... three of them" "$(g_block repair | grep -c '^INSERT INTO public.content_grants ')" 3
check "after 0009 no top-level folder and no unfiled report or dashboard is without a grant, except the two this case took out of a folder" "$(g_count)" 2
g_repair >/dev/null
check "  ... and none once repaired" "$(g_count)" 0
# As a platform before 0009 would write them, had it still served: no grant. What is in a folder needs none.
app_sql migtest_p "insert into public.folders (name, owner_sub) values ('migtest-late', 's'); insert into public.reports (name, query) values ('migtest-late', '{}'); insert into public.dashboards (name) values ('migtest-late');
  insert into public.reports (name, query, folder_id) select 'migtest-late-filed', '{}', id from public.folders where name = 'migtest-late'" >/dev/null
check "a folder, a report and a dashboard without a grant are counted, a filed report is not" "$(g_count)" 3
check "the repair gives each of the three its grant, and no other row" "$(g_repair)" "INSERT 0 1 INSERT 0 1 INSERT 0 1"
check "  ... the count is 0" "$(g_count)" 0
before="$(content_hash migtest_p)"
check "  ... and a second repair adds nothing and changes nothing" "$(g_repair) $([ "$(content_hash migtest_p)" = "$before" ] && echo same)" "INSERT 0 0 INSERT 0 0 INSERT 0 0 same"
app_sql migtest_p "update public.content_grants set level = 'view' where report_id = $(g_id reports late); delete from public.content_grants where dashboard_id = $(g_id dashboards late)" >/dev/null
check "an item that has a grant of its own, whatever its level, is passed over" \
  "$(g_repair) $(sql migtest_p "select level from public.content_grants where report_id = $(g_id reports late)")" "INSERT 0 0 INSERT 0 0 INSERT 0 1 view"

echo "Case P: 0009_content_permissions.sql while the platform before it adds a tile"
f_deploy migtest_h "$M123456789" "$M12345678"
check "the runner waits for the request, the tile is added, and 0009 is applied" "$RESULT" "yes 0 added 0 1 0009"

echo "Case P: the lock order of a move and of a save that names a folder (the statements of the built modules)"
declare -A GSQL=()
while IFS=$'\t' read -r name text; do [ -z "$name" ] || GSQL[$name]="$text"; done < <(docker run --rm \
  --name "$PFX-sql-reports" --network none "$TAG" node -e \
  "Promise.all([import('/app/dist/routes/folders.js'), import('/app/dist/routes/reports.js')]).then(([f, r]) => { for (const [k, v] of [['folders', f.FOLDER_SQL.lock], ['row', r.REPORT_SQL.lock], ['move', r.REPORT_SQL.place], ['save', r.REPORT_SQL.update]]) console.log(k + '\t' + v.replace(/\s+/g, ' ')); })")
check "the built modules have the statements: the folders' lock, the report's row lock, its move and its save" \
  "$([ -n "${GSQL[folders]:-}" ] && [ -n "${GSQL[row]:-}" ] && [ -n "${GSQL[move]:-}" ] && [ -n "${GSQL[save]:-}" ] && echo yes)" yes
G_R="$(g_id reports home)"; G_F="$(g_id folders a)"
# g_change <file> <move|save> <table|row> [<advisory lock>]: one change of the report as a psql script: the table's lock and then
# the row's (as the handlers take them), or the row's first (the control), then the change. With an advisory lock the session
# waits for it between the two, so that both hold their first lock before either asks for the second.
g_change() {
  local first="LOCK" second="ROW"
  {
    echo "BEGIN;"; echo "PREPARE rowlock AS ${GSQL[row]};"
    if [ "$3" = row ]; then first=ROW; second=LOCK; fi
    for step in $first pause $second; do
      case "$step" in
        LOCK) echo "${GSQL[folders]};" ;;
        ROW) echo "EXECUTE rowlock($G_R) \\g /dev/null" ;;
        pause) [ -z "${4:-}" ] || echo "SELECT pg_advisory_xact_lock_shared($4) \\g /dev/null" ;;
      esac
    done
    if [ "$2" = move ]; then
      echo "PREPARE change AS ${GSQL[move]};"; echo "EXECUTE change($G_R, $G_F) \\g /dev/null"
    else
      echo "PREPARE change AS ${GSQL[save]};"; echo "EXECUTE change($G_R, 'migtest-home', '', '{}', 'json', '{}', true, null) \\g /dev/null"
    fi
    echo "COMMIT;"; echo "\\echo done"
  } >"$WORK/$1.sql"
}
# g_race <what the third session holds> <what both must wait for in pg_locks>: both changes at once behind the third session.
# Prints "<held> <sessions seen waiting> <the row, asked for with NOWAIT while they wait> <outcomes, sorted>".
g_race() {
  local held=no waiting=0 p1 p2 row
  docker exec -d -e PGAPPNAME=migtest-g-holder "$DB" psql -X -U bi_app -d migtest_p -c "BEGIN" -c "$1" -c "SELECT pg_sleep(120)"
  for _ in $(seq 1 50); do
    [ "$(sql migtest_p "select count(*) from pg_stat_activity where application_name = 'migtest-g-holder' and state = 'active' and query like '%pg_sleep%'")" = 1 ] && { held=yes; break; }
    sleep 0.2
  done
  docker exec -i -e PGAPPNAME=migtest-change-1 "$DB" psql -X -q -v ON_ERROR_STOP=1 -v VERBOSITY=verbose -U bi_app -d migtest_p -At <"$WORK/change1.sql" >"$WORK/change1.out" 2>&1 & p1=$!
  docker exec -i -e PGAPPNAME=migtest-change-2 "$DB" psql -X -q -v ON_ERROR_STOP=1 -v VERBOSITY=verbose -U bi_app -d migtest_p -At <"$WORK/change2.sql" >"$WORK/change2.out" 2>&1 & p2=$!
  for _ in $(seq 1 100); do
    waiting="$(sql migtest_p "select count(*) from pg_locks l join pg_stat_activity a on a.pid = l.pid where not l.granted and a.application_name like 'migtest-change-%' and $2")"
    [ "$waiting" = 2 ] && break
    sleep 0.2
  done
  row="$(docker exec -i "$DB" psql -X -v VERBOSITY=verbose -U bi_app -d migtest_p -At -c "SELECT 'free' FROM public.reports WHERE id = $G_R FOR UPDATE NOWAIT" 2>&1 | sed -n 's/^free$/free/p; s/^ERROR:  \([0-9A-Z]*\):.*/\1/p')"
  sql migtest_p "select pg_terminate_backend(pid) from pg_stat_activity where application_name = 'migtest-g-holder'" >/dev/null
  wait "$p1" || true; wait "$p2" || true
  echo "$held $waiting $row $(cat "$WORK/change1.out" "$WORK/change2.out" | sed -n 's/^done$/done/p; s/^ERROR:  \([0-9A-Z]*\):.*/\1/p' | LC_ALL=C sort | paste -sd, -)"
}
G_HOLD="LOCK TABLE public.folders IN SHARE ROW EXCLUSIVE MODE"; G_WAITS="l.locktype = 'relation' and l.relation = 'public.folders'::regclass"
g_change change1 move table; g_change change2 save table
check "as the handlers do it: both wait for the table, neither holds the report's row meanwhile, and both are made" \
  "$(g_race "$G_HOLD" "$G_WAITS")" "yes 2 free done,done"
g_change change1 move row; g_change change2 save row
check "the probe sees a wrong order: with the row first, one holds it while it waits for the table (55P03, lock not available)" \
  "$(g_race "$G_HOLD" "l.pid is not null" | cut -d' ' -f1-3)" "yes 2 55P03"
g_change change1 move table 163; g_change change2 save row 163
check "the control: one takes the table and then the row, the other the row and then the table; Postgres ends one of them (40P01)" \
  "$(g_race "SELECT pg_advisory_xact_lock(163)" "l.locktype = 'advisory'")" "yes 2 55P03 40P01,done"

echo "Case D: 0010_dashboard_documents.sql on the dashboard and tile left at 0009 by case P"
M10="$(migdir m10 "$ROOT"/platform/migrations/000[1-9]_*.sql "$ROOT/platform/migrations/0010_dashboard_documents.sql")"
SUM10="$(sha256sum "$ROOT/platform/migrations/0010_dashboard_documents.sql" | cut -c1-64)"
# Put the repeated report first by position, despite its later item id.
app_sql migtest_h "insert into public.dashboard_items (dashboard_id, report_id, position, width)
    select dashboard_id, report_id, -1, 2 from public.dashboard_items;
  insert into public.dashboards (name) values ('migtest-empty')" >/dev/null
runner migtest_h "$M10" d1
check "the runner records 0010 with the checksum of the file" \
  "$RC $(sql migtest_h "select name || ' ' || checksum from public.schema_migrations where version='0010'")" "0 dashboard_documents $SUM10"
check "the empty dashboard has a v1 document with no widgets" \
  "$(sql migtest_h "select document->>'formatVersion', document->>'title', document->'widgets' from public.dashboards where name='migtest-empty'")" "1|migtest-empty|[]"
check "both tiles retain their ids and reference the report UUID, wide tile first" \
  "$(sql migtest_h "select d.document->'widgets' = jsonb_agg(jsonb_build_object(
    'type','chart', 'id','tile-' || i.id, 'report',r.uid, 'position',jsonb_build_object(
      'x',0,'y',case when i.width=2 then 0 else 4 end,'w',6*i.width,'h',4)) order by i.position,i.id), count(*)
    from public.dashboards d join public.dashboard_items i on i.dashboard_id=d.id
    join public.reports r on r.id=i.report_id group by d.id")" "t|2"
CONTENT_0010="$(content_hash migtest_h)"
runner migtest_h "$M10" d2
check "a second run preserves the report UUID and dashboard documents" "$RC $(content_hash migtest_h)" "0 $CONTENT_0010"

echo "Case S: 0011_dashboard_presets.sql preserves existing content and removes presets with a dashboard"
M11="$(migdir m11 "$ROOT"/platform/migrations/000[1-9]_*.sql "$ROOT"/platform/migrations/001[01]_*.sql)"
runner migtest_h "$M11" preset1
check "the runner installs 0011 without changing the existing content" \
  "$RC $(sql migtest_h "select max(version) from public.schema_migrations") $(content_hash migtest_h)" "0 0011 $CONTENT_0010"
app_sql migtest_h "insert into dashboard_presets(dashboard_id, owner_sub, name, view)
  select id, 'migtest', 'My range', 'range=last%207%20days' from dashboards where name='migtest-empty'" >/dev/null
CONTENT_0011="$(content_hash migtest_h)"
runner migtest_h "$M11" preset2
check "rerunning keeps the preset" "$RC $(content_hash migtest_h) $(sql migtest_h 'select count(*) from dashboard_presets')" "0 $CONTENT_0011 1"
app_sql migtest_h "delete from dashboards where name='migtest-empty'" >/dev/null
check "dashboard deletion cascades to its preset" "$(sql migtest_h 'select count(*) from dashboard_presets')" 0

echo "Case L: 0012_dashboard_slugs.sql on a bi_app at 0011 holding dashboards"
M0012="$(migdir m0012 "$ROOT"/platform/migrations/000[1-9]_*.sql "$ROOT"/platform/migrations/001[01]_*.sql "$ROOT/platform/migrations/0012_dashboard_slugs.sql")"
SUM12="$(sha256sum "$ROOT/platform/migrations/0012_dashboard_slugs.sql" | cut -c1-64)"
newdb migtest_slug
runner migtest_slug "$M11" slug1
check "the database is at 0011 before 0012" "$(sql migtest_slug "select max(version) from public.schema_migrations")" 0011
app_sql migtest_slug "insert into public.dashboards (name) values ('migtest-one'), ('migtest-two')" >/dev/null
check "before: two dashboards, and no slug column" \
  "$(sql migtest_slug "select (select count(*) from public.dashboards) || ' ' || (select count(*) from pg_attribute where attrelid = 'public.dashboards'::regclass and attname = 'slug')")" "2 0"
runner migtest_slug "$M0012" slug2
check "the runner applies 0012_dashboard_slugs.sql (and only it) and exits 0" \
  "$RC $(case "$OUT" in *"at version 0011; applying 0012_dashboard_slugs.sql"*"applied 0012_dashboard_slugs.sql"*) echo yes ;; *) echo no ;; esac)" "0 yes"
check "schema_migrations holds 0012 with the checksum of the file's bytes" \
  "$(sql migtest_slug "select version || ' ' || name || ' ' || checksum from public.schema_migrations where version = '0012'")" "0012 dashboard_slugs $SUM12"
check "the existing dashboards are kept as they were, with slug NULL" \
  "$(sql migtest_slug "select string_agg(name || ':' || (document->>'title') || ':' || (slug is null), ',' order by name) from public.dashboards")" \
  "migtest-one:migtest-one:true,migtest-two:migtest-two:true"
check "slug is text, nullable, last, with no default" \
  "$(sql migtest_slug "select format_type(a.atttypid, a.atttypmod) || ' ' || a.attnotnull || ' ' || (a.attnum = (select max(attnum) from pg_attribute where attrelid = a.attrelid and attnum > 0 and not attisdropped)) || ' ' || (select count(*) from pg_attrdef d where d.adrelid = a.attrelid and d.adnum = a.attnum) from pg_attribute a where a.attrelid = 'public.dashboards'::regclass and a.attname = 'slug'")" \
  "text false true 0"
check "the UNIQUE constraint on slug and the CHECK constraint are both there and validated" \
  "$(sql migtest_slug "select string_agg(conname::text || ' ' || contype::text || ' ' || convalidated, ',' order by conname) from pg_constraint where conrelid = 'public.dashboards'::regclass and conname in ('dashboards_slug_key', 'dashboards_slug_check')")" \
  "dashboards_slug_check c true,dashboards_slug_key u true"
check "  ... and the UNIQUE constraint is on slug alone" \
  "$(sql migtest_slug "select pg_get_constraintdef(oid) from pg_constraint where conrelid = 'public.dashboards'::regclass and conname = 'dashboards_slug_key'")" "UNIQUE (slug)"
app_sql migtest_slug "insert into public.dashboards (name,slug) values
  ('migtest-null',null),('migtest-valid','abc-123-def'),('migtest-64',repeat('a',64)),('migtest-one-char','a')" >/dev/null
# An unexpected successful update or the wrong constraint makes the block fail.
app_sql migtest_slug "
  do \$\$
  declare v text; violated text;
  begin
    foreach v in array array['', 'A', 'x_x', '-lead', 'end-', 'a--b', 'a b', repeat('a',65)] loop
      begin
        update public.dashboards set slug=v where name='migtest-one';
        raise exception 'accepted an invalid slug';
      exception when check_violation then
        get stacked diagnostics violated=constraint_name;
        if violated <> 'dashboards_slug_check' then raise; end if;
      end;
    end loop;
    update public.dashboards set slug='test-name' where name='migtest-one';
    begin
      update public.dashboards set slug='test-name' where name='migtest-two';
      raise exception 'accepted duplicate slug';
    exception when unique_violation then
      get stacked diagnostics violated=constraint_name;
      if violated <> 'dashboards_slug_key' then raise; end if;
    end;
    update public.dashboards set slug=null where name='migtest-one';
  end \$\$" >/dev/null
before="$(snapshot migtest_slug)"
runner migtest_slug "$M0012" slug3
check "a second run finds nothing to apply and changes nothing" \
  "$RC $(case "$OUT" in *"nothing to apply"*) echo yes ;; *) echo no ;; esac) $([ "$(snapshot migtest_slug)" = "$before" ] && echo same)" "0 yes same"
check "  ... and the slugs set above are still there" \
  "$(sql migtest_slug "select (select count(*) from public.dashboards where slug is null) || ' ' || (select count(*) from public.dashboards where slug = 'abc-123-def') || ' ' || (select count(*) from public.dashboards where char_length(slug) = 64) || ' ' || (select count(*) from public.dashboards where slug = 'a')")" "3 1 1 1"

echo "Case V: 0013_dashboard_versions.sql on a bi_app at 0012 holding dashboards"
M0013="$(migdir m0013 "$ROOT"/platform/migrations/000[1-9]_*.sql "$ROOT"/platform/migrations/001[01]_*.sql "$ROOT/platform/migrations/0012_dashboard_slugs.sql" "$ROOT/platform/migrations/0013_dashboard_versions.sql")"
SUM13="$(sha256sum "$ROOT/platform/migrations/0013_dashboard_versions.sql" | cut -c1-64)"
newdb migtest_versions
runner migtest_versions "$M0012" v1
check "the database is at 0012 before 0013" "$(sql migtest_versions "select max(version) from public.schema_migrations")" 0012
app_sql migtest_versions "insert into public.dashboards (name) values ('migtest-one'), ('migtest-two')" >/dev/null
check "before: two dashboards, and no draft, revision, published_version or dashboard_versions" \
  "$(sql migtest_versions "select (select count(*) from public.dashboards) || ' ' || (select count(*) from pg_attribute where attrelid = 'public.dashboards'::regclass and attname in ('draft', 'revision', 'published_version')) || ' ' || (select to_regclass('public.dashboard_versions') is null)")" "2 0 true"
runner migtest_versions "$M0013" v2
check "the runner applies 0013_dashboard_versions.sql (and only it) and exits 0" \
  "$RC $(case "$OUT" in *"at version 0012; applying 0013_dashboard_versions.sql"*"applied 0013_dashboard_versions.sql"*) echo yes ;; *) echo no ;; esac)" "0 yes"
check "schema_migrations holds 0013 with the checksum of the file's bytes" \
  "$(sql migtest_versions "select version || ' ' || name || ' ' || checksum from public.schema_migrations where version = '0013'")" "0013 dashboard_versions $SUM13"
check "the existing dashboards are kept, with draft NULL and revision and published_version 1" \
  "$(sql migtest_versions "select string_agg(name || ':' || (document->>'title') || ':' || (draft is null) || ':' || revision || ':' || published_version, ',' order by name) from public.dashboards")" \
  "migtest-one:migtest-one:true:1:1,migtest-two:migtest-two:true:1:1"
check "draft is jsonb nullable, revision and published_version are int NOT NULL with default 1, in that order and last" \
  "$(sql migtest_versions "select string_agg(attname || ' ' || format_type(a.atttypid, a.atttypmod) || ' ' || a.attnotnull || ' ' || coalesce(pg_get_expr(d.adbin, d.adrelid), '-'), ',' order by a.attnum) from pg_attribute a left join pg_attrdef d on d.adrelid = a.attrelid and d.adnum = a.attnum where a.attrelid = 'public.dashboards'::regclass and attname in ('draft', 'revision', 'published_version')") $(sql migtest_versions "select max(attnum) = (select attnum from pg_attribute where attrelid = 'public.dashboards'::regclass and attname = 'published_version') from pg_attribute where attrelid = 'public.dashboards'::regclass and attnum > 0 and not attisdropped")" \
  "draft jsonb false -,revision integer true 1,published_version integer true 1 t"
check "dashboard_versions is owned by bi_app, with dashboard_id, number, document, published_at and published_by_name, all NOT NULL but published_by_name" \
  "$(sql migtest_versions "select pg_get_userbyid(relowner) from pg_class where oid = 'public.dashboard_versions'::regclass") $(sql migtest_versions "select string_agg(attname || ' ' || format_type(a.atttypid, a.atttypmod) || ' ' || a.attnotnull, ',' order by a.attnum) from pg_attribute a where a.attrelid = 'public.dashboard_versions'::regclass and a.attnum > 0 and not attisdropped")" \
  "bi_app dashboard_id integer true,number integer true,document jsonb true,published_at timestamp with time zone true,published_by_name text false"
check "  ... its primary key is (dashboard_id, number) and its foreign key is on dashboard_id, cascading" \
  "$(sql migtest_versions "select pg_get_constraintdef(oid) from pg_constraint where conrelid = 'public.dashboard_versions'::regclass and contype = 'p'") $(sql migtest_versions "select confrelid = 'public.dashboards'::regclass and confdeltype = 'c' and conkey = array[(select attnum from pg_attribute where attrelid = 'public.dashboard_versions'::regclass and attname = 'dashboard_id')] from pg_constraint where conrelid = 'public.dashboard_versions'::regclass and contype = 'f'")" \
  "PRIMARY KEY (dashboard_id, number) t"
check "each existing dashboard got a version 1 snapshot of its document, published and with no publisher" \
  "$(sql migtest_versions "select count(*) || ' ' || bool_and(v.number = 1 and v.document = d.document and v.published_at is not null and v.published_by_name is null) from public.dashboards d join public.dashboard_versions v on v.dashboard_id = d.id") $(sql migtest_versions "select count(*) from public.dashboard_versions where number <> 1")" "2 true 0"
app_sql migtest_versions "insert into public.dashboards (name) values ('migtest-new')" >/dev/null
check "a new dashboard gets draft NULL and revision and published_version 1" \
  "$(sql migtest_versions "select (draft is null) || ' ' || revision || ' ' || published_version from public.dashboards where name = 'migtest-new'")" "true 1 1"
# An unexpected successful insert or the wrong error makes the block fail.
app_sql migtest_versions "
  do \$\$
  begin
    begin
      insert into public.dashboard_versions (dashboard_id, number, document, published_at)
        values ((select id from public.dashboards where name = 'migtest-one'), 1, '{}', now());
      raise exception 'accepted a duplicate version';
    exception when unique_violation then null; end;
    begin
      insert into public.dashboard_versions (dashboard_id, number, document, published_at) values (999999, 1, '{}', now());
      raise exception 'accepted a version for a missing dashboard';
    exception when foreign_key_violation then null; end;
    begin
      insert into public.dashboard_versions (dashboard_id, number, document, published_at)
        values ((select id from public.dashboards where name = 'migtest-new'), 1, null, now());
      raise exception 'accepted a version without a document';
    exception when not_null_violation then null; end;
    begin
      insert into public.dashboard_versions (dashboard_id, number, document, published_at)
        values ((select id from public.dashboards where name = 'migtest-new'), null, '{}', now());
      raise exception 'accepted a version without a number';
    exception when not_null_violation then null; end;
    begin
      insert into public.dashboard_versions (dashboard_id, number, document, published_at)
        values ((select id from public.dashboards where name = 'migtest-new'), 1, '{}', null);
      raise exception 'accepted a version without published_at';
    exception when not_null_violation then null; end;
  end \$\$" >/dev/null
app_sql migtest_versions "insert into public.dashboard_versions (dashboard_id, number, document, published_at, published_by_name) select id, 2, document, now(), 'migtest' from public.dashboards where name = 'migtest-new'; delete from public.dashboards where name = 'migtest-new'" >/dev/null
check "deleting a dashboard deletes its versions" \
  "$(sql migtest_versions "select (select count(*) from public.dashboard_versions where dashboard_id not in (select id from public.dashboards)) || ' ' || (select count(*) from public.dashboard_versions)")" "0 2"
before="$(snapshot migtest_versions)"
runner migtest_versions "$M0013" v3
check "a second run finds nothing to apply and changes nothing" \
  "$RC $(case "$OUT" in *"nothing to apply"*) echo yes ;; *) echo no ;; esac) $([ "$(snapshot migtest_versions)" = "$before" ] && echo same)" "0 yes same"
check "  ... and the version 1 snapshots are still there" \
  "$(sql migtest_versions "select count(*) from public.dashboard_versions where number = 1 and published_by_name is null")" 2

echo
echo "test-migrations: $pass check(s) passed, $fail failed."
[ "$fail" -eq 0 ] || exit 1
