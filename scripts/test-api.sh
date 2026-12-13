#!/usr/bin/env bash
# Runs the API tests (tests/api/*.test.mjs, Node's built-in test runner) against a running stack.
#
#   CUBEBI_URL=http://127.0.0.1:18550 ./scripts/test-api.sh     # a throwaway copy (rehearse-rebuild.sh KEEP=1)
#   CUBEBI_TESTS_ALLOW_LIVE=1 ./scripts/test-api.sh             # the stack on 18450: CI's own stack, or on the
#                                                               # owner's word only (the tests write)
#
# The tests create and delete their own objects (names start with apitest-). So that they never write to the live
# stack by accident, the address is checked against an allow-list before anything else is done:
#   - a copy:  http://127.0.0.1:1855x (one optional trailing slash), container prefix cubebi-rb; in slot N (plan 1.1
#              package 8: CUBEBI_SLOT and the slot binding of scripts/slots.sh) only that slot's copy, 18550+10N to
#              18559+10N, prefix cubebi-rbN (another slot's ports, or its prefix, are refused);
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
# Sign-in (plan 1.3 package 2, step 12). The stack's own .env is found from the working-directory label of <prefix>-db
# (the folder Compose was started from, as verify.sh finds it): a copy's own .env, or CI's; the run refuses (exit 2)
# when it is missing or unreadable, or holds no KEYCLOAK_ADMIN_PASSWORD. No apitest-user-… user may exist in realm
# cubebi before the run. Ten users apitest-user-<random> are created through `docker exec -i <prefix>-keycloak
# kcadm.sh --no-config` (the administrator's password by name, KC_CLI_PASSWORD; each user's random password in a JSON
# body on stdin), and their names and passwords reach the Node container by name only (APITEST_USER_<n>,
# APITEST_PASSWORD_<n>). Users 1 to 4 have the country Germany and no group (so that the tests that read data through
# the proxy see rows under the access policies of plan 1.4 package 2); users 5 to 10 are that package's identities
# (tests/api/access-policies.test.mjs): finance with Germany, Germany alone, all-countries with Germany, all-countries
# and finance with Germany, finance without a country, and no group and no country. The database's own sums per country
# (revenue, cost, orders, the rows of the pre-aggregation, the smallest and largest line cost; not secret) are read
# through psql in <prefix>-db's warehouse and handed over as APITEST_TRUTH.
# They are deleted on every exit path, and the run fails if an apitest- user is left. Every test
# file that calls a route signs in once as the first of them, before its first test (useSession in tests/api/lib.mjs),
# sends the session's cookie, CSRF token and Origin on every request, and signs out after its last test (plan 1.3
# package 3), so the tests do not rely on routes that are open without a session. After the Node tests,
# tests/api/sessions.mjs runs in a second container (cubebi-apitest-sessions) as a coprocess: the session cases that
# need psql or kcadm.sh. It keeps the cookies, codes and passwords in its own memory and asks this script,
# one line at a time, for the operations it needs (set a session's last check or last request back, read its row, set a
# sign-out cut-off, disable, delete or sign out a test user, read the platform's log since a mark, ...), naming a session only by its id_hash (the SHA-256
# of its cookie) and a user only by name. No cookie, code or password is ever on a command line or in a file here.
#
# The two Node containers are cubebi-apitest and cubebi-apitest-sessions (in slot N cubebi-apitestN and
# cubebi-apitestN-sessions); they get CUBEBI_SLOT, and tests/api/lib.mjs repeats the slot's allow-list.
#
# Variables: CUBEBI_SLOT, CUBEBI_URL, CUBEBI_TESTS_ALLOW_LIVE, CUBEBI_PREFIX (optional, must match), CUBEBI_TESTS_DIR (default:
# this tree's tests/api; a scratch copy of the tests for trying a deliberately broken one).
# Exit status: 0 all passed; 1 a test failed, the content changed or apitest- objects (or users) exist; 2 refused or
# unusable.
# Needs: bash, docker, openssl, python3, sha256sum.
set -euo pipefail

NODE_IMAGE="node:22-alpine@sha256:1314fb30ec37592d5845e5a160d522c0e680972aa534549940b8d73bde88481a"

refuse() { printf 'test-api: %s\n' "$*" >&2; exit 2; }

# ---- 0. The slot binding (plan 1.1 package 8) --------------------------------------------------------------------
# shellcheck source=scripts/slots.sh
. "$(dirname "$0")/slots.sh"
slot_bind "$(cd "$(dirname "$0")/.." && pwd -P)" test-api.sh || exit 2
CONTAINER="cubebi-apitest$SLOT_SFX"
SESSIONS_CONTAINER="cubebi-apitest$SLOT_SFX-sessions"
COPY_PORT4="$(slot_port4 "$SLOT")"

# ---- 1. The allow-list. Nothing above this block sends a request or runs docker. -------------------------------
url="${CUBEBI_URL:-http://127.0.0.1:18450}"
url="${url%/}"
if [[ "$url" =~ ^http://127\.0\.0\.1:${COPY_PORT4}[0-9]$ ]]; then
  prefix="$(slot_copy_project "$SLOT")"; target="the throwaway copy of slot $SLOT"
elif [[ "$url" =~ ^http://127\.0\.0\.1:18450$ ]]; then
  [ "${CUBEBI_TESTS_ALLOW_LIVE:-}" = 1 ] ||
    refuse "refusing $url: that is the live stack, and the tests write. Point CUBEBI_URL at a copy" \
      "(http://127.0.0.1:18550, from KEEP=1 ./scripts/rehearse-rebuild.sh --worktree). Only the owner may ask for" \
      "CUBEBI_TESTS_ALLOW_LIVE=1 (CI sets it for its own throwaway stack)."
  prefix="cubebi"; target="the stack on 18450 (CUBEBI_TESTS_ALLOW_LIVE=1)"
else
  refuse "refusing CUBEBI_URL=$url: in slot $SLOT only http://127.0.0.1:${COPY_PORT4}x (its copy) is accepted; never localhost (the one address is 127.0.0.1)."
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

for c in "$CONTAINER" "$SESSIONS_CONTAINER"; do
  if docker ps -a --format '{{.Names}}' | grep -qx "$c"; then
    refuse "a container named $c already exists (another run?); it is not removed automatically."
  fi
done

# ---- 3. The sign-in test users (plan 1.3 package 2, step 12) -----------------------------------------------------
db_dir="$(docker inspect -f '{{index .Config.Labels "com.docker.compose.project.working_dir"}}' "$prefix-db" 2>/dev/null)" ||
  refuse "could not read the working-directory label of $prefix-db"
env_file="$db_dir/.env"
[ -n "$db_dir" ] && [ -f "$env_file" ] && [ -r "$env_file" ] ||
  refuse "the stack's .env ($env_file, from the working-directory label of $prefix-db) is missing or unreadable; the session tests cannot run."
env_value() { grep -E "^$1=" "$env_file" 2>/dev/null | head -n 1 | cut -d= -f2-; }
KC_PW="$(env_value KEYCLOAK_ADMIN_PASSWORD)" || true   # a missing key: the refusal below, not a silent exit
[ -n "$KC_PW" ] || refuse "$env_file holds no KEYCLOAK_ADMIN_PASSWORD; the session tests cannot run."
CUBEBI_FIRST_ADMIN_PASSWORD="$(env_value CUBEBI_FIRST_ADMIN_PASSWORD)" || true
[ -n "$CUBEBI_FIRST_ADMIN_PASSWORD" ] || refuse "$env_file holds no CUBEBI_FIRST_ADMIN_PASSWORD; the first-administrator sign-in test cannot run."
# kc <kcadm arguments...>: kcadm.sh in <prefix>-keycloak as the administrator, signed in on the fly (--no-config: no
# file), the password passed by name; stdin is passed on (for -f -).
kc() {
  KC_CLI_PASSWORD="$KC_PW" docker exec -i -e KC_CLI_PASSWORD "$prefix-keycloak" /opt/keycloak/bin/kcadm.sh "$@" \
    --no-config --server http://localhost:8080/auth --realm master --user admin 2>/dev/null
}
test_users() { kc get users -r cubebi -q search=apitest-user- -q max=1000 --fields username --format csv --noquotes </dev/null; }
# The first-administrator test (tests/api/first-admin.test.mjs) types the .env's first password as owner. It is sent
# only while the account's state still allows it (G2 pass 3 of epic 1.3, S3; plan rule 13: wrong passwords only for the
# tests' own users): the marker's account (realm attribute cubebi_first_admin, as verify.sh reads it) is named owner, is
# enabled, still has UPDATE_PASSWORD pending, and has no failed sign-in counted against it. Those are the states this
# can see: the owner changed the password, the account was renamed, disabled, deleted or locked, or a failure is counted.
# For each of them the password stays in this script, the test is skipped with the reason (a fixed text, no
# identifier), and no attempt is counted against the administrator. What it cannot see: an administrator's reset to a
# new temporary password leaves UPDATE_PASSWORD pending, so the .env value would be sent once and one failure counted;
# on the live stack that needs CUBEBI_TESTS_ALLOW_LIVE=1 (the owner's word) in the first place.
# A state that could not be read (the realm, the marker, the account, its brute-force status, or an answer that is not
# the expected JSON) is not a reason to skip: the run refuses with exit 2, as for every other unreadable input here
# (G2 pass 4 of epic 1.3, S1), so CI and a fresh copy cannot lose this test to a failed read.
# FIRST_ADMIN_PY <mode>: "marker" reads the realm on stdin and prints the marker's user id; "state" reads the account and
# its brute-force status (separated by a line "----") and prints "pending", "skip: <reason>" or "unreadable: <what>".
FIRST_ADMIN_PY='
import json, sys
mode = sys.argv[1]
text = sys.stdin.read()
try:
    if mode == "marker":
        print(json.loads(text)["attributes"]["cubebi_first_admin"].split()[-1])
    else:
        account, brute = (json.loads(part) for part in text.split("\n----\n"))
        if not isinstance(account, dict) or not isinstance(brute, dict) or not account.get("id"):
            raise ValueError("not an account and a brute-force status")
        if account.get("username") != "owner":
            print("skip: the marker account is no longer named owner")
        elif not account.get("enabled"):
            print("skip: the first administrator is disabled")
        elif "UPDATE_PASSWORD" not in (account.get("requiredActions") or []):
            print("skip: the first password has already been changed (no UPDATE_PASSWORD pending)")
        elif brute.get("disabled") or int(brute.get("numFailures") or 0) != 0:
            print("skip: failed sign-ins are already counted against the first administrator")
        else:
            print("pending")
except Exception:
    print("unreadable: the answers for the first administrator are not the expected JSON")
'
# first_admin_state: prints "pending", "skip: <reason>" or "unreadable: <what>". Only kcadm's own not-found line for
# exactly the marker's account counts as "deleted" (a state, as in verify.sh's first_admin_check); any other failed read
# is "unreadable".
first_admin_state() {
  local realm id account brute rc=0
  realm="$(kc get realms/cubebi </dev/null)" || { echo "unreadable: realm cubebi could not be read"; return; }
  id="$(printf '%s' "$realm" | python3 -I -c "$FIRST_ADMIN_PY" marker)"
  [[ "$id" =~ ^[0-9a-f-]{36}$ ]] || { echo "unreadable: the first-administrator marker could not be read"; return; }
  account="$(KC_CLI_PASSWORD="$KC_PW" docker exec -i -e KC_CLI_PASSWORD "$prefix-keycloak" /opt/keycloak/bin/kcadm.sh \
    get "users/$id" -r cubebi --no-config --server http://localhost:8080/auth --realm master --user admin </dev/null 2>&1)" || rc=$?
  if [ "$rc" -ne 0 ]; then
    if printf '%s\n' "$account" | grep -qxF "Resource not found for url: http://localhost:8080/auth/admin/realms/cubebi/users/$id"; then
      echo "skip: the marker account no longer exists"
    else
      echo "unreadable: the marker account could not be read"
    fi
    return
  fi
  account="$(printf '%s' "$account" | sed -n '/^{/,$p')"   # without kcadm's "Logging into ..." line
  brute="$(kc get "attack-detection/brute-force/users/$id" -r cubebi </dev/null)" ||
    { echo "unreadable: the brute-force status of the first administrator could not be read"; return; }
  printf '%s\n----\n%s' "$account" "$brute" | python3 -I -c "$FIRST_ADMIN_PY" state
}
existing="$(test_users)" || refuse "could not list the users of realm cubebi through $prefix-keycloak"
first_admin="$(first_admin_state)"
case "$first_admin" in
  pending)
    export CUBEBI_FIRST_ADMIN_PASSWORD
    unset CUBEBI_FIRST_ADMIN_SKIP   # a value from the caller's environment must not skip the test
    echo "First administrator: UPDATE_PASSWORD pending and no failed sign-in; its sign-in test sends the .env first password." ;;
  "skip: "*)
    unset CUBEBI_FIRST_ADMIN_PASSWORD
    export CUBEBI_FIRST_ADMIN_SKIP="${first_admin#skip: }"
    echo "First administrator: $CUBEBI_FIRST_ADMIN_SKIP; its sign-in test is skipped and no password is sent for owner." ;;
  *)
    unset CUBEBI_FIRST_ADMIN_PASSWORD CUBEBI_FIRST_ADMIN_SKIP
    refuse "${first_admin#unreadable: } through $prefix-keycloak, so the first-administrator test can neither run nor be" \
      "skipped for a known reason; nothing was created." ;;
esac
[ -z "$existing" ] || {
  echo "test-api: $(printf '%s\n' "$existing" | grep -c .) apitest-user- user(s) already exist in realm cubebi; refusing to run." >&2
  exit 1
}
uid_of() { kc get users -r cubebi -q username="$1" -q exact=true --fields id --format csv --noquotes </dev/null; }
remove_users() {
  local u id
  for u in $(test_users 2>/dev/null); do
    case "$u" in apitest-user-*)
      id="$(uid_of "$u")" || id=""
      if [[ "$id" =~ ^[0-9a-f-]{36}$ ]]; then
        psql_q -c "delete from public.sessions where user_sub = '$id'" \
          -c "delete from public.signed_out_everywhere where user_sub = '$id'" >/dev/null 2>&1 || true
        kc delete "users/$id" -r cubebi </dev/null >/dev/null || true
      fi ;;
    esac
  done
}
cleanup() {
  docker rm -fv "$CONTAINER" "$SESSIONS_CONTAINER" >/dev/null 2>&1 || true
  remove_users
}
trap cleanup EXIT
trap 'exit 130' INT TERM
# group_id <name>: the id of realm cubebi's top-level group of that name, or nothing.
group_id() {
  kc get groups -r cubebi -q search="$1" -q exact=true --fields id,path --format csv --noquotes </dev/null |
    awk -F, -v p="/$1" '$2 == p { print $1 }'
}
fin_gid="$(group_id finance)" || fin_gid=""; all_gid="$(group_id all-countries)" || all_gid=""
[[ "$fin_gid" =~ ^[0-9a-f-]{36}$ ]] && [[ "$all_gid" =~ ^[0-9a-f-]{36}$ ]] ||
  refuse "realm cubebi has no single group finance and all-countries (the realm script 0005 makes the second); nothing was created."
# The users: n | country (or -) | groups (comma-separated, or -). 1 to 4 for the existing tests; 5 to 10 for plan 1.4
# package 2's identities.
TEST_USERS='1|Germany|-
2|Germany|-
3|Germany|-
4|Germany|-
5|Germany|finance
6|Germany|-
7|Germany|all-countries
8|Germany|all-countries,finance
9|-|finance
10|-|-'
export APITEST_TRUTH
# Per country: revenue, cost, orders, the rows of the pre-aggregation revenue_by_day (one per day and combination of its
# other dimensions), and the smallest and largest cost of one order line.
APITEST_TRUTH="$(docker exec "$prefix-db" psql -X -U cubebi_admin -d warehouse -Atc "select json_object_agg(country, json_build_array(rev, cost, orders, rollup_rows, lo, hi))
  from (select c.country, round(coalesce(sum(x.rev), 0), 2) as rev, round(coalesce(sum(x.cost), 0), 2) as cost,
  (select count(*) from sales.orders o2 join sales.customers c2 on c2.id = o2.customer_id where c2.country = c.country) as orders,
  count(distinct (c.segment, x.channel, x.status, x.brand, x.category, x.day)) as rollup_rows, coalesce(min(x.cost), 0) as lo,
  coalesce(max(x.cost), 0) as hi
  from sales.customers c left join (select o.customer_id, oi.quantity * oi.unit_price * (1 - oi.discount) as rev,
  oi.quantity * p.unit_cost as cost, o.channel, o.status, p.brand, p.category,
  date_trunc('day', o.created_at::timestamptz at time zone 'UTC') as day from sales.order_items oi join sales.orders o
  on o.id = oi.order_id join sales.products p on p.id = oi.product_id) x on x.customer_id = c.id group by c.country) t" 2>/dev/null)" || APITEST_TRUTH=""
[[ "$APITEST_TRUTH" == "{"*"Germany"*"France"*"}" || "$APITEST_TRUTH" == "{"*"France"*"Germany"*"}" ]] ||
  refuse "the sample data's sums per country could not be read from $prefix-db's warehouse; nothing was created."
while IFS='|' read -r n country groups; do
  name="apitest-user-$(openssl rand -hex 4)"; pw="$(openssl rand -hex 24)"
  export "APITEST_USER_$n" "APITEST_PASSWORD_$n"
  printf -v "APITEST_USER_$n" '%s' "$name"; printf -v "APITEST_PASSWORD_$n" '%s' "$pw"
  attrs=""; [ "$country" = - ] || attrs=",\"attributes\":{\"country\":[\"$country\"]}"
  printf '{"username":"%s","enabled":true,"email":"%s@example.invalid","emailVerified":true,"firstName":"Api","lastName":"Test %s"%s,"credentials":[{"type":"password","temporary":false,"value":"%s"}]}' \
    "$name" "$name" "$n" "$attrs" "$pw" | kc create users -r cubebi -f - >/dev/null || refuse "could not create the test user $name"
  if [ "$groups" != - ]; then
    id="$(uid_of "$name")" || id=""
    [[ "$id" =~ ^[0-9a-f-]{36}$ ]] || refuse "could not read the id of the test user $name"
    for g in ${groups//,/ }; do
      gid="$fin_gid"; [ "$g" = finance ] || gid="$all_gid"
      kc update "users/$id/groups/$gid" -r cubebi -n </dev/null >/dev/null || refuse "could not put the test user $name in $g"
    done
  fi
done <<<"$TEST_USERS"
unset name pw attrs id gid
echo "Created ten test users in realm cubebi (apitest-user-…; 5 to 10 with the groups and countries of plan 1.4 package 2)."

# Test files share their ten apitest users. A plain sign-out in one file's after hook records that user's cut-off, which
# can correctly reject another file's concurrent callback. Serialize test files so each after hook finishes before the next
# file signs in; signIn's one next-second retry handles a sequential sign-out in that second. The session suite and unit
# tests retain the deliberate concurrent/racing cases.
rc=0
docker run --rm --name "$CONTAINER" --network host --read-only --user node \
  -v "$tests_dir:/tests/api:ro" -w /tests \
  -e CUBEBI_SLOT -e CUBEBI_URL -e CUBEBI_TESTS_ALLOW_LIVE -e CUBEBI_INTERNAL_TOKEN_LENGTH="$token_len" -e CUBEBI_FIRST_ADMIN_PASSWORD -e CUBEBI_FIRST_ADMIN_SKIP \
  -e APITEST_USER_1 -e APITEST_PASSWORD_1 -e APITEST_USER_2 -e APITEST_PASSWORD_2 \
  -e APITEST_USER_3 -e APITEST_PASSWORD_3 -e APITEST_USER_4 -e APITEST_PASSWORD_4 \
  -e APITEST_USER_5 -e APITEST_PASSWORD_5 -e APITEST_USER_6 -e APITEST_PASSWORD_6 \
  -e APITEST_USER_7 -e APITEST_PASSWORD_7 -e APITEST_USER_8 -e APITEST_PASSWORD_8 \
  -e APITEST_USER_9 -e APITEST_PASSWORD_9 -e APITEST_USER_10 -e APITEST_PASSWORD_10 -e APITEST_TRUTH \
  "$NODE_IMAGE" node --test --test-concurrency=1 --test-reporter=spec --test-timeout=120000 'api/*.test.mjs' || rc=$?

# ---- 4. The session cases that need psql or kcadm.sh (tests/api/sessions.mjs, as a coprocess) --------------------
# answer <operation> <arguments...>: one operation for sessions.mjs; prints "ok <answer>" or "error <why>". Every
# argument is checked against a fixed pattern before it reaches SQL or kcadm.sh.
admin_sql() { docker exec "$prefix-db" psql -X -U cubebi_admin -d bi_app -v ON_ERROR_STOP=1 -At -c "$1" 2>/dev/null; }
MARKS=()
# A direct request to the platform's unpublished port, for package 4's internal-path refusals. The JSON request (which
# may hold a session cookie) is passed by environment name only; only the status and fixed JSON error body come back.
DIRECT_JS='
const request = JSON.parse(Buffer.from(process.env.DIRECT_REQUEST || "", "base64").toString("utf8"));
fetch("http://127.0.0.1:8080" + request.path, { method: request.method, headers: request.headers, body: request.body, signal: AbortSignal.timeout(10000) })
  .then(async (r) => { console.log(JSON.stringify({ status: r.status, body: await r.text() })); process.exit(0); })
  .catch(() => process.exit(1));
'
answer() {
  local op="$1" a="${2:-}" b="${3:-}" id out
  case "$op" in
    setback | expire | unseal | idle | aftercutoff | row | rowscan) [[ "$a" =~ ^[0-9a-f]{64}$ ]] || { echo "error bad id_hash"; return; } ;;
    count | kcsessions | disable | delete | adminlogout | group | ungroup | clearrows | cutoff | readcutoff) [[ "$a" =~ ^apitest-user-[0-9a-f]{8}$ ]] || { echo "error bad user"; return; } ;;
    direct) [[ "$a" =~ ^[A-Za-z0-9+/=]{20,20000}$ ]] || { echo "error bad direct request"; return; } ;;
  esac
  case "$op" in
    setback)
      [[ "$b" =~ ^[0-9]{1,5}$ ]] || { echo "error bad seconds"; return; }
      out="$(admin_sql "update public.sessions set validated_at = now() - interval '$b seconds', next_check_at = now() + interval '60 seconds' - interval '$b seconds' where id_hash = decode('$a', 'hex')")" &&
        echo "ok ${out#UPDATE }" || echo "error psql" ;;
    expire) out="$(admin_sql "update public.sessions set expires_at = now() - interval '1 second' where id_hash = decode('$a', 'hex')")" &&
        echo "ok ${out#UPDATE }" || echo "error psql" ;;
    unseal) out="$(admin_sql "update public.sessions set refresh_enc = '\\x01'::bytea || decode(md5(random()::text) || md5(random()::text), 'hex') where id_hash = decode('$a', 'hex')")" &&
        echo "ok ${out#UPDATE }" || echo "error psql" ;;
    idle)
      [[ "$b" =~ ^[0-9]{1,5}$ ]] || { echo "error bad seconds"; return; }
      out="$(admin_sql "update public.sessions set last_seen_at = now() - interval '$b seconds' where id_hash = decode('$a', 'hex')")" &&
        echo "ok ${out#UPDATE }" || echo "error psql" ;;
    aftercutoff)
      out="$(admin_sql "select (auth_time > (select at from public.signed_out_everywhere where user_sub = sessions.user_sub))::int from public.sessions where id_hash = decode('$a', 'hex')")" &&
        echo "ok $out" || echo "error psql" ;;
    purge) out="$(admin_sql "delete from public.sessions where expires_at <= now() or last_seen_at <= now() - interval '30 minutes'")" && echo "ok ${out#DELETE }" || echo "error psql" ;;
    direct)
      out="$(DIRECT_REQUEST="$a" docker exec -e DIRECT_REQUEST "$prefix-platform" node -e "$DIRECT_JS" 2>/dev/null)" &&
        echo "ok $out" || echo "error direct request" ;;
    row)
      out="$(admin_sql "select row_to_json(t) from (select encode(id_hash, 'hex') as id_hash, user_sub, idp_sid, username, display_name, email, claims, csrf_token, encode(refresh_enc, 'hex') as refresh_enc, auth_time, last_seen_at, expires_at from public.sessions where id_hash = decode('$a', 'hex')) t")" ||
        { echo "error psql"; return; }
      if [ -z "$out" ]; then echo "ok none"; else echo "ok $(printf '%s' "$out" | base64 -w0)"; fi ;;
    rowscan)
      # The row as text, searched here for the client secret (handed to grep on a pipe, never on a command line) and
      # for a JWT; only the two counts are answered. An empty secret is refused (G1 of package 2, note 4): an empty
      # pattern file matches nothing, so the scan would pass without having looked for anything.
      # A missing key makes env_value's grep fail; `|| true` keeps set -e from ending the script silently there, so
      # the refusal below is answered (G1 of package 2, pass 2 note 3).
      local secret
      secret="$(env_value KEYCLOAK_PLATFORM_CLIENT_SECRET)" || true
      [ -n "$secret" ] || { echo "error no KEYCLOAK_PLATFORM_CLIENT_SECRET to scan for"; return; }
      out="$(admin_sql "select concat_ws(' ', user_sub, idp_sid, username, display_name, email, claims::text, csrf_token, encode(refresh_enc, 'escape')) from public.sessions where id_hash = decode('$a', 'hex')")" ||
        { unset secret; echo "error psql"; return; }
      echo "ok $(printf '%s\n' "$out" | grep -cF -f /dev/fd/3 3< <(printf '%s\n' "$secret") || true) $(printf '%s\n' "$out" | grep -cE 'eyJ[A-Za-z0-9_-]*\.[A-Za-z0-9_-]*\.' || true)"
      unset secret ;;
    count)
      id="$(uid_of "$a")" || id=""; [[ "$id" =~ ^[0-9a-f-]{36}$ ]] || { echo "error no such user"; return; }
      out="$(admin_sql "select count(*) from public.sessions where user_sub = '$id'")" && echo "ok $out" || echo "error psql" ;;
    clearrows)
      id="$(uid_of "$a")" || id=""; [[ "$id" =~ ^[0-9a-f-]{36}$ ]] || { echo "error no such user"; return; }
      out="$(admin_sql "delete from public.sessions where user_sub = '$id'")" && echo "ok ${out#DELETE }" || echo "error psql" ;;
    cutoff)
      id="$(uid_of "$a")" || id=""; [[ "$id" =~ ^[0-9a-f-]{36}$ ]] || { echo "error no such user"; return; }
      out="$(admin_sql "insert into public.signed_out_everywhere (user_sub, at) values ('$id', now()) on conflict (user_sub) do update set at = now() returning floor(extract(epoch from at))::bigint")" &&
        out="${out%%$'\n'*}" && echo "ok $out" || echo "error psql" ;;
    readcutoff)
      id="$(uid_of "$a")" || id=""; [[ "$id" =~ ^[0-9a-f-]{36}$ ]] || { echo "error no such user"; return; }
      out="$(admin_sql "select floor(extract(epoch from at))::bigint from public.signed_out_everywhere where user_sub = '$id'")" &&
        echo "ok $out" || echo "error psql" ;;
    kcsessions)
      id="$(uid_of "$a")" || id=""; [[ "$id" =~ ^[0-9a-f-]{36}$ ]] || { echo "error no such user"; return; }
      out="$(kc get "users/$id/sessions" -r cubebi </dev/null | python3 -I -c 'import json,sys; print(len(json.load(sys.stdin)))' 2>/dev/null)" &&
        echo "ok $out" || echo "error kcadm" ;;
    disable | delete | adminlogout | group | ungroup)
      id="$(uid_of "$a")" || id=""; [[ "$id" =~ ^[0-9a-f-]{36}$ ]] || { echo "error no such user"; return; }
      local gid=""
      if [ "$op" = group ] || [ "$op" = ungroup ]; then
        gid="$(kc get groups -r cubebi -q search=finance -q exact=true --fields id --format csv --noquotes </dev/null)" || gid=""
        [[ "$gid" =~ ^[0-9a-f-]{36}$ ]] || { echo "error no group finance"; return; }
      fi
      case "$op" in
        disable) kc update "users/$id" -r cubebi -s enabled=false </dev/null >/dev/null ;;
        delete) kc delete "users/$id" -r cubebi </dev/null >/dev/null ;;
        adminlogout) kc create "users/$id/logout" -r cubebi -b '{}' </dev/null >/dev/null ;;
        group) kc update "users/$id/groups/$gid" -r cubebi -n </dev/null >/dev/null ;;
        ungroup) kc delete "users/$id/groups/$gid" -r cubebi </dev/null >/dev/null ;;
      esac && echo "ok done" || echo "error kcadm" ;;
    mark) MARKS+=("$(date -u +%Y-%m-%dT%H:%M:%S.%NZ)"); echo "ok $((${#MARKS[@]} - 1))" ;;
    log)
      [[ "$a" =~ ^[0-9]{1,4}$ ]] && [ -n "${MARKS[$a]:-}" ] || { echo "error bad mark"; return; }
      sleep 1   # the platform's last lines reach the log
      echo "ok $(docker logs --since "${MARKS[$a]}" "$prefix-platform" 2>&1 | base64 -w0)" ;;
    logall) sleep 1; echo "ok $(docker logs "$prefix-platform" 2>&1 | base64 -w0)" ;;
    *) echo "error unknown operation" ;;
  esac
}
echo "Session cases (tests/api/sessions.mjs; psql and kcadm.sh asked of this script):"
s_passed=0; s_failed=1
coproc SESSIONS { docker run -i --rm --name "$SESSIONS_CONTAINER" --network host --read-only --user node \
  -v "$tests_dir:/tests/api:ro" -w /tests -e CUBEBI_SLOT -e CUBEBI_URL -e CUBEBI_TESTS_ALLOW_LIVE \
  -e APITEST_USER_1 -e APITEST_PASSWORD_1 -e APITEST_USER_2 -e APITEST_PASSWORD_2 \
  -e APITEST_USER_3 -e APITEST_PASSWORD_3 -e APITEST_USER_4 -e APITEST_PASSWORD_4 \
  "$NODE_IMAGE" node api/sessions.mjs; }
# Duplicates of the coprocess's two pipes: bash closes its own when the coprocess ends, and its last lines must still be
# read.
s_pid="$SESSIONS_PID"
exec {s_in}<&"${SESSIONS[0]}" {s_out}>&"${SESSIONS[1]}"
while IFS= read -r line <&"$s_in"; do
  case "$line" in
    "@ask "*) read -r -a req <<<"${line#@ask }"; answer "${req[@]}" >&"$s_out" ;;
    "@done "*) read -r _ s_passed s_failed <<<"$line" ;;
    *) printf '%s\n' "$line" ;;
  esac
done
wait "$s_pid" 2>/dev/null || true
exec {s_in}<&- {s_out}>&-
echo "Session cases: $s_passed passed, $s_failed failed."
[ "$s_failed" = 0 ] || rc=1

h2="$(content_hash)" || { echo "test-api: could not take the content hash after the tests." >&2; exit 1; }
echo "Content hash after:  $h2"
after_left="$(leftovers)" || { echo "test-api: could not count apitest- objects after the tests." >&2; exit 1; }
remove_users
users_left="$(test_users)" || users_left="unreadable"
status=0
if [ -n "$users_left" ]; then echo "test-api: apitest-user- users are left in realm cubebi (or could not be listed)." >&2; status=1; fi
if [ "$rc" -ne 0 ]; then echo "test-api: the tests failed (node exit $rc)." >&2; status=1; fi
if [ "$h1" != "$h2" ]; then echo "test-api: the saved content changed during the tests." >&2; status=1; fi
if [ "$after_left" != 0 ]; then echo "test-api: $after_left apitest- object(s) were left behind." >&2; status=1; fi
if [ "$status" -eq 0 ]; then echo "API TESTS PASSED (content unchanged, no apitest- object or user left)."; else echo "API TESTS FAILED."; fi
exit "$status"
