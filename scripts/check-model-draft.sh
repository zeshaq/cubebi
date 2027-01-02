#!/usr/bin/env bash
# Compile a downloaded standalone view with the repository's pinned Cube.
# All containers share the loopback of a fresh --network none namespace.
# No application stack, Docker socket mount, host ports, .env or live database.
set -euo pipefail
umask 077
usage() {
  echo 'Usage: scripts/check-model-draft.sh {sales|orders_overview} FILE.yml [--against BASE_COMMIT]'
}
if [[ $# == 1 && $1 == --help ]]; then usage; exit 0; fi
base=''
if [[ $# == 4 && $3 == --against && $4 =~ ^[a-f0-9]{40}$ ]]; then base=$4; set -- "$1" "$2"; fi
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
node tests/model-draft/prepare.mjs "$view" "$file" "$work" "$base"
# shellcheck source=../tests/operations/sample-warehouse.sh
source tests/operations/sample-warehouse.sh
start_sample_warehouse "$work"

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
