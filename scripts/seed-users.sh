#!/usr/bin/env bash
# Seeds the demo users of realm cubebi (package 4 of the 1.2 plan, task 1.2.3; docs/guide/demo-users.md): one user per
# country of the sample warehouse, one in the group finance, and one per built-in role (demo-admin also in the group
# all-countries, plan 1.4 package 2), all with the password DEMO_USERS_PASSWORD.
#
#   CUBEBI_PREFIX=cubebi-rb CUBEBI_ENV_FILE=<copy>/.env ./scripts/seed-users.sh
#                                               # forced (the default): each new user must change the password at
#                                               # the first sign-in
#   CUBEBI_PREFIX=cubebi-rb CUBEBI_ENV_FILE=<copy>/.env ./scripts/seed-users.sh --unforced
#                                               # no forced change, for a copy, CI's test containers and the tests of
#                                               # later epics, which sign in through the standard flow; refused for
#                                               # the prefix cubebi (the live stack) whatever else is set
#   ./scripts/seed-users.sh --live              # the prefix cubebi (the default): refused (exit 2) without --live,
#                                               # which only the owner's word allows on the live install (CI passes
#                                               # it for its own throwaway stack); always forced there
#   ./scripts/seed-users.sh --self-test         # the refusals (a stub docker that must not be called), the user list
#                                               # against the sample warehouse and the request it builds; no Docker
#
# Idempotent: it creates only the demo users that do not exist (one partial import with "skip if it exists"), never
# changes an existing user (not its password either), and then reads every demo user back: each must be enabled, with
# its country, its group (finance, all-countries or none; it must be in exactly the one listed of those two) and exactly
# its role of the four. demo-admin is in all-countries: a new one is created in it; an existing one is never changed
# here (the realm script 0005_all_countries.sh adds it once, before any seed runs). A difference fails (exit 1) and names the
# user; fix it in the admin console or delete the user and run this again. A second run therefore changes nothing.
# Before it creates anyone it refuses (exit 1) when any client of realm cubebi allows a direct access grant (the realm
# script 0003 turns admin-cli's off; G1 review of package 2, S4).
#
# Where it runs: kcadm.sh in a throwaway container <prefix>-seed-users of the image <prefix>-realm:local on the network
# <prefix>-net, which <prefix>-keycloak must be attached to, removed when it exits (docker run --rm). The script for
# that container is handed over on stdin; it reads nothing from the working tree.
#
# Secrets (rule 1 of the 1.2 plan): the administrator's password (KEYCLOAK_ADMIN_PASSWORD) and DEMO_USERS_PASSWORD
# are read from the env file (CUBEBI_ENV_FILE; default the .env beside this script, for the prefix cubebi only; for any
# other prefix it must be set and lie in the folder <prefix>-db was started from, as verify.sh requires), or, with
# --from-environment, from this process's environment (the tests). They reach the container only through its
# environment, passed by name (-e NAME), never on a command line; kcadm.sh signs in with KC_CLI_PASSWORD and keeps its
# token on a tmpfs; the password reaches Keycloak only in the JSON body on stdin (-f -). Nothing is written to a file.
# The output is printed only after it was checked to hold neither value.
#
# Slots (plan 1.1 package 8): CUBEBI_SLOT must be the slot of the tree this script lies in (the slot binding of
# scripts/slots.sh); --live is refused in a linked worktree (the live .env and the live stack belong to the main
# checkout).
#
# Variables: CUBEBI_SLOT, CUBEBI_PREFIX (default cubebi), CUBEBI_ENV_FILE.
# Exit status: 0 the demo users are as listed; 1 a step failed or a user differs; 2 refused before anything was asked.
# Needs: bash, docker, python3.
set -uo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd -P)"
SELF="$ROOT/scripts/$(basename "$0")"
# shellcheck source=scripts/slots.sh
. "$ROOT/scripts/slots.sh"
slot_bind "$ROOT" seed-users.sh || exit 2
REALM=cubebi
ADMIN_USER=admin

# The demo users: user name | country (as in the sample warehouse) | group (finance, all-countries or -) | realm role |
# last name.
DEMO_USERS='demo-ae|United Arab Emirates|-|viewer|United Arab Emirates
demo-sa|Saudi Arabia|-|viewer|Saudi Arabia
demo-qa|Qatar|-|viewer|Qatar
demo-kw|Kuwait|-|viewer|Kuwait
demo-om|Oman|-|viewer|Oman
demo-bh|Bahrain|-|viewer|Bahrain
demo-eg|Egypt|-|viewer|Egypt
demo-jo|Jordan|-|viewer|Jordan
demo-gb|United Kingdom|-|viewer|United Kingdom
demo-de|Germany|-|viewer|Germany
demo-fr|France|-|viewer|France
demo-us|United States|-|viewer|United States
demo-finance|United Arab Emirates|finance|viewer|Finance
demo-admin|United Arab Emirates|all-countries|admin|Admin
demo-developer|United Arab Emirates|-|developer|Developer
demo-explorer|United Arab Emirates|-|explorer|Explorer
demo-viewer|United Arab Emirates|-|viewer|Viewer'

refuse() { printf 'seed-users: %s\n' "$*" >&2; exit 2; }
fail() { printf 'seed-users: %s\n' "$*" >&2; exit 1; }

# seed_refusal <prefix> <forced|unforced> <live: 0|1>: prints why and returns 1 when the run must not start (review
# pass 2, S9: no unforced seed on the live prefix; G2 review of epic 1.2, S3: the live prefix only with --live).
seed_refusal() {
  [[ "$1" =~ ^cubebi(-[a-z0-9]+)*$ ]] ||
    { echo "CUBEBI_PREFIX '$1' is not a container prefix (cubebi, or cubebi-<name>)."; return 1; }
  if [ "$1" = cubebi ] && [ "${3:-0}" != 1 ]; then
    echo "the prefix cubebi is the live stack: seeding it needs --live, which only the owner's word allows (demo users" \
      "share one password, and one of them is CubeBI's admin). For a copy set CUBEBI_PREFIX=cubebi-rb and" \
      "CUBEBI_ENV_FILE. Nothing was asked or changed."
    return 1
  fi
  if [ "$1" != cubebi ] && [ "${3:-0}" = 1 ]; then
    echo "--live is only for the prefix cubebi; CUBEBI_PREFIX is $1. Nothing was asked or changed."
    return 1
  fi
  if [ "$2" = unforced ] && [ "$1" = cubebi ]; then
    echo "--unforced is refused for the prefix cubebi (the live stack): demo users there must change the shared" \
      "password at the first sign-in. Nothing was asked or changed."
    return 1
  fi
  return 0
}

# BUILD: bash functions for the container (and the self-test), with no secret in them. build_body prints the partial
# import request for every demo user, with the password from DEMO_USERS_PASSWORD; SEED_MODE is forced or unforced.
# An import gives a user exactly the realm roles it names, so each also gets default-roles-cubebi, which a user created
# in the console or through the admin API gets by itself (the account roles, offline access).
BUILD='
json_str() { local s="$1"; s="${s//\\/\\\\}"; s="${s//\"/\\\"}"; printf "\"%s\"" "$s"; }
build_body() {
  local u country group role last first=1 temp=false actions="[]"
  if [ "$SEED_MODE" = forced ]; then temp=true; actions="[\"UPDATE_PASSWORD\"]"; fi
  printf "{\"ifResourceExists\":\"SKIP\",\"users\":["
  while IFS="|" read -r u country group role last; do
    [ -n "$u" ] || continue
    [ "$first" = 1 ] || printf ","
    first=0
    printf "{\"username\":%s,\"enabled\":true,\"email\":%s,\"emailVerified\":true,\"firstName\":\"Demo\",\"lastName\":%s," \
      "$(json_str "$u")" "$(json_str "$u@example.invalid")" "$(json_str "$last")"
    printf "\"attributes\":{\"country\":[%s]},\"groups\":[%s],\"realmRoles\":[%s],\"requiredActions\":%s," \
      "$(json_str "$country")" "$([ "$group" = - ] || json_str "/$group")" "$(json_str "$role"),\"default-roles-cubebi\"" "$actions"
    printf "\"credentials\":[{\"type\":\"password\",\"temporary\":%s,\"value\":%s}]}" "$temp" "$(json_str "$DEMO_USERS_PASSWORD")"
  done <<<"$SEED_USERS"
  printf "]}"
}
'

# RUN: the script the container runs (bash -s). It signs in, refuses a realm whose clients allow a direct grant,
# imports the missing users, and prints the documents the host checks, separated by lines "----": the import result,
# the demo users, the members of finance, the members of all-countries, and the users of each of the four roles. No
# secret is printed.
RUN='
set -euo pipefail
umask 077
CFG=/run/cubebi-kcadm/kcadm.config
trap "rm -f -- \"$CFG\"" EXIT
KCADM=/opt/keycloak/bin/kcadm.sh
kc() { "$KCADM" "$@" --config "$CFG" </dev/null; }
'"$BUILD"'
"$KCADM" config credentials --server http://keycloak:8080/auth --realm master --user "$ADMIN_USER" --config "$CFG" </dev/null >/dev/null 2>&1 ||
  { echo "seed-users: the administrator could not sign in to Keycloak (KEYCLOAK_ADMIN_PASSWORD of the env file)." >&2; exit 1; }
unset KC_CLI_PASSWORD
grants="$(kc get clients -r cubebi --fields clientId,directAccessGrantsEnabled --format csv --noquotes)" ||
  { echo "seed-users: the clients of realm cubebi could not be read; nothing was created." >&2; exit 1; }
if printf "%s\n" "$grants" | grep -q ",true$"; then
  echo "seed-users: a client of realm cubebi allows a direct access grant ($(printf "%s\n" "$grants" | grep ",true$" | cut -d, -f1 | paste -sd" " -)); the realm script 0003 must have run first. Nothing was created." >&2
  exit 1
fi
result="$(build_body | "$KCADM" create partialImport -r cubebi -f - -o --config "$CFG")" ||
  { echo "seed-users: the import of the demo users failed (does DEMO_USERS_PASSWORD meet the password policy?); nothing was created." >&2; exit 1; }
unset DEMO_USERS_PASSWORD
printf "%s\n----\n" "$result"
kc get users -r cubebi -q search=demo- -q briefRepresentation=false -q max=1000
printf "\n----\n"
gid="$(kc get groups -r cubebi -q search=finance -q exact=true --fields id --format csv --noquotes)"
[ -n "$gid" ] && [ "$(printf "%s\n" "$gid" | wc -l)" -eq 1 ] || { echo "seed-users: realm cubebi has no single group finance." >&2; exit 1; }
kc get "groups/$gid/members" -r cubebi -q max=1000 --fields username
printf "\n----\n"
gid=""
while IFS=, read -r id path; do [ "$path" != /all-countries ] || gid="${gid:+$gid
}$id"; done <<<"$(kc get groups -r cubebi -q search=all-countries -q exact=true --fields id,path --format csv --noquotes)"
[ -n "$gid" ] && [ "$(printf "%s\n" "$gid" | wc -l)" -eq 1 ] || { echo "seed-users: realm cubebi has no single group all-countries (the realm script 0005 creates it)." >&2; exit 1; }
kc get "groups/$gid/members" -r cubebi -q max=1000 --fields username
for role in admin developer explorer viewer; do
  printf "\n----\n"
  kc get "roles/$role/users" -r cubebi -q max=1000 --fields username
done
printf "\n"
'

# CHECK_PY <forced|unforced>: reads the documents on stdin and the expected users in SEED_USERS; prints a summary and
# every difference, and exits 1 when there is one. It prints user names, countries, groups and roles only.
CHECK_PY='
import json, os, sys
mode = sys.argv[1]
try:
    docs = [json.loads(p) for p in sys.stdin.read().split("\n----\n")]
    result, users, finance, everywhere = docs[0], docs[1], docs[2], docs[3]
    roles = dict(zip(("admin", "developer", "explorer", "viewer"), docs[4:8]))
    assert len(docs) == 8
except Exception as e:
    print("the answers from Keycloak were not what was expected (%s)" % type(e).__name__); sys.exit(1)
expected = [l.split("|") for l in os.environ["SEED_USERS"].splitlines() if l]
added = sorted(r.get("resourceName") for r in result.get("results") or [] if r.get("action") == "ADDED")
skipped = sorted(r.get("resourceName") for r in result.get("results") or [] if r.get("action") == "SKIPPED")
by_name = {u.get("username"): u for u in users}
fin = {m.get("username") for m in finance}
allc = {m.get("username") for m in everywhere}
has = {r: {m.get("username") for m in us} for r, us in roles.items()}
bad = []
for name, country, group, role, _ in expected:
    u = by_name.get(name)
    if not u:
        bad.append("%s: missing" % name); continue
    if u.get("enabled") is not True:
        bad.append("%s: disabled" % name)
    got = (u.get("attributes") or {}).get("country")
    if got != [country]:
        bad.append("%s: country is %s, wanted %s" % (name, json.dumps(got), json.dumps([country])))
    if (name in fin) != (group == "finance"):
        bad.append("%s: %s group finance" % (name, "in" if name in fin else "not in"))
    if (name in allc) != (group == "all-countries"):
        bad.append("%s: %s group all-countries" % (name, "in" if name in allc else "not in"))
    mine = sorted(r for r in has if name in has[r])
    if mine != [role]:
        bad.append("%s: roles %s, wanted [%s]" % (name, ", ".join(mine) or "none", role))
    if name in added:
        forced = "UPDATE_PASSWORD" in (u.get("requiredActions") or [])
        if forced != (mode == "forced"):
            bad.append("%s: created %s a forced password change" % (name, "with" if forced else "without"))
unknown = sorted(n for n in by_name if n.startswith("demo-") and n not in {e[0] for e in expected})
print("demo users: %d listed; created now: %d%s; there already: %d (not changed)." % (
    len(expected), len(added), " (%s password change at the first sign-in)" % ("with a forced" if mode == "forced" else "without a") if added else "",
    len(skipped)))
if unknown:
    print("other users whose names start with demo- (left alone): " + ", ".join(unknown))
if bad:
    print("differences: " + "; ".join(bad)); sys.exit(1)
print("every demo user is enabled, with its country, its group and its role.")
'

# ---- Self-test ----------------------------------------------------------------------------------------------------
self_test() {
  local passes=0 failures=0 rc calls out
  expect() { if [ "$2" = "$3" ]; then printf '  PASS  %s\n' "$1"; passes=$((passes + 1));
             else printf '  FAIL  %s (wanted %s, got %s)\n' "$1" "$2" "$3"; failures=$((failures + 1)); fi; }
  # A stub docker, exported as a function so the script run below uses it instead of the real one: it reports each
  # call on file descriptor 3 (a pipe to this test, no file) and fails.
  docker() { echo "docker $*" >&3; return 1; }
  export -f docker
  # run_seed <args...>: the script in a child bash with the stub docker; sets rc and calls (the docker calls, joined).
  run_seed() {
    local out
    out="$( { bash "$SELF" "$@" 3>&1 >/dev/null 2>/dev/null; echo "rc=$?"; } )"
    rc="${out##*rc=}"; calls="$(printf '%s' "${out%rc=*}" | tr '\n' ' ' | sed 's/ *$//')"
  }
  echo "The unforced mode is refused for the live prefix, before any docker command (review pass 2, S9)"
  out="$(CUBEBI_PREFIX=""; export CUBEBI_PREFIX; run_seed --unforced; echo "$rc|$calls")"
  expect "CUBEBI_PREFIX empty, --unforced: exit 2, no docker command" "2|" "$out"
  out="$(unset CUBEBI_PREFIX; run_seed --unforced; echo "$rc|$calls")"
  expect "CUBEBI_PREFIX unset (the default cubebi), --unforced: exit 2, no docker command" "2|" "$out"
  out="$(CUBEBI_PREFIX=cubebi; export CUBEBI_PREFIX; run_seed --unforced; echo "$rc|$calls")"
  expect "CUBEBI_PREFIX=cubebi, --unforced: exit 2, no docker command" "2|" "$out"
  # With made-up passwords in the environment, so that only the refusal can stop it before the stub docker is called.
  out="$(export CUBEBI_PREFIX=cubebi KEYCLOAK_ADMIN_PASSWORD=made-up-admin-0123 DEMO_USERS_PASSWORD=made-up-demo-0123
    run_seed --from-environment --unforced; echo "$rc|$calls")"
  expect "CUBEBI_PREFIX=cubebi, --from-environment --unforced, made-up passwords given: exit 2, no docker command" "2|" "$out"
  out="$(export CUBEBI_PREFIX=cubebi-rb KEYCLOAK_ADMIN_PASSWORD=made-up-admin-0123 DEMO_USERS_PASSWORD=made-up-demo-0123
    run_seed --from-environment --unforced; echo "$rc|${calls%% *} ${calls#* }")"
  expect "  ... while a copy's prefix with the same options gets as far as the (stub) docker" "2|docker image" "${out%% inspect*}"
  for p in Cubebi 'cubebi;x' 'cubebi-' 'cubebi-rb ' 'other' '-cubebi'; do
    out="$(CUBEBI_PREFIX="$p"; export CUBEBI_PREFIX; run_seed; echo "$rc|$calls")"
    expect "CUBEBI_PREFIX='$p' (not a prefix): exit 2, no docker command" "2|" "$out"
  done
  out="$(run_seed --unknown; echo "$rc|$calls")"
  expect "an unknown option: exit 2, no docker command" "2|" "$out"
  echo "The live prefix needs --live (G2 review of epic 1.2, S3); made-up passwords given, so only the refusal can stop it"
  out="$(unset CUBEBI_PREFIX; export KEYCLOAK_ADMIN_PASSWORD=made-up-admin-0123 DEMO_USERS_PASSWORD=made-up-demo-0123
    run_seed --from-environment; echo "$rc|$calls")"
  expect "the command as the guide once showed it (no prefix, no option): exit 2, no docker command" "2|" "$out"
  out="$(export CUBEBI_PREFIX=cubebi KEYCLOAK_ADMIN_PASSWORD=made-up-admin-0123 DEMO_USERS_PASSWORD=made-up-demo-0123
    run_seed --from-environment; echo "$rc|$calls")"
  expect "CUBEBI_PREFIX=cubebi without --live: exit 2, no docker command" "2|" "$out"
  out="$(export CUBEBI_PREFIX=cubebi KEYCLOAK_ADMIN_PASSWORD=made-up-admin-0123 DEMO_USERS_PASSWORD=made-up-demo-0123
    run_seed --from-environment --live --unforced; echo "$rc|$calls")"
  expect "CUBEBI_PREFIX=cubebi, --live --unforced: exit 2, no docker command" "2|" "$out"
  out="$(export CUBEBI_PREFIX=cubebi-rb KEYCLOAK_ADMIN_PASSWORD=made-up-admin-0123 DEMO_USERS_PASSWORD=made-up-demo-0123
    run_seed --from-environment --live; echo "$rc|$calls")"
  expect "a copy's prefix with --live: exit 2, no docker command" "2|" "$out"
  # (No case here runs the whole script with the prefix cubebi and --live: the rule that allows it is checked below
  # as a function, so that nothing in this self-test could reach the live stack if the stand-in docker were lost.)
  echo "The refusal rule itself"
  rc=0; seed_refusal cubebi unforced 1 >/dev/null || rc=$?; expect "cubebi, unforced, with --live: refused" 1 "$rc"
  rc=0; seed_refusal cubebi forced 0 >/dev/null || rc=$?; expect "cubebi, forced, without --live: refused (G2 S3)" 1 "$rc"
  rc=0; seed_refusal cubebi forced >/dev/null || rc=$?; expect "cubebi, forced, the live flag not given at all: refused" 1 "$rc"
  rc=0; seed_refusal cubebi forced 1 >/dev/null || rc=$?; expect "cubebi, forced, with --live: allowed" 0 "$rc"
  rc=0; seed_refusal cubebi-rb forced 1 >/dev/null || rc=$?; expect "cubebi-rb with --live: refused (--live is for cubebi only)" 1 "$rc"
  rc=0; seed_refusal cubebi-rb unforced 0 >/dev/null || rc=$?; expect "cubebi-rb (a copy), unforced: allowed" 0 "$rc"
  rc=0; seed_refusal cubebi-kctest unforced 0 >/dev/null || rc=$?; expect "cubebi-kctest (the tests), unforced: allowed" 0 "$rc"
  out="$(CUBEBI_PREFIX=cubebi-rb; export CUBEBI_PREFIX; CUBEBI_ENV_FILE=""; export CUBEBI_ENV_FILE; run_seed --unforced; echo "$rc|${calls:+called}")"
  expect "a copy's prefix without CUBEBI_ENV_FILE: exit 2 before any docker command (no env file to read)" "2|" "$out"
  unset -f docker
  echo "The demo users"
  local countries listed
  countries="$(sed -n "/^INSERT INTO geo VALUES/,/;/p" "$ROOT/db/init/sql/warehouse.sql" | grep -oE "\('[^']+'" | tr -d "('" | LC_ALL=C sort -u | paste -sd'|' -)"
  listed="$(printf '%s\n' "$DEMO_USERS" | grep -E '^demo-[a-z]{2}\|' | cut -d'|' -f2 | LC_ALL=C sort -u | paste -sd'|' -)"
  expect "one demo user per country of the sample warehouse (db/init/sql/warehouse.sql), and the 12 countries are there" \
    "$countries 12" "$listed $(printf '%s\n' "$DEMO_USERS" | grep -cE '^demo-[a-z]{2}\|')"
  expect "one demo user in finance" 1 "$(printf '%s\n' "$DEMO_USERS" | grep -c '|finance|')"
  expect "one demo user in all-countries, demo-admin (plan 1.4 package 2)" demo-admin "$(printf '%s\n' "$DEMO_USERS" | grep '|all-countries|' | cut -d'|' -f1)"
  expect "one demo user per built-in role (demo-admin, demo-developer, demo-explorer, demo-viewer)" \
    "demo-admin|admin demo-developer|developer demo-explorer|explorer demo-viewer|viewer" \
    "$(for r in admin developer explorer viewer; do printf '%s\n' "$DEMO_USERS" | grep "^demo-$r|" | cut -d'|' -f1,4; done | paste -sd' ' -)"
  echo "The request it builds (made-up password)"
  local body
  for m in forced unforced; do
    body="$(SEED_MODE=$m SEED_USERS="$DEMO_USERS" DEMO_USERS_PASSWORD='made-up "quoted" \ value 0123' bash -c "$BUILD"'build_body')"
    expect "$m: the partial import request (17 users, skip if they exist, the password as given, temporary and required action as the mode says)" \
      "SKIP 17 1 $([ $m = forced ] && echo "True UPDATE_PASSWORD" || echo "False -") /all-countries /finance demo-admin demo-finance" \
      "$(printf '%s' "$body" | python3 -I -c '
import json, sys
d = json.load(sys.stdin); us = d["users"]
c = {u["credentials"][0]["temporary"] for u in us}; a = {",".join(u["requiredActions"]) or "-" for u in us}
pw = {u["credentials"][0]["value"] for u in us}
assert all(len(u["realmRoles"]) == 2 and u["realmRoles"][1] == "default-roles-cubebi" for u in us)
fin = sorted(u["username"] for u in us if u["groups"])
print(d["ifResourceExists"], len(us), len(pw) if pw == {"made-up \"quoted\" \\ value 0123"} else "wrong", " ".join(str(x) for x in c), " ".join(a), " ".join(sorted({g for u in us for g in u["groups"]})), " ".join(fin))' 2>&1)"
  done
  echo "Self-test: $passes assertion(s) passed, $failures failed."
  [ "$failures" -eq 0 ]
}

# ---- Arguments ----------------------------------------------------------------------------------------------------
mode=forced; from_env=0; live=0
while [ $# -gt 0 ]; do
  case "$1" in
    --unforced) mode=unforced ;;
    --live) live=1 ;;
    --from-environment) from_env=1 ;;
    --self-test) self_test; exit $? ;;
    -h | --help) sed -n '2,17p' "$SELF" | sed 's/^# \{0,1\}//'; exit 0 ;;
    *) refuse "unknown option $1 (options: --unforced, --live, --from-environment, --self-test)" ;;
  esac
  shift
done
P="${CUBEBI_PREFIX-cubebi}"
why="$(seed_refusal "$P" "$mode" "$live")" || refuse "$why"
[ "$live" != 1 ] || [ "$SLOT_KIND" = main ] ||
  refuse "--live is refused in a linked worktree or a copy folder ($SLOT_TREE): the live stack is seeded from the main checkout only. Nothing was asked or changed."
command -v python3 >/dev/null || refuse "python3 not found."

# ---- The two secrets (never printed) ------------------------------------------------------------------------------
if [ "$from_env" = 1 ]; then
  ADMIN_PW="${KEYCLOAK_ADMIN_PASSWORD:-}"; DEMO_PW="${DEMO_USERS_PASSWORD:-}"
  [ -n "$ADMIN_PW" ] && [ -n "$DEMO_PW" ] ||
    refuse "--from-environment needs KEYCLOAK_ADMIN_PASSWORD and DEMO_USERS_PASSWORD in the environment."
else
  ENV_FILE="${CUBEBI_ENV_FILE:-}"
  if [ -z "$ENV_FILE" ]; then
    [ "$P" = cubebi ] || refuse "no env file for prefix $P: set CUBEBI_ENV_FILE to the copy's own .env. Nothing was asked."
    ENV_FILE="$ROOT/.env"
  fi
  ENV_FILE="$(realpath -m -- "$ENV_FILE")"
  [ -f "$ENV_FILE" ] && [ -r "$ENV_FILE" ] || refuse "the env file $ENV_FILE cannot be read."
  if [ "$P" != cubebi ]; then
    # As verify.sh: a copy's env file lies in the folder its database container was started from, so a live .env named
    # by mistake is never sent to a copy.
    d="$(docker inspect -f '{{index .Config.Labels "com.docker.compose.project.working_dir"}}' "$P-db" 2>/dev/null)" ||
      refuse "the folder $P-db was started from could not be read; nothing was read or sent."
    [ "$(dirname -- "$ENV_FILE")" = "$(realpath -m -- "$d")" ] ||
      refuse "CUBEBI_ENV_FILE is not in $d, the folder $P-db was started from; nothing was read or sent."
  fi
  env_value() { grep -E "^$1=" "$ENV_FILE" | head -n 1 | cut -d= -f2-; }
  ADMIN_PW="$(env_value KEYCLOAK_ADMIN_PASSWORD)"; DEMO_PW="$(env_value DEMO_USERS_PASSWORD)"
  [ -n "$ADMIN_PW" ] || refuse "$ENV_FILE has no KEYCLOAK_ADMIN_PASSWORD."
  [ -n "$DEMO_PW" ] || refuse "$ENV_FILE has no DEMO_USERS_PASSWORD (scripts/init-env.sh --add-missing adds it)."
fi
[[ ! "$DEMO_PW$ADMIN_PW" =~ [[:cntrl:]] ]] || refuse "a password holds a control character."
[ "${#DEMO_PW}" -ge 12 ] && [ "${#DEMO_PW}" -le 128 ] ||
  refuse "DEMO_USERS_PASSWORD must be 12 to 128 characters long (the realm's password policy)."

# ---- The stack ----------------------------------------------------------------------------------------------------
IMAGE="$P-realm:local"; NET="$P-net"; KC="$P-keycloak"
docker image inspect -f '{{.Id}}' "$IMAGE" >/dev/null 2>&1 || refuse "the image $IMAGE does not exist."
[ "$(docker inspect -f '{{.State.Running}}' "$KC" 2>/dev/null)" = true ] || refuse "$KC is not running."
docker inspect -f '{{range $n, $_ := .NetworkSettings.Networks}}{{$n}} {{end}}' "$KC" 2>/dev/null | tr ' ' '\n' | grep -qx -- "$NET" ||
  refuse "$KC is not attached to the network $NET."

echo "Seeding the demo users of realm $REALM on $KC ($mode: $([ "$mode" = forced ] && echo "each new user must change the password at the first sign-in" || echo "no forced password change"))."
rc=0
OUT="$(printf '%s' "$RUN" | KC_CLI_PASSWORD="$ADMIN_PW" DEMO_USERS_PASSWORD="$DEMO_PW" SEED_MODE="$mode" SEED_USERS="$DEMO_USERS" \
  ADMIN_USER="$ADMIN_USER" docker run -i --rm --name "$P-seed-users" --network "$NET" --memory 256m \
  --tmpfs /run/cubebi-kcadm:uid=1000,gid=0,mode=0700 -e KC_CLI_PASSWORD -e DEMO_USERS_PASSWORD -e SEED_MODE -e SEED_USERS \
  -e ADMIN_USER --entrypoint /bin/bash "$IMAGE" -s 2>&1)" || rc=$?
# Nothing is printed that holds either password (the values go to grep as a pattern file on a pipe, not its command line).
leaks="$(printf '%s\n' "$OUT" | grep -cF -f /dev/fd/3 3< <(printf '%s\n%s\n' "$ADMIN_PW" "$DEMO_PW") || true)"
unset ADMIN_PW DEMO_PW
[ "$leaks" = 0 ] || fail "the output held a password, so it is not shown (exit $rc)."
if [ "$rc" -ne 0 ]; then
  printf '%s\n' "$OUT" | grep '^seed-users:' >&2 || printf '%s\n' "$OUT" | tail -n 5 >&2
  fail "the seed stopped (exit $rc)."
fi
SEED_USERS="$DEMO_USERS" python3 -I -c "$CHECK_PY" "$mode" <<<"$OUT" || fail "the demo users are not as listed (see above)."
