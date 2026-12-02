#!/bin/sh
# Runs once, on first start of an empty data volume.
set -eu

psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname postgres \
  -v cube_pw="$CUBE_READER_PASSWORD" -v app_pw="$APP_DB_PASSWORD" <<'SQL'
CREATE ROLE cube_reader LOGIN PASSWORD :'cube_pw';
CREATE ROLE bi_app      LOGIN PASSWORD :'app_pw';
CREATE DATABASE warehouse OWNER cubebi_admin;
CREATE DATABASE bi_app    OWNER bi_app;
REVOKE ALL ON DATABASE warehouse FROM PUBLIC;
REVOKE ALL ON DATABASE bi_app    FROM PUBLIC;
GRANT CONNECT ON DATABASE warehouse TO cube_reader;
GRANT CONNECT, TEMP ON DATABASE bi_app TO bi_app;
SQL

psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname warehouse \
  -f /docker-entrypoint-initdb.d/sql/warehouse.sql

psql -v ON_ERROR_STOP=1 --username bi_app --dbname bi_app \
  -f /docker-entrypoint-initdb.d/sql/app.sql
