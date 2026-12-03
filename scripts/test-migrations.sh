#!/usr/bin/env bash
# Tests of the migration runner (platform/src/migrate.ts) and of the backup and restore runbook, against a throwaway
# Postgres. Run locally and in CI:
#
#   ./scripts/test-migrations.sh
#
# What it does:
#   1. Builds the platform image from this tree under its own tag, cubebi-migtest-platform:local.
#   2. Starts a throwaway Postgres (the image pinned in docker-compose.yml) named cubebi-migtest-db on its own
#      internal network cubebi-migtest-net, with made-up passwords generated for this run and db/init mounted, so
#      the roles and the empty bi_app database are exactly what the first-start script makes.
#   3. Runs the runner (`node dist/migrate.js` in the image, as bi_app, given only APP_DB_URL) against the cases
#      below, with test-only migration files mounted over /app/migrations where a case needs them:
#        A. a fresh bi_app: the tables are created, by bi_app and owned by it; a second run changes nothing;
#        B. a migration with invalid SQL: exit non-zero, and no trace of it (no table, no row, schema unchanged);
#        C. an applied file edited (only its line endings): refused, nothing changed, the pending file not applied;
#        D. the database at a version the files do not know: refused, nothing changed;
#        E. two runners started together: each file applied once, both exit 0;
#        F. the runbook (docs/runbooks/backup-restore.md): its backup commands and its restore commands, run exactly
#           as written, against bi_app: a dump at 0001, then 0002 applied with a row in its new table, then the
#           restore; it must end at 0002 with the dump's rows (content hash), the newer table recreated empty, every
#           table and sequence owned by bi_app and the public schema as a new database has it.
#      In every case the runner's output must not contain the made-up password.
#   4. Removes everything it created (containers with their volumes, the network, the image, its folder), also on
#      failure.
#
# Every Docker object it creates is named cubebi-migtest-...; it is never attached to cubebi-net. It refuses to start
# (exit 2) if any such object exists already. In the runbook's commands, `docker exec ... cubebi-db` is pointed at
# cubebi-migtest-db by a wrapper that refuses any other container, `docker compose run --rm --no-deps migrate` runs
# the runner, `docker compose stop|start platform` and `./scripts/verify.sh` are recorded only (there is no platform
# here), `git rev-parse --short HEAD` answers a made-up commit and the backup's time stamp is fixed. No live container, volume or file is touched.
#
# Exit status: 0 every case passed; 1 a case failed; 2 the test could not be set up.
# Needs: bash, docker, openssl, python3, sha256sum. Takes a few minutes (most of it the image build and the sample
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
    -e APP_DB_URL -v "$2:/app/migrations:ro" "$TAG" node dist/migrate.js 2>&1)" || RC=$?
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

echo "Case E: two runners started together"
newdb migtest_e
for n in 1 2; do
  APP_DB_URL="postgres://bi_app:$APP_DB_PASSWORD@$DB:5432/migtest_e" docker run -d --name "cubebi-migtest-run-e$n" \
    --network "$NET" -e APP_DB_URL -v "$M12SLOW:/app/migrations:ro" "$TAG" node dist/migrate.js >/dev/null
done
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
check "the slow file ran once (one row in its table)" "$(sql migtest_e "select count(*) from migtest_once")" 1
check "one runner waited for the other and found nothing to apply" "$(printf '%s' "$logs" | grep -c 'nothing to apply')" 1
case "$logs" in *"$APP_DB_PASSWORD"*) bad "the runners' output does not contain the password" ;; esac

echo "Case F: the runbook's backup and restore commands, as written (docs/runbooks/backup-restore.md)"
# runbook_block <heading>: the first sh code block after the line "## <heading>" in the runbook that has more than
# one line (the restore section first shows the one-line DUMP= example).
runbook_block() {
  python3 - "$ROOT/docs/runbooks/backup-restore.md" "$1" <<'PY'
import sys
lines = open(sys.argv[1], encoding="utf-8").read().split("\n")
start = lines.index("## " + sys.argv[2])
i = start + 1
while i < len(lines) and not lines[i].startswith("## "):
    if lines[i] == "```sh":
        j = lines.index("```", i + 1)
        if j - i - 1 > 1:
            print("\n".join(lines[i + 1:j])); sys.exit(0)
        i = j
    i += 1
sys.exit("no code block under ## " + sys.argv[2])
PY
}
BACKUP_BLOCK="$(runbook_block "Back up")"
RESTORE_BLOCK="$(runbook_block "Restore")"
# The wrappers the blocks run with. docker: only `exec` into cubebi-db (sent to $DB) and the compose commands the
# restore uses; anything else is refused, so a block can never reach a live container. git: a made-up commit. date:
# a fixed time stamp for the backup's name, so that running the backup twice must meet an existing file.
PRELUDE='set -euo pipefail
docker() {
  local a=() x
  case "$1" in
    exec)
      for x in "$@"; do
        case "$x" in
          cubebi-db) a+=("$MIGTEST_DB") ;;
          cubebi-*) echo "wrapper: refused container $x" >&2; return 99 ;;
          *) a+=("$x") ;;
        esac
      done
      command docker "${a[@]}" ;;
    compose)
      case "$*" in
        "compose stop platform" | "compose start platform") echo "(recorded: docker $*)" ;;
        "compose run --rm --no-deps migrate")
          command docker run --rm --name cubebi-migtest-run-restore --network "$MIGTEST_NET" -e APP_DB_URL \
            -v "$MIGTEST_MIGRATIONS:/app/migrations:ro" "$MIGTEST_TAG" node dist/migrate.js ;;
        *) echo "wrapper: refused docker $*" >&2; return 99 ;;
      esac ;;
    *) echo "wrapper: refused docker $1" >&2; return 99 ;;
  esac
}
date() { if [ "$*" = "-u +%Y%m%dT%H%M%SZ" ]; then echo 20261203T000000Z; else command date "$@"; fi; }
git() { if [ "$*" = "rev-parse --short HEAD" ]; then echo 0a1b2c3; else echo "wrapper: refused git $*" >&2; return 99; fi; }
'
RB="$WORK/runbook"; mkdir -p "$RB/scripts"
printf 'MADE_UP_KEY=made-up-value\n' >"$RB/.env"
printf '#!/bin/sh\necho "(recorded: ./scripts/verify.sh)"\n' >"$RB/scripts/verify.sh"; chmod +x "$RB/scripts/verify.sh"
run_block() { # run_block <block> [migrations folder]
  (cd "$RB" && MIGTEST_DB="$DB" MIGTEST_NET="$NET" MIGTEST_TAG="$TAG" MIGTEST_MIGRATIONS="${2:-}" \
    APP_DB_URL="postgres://bi_app:$APP_DB_PASSWORD@$DB:5432/bi_app" bash -c "$PRELUDE$1" 2>&1)
}
# Content in bi_app (at 0001 after case A): made-up rows named migtest-...
sql bi_app "insert into charts (name, query) values ('migtest-chart-1', '{\"measures\":[\"sales.revenue\"]}'), ('migtest-chart-2', '{}');
  insert into dashboards (name) values ('migtest-dashboard');
  insert into dashboard_items (dashboard_id, chart_id, position, width)
    select d.id, c.id, row_number() over (order by c.id), 1 from dashboards d, charts c where d.name = 'migtest-dashboard'" >/dev/null
h1="$(content_hash bi_app)"
RC=0; OUT="$(run_block "$BACKUP_BLOCK")" || RC=$?
printf '%s\n' "$OUT" | sed 's/^/        | /'
check "the backup commands exit 0" "$RC" 0
dumps=("$RB"/backups/bi_app-20261203T000000Z-0a1b2c3.dump)
check "  ... and write one dump named with the UTC time and the commit" "${#dumps[@]} $([ -s "${dumps[0]}" ] && echo non-empty)" "1 non-empty"
check "  ... and a copy of .env beside it" "$(cat "$RB"/backups/env-*-0a1b2c3 2>/dev/null)" "MADE_UP_KEY=made-up-value"
# The same commands again with the same time stamp (date pinned by the wrapper): they must refuse to overwrite.
sum0="$(sha256sum "${dumps[0]}" | cut -c1-64)"
RC=0; OUT="$(run_block "$BACKUP_BLOCK")" || RC=$?
printf '%s\n' "$OUT" | sed 's/^/        | /'
check "run again with the same name, the backup commands stop with an error" "$([ "$RC" -ne 0 ] && echo yes || echo no)" yes
check "  ... and the existing dump is unchanged" "$(sha256sum "${dumps[0]}" | cut -c1-64)" "$sum0"
# A newer schema and different content after the dump: 0002 with a row in its new table, and one more chart.
runner bi_app "$M12" f1
sql bi_app "insert into migtest_extra (note) values ('made after the dump'); insert into charts (name, query) values ('migtest-chart-3', '{}')" >/dev/null
check "before the restore the content differs from the dump's" "$([ "$(content_hash bi_app)" != "$h1" ] && echo yes || echo no)" yes
RC=0; OUT="$(cd "$RB" && DUMP="${dumps[0]#"$RB"/}" && export DUMP && run_block "$RESTORE_BLOCK" "$M12")" || RC=$?
printf '%s\n' "$OUT" | sed 's/^/        | /'
check "the restore commands exit 0" "$RC" 0
check "  ... running the compose and verify steps through the wrapper" \
  "$(printf '%s\n' "$OUT" | grep -c -e '^(recorded: docker compose stop platform)$' -e '^(recorded: docker compose start platform)$' -e '^(recorded: ./scripts/verify.sh)$')" 3
check "bi_app ends at 0002" "$(sql bi_app "select string_agg(version, ',' order by version) from schema_migrations")" "0001,0002"
check "the content is the dump's (content hash)" "$(content_hash bi_app)" "$h1"
check "the newer table is there, recreated by 0002, without the row made after the dump" \
  "$(sql bi_app "select count(*) from migtest_extra")" 0
check "every table and sequence belongs to bi_app, the schema to pg_database_owner" "$(owners bi_app)" \
  "schema public pg_database_owner,sequence charts_id_seq bi_app,sequence dashboard_items_id_seq bi_app,sequence dashboards_id_seq bi_app,sequence migtest_extra_id_seq bi_app,sequence query_log_id_seq bi_app,table charts bi_app,table dashboard_items bi_app,table dashboards bi_app,table migtest_extra bi_app,table query_log bi_app,table schema_migrations bi_app"
check "the public schema has the privileges of a new database" \
  "$(sql bi_app "select nspacl::text from pg_namespace where nspname = 'public'")" "{pg_database_owner=UC/pg_database_owner,=U/pg_database_owner}"
check "the sequences continue after the restored rows" \
  "$(sql bi_app "select (select last_value from charts_id_seq) = (select max(id) from charts)")" t
case "$OUT" in *"$APP_DB_PASSWORD"*) bad "the restore's output does not contain the password" ;; esac
RC=0; OUT="$(run_block 'docker exec -i cubebi-platform true' 2>&1)" || RC=$?
check "the wrapper refuses any container other than cubebi-db" "$RC" 99

echo
echo "test-migrations: $pass check(s) passed, $fail failed."
[ "$fail" -eq 0 ] || exit 1
