#!/bin/sh
# cubebi-db-setup (ADR 0022, task 1.2.1): Keycloak's role and database in cubebi-db, and the read role cubebi_ops of
# bi_app (ADR 0038, task 1.1.9), run as cubebi_admin on every `docker compose up`, before cubebi-keycloak starts.
# Idempotent: a second run changes nothing.
#   - role keycloak (LOGIN, nothing else) created if missing; its password reconciled with KEYCLOAK_DB_PASSWORD on
#     every run (set when the role cannot sign in with it), so a rotation in .env reaches the database at the next
#     deploy (rule 4 of the 1.2 plan);
#   - database keycloak, owned by keycloak, created if missing;
#   - CONNECT (and every other database privilege) on keycloak revoked from PUBLIC; on bi_app and warehouse revoked
#     from keycloak;
#   - role cubebi_ops (LOGIN, no password, nothing else) created if missing, its attributes and the missing password set
#     again on every run; its read grants on bi_app (CONNECT, USAGE on public, SELECT on every table and sequence there,
#     now and later) given by bi_app itself, in one session under the migration runner's advisory lock.
# It refuses, with a non-zero exit and nothing created or changed, while a database named keycloak_saved_... exists
# (a restore of the keycloak database that was not finished, docs/runbooks/backup-restore.md) and keycloak is missing
# or holds no realm: a new, empty keycloak would otherwise hide the half-done restore behind a fresh realm.
#
# Secrets (rule 1 of the 1.2 plan): the passwords come from the environment (PGPASSWORD for cubebi_admin,
# KEYCLOAK_DB_PASSWORD for the role keycloak, APP_DB_PASSWORD to sign in as bi_app). psql reads the role's password with \getenv, never from a command line, and the
# one statement that carries it runs in a transaction with the server's statement logging and error-statement logging
# switched off, so a failure cannot write it to cubebi-db's log. Nothing here prints a password.
# Needs: PGHOST, PGUSER, PGPASSWORD, KEYCLOAK_DB_PASSWORD, APP_DB_PASSWORD (docker-compose.yml).
set -eu

say() { printf 'cubebi-db-setup: %s\n' "$*"; }
die() { printf 'cubebi-db-setup: %s\n' "$1" >&2; exit "${2:-1}"; }

[ -n "${KEYCLOAK_DB_PASSWORD:-}" ] || die "KEYCLOAK_DB_PASSWORD is empty or unset; nothing was changed." 2
[ -n "${PGPASSWORD:-}" ] || die "PGPASSWORD (cubebi_admin's password) is empty or unset; nothing was changed." 2
[ -n "${APP_DB_PASSWORD:-}" ] || die "APP_DB_PASSWORD (bi_app's password) is empty or unset; nothing was changed." 2

# q <database> <sql>: one value, unaligned. -X: no ~/.psqlrc. Errors are terse (no statement excerpt).
q() { psql -X -q -v ON_ERROR_STOP=1 -v VERBOSITY=terse -At -d "$1" -c "$2"; }

# Wait briefly for the server (docker-compose.yml already waits for cubebi-db to be healthy).
n=0
until q postgres "select 1" >/dev/null 2>&1; do
  n=$((n + 1)); [ "$n" -lt 30 ] || die "cubebi-db does not answer as cubebi_admin; nothing was changed."
  sleep 2
done

# ---- The refusal: a set-aside keycloak database beside a missing or empty keycloak ------------------------------------
saved="$(q postgres "select coalesce(string_agg(datname, ' ' order by datname), '') from pg_database where datname like 'keycloak\_saved\_%'")"
has_db="$(q postgres "select count(*) from pg_database where datname = 'keycloak'")"
if [ -n "$saved" ]; then
  why=""
  if [ "$has_db" = 0 ]; then
    why="database keycloak does not exist"
  else
    has_table="$(q keycloak "select count(*) from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relname = 'realm' and c.relkind = 'r'")"
    if [ "$has_table" = 0 ]; then
      why="database keycloak holds no realm (it has no realm table)"
    else
      realms="$(q keycloak "select count(*) from public.realm")"
      [ "$realms" != 0 ] || why="database keycloak holds no realm (its realm table is empty)"
    fi
  fi
  if [ -n "$why" ]; then
    say "REFUSED: a set-aside Keycloak database exists ($saved) and $why." >&2
    say "A restore of the keycloak database was not finished. Finish it, or put the set-aside database back (see the" >&2
    say "restore runbook, docs/runbooks/backup-restore.md); then deploy again." >&2
    die "Nothing was created or changed." 3
  fi
  say "a set-aside Keycloak database exists ($saved) beside a keycloak that holds a realm: reconciling keycloak only."
fi

# ---- The role, with its password from the environment ----------------------------------------------------------------
# Created without a password if missing; its attributes set (no secret in these statements).
psql -X -q -v ON_ERROR_STOP=1 -v VERBOSITY=terse -d postgres <<'SQL'
SELECT 'CREATE ROLE keycloak' WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'keycloak') \gexec
ALTER ROLE keycloak WITH LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS;
SQL
# The password is set only when the role cannot already sign in with KEYCLOAK_DB_PASSWORD (to the database postgres,
# which every role may connect to), so a second run changes nothing. A refused attempt is logged by the server as a
# failed authentication for keycloak, without the password.
if PGPASSWORD="$KEYCLOAK_DB_PASSWORD" psql -X -q -At -U keycloak -d postgres -c "select 1" >/dev/null 2>&1; then
  say "role keycloak already signs in with KEYCLOAK_DB_PASSWORD; its password is unchanged."
else
  psql -X -q -v ON_ERROR_STOP=1 -v VERBOSITY=terse -d postgres <<'SQL'
\getenv kc_pw KEYCLOAK_DB_PASSWORD
BEGIN;
-- This transaction carries a password: no statement, error statement or slow statement is logged by the server.
SET LOCAL log_statement = 'none';
SET LOCAL log_min_error_statement = 'panic';
SET LOCAL log_min_duration_statement = -1;
ALTER ROLE keycloak WITH PASSWORD :'kc_pw';
COMMIT;
SQL
  say "set the password of role keycloak from KEYCLOAK_DB_PASSWORD."
fi

# ---- The database and its privileges ---------------------------------------------------------------------------------
psql -X -q -v ON_ERROR_STOP=1 -v VERBOSITY=terse -d postgres <<'SQL'
SELECT 'CREATE DATABASE keycloak OWNER keycloak' WHERE NOT EXISTS (SELECT 1 FROM pg_database WHERE datname = 'keycloak') \gexec
REVOKE ALL ON DATABASE keycloak FROM PUBLIC;
SELECT format('REVOKE ALL ON DATABASE %I FROM keycloak', datname) FROM pg_database WHERE datname IN ('bi_app', 'warehouse') ORDER BY datname \gexec
SQL

owner="$(q postgres "select pg_get_userbyid(datdba) from pg_database where datname = 'keycloak'")"
[ "$owner" = keycloak ] || die "database keycloak is owned by '$owner', not keycloak; fix by hand (ALTER DATABASE keycloak OWNER TO keycloak)." 4
say "role keycloak and database keycloak are in place (CONNECT revoked from PUBLIC on keycloak, and from keycloak on bi_app and warehouse)."

# ---- The read role of bi_app (ADR 0038) ------------------------------------------------------------------------------
# No password: the scripts reach the role over the container's local socket, and the host rule of the published port
# (scram-sha-256) can then never let it in. Set again on every run, so a role made by hand is corrected.
psql -X -q -v ON_ERROR_STOP=1 -v VERBOSITY=terse -d postgres <<'SQL'
SELECT 'CREATE ROLE cubebi_ops' WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'cubebi_ops') \gexec
ALTER ROLE cubebi_ops WITH LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS PASSWORD NULL;
SQL
# The grants, as bi_app (the owner), never as cubebi_admin. The lock is the migration runner's (LOCK_KEY in
# platform/src/migrate.ts): cubebi-migrate starts beside this container, and without the lock a table it creates between
# the two kinds of grant would stay unreadable. The default privileges name no schema on purpose: an entry bound to
# public would follow that schema when a restore renames it aside. Fails closed: without the grants there is no exit 0.
rc=0
out="$(PGPASSWORD="$APP_DB_PASSWORD" psql -X -q -At -v ON_ERROR_STOP=1 -v VERBOSITY=terse -U bi_app -d bi_app 2>&1 <<'SQL'
SET lock_timeout = '10min';
SELECT pg_advisory_lock(109355813134953);
BEGIN;
GRANT CONNECT ON DATABASE bi_app TO cubebi_ops;
GRANT USAGE ON SCHEMA public TO cubebi_ops;
GRANT SELECT ON ALL TABLES IN SCHEMA public TO cubebi_ops;
GRANT SELECT ON ALL SEQUENCES IN SCHEMA public TO cubebi_ops;
ALTER DEFAULT PRIVILEGES FOR ROLE bi_app GRANT SELECT ON TABLES TO cubebi_ops;
ALTER DEFAULT PRIVILEGES FOR ROLE bi_app GRANT SELECT ON SEQUENCES TO cubebi_ops;
COMMIT;
SQL
)" || rc=$?
if [ "$rc" -ne 0 ]; then
  case "$out" in
    *"lock timeout"*) die "the migrations (cubebi-migrate) still hold their lock on bi_app after 10 minutes, so cubebi_ops has no new grants. Look at cubebi-migrate's log, then run the same docker compose up again." 6 ;;
  esac
  printf '%s\n' "$out" >&2
  die "the grants of cubebi_ops on bi_app could not be made as bi_app (is APP_DB_PASSWORD the role's password?)." 5
fi
say "role cubebi_ops is in place (no password; reads bi_app, writes nothing)."
