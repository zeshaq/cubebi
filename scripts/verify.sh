#!/usr/bin/env bash
# Smoke test for a running cubebi stack. Run after every install, rebuild or upgrade:
#
#   ./scripts/verify.sh
#   ./scripts/verify.sh --self-test   # the retry on "Continue wait", the env-file rule, the migrate checks and the
#                                     # proxy's host-list and header rules; no stack
#
# Exits non-zero if any check fails. Needs: bash, curl, docker, python3.
#
# Variables (defaults describe the live stack): CUBEBI_PREFIX (container prefix, cubebi), CUBEBI_URL, CUBE_URL,
# CUBEBI_SUBNET, CUBEBI_ENV_FILE (the .env the SQL API password is read from), CUBEBI_EXPECT_REFERENCE and
# CUBEBI_EXPECT_HOSTS. CUBEBI_EXPECT_HOSTS=1 (set by the rehearsal and CI, which write two made-up names into the
# .env) says the proxy must have a CUBEBI_ALLOWED_HOSTS list: an empty one then fails the two checks of listed names
# instead of skipping them. Any prefix other than cubebi (a copy) implies it. Without
# CUBEBI_ENV_FILE the password comes from the .env beside this script's tree, but only for the prefix cubebi: for
# any other prefix (a copy) the two SQL API checks fail without sending a password, so a live secret is never sent
# to a copy. For such a prefix CUBEBI_ENV_FILE must also lie in the folder the copy's <prefix>-db container was
# started from (its Compose working_dir label); any other file is refused in the same way, unread.
# `KEEP=1 ./scripts/rehearse-rebuild.sh` prints all five variables for its copy.
# It only reads, apart from a handful of test queries (some deliberately failing) that are
# written to the query log and the Cube container log, and POSTs of an empty batch to /internal/query-log that must be
# refused (through the proxy, where it is 404 with the stack's own token and without one, and from inside the
# network, where the platform answers 403 to a missing or wrong token). The token is read inside <prefix>-platform
# into a private temporary file that curl reads (-H @file); it never appears on a command line or in the output. When the pre-aggregation is built from nothing (after the
# first start, or after the Cube Store volume was recreated) it first waits (up to 5 minutes, plus the last request
# of at most 30 seconds) until the refresh worker has finished building it, so that partial answers are not
# checked. Every request has a time limit of 30 seconds.
set -uo pipefail

# CUBEBI_ENV_FILE is resolved where the caller stands, before the change of directory below.
ENV_FILE="${CUBEBI_ENV_FILE:-}"
[ -z "$ENV_FILE" ] || ENV_FILE="$(realpath -m -- "$ENV_FILE")"
cd "$(dirname "$0")/.."
# Defaults describe the standard install. scripts/rehearse-rebuild.sh overrides them for its temporary copy.
P="${CUBEBI_PREFIX:-cubebi}"
B="${CUBEBI_URL:-http://127.0.0.1:18450}"
V="$B/cubejs-api/v1"
SUBNET="${CUBEBI_SUBNET:-10.246.10.0/24}"
# The long-running containers. Every check that runs `docker exec` in a container loops over this list.
CONTAINERS="$P-db $P-cubestore $P-cube $P-cube-refresh $P-platform $P-proxy"
# The one-shot container that applies the migrations of bi_app before the platform starts (ADR 0020). It is
# checked apart: it must have exited with code 0, and nothing is run inside it.
MIGRATE="$P-migrate"
# Fingerprint of the sample warehouse seeded with SEED_ANCHOR_DATE=2026-12-02 on the pinned Postgres image:
# customers/products/orders/order_items/revenue/md5(all orders).
REFERENCE_FP="6000/240/71480/179308/29432231.17/47b02cc75b56ce712340532b3e8ae846"

# The published address (host:port) and its port, from CUBEBI_URL; the proxy publishes it (ADR 0021).
B_HOSTPORT="${B#*://}"; B_HOSTPORT="${B_HOSTPORT%%/*}"; B_PORT="${B_HOSTPORT##*:}"
# The four response headers the proxy sets on every response, with their exact values (task 1.1.5).
CSP="default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'"
SECURITY_HEADERS=("Content-Security-Policy|$CSP" "X-Content-Type-Options|nosniff" "Referrer-Policy|same-origin"
  "X-Frame-Options|DENY")

pass=0; fail=0
ok()   { pass=$((pass + 1)); printf '  \033[32mPASS\033[0m  %s\n' "$1"; }
bad()  { fail=$((fail + 1)); printf '  \033[31mFAIL\033[0m  %s\n' "$1"; [ -n "${2:-}" ] && printf '        %s\n' "$2"; }
info() { printf '  ....  %s\n' "$1"; }
check() { if [ "$2" = "$3" ]; then ok "$1"; else bad "$1" "expected '$3', got '$2'"; fi; }
code() { curl -s --max-time 30 -o /dev/null -w '%{http_code}' "$@"; }
# The env file for the SQL API password: CUBEBI_ENV_FILE if set; otherwise .env in this tree, for the live prefix
# cubebi only. For another prefix with no CUBEBI_ENV_FILE there is none, and nothing is read.
if [ -z "$ENV_FILE" ] && [ "$P" = cubebi ]; then ENV_FILE="$PWD/.env"; fi
env_value() { [ -n "$ENV_FILE" ] || return 0; grep -E "^$1=" "$ENV_FILE" 2>/dev/null | head -1 | cut -d= -f2-; }
# db_dir: the folder the copy's database container was started from (Compose's working_dir label), or nothing.
db_dir() { docker inspect -f '{{index .Config.Labels "com.docker.compose.project.working_dir"}}' "$P-db" 2>/dev/null; }
# env_refusal: for the prefix cubebi, nothing (the env file is used as before). For any other prefix (a copy), the
# env file must lie directly in the folder $P-db was started from, after symbolic links are resolved; otherwise it
# prints why and returns 1, and the env file is neither read nor any password sent. This keeps a live .env, named by
# mistake, away from a copy. (--upgrade-from recreates $P-db from the target tree, whose bind mount differs, so its
# label names the target tree, whose .env the rehearsal names.)
env_refusal() {
  local d
  [ "$P" = cubebi ] && return 0
  if [ -z "$ENV_FILE" ]; then
    echo "no env file for prefix $P: set CUBEBI_ENV_FILE to the copy's own .env (KEEP=1 prints it); no password was sent"
    return 1
  fi
  d="$(db_dir)"
  if [ -z "$d" ]; then
    echo "the folder $P-db was started from could not be read, so CUBEBI_ENV_FILE cannot be checked; nothing was read or sent"
    return 1
  fi
  d="$(realpath -m -- "$d")"
  if [ "$(dirname -- "$ENV_FILE")" != "$d" ]; then
    echo "CUBEBI_ENV_FILE is not in $d, the folder $P-db was started from; nothing was read or sent"
    return 1
  fi
  return 0
}
# check_sql_api: the two SQL API checks. A refused env file fails both, before anything is read or sent.
S1="SQL API answers a semantic query (4 channels)"
S2="SQL API rejects a wrong password"
check_sql_api() {
  local why channels refusal
  if ! why="$(env_refusal)"; then
    bad "$S1" "$why"; bad "$S2" "$why"
    return
  fi
  SQLPW=$(env_value CUBEJS_SQL_PASSWORD)
  if [ -z "$SQLPW" ]; then
    bad "$S1" "no CUBEJS_SQL_PASSWORD in $ENV_FILE; nothing was sent"
  else
    # The password is handed to docker through the environment (-e NAME with no value), never as an
    # argument: command lines are readable by every user on the host.
    channels=$(PGPASSWORD="$SQLPW" docker exec -e PGPASSWORD "$P-db" psql -h cube -p 15432 -U cubebi -d db -Atc \
      "SELECT channel, MEASURE(revenue) FROM sales GROUP BY 1" 2>/dev/null | wc -l)
    check "$S1" "$channels" 4
  fi
  unset SQLPW
  refusal=$(PGPASSWORD=wrong-password docker exec -e PGPASSWORD "$P-db" psql -h cube -p 15432 -U cubebi -d db -Atc "SELECT 1" 2>&1)
  case "$refusal" in
    *"password authentication failed"*) ok "$S2" ;;
    *) bad "$S2" "$(echo "$refusal" | head -1)" ;;
  esac
}

# same_cents A B: exit 0 if the two amounts agree to the cent (within 0.01), 1 if they differ, 2 if unreadable.
same_cents() { python3 -c "
import sys
from decimal import Decimal, InvalidOperation
try:
    a, b = Decimal(sys.argv[1]), Decimal(sys.argv[2])
except (InvalidOperation, IndexError):
    sys.exit(2)
sys.exit(0 if abs(a - b) <= Decimal('0.01') else 1)" "$1" "$2" 2>/dev/null; }
used_preaggs() { python3 -c "import json,sys; print(','.join(json.load(sys.stdin).get('usedPreAggregations', {}).keys()))" 2>/dev/null; }
PREAGG="prod_pre_aggregations.line_items_revenue_by_day"
# monthly_sum TOTAL < answer: prints the exact sum of the rows' revenue (decimal arithmetic, never floats) and
# exits 0 if, rounded to the cent, it equals TOTAL, 1 if it differs, 2 if the answer or TOTAL is unreadable or
# has no rows.
monthly_sum() { python3 -c "
import json, sys
from decimal import Decimal, InvalidOperation, ROUND_HALF_UP
try:
    total = Decimal(sys.argv[1])
    rows = json.load(sys.stdin)['data']
    values = [Decimal(str(r['sales.revenue'])) for r in rows]
except Exception:
    sys.exit(2)
if not rows or not total.is_finite() or not all(v.is_finite() for v in values):
    sys.exit(2)
s = sum(values, Decimal(0))
print(f'{s} in {len(values)} rows')
sys.exit(0 if s.quantize(Decimal('0.01'), rounding=ROUND_HALF_UP) == total else 1)" "$1" 2>/dev/null; }

# Cube answers "Continue wait" while a query is still running; on a busy host that can outlast one request. The two
# checked pre-aggregation queries below therefore retry, every RETRY_PAUSE seconds, while the answer is "Continue
# wait". The bound is real: no request starts once RETRY_LIMIT seconds have passed (bash SECONDS), and each request
# is cut off after 30, so load_retry ends within RETRY_LIMIT + 30 seconds. An answer that is still "Continue wait"
# then fails its checks, saying so. load_retry sets LOAD_ANSWER and LOAD_TRIES, and fetch_load sets FETCHED: both run
# in this shell, not in $(...), so the self-test's stub can count requests and move the clock.
RETRY_LIMIT=30
RETRY_PAUSE=2
fetch_load() { FETCHED=$(curl -s --max-time 30 -G "$V/load" --data-urlencode "query=$1"); }
is_continue_wait() { case "$1" in *'"Continue wait"'*) return 0 ;; esac; return 1; }
load_retry() {
  local start=$SECONDS
  LOAD_ANSWER=""; LOAD_TRIES=0
  while :; do
    fetch_load "$1"; LOAD_ANSWER=$FETCHED; LOAD_TRIES=$((LOAD_TRIES + 1))
    is_continue_wait "$LOAD_ANSWER" || return 0
    [ $((SECONDS - start)) -ge "$RETRY_LIMIT" ] && return 0
    sleep "$RETRY_PAUSE"
    [ $((SECONDS - start)) -ge "$RETRY_LIMIT" ] && return 0
  done
}
STILL_WAITING="Cube still answered \"Continue wait\" when the retry stopped (limit ${RETRY_LIMIT}s)"

# Grouped by month with no date range, so it covers date-grouped queries (every dated chart) without depending on
# today's date. The rows must come from the day rollup and add up to the database total to the cent.
MQ='{"measures":["sales.revenue"],"timeDimensions":[{"dimension":"sales.ordered_at","granularity":"month"}]}'
M="revenue by month (no date range) is pre-aggregated and sums to the database total"
check_month() { # check_month <answer> <database total>: one check
  local answer="$1" total="$2" month_preagg month_sum month_rc
  month_preagg=$(echo "$answer" | used_preaggs)
  month_sum=$(echo "$answer" | monthly_sum "$total"); month_rc=$?
  if [ -z "$total" ]; then
    bad "$M" "the database total could not be read"
  elif is_continue_wait "$answer"; then
    bad "$M" "$STILL_WAITING"
  elif [ "$month_preagg" != "$PREAGG" ]; then
    bad "$M" "expected the query to be served from '$PREAGG', got '$month_preagg'"
  elif [ "$month_rc" -eq 0 ]; then
    ok "$M ($month_sum)"
  elif [ "$month_rc" -eq 1 ]; then
    bad "$M" "rows sum to $month_sum, database $total"
  else
    bad "$M" "$(echo "$answer" | head -c 200)"
  fi
}

# Grouped by category over the whole dataset, so the answer does not depend on today's date: 8 categories.
Q='{"measures":["sales.revenue"],"dimensions":["sales.category"]}'
C1="REST query returns data (8 rows, one per category)"
C2="query is served from the Cube Store pre-aggregation"
check_category() { # check_category <answer>: two checks
  local answer="$1" rows
  if is_continue_wait "$answer"; then
    bad "$C1" "$STILL_WAITING"; bad "$C2" "$STILL_WAITING"; return
  fi
  rows=$(echo "$answer" | python3 -c "import json,sys; print(len(json.load(sys.stdin).get('data', [])))" 2>/dev/null || echo 0)
  if [ "$rows" = 8 ]; then ok "$C1"
  else bad "$C1" "got $rows rows: $(echo "$answer" | head -c 200)"; fi
  check "$C2" "$(echo "$answer" | used_preaggs)" "$PREAGG"
}

# check_migrate <state>: one check. <state> is "<status> <exit code>" of the one-shot container from docker inspect
# (or "missing"); it passes only for "exited 0".
MG="$MIGRATE exited with code 0"
check_migrate() {
  case "$1" in
    "exited 0") ok "$MG" ;;
    exited\ *) bad "$MG" "it exited with code ${1#exited }; see docker logs $MIGRATE" ;;
    *) bad "$MG" "its state is ${1:-unknown}" ;;
  esac
}
# newest_migration: reads file names on stdin (one per line) and prints the highest four-digit version among those
# named like 0001_name.sql, or nothing.
newest_migration() { grep -E '^[0-9]{4}_[a-z0-9][a-z0-9_]*\.sql$' | LC_ALL=C sort | tail -n 1 | cut -c1-4; }
# check_schema_version <newest file in the image> <newest version in schema_migrations>: one check.
SV="bi_app is at the newest migration in the platform image"
check_schema_version() {
  if [ -z "$1" ]; then bad "$SV" "no migration file could be read in $P-platform:/app/migrations"
  elif [ -z "$2" ]; then bad "$SV" "schema_migrations in bi_app could not be read or is empty"
  elif [ "$1" = "$2" ]; then ok "$SV ($2)"
  else bad "$SV" "the image's newest file is $1, schema_migrations is at $2"; fi
}

# host_list <raw CUBEBI_ALLOWED_HOSTS>: the names, one per line, as the proxy and the platform read them (split at
# commas, trimmed, lower-cased, empty entries dropped).
host_list() { printf '%s' "$1" | tr ',' '\n' | sed -e 's/^[[:space:]]*//' -e 's/[[:space:]]*$//' | tr 'A-Z' 'a-z' | grep -v '^$' || true; }
# expect_hosts: 0 if this run must find a list of names (CUBEBI_EXPECT_HOSTS=1, or a prefix other than cubebi).
expect_hosts() { [ "${CUBEBI_EXPECT_HOSTS:-0}" = 1 ] || [ "$P" != cubebi ]; }
# header_problems <file of response headers>: prints what is wrong with the four security headers (each must occur
# exactly once, with its exact value), or nothing.
header_problems() {
  python3 - "$1" "${SECURITY_HEADERS[@]}" <<'PY'
import sys
lines = open(sys.argv[1], encoding="latin-1").read().split("\n")
# Only the last response's headers count (curl -D writes every response, for example after a 100 Continue).
starts = [i for i, l in enumerate(lines) if l.startswith("HTTP/")]
lines = lines[starts[-1] + 1:] if starts else lines
got = {}
for l in lines:
    l = l.rstrip("\r")
    if not l:
        break
    if ":" in l:
        k, v = l.split(":", 1)
        got.setdefault(k.strip().lower(), []).append(v.strip())
out = []
for spec in sys.argv[2:]:
    name, want = spec.split("|", 1)
    vals = got.get(name.lower(), [])
    if len(vals) != 1:
        out.append("%s occurs %d times" % (name, len(vals)))
    elif vals[0] != want:
        out.append("%s is %r" % (name, vals[0]))
print("; ".join(out))
PY
}
# header_value <file of response headers> <name>: the value of one header (the last response's), or nothing.
header_value() { tr -d '\r' <"$1" | awk -v n="$(printf '%s' "$2" | tr 'A-Z' 'a-z')" '
  /^HTTP\// { v = "" } { split($0, a, ":"); if (tolower(a[1]) == n) { sub(/^[^:]*:[ \t]*/, ""); v = $0 } } END { print v }'; }

# --self-test: drives load_retry and the two checks above with a stubbed fetch_load (canned answers) and, except in
# the last case, a simulated clock (sleep and each request move SECONDS forward instead of waiting). No stack needed.
self_test() {
  local st_pass=0 st_fail=0 elapsed t0 w0 good_month good_cat cw='{"error":"Continue wait"}'
  expect() { if [ "$2" = "$3" ]; then printf '  PASS  %s\n' "$1"; st_pass=$((st_pass + 1));
             else printf '  FAIL  %s (wanted %s, got %s)\n' "$1" "$2" "$3"; st_fail=$((st_fail + 1)); fi; }
  STUB_WAITS=0; STUB_ANSWER=""; STUB_SECS=0; STUB_CALLS=0
  fetch_load() {
    STUB_CALLS=$((STUB_CALLS + 1)); SECONDS=$((SECONDS + STUB_SECS))
    if [ "$STUB_CALLS" -le "$STUB_WAITS" ]; then FETCHED=$cw; else FETCHED=$STUB_ANSWER; fi
  }
  fake_sleep() { SECONDS=$((SECONDS + ${1%.*})); }
  # run_case <waits> <answer> <seconds per request> <check...>: runs load_retry, then the check on its answer, with
  # this script's pass/fail counters reset; sets elapsed, and prints the check's own lines indented.
  run_case() {
    STUB_WAITS="$1"; STUB_ANSWER="$2"; STUB_SECS="$3"; STUB_CALLS=0; shift 3
    pass=0; fail=0; t0=$SECONDS
    load_retry "$MQ"; elapsed=$((SECONDS - t0))
    "$@" "$LOAD_ANSWER" "${TOTAL:-}" | sed 's/^/      /'
    "$@" "$LOAD_ANSWER" "${TOTAL:-}" >/dev/null   # again in this shell, for the counters
  }
  good_month='{"data":[{"sales.revenue":"10.005"},{"sales.revenue":"20"}],"usedPreAggregations":{"prod_pre_aggregations.line_items_revenue_by_day":{}}}'
  good_cat='{"data":[{"a":1},{"a":2},{"a":3},{"a":4},{"a":5},{"a":6},{"a":7},{"a":8}],"usedPreAggregations":{"prod_pre_aggregations.line_items_revenue_by_day":{}}}'
  TOTAL=30.01

  sleep() { fake_sleep "$@"; }
  echo "Case 1: Cube always answers \"Continue wait\" (simulated clock, requests of 1 s)"
  run_case 1000000 "" 1 check_month
  expect "the month check fails" "0/1" "$pass/$fail"
  expect "the retry stopped within RETRY_LIMIT + 30 s ($elapsed s)" yes "$([ "$elapsed" -le $((RETRY_LIMIT + 30)) ] && echo yes || echo no)"
  expect "it retried more than once ($STUB_CALLS requests)" yes "$([ "$STUB_CALLS" -gt 1 ] && echo yes || echo no)"
  expect "the failure says it was still \"Continue wait\"" yes \
    "$(check_month "$LOAD_ANSWER" "$TOTAL" | grep -qF 'still answered "Continue wait"' && echo yes || echo no)"
  echo "Case 2: the same, each request taking 29 s (the worst case under the 30 s cut-off)"
  run_case 1000000 "" 29 check_month
  expect "the month check fails" "0/1" "$pass/$fail"
  expect "the retry stopped within RETRY_LIMIT + 30 s ($elapsed s)" yes "$([ "$elapsed" -le $((RETRY_LIMIT + 30)) ] && echo yes || echo no)"
  echo "Case 3: the category query, always \"Continue wait\""
  run_case 1000000 "" 1 check_category
  expect "both category checks fail" "0/2" "$pass/$fail"
  echo "Case 4: \"Continue wait\" twice, then the right answer"
  run_case 2 "$good_month" 1 check_month
  expect "the month check passes after the retry" "1/0" "$pass/$fail"
  expect "three requests were sent" 3 "$STUB_CALLS"
  run_case 2 "$good_cat" 1 check_category
  expect "both category checks pass after the retry" "2/0" "$pass/$fail"
  echo "Case 5: no check is loosened"
  TOTAL=30.02; run_case 2 "$good_month" 1 check_month; TOTAL=30.01
  expect "rows one cent off the database total still fail" "0/1" "$pass/$fail"
  run_case 0 "${good_cat/line_items_revenue_by_day/other_rollup}" 1 check_category
  expect "an answer from another rollup still fails" "1/1" "$pass/$fail"
  run_case 0 '{"error":"No pre-aggregation partitions were built yet"}' 1 check_month
  expect "an error answer is not retried and fails" "0/1" "$pass/$fail"
  expect "  ... after one request" 1 "$STUB_CALLS"
  unset -f sleep
  echo "Case 6: always \"Continue wait\", real clock and real sleep (takes about ${RETRY_LIMIT} s)"
  w0=$(date +%s)
  run_case 1000000 "" 0 check_month
  elapsed=$(( $(date +%s) - w0 ))
  expect "the month check fails" "0/1" "$pass/$fail"
  expect "it stopped within RETRY_LIMIT + 30 s of wall time ($elapsed s, $STUB_CALLS requests)" yes \
    "$([ "$elapsed" -le $((RETRY_LIMIT + 30)) ] && echo yes || echo no)"

  # Case 7: the env-file rule of the SQL API checks, on made-up files in a temporary folder. db_dir (the working_dir
  # label of <prefix>-db), env_value and docker are stubbed; each records its calls in a file, since the checks call
  # them in subshells. No container is asked and nothing is sent.
  echo "Case 7: the env file for the SQL API password (made-up files, stubbed docker)"
  local tmp; tmp="$(mktemp -d "${TMPDIR:-/tmp}/cubebi-verify-selftest.XXXXXX")"
  mkdir -p "$tmp/copy/sub" "$tmp/other"
  printf 'CUBEJS_SQL_PASSWORD=made-up-copy-value\n' >"$tmp/copy/.env"
  printf 'CUBEJS_SQL_PASSWORD=made-up-other-value\n' >"$tmp/other/.env"
  cp "$tmp/copy/.env" "$tmp/copy/sub/.env"
  ln -s "$tmp/other/.env" "$tmp/copy/link.env"
  STUB_DB_DIR=""
  db_dir() { printf '%s' "$STUB_DB_DIR"; }
  env_value() { echo "$ENV_FILE" >>"$tmp/reads"; grep -E "^$1=" "$ENV_FILE" 2>/dev/null | head -1 | cut -d= -f2-; }
  docker() {
    echo "$*" >>"$tmp/docker-calls"
    case "$*" in *"SELECT channel"*) printf 'a\nb\nc\nd\n' ;; *) echo 'psql: error: password authentication failed' ;; esac
  }
  # sql_case <prefix> <env file as given, or empty> <db folder label, or empty>: runs check_sql_api with the counters
  # reset; sets reads and calls (how often the env file was read and docker was called) and why (its first FAIL text).
  sql_case() {
    P="$1"; ENV_FILE="$2"; [ -z "$ENV_FILE" ] || ENV_FILE="$(realpath -m -- "$ENV_FILE")"; STUB_DB_DIR="$3"
    : >"$tmp/reads"; : >"$tmp/docker-calls"; pass=0; fail=0
    why="$(check_sql_api | sed -n 's/^        //p' | head -1)"
    pass=0; fail=0; : >"$tmp/reads"; : >"$tmp/docker-calls"
    check_sql_api >/dev/null
    reads=$(wc -l <"$tmp/reads"); calls=$(wc -l <"$tmp/docker-calls")
    printf '      %s/%s checks passed/failed, %s read(s), %s docker call(s)%s\n' "$pass" "$fail" "$reads" "$calls" \
      "${why:+: $why}"
  }
  sql_case cubebi-rb "$tmp/copy/.env" "$tmp/copy"
  expect "a copy's own .env (in the folder of <prefix>-db) is used" "2/0 1 2" "$pass/$fail $reads $calls"
  sql_case cubebi-rb "$tmp/copy/sub/../.env" "$tmp/copy/"
  expect "  ... also written with .. and a trailing slash" "2/0 1 2" "$pass/$fail $reads $calls"
  sql_case cubebi-rb "$tmp/other/.env" "$tmp/copy"
  expect "an env file in another folder (such as the live .env) is refused, unread, nothing sent" "0/2 0 0" \
    "$pass/$fail $reads $calls"
  expect "  ... and the failure says why" yes "$(case "$why" in *"is not in $tmp/copy"*) echo yes ;; *) echo no ;; esac)"
  sql_case cubebi-rb "$tmp/copy/sub/.env" "$tmp/copy"
  expect "an env file in a subfolder of that folder is refused, unread, nothing sent" "0/2 0 0" "$pass/$fail $reads $calls"
  sql_case cubebi-rb "$tmp/copy/link.env" "$tmp/copy"
  expect "a link in that folder to an env file elsewhere is refused, unread, nothing sent" "0/2 0 0" \
    "$pass/$fail $reads $calls"
  sql_case cubebi-rb "$tmp/copy/.env" ""
  expect "an unreadable working_dir label (no <prefix>-db) is refused, unread, nothing sent" "0/2 0 0" \
    "$pass/$fail $reads $calls"
  sql_case cubebi-rb "" "$tmp/copy"
  expect "no env file for a copy: both fail, nothing read or sent (as before)" "0/2 0 0" "$pass/$fail $reads $calls"
  sql_case cubebi "$tmp/other/.env" ""
  expect "the prefix cubebi is unchanged: its env file is used wherever it is" "2/0 1 2" "$pass/$fail $reads $calls"
  rm -rf -- "$tmp"

  # Case 8: the one-shot migrate container and the schema version, on canned values (no stack needed).
  echo "Case 8: the migrate container's state and the schema version (canned values)"
  local state
  for state in "exited 0" "exited 1" "running 0" "created 0" "missing" ""; do
    pass=0; fail=0; check_migrate "$state" >/dev/null
    if [ "$state" = "exited 0" ]; then expect "migrate state '$state' passes" "1/0" "$pass/$fail"
    else expect "migrate state '${state:-(empty)}' fails" "0/1" "$pass/$fail"; fi
  done
  expect "the newest migration is the highest version, other names ignored" 0010 \
    "$(printf '0002_b.sql\n0010_j.sql\n0009_i.sql\n9999_x.txt\nREADME.md\n0011_Bad.sql\n' | newest_migration)"
  expect "no migration file gives nothing" "" "$(printf 'README.md\n' | newest_migration)"
  pass=0; fail=0; check_schema_version 0001 0001 >/dev/null
  expect "equal versions pass" "1/0" "$pass/$fail"
  pass=0; fail=0; check_schema_version 0002 0001 >/dev/null
  expect "a database behind the image fails" "0/1" "$pass/$fail"
  pass=0; fail=0; check_schema_version 0001 0002 >/dev/null
  expect "a database ahead of the image fails" "0/1" "$pass/$fail"
  pass=0; fail=0; check_schema_version "" 0001 >/dev/null
  expect "an unreadable image fails" "0/1" "$pass/$fail"
  pass=0; fail=0; check_schema_version 0001 "" >/dev/null
  expect "an unreadable or empty schema_migrations fails" "0/1" "$pass/$fail"

  # Case 9: the proxy's host list and header rules, on canned values (no stack needed).
  echo "Case 9: the host list, when an empty one fails, and the four security headers (canned values)"
  expect "the list is split at commas, trimmed and lower-cased, empty entries dropped" "a.example|b.example" \
    "$(host_list ' A.Example, ,b.example ,' | paste -sd'|' -)"
  expect "an empty list gives no name" "" "$(host_list '')"
  local P_SAVED="$P" e
  P=cubebi; e=$(CUBEBI_EXPECT_HOSTS=0 expect_hosts && echo yes || echo no)
  expect "the live prefix without CUBEBI_EXPECT_HOSTS may have an empty list" no "$e"
  P=cubebi; e=$(CUBEBI_EXPECT_HOSTS=1 expect_hosts && echo yes || echo no)
  expect "CUBEBI_EXPECT_HOSTS=1 (CI) requires a list" yes "$e"
  P=cubebi-rb; e=$(CUBEBI_EXPECT_HOSTS=0 expect_hosts && echo yes || echo no)
  expect "a copy's prefix requires a list, whatever CUBEBI_EXPECT_HOSTS says" yes "$e"
  P="$P_SAVED"
  tmp="$(mktemp -d "${TMPDIR:-/tmp}/cubebi-verify-selftest.XXXXXX")"
  { printf 'HTTP/1.1 200 OK\r\nContent-Type: text/html\r\n'
    printf '%s: %s\r\n' Content-Security-Policy "$CSP" X-Content-Type-Options nosniff Referrer-Policy same-origin \
      X-Frame-Options DENY
    printf 'Cache-Control: no-cache\r\n\r\n'; } >"$tmp/good"
  expect "the four headers with their exact values pass" "" "$(header_problems "$tmp/good")"
  expect "a header value is read without the line end" no-cache "$(header_value "$tmp/good" cache-control)"
  sed 's/^X-Frame-Options: DENY/X-Frame-Options: SAMEORIGIN/' "$tmp/good" >"$tmp/wrong"
  expect "another value fails" "X-Frame-Options is 'SAMEORIGIN'" "$(header_problems "$tmp/wrong")"
  grep -v '^Referrer-Policy' "$tmp/good" >"$tmp/missing"
  expect "a missing header fails" "Referrer-Policy occurs 0 times" "$(header_problems "$tmp/missing")"
  { head -n 2 "$tmp/good"; printf "Content-Security-Policy: default-src 'none'\r\n"; tail -n +3 "$tmp/good"; } >"$tmp/twice"
  expect "a header that occurs twice fails (an upstream value left beside the proxy's)" \
    "Content-Security-Policy occurs 2 times" "$(header_problems "$tmp/twice")"
  { printf 'HTTP/1.1 100 Continue\r\n\r\n'; cat "$tmp/good"; } >"$tmp/continue"
  expect "only the last response's headers count" "" "$(header_problems "$tmp/continue")"
  rm -rf -- "$tmp"

  echo "Self-test: $st_pass assertion(s) passed, $st_fail failed."
  [ "$st_fail" -eq 0 ] && { echo "Self-test passed."; return 0; }
  echo "Self-test FAILED."; return 1
}
if [ "${1:-}" = --self-test ]; then self_test; exit $?; fi

echo "Containers"
for c in $CONTAINERS; do
  state=$(docker inspect -f '{{.State.Status}}{{if .State.Health}}/{{.State.Health.Status}}{{end}}' "$c" 2>/dev/null || echo missing)
  case "$state" in running | running/healthy) ok "$c is $state" ;; *) bad "$c is $state" ;; esac
done
check_migrate "$(docker inspect -f '{{.State.Status}} {{.State.ExitCode}}' "$MIGRATE" 2>/dev/null || echo missing)"

echo "Schema of bi_app"
newest_file=$(docker exec "$P-platform" ls -1 /app/migrations 2>/dev/null | newest_migration)
db_version=$(docker exec "$P-db" psql -X -U cubebi_admin -d bi_app -Atc "select max(version) from schema_migrations" 2>/dev/null)
check_schema_version "$newest_file" "$db_version"

echo "Proxy and platform"
check "$P-proxy publishes the app's address ($B_HOSTPORT)" \
  "$(docker port "$P-proxy" 8080/tcp 2>/dev/null | paste -sd' ' -)" "127.0.0.1:$B_PORT"
check "$P-platform publishes no port" \
  "$(docker inspect -f '{{range $p, $b := .HostConfig.PortBindings}}{{$p}} {{end}}' "$P-platform" 2>/dev/null || echo unreadable)" ""
check "platform health endpoint (through the proxy)" "$(curl -s --max-time 30 "$B/api/health")" '{"ok":true}'
check "the proxy serves the UI" "$(code "$B/")" 200
check "saved charts API responds" "$(code "$B/api/charts")" 200

echo "Semantic layer"
views=$(curl -s --max-time 30 "$V/meta" | python3 -c "import json,sys; print(','.join(sorted(c['name'] for c in json.load(sys.stdin)['cubes'])))" 2>/dev/null)
check "model exposes exactly the two public views" "$views" "orders_overview,sales"

last_log_id() { curl -s --max-time 30 "$B/api/query-log?limit=1" | python3 -c "import json,sys; r=json.load(sys.stdin); print(r[0]['id'] if r else 0)" 2>/dev/null || echo 0; }
before=$(last_log_id)

# When the pre-aggregation is built from nothing (after the first start, or after the Cube Store volume was
# recreated) the refresh worker builds it one monthly partition at a time. Until the first partition exists the
# API answers "No pre-aggregation partitions were built yet"; after that, until the last one exists, it answers
# from the partitions built so far, with no error, so totals are too low. Wait (up to 5 minutes) until the revenue total Cube serves from the pre-aggregation equals the total computed directly
# from the database, then check it. The product-side fix is roadmap task 5.2.5.
# The bound is real: no request starts once 300 seconds have passed (bash SECONDS, whole seconds), and each
# request is cut off after 30, so the wait ends within 300 seconds plus one request.
db_total=$(docker exec "$P-db" psql -U cubebi_admin -d warehouse -Atc \
  "select round(sum(quantity*unit_price*(1-discount)),2) from sales.order_items" 2>/dev/null)
TQ='{"measures":["sales.revenue"]}'
WAIT_LIMIT=300
total_result=""; cube_total=""; waiting=no; wait_start=$SECONDS
wait_over() { [ $((SECONDS - wait_start)) -ge "$WAIT_LIMIT" ]; }
while :; do
  total_result=$(curl -s --max-time 30 -G "$V/load" --data-urlencode "query=$TQ")
  cube_total=$(echo "$total_result" | python3 -c "
import json, sys
d = json.load(sys.stdin)['data']
print(d[0].get('sales.revenue') or 0 if d else 0)" 2>/dev/null)
  if echo "$total_result" | grep -qE '"Continue wait"|No pre-aggregation partitions were built yet'; then
    :   # no partition yet, or the query is still running
  elif [ -n "$cube_total" ] && [ "$(echo "$total_result" | used_preaggs)" = "$PREAGG" ] &&
    { same_cents "$cube_total" "$db_total"; [ $? -eq 1 ]; }; then
    :   # served from a partly built pre-aggregation
  else
    break
  fi
  [ "$waiting" = no ] && info "waiting for the refresh worker to finish building the pre-aggregation..."
  waiting=yes
  wait_over || sleep 3
  if wait_over; then info "stopped waiting after $((SECONDS - wait_start))s (limit ${WAIT_LIMIT}s)"; break; fi
done
[ "$waiting" = yes ] && info "waited $((SECONDS - wait_start))s"
T="pre-aggregated revenue total equals the database total"
total_preagg=$(echo "$total_result" | used_preaggs)
if [ -z "$db_total" ]; then
  bad "$T" "the database total could not be read"
elif [ -z "$cube_total" ]; then
  bad "$T" "$(echo "$total_result" | head -c 200)"
elif [ "$total_preagg" != "$PREAGG" ]; then
  bad "$T" "expected the query to be served from '$PREAGG', got '$total_preagg'"
elif same_cents "$cube_total" "$db_total"; then
  ok "$T ($db_total)"
else
  bad "$T" "Cube $cube_total, database $db_total"
fi

# The month and category queries (check_month and check_category above), each retried on "Continue wait".
load_retry "$MQ"; check_month "$LOAD_ANSWER" "$db_total"
load_retry "$Q"; check_category "$LOAD_ANSWER"

sql_rows=$(curl -s --max-time 30 -X POST "$V/cubesql" -H 'Content-Type: application/json' \
  -d '{"query":"SELECT channel, MEASURE(revenue) FROM sales GROUP BY 1"}' | grep -c '"data"')
if [ "$sql_rows" -gt 0 ]; then ok "Semantic SQL over HTTP (cubesql) returns data"; else bad "Semantic SQL over HTTP (cubesql) returns data"; fi
convert=$(curl -s --max-time 30 -X POST "$V/convert-query" -H 'Content-Type: application/json' \
  -d '{"input":"sql","output":"rest","query":"SELECT category, MEASURE(revenue) FROM sales GROUP BY 1"}' |
  python3 -c "import json,sys; print(json.load(sys.stdin).get('status'))" 2>/dev/null)
check "SQL converts to a REST query (convert-query)" "$convert" "ok"

echo "Access controls"
check "unlisted Cube endpoint is blocked by the proxy" "$(code "$V/pre-aggregations/jobs")" 404
check "query-cancel route reaches Cube" "$(code -X DELETE "$V/running-query/verify-no-such-query")" 200
check "query-cancel route rejects a malformed id" "$(code -X DELETE "$V/running-query/bad.id")" 400

# /internal/... through the proxy: 404 from the proxy and never forwarded, with the stack's own token and without one.
# The token is written inside $P-platform into a private temporary file, as a header line curl reads (-H @file).
# Were a spelling forwarded, the platform would answer 200 with the token and 403 without it.
TOKEN_HEADER="$(mktemp "${TMPDIR:-/tmp}/cubebi-verify-token.XXXXXX")"
trap 'rm -f -- "$TOKEN_HEADER"' EXIT
docker exec "$P-platform" sh -c 'printf "X-Cubebi-Internal: %s\n" "$CUBEBI_INTERNAL_TOKEN"' >"$TOKEN_HEADER" 2>/dev/null
grep -qE '^X-Cubebi-Internal: .' "$TOKEN_HEADER" || : >"$TOKEN_HEADER"
internal_codes() { # internal_codes <path>: "<status without a token>/<status with the stack's token>", the path sent as is
  local without with
  without=$(code --path-as-is -X POST -H 'Content-Type: application/json' -d '{"records":[]}' "$B$1")
  if [ -s "$TOKEN_HEADER" ]; then
    with=$(code --path-as-is -X POST -H 'Content-Type: application/json' -H @"$TOKEN_HEADER" -d '{"records":[]}' "$B$1")
  else
    with="no-token-read"
  fi
  echo "$without/$with"
}
for path in /internal/query-log /INTERNAL/query-log //internal/query-log; do
  check "$path through the proxy is 404, without a token and with the valid one" "$(internal_codes "$path")" 404/404
done
INTERNAL_SPELLINGS="/Internal/Query-Log /%69nternal/query-log /internal%2Fquery-log /%2Finternal/query-log
  /./internal/query-log ///internal//query-log /api/../internal/query-log /api/%2e%2e/internal/query-log
  /cubejs-api/..%2Finternal/query-log /api/x/../../internal/query-log /api/..;/internal/query-log
  /api/..%5Cinternal/query-log /internal./query-log /internal;x/query-log /internal/query-log;x /internal/query-log/
  /internal/query-log. /internal/query-log/../../api/health"
wrong=""; n=0
for path in $INTERNAL_SPELLINGS; do
  n=$((n + 1)); got=$(internal_codes "$path"); [ "$got" = 404/404 ] || wrong="$wrong $path=$got"
done
if [ -z "$wrong" ]; then ok "$n other spellings of /internal/query-log are 404 too, with and without the token"
else bad "$n other spellings of /internal/query-log are 404 too, with and without the token" "got:$wrong"; fi

# Inside the network the platform still checks the token (Cube's logger hook posts there), and its own host guard
# still refuses a foreign Host. Run in $P-cube with Node's http module; the script reads the token from the
# container's environment, so it is on no command line and never printed.
inner=$(docker exec -i "$P-cube" node - 2>/dev/null <<'JS'
const http = require('node:http');
const token = process.env.CUBEBI_INTERNAL_TOKEN || '';
const req = (method, path, headers, body) => new Promise((resolve) => {
  const r = http.request({ host: 'platform', port: 8080, method, path, headers, timeout: 15000 }, (res) => {
    res.resume(); res.on('end', () => resolve(String(res.statusCode)));
  });
  r.on('timeout', () => r.destroy(new Error('timeout')));
  r.on('error', () => resolve('error'));
  r.end(body);
});
const post = (h) => req('POST', '/internal/query-log', { 'Content-Type': 'application/json', ...h }, '{"records":[]}');
(async () => {
  if (!token) { console.log('no-token no-token no-token no-token'); return; }
  const same = [...token].map((c) => (c === 'x' ? 'y' : 'x')).join(''); // differs at every position
  const out = [await post({}), await post({ 'X-Cubebi-Internal': same }), await post({ 'X-Cubebi-Internal': same + 'x' }),
    await req('GET', '/api/health', { Host: 'attacker.example:8080' })];
  console.log(out.join(' '));
})();
JS
)
read -r in_none in_same in_other in_host <<<"${inner:-unreadable unreadable unreadable unreadable}"
check "in the network, the platform refuses /internal/query-log without a token" "$in_none" 403
check "in the network, the platform refuses a wrong token of the same length" "$in_same" 403
check "in the network, the platform refuses a wrong token of another length" "$in_other" 403
check "in the network, the platform's own host guard refuses a foreign Host" "$in_host" 403
# Cube's own port must verify token signatures, not just the presence of a token.
CUBE="${CUBE_URL:-http://127.0.0.1:18451}/cubejs-api/v1"
forged=$(python3 -c "
import base64, hashlib, hmac, json, time
b = lambda o: base64.urlsafe_b64encode(json.dumps(o).encode()).rstrip(b'=').decode()
head = b({'alg': 'HS256', 'typ': 'JWT'}) + '.' + b({'sub': 'verify', 'exp': int(time.time()) + 300})
sig = hmac.new(b'not-the-real-secret', head.encode(), hashlib.sha256).digest()
print(head + '.' + base64.urlsafe_b64encode(sig).rstrip(b'=').decode())")
check "Cube refuses a request without a token" "$(code "$CUBE/meta")" 403
check "Cube refuses a token that is not a JWT" "$(code -H 'Authorization: not-a-real-token' "$CUBE/meta")" 403
check "Cube refuses a JWT signed with the wrong secret" "$(code -H "Authorization: $forged" "$CUBE/meta")" 403
sleep 1
leaked=$(docker logs "$P-cube" --since 60s 2>&1 | grep -cF "$forged")
check "a rejected token is not written to the Cube container log" "$leaked" 0

echo "Host allow-list (the proxy, on every path)"
# A web page can aim its own domain at 127.0.0.1 (DNS rebinding); such requests carry a foreign Host header.
hcode() { code -H "Host: $1" "$B${2:-/api/health}"; } # hcode <Host value> [path]: the status of a GET
check "a foreign Host is refused on / (403)" "$(hcode "attacker.example:$B_PORT" /)" 403
check "a foreign Host is refused on /api/health (403)" "$(hcode "attacker.example:$B_PORT")" 403
check "localhost.attacker.example is refused (403)" "$(hcode localhost.attacker.example /)" 403
# HTTP/1.1 requires a Host header, so a request without one is sent as HTTP/1.0; an empty Host in HTTP/1.1 is refused
# by Caddy before any route (400).
check "a request with no Host is refused (403), an empty Host too (400)" \
  "$(code --http1.0 -H 'Host:' "$B/")/$(code -H 'Host;' "$B/")" 403/400
check "the service name platform is refused through the proxy (403)" "$(hcode platform /)/$(hcode platform:8080)" 403/403
wrong=""; n=0
for h in proxy cube db cube-refresh "$P-platform" "$P-proxy" 127.0.0.2 0.0.0.0 10.246.10.1 127.1 '[::2]' \
  '[::ffff:127.0.0.1]' 'localhost.'; do
  n=$((n + 1)); got=$(hcode "$h" /); [ "$got" = 403 ] || wrong="$wrong $h=$got"
done
if [ -z "$wrong" ]; then ok "$n other service names, IP literals and spellings are refused (403)"
else bad "$n other service names, IP literals and spellings are refused (403)" "got:$wrong"; fi
check "loopback names in any case and with a port are accepted (LOCALHOST, Localhost:port, 127.0.0.1, [::1]:port)" \
  "$(hcode LOCALHOST) $(hcode "Localhost:$B_PORT" /) $(hcode 127.0.0.1) $(hcode "[::1]:$B_PORT")" "200 200 200 200"
# The names of CUBEBI_ALLOWED_HOSTS, as the proxy container has them (not a secret). The rehearsal and CI write two
# made-up names; on the live stack the list is usually empty and these two checks are skipped, unless
# CUBEBI_EXPECT_HOSTS=1 or the prefix is a copy's, where an empty list fails them.
L1="every listed name is accepted, also in upper case and with a port (/ and /api/health)"
L2="near misses of the listed names are refused (a suffix, a prefix, a trailing dot)"
mapfile -t listed < <(host_list "$(docker exec "$P-proxy" printenv CUBEBI_ALLOWED_HOSTS 2>/dev/null)")
if [ "${#listed[@]}" -eq 0 ]; then
  if expect_hosts; then
    why="CUBEBI_ALLOWED_HOSTS of $P-proxy is empty or unreadable, but this run must check listed names (CUBEBI_EXPECT_HOSTS=1 or a copy)"
    bad "$L1" "$why"; bad "$L2" "$why"
  else
    info "CUBEBI_ALLOWED_HOSTS is empty on this stack: the two checks of listed names are skipped"
  fi
else
  wrong=""
  for h in "${listed[@]}"; do
    up="$(printf '%s' "$h" | tr 'a-z' 'A-Z')"
    for v in "$h /" "$h /api/health" "$up /api/health" "$h:$B_PORT /"; do
      got=$(hcode "${v% *}" "${v#* }"); [ "$got" = 200 ] || wrong="$wrong ${v% *}${v#* }=$got"
    done
  done
  if [ -z "$wrong" ]; then ok "$L1 (${#listed[@]} names)"; else bad "$L1" "got:$wrong"; fi
  wrong=""
  for h in "${listed[@]}"; do
    for v in "$h.attacker.example" "${h}x" "x$h" "attacker.$h" "$h."; do
      got=$(hcode "$v" /); [ "$got" = 403 ] || wrong="$wrong $v=$got"
    done
  done
  if [ -z "$wrong" ]; then ok "$L2 (${#listed[@]} names)"; else bad "$L2" "got:$wrong"; fi
fi

echo "Security headers and the client's files"
HDRS="$(mktemp -d "${TMPDIR:-/tmp}/cubebi-verify-headers.XXXXXX")"
trap 'rm -f -- "$TOKEN_HEADER"; rm -rf -- "$HDRS"' EXIT
heads() { curl -s --max-time 30 -o "$HDRS/body" -D "$HDRS/$1" "${@:2}"; } # heads <name> <curl args...>
heads root "$B/"
for spec in "${SECURITY_HEADERS[@]}"; do
  check "${spec%%|*} on / is exactly the set value" "$(header_value "$HDRS/root" "${spec%%|*}")" "${spec#*|}"
done
asset="$(grep -oE '/assets/[A-Za-z0-9_.-]+\.js' "$HDRS/body" | head -n 1)"
inline="$(python3 -c "
import re, sys
html = open(sys.argv[1], encoding='utf-8').read()
tags = re.findall(r'<script\b([^>]*)>(.*?)</script>', html, re.S | re.I)
print(sum(1 for attrs, body in tags if 'src=' not in attrs or body.strip()))
print('yes' if re.search(r'<script src=\"/theme-init\.js\"></script>', html) else 'no')" "$HDRS/body" 2>/dev/null | paste -sd' ' -)"
check "index.html has no inline script and loads /theme-init.js as a classic script" "$inline" "0 yes"
heads asset "$B${asset:-/assets/none.js}"
heads api "$B/api/health"
heads missing "$B/verify-no-such-file"
heads foreign -H "Host: attacker.example:$B_PORT" "$B/"
heads internal -X POST "$B/internal/query-log"
wrong=""
for f in asset api missing foreign internal; do
  p="$(header_problems "$HDRS/$f")"; [ -z "$p" ] || wrong="$wrong [$f: $p]"
done
if [ -z "$wrong" ]; then ok "the four headers are also exact, once each, on an asset, /api/health, a 404, a 403 and /internal"
else bad "the four headers are also exact, once each, on an asset, /api/health, a 404, a 403 and /internal" "$wrong"; fi
heads index "$B/index.html"
check "index.html is served no-cache (/ and /index.html)" \
  "$(header_value "$HDRS/root" Cache-Control)/$(header_value "$HDRS/index" Cache-Control)" "no-cache/no-cache"
check "a hashed asset (${asset:-none found}) is served immutable" "$(header_value "$HDRS/asset" Cache-Control)" \
  "public, max-age=31536000, immutable"
heads theme "$B/theme-init.js"
check "theme-init.js (no hash in its name) is served, no-cache and not immutable" \
  "$(head -n 1 "$HDRS/theme" | cut -d' ' -f2) $(header_value "$HDRS/theme" Cache-Control)" "200 no-cache"
check "an unknown path is the file server's 404" "$(head -n 1 "$HDRS/missing" | cut -d' ' -f2)" 404

echo "SQL API (Postgres protocol)"
check_sql_api


echo "Query log"
logged=no
for _ in $(seq 1 10); do
  [ "$(last_log_id)" -gt "$before" ] && { logged=yes; break; }
  sleep 1
done
check "queries made by this script were recorded" "$logged" yes

# Failures must be recorded too, one row per request. The proxy mints each request id and appends the caller's id
# as a suffix (Cube may add "-span-N" after it), so rows are found by that suffix.
RID="verify-$(date +%s)-$$"
curl -s --max-time 30 -o /dev/null -H "x-request-id: $RID-rest" -G "$V/load" --data-urlencode 'query={}'
curl -s --max-time 30 -o /dev/null -H "x-request-id: $RID-sql" -X POST "$V/cubesql" -H 'Content-Type: application/json' \
  -d '{"query":"SELECT no_such_column FROM sales"}'
curl -s --max-time 30 -o /dev/null -H "x-request-id: $RID-hidden" -G "$V/load" --data-urlencode 'query={"measures":["orders.count"]}'
rows_for() { curl -s --max-time 30 "$B/api/query-log?limit=200" | python3 -c "
import json, re, sys
suffix = re.compile(r'-' + re.escape('$RID-$1') + r'(-span-[0-9]+)?$')
rows = [r for r in json.load(sys.stdin) if suffix.search(r.get('request_id') or '')]
print(str(len(rows)) + ':' + ','.join(sorted(set(r['status'] for r in rows))))" 2>/dev/null; }
for _ in $(seq 1 10); do
  [ "$(rows_for rest)" != "0:" ] && [ "$(rows_for sql)" != "0:" ] && [ "$(rows_for hidden)" != "0:" ] && break
  sleep 1
done
sleep 3   # let a late second event for the same request arrive, if there is one
check "a failing REST query is recorded once, as an error" "$(rows_for rest)" "1:error"
check "a failing SQL statement is recorded once, as an error" "$(rows_for sql)" "1:error"
check "a request Cube reports twice is recorded once, as an error" "$(rows_for hidden)" "1:error"

echo "Isolation"
for c in "$P-cube" "$P-cube-refresh"; do
  check "$c telemetry is off" "$(docker exec "$c" printenv CUBEJS_TELEMETRY 2>/dev/null)" false
done
check "$P-cubestore telemetry is off" "$(docker exec "$P-cubestore" printenv CUBESTORE_TELEMETRY 2>/dev/null)" false
for c in $CONTAINERS; do
  out=$(docker exec "$c" cat /proc/net/tcp /proc/net/tcp6 2>/dev/null | python3 -c "
import sys, ipaddress, socket, struct
lines = sys.stdin.read().splitlines()
if not lines:
    print('unreadable'); sys.exit()
net = ipaddress.ip_network('$SUBNET'); outside = set()
for l in lines:
    p = l.split()
    if len(p) < 4 or p[0] == 'sl' or p[3] != '01':   # 01 = established
        continue
    h, port = p[2].split(':')
    if len(h) == 8:
        ip = socket.inet_ntoa(struct.pack('<I', int(h, 16)))
    else:
        b = bytes.fromhex(h)   # four 32-bit words, each in host byte order
        v6 = ipaddress.IPv6Address(b''.join(b[i:i + 4][::-1] for i in range(0, 16, 4)))
        ip = str(v6.ipv4_mapped or v6)
    a = ipaddress.ip_address(ip)
    if a.is_loopback or (a.version == 4 and a in net):
        continue
    outside.add(f'{ip}:{int(port, 16)}')
print(','.join(sorted(outside)) or 'none')")
  check "$c has no open connection outside $SUBNET (snapshot)" "$out" none
done
published=$(docker ps --filter "name=^$P-" --format '{{.Ports}}' | tr ',' '\n' | grep -- '->' | grep -vc '127.0.0.1:')
check "every published port is bound to localhost only" "$published" 0

echo "Sample data"
fp=$(docker exec "$P-db" psql -U cubebi_admin -d warehouse -Atc "select (select count(*) from sales.customers)||'/'||(select count(*) from sales.products)||'/'||(select count(*) from sales.orders)||'/'||(select count(*) from sales.order_items)||'/'||(select round(sum(quantity*unit_price*(1-discount)),2) from sales.order_items)||'/'||(select md5(string_agg(id||':'||customer_id||':'||created_at||':'||status||':'||channel, ',' order by id)) from sales.orders)" 2>/dev/null)
if [ -z "$fp" ]; then
  bad "sample warehouse is readable"
elif [ "$fp" = "$REFERENCE_FP" ]; then
  ok "sample warehouse is identical to the reference dataset (anchor 2026-12-02)"
elif [ "${CUBEBI_EXPECT_REFERENCE:-0}" = 1 ]; then
  # Set by the rehearsal, which seeds with the reference anchor: a mismatch there means the
  # dataset no longer reproduces (for example after a Postgres image change or a seed edit).
  bad "sample warehouse is identical to the reference dataset (anchor 2026-12-02)" "got $fp"
else
  ok "sample warehouse is readable"
  info "fingerprint $fp"
  info "differs from the reference dataset; expected unless SEED_ANCHOR_DATE=2026-12-02 was set at first start"
fi

echo
if [ "$fail" -eq 0 ]; then
  printf '\033[32mAll %d checks passed.\033[0m\n' "$pass"
else
  printf '\033[31m%d of %d checks failed.\033[0m\n' "$fail" "$((pass + fail))"
  exit 1
fi
