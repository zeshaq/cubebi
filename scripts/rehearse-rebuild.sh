#!/usr/bin/env bash
# Proves that the repository alone can rebuild the stack, without touching the running one.
#
#   ./scripts/rehearse-rebuild.sh [git-ref]      # default: HEAD
#
# What it does:
#   1. Exports the committed files of <git-ref> into a temporary folder (so nothing untracked can help).
#   2. Renames every resource from cubebi-* to cubebi-rb-*, moves it to subnet 10.246.11.0/24 and
#      ports 1855x, so it cannot collide with the real stack.
#   3. Generates new secrets, builds, starts, seeds the reference dataset and the demo dashboard.
#   4. Runs scripts/verify.sh against the copy.
#   5. Removes the copy: containers, volumes, network, image and folder.
#
# Exit status is that of the verify script. Set KEEP=1 to leave the copy running for inspection.
# Needs: bash, git, docker with compose, curl, python3, openssl. Takes a few minutes.
set -euo pipefail

REF="${1:-HEAD}"
ROOT="$(git -C "$(dirname "$0")" rev-parse --show-toplevel)"
WORK="$(mktemp -d -t cubebi-rehearsal-XXXXXX)"
PROJECT="cubebi-rb"

for port in 18550 18551 18552 18554; do
  if ss -tlnH 2>/dev/null | grep -q ":$port "; then echo "Port $port is in use; cannot rehearse." >&2; exit 1; fi
done

# Every compose call names the project and the file explicitly. Compose otherwise searches parent
# folders for a compose file and derives the project from it, and this script ends with `down -v`.
compose() { docker compose -p "$PROJECT" -f "$WORK/docker-compose.yml" --project-directory "$WORK" "$@"; }
RENAMED=0

cleanup() {
  if [ "$RENAMED" != 1 ]; then
    # Nothing was started under the rehearsal name, so there is nothing of ours to remove.
    rm -rf "$WORK"
    return
  fi
  if [ "${KEEP:-0}" = 1 ]; then
    echo "KEEP=1: leaving the rehearsal stack running. Folder: $WORK"
    echo "Remove later with: docker compose -p $PROJECT -f $WORK/docker-compose.yml down -v --rmi local && rm -rf $WORK"
    return
  fi
  echo "Removing the rehearsal stack..."
  compose down -v --rmi local --remove-orphans > /dev/null 2>&1 || true
  rm -rf "$WORK"
}
trap cleanup EXIT

echo "== 1. Export $(git -C "$ROOT" rev-parse --short "$REF") to $WORK"
git -C "$ROOT" archive "$REF" | tar -x -C "$WORK"
cd "$WORK"

echo "== 2. Rename resources so the copy cannot collide with the real stack"
# Order matters: sed applies the expressions in turn to each line, so renaming the project line first
# would let the prefix rule rename it again (name: cubebi-rb-rb). Prefix first, then the project line.
sed -i -E \
  -e "s/cubebi-/$PROJECT-/g" \
  -e "s/^name: cubebi\$/name: $PROJECT/" \
  -e 's/10\.246\.10\./10.246.11./g' \
  -e 's/127\.0\.0\.1:1845/127.0.0.1:1855/g' \
  docker-compose.yml

# Refuse to continue unless the rename is complete: a copy that still used the real names would
# recreate the real stack's containers, and the cleanup would then delete the real volumes.
if ! grep -qx "name: $PROJECT" docker-compose.yml; then
  echo "Rename failed: the compose file does not declare 'name: $PROJECT'." >&2; exit 1
fi
leftover=$(grep -oE 'cubebi-[a-z]+' docker-compose.yml | grep -vx "$PROJECT" | sort -u | tr '\n' ' ' || true)
if [ -n "$leftover" ]; then
  echo "Rename failed: real resource names remain in the compose file: $leftover" >&2; exit 1
fi
if grep -qE '10\.246\.10\.|127\.0\.0\.1:1845' docker-compose.yml; then
  echo "Rename failed: the real subnet or ports remain in the compose file." >&2; exit 1
fi
RENAMED=1

echo "== 3. Generate secrets, build, start"
ANCHOR="${SEED_ANCHOR_DATE:-2026-12-02}"
SEED_ANCHOR_DATE="$ANCHOR" ./scripts/init-env.sh
compose config -q
compose up -d --build --wait --wait-timeout 600 2>&1 | grep -E "Built|Started|Healthy|rror" || true

echo "== 4. Seed the demo dashboard"
CUBEBI_URL=http://127.0.0.1:18550 ./scripts/seed-demo.sh

echo "== 5. Verify"
# With the reference anchor, the dataset must match the reference fingerprint, or the rehearsal fails.
expect=0; [ "$ANCHOR" = "2026-12-02" ] && expect=1
status=0
CUBEBI_PREFIX="$PROJECT" CUBEBI_URL=http://127.0.0.1:18550 CUBE_URL=http://127.0.0.1:18551 \
  CUBEBI_SUBNET=10.246.11.0/24 CUBEBI_EXPECT_REFERENCE="$expect" ./scripts/verify.sh || status=$?

if [ "$status" -eq 0 ]; then echo "REHEARSAL PASSED: this commit rebuilds from scratch."; else echo "REHEARSAL FAILED."; fi
exit "$status"
