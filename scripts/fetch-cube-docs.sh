#!/usr/bin/env bash
# Downloads Cube's public documentation as markdown, plus its OpenAPI specs, into
# docs/cloud-vs-core/source/ (git-ignored: it is Cube's content, kept for local reference only).
#
#   ./scripts/fetch-cube-docs.sh [target-dir]
#
# The Cloud-vs-Core findings cite files under this folder. The findings were written from the
# snapshot of 2026-12-02; a later download will differ, because Cube's docs change.
# Needs: bash, curl. Makes about 350 requests to docs.cube.dev.
set -euo pipefail

cd "$(dirname "$0")/.."
OUT="${1:-docs/cloud-vs-core/source}"
BASE="https://docs.cube.dev"
mkdir -p "$OUT/pages" "$OUT/specs"

echo "Fetching indexes..."
curl -fsSL -o "$OUT/llms.txt" "$BASE/llms.txt"
for section in documentation admin api; do
  curl -fsSL -o "$OUT/$section.txt" "$BASE/_llms/$section.txt"
done

# Every .md page listed in the indexes, plus one page the indexes omit.
{
  cat "$OUT/llms.txt" "$OUT/documentation.txt" "$OUT/admin.txt" | grep -oE "$BASE/[^) ]+\.md"
  echo "$BASE/recipes/data-modeling/designing-metrics.md"
} | sort -u > "$OUT/urls.txt"

echo "Fetching $(wc -l < "$OUT/urls.txt") pages..."
export OUT BASE
xargs -P 8 -I{} sh -c '
  url="{}"; path="$OUT/pages/${url#"$BASE"/}"
  mkdir -p "$(dirname "$path")"
  curl -fsSL --max-time 30 --retry 2 -o "$path" "$url" || echo "FAILED $url" >&2
' < "$OUT/urls.txt"

echo "Fetching OpenAPI specs..."
for spec in core-data chat api scim; do
  curl -fsSL -o "$OUT/specs/$spec.yaml" "$BASE/api-reference/$spec.yaml"
done

echo "Done: $(find "$OUT/pages" -name '*.md' | wc -l) pages, $(ls "$OUT/specs" | wc -l) specs in $OUT ($(date -u +%F))."
