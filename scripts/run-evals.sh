#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
if [[ $# == 3 && $1 == --openai && $2 == --pay && $3 == --small-tasks ]]; then
  exec node tests/operations/evals/openai-host.mjs --small-tasks
fi
if [[ $# -ge 1 && $1 == --openai ]]; then
  shift
  exec bash tests/operations/evals/openai-copy.sh "$@"
fi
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
