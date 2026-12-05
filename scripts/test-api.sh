#!/usr/bin/env bash
# Runs the API tests (tests/api/*.test.mjs, Node's built-in test runner) against a running stack.
#
#   CUBEBI_URL=http://127.0.0.1:18550 ./scripts/test-api.sh     # a throwaway copy (rehearse-rebuild.sh KEEP=1)
#   CUBEBI_TESTS_ALLOW_LIVE=1 ./scripts/test-api.sh             # the stack on 18450: CI's own stack, or on the
#                                                               # owner's word only (the tests write)
#
# The tests create and delete their own objects (names start with apitest-). So that they never write to the live
# stack by accident, the address is checked against an allow-list before anything else is done:
#   - a copy:  http://127.0.0.1:1855x (one optional trailing slash), container prefix cubebi-rb;
#   - the live address http://127.0.0.1:18450, only with CUBEBI_TESTS_ALLOW_LIVE=1, container prefix cubebi;
#   - anything else (localhost since plan 1.3 package 0: the one address is 127.0.0.1, rule 6 of that plan; other
#              hosts, ports, user info, paths, upper case, IPv6, a trailing dot, ...) is refused.
# CUBEBI_URL defaults to http://127.0.0.1:18450, which is refused without CUBEBI_TESTS_ALLOW_LIVE=1. The container
# prefix comes from the same choice; a CUBEBI_PREFIX that disagrees with it is refused.
#
# Then, through docker exec on <prefix>-db (read-only psql): no apitest- chart or dashboard may exist, and a
# SHA-256 of the saved content (the ordered rows of charts, dashboards and dashboard_items) is taken; only the hash
# is printed. The tests run in a pinned Node container (cubebi-apitest, --rm, host network, the tests mounted
# read-only), with the length of the stack's internal token read from <prefix>-platform (never the value). Afterwards
# the hash is taken again: the run fails if a test failed, if the hash changed, or if an apitest- object is left.
#
# Variables: CUBEBI_URL, CUBEBI_TESTS_ALLOW_LIVE, CUBEBI_PREFIX (optional, must match), CUBEBI_TESTS_DIR (default:
# this tree's tests/api; a scratch copy of the tests for trying a deliberately broken one).
# Exit status: 0 all passed; 1 a test failed, the content changed or apitest- objects exist; 2 refused or unusable.
# Needs: bash, docker.
set -euo pipefail

NODE_IMAGE="node:22-alpine@sha256:1314fb30ec37592d5845e5a160d522c0e680972aa534549940b8d73bde88481a"
CONTAINER="cubebi-apitest"

refuse() { printf 'test-api: %s\n' "$*" >&2; exit 2; }

# ---- 1. The allow-list. Nothing above this block sends a request or runs docker. -------------------------------
url="${CUBEBI_URL:-http://127.0.0.1:18450}"
url="${url%/}"
if [[ "$url" =~ ^http://127\.0\.0\.1:1855[0-9]$ ]]; then
  prefix="cubebi-rb"; target="the throwaway copy"
elif [[ "$url" =~ ^http://127\.0\.0\.1:18450$ ]]; then
  [ "${CUBEBI_TESTS_ALLOW_LIVE:-}" = 1 ] ||
    refuse "refusing $url: that is the live stack, and the tests write. Point CUBEBI_URL at a copy" \
      "(http://127.0.0.1:18550, from KEEP=1 ./scripts/rehearse-rebuild.sh --worktree). Only the owner may ask for" \
      "CUBEBI_TESTS_ALLOW_LIVE=1 (CI sets it for its own throwaway stack)."
  prefix="cubebi"; target="the stack on 18450 (CUBEBI_TESTS_ALLOW_LIVE=1)"
else
  refuse "refusing CUBEBI_URL=$url: only http://127.0.0.1:1855x (a copy) is accepted; never localhost (the one address is 127.0.0.1)."
fi
if [ -n "${CUBEBI_PREFIX:-}" ] && [ "$CUBEBI_PREFIX" != "$prefix" ]; then
  refuse "CUBEBI_PREFIX=$CUBEBI_PREFIX does not match $url (container prefix $prefix)."
fi
export CUBEBI_URL="$url"

# ---- 2. Everything below acts on the stack the allow-list chose. ------------------------------------------------
tests_dir="${CUBEBI_TESTS_DIR:-$(dirname "$0")/../tests/api}"
tests_dir="$(realpath -e -- "$tests_dir" 2>/dev/null)" || refuse "no tests folder: ${CUBEBI_TESTS_DIR:-tests/api}"
compgen -G "$tests_dir/*.test.mjs" >/dev/null || refuse "no *.test.mjs files in $tests_dir"

psql_q() { docker exec "$prefix-db" psql -X -U cubebi_admin -d bi_app -v ON_ERROR_STOP=1 -At "$@"; }

# leftovers: the number of charts and dashboards whose name starts with apitest-.
leftovers() {
  psql_q -c "select (select count(*) from charts where name like 'apitest-%') + (select count(*) from dashboards where name like 'apitest-%')"
}
# content_hash: as in rehearse-rebuild.sh (rule 5 of the 1.1 plan), but empty content is allowed.
content_hash() {
  local out
  out="$(psql_q -c "select coalesce(json_agg(t order by t.id), '[]') from charts t" \
    -c "select coalesce(json_agg(t order by t.id), '[]') from dashboards t" \
    -c "select coalesce(json_agg(t order by t.id), '[]') from dashboard_items t" 2>/dev/null)" || return 1
  printf '%s' "$out" | sha256sum | cut -c1-64
}

echo "API tests against $target: $url (containers $prefix-…)"
before_left="$(leftovers)" || refuse "could not read $prefix-db (is the stack running?)"
[ "$before_left" = 0 ] || {
  echo "test-api: $before_left apitest- chart(s) or dashboard(s) already exist on $prefix-db; refusing to run." >&2
  echo "test-api: they are left from an earlier run or were made by hand; find and delete them first." >&2
  exit 1
}
h1="$(content_hash)" || refuse "could not take the content hash on $prefix-db"
echo "Content hash before: $h1"

# The length of the internal token, for the "wrong token of the same length" test. Only the length leaves the container.
token_len="$(docker exec "$prefix-platform" sh -c 'printf %s "${CUBEBI_INTERNAL_TOKEN:-}" | wc -c' | tr -d ' ')" ||
  refuse "could not read the internal token's length from $prefix-platform"
[[ "$token_len" =~ ^[1-9][0-9]*$ ]] || refuse "$prefix-platform has no internal token"

if docker ps -a --format '{{.Names}}' | grep -qx "$CONTAINER"; then
  refuse "a container named $CONTAINER already exists (another run?); it is not removed automatically."
fi
trap 'docker rm -fv "$CONTAINER" >/dev/null 2>&1 || true' INT TERM
rc=0
docker run --rm --name "$CONTAINER" --network host --read-only --user node \
  -v "$tests_dir:/tests/api:ro" -w /tests \
  -e CUBEBI_URL -e CUBEBI_TESTS_ALLOW_LIVE -e CUBEBI_INTERNAL_TOKEN_LENGTH="$token_len" \
  "$NODE_IMAGE" node --test --test-reporter=spec --test-timeout=120000 'api/*.test.mjs' || rc=$?

h2="$(content_hash)" || { echo "test-api: could not take the content hash after the tests." >&2; exit 1; }
echo "Content hash after:  $h2"
after_left="$(leftovers)" || { echo "test-api: could not count apitest- objects after the tests." >&2; exit 1; }
status=0
if [ "$rc" -ne 0 ]; then echo "test-api: the tests failed (node exit $rc)." >&2; status=1; fi
if [ "$h1" != "$h2" ]; then echo "test-api: the saved content changed during the tests." >&2; status=1; fi
if [ "$after_left" != 0 ]; then echo "test-api: $after_left apitest- object(s) were left behind." >&2; status=1; fi
if [ "$status" -eq 0 ]; then echo "API TESTS PASSED (content unchanged, no apitest- object left)."; else echo "API TESTS FAILED."; fi
exit "$status"
