#!/usr/bin/env bash
# Shared by the standalone YAML and scheduled file tests. The caller supplies
# a private model directory and owns the cleanup trap for the three containers.
start_sample_warehouse() {
  local model_dir=$1
  local postgres cubestore cubejs image i cube_options
  # The scheduled dashboard uses a relative date range. Certified draft
  # examples use a fixed anchor so their independent answers stay stable.
  local anchor=2026-12-02
  if [[ ${2:-} == --refresh ]]; then anchor=$(date -u +%F); fi
  postgres=$(awk '$1=="image:" && $2 ~ /^postgres:/ {print $2;exit}' docker-compose.yml)
  cubestore=$(awk '$1=="image:" && $2 ~ /^cubejs\/cubestore:/ {print $2;exit}' docker-compose.yml)
  cubejs=$(awk '$1=="FROM" && $2 ~ /^cubejs\/cube:/ {print $2;exit}' cube/Dockerfile)
  nodeimage=$(awk '$1=="FROM" && $2 ~ /^node:/ {print $2;exit}' platform/Dockerfile)
  for image in "$postgres" "$cubestore" "$cubejs" "$nodeimage"; do
    if [[ ! $image =~ @sha256:[0-9a-f]{64}$ ]]; then echo 'Missing pinned sample warehouse image.' >&2; exit 1; fi
    docker image inspect "$image" >/dev/null 2>&1 || docker pull -q "$image" >/dev/null
  done

  # Short-lived credentials belong exclusively to this sample warehouse.
  sample_secret() { node -e "process.stdout.write(require('node:crypto').randomBytes(32).toString('hex'))"; }
  POSTGRES_PASSWORD=$(sample_secret)
  CUBEJS_DB_PASS=$(sample_secret)
  CUBEJS_API_SECRET=$(sample_secret)
  export POSTGRES_PASSWORD CUBEJS_DB_PASS CUBEJS_API_SECRET
  common=(--rm --read-only --cap-drop ALL --security-opt=no-new-privileges --pids-limit 1024 --cpus 2
    --tmpfs /tmp:rw,nosuid,nodev,mode=1777,size=128m --no-healthcheck)
  echo 'Starting an isolated sample warehouse.'
  db=$(docker run -d "${common[@]}" --network none --add-host cube:127.0.0.1 --add-host mailpit:127.0.0.1 --user 70:70 --memory 2g \
    --tmpfs /var/lib/postgresql/data:rw,nosuid,nodev,uid=70,gid=70,mode=0700,size=768m \
    --tmpfs /var/run/postgresql:rw,nosuid,nodev,uid=70,gid=70,mode=0775,size=8m \
    -e POSTGRES_USER=owner -e POSTGRES_DB=warehouse -e POSTGRES_PASSWORD -e CUBEJS_DB_PASS \
    "$postgres" -c listen_addresses=127.0.0.1)
  for i in {1..60}; do
    if docker exec "$db" pg_isready -q -h 127.0.0.1 -U owner -d warehouse; then break; fi
    if [[ $i == 60 || $(docker inspect --format '{{.State.Running}}' "$db") != true ]]; then
      echo 'Isolated PostgreSQL did not start.' >&2; exit 1
    fi
    sleep 1
  done
  {
    cat <<'SQL'
\getenv reader CUBEJS_DB_PASS
CREATE ROLE cube_reader LOGIN PASSWORD :'reader';
SQL
    cat db/init/sql/warehouse.sql
  } | docker exec -i "$db" psql -Xq -v ON_ERROR_STOP=1 -v anchor="$anchor" -U owner -d warehouse >/dev/null

  common+=(--network "container:$db")
  store=$(docker run -d "${common[@]}" --user 10001:10001 --memory 4g \
    --tmpfs /cube/data:rw,nosuid,nodev,uid=10001,gid=10001,mode=0700,size=512m \
    --tmpfs /cube/.cubestore:rw,nosuid,nodev,uid=10001,gid=10001,mode=0700,size=128m \
    -e CUBESTORE_SERVER_NAME=127.0.0.1:9999 -e CUBESTORE_SELECT_WORKERS=0 \
    -e CUBESTORE_EVENT_LOOP_WORKER_THREADS=4 -e CUBESTORE_DATA_DIR=/cube/data -e CUBESTORE_TELEMETRY=false "$cubestore")
  cube_options=( -d "${common[@]}" --user 1000:1000 --memory 4g \
    -v "$model_dir/cube.js:/cube/conf/cube.js:ro" -v "$model_dir/model:/cube/conf/model:ro" \
    -e CUBEJS_TELEMETRY=false -e CUBEJS_DEV_MODE=false -e CUBEJS_LOG_LEVEL=warn \
    -e CUBEJS_DEFAULT_API_SCOPES=meta,data -e CUBEJS_API_SECRET -e CUBEJS_DB_TYPE=postgres \
    -e CUBEJS_DB_HOST=127.0.0.1 -e CUBEJS_DB_NAME=warehouse -e CUBEJS_DB_USER=cube_reader \
    -e CUBEJS_DB_PASS -e CUBEJS_CUBESTORE_HOST=127.0.0.1 -e CUBEJS_SCHEDULED_REFRESH_TIMEZONES=UTC)
  cube=$(docker run "${cube_options[@]}" -e CUBEJS_REFRESH_WORKER=false -e CUBEJS_PG_SQL_PORT=15432 "$cubejs")
  if [[ ${2:-} == --refresh || ${2:-} == --eval ]]; then
    refresh=$(docker run "${cube_options[@]}" -e CUBEJS_REFRESH_WORKER=true -e PORT=4001 -e CUBEJS_PG_SQL_PORT=15433 "$cubejs")
  fi
}
