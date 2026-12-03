#!/usr/bin/env bash
# Tests of the migration runner (platform/src/migrate.ts, started as `node dist/migrate-main.js`) against a throwaway
# Postgres. Run locally and in CI:
#
#   TMPDIR=<scratch folder> ./scripts/test-migrations.sh
#
# What it does:
#   1. Builds the platform image from this tree under its own tag, cubebi-migtest-platform:local.
#   2. Starts a throwaway Postgres (the image pinned in docker-compose.yml) named cubebi-migtest-db on its own
#      internal network cubebi-migtest-net, with made-up passwords generated for this run and db/init mounted, so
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
#           `node dist/migrate-main.js` without APP_DB_URL still runs the runner (a configuration error, exit 1).
#      In every case the runner's output must not contain the made-up password.
#   4. Removes everything it created (containers with their volumes, the network, the image, its folder), also on
#      failure.
#
# The backup and restore runbook is tested by scripts/test-restore-runbook.sh, which runs its blocks as written
# against a whole stack (a rehearsal copy, or CI's own stack); a bare Postgres has no Compose services to run them on.
#
# Every Docker object it creates is named cubebi-migtest-...; it is never attached to cubebi-net. It refuses to start
# (exit 2) if any such object exists already. No live container, volume or file is touched. Its folder of test-only
# migration files is made under $TMPDIR (default /tmp): set TMPDIR to the session's scratch folder.
#
# Exit status: 0 every case passed; 1 a case failed; 2 the test could not be set up.
# Needs: bash, docker, openssl, sha256sum. Takes a few minutes (most of it the image build and the sample
# warehouse of the first-start script).
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"
TAG="cubebi-migtest-platform:local"
NET="cubebi-migtest-net"
DB="cubebi-migtest-db"
PG_IMAGE="$(sed -n 's/^ *image: \(postgres:[^ ]*@sha256:[0-9a-f]\{64\}\) *$/\1/p' docker-compose.yml | head -n 1)"

die() { echo "test-migrations: $*" >&2; exit 2; }
[ -n "$PG_IMAGE" ] || die "could not read the pinned postgres image from docker-compose.yml"
command -v openssl >/dev/null || die "openssl not found"

leftovers() {
  {
    docker ps -a --filter name=^cubebi-migtest- --format 'container {{.Names}}'
    docker network ls --filter name=^cubebi-migtest- --format 'network {{.Name}}'
    docker images --format 'image {{.Repository}}:{{.Tag}}' | grep -E '^image cubebi-migtest' || true
  } | grep -E '^(container|network|image) cubebi-migtest' || true
}
left="$(leftovers)"
[ -z "$left" ] || die "objects of an earlier run exist; remove them first: $(printf '%s' "$left" | paste -sd, -)"

WORK="$(mktemp -d "${TMPDIR:-/tmp}/cubebi-migtest.XXXXXX")"
cleanup() {
  local rc=$? c
  trap - EXIT
  for c in $(docker ps -a --filter name=^cubebi-migtest- --format '{{.Names}}'); do
    case "$c" in cubebi-migtest-*) docker rm -fv "$c" >/dev/null 2>&1 || true ;; esac
  done
  docker network rm "$NET" >/dev/null 2>&1 || true
  docker image rm "$TAG" >/dev/null 2>&1 || true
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
# snapshot <database>: a hash of the schema (pg_dump --schema-only, without its random \restrict line) and of the
# rows of schema_migrations.
snapshot() {
  {
    docker exec "$DB" pg_dump -U cubebi_admin --schema-only -d "$1" | grep -vE '^\\(un)?restrict '
    sql "$1" "select coalesce(string_agg(version || ' ' || name || ' ' || checksum, ',' order by version), '-') from schema_migrations" 2>/dev/null || echo "(no schema_migrations)"
  } | sha256sum | cut -c1-64
}
# content_hash <database>: SHA-256 of the ordered rows of charts, dashboards and dashboard_items (as the rehearsal
# takes it); only the hash is printed.
content_hash() {
  docker exec "$DB" psql -X -U cubebi_admin -d "$1" -v ON_ERROR_STOP=1 -At \
    -c "select coalesce(json_agg(t order by t.id), '[]') from charts t" \
    -c "select coalesce(json_agg(t order by t.id), '[]') from dashboards t" \
    -c "select coalesce(json_agg(t order by t.id), '[]') from dashboard_items t" | sha256sum | cut -c1-64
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
  local name="cubebi-migtest-run-${3:-1}"
  RC=0
  OUT="$(APP_DB_URL="postgres://bi_app:$APP_DB_PASSWORD@$DB:5432/$1" docker run --rm --name "$name" --network "$NET" \
    -e APP_DB_URL -v "$2:/app/migrations:ro" "$TAG" node dist/migrate-main.js 2>&1)" || RC=$?
  printf '%s\n' "$OUT" | sed 's/^/        | /'
  case "$OUT" in *"$APP_DB_PASSWORD"*) bad "the runner's output does not contain the password" ;; esac
}
owners() { # owners <database>: "<kind> <name> <owner>" for every table and sequence in public, and the schema
  sql "$1" "select string_agg(k || ' ' || n || ' ' || o, ',' order by k, n) from (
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
docker network create --internal "$NET" >/dev/null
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
check "the first-start script leaves bi_app empty" "$(sql bi_app "select count(*) from pg_class c join pg_namespace s on s.oid = c.relnamespace where s.nspname = 'public'")" 0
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
  "$(sql bi_app "select string_agg(version || ' ' || name || ' ' || checksum, ',') from schema_migrations")" "0001 baseline $SUM1"
check "the indexes have the names of an existing install" \
  "$(sql bi_app "select string_agg(indexname, ',' order by indexname) from pg_indexes where schemaname = 'public'")" \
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
  APP_DB_URL="postgres://bi_app:$APP_DB_PASSWORD@$DB:5432/migtest_e" docker run -d --name "cubebi-migtest-run-e$n" \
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
  codes+="$(docker wait "cubebi-migtest-run-e$n")"
  logs+="$(docker logs "cubebi-migtest-run-e$n" 2>&1)"$'\n'
  docker rm -fv "cubebi-migtest-run-e$n" >/dev/null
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
OUT="$(docker run --rm --name cubebi-migtest-run-h1 --network "$NET" "$TAG" node dist/migrate.js 2>&1)" || RC=$?
printf '%s\n' "$OUT" | sed 's/^/        | /'
check "node dist/migrate.js exits 2 (not 0 having done nothing)" "$RC" 2
check "  ... saying to start the entry file, dist/migrate-main.js" \
  "$(case "$OUT" in *"Start it with its entry file: node dist/migrate-main.js. Nothing was done."*) echo yes ;; *) echo no ;; esac)" yes
RC=0
OUT="$(docker run --rm --name cubebi-migtest-run-h2 --network "$NET" "$TAG" node dist/migrate-main.js 2>&1)" || RC=$?
printf '%s\n' "$OUT" | sed 's/^/        | /'
check "node dist/migrate-main.js still runs the runner (without APP_DB_URL: a configuration error, exit 1)" \
  "$RC $(case "$OUT" in *"migrate: Configuration error"*) echo yes ;; *) echo no ;; esac)" "1 yes"
check "  ... and does not say the module was started directly" \
  "$(case "$OUT" in *"only exports the runner"*) echo yes ;; *) echo no ;; esac)" no

echo
echo "test-migrations: $pass check(s) passed, $fail failed."
[ "$fail" -eq 0 ] || exit 1
