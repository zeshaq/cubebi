#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
if [[ $# -ge 1 && $1 == --check-dates ]]; then
  shift
  exec node tests/operations/evals/check-dates.mjs "$@"
fi
if [[ $# -ge 1 && $1 == --compare ]]; then
  shift
  exec node tests/operations/evals/compare.mjs "$@"
fi
if [[ $# == 1 && $1 == --truth ]]; then
  exec scripts/test-api.sh --eval-truth
fi
if [[ $# -ge 1 && $1 == --preflight ]]; then
  shift
  exec node tests/operations/evals/preflight.mjs "$@"
fi
exec node tests/operations/evals/offline.mjs "$@"
