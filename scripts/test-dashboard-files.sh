#!/usr/bin/env bash
# Send the sample dashboard to an in-memory Mailpit in an isolated loopback
# namespace. No running application, .env, published ports or external services.
set -euo pipefail
umask 077
if (( $# > 1 )); then echo 'Usage: scripts/test-dashboard-files.sh [NEW_OUTPUT_DIRECTORY]' >&2; exit 2; fi
output=${1:-}
if [[ -n $output ]]; then
  if [[ -e $output || -L $output ]]; then echo 'Choose a new output directory.' >&2; exit 2; fi
  [[ $output == /* ]] || output=$PWD/$output
fi
cd "$(dirname "$0")/.."
test -f platform/dist/jobs/renderDashboard.js || { echo 'Build the platform first.' >&2; exit 2; }
# shellcheck source=../tests/operations/sample-warehouse.sh
source tests/operations/sample-warehouse.sh
work=$(mktemp -d)
db='' store='' cube='' refresh='' browser='' catcher='' image=''
cleanup() {
  local rc=$? id
  trap - EXIT
  for id in "$browser" "$catcher" "$refresh" "$cube" "$store" "$db"; do
    if [[ -n $id ]] && ! docker stop --time 5 "$id" >/dev/null 2>&1 && docker container inspect "$id" >/dev/null 2>&1; then
      echo 'A disposable test container could not be stopped.' >&2
      rc=1
    fi
  done
  if [[ -n $image ]]; then docker image rm "$image" >/dev/null 2>&1 || true; fi
  rm -rf -- "$work"
  exit "$rc"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM HUP

mailpit=$(awk '$1=="image:" && $2 ~ /^axllent\/mailpit:/ {print $2;exit}' docker-compose.mailpit.yml)
[[ $mailpit =~ @sha256:[0-9a-f]{64}$ ]]
docker image inspect "$mailpit" >/dev/null 2>&1 || docker pull -q "$mailpit" >/dev/null
tag="cubebi-mail-check:run-$$-$RANDOM"
docker build --provenance=false -q -f renderer/Dockerfile -t "$tag" . >/dev/null
image=$tag

# Use the same pinned build for the second-tab checks, including an
# intentionally mismatched CSV approval that must produce no file.
user="$(id -u):$(id -g)"
docker run --rm --network none --read-only --init --user "$user" \
  --cap-drop ALL --security-opt no-new-privileges --memory 1536m --cpus 2 --pids-limit 512 \
  --tmpfs /tmp:rw,nosuid,nodev,mode=1777,size=512m \
  --tmpfs "/run/cubebi-tickets:rw,uid=$(id -u),gid=$(id -g),mode=0700" \
  --tmpfs "/run/cubebi-job-tickets:rw,uid=$(id -u),gid=$(id -g),mode=0700" \
  -e CUBEBI_DELIVERY_FILES=true -v "$PWD/tests/ui:/ui:ro" -v "$PWD/scripts/seed-demo.sh:/seed-demo.sh:ro" \
  "$image" node /ui/demo/render-output.mjs

mkdir "$work/render" "$work/read" "$work/out"
node tests/model-draft/prepare.mjs sales cube/model/views/sales.yml "$work"
start_sample_warehouse "$work" --refresh
export BI_APP_PASSWORD
BI_APP_PASSWORD=$(sample_secret)
docker exec -i -e BI_APP_PASSWORD "$db" psql -Xq -U owner -d warehouse -v ON_ERROR_STOP=1 <<'SQL'
\getenv app_password BI_APP_PASSWORD
CREATE ROLE bi_app LOGIN PASSWORD :'app_password';
CREATE DATABASE bi_app OWNER bi_app;
SQL

catcher=$(docker run -d "${common[@]}" -e MP_MAX_MESSAGES=5 --memory 256m "$mailpit")
browser=$(docker run -d --rm --init --read-only --network none --user "$user" \
  --cap-drop ALL --security-opt=no-new-privileges --tmpfs /tmp:rw,nosuid,nodev,mode=1777,size=512m \
  --memory 1536m --cpus 2 --pids-limit 512 -e CUBEBI_DELIVERY_FILES=true \
  -v "$work/render:/run/cubebi-renderer" -v "$work/read:/run/cubebi-job-tickets:ro" "$image")
echo 'Testing scheduled PDF, PNG and CSV files on the sample dashboard.'
docker run -i "${common[@]}" --user "$user" --memory 768m -w /check/platform \
  -v "$PWD/platform/dist:/check/platform/dist:ro" -v "$PWD/platform/node_modules:/check/platform/node_modules:ro" \
  -v "$PWD/platform/package.json:/check/platform/package.json:ro" \
  -v "$PWD/platform/migrations:/check/platform/migrations:ro" -v "$PWD/platform/schemas:/check/platform/schemas:ro" \
  -v "$work/render:/run/cubebi-renderer:ro" -v "$work/read:/run/cubebi-job-tickets" \
  -v "$work/out:/out" -v "$PWD/scripts/seed-demo.sh:/check/seed-demo.sh:ro" \
  -e CUBEJS_API_SECRET -e CUBEJS_DB_PASS -e BI_APP_PASSWORD "$nodeimage" timeout -s KILL 240 \
  node --input-type=module <tests/operations/dashboard-mailbox.mjs
python3 - "$work/out" <<'CSV'
import csv, json, math, sys
from pathlib import Path
directory = Path(sys.argv[1])
expected = json.loads((directory / 'expected.json').read_text())
scoped = masked = 0
for path in sorted(directory.glob('tile-*.csv')):
    with path.open(encoding='utf-8-sig', newline='') as handle:
        header, *rows = csv.reader(handle, strict=True)
    assert rows and all(len(row) == len(header) for row in rows)
    fields = [s.lower().replace('_', ' ') for s in header]
    if 'country' in fields:
        assert len(rows) == 1 and rows[0][fields.index('country')] == expected['country']
        rate = float(rows[0][fields.index('return rate')])
        assert math.isclose(rate, expected['returnRate'], abs_tol=1e-6)
        scoped += 1
    if 'gross margin' in fields:
        assert all(row[fields.index('gross margin')] == '' for row in rows)
        masked += 1
assert scoped == 1 and masked == 2, (scoped, masked)
print('CSV country and return rate match PostgreSQL. Gross margin is blank in both files.')
CSV
if [[ -n $output ]]; then
  mkdir -- "$output"
  install -m600 -- "$work/out/dashboard.pdf" "$work/out/dashboard.png" "$work"/out/tile-*.csv "$output/"
fi
