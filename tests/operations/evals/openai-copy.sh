#!/usr/bin/env bash
# All data services and the test application share a fresh, networkless namespace.
# Only the host process can reach the provider. No key in a container or Git.
set -euo pipefail
umask 077
cd "$(dirname "$0")/../../.."
case "${1:-}" in
  --preflight) [[ $# == 1 ]] || exit 2 ;;
  --pay)
    if [[ $# == 2 && $2 == --smoke ]]; then shift; elif [[ $# != 1 ]]; then exit 2; fi ;;
  *) echo 'Usage: scripts/run-evals.sh --openai {--preflight|--pay [--smoke|--small-tasks]}' >&2; exit 2 ;;
esac
work=$(mktemp -d)
db='' store='' cube='' refresh=''
cleanup() {
  local id
  for id in "$refresh" "$cube" "$store" "$db"; do
    if [[ -n $id ]]; then docker stop --time 4 "$id" >/dev/null || true; fi
  done
  rm -rf -- "$work"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM HUP
revision=$(git rev-parse HEAD)
CUBEBI_EVAL_SOURCES=$(node tests/operations/evals/openai-record.mjs --source)
export CUBEBI_EVAL_SOURCES
# Build only committed inputs. Never include local agent overrides or host settings.
git archive "$revision" -- agent/src agent/package.json agent/package-lock.json agent/tsconfig.json agents \
  platform/src platform/package.json platform/package-lock.json platform/tsconfig.json platform/tsconfig.build.json \
  platform/migrations platform/schemas cube/model cube/cube.js tests/evals tests/operations/evals web/client/src/components/chatHistory.js \
  web/package.json db/init/sql/warehouse.sql docker-compose.yml platform/Dockerfile cube/Dockerfile \
  tests/operations/sample-warehouse.sh | tar -x -C "$work"
for p in platform agent; do
  cmp "$p/package-lock.json" "$work/$p/package-lock.json"
  cp -a --reflink=auto "$p/node_modules" "$work/$p/"
  (cd "$work/$p" && ./node_modules/.bin/tsc -p "$([[ $p == agent ]] && echo tsconfig.json || echo tsconfig.build.json)") >&2
done
cd "$work"
chmod -R a+rX cube/model cube/cube.js
source tests/operations/sample-warehouse.sh
start_sample_warehouse "$work/cube" --eval >&2
docker exec -i "$db" psql -Xq -v ON_ERROR_STOP=1 -U owner -d warehouse <<'SQL'
\getenv password POSTGRES_PASSWORD
CREATE ROLE bi_app LOGIN PASSWORD :'password';
CREATE DATABASE bi_app OWNER bi_app;
SQL
export APP_DB_URL="postgres://bi_app:$POSTGRES_PASSWORD@127.0.0.1/bi_app"
export CUBEBI_EVAL_REVISION="$revision"
node tests/operations/evals/openai-host.mjs "$1" "${common[@]}" -i --user "$(id -u):$(id -g)" --memory 1g \
  -e APP_DB_URL -e CUBEJS_API_SECRET -e CUBEBI_EVAL_REVISION -e CUBEBI_EVAL_SOURCES -w /sample -v "$work:/sample:ro" \
  "$nodeimage" sh -ec 'node platform/dist/migrate-main.js >&2; exec node tests/operations/evals/openai-copy.mjs'
