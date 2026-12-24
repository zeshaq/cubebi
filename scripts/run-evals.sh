#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
if [[ $# == 1 && $1 == --truth ]]; then
  exec scripts/test-api.sh --eval-truth
fi
exec node tests/operations/evals/offline.mjs "$@"
