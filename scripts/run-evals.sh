#!/usr/bin/env bash
# Use the API test runner's slot, isolated credentials and cleanup traps.
set -euo pipefail
if [[ $# != 1 || $1 != --truth ]]; then
  echo "usage: CUBEBI_URL=<copy URL> scripts/run-evals.sh --truth" >&2
  exit 2
fi
exec "$(dirname "$0")/test-api.sh" --eval-truth
