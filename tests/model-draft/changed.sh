#!/usr/bin/env bash
# CI checks the merged view, including any alias changes relative to the PR base.
# The full model and examples come from the same checkout as the candidate.
set -euo pipefail
cd "$(dirname "$0")/../.."
base=${1:-}
[[ $# == 1 && $base =~ ^[a-f0-9]{40}$ ]] || { echo 'Expected the full base commit ID' >&2; exit 2; }
git cat-file -e "$base^{commit}"
for view in sales orders_overview; do
  path=cube/model/views/$view.yml
  if git diff --quiet "$base" HEAD -- "$path"; then continue; fi
  git diff --quiet HEAD -- "$path"
  test "$(git ls-tree HEAD -- "$path" | cut -d' ' -f1)" = 100644
  echo "Checking the proposed $view view"
  scripts/check-model-draft.sh "$view" "$path" --against "$base"
done
