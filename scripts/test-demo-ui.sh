#!/usr/bin/env bash
# Run the built client with synthetic API answers in a networkless Chromium container.
# No running CubeBI stack, authentication secrets or named Docker resources needed.
set -euo pipefail
cd "$(dirname "$0")/.."
reference=tests/ui/demo/sales-overview.json
mount=()
if [[ $# == 1 && $1 == --record ]]; then
  test -f "$reference" || touch "$reference"
  mount=(-v "$PWD/$reference:/ui/demo/sales-overview.json:rw")
elif (( $# )) && [[ $# != 1 || $1 != --release ]]; then
  echo 'usage: scripts/test-demo-ui.sh [--record | --release]' >&2
  exit 2
fi
test -s web/client/dist/index.html || { echo 'Build web/ first' >&2; exit 1; }
image="cubebi-demo-ui:run-$$-$RANDOM"
trap 'docker image rm "$image" >/dev/null 2>&1 || true' EXIT
docker build -q --provenance=false -t "$image" - <tests/ui/Dockerfile
# The two complete browser journeys take about 110 seconds together on
# a development machine. Allow room for slower runners. Individual waits
# in the browser driver still enforce their own deadlines.
docker run --rm --init --network none --user "$(id -u):$(id -g)" --read-only \
  --cap-drop ALL --security-opt=no-new-privileges --tmpfs /tmp:rw,nosuid,nodev,size=512m,mode=1777 \
  -v "$PWD/tests/ui:/ui:ro" -v "$PWD/web/client/dist:/client:ro" -v "$PWD/scripts/seed-demo.sh:/seed-demo.sh:ro" \
  "${mount[@]}" "$image" timeout -s KILL 180 node /ui/demo/run.mjs "$@"
