#!/usr/bin/env bash
# Tests of cubebi-db-setup (db/setup/) and the realm driver cubebi-realm (keycloak/realm/) on throwaway containers.
# Run locally and in CI:
#
#   ./scripts/test-keycloak.sh
#
# What it does:
#   1. Builds the three images from this tree under their own tags: cubebi-kctest-db-setup:local (db/setup/),
#      cubebi-kctest-keycloak:local and cubebi-kctest-realm:local (keycloak/, targets server and realm).
#   2. Starts a throwaway Postgres (the image pinned in docker-compose.yml) named cubebi-kctest-db on its own internal
#      network cubebi-kctest-net (10.246.13.0/24), with statement logging on for every statement (log_statement=all)
#      and made-up passwords generated for this run, and creates role bi_app, the database bi_app it owns and an empty
#      warehouse.
#   3. cubebi-db-setup (started as the stack starts it, with a tmpfs at the base image's data folder):
#        A. a first run creates the role and the database with the expected privileges; keycloak signs in;
#        A2. the check of PUBLIC's privileges counts a default ACL (datacl NULL) and the next run revokes them again;
#        A3. the read role cubebi_ops (ADR 0038): LOGIN and nothing else, no password; it reads tables and sequences of
#           bi_app made before and after the run and writes none; refused over the network; a role changed by hand is
#           corrected;
#        A4. without APP_DB_PASSWORD (exit 2), with a wrong one (exit 5) and while the migrations hold their lock (exit
#           6, the 10 minutes made 2 seconds) it fails and changes nothing;
#        B. a second run changes nothing (roles, password verifier, databases, privileges and default privileges
#           compared);
#        C. a changed KEYCLOAK_DB_PASSWORD reaches the role on the next run; the old password is refused;
#        D. with a set-aside keycloak_saved_... database it refuses (exit 3, nothing created or changed, naming the
#           restore runbook) while keycloak
#           is missing, empty, or has an empty realm table; it runs when keycloak holds a realm (review S9, pass 2 S5);
#        E. the server's log (every statement logged) holds none of the passwords.
#   4. Keycloak (memory limit 1536m) and the realm driver:
#        F. the driver refuses to run when kcadm.sh's folder is not a tmpfs mount, before signing in;
#        G. a first run signs in as the temporary bootstrap admin, creates the permanent administrator, removes the
#           temporary admin and sets master's frontendUrl; meanwhile the process lists inside the realm, Keycloak and
#           Postgres containers, and the host's, are sampled and hold no password;
#        H. a second run signs in as the administrator and changes nothing (master's users and frontendUrl compared);
#        I. rotation (review pass 2 S1, ADR 0022): KEYCLOAK_ADMIN_PASSWORD changed in the environment alone is refused
#           (exit 1, naming the rotation path, nothing changed); changed in Keycloak first and then in the
#           environment, the next run passes; with Keycloak stopped, `kc.sh bootstrap-admin user --password:env
#           KC_BOOTSTRAP_ADMIN_PASSWORD` (the service's own environment, as ADR 0022 writes it) creates a temporary
#           admin, and the next run sets the administrator's new password from the environment and removes it;
#        K. with a kcadm.sh whose searches for temporary admins fail (a throwaway image built FROM the realm image), the
#           driver exits non-zero and does not say none is left, while a user named like the bootstrap admin exists;
#           the next run with the real kcadm.sh removes it;
#        J. no password in the log of Keycloak, Postgres, or any output of the setup and the driver.
#   5. Removes everything it created (containers with their volumes, the network, the four images), also on failure.
#
# Every Docker object it creates is named cubebi-kctest-... (in slot N, cubebi-kctestN-... on 10.246.(13+20N).0/24;
# CUBEBI_SLOT and the slot binding of scripts/slots.sh, plan 1.1 package 8); it is never attached to cubebi-net, and the
# network is internal (no way out). It refuses to start (exit 2) if any such object of its own slot exists already,
# and its cleanup touches only its own slot's names. --cleanup-only (the self-test of scripts/slots.sh, in test-prefix
# mode only) lists and removes its slot's objects and exits. No live container, volume or
# file is touched, and it writes no file: outputs are kept in shell variables. A password reaches a container only
# through its environment, passed by name (docker run -e NAME), or on stdin; outputs are printed only after they were
# checked to hold no password.
#
# Exit status: 0 every case passed; 1 a case failed; 2 the test could not be set up.
# Needs: bash, docker, openssl, ps. Takes a few minutes (most of it Keycloak's starts).
set -uo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
# shellcheck source=scripts/slots.sh
. "$ROOT/scripts/slots.sh"
slot_bind "$ROOT" test-keycloak.sh || exit 2
cd "$ROOT"
PFX="$(slot_family "$SLOT" kctest)"
NET="$PFX-net"
SUBNET="$(slot_test_subnet "$SLOT" 13)"
DB="$PFX-db"; KC="$PFX-keycloak"; REALM="$PFX-realm"; SETUP="$PFX-db-setup"
IMG_SETUP="$PFX-db-setup:local"; IMG_KC="$PFX-keycloak:local"; IMG_REALM="$PFX-realm:local"
# The realm image with a kcadm.sh that fails every search for a temporary admin (case K), built FROM $IMG_REALM.
IMG_REALM_FAILING="$PFX-realm-failing-search:local"
PG_IMAGE="$(sed -n 's/^ *image: \(postgres:[^ ]*@sha256:[0-9a-f]\{64\}\) *$/\1/p' docker-compose.yml | head -n 1)"
# Made-up public base URLs: nothing is published, these are only values Keycloak and the driver are given.
# The heap settings and memory limit of docker-compose.yml, so the test starts Keycloak as the stack does.
KC_HEAP="$(sed -n 's/^ *JAVA_OPTS_KC_HEAP: //p' docker-compose.yml | head -n 1)"
KC_PUBLIC="http://localhost:18950/auth"
KC_ADMIN="http://127.0.0.1:18956/auth"
ADMIN_USER="admin"; BOOT_USER="temp-admin"
HEALTH='exec 3<>/dev/tcp/127.0.0.1/9000 && printf "GET /health/ready HTTP/1.0\r\nHost: localhost\r\n\r\n" >&3 && head -n 1 <&3 | grep -q " 200"'

die() { echo "test-keycloak: $*" >&2; exit 2; }
[ -n "$PG_IMAGE" ] || die "could not read the pinned postgres image from docker-compose.yml"
[ -n "$KC_HEAP" ] || die "could not read JAVA_OPTS_KC_HEAP from docker-compose.yml"
command -v openssl >/dev/null || die "openssl not found"

leftovers() {
  {
    docker ps -a --filter "name=^$PFX-" --format 'container {{.Names}}'
    docker network ls --filter "name=^$PFX-" --format 'network {{.Name}}'
    docker volume ls --filter "name=^$PFX-" --format 'volume {{.Name}}'
    docker images --format 'image {{.Repository}}:{{.Tag}}' | grep -E "^image $PFX-" || true
  } | grep -E "^(container|network|volume|image) $PFX-" || true
}
remove_objects() {
  local c
  for c in $(docker ps -a --filter "name=^$PFX-" --format '{{.Names}}'); do
    case "$c" in "$PFX"-*) docker rm -fv "$c" >/dev/null 2>&1 || true ;; esac
  done
  docker network rm "$NET" >/dev/null 2>&1 || true
  docker image rm "$IMG_REALM_FAILING" "$IMG_SETUP" "$IMG_KC" "$IMG_REALM" >/dev/null 2>&1 || true
}
if [ "${1:-}" = --cleanup-only ]; then
  [ -n "$SLOT_TEST_PREFIX" ] || die "--cleanup-only is for the self-test of scripts/slots.sh (test-prefix mode) only"
  echo "objects of slot $SLOT: $(leftovers | paste -sd, -)"; remove_objects; echo "left: $(leftovers | paste -sd, -)"; exit 0
fi
left="$(leftovers)"
[ -z "$left" ] || die "objects of an earlier run exist; remove them first: $(printf '%s' "$left" | paste -sd, -)"

cleanup() {
  local rc=$?
  trap - EXIT
  remove_objects
  left="$(leftovers)"
  if [ -n "$left" ]; then
    echo "test-keycloak: could not remove: $(printf '%s' "$left" | paste -sd, -)" >&2
    [ "$rc" -ne 0 ] || rc=2
  else
    echo "Removed the throwaway containers, volumes, network and images."
  fi
  exit "$rc"
}
trap cleanup EXIT

# Made-up passwords for this run only (exported: containers get them by name). OLD_* keep earlier values for the checks.
rand() { openssl rand -hex 18; }
export POSTGRES_PASSWORD KEYCLOAK_DB_PASSWORD KEYCLOAK_ADMIN_PASSWORD KEYCLOAK_BOOTSTRAP_ADMIN_PASSWORD
export KEYCLOAK_DIRECTORY_CLIENT_SECRET
KEYCLOAK_DIRECTORY_CLIENT_SECRET="$(openssl rand -hex 32)"
export KEYCLOAK_PLATFORM_CLIENT_SECRET CUBEBI_FIRST_ADMIN_PASSWORD APP_DB_PASSWORD
APP_DB_PASSWORD="$(rand)"
POSTGRES_PASSWORD="$(rand)"; KEYCLOAK_DB_PASSWORD="$(rand)"; KEYCLOAK_ADMIN_PASSWORD="$(rand)"
KEYCLOAK_BOOTSTRAP_ADMIN_PASSWORD="$(rand)"; KEYCLOAK_PLATFORM_CLIENT_SECRET="$(openssl rand -hex 32)"
CUBEBI_FIRST_ADMIN_PASSWORD="$(openssl rand -hex 24)"
SECRETS=("$KEYCLOAK_DIRECTORY_CLIENT_SECRET" "$POSTGRES_PASSWORD" "$KEYCLOAK_DB_PASSWORD" "$KEYCLOAK_ADMIN_PASSWORD" "$KEYCLOAK_BOOTSTRAP_ADMIN_PASSWORD"
  "$KEYCLOAK_PLATFORM_CLIENT_SECRET" "$CUBEBI_FIRST_ADMIN_PASSWORD" "$APP_DB_PASSWORD")
remember() { SECRETS+=("$1"); }

passes=0; failures=0
check() { if [ "$2" = "$3" ]; then echo "  PASS  $1"; passes=$((passes + 1)); else echo "  FAIL  $1 (wanted '$3', got '$2')"; failures=$((failures + 1)); fi; }
# leaks <text>: the number of the passwords used so far that occur in the text. The values are handed to grep as a
# pattern file on a pipe (-f /dev/fd/3), never on its command line.
leaks() { printf '%s\n' "$1" | grep -cF -f /dev/fd/3 3< <(printf '%s\n' "${SECRETS[@]}") || true; }
# show <text>: prints the text indented, unless it holds a password.
show() {
  if [ "$(leaks "$1")" != 0 ]; then echo "    (output withheld: it holds a password)"; failures=$((failures + 1)); return; fi
  printf '%s\n' "$1" | sed 's/^/    | /'
}
has() { case "$1" in *"$2"*) echo yes ;; *) echo no ;; esac; }

sql() { docker exec "$DB" psql -X -U cubebi_admin -d "${2:-postgres}" -v ON_ERROR_STOP=1 -At -c "$1" 2>&1; }
# app_sql <sql>: the same on bi_app as its owner, bi_app (never the superuser, ADR 0038).
app_sql() { docker exec "$DB" psql -X -U bi_app -d bi_app -v ON_ERROR_STOP=1 -At -c "$1" 2>&1; }
# ops_state: the role cubebi_ops with its memberships, and every privilege on bi_app's schema, relations and defaults.
ops_state() {
  sql "select rolname, rolcanlogin, rolsuper, rolcreatedb, rolcreaterole, rolinherit, rolreplication, rolbypassrls, coalesce(rolpassword, 'none') from pg_authid where rolname = 'cubebi_ops'"
  sql "select count(*) from pg_auth_members where 'cubebi_ops'::regrole in (roleid, member)"
  app_sql "select nspname, nspacl from pg_namespace where nspname = 'public'"
  app_sql "select relname, relkind, relacl from pg_class where relnamespace = 'public'::regnamespace order by relname"
  app_sql "select defaclrole::regrole, defaclnamespace, defaclobjtype, defaclacl from pg_default_acl order by 3"
}
# state: role, password verifier (as a hash), databases with owner and privileges.
state() {
  sql "select rolname, rolcanlogin, rolsuper, rolcreatedb, rolcreaterole, rolinherit, rolreplication, rolbypassrls, md5(coalesce(rolpassword, '')) from pg_authid where rolname = 'keycloak'"
  sql "select datname, pg_get_userbyid(datdba), coalesce(datacl::text, '-') from pg_database order by datname"
}
# run_setup [docker run options and, after "--", arguments of the image...]: one run of cubebi-db-setup; sets OUT and RC.
run_setup() {
  local opts=()
  while [ $# -gt 0 ] && [ "$1" != -- ]; do opts+=("$1"); shift; done
  [ $# -eq 0 ] || shift
  RC=0
  OUT="$(PGPASSWORD="$POSTGRES_PASSWORD" docker run --rm --name "$SETUP" --network "$NET" --memory 256m --tmpfs /var/lib/postgresql/data \
    -e PGHOST=db -e PGUSER=cubebi_admin \
    -e PGDATABASE=postgres -e PGPASSWORD -e KEYCLOAK_DB_PASSWORD -e APP_DB_PASSWORD "${opts[@]}" "$IMG_SETUP" "$@" 2>&1)" || RC=$?
  ALL_OUTPUT+="$OUT"$'\n'
}
# kc_signin <password>: 0 if the keycloak role signs in to its database with that password. Through the network name
# db (password authentication): the image trusts connections to 127.0.0.1 inside the container.
kc_signin() { PGPASSWORD="$1" docker exec -e PGPASSWORD "$DB" psql -X -h db -U keycloak -d keycloak -Atc "select 1" >/dev/null 2>&1; }
ALL_OUTPUT=""
# PUBLIC's privileges on database keycloak. A database whose ACL was never set (datacl NULL) has the default one, in
# which PUBLIC may connect: acldefault counts it (G1 review of package 1, S3), as scripts/verify.sh does.
PUBLIC_ON_KC="select count(*) from pg_database, aclexplode(coalesce(datacl, acldefault('d', datdba))) a where datname = 'keycloak' and a.grantee = 0"

echo "== Build the three images from this tree"
docker build -q -t "$IMG_SETUP" db/setup >/dev/null || die "the build of $IMG_SETUP failed"
docker build -q --target server -t "$IMG_KC" keycloak >/dev/null || die "the build of $IMG_KC failed"
docker build -q --target realm -t "$IMG_REALM" keycloak >/dev/null || die "the build of $IMG_REALM failed"
docker network create --internal --subnet "$SUBNET" "$NET" >/dev/null || die "could not create $NET"

echo "== Throwaway Postgres, every statement logged"
docker run -d --name "$DB" --network "$NET" --network-alias db --memory 512m -e POSTGRES_USER=cubebi_admin \
  -e POSTGRES_PASSWORD -e POSTGRES_DB=postgres "$PG_IMAGE" -c log_statement=all -c log_min_error_statement=error >/dev/null ||
  die "could not start $DB"
for _ in $(seq 1 60); do docker exec "$DB" pg_isready -q -h 127.0.0.1 -U cubebi_admin 2>/dev/null && break; sleep 1; done
docker exec "$DB" pg_isready -q -h 127.0.0.1 -U cubebi_admin || die "$DB did not become ready"
# As db/init does: role bi_app, which owns bi_app (its password on stdin, with statement logging off for the session, as
# the server logs every statement here), and no privilege for PUBLIC on bi_app and warehouse.
printf "SET log_statement = 'none';\nSET log_min_error_statement = 'panic';\nCREATE ROLE bi_app LOGIN PASSWORD '%s';\n" "$APP_DB_PASSWORD" |
  docker exec -i "$DB" psql -X -q -v ON_ERROR_STOP=1 -U cubebi_admin -d postgres >/dev/null || die "could not create bi_app"
sql "create database bi_app owner bi_app" >/dev/null; sql "create database warehouse" >/dev/null
for d in bi_app warehouse; do sql "revoke all on database $d from public" >/dev/null; done
# A table and a sequence that exist before the first run, as on an install from before ADR 0038.
app_sql "create table public.apitest_before (id serial, v text)" >/dev/null

echo "Case A: a first run of cubebi-db-setup"
run_setup; show "$OUT"
check "it exits 0" "$RC" 0
check "role keycloak: LOGIN and nothing else" "$(sql "select rolcanlogin, rolsuper, rolcreatedb, rolcreaterole, rolreplication, rolbypassrls from pg_roles where rolname = 'keycloak'")" "t|f|f|f|f|f"
check "database keycloak is owned by keycloak" "$(sql "select pg_get_userbyid(datdba) from pg_database where datname = 'keycloak'")" keycloak
check "PUBLIC has no privilege on keycloak" "$(sql "$PUBLIC_ON_KC")" 0
check "keycloak has no privilege on bi_app and warehouse" \
  "$(sql "select count(*) from pg_database d, aclexplode(coalesce(d.datacl, acldefault('d', d.datdba))) a where d.datname in ('bi_app', 'warehouse') and (a.grantee = 0 or a.grantee = (select oid from pg_roles where rolname = 'keycloak'))")" 0
kc_signin "$KEYCLOAK_DB_PASSWORD" && r=yes || r=no
check "keycloak signs in to its database with KEYCLOAK_DB_PASSWORD" "$r" yes
r="$(PGPASSWORD="$KEYCLOAK_DB_PASSWORD" docker exec -e PGPASSWORD "$DB" psql -X -h db -U keycloak -d bi_app -Atc "select 1" 2>&1)"
check "keycloak is refused on bi_app with 'permission denied for database'" "$(has "$r" "permission denied for database")" yes

echo "Case A2: the check of PUBLIC's privileges sees a default ACL (G1 review of package 1, S3)"
sql "update pg_database set datacl = null where datname = 'keycloak'" >/dev/null
check "database keycloak with its ACL never set (datacl NULL): PUBLIC's CONNECT and TEMPORARY are counted" "$(sql "$PUBLIC_ON_KC")" 2
run_setup; show "$OUT"
check "  ... and the next run of cubebi-db-setup revokes them again (exit 0, none left)" "$RC $(sql "$PUBLIC_ON_KC")" "0 0"

echo "Case A3: the read role cubebi_ops (ADR 0038)"
OPS_ROLE="t|f|f|f|f|f|f|none"
ops_role() { sql "select rolcanlogin, rolsuper, rolcreatedb, rolcreaterole, rolinherit, rolreplication, rolbypassrls, coalesce(rolpassword, 'none') from pg_authid where rolname = 'cubebi_ops'"; }
# ops_can <relation> <sequence>: may cubebi_ops SELECT both, and is every write on them refused?
ops_can() {
  app_sql "select has_table_privilege('cubebi_ops', '$1', 'SELECT') and has_sequence_privilege('cubebi_ops', '$2', 'SELECT'),
    has_table_privilege('cubebi_ops', '$1', 'INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER') or has_sequence_privilege('cubebi_ops', '$2', 'USAGE, UPDATE')"
}
check "cubebi_ops: LOGIN, nothing else, no password" "$(ops_role)" "$OPS_ROLE"
check "it reads a table and a sequence made before the run, and writes neither" "$(ops_can public.apitest_before public.apitest_before_id_seq)" "t|f"
app_sql "create table public.apitest_after (id serial, v text)" >/dev/null
check "the same for a table and a sequence bi_app makes afterwards (the default privileges)" "$(ops_can public.apitest_after public.apitest_after_id_seq)" "t|f"
r="$(docker exec "$DB" psql -X -At -U cubebi_ops -d bi_app -c "select count(*) from public.apitest_before" 2>&1)"
check "it signs in over the container's local socket and reads" "$r" 0
r="$(docker exec "$DB" psql -X -At -U cubebi_ops -d bi_app -c "insert into public.apitest_before (v) values ('x')" 2>&1)"
check "an insert is refused with 'permission denied for table'" "$(has "$r" "permission denied for table apitest_before")" yes
r="$(PGPASSWORD="$(rand)" docker exec -e PGPASSWORD "$DB" psql -X -h db -U cubebi_ops -d bi_app -Atc "select 1" 2>&1)"
check "over the network, with a made-up password, it is refused" "$(has "$r" 'password authentication failed for user "cubebi_ops"')" yes
sql "alter role cubebi_ops superuser createdb inherit password 'made-up-by-hand'" >/dev/null
run_setup
check "changed by hand (superuser, createdb, inherit, a password): the next run corrects it" "$RC $(ops_role)" "0 $OPS_ROLE"

echo "Case A4: cubebi-db-setup fails closed on bi_app's session (ADR 0038)"
APP_PW="$APP_DB_PASSWORD"; before="$(state; ops_state)"
APP_DB_PASSWORD=""; run_setup; show "$OUT"
check "APP_DB_PASSWORD empty: it exits 2, saying nothing was changed" "$RC $(has "$OUT" "APP_DB_PASSWORD (bi_app's password) is empty or unset; nothing was changed")" "2 yes"
APP_DB_PASSWORD="$(rand)"; remember "$APP_DB_PASSWORD"; run_setup; show "$OUT"
check "a wrong APP_DB_PASSWORD: it exits 5, naming the grants it could not make" "$RC $(has "$OUT" "the grants of cubebi_ops on bi_app could not be made as bi_app")" "5 yes"
APP_DB_PASSWORD="$APP_PW"
check "  ... and after both the roles, databases and grants are as before" "$(state; ops_state)" "$before"
# The migration runner's lock, held by another session: the same script with its 10 minutes made 2 seconds.
LOCK_KEY="$(sed -n "s/^export const LOCK_KEY = '\([0-9]*\)';$/\1/p" platform/src/migrate.ts)"
docker exec -d -e PGAPPNAME=kctest-lock "$DB" psql -X -U bi_app -d bi_app -c "select pg_advisory_lock(${LOCK_KEY:-0})" -c "select pg_sleep(120)"
for _ in $(seq 1 50); do [ "$(sql "select count(*) from pg_stat_activity where application_name = 'kctest-lock' and query like '%pg_sleep%'")" = 1 ] && break; sleep 0.2; done
run_setup --entrypoint /bin/sh -- -c 'sed "s/^SET lock_timeout = .10min.;$/SET lock_timeout = '"'2s'"';/" /usr/local/share/cubebi/db-setup.sh >/tmp/setup.sh && grep -q "= .2s.;" /tmp/setup.sh && exec /bin/sh /tmp/setup.sh'
show "$OUT"
check "while the migrations hold their lock (key of platform/src/migrate.ts): it exits 6, saying to run the up again" \
  "$RC $(has "$OUT" "still hold their lock") $(has "$OUT" "run the same docker compose up again")" "6 yes yes"
sql "select pg_terminate_backend(pid) from pg_stat_activity where application_name = 'kctest-lock'" >/dev/null

echo "Case B: a second run changes nothing"
before="$(state; ops_state)"; run_setup; show "$OUT"
check "it exits 0" "$RC" 0
check "roles, password verifier, databases, privileges and default privileges are unchanged" "$({ state; ops_state; } | sha256sum)" "$(printf '%s\n' "$before" | sha256sum)"
check "  ... and it says the password is unchanged" "$(has "$OUT" "password is unchanged")" yes

echo "Case C: a changed KEYCLOAK_DB_PASSWORD reaches the role"
OLD_DB_PW="$KEYCLOAK_DB_PASSWORD"; KEYCLOAK_DB_PASSWORD="$(rand)"; remember "$KEYCLOAK_DB_PASSWORD"
run_setup; show "$OUT"
check "it exits 0" "$RC" 0
kc_signin "$KEYCLOAK_DB_PASSWORD" && r=yes || r=no; check "the new password signs in" "$r" yes
kc_signin "$OLD_DB_PW" && r=yes || r=no; check "the old one is refused" "$r" no

echo "Case D: a set-aside keycloak_saved_... database"
SAVED="keycloak_saved_20261204t000000z"
sql "alter database keycloak rename to $SAVED" >/dev/null
refusal() { # refusal <what>: one run must refuse and change nothing
  local b; b="$(state; ops_state)"; run_setup; show "$OUT"
  check "$1: it refuses (exit 3)" "$RC" 3
  check "  ... naming the set-aside database and the restore runbook" "$(has "$OUT" "$SAVED") $(has "$OUT" "docs/runbooks/backup-restore.md")" "yes yes"
  check "  ... and nothing was created or changed" "$({ state; ops_state; } | sha256sum)" "$(printf '%s\n' "$b" | sha256sum)"
}
refusal "keycloak missing"
sql "create database keycloak owner keycloak" >/dev/null
refusal "keycloak empty (no realm table)"
sql "create table public.realm (id text)" keycloak >/dev/null; sql "alter table public.realm owner to keycloak" keycloak >/dev/null
refusal "keycloak with an empty realm table"
sql "insert into public.realm values ('made-up')" keycloak >/dev/null
run_setup; show "$OUT"
check "keycloak holding a realm beside the set-aside database: it runs (exit 0), reconciling keycloak only" "$RC $(has "$OUT" "reconciling keycloak only")" "0 yes"
sql "drop database keycloak" >/dev/null; sql "drop database $SAVED" >/dev/null
run_setup
check "after both are dropped, a run creates keycloak again" "$RC $(sql "select count(*) from pg_database where datname = 'keycloak'")" "0 1"

echo "Case E: the server's log"
pglog="$(docker logs "$DB" 2>&1)"
check "every statement is logged (the log shows the CREATE DATABASE of the setup)" "$(has "$pglog" "CREATE DATABASE keycloak OWNER keycloak")" yes
check "  ... and holds none of the passwords" "$(leaks "$pglog")" 0

echo "== Keycloak on the throwaway database"
# The passwords go by name: KC_DB_PASSWORD and KC_BOOTSTRAP_ADMIN_PASSWORD are set in docker's environment only.
start_keycloak() {
  KC_DB_PASSWORD="$KEYCLOAK_DB_PASSWORD" KC_BOOTSTRAP_ADMIN_PASSWORD="$KEYCLOAK_BOOTSTRAP_ADMIN_PASSWORD" \
    docker run -d --name "$KC" --network "$NET" --network-alias keycloak --memory 1536m --cpus 2 \
    -e KC_DB_URL=jdbc:postgresql://db:5432/keycloak -e KC_DB_USERNAME=keycloak -e KC_DB_PASSWORD \
    -e KC_HTTP_ENABLED=true -e KC_HOSTNAME="$KC_PUBLIC" -e KC_HOSTNAME_ADMIN="$KC_ADMIN" \
    -e KC_HOSTNAME_BACKCHANNEL_DYNAMIC=true -e KC_BOOTSTRAP_ADMIN_USERNAME="$BOOT_USER" -e KC_BOOTSTRAP_ADMIN_PASSWORD \
    -e JAVA_OPTS_KC_HEAP="$KC_HEAP" "$IMG_KC" >/dev/null || die "could not start $KC"
  local t0=$SECONDS
  until docker exec "$KC" bash -c "$HEALTH" 2>/dev/null; do
    [ $((SECONDS - t0)) -lt 240 ] || die "$KC did not become ready within 240 s"
    sleep 2
  done
  echo "  ....  $KC ready after $((SECONDS - t0)) s"
}
start_keycloak

# REALM_ENV: the driver's environment; the two passwords go by name only.
# Since package 2 the driver also applies the realm scripts and reconciles the client bi-platform (scripts/test-realm.sh
# tests that part); it needs the app's public URL and the client secret.
REALM_ENV=(-e KEYCLOAK_URL=http://keycloak:8080/auth -e KEYCLOAK_ADMIN_URL="$KC_ADMIN" -e KEYCLOAK_ADMIN_USERNAME="$ADMIN_USER"
  -e KEYCLOAK_ADMIN_PASSWORD -e KEYCLOAK_BOOTSTRAP_ADMIN_USERNAME="$BOOT_USER" -e KEYCLOAK_BOOTSTRAP_ADMIN_PASSWORD
  -e CUBEBI_PUBLIC_URL="${KC_PUBLIC%/auth}" -e KEYCLOAK_DIRECTORY_CLIENT_SECRET -e KEYCLOAK_PLATFORM_CLIENT_SECRET -e CUBEBI_FIRST_ADMIN_PASSWORD)
TMPFS=(--tmpfs /run/cubebi-kcadm:uid=1000,gid=0,mode=0700)
# run_driver [extra docker run options...]: one run of the realm driver, in the foreground; sets OUT and RC.
run_driver() {
  RC=0
  OUT="$(docker run --rm --name "$REALM" --network "$NET" --memory 512m "$@" "${REALM_ENV[@]}" "${DRIVER_IMG:-$IMG_REALM}" 2>&1)" || RC=$?
  ALL_OUTPUT+="$OUT"$'\n'
}
# kcq <password> <kcadm get arguments...>: a read through kcadm.sh inside Keycloak's container, signed in on the fly
# (--no-config: no file), the password passed by name.
kcq() {
  local pw="$1"; shift
  KC_CLI_PASSWORD="$pw" docker exec -e KC_CLI_PASSWORD "$KC" /opt/keycloak/bin/kcadm.sh get "$@" --no-config \
    --server http://localhost:8080/auth --realm master --user "$ADMIN_USER" </dev/null 2>/dev/null
}
# master_state <password>: master's users (names and attributes) and its frontendUrl.
master_state() {
  kcq "$1" users -r master --fields username,attributes --format csv --noquotes | LC_ALL=C sort
  kcq "$1" realms/master --fields 'attributes(frontendUrl)' --format csv --noquotes
}
# cmdlines <container>: the command lines of every process in the container, one per line (read inside it).
cmdlines() { docker exec "$1" sh -c 'for f in /proc/[0-9]*/cmdline; do tr "\0" " " <"$f" 2>/dev/null; echo; done' 2>/dev/null; }

echo "Case F: the driver refuses a kcadm.sh folder that is missing or not a tmpfs mount"
run_driver; show "$OUT"
check "no folder: it exits 2, saying so, before signing in" "$RC $(has "$OUT" "not a writable folder") $(has "$OUT" "signed in")" "2 yes no"
run_driver -e KCADM_CONFIG_DIR=/tmp; show "$OUT"
check "a folder on the container's disk (/tmp): it exits 2, saying it is not a tmpfs mount, before signing in" \
  "$RC $(has "$OUT" "not a tmpfs mount") $(has "$OUT" "signed in")" "2 yes no"

echo "Case G: a first run, the process lists sampled while it runs"
docker run -d --name "$REALM" --network "$NET" --memory 512m "${TMPFS[@]}" "${REALM_ENV[@]}" "$IMG_REALM" >/dev/null ||
  die "could not start $REALM"
samples=0; seen_kcadm=0; sample_leaks=0; procs=0
while [ "$(docker inspect -f '{{.State.Running}}' "$REALM" 2>/dev/null)" = true ]; do
  realm_lines="$(cmdlines "$REALM")"
  lines="$realm_lines"$'\n'"$(cmdlines "$KC")"$'\n'"$(cmdlines "$DB")"$'\n'"$(ps -eww -o args= 2>/dev/null)"
  samples=$((samples + 1)); procs=$((procs + $(printf '%s\n' "$lines" | grep -c .)))
  case "$realm_lines" in *KcAdmMain*) seen_kcadm=$((seen_kcadm + 1)) ;; esac
  sample_leaks=$((sample_leaks + $(leaks "$lines")))
done
RC="$(docker wait "$REALM")"; OUT="$(docker logs "$REALM" 2>&1)"; ALL_OUTPUT+="$OUT"$'\n'
docker rm -fv "$REALM" >/dev/null
show "$OUT"
check "it exits 0" "$RC" 0
check "it signed in as the bootstrap admin, created the administrator and removed one temporary admin" \
  "$(has "$OUT" "as the bootstrap admin $BOOT_USER") $(has "$OUT" "created the administrator $ADMIN_USER") $(has "$OUT" "temporary admins removed from master: 1")" "yes yes yes"
check "the process lists (realm, Keycloak, Postgres, host) were sampled while kcadm.sh ran" \
  "$([ "$seen_kcadm" -gt 0 ] && echo yes || echo no)" yes
echo "  ....  $samples samples, $procs command lines read, $seen_kcadm samples with kcadm.sh running"
check "  ... and no command line in any sample holds a password" "$sample_leaks" 0
st1="$(master_state "$KEYCLOAK_ADMIN_PASSWORD")"
check "the administrator signs in; master has it and no temporary admin" \
  "$(printf '%s\n' "$st1" | grep -c "^$ADMIN_USER") $(printf '%s\n' "$st1" | grep -c "^$BOOT_USER") $(printf '%s\n' "$st1" | grep -c is_temporary_admin)" "1 0 0"
check "master's frontendUrl is the admin URL" "$(printf '%s\n' "$st1" | tail -n 1)" "$KC_ADMIN"

echo "Case H: a second run changes nothing"
run_driver "${TMPFS[@]}"; show "$OUT"
check "it exits 0, signed in as the administrator, nothing to remove" \
  "$RC $(has "$OUT" "as the administrator $ADMIN_USER.") $(has "$OUT" "bootstrap admin") $(has "$OUT" "removed from master: 0")" "0 yes no yes"
check "master's users and frontendUrl are unchanged" "$(master_state "$KEYCLOAK_ADMIN_PASSWORD")" "$st1"

echo "Case I: rotating the administrator's password (ADR 0022)"
OLD_ADMIN_PW="$KEYCLOAK_ADMIN_PASSWORD"; KEYCLOAK_ADMIN_PASSWORD="$(rand)"; remember "$KEYCLOAK_ADMIN_PASSWORD"
run_driver "${TMPFS[@]}"; show "$OUT"
check "changed in the environment alone: refused (exit 1), naming the rotation path" "$RC $(has "$OUT" "ADR 0022")" "1 yes"
check "  ... and nothing changed: the old password still signs in, master as before" "$(master_state "$OLD_ADMIN_PW")" "$st1"
# Path 1: in Keycloak first (as the console would, here with kcadm.sh as the administrator, the new password on
# stdin), then in the environment.
id="$(kcq "$OLD_ADMIN_PW" users -r master -q username="$ADMIN_USER" -q exact=true --fields id --format csv --noquotes)"
RC=0
OUT="$(printf '{"type":"password","temporary":false,"value":"%s"}' "$KEYCLOAK_ADMIN_PASSWORD" |
  KC_CLI_PASSWORD="$OLD_ADMIN_PW" docker exec -i -e KC_CLI_PASSWORD "$KC" /opt/keycloak/bin/kcadm.sh update \
  "users/$id/reset-password" -r master -f - --no-config --server http://localhost:8080/auth --realm master \
  --user "$ADMIN_USER" 2>&1)" || RC=$?
show "$OUT"
check "the administrator's password is changed in Keycloak (as the console would), exit 0" "$RC" 0
run_driver "${TMPFS[@]}"; show "$OUT"
check "changed in Keycloak first, then in the environment: the next run passes as the administrator" \
  "$RC $(has "$OUT" "as the administrator $ADMIN_USER.")" "0 yes"
# Path 2: kc.sh bootstrap-admin with Keycloak stopped, then the new password in the environment.
OLD_ADMIN_PW="$KEYCLOAK_ADMIN_PASSWORD"; KEYCLOAK_ADMIN_PASSWORD="$(rand)"; remember "$KEYCLOAK_ADMIN_PASSWORD"
docker stop "$KC" >/dev/null && docker rm -fv "$KC" >/dev/null
RC=0
# As ADR 0022 writes it: the container has the service's environment (KC_BOOTSTRAP_ADMIN_USERNAME and
# KC_BOOTSTRAP_ADMIN_PASSWORD among it), and --password:env names KC_BOOTSTRAP_ADMIN_PASSWORD.
OUT="$(KC_DB_PASSWORD="$KEYCLOAK_DB_PASSWORD" KC_BOOTSTRAP_ADMIN_PASSWORD="$KEYCLOAK_BOOTSTRAP_ADMIN_PASSWORD" \
  docker run --rm --name "$PFX-bootstrap" --network "$NET" --memory 1536m \
  -e KC_DB_URL=jdbc:postgresql://db:5432/keycloak -e KC_DB_USERNAME=keycloak -e KC_DB_PASSWORD \
  -e KC_BOOTSTRAP_ADMIN_USERNAME="$BOOT_USER" -e KC_BOOTSTRAP_ADMIN_PASSWORD \
  "$IMG_KC" bootstrap-admin user --optimized --no-prompt --username "$BOOT_USER" \
  --password:env KC_BOOTSTRAP_ADMIN_PASSWORD 2>&1)" || RC=$?
ALL_OUTPUT+="$OUT"$'\n'
check "kc.sh bootstrap-admin user --password:env KC_BOOTSTRAP_ADMIN_PASSWORD, Keycloak stopped: exit 0" "$RC" 0
[ "$RC" -eq 0 ] || show "$(printf '%s\n' "$OUT" | tail -n 15)"
start_keycloak
run_driver "${TMPFS[@]}"; show "$OUT"
check "the next run signs in as the temporary admin, sets the new password and removes the temporary admin" \
  "$RC $(has "$OUT" "as the bootstrap admin $BOOT_USER") $(has "$OUT" "set the password of $ADMIN_USER") $(has "$OUT" "removed from master: 1")" \
  "0 yes yes yes"
check "the new password signs in, the old one is refused, master as before" \
  "$(master_state "$KEYCLOAK_ADMIN_PASSWORD") $(kcq "$OLD_ADMIN_PW" realms/master --fields realm --format csv --noquotes | grep -c '^master$')" "$st1 0"

echo "Case K: a failed search for temporary admins fails the driver (G1 review of package 1, S4)"
# A kcadm.sh that fails every search for a temporary admin (by the bootstrap admin's name, or by the mark) and hands
# everything else to the real one, built into a throwaway image FROM the realm image; then a user named like the
# bootstrap admin, created by the administrator, which the driver must find.
FAILING_KCADM='#!/bin/bash
case " $* " in
  *" get users "*"username='"$BOOT_USER"' "* | *" get users "*is_temporary_admin*) echo "made-up failure of a user search" >&2; exit 1 ;;
esac
exec /opt/keycloak/bin/kcadm-real.sh "$@"'
FAILING_DOCKERFILE="FROM $IMG_REALM
USER 0
ARG FAILING_KCADM
RUN mv /opt/keycloak/bin/kcadm.sh /opt/keycloak/bin/kcadm-real.sh && printf '%s\n' \"\$FAILING_KCADM\" >/opt/keycloak/bin/kcadm.sh && chmod 755 /opt/keycloak/bin/kcadm.sh
USER 1000"
printf '%s\n' "$FAILING_DOCKERFILE" | FAILING_KCADM="$FAILING_KCADM" docker build -q --build-arg FAILING_KCADM \
  -t "$IMG_REALM_FAILING" - >/dev/null || die "the build of $IMG_REALM_FAILING failed"
RC=0
OUT="$(printf '{"username":"%s","enabled":true}' "$BOOT_USER" |
  KC_CLI_PASSWORD="$KEYCLOAK_ADMIN_PASSWORD" docker exec -i -e KC_CLI_PASSWORD "$KC" /opt/keycloak/bin/kcadm.sh create users \
  -r master -f - --no-config --server http://localhost:8080/auth --realm master --user "$ADMIN_USER" 2>&1)" || RC=$?
show "$OUT"
check "a user named $BOOT_USER is created in master by the administrator" "$RC" 0
DRIVER_IMG="$IMG_REALM_FAILING" run_driver "${TMPFS[@]}"; show "$OUT"
check "with the searches failing: the driver exits non-zero, says the search failed, and does not say none is left" \
  "$([ "$RC" -ne 0 ] && echo non-zero || echo "exit $RC") $(has "$OUT" "search for temporary admins in master failed") $(has "$OUT" "none is left")" \
  "non-zero yes no"
check "  ... and the user named $BOOT_USER is still in master" \
  "$(kcq "$KEYCLOAK_ADMIN_PASSWORD" users -r master -q username="$BOOT_USER" -q exact=true --fields username --format csv --noquotes)" "$BOOT_USER"
run_driver "${TMPFS[@]}"; show "$OUT"
check "the next run, with the real kcadm.sh, removes it (exit 0, removed: 1), and master is as before" \
  "$RC $(has "$OUT" "removed from master: 1") $(master_state "$KEYCLOAK_ADMIN_PASSWORD" | sha256sum)" \
  "0 yes $(printf '%s\n' "$st1" | sha256sum)"

echo "Case J: no password in any log or output"
check "Keycloak's log holds none" "$(leaks "$(docker logs "$KC" 2>&1)")" 0
# This Postgres logs every statement with its values (log_statement=all, for case E). Keycloak keeps the client secret
# of bi-platform in its database in plain text, so that one value is in this log by design of the test; cubebi-db logs
# no statement (ADR 0023), and scripts/test-realm.sh checks a Postgres that logs as cubebi-db does for every secret.
pg_passwords=(); for v in "${SECRETS[@]}"; do [ "$v" = "$KEYCLOAK_PLATFORM_CLIENT_SECRET" ] || [ "$v" = "$KEYCLOAK_DIRECTORY_CLIENT_SECRET" ] || pg_passwords+=("$v"); done
check "Postgres's log (every statement) holds none of the passwords" \
  "$(docker logs "$DB" 2>&1 | grep -cF -f /dev/fd/3 3< <(printf '%s\n' "${pg_passwords[@]}") || true)" 0
check "the outputs of every setup, driver and bootstrap run hold none" "$(leaks "$ALL_OUTPUT")" 0

echo
echo "Keycloak tests: $passes passed, $failures failed."
[ "$failures" -eq 0 ]
