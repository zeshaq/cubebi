#!/usr/bin/env bash
# Usage: CUBEBI_SLOT=0 ./scripts/status.sh [--copy] [--json|--notify]
# Only the main checkout may inspect the live installation.
set -euo pipefail
cd "$(dirname "$0")/.."
. scripts/slots.sh
slot_bind "$PWD" status.sh || exit 2
prefix=cubebi
port=18450
if [[ ${1:-} == --copy ]]; then
  prefix=$(slot_copy_project "$SLOT")
  port=$(slot_port "$SLOT" 18550)
  shift
elif [[ $SLOT_KIND != main || $SLOT != 0 ]]; then
  echo 'Use --copy for a rehearsal checkout.' >&2
  exit 2
fi
if [[ $# == 1 && $1 == --notify ]]; then
  exec python3 scripts/collect-status.py "$prefix" "$port" --notify
fi
if [[ $# == 1 && $1 == --json ]]; then
  exec python3 scripts/collect-status.py "$prefix" "$port"
fi
[[ $# == 0 ]] || { echo 'Usage: status.sh [--copy] [--json|--notify]' >&2; exit 2; }
# On collection failure, preserve the diagnostic and never render an empty report.
report=$(python3 scripts/collect-status.py "$prefix" "$port")
python3 scripts/status-page.py <<<"$report"
