#!/usr/bin/env bash
# Smoke test for a running cubebi stack. Run after every install, rebuild or upgrade:
#
#   ./scripts/verify.sh
#
# Exits non-zero if any check fails. Needs: bash, curl, docker, python3.
# It only reads, apart from a handful of test queries (some deliberately failing) that are
# written to the query log and the Cube container log. On a fresh install it first waits (up to 5 minutes, plus
# the last request of at most 30 seconds) until the refresh worker has finished building the pre-aggregation, so
# that partial answers are not checked.
set -uo pipefail

cd "$(dirname "$0")/.."
# Defaults describe the standard install. scripts/rehearse-rebuild.sh overrides them for its temporary copy.
P="${CUBEBI_PREFIX:-cubebi}"
B="${CUBEBI_URL:-http://127.0.0.1:18450}"
V="$B/cubejs-api/v1"
SUBNET="${CUBEBI_SUBNET:-10.246.10.0/24}"
CONTAINERS="$P-db $P-cubestore $P-cube $P-cube-refresh $P-web"
# Fingerprint of the sample warehouse seeded with SEED_ANCHOR_DATE=2026-12-02 on the pinned Postgres image:
# customers/products/orders/order_items/revenue/md5(all orders).
REFERENCE_FP="6000/240/71480/179308/29432231.17/47b02cc75b56ce712340532b3e8ae846"

pass=0; fail=0
ok()   { pass=$((pass + 1)); printf '  \033[32mPASS\033[0m  %s\n' "$1"; }
bad()  { fail=$((fail + 1)); printf '  \033[31mFAIL\033[0m  %s\n' "$1"; [ -n "${2:-}" ] && printf '        %s\n' "$2"; }
info() { printf '  ....  %s\n' "$1"; }
check() { if [ "$2" = "$3" ]; then ok "$1"; else bad "$1" "expected '$3', got '$2'"; fi; }
code() { curl -s -o /dev/null -w '%{http_code}' "$@"; }
env_value() { grep -E "^$1=" .env 2>/dev/null | head -1 | cut -d= -f2-; }

echo "Containers"
for c in $CONTAINERS; do
  state=$(docker inspect -f '{{.State.Status}}{{if .State.Health}}/{{.State.Health.Status}}{{end}}' "$c" 2>/dev/null || echo missing)
  case "$state" in running | running/healthy) ok "$c is $state" ;; *) bad "$c is $state" ;; esac
done

echo "Web app and API"
check "web app health endpoint" "$(curl -s "$B/api/health")" '{"ok":true}'
check "web app serves the UI" "$(code "$B/")" 200
check "saved charts API responds" "$(code "$B/api/charts")" 200

echo "Semantic layer"
views=$(curl -s "$V/meta" | python3 -c "import json,sys; print(','.join(sorted(c['name'] for c in json.load(sys.stdin)['cubes'])))" 2>/dev/null)
check "model exposes exactly the two public views" "$views" "orders_overview,sales"

last_log_id() { curl -s "$B/api/query-log?limit=1" | python3 -c "import json,sys; r=json.load(sys.stdin); print(r[0]['id'] if r else 0)" 2>/dev/null || echo 0; }
before=$(last_log_id)

# On a fresh install the refresh worker builds the pre-aggregation one monthly partition at a time. Until the
# first partition exists the API answers "No pre-aggregation partitions were built yet"; after that, until the
# last one exists, it answers from the partitions built so far, with no error, so totals are too low. Wait (up
# to 5 minutes) until the revenue total Cube serves from the pre-aggregation equals the total computed directly
# from the database, then check it. The product-side fix is roadmap task 5.2.5.
# The bound is real: no request starts once 300 seconds have passed (bash SECONDS, whole seconds), and each
# request is cut off after 30, so the wait ends within 300 seconds plus one request.
db_total=$(docker exec "$P-db" psql -U cubebi_admin -d warehouse -Atc \
  "select round(sum(quantity*unit_price*(1-discount)),2) from sales.order_items" 2>/dev/null)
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

# Grouped by month with no date range, so it covers date-grouped queries (every dated chart) without depending on
# today's date. The rows must come from the day rollup and add up to the database total to the cent.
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
MQ='{"measures":["sales.revenue"],"timeDimensions":[{"dimension":"sales.ordered_at","granularity":"month"}]}'
M="revenue by month (no date range) is pre-aggregated and sums to the database total"
month_result=$(curl -s --max-time 30 -G "$V/load" --data-urlencode "query=$MQ")
month_preagg=$(echo "$month_result" | used_preaggs)
month_sum=$(echo "$month_result" | monthly_sum "$db_total"); month_rc=$?
if [ -z "$db_total" ]; then
  bad "$M" "the database total could not be read"
elif [ "$month_preagg" != "$PREAGG" ]; then
  bad "$M" "expected the query to be served from '$PREAGG', got '$month_preagg'"
elif [ "$month_rc" -eq 0 ]; then
  ok "$M ($month_sum)"
elif [ "$month_rc" -eq 1 ]; then
  bad "$M" "rows sum to $month_sum, database $db_total"
else
  bad "$M" "$(echo "$month_result" | head -c 200)"
fi

# Grouped by category over the whole dataset, so the answer does not depend on today's date: 8 categories.
Q='{"measures":["sales.revenue"],"dimensions":["sales.category"]}'
result=$(curl -s -G "$V/load" --data-urlencode "query=$Q")
rows=$(echo "$result" | python3 -c "import json,sys; print(len(json.load(sys.stdin).get('data', [])))" 2>/dev/null || echo 0)
if [ "$rows" = 8 ]; then ok "REST query returns data (8 rows, one per category)"
else bad "REST query returns data (8 rows, one per category)" "got $rows rows: $(echo "$result" | head -c 200)"; fi
check "query is served from the Cube Store pre-aggregation" "$(echo "$result" | used_preaggs)" "$PREAGG"

sql_rows=$(curl -s -X POST "$V/cubesql" -H 'Content-Type: application/json' \
  -d '{"query":"SELECT channel, MEASURE(revenue) FROM sales GROUP BY 1"}' | grep -c '"data"')
if [ "$sql_rows" -gt 0 ]; then ok "Semantic SQL over HTTP (cubesql) returns data"; else bad "Semantic SQL over HTTP (cubesql) returns data"; fi
convert=$(curl -s -X POST "$V/convert-query" -H 'Content-Type: application/json' \
  -d '{"input":"sql","output":"rest","query":"SELECT category, MEASURE(revenue) FROM sales GROUP BY 1"}' |
  python3 -c "import json,sys; print(json.load(sys.stdin).get('status'))" 2>/dev/null)
check "SQL converts to a REST query (convert-query)" "$convert" "ok"

echo "Access controls"
check "unlisted Cube endpoint is blocked by the proxy" "$(code "$V/pre-aggregations/jobs")" 404
check "internal query-log endpoint rejects a missing token" \
  "$(code -X POST "$B/internal/query-log" -H 'Content-Type: application/json' -d '{"records":[]}')" 403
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
# A web page can aim its own domain at 127.0.0.1 (DNS rebinding); such requests carry a foreign Host header.
check "web app refuses a request with a foreign Host header" "$(code -H 'Host: attacker.example:18450' "$B/api/query-log")" 403
check "query-cancel route reaches Cube" "$(code -X DELETE "$V/running-query/verify-no-such-query")" 200
check "query-cancel route rejects a malformed id" "$(code -X DELETE "$V/running-query/bad.id")" 400

echo "SQL API (Postgres protocol)"
SQLPW=$(env_value CUBEJS_SQL_PASSWORD)
# The password is handed to docker through the environment (-e NAME with no value), never as an
# argument: command lines are readable by every user on the host.
channels=$(PGPASSWORD="$SQLPW" docker exec -e PGPASSWORD "$P-db" psql -h cube -p 15432 -U cubebi -d db -Atc \
  "SELECT channel, MEASURE(revenue) FROM sales GROUP BY 1" 2>/dev/null | wc -l)
check "SQL API answers a semantic query (4 channels)" "$channels" 4
refusal=$(PGPASSWORD=wrong-password docker exec -e PGPASSWORD "$P-db" psql -h cube -p 15432 -U cubebi -d db -Atc "SELECT 1" 2>&1)
case "$refusal" in
  *"password authentication failed"*) ok "SQL API rejects a wrong password" ;;
  *) bad "SQL API rejects a wrong password" "$(echo "$refusal" | head -1)" ;;
esac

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
curl -s -o /dev/null -H "x-request-id: $RID-rest" -G "$V/load" --data-urlencode 'query={}'
curl -s -o /dev/null -H "x-request-id: $RID-sql" -X POST "$V/cubesql" -H 'Content-Type: application/json' \
  -d '{"query":"SELECT no_such_column FROM sales"}'
curl -s -o /dev/null -H "x-request-id: $RID-hidden" -G "$V/load" --data-urlencode 'query={"measures":["orders.count"]}'
rows_for() { curl -s "$B/api/query-log?limit=200" | python3 -c "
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
