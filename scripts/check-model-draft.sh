#!/usr/bin/env bash
# Compile a downloaded standalone view with the repository's pinned Cube.
# All containers share the loopback of a fresh --network none namespace.
# No application stack, Docker socket mount, host ports, .env or live database.
set -euo pipefail
umask 077
usage() {
  echo 'Usage: scripts/check-model-draft.sh {sales|orders_overview} FILE.yml'
}
if [[ $# == 1 && $1 == --help ]]; then usage; exit 0; fi
if [[ $# != 2 || ( $1 != sales && $1 != orders_overview ) ]]; then usage >&2; exit 2; fi
view=$1
file=$2
if [[ $file != /* ]]; then file=$PWD/$file; fi
cd "$(dirname "$0")/.."
if [[ ! -f platform/dist/modelDraft.js || ! -f platform/dist/cubeIdentity.js || ! -d platform/node_modules ]]; then
  echo 'Build the platform first with npm --prefix platform ci and npm --prefix platform run build.' >&2
  exit 2
fi

work=$(mktemp -d)
db='' store='' cube=''
cleanup() {
  local rc=$? id
  trap - EXIT
  for id in "$cube" "$store" "$db"; do
    if [[ -n $id ]] && ! docker stop --time 5 "$id" >/dev/null 2>&1 && docker container inspect "$id" >/dev/null 2>&1; then
      echo "Could not stop isolated draft check container $id" >&2
      rc=1
    fi
  done
  rm -rf -- "$work"
  exit "$rc"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM HUP

# Prepare only the approved export. Never mount an operator's download directory.
node tests/model-draft/prepare.mjs "$view" "$file" "$work"
postgres=$(awk '$1=="image:" && $2 ~ /^postgres:/ {print $2;exit}' docker-compose.yml)
cubestore=$(awk '$1=="image:" && $2 ~ /^cubejs\/cubestore:/ {print $2;exit}' docker-compose.yml)
cubejs=$(awk '$1=="FROM" && $2 ~ /^cubejs\/cube:/ {print $2;exit}' cube/Dockerfile)
nodeimage=$(awk '$1=="FROM" && $2 ~ /^node:/ {print $2;exit}' platform/Dockerfile)
for image in "$postgres" "$cubestore" "$cubejs" "$nodeimage"; do
  if [[ ! $image =~ @sha256:[0-9a-f]{64}$ ]]; then echo 'Missing pinned draft check image.' >&2; exit 1; fi
  docker image inspect "$image" >/dev/null 2>&1 || docker pull -q "$image" >/dev/null
done

# Short-lived credentials belong exclusively to this sample warehouse.
draft_secret() { node -e "process.stdout.write(require('node:crypto').randomBytes(32).toString('hex'))"; }
POSTGRES_PASSWORD=$(draft_secret)
CUBEJS_DB_PASS=$(draft_secret)
CUBEJS_API_SECRET=$(draft_secret)
export POSTGRES_PASSWORD CUBEJS_DB_PASS CUBEJS_API_SECRET
common=(--rm --read-only --cap-drop ALL --security-opt=no-new-privileges --pids-limit 1024 --cpus 2
  --tmpfs /tmp:rw,nosuid,nodev,mode=1777,size=128m --no-healthcheck)
echo 'Starting an isolated sample warehouse.'
db=$(docker run -d "${common[@]}" --network none --user 70:70 --memory 2g \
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
} | docker exec -i "$db" psql -Xq -v ON_ERROR_STOP=1 -v anchor=2026-12-02 -U owner -d warehouse >/dev/null

common+=(--network "container:$db")
store=$(docker run -d "${common[@]}" --user 10001:10001 --memory 4g \
  --tmpfs /cube/data:rw,nosuid,nodev,uid=10001,gid=10001,mode=0700,size=512m \
  --tmpfs /cube/.cubestore:rw,nosuid,nodev,uid=10001,gid=10001,mode=0700,size=128m \
  -e CUBESTORE_SERVER_NAME=127.0.0.1:9999 -e CUBESTORE_SELECT_WORKERS=0 \
  -e CUBESTORE_EVENT_LOOP_WORKER_THREADS=4 -e CUBESTORE_DATA_DIR=/cube/data -e CUBESTORE_TELEMETRY=false "$cubestore")
cube=$(docker run -d "${common[@]}" --user 1000:1000 --memory 4g \
  -v "$work/cube.js:/cube/conf/cube.js:ro" -v "$work/model:/cube/conf/model:ro" \
  -e CUBEJS_TELEMETRY=false -e CUBEJS_DEV_MODE=false -e CUBEJS_LOG_LEVEL=warn \
  -e CUBEJS_DEFAULT_API_SCOPES=meta,data -e CUBEJS_API_SECRET -e CUBEJS_DB_TYPE=postgres \
  -e CUBEJS_DB_HOST=127.0.0.1 -e CUBEJS_DB_NAME=warehouse -e CUBEJS_DB_USER=cube_reader \
  -e CUBEJS_DB_PASS -e CUBEJS_CUBESTORE_HOST=127.0.0.1 -e CUBEJS_REFRESH_WORKER=false \
  -e CUBEJS_PG_SQL_PORT=15432 -e CUBEJS_SCHEDULED_REFRESH_TIMEZONES=UTC "$cubejs")

# The runner has no host network or application settings. Use the built
# platform's identity helper, the standard test identities and certified cases.
docker run "${common[@]}" --user "$(id -u):$(id -g)" --memory 512m \
  -e CUBEJS_API_SECRET -e CUBEJS_DB_PASS -w /check \
  -v "$PWD/platform/dist:/check/platform/dist:ro" \
  -v "$PWD/platform/node_modules:/check/platform/node_modules:ro" \
  -v "$PWD/platform/package.json:/check/platform/package.json:ro" \
  -v "$PWD/tests/model-draft:/check/tests/model-draft:ro" \
  -v "$PWD/tests/api/access-identities.mjs:/check/tests/api/access-identities.mjs:ro" \
  -v "$PWD/tests/api/certified.mjs:/check/tests/api/certified.mjs:ro" \
  -v "$work/plan.json:/check/plan.json:ro" \
  "$nodeimage" timeout -s KILL 180 node tests/model-draft/run.mjs
