#!/bin/sh
# Runs once, on first start of an empty data volume.
set -eu

# Last day of the sample data. Set SEED_ANCHOR_DATE (YYYY-MM-DD) to reproduce a dataset exactly.
# Validated before anything is created: a bad value must fail loudly, not seed a different dataset.
ANCHOR="${SEED_ANCHOR_DATE:-$(date -u +%F)}"
if ! printf '%s' "$ANCHOR" | grep -Eq '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'; then
  echo "SEED_ANCHOR_DATE must look like YYYY-MM-DD; got: $ANCHOR" >&2
  exit 1
fi
psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname postgres -v anchor="$ANCHOR" -At <<'SQL' > /dev/null
SELECT :'anchor'::date;
SQL

# Passwords are read from the environment inside psql (\getenv), not passed as command-line
# arguments, which every user on the host could read while the command runs.
psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname postgres <<'SQL'
\getenv cube_pw CUBE_READER_PASSWORD
\getenv app_pw APP_DB_PASSWORD
CREATE ROLE cube_reader LOGIN PASSWORD :'cube_pw';
CREATE ROLE bi_app      LOGIN PASSWORD :'app_pw';
CREATE DATABASE warehouse OWNER cubebi_admin;
CREATE DATABASE bi_app    OWNER bi_app;
REVOKE ALL ON DATABASE warehouse FROM PUBLIC;
REVOKE ALL ON DATABASE bi_app    FROM PUBLIC;
GRANT CONNECT ON DATABASE warehouse TO cube_reader;
GRANT CONNECT, TEMP ON DATABASE bi_app TO bi_app;
SQL

echo "Seeding sample warehouse with anchor date $ANCHOR"
psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname warehouse \
  -v anchor="$ANCHOR" -f /docker-entrypoint-initdb.d/sql/warehouse.sql

# The bi_app database is left empty here, owned by bi_app. Its tables are created by the migrations in
# platform/migrations, which the one-shot cubebi-migrate container applies as bi_app before the platform starts.

# Last step: the marker the container health check looks for. If anything above failed or was
# interrupted, the marker is missing and the database stays "unhealthy" instead of looking fine
# with a half-built schema.
psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname postgres -v anchor="$ANCHOR" <<'SQL'
CREATE TABLE cubebi_init_complete (completed_at timestamptz NOT NULL DEFAULT now(), seed_anchor date NOT NULL);
INSERT INTO cubebi_init_complete (seed_anchor) VALUES (:'anchor'::date);
SQL
