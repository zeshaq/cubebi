#!/usr/bin/env bash
# Runs the API tests (tests/api/*.test.mjs, Node's built-in test runner) against a running stack.
#
#   CUBEBI_URL=http://127.0.0.1:18550 ./scripts/test-api.sh     # a throwaway copy (rehearse-rebuild.sh KEEP=1)
#   CUBEBI_TESTS_ALLOW_LIVE=1 ./scripts/test-api.sh             # the stack on 18450: CI's own stack, or on the
#                                                               # owner's word only (the tests write)
#   ... ./scripts/test-api.sh --set core                        # only that set's programs (a part, not the whole run);
#                                                               # the sets: core, sessions, roles, audit, view-as,
#                                                               # content
#   ./scripts/test-api.sh --list-sets                           # the sets' names, one per line, and nothing else
#
# The sets (plan 1.4 package 10; five since plan 1.6 package 2, six since its package 3). One table (API_SETS below) names every program this script
# runs and its set: "core" is the node --test files and access-matrix.mjs; "sessions" is sessions.mjs (its own since plan 1.6 package
# 2: it is the longest program), "roles" is roles.mjs, "audit" is audit.mjs, "view-as" is view-as.mjs and "content" is the content programs (content.mjs and content-data.mjs). Without an argument every program runs, in one order (the rehearsal, the builders, a kept copy). --set <name> runs only that
# set's; the setup (all seventeen users, the group, the first administrator's check), the content hash, the leftover
# checks, the scan of the run's audit records and the clean-up are the same in every case. CI runs one job `api` per name
# that --list-sets prints, each on a stack of its own (.github/workflows/ci.yml), so no set may need what another leaves.
# The table is checked against the tests folder in every run and by --list-sets, before anything is created: every *.mjs
# file that is not a *.test.mjs is a program in exactly one set or a library (API_LIBRARIES), and every name is a file
# there; otherwise the run is refused, and --list-sets prints no name. Before the verdict the programs that ran must be
# exactly those of the table (or of the set), or the run fails. A new program is added to one set here; a new library
# to the list. The last line names what ran: "API TESTS PASSED (...)" or "API TESTS FAILED." for the whole run,
# "API TEST SET <name> PASSED (a part, not the whole run; ...)" or "API TEST SET <name> FAILED." for a set.
#
# The tests create and delete their own objects (names start with apitest-). So that they never write to the live
# stack by accident, the address is checked against an allow-list before any request is sent and any docker command runs
# (only the slot, the arguments and the table of sets are checked earlier):
#   - a copy:  http://127.0.0.1:1855x (one optional trailing slash), container prefix cubebi-rb; in slot N (plan 1.1
#              package 8: CUBEBI_SLOT and the slot binding of scripts/slots.sh) only that slot's copy, 18550+10N to
#              18559+10N, prefix cubebi-rbN (another slot's ports, or its prefix, are refused);
#   - the live address http://127.0.0.1:18450, only with CUBEBI_TESTS_ALLOW_LIVE=1, container prefix cubebi;
#   - anything else (localhost since plan 1.3 package 0: the one address is 127.0.0.1, rule 6 of that plan; other
#              hosts, ports, user info, paths, upper case, IPv6, a trailing dot, ...) is refused.
# CUBEBI_URL defaults to http://127.0.0.1:18450, which is refused without CUBEBI_TESTS_ALLOW_LIVE=1. The container
# prefix comes from the same choice; a CUBEBI_PREFIX that disagrees with it is refused.
#
# Then, through docker exec on <prefix>-db (read-only psql): no apitest- report, dashboard or folder may exist, and a
# SHA-256 of the saved content (the ordered rows of reports, dashboards, dashboard_items, dashboard_presets, dashboard_versions and folders, and the grants) is taken; only the
# hash is printed. The tests run in a pinned Node container (cubebi-apitest, --rm, host network, the tests mounted
# read-only), with the length of the stack's internal token read from <prefix>-platform (never the value). Afterwards
# the hash is taken again: the run fails if a test failed, if the hash changed, or if an apitest- object is left.
#
# Sign-in (plan 1.3 package 2, step 12). The stack's own .env is found from the working-directory label of <prefix>-db
# (the folder Compose was started from, as verify.sh finds it): a copy's own .env, or CI's; the run refuses (exit 2)
# when it is missing or unreadable, or holds no KEYCLOAK_ADMIN_PASSWORD. No apitest-user-… user may exist in realm
# cubebi before the run, and no group apitest-group-… either (exit 1 for both: left from an earlier run). Seventeen users
# apitest-user-<random> are created through `docker exec -i <prefix>-keycloak kcadm.sh --no-config` (the administrator's
# password by name, KC_CLI_PASSWORD; each user's random password in a JSON body on stdin), and their names and passwords
# reach the Node containers by name only (APITEST_USER_<n>, APITEST_PASSWORD_<n>). Users 1 to 4 have the country
# Germany and no group (so that the tests that read data through the proxy see rows under the access policies of plan
# 1.4 package 2); users 5 to 11 are the realm identities of the authorisation test matrix (plan 1.4 package 6,
# tests/api/access-matrix.mjs): finance with Germany, Germany alone, all-countries with Germany, all-countries and
# finance with Germany, finance without a country, no group and no country, and Germany with a made-up group
# apitest-group-<random> that no policy names (created for the run beside the users, its name passed as APITEST_GROUP);
# users 12 to 16 are the role identities of tests/api/roles.mjs (plan 1.5 package 1): Germany, no group, and the realm
# role viewer, explorer, developer, admin, or none; user 17 is the test admin of "view as" (plan 1.4 package 8,
# tests/api/view-as.mjs and the context pass of the matrix): the realm role admin, France (country B of the matrix) and
# no group, so that its own answers differ in rows from every context it starts. Each user gets the lowest realm role its tests need (plan 1.5
# package 1, ADR 0031), with one kcadm.sh add-roles run each: user 1 developer (its files read the query log and call
# sql, dry-run and the Semantic SQL routes), users 5 to 11 developer (the matrix sends cubesql, a Developer's since
# D-1.5-f); users 2 to 4 need only what a Viewer may do, which a user with no role is (D-1.5-a), so they get none.
# The users and the group are deleted on every exit path, and the run fails if an apitest- user or group is left. Every test
# file that calls a route signs in once as the first of them, before its first test (useSession in tests/api/lib.mjs),
# sends the session's cookie, CSRF token and Origin on every request, and signs out after its last test (plan 1.3
# package 3), so the tests do not rely on routes that are open without a session. After the Node tests,
# tests/api/sessions.mjs runs in a second container (cubebi-apitest-sessions) as a coprocess: the session cases that
# need psql or kcadm.sh. It keeps the cookies, codes and passwords in its own memory and asks this script,
# one line at a time, for the operations it needs (set a session's last check or last request back, read its row, set a
# sign-out cut-off, disable, delete or sign out a test user, read the platform's log since a mark, ...), naming a session only by its id_hash (the SHA-256
# of its cookie) and a user only by name. No cookie, code or password is ever on a command line or in a file here.
#
# The authorisation test matrix (plan 1.4 package 6, task 1.4.7, ADR 0030): tests/api/access-matrix.mjs runs next, in
# a third container (cubebi-apitest-matrix), as a coprocess in the same way. It signs in as users 5 to 11 through the
# proxy and sends every query kind of the matrix through load and cubesql as each of them; and it asks this script
# for two operations. "cube <requests>" sends a batch of the same requests to Cube directly: a program (MATRIX_JS
# below) that this script feeds on stdin to node in <prefix>-platform, with the batch in one environment variable,
# signs a token per request with the platform's own CUBEJS_API_SECRET for an identity of a fixed table in this script,
# chosen by index (ten identities: the seven of the realm users, as made-up apitest-matrix-… subjects with the groups and
# the country the platform would put in their tokens, and three no realm user produces: no cubeCloud claim, a groups
# claim that is not a list, a country without a groups claim), refuses a subject that does not begin with apitest-,
# and sends each request to http://cube:4000; only Cube's answers come back (an answer that holds the token or the
# secret is replaced by an error), never a token, and the secret is never on a command line or in output. "truth
# <name>" reads the database's side, by name, through psql in <prefix>-db's warehouse: the sample data grouped as the
# matrix's queries group it (sample data, not secret). Its results go to stderr, its last line on stdout is
# "@done <passed> <failed>".
#
# The roles and the permission matrix (plan 1.5 package 1, task 1.5.1, ADR 0031): tests/api/roles.mjs runs next, in a
# fourth container (cubebi-apitest-roles), as a coprocess in the same way. It signs in as users 12 to 16 and sends every
# entry of the permission table as each of them, and asks this script for six operations: "hash" (the content hash,
# below), "setback" (as for the session cases), "direct" (a request to the platform's own port, as for the session
# cases), "role <user> <viewer|explorer|developer|admin|none>": the user's realm roles among the four replaced by the
# one named (or by none), through kcadm.sh; the user must be an apitest-user-… user of this run; and "adminevents
# <user>" (plan 1.7 package 3, realm script 0006, ADR 0032): realm cubebi's admin events on that user's realm role
# mappings, read through kcadm.sh with the resource path users/<id>/role-mappings/realm as the filter and an explicit
# max, summarised here as base64 JSON: per event its id, its operation type, whether its authDetails name the
# administrator of master by user id, whether its resource path is exactly that one, and its key names (top level and
# in authDetails), never a value. The program counts them before and after each "role" operation. Keycloak keeps those
# events (and the ones the creation and deletion of the test users leave) in its own database, which the cleanup never
# touches: a run with CUBEBI_TESTS_ALLOW_LIVE=1 leaves them in the realm of the stack it ran on, for good (D-1.7-h), as
# it leaves its audit rows.
# The sixth, "scope <role> <route>" (plan 1.4 package 7, task 1.4.5, ADR 0034): one request of a fixed list straight to
# Cube, with a token signed in <prefix>-platform with its own CUBEJS_API_SECRET for the made-up subject
# apitest-scope-<role>, the role (viewer, explorer, developer, admin, none or the unknown name owner) in cubebi.role
# (SCOPE_JS below); only the status, whether it was served and Cube's error text come back, never a token.
#
# The audit log (plan 1.7 package 1, task 1.7.1, ADR 0032): tests/api/audit.mjs runs after the roles, in a fifth container
# (cubebi-apitest-audit), as a coprocess in the same way. It signs in as users 12 (a Viewer), 13 (an Explorer), 6 (a
# Developer whose role no program changes) and 15 (an Admin), and every assertion about a record (but for the search's own answers) reads
# public.audit_log through one of these operations, whose answers it compares and never prints
# (only counts and codes are printed): "auditmax" (the newest record's id, a mark), "audit <user> <mark>" (that test
# user's records after the mark: action, outcome, object type and id, detail and username, as base64 JSON), "auditnew
# <mark>" (the number of records of anyone after the mark), "auditrun" (every record written since this run started, as
# base64 JSON, which the program scans for its own cookies, CSRF tokens and the users' passwords: they never leave the
# program and are never sent in a statement), "auditscan" (the same records searched here for the stack's client secret
# and session key, handed to grep on a pipe, and for a JWT shape; only the counts come back), "appendonly
# <update|delete|truncate>" (the statement with WHERE false inside BEGIN; SET LOCAL ROLE bi_app; ...; ROLLBACK, as
# bi_app: answers which error it met, so it changes nothing even if the trigger were missing, on any address this
# script accepts), "failclosed <add|drop>", "hash", "qlrow" and "qldel <subject>". The last two are for the user names in
# the query log (plan 1.7 package 2): "qlrow" inserts one query_log row for a made-up subject apitest-query-log-<random>,
# which no sign-in record names, and answers the subject; "qldel" deletes that subject's rows and takes no other. The
# subject is made by this script before the programs start, so the exit trap deletes its rows also when the program died,
# the run fails when one is left, and it refuses to start (exit 1) when any apitest-query-log- subject already has a row
# (an earlier run that was killed). "failclosed add" adds the constraint apitest_audit_fail_closed,
# CHECK (false) NOT VALID, to audit_log as bi_app, so that every audit insert fails; it is refused on the prefix
# cubebi unless CI=true (the owner's live stack: the case is skipped and the skip printed). The run refuses to start
# (exit 1) when that constraint exists already, drops it in its exit trap on every exit path, and fails when it is still
# there at the end, as for the users and the group. The cleanup never deletes an audit row: append-only holds in the
# tests too (the copies are thrown away). So a run with CUBEBI_TESTS_ALLOW_LIVE=1 leaves its test users' audit rows
# (their sign-ins, sign-outs, content changes and refusals) in the stack it ran on, for good.
#
# "View as" (plan 1.4 package 8, task 1.4.6, ADR 0036): tests/api/view-as.mjs runs after the audit program, in a sixth
# container (cubebi-apitest-viewas), as a coprocess in the same way. It signs in as users 12, 13 and 17 and asks this
# script for "auditmax", "audit", "row" (the row's view_as among its columns), "setback", "idle", "unseal", "role",
# "failclosed" (the audit program's constraint, refused on the live stack as there) and "hash"; the matrix (above) also
# signs in as user 17 for its context pass.
#
# Content permissions (plan 1.6 package 3, task 1.6.3, ADR 0041): tests/api/content.mjs runs after "view as", in a seventh
# container (cubebi-apitest-content), as a coprocess in the same way. It signs in as users 6, 11, 12, 13, 15 and 17 and asks this
# script for "hash", "auditmax", "audit", "failclosed" (as above) and three operations of its own, refused on the live stack as
# "failclosed" is: "grant <report|dashboard|folder> <id> <user|group|everyone> <view|edit|full|none>" sets or removes one grant for a
# user of this run, the run's group or everyone, and "disown <report|dashboard> <id>" clears the recorded owner. Both change only an
# object whose name starts with apitest-, and answer an error when there is none. The normal grant cases use the API. "fake-sign-in <subject> <username>" appends a made-up sign-in record to test reused names.
#
# Access proofs (plan 1.6 package 6, task 1.6.5, ADR 0030): tests/api/content-data.mjs runs after "content
# permissions", in an eighth container (cubebi-apitest-content-data), as a coprocess in the same way. It signs in
# as users 5 to 12 and 17 and asks this script only for "truth" (the database's side, as for the matrix) and
# "hash": sharing a dashboard gives a user the dashboard, never more data than their own claims allow.
#
# No secret in an audit record (plan 1.4 package 10): after the last program, once the test users are removed (some records
# are written after the answer, so the last ones need that moment), this script reads every audit record written since it
# started and searches the text for the stack's client secret and session key, the password of each of the seventeen
# users and a JWT shape. This is done in every run, whole or set, so it covers the records of every program that ran; the
# audit program's own scan (above) covers what came before it and its own cookies. The values reach grep on a pipe, and
# only counts are printed. The run fails on a hit, and when the search proves nothing: a read that failed, no record, a
# value to search for that is empty or missing, a count that is no number, or the same search finding none of this run's
# user names in the records (the positive control).
# That the scan finds what it looks for is proved in every run too (plan 1.7 package 2, scan_self_test): the same
# function reads made-up records held in memory, clean ones, which it must pass, and then the same with each value
# planted in turn, which it must fail with a count of exactly one. Nothing planted is ever written to audit_log.
#
# The eight Node containers are cubebi-apitest, cubebi-apitest-sessions, cubebi-apitest-matrix, cubebi-apitest-roles,
# cubebi-apitest-audit, cubebi-apitest-viewas, cubebi-apitest-content and cubebi-apitest-content-data (in slot N cubebi-apitestN,
# cubebi-apitestN-sessions, cubebi-apitestN-matrix, cubebi-apitestN-roles, cubebi-apitestN-audit, cubebi-apitestN-viewas,
# cubebi-apitestN-content and cubebi-apitestN-content-data); they get CUBEBI_SLOT,
# and tests/api/lib.mjs repeats the slot's allow-list.
#
# Variables: CUBEBI_SLOT, CUBEBI_URL, CUBEBI_TESTS_ALLOW_LIVE, CUBEBI_PREFIX (optional, must match), CUBEBI_TESTS_DIR (default:
# this tree's tests/api; a scratch copy of the tests for trying a deliberately broken one; the table is checked against it).
# Exit status: 0 all passed (or the sets were listed); 1 a test failed, the content changed, apitest- objects (or users,
# or a group) exist, the scan of the audit records failed or a program of the table did not run; 2 refused or unusable
# (an unknown set or argument and a table that does not fit the tests folder among them, before anything is created).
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
MATRIX_CONTAINER="cubebi-apitest$SLOT_SFX-matrix"
ROLES_CONTAINER="cubebi-apitest$SLOT_SFX-roles"
AUDIT_CONTAINER="cubebi-apitest$SLOT_SFX-audit"
VIEWAS_CONTAINER="cubebi-apitest$SLOT_SFX-viewas"
CONTENT_CONTAINER="cubebi-apitest$SLOT_SFX-content"
CONTENT_DATA_CONTAINER="cubebi-apitest$SLOT_SFX-content-data"
# The constraint the fail-closed case adds to audit_log for a moment (plan 1.7 package 1, step 7).
AUDIT_FAIL_CONSTRAINT=apitest_audit_fail_closed
COPY_PORT4="$(slot_port4 "$SLOT")"

# ---- 0b. The sets of programs, and the arguments (plan 1.4 package 10; the header above) --------------------------
# One line per set: "<name>: <programs>". '*.test.mjs' stands for all the node --test files, which run as one program.
API_SETS='core: *.test.mjs access-matrix.mjs
sessions: sessions.mjs
roles: roles.mjs
audit: audit.mjs
view-as: view-as.mjs
content: content.mjs content-data.mjs'
# The modules the programs import; never run.
API_LIBRARIES='lib.mjs access-lib.mjs access-identities.mjs certified.mjs'
SET_NAMES=()          # the sets, in the table's order
PROGRAMS=()           # every program of the table
declare -A SET_OF=()  # program -> its set
# check_table: the table and the library list against the tests folder, both ways; refuses (exit 2) on any difference.
check_table() {
  local LC_ALL=C line name entry listing f
  local -a entries libraries
  listing="$(find "$tests_dir" -maxdepth 1 -name '*.mjs' ! -type d -printf '%f\n' 2>/dev/null)" ||
    refuse "the tests folder $tests_dir could not be listed."
  [ -n "$listing" ] || refuse "the tests folder $tests_dir holds no *.mjs file."
  while IFS= read -r line; do
    [[ "$line" =~ ^([a-z][a-z0-9-]*):(.*)$ ]] ||
      refuse "the table of sets: the line '$line' does not begin with a set name ([a-z][a-z0-9-]*) and a colon."
    name="${BASH_REMATCH[1]}"
    read -ra entries <<<"${BASH_REMATCH[2]}"
    for f in "${SET_NAMES[@]}"; do [ "$f" != "$name" ] || refuse "the table of sets names the set $name twice."; done
    [ "${#entries[@]}" -gt 0 ] || refuse "the table of sets: the set $name holds no program."
    SET_NAMES+=("$name")
    for entry in "${entries[@]}"; do
      [ -z "${SET_OF[$entry]:-}" ] || refuse "the table of sets names $entry twice (sets ${SET_OF[$entry]} and $name); a program is in exactly one set."
      if [ "$entry" = '*.test.mjs' ]; then
        compgen -G "$tests_dir/*.test.mjs" >/dev/null || refuse "no *.test.mjs files in $tests_dir"
      else
        case "$entry" in *.test.mjs) refuse "the table of sets names $entry; the node --test files are the one entry *.test.mjs." ;; esac
        [ -f "$tests_dir/$entry" ] || refuse "the table of sets names $entry (set $name), which is not a file in $tests_dir."
      fi
      SET_OF["$entry"]="$name"; PROGRAMS+=("$entry")
    done
  done <<<"$API_SETS"
  read -ra libraries <<<"$API_LIBRARIES"
  for entry in "${libraries[@]}"; do
    [ -z "${SET_OF[$entry]:-}" ] || refuse "$entry is both a program (set ${SET_OF[$entry]}) and a listed library."
    [ -f "$tests_dir/$entry" ] || refuse "the list of libraries names $entry, which is not a file in $tests_dir."
  done
  while IFS= read -r f; do
    case "$f" in
      *.test.mjs) [ -n "${SET_OF['*.test.mjs']:-}" ] || refuse "$f in $tests_dir is run by no set (the table lacks the entry *.test.mjs)." ;;
      *) [ -n "${SET_OF[$f]:-}" ] || [[ " $API_LIBRARIES " == *" $f "* ]] ||
          refuse "$f in $tests_dir is in no set of the table and not a listed library; add it to API_SETS or API_LIBRARIES in scripts/test-api.sh." ;;
    esac
  done <<<"$listing"
}
USAGE="usage: test-api.sh [--set <name> | --list-sets | --eval-truth]"
mode=all; API_SET=""
case "${1:-}" in
  "") [ $# -eq 0 ] || refuse "unexpected argument '$*' ($USAGE)" ;;
  --eval-truth) [ $# -eq 1 ] || refuse "unexpected argument"; mode=truth ;;
  --list-sets) [ $# -eq 1 ] || refuse "unexpected argument '$2' after --list-sets ($USAGE)"; mode=list ;;
  --set)
    [ -n "${2:-}" ] || refuse "--set needs the name of a set ($USAGE; --list-sets prints the names)"
    [ $# -eq 2 ] || refuse "unexpected argument '$3' after --set $2 ($USAGE)"
    mode=set; API_SET="$2" ;;
  *) refuse "unexpected argument '$1' ($USAGE)" ;;
esac
tests_dir="${CUBEBI_TESTS_DIR:-$(dirname "$0")/../tests/api}"
tests_dir="$(realpath -e -- "$tests_dir" 2>/dev/null)" || refuse "no tests folder: ${CUBEBI_TESTS_DIR:-tests/api}"
check_table
if [ "$mode" = list ]; then printf '%s\n' "${SET_NAMES[@]}"; exit 0; fi
# RUN: the programs of this run. RAN: those that ran, each recorded by what started it, compared with RUN at the end.
RUN=(); RAN=()
for p in "${PROGRAMS[@]}"; do
  if [ "$mode" = all ] || [ "${SET_OF[$p]}" = "$API_SET" ]; then RUN+=("$p"); fi
done
if [ "$mode" = truth ]; then RUN=(eval-truth); fi
[ "${#RUN[@]}" -gt 0 ] || refuse "unknown set '$API_SET'; the sets are: ${SET_NAMES[*]}."
selected() { local p; for p in "${RUN[@]}"; do if [ "$p" = "$1" ]; then return 0; fi; done; return 1; }

# ---- 1. The allow-list. Nothing above this block sends a request or runs docker. -------------------------------
url="${CUBEBI_URL:-http://127.0.0.1:18450}"
url="${url%/}"
if [[ "$url" =~ ^http://127\.0\.0\.1:${COPY_PORT4}[0-9]$ ]]; then
  prefix="$(slot_copy_project "$SLOT")"; target="the throwaway copy of slot $SLOT"
elif [[ "$url" =~ ^http://127\.0\.0\.1:18450$ ]]; then
  [ "$mode" != truth ] || refuse "evals require a throwaway copy"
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
psql_q() { docker exec "$prefix-db" psql -X -U bi_app -d bi_app -v ON_ERROR_STOP=1 -At "$@"; }

# leftovers: the number of reports, dashboards and folders whose name starts with apitest-.
leftovers() {
  psql_q -c "select (select count(*) from reports where name like 'apitest-%') + (select count(*) from dashboards where name like 'apitest-%') + (select count(*) from folders where name like 'apitest-%')"
}
# content_hash: as in rehearse-rebuild.sh (rule 5 of the 1.1 plan), but empty content is allowed.
content_hash() {
  local out kind="case when folder_id is not null then 'folder' when report_id is not null then 'report' else 'dashboard' end as kind, coalesce(folder_id, report_id, dashboard_id) as id"
  out="$(psql_q -c "select coalesce(json_agg(t order by t.id), '[]') from reports t" \
    -c "select coalesce(json_agg(t order by t.id), '[]') from dashboards t" \
    -c "select coalesce(json_agg(t order by t.id), '[]') from dashboard_items t" \
    -c "select coalesce(json_agg(t order by t.id), '[]') from dashboard_presets t" \
    -c "select coalesce(json_agg(v order by v.dashboard_id, v.number), '[]') from (select dashboard_id, number, document, published_at, published_by_name from dashboard_versions) v" \
    -c "select coalesce(json_agg(t order by t.id), '[]') from folders t" \
    -c "select coalesce(json_agg(g order by g.kind, g.id, g.principal_type, g.principal), '[]') from (select $kind, principal_type, principal, level from content_grants) g" 2>/dev/null)" || return 1
  printf '%s' "$out" | sha256sum | cut -c1-64
}

echo "API tests against $target: $url (containers $prefix-…)"
if [ "$mode" = set ]; then echo "Only the set $API_SET (a part, not the whole run): ${RUN[*]}"; fi
before_left="$(leftovers)" || refuse "could not read $prefix-db (is the stack running?)"
[ "$before_left" = 0 ] || {
  echo "test-api: $before_left apitest- report(s), dashboard(s) or folder(s) already exist on $prefix-db; refusing to run." >&2
  echo "test-api: they are left from an earlier run or were made by hand; find and delete them first." >&2
  exit 1
}
h1="$(content_hash)" || refuse "could not take the content hash on $prefix-db"
echo "Content hash before: $h1"

# The audit log (plan 1.7 package 1): it must exist, and the fail-closed case's constraint must not (left from an earlier
# run, or made by hand: this run would drop it). audit_mark is the newest record before this run; "auditrun" reads
# what came after it.
fail_constraint() { psql_q -c "select count(*) from pg_constraint where conrelid = to_regclass('public.audit_log') and conname = '$AUDIT_FAIL_CONSTRAINT'"; }
drop_fail_constraint() {
  psql_q -c "ALTER TABLE IF EXISTS public.audit_log DROP CONSTRAINT IF EXISTS $AUDIT_FAIL_CONSTRAINT" >/dev/null 2>&1 || true
}
audit_mark="$(psql_q -c "select coalesce(max(id), 0) from public.audit_log" 2>/dev/null)" ||
  refuse "could not read public.audit_log on $prefix-db (is the stack at migration 0004?)"
[[ "$audit_mark" =~ ^[0-9]+$ ]] || refuse "could not read public.audit_log on $prefix-db"
left_constraint="$(fail_constraint)" || refuse "could not read audit_log's constraints on $prefix-db"
[ "$left_constraint" = 0 ] || {
  echo "test-api: the constraint $AUDIT_FAIL_CONSTRAINT exists on audit_log ($prefix-db); refusing to run." >&2
  echo "test-api: it is left from an earlier run or was made by hand; drop it first (every audit insert fails while it is there)." >&2
  exit 1
}

# The made-up query-log rows of "qlrow" (plan 1.7 package 2): none may be left from an earlier run, for example one killed
# before its exit trap ran. This run would not delete them: their subject is random per run.
left_query_rows="$(psql_q -c "select count(*) from public.query_log where user_sub like 'apitest-query-log-%'")" ||
  refuse "could not read public.query_log on $prefix-db"
[ "$left_query_rows" = 0 ] || {
  echo "test-api: $left_query_rows query_log row(s) of an apitest-query-log- subject already exist on $prefix-db; refusing to run." >&2
  echo "test-api: they are left from an earlier run or were made by hand; find and delete them first." >&2
  exit 1
}

# The length of the internal token, for the "wrong token of the same length" test. Only the length leaves the container.
token_len="$(docker exec "$prefix-platform" sh -c 'printf %s "${CUBEBI_INTERNAL_TOKEN:-}" | wc -c' | tr -d ' ')" ||
  refuse "could not read the internal token's length from $prefix-platform"
[[ "$token_len" =~ ^[1-9][0-9]*$ ]] || refuse "$prefix-platform has no internal token"

for c in "$CONTAINER" "$SESSIONS_CONTAINER" "$MATRIX_CONTAINER" "$ROLES_CONTAINER" "$AUDIT_CONTAINER" "$VIEWAS_CONTAINER" "$CONTENT_CONTAINER" "$CONTENT_DATA_CONTAINER"; do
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
# test_groups: "<id>,<name>" of every top-level group of realm cubebi whose name starts with apitest-group- (the made-up
# group of the matrix's seventh identity); a failed read fails.
test_groups() {
  local out
  out="$(kc get groups -r cubebi -q search=apitest-group- -q max=1000 --fields id,name --format csv --noquotes </dev/null)" || return 1
  printf '%s\n' "$out" | awk -F, '$2 ~ /^apitest-group-/ { print $1 "," $2 }'
}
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
existing_groups="$(test_groups)" || refuse "could not list the groups of realm cubebi through $prefix-keycloak"
first_admin="$(first_admin_state)"
case "$first_admin" in
  pending)
    export CUBEBI_FIRST_ADMIN_PASSWORD
    unset CUBEBI_FIRST_ADMIN_SKIP   # a value from the caller's environment must not skip the test
    if selected '*.test.mjs'; then
      echo "First administrator: UPDATE_PASSWORD pending and no failed sign-in; its sign-in test sends the .env first password."
    else
      echo "First administrator: UPDATE_PASSWORD pending and no failed sign-in; its sign-in test is not in this set, so no password is sent for owner."
    fi ;;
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
[ -z "$existing_groups" ] || {
  echo "test-api: $(printf '%s\n' "$existing_groups" | grep -c .) apitest-group- group(s) already exist in realm cubebi; refusing to run." >&2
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
# remove_groups: deletes every apitest-group-… group of realm cubebi (only ids read back from that listing).
remove_groups() {
  local line id
  for line in $(test_groups 2>/dev/null); do
    id="${line%%,*}"
    case "${line#*,}" in apitest-group-*)
      [[ "$id" =~ ^[0-9a-f-]{36}$ ]] && kc delete "groups/$id" -r cubebi </dev/null >/dev/null || true ;;
    esac
  done
}
# The made-up subject of "qlrow" (plan 1.7 package 2): no person, so no sign-in record names it. Made here, so that the
# cleanup can delete its rows whatever the program did.
QL_SUBJECT="apitest-query-log-$(openssl rand -hex 8)"
remove_query_rows() { psql_q -c "delete from public.query_log where user_sub = '$QL_SUBJECT'" >/dev/null 2>&1 || true; }
query_rows() { psql_q -c "select count(*) from public.query_log where user_sub = '$QL_SUBJECT'" 2>/dev/null; }
cleanup() {
  docker rm -fv "$CONTAINER" "$SESSIONS_CONTAINER" "$MATRIX_CONTAINER" "$ROLES_CONTAINER" "$AUDIT_CONTAINER" "$VIEWAS_CONTAINER" "$CONTENT_CONTAINER" "$CONTENT_DATA_CONTAINER" >/dev/null 2>&1 || true
  drop_fail_constraint
  remove_query_rows
  remove_users
  remove_groups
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
# The made-up group of the matrix's seventh identity: a name no policy names, created for this run (none may exist
# before it, checked above) and deleted on every exit path with the users.
export APITEST_GROUP
APITEST_GROUP="apitest-group-$(openssl rand -hex 4)"
kc create groups -r cubebi -s name="$APITEST_GROUP" </dev/null >/dev/null || refuse "could not create the group $APITEST_GROUP"
grp_gid="$(group_id "$APITEST_GROUP")" || grp_gid=""
[[ "$grp_gid" =~ ^[0-9a-f-]{36}$ ]] || refuse "could not read the id of the group $APITEST_GROUP"
# The users: n | country (or -) | groups (comma-separated, or -; "made-up" is APITEST_GROUP) | realm role (or -). 1 to 4
# for the tests that read data through the proxy; 5 to 11 for the realm identities of the authorisation test matrix (plan
# 1.4 package 6); 12 to 16 for the role identities of tests/api/roles.mjs (plan 1.5 package 1); 17 the test admin of
# "view as" (plan 1.4 package 8). The role is the lowest each user's tests need (the header above).
TEST_USERS='1|Germany|-|developer
2|Germany|-|-
3|Germany|-|-
4|Germany|-|-
5|Germany|finance|developer
6|Germany|-|developer
7|Germany|all-countries|developer
8|Germany|all-countries,finance|developer
9|-|finance|developer
10|-|-|developer
11|Germany|made-up|developer
12|Germany|-|viewer
13|Germany|-|explorer
14|Germany|-|developer
15|Germany|-|admin
16|Germany|-|-
17|France|-|admin'
# Keep these ten identities in the order checked by tests/operations/evals/run.mjs.
if [ "$mode" = truth ]; then
  TEST_USERS='1|Germany|-|explorer
2|Germany|finance|explorer
3|-|all-countries|explorer
4|-|all-countries,finance|explorer
5|-|-|explorer
6|Germany|-|developer
7|Germany|finance|developer
8|-|all-countries|developer
9|-|all-countries,finance|developer
10|-|-|developer'
fi
# truth_sql <name>: the database's side of the matrix (plan 1.4 package 6, step 4): one JSON array of rows, read in the
# warehouse with the expressions of the model (cube/model): every order line joined to its order, product and customer;
# revenue = quantity * unit_price * (1 - discount), cost = quantity * unit_cost. The matrix narrows the rows to each
# identity's scope (country A, every country, none) and adds them up as its queries group them. Sample data, not secret.
T_LINES="from sales.order_items oi join sales.orders o on o.id = oi.order_id join sales.products p on p.id = oi.product_id join sales.customers c on c.id = o.customer_id"
T_REV="oi.quantity * oi.unit_price * (1 - oi.discount)"; T_COST="oi.quantity * p.unit_cost"
truth_sql() {
  local cols ord
  case "$1" in
    sales-served) cols="c.country, p.category, p.brand, o.channel, c.segment"      # the dimensions revenue_by_day holds
      ord="t.country, t.category, t.brand, t.channel, t.segment" ;;
    sales-raw) cols="c.country, c.city, p.name as product"                          # city and product: not in it
      ord="t.country, t.city, t.product" ;;
    orders)
      echo "select coalesce(json_agg(t order by t.country, t.city, t.status, t.channel, t.segment), '[]') from (select c.country,
        c.city, o.status, o.channel, c.segment, count(*) as count, count(*) filter (where o.status = 'completed') as completed_count,
        count(*) filter (where o.status = 'returned') as returned_count, count(distinct o.customer_id) as customers_count
        from sales.orders o join sales.customers c on c.id = o.customer_id group by 1, 2, 3, 4, 5) t"
      return 0 ;;
    line-cost)   # per country and channel: the order lines, their cost (sum, smallest, largest) and revenue
      echo "select coalesce(json_agg(t order by t.country, t.channel), '[]') from (select c.country, o.channel, count(*) as lines,
        sum($T_COST) as cost, min($T_COST) as min_cost, max($T_COST) as max_cost, sum($T_REV) as revenue $T_LINES group by 1, 2) t"
      return 0 ;;
    rollup-rows)   # per country: the rows of revenue_by_day (one per day and combination of its other dimensions)
      echo "select coalesce(json_agg(t order by t.country), '[]') from (select c.country, count(distinct (c.segment, o.channel,
        o.status, p.brand, p.category, date_trunc('day', o.created_at::timestamptz at time zone 'UTC'))) as rollup_rows,
        count(*) as lines $T_LINES group by 1) t"
      return 0 ;;
    *) return 1 ;;
  esac
  echo "select coalesce(json_agg(t order by $ord), '[]') from (select $cols, sum($T_REV) as revenue, sum(oi.quantity) as units,
    count(*) as line_count, sum($T_COST) as cost $T_LINES group by $(seq -s, 1 "$(awk -F, '{ print NF }' <<<"$cols")")) t"
}
truth() { docker exec "$prefix-db" psql -X -U cubebi_admin -d warehouse -v ON_ERROR_STOP=1 -At -c "$(truth_sql "$1")" 2>/dev/null; }
probe="$(truth rollup-rows)" || probe=""
[[ "$probe" == *'"Germany"'* && "$probe" == *'"France"'* ]] ||
  refuse "the sample data could not be read from $prefix-db's warehouse (or lacks Germany or France); nothing was created."
unset probe
while IFS='|' read -r n country groups role; do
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
      case "$g" in finance) gid="$fin_gid" ;; all-countries) gid="$all_gid" ;; made-up) gid="$grp_gid" ;; *) refuse "unknown group $g" ;; esac
      kc update "users/$id/groups/$gid" -r cubebi -n </dev/null >/dev/null || refuse "could not put the test user $name in $g"
    done
  fi
  case "$role" in
    -) ;;
    viewer | explorer | developer | admin)
      kc add-roles -r cubebi --uusername "$name" --rolename "$role" </dev/null >/dev/null || refuse "could not give the test user $name the role $role" ;;
    *) refuse "unknown role $role" ;;
  esac
done <<<"$TEST_USERS"
unset name pw attrs id gid role
if [ "$mode" = truth ]; then
  echo "Created ten temporary evaluation identities on the copy."
else
  echo "Created seventeen test users in realm cubebi (apitest-user-…; 5 to 11 with the groups and countries of the matrix, plan 1.4 package 6; 12 to 16 the role identities, plan 1.5 package 1; 17 the test admin of view as, plan 1.4 package 8; the realm roles: 1 and 5 to 11 developer, 12 to 15 viewer, explorer, developer and admin, 17 admin, the others none) and the group $APITEST_GROUP."
fi

# Test files share their apitest users (1 to 4, and 13, the Explorer, for a save refused to one). A plain sign-out in one
# file's after hook records that user's cut-off, which
# can correctly reject another file's concurrent callback. Serialize test files so each after hook finishes before the next
# file signs in; signIn's one next-second retry handles a sequential sign-out in that second. The session suite and unit
# tests retain the deliberate concurrent/racing cases.
rc=0
if selected eval-truth; then
  docker run --rm --name "$CONTAINER" --network host --read-only --user node \
    --cap-drop ALL --security-opt=no-new-privileges \
    -v "$tests_dir:/tests/api:ro" -v "$tests_dir/../evals:/tests/evals:ro" \
    -v "$tests_dir/../operations/evals:/tests/operations/evals:ro" \
    -v "$tests_dir/../../cube/model/views:/cube/model/views:ro" -w /tests \
    -e CUBEBI_SLOT -e CUBEBI_URL \
    -e APITEST_USER_1 -e APITEST_PASSWORD_1 -e APITEST_USER_2 -e APITEST_PASSWORD_2 \
    -e APITEST_USER_3 -e APITEST_PASSWORD_3 -e APITEST_USER_4 -e APITEST_PASSWORD_4 \
    -e APITEST_USER_5 -e APITEST_PASSWORD_5 -e APITEST_USER_6 -e APITEST_PASSWORD_6 \
    -e APITEST_USER_7 -e APITEST_PASSWORD_7 -e APITEST_USER_8 -e APITEST_PASSWORD_8 \
    -e APITEST_USER_9 -e APITEST_PASSWORD_9 -e APITEST_USER_10 -e APITEST_PASSWORD_10 \
    "$NODE_IMAGE" node operations/evals/run.mjs || rc=$?
  RAN+=(eval-truth)
fi
if selected '*.test.mjs' || selected access-matrix.mjs; then
  certified="$(realpath -e -- "$(dirname "$0")/../agents/certified_queries")" || refuse 'Missing certified query directory'
fi
if selected '*.test.mjs'; then
  docker run --rm --name "$CONTAINER" --network host --read-only --user node \
    -v "$tests_dir:/tests/api:ro" -v "$certified:/agents/certified_queries:ro" -w /tests \
    -e CUBEBI_SLOT -e CUBEBI_URL -e CUBEBI_TESTS_ALLOW_LIVE -e CUBEBI_INTERNAL_TOKEN_LENGTH="$token_len" -e CUBEBI_FIRST_ADMIN_PASSWORD -e CUBEBI_FIRST_ADMIN_SKIP \
    -e APITEST_USER_1 -e APITEST_PASSWORD_1 -e APITEST_USER_2 -e APITEST_PASSWORD_2 \
    -e APITEST_USER_3 -e APITEST_PASSWORD_3 -e APITEST_USER_4 -e APITEST_PASSWORD_4 \
    -e APITEST_USER_12 -e APITEST_PASSWORD_12 -e APITEST_USER_13 -e APITEST_PASSWORD_13 \
    "$NODE_IMAGE" node --test --test-concurrency=1 --test-reporter=spec --test-timeout=120000 'api/*.test.mjs' || rc=$?
  RAN+=('*.test.mjs')
fi

# ---- 4. The session cases that need psql or kcadm.sh (tests/api/sessions.mjs, as a coprocess) --------------------
# answer <operation> <arguments...>: one operation for sessions.mjs; prints "ok <answer>" or "error <why>". Every
# argument is checked against a fixed pattern before it reaches SQL or kcadm.sh.
admin_sql() { docker exec "$prefix-db" psql -X -U bi_app -d bi_app -v ON_ERROR_STOP=1 -At -c "$1" 2>/dev/null; }
# audit_records: every audit record written since this run started, as text, one per line ("auditscan" and the scan at the
# end of the run).
audit_records() { admin_sql "select coalesce(string_agg(t::text, E'\\n' order by t.id), '') from public.audit_log t where id > $audit_mark"; }
MARKS=()
# A direct request to the platform's unpublished port, for package 4's internal-path refusals. The JSON request (which
# may hold a session cookie) is passed by environment name only; only the status and fixed JSON error body come back.
DIRECT_JS='
const request = JSON.parse(Buffer.from(process.env.DIRECT_REQUEST || "", "base64").toString("utf8"));
fetch("http://127.0.0.1:8080" + request.path, { method: request.method, headers: request.headers, body: request.body, signal: AbortSignal.timeout(10000) })
  .then(async (r) => { console.log(JSON.stringify({ status: r.status, body: await r.text() })); process.exit(0); })
  .catch(() => process.exit(1));
'
# The matrix's direct entry point (plan 1.4 package 6, step 3): Cube at http://cube:4000 from inside <prefix>-platform,
# with a token this program signs per request with the platform's own CUBEJS_API_SECRET (read there from its
# environment, never on a command line). The identities are this fixed table, chosen by index: the seven realm
# identities of users 5 to 11 as made-up apitest-matrix-… subjects with the groups and the country the platform would
# put in their tokens (src/cubeIdentity.ts: cubeCloud.groups, cubeCloud.userAttributes.country only when there is one),
# then three that no realm user produces: no cubeCloud claim, a groups claim that is not a list, a country without a
# groups claim. A subject that does not begin with apitest- is refused. The batch comes in APITEST_MATRIX_REQUESTS
# (base64 JSON: [{ key, id, path, arg }], path load or cubesql); one JSON object comes back, the answer per key:
# { status, text } with Cube's text (a load answer cut down to its data, usedPreAggregations and error), or { error }.
# An answer that holds the token or the secret is replaced by an error, so neither can leave the container.
MATRIX_JS='
const crypto = require("node:crypto");
const secret = process.env.CUBEJS_API_SECRET || "";
const A = "Germany";
const GROUP = process.env.APITEST_GROUP || "";
// Every identity carries the role developer in cubebi.role (plan 1.4 package 7): the role of the realm users 5 to 11
// whose tokens the first seven stand for, and the one the three token-only identities need for the statements Cube
// pushes down (the API scope sql). A role decides no row and no mask, so the expected results are unchanged.
const DEV = { cubebi: { role: "developer" } };
const who = (sub, groups, country) => ({ sub, cubeCloud: { groups, userAttributes: country ? { country } : {} }, ...DEV });
const IDS = [
  who("apitest-matrix-finance-a", ["finance"], A),
  who("apitest-matrix-country-a", [], A),
  who("apitest-matrix-all-countries", ["all-countries"], A),
  who("apitest-matrix-all-finance", ["all-countries", "finance"], A),
  who("apitest-matrix-finance-no-country", ["finance"], null),
  who("apitest-matrix-nothing", [], null),
  who("apitest-matrix-made-up-group", [GROUP], A),
  { sub: "apitest-matrix-no-claims", ...DEV },
  { sub: "apitest-matrix-groups-not-a-list", cubeCloud: { groups: "finance", userAttributes: { country: A } }, ...DEV },
  { sub: "apitest-matrix-no-groups-claim", cubeCloud: { userAttributes: { country: A } }, ...DEV },
];
const part = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
const sign = (p) => { const s = `${part({ alg: "HS256", typ: "JWT" })}.${part(p)}`; return `${s}.${crypto.createHmac("sha256", secret).update(s).digest("base64url")}`; };
async function one(q) {
  const id = Number.isInteger(q.id) ? IDS[q.id] : undefined;
  if (!id || typeof id.sub !== "string" || !id.sub.startsWith("apitest-")) return { error: "refused: not an identity of the table (apitest- subjects only)" };
  if ((q.path !== "load" && q.path !== "cubesql") || typeof q.arg !== "string") return { error: "refused: only load and cubesql" };
  const now = Math.floor(Date.now() / 1000);
  const token = sign({ ...id, iat: now, exp: now + 600 });
  for (let i = 0; i < 60; i++) {
    let url = `http://cube:4000/cubejs-api/v1/${q.path}`;
    const init = { method: q.path === "load" ? "GET" : "POST", headers: { authorization: token }, signal: AbortSignal.timeout(60000) };
    if (q.path === "load") url += `?query=${encodeURIComponent(q.arg)}`;
    else { init.headers["content-type"] = "application/json"; init.body = JSON.stringify({ query: q.arg }); }
    const r = await fetch(url, init);
    let text = await r.text();
    if (text.includes("Continue wait")) { await new Promise((s) => setTimeout(s, 1000)); continue; }
    if (text.includes(token) || text.includes(secret)) return { error: "refused: the answer held the token or the secret" };
    if (q.path === "load") {
      try {
        const b = JSON.parse(text);
        text = JSON.stringify({ data: b.data, usedPreAggregations: b.usedPreAggregations, error: b.error });
      } catch {}
    }
    return { status: r.status, text };
  }
  return { error: "still waiting after 60 tries" };
}
(async () => {
  if (!secret) { console.log(JSON.stringify({ error: "no CUBEJS_API_SECRET in the platform container" })); return; }
  if (!/^apitest-group-[0-9a-f]{8}$/.test(GROUP)) { console.log(JSON.stringify({ error: "no APITEST_GROUP" })); return; }
  const reqs = JSON.parse(Buffer.from(process.env.APITEST_MATRIX_REQUESTS || "", "base64").toString("utf8"));
  const out = {};
  for (const q of reqs) {
    try { out[q.key] = await one(q); } catch (e) { out[q.key] = { error: `unreadable: ${e && e.name ? e.name : "error"}` }; }
  }
  console.log(JSON.stringify(out));
})().catch((e) => console.log(JSON.stringify({ error: `unreadable: ${e && e.name ? e.name : "error"}` })));
'
# SCOPE_JS: the "scope <role> <route>" operation of the role program (plan 1.4 package 7, task 1.4.5, ADR 0034), run with
# node in <prefix>-platform as MATRIX_JS is, bounded as it is: it signs one token with the platform's own
# CUBEJS_API_SECRET for the made-up subject apitest-scope-<role>, with the role in cubebi.role (one of the four, none
# for no cubebi claim at all, or the one unknown name owner), and sends one request of a fixed list, each with a fixed
# valid body, to http://cube:4000: load, meta, sql, convert-query, sql-filters, /graphql, pre-aggregations/jobs (an empty
# body), the cancel route (a made-up id), and cubesql with three fixed statements: a plain one (served through Cube's
# load), one Cube pushes down (an aggregate over a view that names no member) and the EXPLAIN statement
# tests/api/roles.mjs sends through the platform. Only { status, served, error } comes back: "served" is status 200
# for that body with no error (for cubesql: a schema line and no error line, read as lines of JSON as parseAnswer in
# tests/api/access-lib.mjs reads them); error is the text of the answer's error field or error line. Never a token,
# never a row; an answer that holds the token or the secret is replaced by an error.
SCOPE_JS='
const crypto = require("node:crypto");
const secret = process.env.CUBEJS_API_SECRET || "";
const ROLES = { viewer: "viewer", explorer: "explorer", developer: "developer", admin: "admin", owner: "owner", none: null };
const SQL = "SELECT channel, MEASURE(revenue) FROM sales GROUP BY 1";
const FILTERED = "SELECT channel, MEASURE(revenue) FROM sales WHERE channel = \u0027web\u0027 GROUP BY 1";
const LOAD = `?query=${encodeURIComponent(JSON.stringify({ measures: ["sales.revenue"], dimensions: ["sales.channel"] }))}`;
const ROUTES = {
  load: ["GET", `v1/load${LOAD}`],
  meta: ["GET", "v1/meta"],
  sql: ["GET", `v1/sql${LOAD}`],
  "convert-query": ["POST", "v1/convert-query", { input: "sql", output: "rest", query: SQL }],
  "sql-filters": ["GET", `v1/sql-filters?query=${encodeURIComponent(FILTERED)}`],
  graphql: ["POST", "graphql", { query: "{ __typename }" }],
  jobs: ["POST", "v1/pre-aggregations/jobs"],
  cancel: ["DELETE", "v1/running-query/apitest-scope-made-up-id"],
  "cubesql-plain": ["POST", "v1/cubesql", { query: SQL }],
  "cubesql-pushdown": ["POST", "v1/cubesql", { query: "SELECT SUM(1) AS v FROM sales" }],
  "cubesql-explain": ["POST", "v1/cubesql", { query: "EXPLAIN SELECT UPPER(city) AS c, MEASURE(revenue) FROM sales GROUP BY 1" }],
};
const part = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
const sign = (p) => { const s = `${part({ alg: "HS256", typ: "JWT" })}.${part(p)}`; return `${s}.${crypto.createHmac("sha256", secret).update(s).digest("base64url")}`; };
function judge(route, status, text) {
  let lines = [];
  try {
    lines = route.startsWith("cubesql") ? text.split("\n").filter((l) => l.trim()).map((l) => JSON.parse(l)) : [JSON.parse(text)];
  } catch { return { status, served: false, error: `unreadable: not JSON (HTTP ${status})` }; }
  const err = lines.find((l) => l && typeof l === "object" && l.error !== undefined);
  const error = err ? String(err.error).slice(0, 300) : null;
  if (route.startsWith("cubesql")) {
    const schema = lines.length > 0 && lines[0] !== null && Array.isArray(lines[0].schema);
    return { status, served: status === 200 && schema && !err, error };
  }
  return { status, served: status === 200 && lines[0] !== null && typeof lines[0] === "object" && !err, error };
}
(async () => {
  const role = process.env.APITEST_SCOPE_ROLE || "";
  const route = process.env.APITEST_SCOPE_ROUTE || "";
  if (!secret) { console.log(JSON.stringify({ error: "no CUBEJS_API_SECRET in the platform container" })); return; }
  if (!Object.prototype.hasOwnProperty.call(ROLES, role) || !Object.prototype.hasOwnProperty.call(ROUTES, route)) {
    console.log(JSON.stringify({ error: "refused: a role or a route outside the fixed lists" })); return;
  }
  const sub = `apitest-scope-${role}`;
  if (!sub.startsWith("apitest-")) { console.log(JSON.stringify({ error: "refused: not an apitest- subject" })); return; }
  const now = Math.floor(Date.now() / 1000);
  const payload = { sub, cubeCloud: { groups: [], userAttributes: { country: "Germany" } }, iat: now, exp: now + 300 };
  if (ROLES[role] !== null) payload.cubebi = { role: ROLES[role] };
  const token = sign(payload);
  const [method, path, body] = ROUTES[route];
  for (let i = 0; i < 60; i++) {
    const init = { method, headers: { authorization: token }, signal: AbortSignal.timeout(60000) };
    if (body !== undefined) { init.headers["content-type"] = "application/json"; init.body = JSON.stringify(body); }
    const r = await fetch(`http://cube:4000/cubejs-api/${path}`, init);
    const text = await r.text();
    if (text.includes("Continue wait")) { await new Promise((s) => setTimeout(s, 1000)); continue; }
    if (text.includes(token) || text.includes(secret)) { console.log(JSON.stringify({ error: "refused: the answer held the token or the secret" })); return; }
    console.log(JSON.stringify(judge(route, r.status, text)));
    return;
  }
  console.log(JSON.stringify({ error: "still waiting after 60 tries" }));
})().catch((e) => console.log(JSON.stringify({ error: `unreadable: ${e && e.name ? e.name : "error"}` })));
'
# ADMIN_EVENTS_PY: reads kcadm.sh's listing of admin events on stdin (a JSON list) and prints {"events": [...]}, per
# event its id, operation type, whether authDetails.userId is ADMIN_ID, whether resourcePath is exactly EVENT_PATH, and
# the sorted key names at the top level and in authDetails. No other value leaves it. Exit 1 when the input is not a
# list of objects.
ADMIN_EVENTS_PY='
import json, os, sys
events = json.load(sys.stdin)
if not isinstance(events, list) or not all(isinstance(e, dict) for e in events):
    sys.exit(1)
out = []
for e in events:
    auth = e.get("authDetails") if isinstance(e.get("authDetails"), dict) else {}
    out.append({"id": e.get("id"), "operation": e.get("operationType"),
                "byAdministrator": auth.get("userId") == os.environ["ADMIN_ID"],
                "exactPath": e.get("resourcePath") == os.environ["EVENT_PATH"],
                "keys": sorted(e), "authKeys": sorted(auth)})
print(json.dumps({"events": out}))
'
# set_grant <kind> <id> <principal> <level|none>: one grant of one apitest- object, set or removed, as bi_app. Its arguments are
# checked by answer() below. Prints the number of objects it found (1), or fails.
declare -A SUBJECT_OF=()   # the subject of each test user a grant named, read once
set_grant() {
  local table="$1s" type=user principal="$3" gone=""
  case "$principal" in
    everyone) type=everyone; principal="" ;;
    apitest-group-*) type=group ;;
    *) [ -n "${SUBJECT_OF[$principal]:-}" ] || SUBJECT_OF[$principal]="$(uid_of "$principal")" || return 1
      principal="${SUBJECT_OF[$principal]}"; [[ "$principal" =~ ^[0-9a-f-]{36}$ ]] || return 1 ;;
  esac
  [ "$4" != none ] || gone=1
  admin_sql "with o as (select id from public.$table where id = $2 and name like 'apitest-%'),
    d as (delete from public.content_grants g using o where '$gone' = '1' and g.$1_id = o.id and g.principal_type = '$type' and g.principal = '$principal'),
    s as (insert into public.content_grants ($1_id, principal_type, principal, level) select id, '$type', '$principal', '${4/none/view}' from o where '$gone' = ''
      on conflict on constraint content_grants_object_principal_key do update set level = excluded.level)
    select count(*) from o"
}
answer() {
  local op="$1" a="${2:-}" b="${3:-}" id out
  case "$op" in
    setback | expire | unseal | idle | aftercutoff | row | rowscan) [[ "$a" =~ ^[0-9a-f]{64}$ ]] || { echo "error bad id_hash"; return; } ;;
    count | kcsessions | disable | delete | adminlogout | group | ungroup | clearrows | cutoff | readcutoff) [[ "$a" =~ ^apitest-user-[0-9a-f]{8}$ ]] || { echo "error bad user"; return; } ;;
    # Keep the same bounds without compiling 20,000 regex repetitions for every route.
    direct) [[ ${#a} -ge 20 && ${#a} -le 20000 && "$a" =~ ^[A-Za-z0-9+/=]+$ ]] || { echo "error bad direct request"; return; } ;;
    cube) [[ "$a" =~ ^[A-Za-z0-9+/=]+$ ]] && [ "${#a}" -ge 20 ] && [ "${#a}" -le 120000 ] || { echo "error bad cube requests"; return; } ;;
    truth) [[ "$a" =~ ^[a-z-]{1,20}$ ]] && truth_sql "$a" >/dev/null || { echo "error bad truth"; return; } ;;
    role) [[ "$a" =~ ^apitest-user-[0-9a-f]{8}$ ]] && [[ "$b" =~ ^(viewer|explorer|developer|admin|none)$ ]] ||
      { echo "error bad user or role"; return; } ;;
    scope) [[ "$a" =~ ^(viewer|explorer|developer|admin|none|owner)$ ]] &&
      [[ "$b" =~ ^(load|meta|sql|convert-query|sql-filters|graphql|jobs|cancel|cubesql-plain|cubesql-pushdown|cubesql-explain)$ ]] ||
      { echo "error bad role or route"; return; } ;;
    adminevents) [[ "$a" =~ ^apitest-user-[0-9a-f]{8}$ ]] && [ -z "$b" ] || { echo "error bad user"; return; } ;;
    audit) [[ "$a" =~ ^apitest-user-[0-9a-f]{8}$ ]] && [[ "$b" =~ ^[0-9]{1,18}$ ]] || { echo "error bad user or mark"; return; } ;;
    auditnew) [[ "$a" =~ ^[0-9]{1,18}$ ]] || { echo "error bad mark"; return; } ;;
    appendonly) [[ "$a" =~ ^(update|delete|truncate)$ ]] || { echo "error bad statement"; return; } ;;
    fake-sign-in) [[ "$a" =~ ^apitest-[0-9a-f]{8}-[12]$ ]] && [[ "$b" =~ ^apitest-user-[0-9a-f]{8}$ ]] && [ -z "${4:-}" ] ||
      { echo "error bad fake-sign-in"; return; } ;;
    failclosed) [[ "$a" =~ ^(add|drop)$ ]] || { echo "error bad failclosed"; return; } ;;
    grant) [[ "$a" =~ ^(report|dashboard|folder)$ ]] && [[ "$b" =~ ^[1-9][0-9]{0,9}$ ]] && [[ "${5:-}" =~ ^(view|edit|full|none)$ ]] &&
      { [[ "${4:-}" =~ ^apitest-user-[0-9a-f]{8}$ ]] || [ "${4:-}" = "$APITEST_GROUP" ] || [ "${4:-}" = everyone ]; } || { echo "error bad grant"; return; } ;;
    disown) [[ "$a" =~ ^(report|dashboard)$ ]] && [[ "$b" =~ ^[1-9][0-9]{0,9}$ ]] && [ -z "${4:-}" ] || { echo "error bad disown"; return; } ;;
    qlrow) [ -z "$a" ] || { echo "error bad qlrow"; return; } ;;
    qldel) [ "$a" = "$QL_SUBJECT" ] && [ -z "$b" ] || { echo "error bad subject"; return; } ;;
  esac
  case "$op" in
    fake-sign-in)
      if [ "$prefix" = cubebi ] && [ "${CI:-}" != true ]; then
        echo "error refused: fake sign-ins do not run on the live stack (prefix cubebi without CI=true)"; return
      fi
      id="$(uid_of "$b")" || id=""; [[ "$id" =~ ^[0-9a-f-]{36}$ ]] || { echo "error no such test user"; return; }
      out="$(admin_sql "insert into public.audit_log (actor_sub, actor_name, action, outcome, detail) values ('$a', '$b', 'sign-in', 'ok', '{}')")" &&
        [ "$out" = "INSERT 0 1" ] && echo "ok 1" || echo "error psql" ;;
    grant | disown)
      if [ "$prefix" = cubebi ] && [ "${CI:-}" != true ]; then
        echo "error refused: grants are not planted on the live stack (prefix cubebi without CI=true)"; return
      fi
      if [ "$op" = grant ]; then out="$(set_grant "$a" "$b" "$4" "$5")" || { echo "error psql"; return; }
      else
        out="$(admin_sql "with o as (update public.${a}s set owner_sub = null where id = $b and name like 'apitest-%' returning id) select count(*) from o")" ||
          { echo "error psql"; return; }
      fi
      [ "$out" = 1 ] && echo "ok $out" || echo "error no apitest- object of that id" ;;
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
      out="$(admin_sql "select row_to_json(t) from (select encode(id_hash, 'hex') as id_hash, user_sub, idp_sid, username, display_name, email, claims, csrf_token, encode(refresh_enc, 'hex') as refresh_enc, auth_time, last_seen_at, expires_at, view_as from public.sessions where id_hash = decode('$a', 'hex')) t")" ||
        { echo "error psql"; return; }
      if [ -z "$out" ]; then echo "ok none"; else echo "ok $(printf '%s' "$out" | base64 -w0)"; fi ;;
    rowscan)
      # The row as text, searched here for the client secret (handed to grep on a pipe, never on a command line) and
      # for a JWT; only the two counts are answered. An empty secret is refused (G1 of package 2, note 4): an empty
      # pattern file matches nothing, so the scan would pass without having looked for anything.
      # A missing key makes env_value's grep fail; `|| true` keeps set -e from ending the script silently there, so
      # the refusal below is answered (G1 of package 2, pass 2 note 3).
      local secret
      secret="$(env_value KEYCLOAK_PLATFORM_CLIENT_SECRET)"$'\n'"$(env_value KEYCLOAK_DIRECTORY_CLIENT_SECRET)" || true
      [ "$(printf '%s\n' "$secret" | grep -c .)" = 2 ] || { echo "error missing client secret to scan for"; return; }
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
    cube)
      # A batch of the matrix's requests to Cube directly (MATRIX_JS in <prefix>-platform, the batch by name only).
      out="$(printf '%s' "$MATRIX_JS" | APITEST_MATRIX_REQUESTS="$a" docker exec -i -e APITEST_MATRIX_REQUESTS -e APITEST_GROUP \
        "$prefix-platform" node - 2>/dev/null)" && [ -n "$out" ] && echo "ok $(printf '%s' "$out" | base64 -w0)" || echo "error cube requests" ;;
    scope)
      # One request of the fixed list to Cube directly, as a made-up apitest-scope-<role> subject (SCOPE_JS in
      # <prefix>-platform, the role and the route by name only); its { status, served, error } as base64 JSON.
      out="$(printf '%s' "$SCOPE_JS" | APITEST_SCOPE_ROLE="$a" APITEST_SCOPE_ROUTE="$b" docker exec -i -e APITEST_SCOPE_ROLE \
        -e APITEST_SCOPE_ROUTE "$prefix-platform" node - 2>/dev/null)" && [ -n "$out" ] && echo "ok $(printf '%s' "$out" | base64 -w0)" ||
        echo "error scope request" ;;
    truth) out="$(truth "$a")" && [ -n "$out" ] && echo "ok $(printf '%s' "$out" | base64 -w0)" || echo "error psql" ;;
    hash) out="$(content_hash)" && [[ "$out" =~ ^[0-9a-f]{64}$ ]] && echo "ok $out" || echo "error psql" ;;
    role)
      # The user's realm roles among the four (read back by name) replaced by the one named, or by none. Only a user of
      # this run (apitest-user-…, checked above) and only the four built-in roles.
      id="$(uid_of "$a")" || id=""; [[ "$id" =~ ^[0-9a-f-]{36}$ ]] || { echo "error no such user"; return; }
      local have r
      have="$(kc get "users/$id/role-mappings/realm" -r cubebi --fields name --format csv --noquotes </dev/null)" ||
        { echo "error kcadm"; return; }
      for r in viewer explorer developer admin; do
        if [ "$r" != "$b" ] && printf '%s\n' "$have" | grep -qxF "$r"; then
          kc remove-roles -r cubebi --uid "$id" --rolename "$r" </dev/null >/dev/null || { echo "error kcadm"; return; }
        fi
      done
      if [ "$b" != none ] && ! printf '%s\n' "$have" | grep -qxF "$b"; then
        kc add-roles -r cubebi --uid "$id" --rolename "$b" </dev/null >/dev/null || { echo "error kcadm"; return; }
      fi
      echo "ok done" ;;
    adminevents)
      # Realm cubebi's admin events on the user's realm role mappings (plan 1.7 package 3): filtered by that resource
      # path, with an explicit max (never a bare listing, whose default size would cut it short), summarised by
      # ADMIN_EVENTS_PY; the administrator's id is read by exact name in master.
      id="$(uid_of "$a")" || id=""; [[ "$id" =~ ^[0-9a-f-]{36}$ ]] || { echo "error no such user"; return; }
      local admin_id
      admin_id="$(kc get users -r master -q username=admin -q exact=true --fields id --format csv --noquotes </dev/null)" ||
        { echo "error kcadm"; return; }
      [[ "$admin_id" =~ ^[0-9a-f-]{36}$ ]] || { echo "error no single administrator admin in master"; return; }
      out="$(kc get admin-events -r cubebi -q resourcePath="users/$id/role-mappings/realm" -q max=1000 </dev/null)" ||
        { echo "error kcadm"; return; }
      out="$(printf '%s' "$out" | ADMIN_ID="$admin_id" EVENT_PATH="users/$id/role-mappings/realm" python3 -I -c "$ADMIN_EVENTS_PY" 2>/dev/null)" &&
        [ -n "$out" ] && echo "ok $(printf '%s' "$out" | base64 -w0)" || echo "error the admin events were not a list" ;;
    auditmax) out="$(admin_sql "select coalesce(max(id), 0) from public.audit_log")" && [[ "$out" =~ ^[0-9]+$ ]] &&
        echo "ok $out" || echo "error psql" ;;
    audit)
      # One test user's records after the mark (by the user's subject, read back by name), as base64 JSON.
      id="$(uid_of "$a")" || id=""; [[ "$id" =~ ^[0-9a-f-]{36}$ ]] || { echo "error no such user"; return; }
      out="$(admin_sql "select coalesce(json_agg(t order by t.id), '[]') from (select id, actor_name, action, outcome, object_type, object_id, detail from public.audit_log where actor_sub = '$id' and id > $b) t")" &&
        echo "ok $(printf '%s' "$out" | base64 -w0)" || echo "error psql" ;;
    auditnew) out="$(admin_sql "select count(*) from public.audit_log where id > $a")" && echo "ok $out" || echo "error psql" ;;
    auditrun)
      out="$(admin_sql "select coalesce(json_agg(t order by t.id), '[]') from (select * from public.audit_log where id > $audit_mark) t")" &&
        echo "ok $(printf '%s' "$out" | base64 -w0)" || echo "error psql" ;;
    auditscan)
      # This run's records as text, searched here for the stack's client secret and session key (handed to grep on a
      # pipe, never on a command line) and for a JWT; only the counts are answered. An empty secret is refused, as in
      # rowscan: an empty pattern would find nothing.
      local secrets
      secrets="$(env_value KEYCLOAK_DIRECTORY_CLIENT_SECRET)"$'\n'"$(env_value KEYCLOAK_PLATFORM_CLIENT_SECRET)"$'\n'"$(env_value CUBEBI_SESSION_KEY)" || true
      [ "$(printf '%s\n' "$secrets" | grep -c .)" = 3 ] || { unset secrets; echo "error missing client secret or session key to scan for"; return; }
      out="$(audit_records)" ||
        { unset secrets; echo "error psql"; return; }
      echo "ok $(printf '%s\n' "$out" | grep -c . || true) $(printf '%s\n' "$out" | grep -cF -f /dev/fd/3 3< <(printf '%s\n' "$secrets") || true) $(printf '%s\n' "$out" | grep -cE 'eyJ[A-Za-z0-9_-]*\.[A-Za-z0-9_-]*\.' || true)"
      unset secrets ;;
    appendonly)
      # The statement inside a transaction that is always rolled back, as bi_app (the table's owner): it can change
      # nothing even if the trigger were missing. Answers which error it met: append-only (the trigger's own text),
      # none, or other.
      local stmt
      case "$a" in
        update) stmt="UPDATE public.audit_log SET actor_name = actor_name WHERE false" ;;
        delete) stmt="DELETE FROM public.audit_log WHERE false" ;;
        truncate) stmt="TRUNCATE public.audit_log" ;;
      esac
      out="$(printf 'BEGIN;\nSET LOCAL ROLE bi_app;\n%s;\nROLLBACK;\n' "$stmt" |
        docker exec -i "$prefix-db" psql -X -U bi_app -d bi_app -At 2>&1)" || { echo "error psql"; return; }
      if printf '%s\n' "$out" | grep -qx 'ERROR:  audit_log is append-only'; then echo "ok append-only"
      elif printf '%s\n' "$out" | grep -q '^ERROR:'; then echo "ok other"
      else echo "ok none"; fi ;;
    failclosed)
      if [ "$b" != "" ]; then echo "error bad failclosed"; return; fi
      if [ "$prefix" = cubebi ] && [ "${CI:-}" != true ]; then
        echo "error refused: the fail-closed case does not run on the live stack (prefix cubebi without CI=true)"; return
      fi
      case "$a" in
        add) out="$(admin_sql "ALTER TABLE public.audit_log ADD CONSTRAINT $AUDIT_FAIL_CONSTRAINT CHECK (false) NOT VALID")" &&
            echo "ok $(fail_constraint)" || echo "error psql" ;;
        drop) drop_fail_constraint; out="$(fail_constraint)" && echo "ok $out" || echo "error psql" ;;
      esac ;;
    qlrow)
      # One query-log row of now, for the run's made-up subject (the columns a refused query has; no query text).
      out="$(admin_sql "insert into public.query_log (at, request_id, status, event, user_sub) values (now(), '$QL_SUBJECT', 'error', 'apitest', '$QL_SUBJECT')")" &&
        [ "$out" = "INSERT 0 1" ] && echo "ok $QL_SUBJECT" || echo "error psql" ;;
    qldel) out="$(admin_sql "delete from public.query_log where user_sub = '$QL_SUBJECT'")" && echo "ok ${out#DELETE }" || echo "error psql" ;;
    *) echo "error unknown operation" ;;
  esac
}
# run_coprocess <allowed operations> <docker run arguments...>: runs one Node container as a coprocess. Each line
# "@ask <operation> <arguments>" it writes is answered on its stdin (only the operations allowed for it, a regular
# expression; any other is answered "error not allowed"), "@done <passed> <failed>" sets CO_PASSED and CO_FAILED, and
# every other line is printed. Without an "@done" line the run counts as failed. The program it ran (the last argument)
# is recorded in RAN for the check at the end.
run_coprocess() {
  local allowed="$1" co_pid co_in co_out line program="${!#}"
  local -a req
  shift
  CO_PASSED=0; CO_FAILED=1
  coproc CO { docker run "$@"; }
  # Duplicates of the coprocess's two pipes: bash closes its own when the coprocess ends, and its last lines must still
  # be read.
  co_pid="$CO_PID"
  exec {co_in}<&"${CO[0]}" {co_out}>&"${CO[1]}"
  while IFS= read -r line <&"$co_in"; do
    case "$line" in
      "@ask "*)
        read -r -a req <<<"${line#@ask }"
        if [[ "${req[0]:-}" =~ ^($allowed)$ ]]; then answer "${req[@]}" >&"$co_out"; else echo "error not allowed" >&"$co_out"; fi ;;
      "@done "*) read -r _ CO_PASSED CO_FAILED <<<"$line" ;;
      *) printf '%s\n' "$line" ;;
    esac
  done
  wait "$co_pid" 2>/dev/null || true
  exec {co_in}<&- {co_out}>&-
  RAN+=("${program##*/}")
}
if selected sessions.mjs; then
  echo "Session cases (tests/api/sessions.mjs; psql and kcadm.sh asked of this script):"
  run_coprocess 'setback|expire|unseal|idle|aftercutoff|row|rowscan|count|kcsessions|disable|delete|adminlogout|group|ungroup|clearrows|cutoff|readcutoff|direct|purge|mark|log|logall' \
    -i --rm --name "$SESSIONS_CONTAINER" --network host --read-only --user node \
    -v "$tests_dir:/tests/api:ro" -w /tests -e CUBEBI_SLOT -e CUBEBI_URL -e CUBEBI_TESTS_ALLOW_LIVE \
    -e APITEST_USER_1 -e APITEST_PASSWORD_1 -e APITEST_USER_2 -e APITEST_PASSWORD_2 \
    -e APITEST_USER_3 -e APITEST_PASSWORD_3 -e APITEST_USER_4 -e APITEST_PASSWORD_4 \
    "$NODE_IMAGE" node api/sessions.mjs
  echo "Session cases: $CO_PASSED passed, $CO_FAILED failed."
  [ "$CO_FAILED" = 0 ] || rc=1
fi

# ---- 5. The authorisation test matrix (tests/api/access-matrix.mjs, as a coprocess; plan 1.4 package 6) -------------
if selected access-matrix.mjs; then
  echo "Authorisation test matrix (tests/api/access-matrix.mjs; Cube directly and the database's side asked of this script):"
  m_start=$SECONDS
  run_coprocess 'cube|truth' \
    -i --rm --name "$MATRIX_CONTAINER" --network host --read-only --user node \
    -v "$tests_dir:/tests/api:ro" -v "$certified:/agents/certified_queries:ro" -w /tests -e CUBEBI_SLOT -e CUBEBI_URL -e CUBEBI_TESTS_ALLOW_LIVE -e APITEST_GROUP \
    -e APITEST_USER_5 -e APITEST_PASSWORD_5 -e APITEST_USER_6 -e APITEST_PASSWORD_6 \
    -e APITEST_USER_7 -e APITEST_PASSWORD_7 -e APITEST_USER_8 -e APITEST_PASSWORD_8 \
    -e APITEST_USER_9 -e APITEST_PASSWORD_9 -e APITEST_USER_10 -e APITEST_PASSWORD_10 \
    -e APITEST_USER_11 -e APITEST_PASSWORD_11 -e APITEST_USER_17 -e APITEST_PASSWORD_17 \
    "$NODE_IMAGE" node api/access-matrix.mjs
  echo "Authorisation test matrix: $CO_PASSED passed, $CO_FAILED failed ($((SECONDS - m_start)) s)."
  [ "$CO_FAILED" = 0 ] || rc=1
fi

# ---- 6. The roles and the permission matrix (tests/api/roles.mjs, as a coprocess; plan 1.5 package 1) ----------------
if selected roles.mjs; then
  echo "Roles and the permission matrix (tests/api/roles.mjs; the content hash, set-backs, direct requests, role changes, admin events and Cube's API scopes asked of this script):"
  r_start=$SECONDS
  run_coprocess 'hash|setback|direct|role|adminevents|scope' \
    -i --rm --name "$ROLES_CONTAINER" --network host --read-only --user node \
    -v "$tests_dir:/tests/api:ro" -w /tests -e CUBEBI_SLOT -e CUBEBI_URL -e CUBEBI_TESTS_ALLOW_LIVE \
    -e APITEST_USER_12 -e APITEST_PASSWORD_12 -e APITEST_USER_13 -e APITEST_PASSWORD_13 \
    -e APITEST_USER_14 -e APITEST_PASSWORD_14 -e APITEST_USER_15 -e APITEST_PASSWORD_15 \
    -e APITEST_USER_16 -e APITEST_PASSWORD_16 \
    "$NODE_IMAGE" node api/roles.mjs
  echo "Roles and the permission matrix: $CO_PASSED passed, $CO_FAILED failed ($((SECONDS - r_start)) s)."
  [ "$CO_FAILED" = 0 ] || rc=1
fi

# ---- 7. The audit log (tests/api/audit.mjs, as a coprocess; plan 1.7 package 1) ---------------------------------------
if selected audit.mjs; then
  echo "Audit log (tests/api/audit.mjs; audit_log read, the append-only and fail-closed cases, a query-log row and the content hash asked of this script):"
  a_start=$SECONDS
  run_coprocess 'hash|auditmax|audit|auditnew|auditrun|auditscan|appendonly|failclosed|qlrow|qldel' \
    -i --rm --name "$AUDIT_CONTAINER" --network host --read-only --user node \
    -v "$tests_dir:/tests/api:ro" -w /tests -e CUBEBI_SLOT -e CUBEBI_URL -e CUBEBI_TESTS_ALLOW_LIVE \
    $(for n in $(seq 1 16); do printf -- '-e APITEST_USER_%s -e APITEST_PASSWORD_%s ' "$n" "$n"; done) \
    "$NODE_IMAGE" node api/audit.mjs
  echo "Audit log: $CO_PASSED passed, $CO_FAILED failed ($((SECONDS - a_start)) s)."
  [ "$CO_FAILED" = 0 ] || rc=1
fi

# ---- 8. "View as" (tests/api/view-as.mjs, as a coprocess; plan 1.4 package 8) ------------------------------------------
if selected view-as.mjs; then
  echo "View as (tests/api/view-as.mjs; audit_log, session rows, set-backs, idle and unsealed rows, role changes, the fail-closed constraint and the content hash asked of this script):"
  v_start=$SECONDS
  run_coprocess 'auditmax|audit|row|setback|idle|unseal|role|failclosed|hash' \
    -i --rm --name "$VIEWAS_CONTAINER" --network host --read-only --user node \
    -v "$tests_dir:/tests/api:ro" -w /tests -e CUBEBI_SLOT -e CUBEBI_URL -e CUBEBI_TESTS_ALLOW_LIVE \
    -e APITEST_USER_12 -e APITEST_PASSWORD_12 -e APITEST_USER_13 -e APITEST_PASSWORD_13 \
    -e APITEST_USER_17 -e APITEST_PASSWORD_17 \
    "$NODE_IMAGE" node api/view-as.mjs
  echo "View as: $CO_PASSED passed, $CO_FAILED failed ($((SECONDS - v_start)) s)."
  [ "$CO_FAILED" = 0 ] || rc=1
fi

# ---- 9. Content permissions (tests/api/content.mjs, as a coprocess; plan 1.6 package 3) ---------------------------------
if selected content.mjs; then
  if [ "$prefix" = cubebi ] && [ "${CI:-}" != true ]; then
    echo "Content permissions (tests/api/content.mjs): SKIPPED, its grants are not planted on the live stack (prefix cubebi without CI=true)."
    RAN+=(content.mjs)
  else
    echo "Content permissions (tests/api/content.mjs; the content hash, audit_log, planted grants and the fail-closed constraint asked of this script):"
    c_start=$SECONDS
    run_coprocess 'hash|auditmax|audit|failclosed|grant|disown|fake-sign-in' \
      -i --rm --name "$CONTENT_CONTAINER" --network host --read-only --user node \
      -v "$tests_dir:/tests/api:ro" -w /tests -e CUBEBI_SLOT -e CUBEBI_URL -e CUBEBI_TESTS_ALLOW_LIVE -e APITEST_GROUP \
      -e APITEST_USER_6 -e APITEST_PASSWORD_6 -e APITEST_USER_11 -e APITEST_PASSWORD_11 \
      -e APITEST_USER_12 -e APITEST_PASSWORD_12 -e APITEST_USER_13 -e APITEST_PASSWORD_13 \
      -e APITEST_USER_15 -e APITEST_PASSWORD_15 -e APITEST_USER_17 -e APITEST_PASSWORD_17 \
      "$NODE_IMAGE" node api/content.mjs
    echo "Content permissions: $CO_PASSED passed, $CO_FAILED failed ($((SECONDS - c_start)) s)."
    [ "$CO_FAILED" = 0 ] || rc=1
  fi
fi

# ---- 10. Access proofs (tests/api/content-data.mjs, as a coprocess; plan 1.6 package 6, task 1.6.5) -------------------------
if selected content-data.mjs; then
  if [ "$prefix" = cubebi ] && [ "${CI:-}" != true ]; then
    echo "Access proofs skipped on the live stack."
    RAN+=(content-data.mjs)
  else
    echo "Access proofs (tests/api/content-data.mjs; the database's side and the content hash asked of this script):"
    cd_start=$SECONDS
    run_coprocess 'truth|hash' \
      -i --rm --name "$CONTENT_DATA_CONTAINER" --network host --read-only --user node \
      -v "$tests_dir:/tests/api:ro" -w /tests -e CUBEBI_SLOT -e CUBEBI_URL -e CUBEBI_TESTS_ALLOW_LIVE -e APITEST_GROUP \
      -e APITEST_USER_5 -e APITEST_PASSWORD_5 -e APITEST_USER_6 -e APITEST_PASSWORD_6 \
      -e APITEST_USER_7 -e APITEST_PASSWORD_7 -e APITEST_USER_8 -e APITEST_PASSWORD_8 \
      -e APITEST_USER_9 -e APITEST_PASSWORD_9 -e APITEST_USER_10 -e APITEST_PASSWORD_10 \
      -e APITEST_USER_11 -e APITEST_PASSWORD_11 -e APITEST_USER_12 -e APITEST_PASSWORD_12 \
      -e APITEST_USER_17 -e APITEST_PASSWORD_17 \
      "$NODE_IMAGE" node api/content-data.mjs
    echo "Access proofs: $CO_PASSED passed, $CO_FAILED failed ($((SECONDS - cd_start)) s)."
    [ "$CO_FAILED" = 0 ] || rc=1
  fi
fi

# ---- 11. After the programs: the content, what is left, the programs that ran, and the scan of the run's audit records -----
# lines_with <text> <values>: how many lines of the text hold one of the values (one per line). Both reach grep on pipes,
# never a command line. It prints nothing when grep could not search (exit above 1), which is then no number.
lines_with() {
  local n rc=0
  n="$(printf '%s\n' "$1" | grep -cF -f /dev/fd/3 3< <(printf '%s\n' "$2"))" || rc=$?
  if [ "$rc" -le 1 ]; then printf '%s' "$n"; fi
}
# scan_audit_records [reader]: the scan of the header above ("No secret in an audit record"): prints counts only; 1 on a
# hit and whenever the search proves nothing. The reader prints the records: audit_records, or scan_self_test's own.
scan_audit_records() {
  local reader="${1:-audit_records}" key n v var values="" names="" wanted=0 text records hits jwts own
  scan_failed() { echo "test-api: the scan of this run's audit records failed: $*" >&2; }
  for key in KEYCLOAK_PLATFORM_CLIENT_SECRET KEYCLOAK_DIRECTORY_CLIENT_SECRET CUBEBI_SESSION_KEY; do
    v="$(env_value "$key")" || v=""
    [ -n "$v" ] || { scan_failed "$key is empty or missing in the stack's .env, so it cannot be searched for."; return 1; }
    values+="$v"$'\n'; wanted=$((wanted + 1))
  done
  while IFS='|' read -r n _; do
    var="APITEST_PASSWORD_$n"; v="${!var:-}"
    [ -n "$v" ] || { scan_failed "the password of test user $n is empty or missing, so it cannot be searched for."; return 1; }
    values+="$v"$'\n'; wanted=$((wanted + 1))
    var="APITEST_USER_$n"; v="${!var:-}"
    [ -n "$v" ] || { scan_failed "the name of test user $n is empty or missing (the positive control needs it)."; return 1; }
    names+="$v"$'\n'
  done <<<"$TEST_USERS"
  values="${values%$'\n'}"; names="${names%$'\n'}"   # no empty pattern, which would match every line
  text="$("$reader")" || { scan_failed "audit_log could not be read on $prefix-db."; return 1; }
  records="$(printf '%s\n' "$text" | grep -c .)" || true
  hits="$(lines_with "$text" "$values")" || hits=""
  jwts="$(printf '%s\n' "$text" | grep -cE 'eyJ[A-Za-z0-9_-]*\.[A-Za-z0-9_-]*\.')" || true
  own="$(lines_with "$text" "$names")" || own=""
  for n in "$records" "$hits" "$jwts" "$own"; do
    [[ "$n" =~ ^[0-9]+$ ]] || { scan_failed "a count is not a number."; return 1; }
  done
  echo "Audit records of this run: $records read; $hits hold the client secret, the session key or a test user's password ($wanted values searched for), $jwts a JWT; $own hold a test user's name (the positive control)."
  [ "$records" -gt 0 ] || { scan_failed "there is no record after the mark of this run's start, so nothing was searched."; return 1; }
  [ "$own" -gt 0 ] || { scan_failed "the same search finds none of this run's user names (the positive control), so it proves nothing."; return 1; }
  [ "$hits" -eq 0 ] || { scan_failed "$hits record(s) hold the client secret, the session key or a test user's password."; return 1; }
  [ "$jwts" -eq 0 ] || { scan_failed "$jwts record(s) hold a JWT shape."; return 1; }
}
# scan_self_test: the scan against made-up records (the header above): it must pass clean ones and fail on each planted
# value, for that value's own reason. The records stay in this shell's memory; on a failure only the case is named,
# never a record or a value.
scan_self_test() {
  local SCAN_TEXT clean key n var cases=0 bad=0
  scan_planted() { printf '%s\n' "$SCAN_TEXT"; }
  scan_unreadable() { return 1; }
  scan_case() { # scan_case <what> <reader> <wanted status> <text its output must hold>
    local out got=0
    out="$(scan_audit_records "$2" 2>&1)" || got=$?
    cases=$((cases + 1))
    if [ "$got" != "$3" ] || [[ "$out" != *"$4"* ]]; then
      echo "test-api: the scan's own proof failed: $1 (status $got, wanted $3, or another reason than the case's)." >&2; bad=$((bad + 1))
    fi
  }
  clean="(1,\"made-up time\",made-up-subject,$APITEST_USER_1,sign-in,ok,,,{})"
  SCAN_TEXT="$clean"
  scan_case "clean records" scan_planted 0 "1 read; 0 hold the client secret"
  for key in KEYCLOAK_PLATFORM_CLIENT_SECRET KEYCLOAK_DIRECTORY_CLIENT_SECRET CUBEBI_SESSION_KEY; do
    SCAN_TEXT="$clean"$'\n'"(2,planted,$(env_value "$key"),)"
    scan_case "$key planted" scan_planted 1 "2 read; 1 hold the client secret"
  done
  while IFS='|' read -r n _; do
    var="APITEST_PASSWORD_$n"
    SCAN_TEXT="$clean"$'\n'"(2,planted,${!var},)"
    scan_case "the password of test user $n planted" scan_planted 1 "2 read; 1 hold the client secret"
  done <<<"$TEST_USERS"
  SCAN_TEXT="$clean"$'\n'"(2,planted,eyJtYWRlIjoidXAifQ.eyJtYWRlIjoidXAifQ.made-up,)"
  scan_case "a JWT shape planted" scan_planted 1 "1 record(s) hold a JWT shape"
  SCAN_TEXT="(1,made-up,records,that,name,no,test,user)"
  scan_case "records without a test user's name" scan_planted 1 "finds none of this run's user names"
  SCAN_TEXT=""
  scan_case "no record" scan_planted 1 "there is no record after the mark"
  scan_case "records that cannot be read" scan_unreadable 1 "audit_log could not be read"
  echo "The scan's own proof: $((cases - bad)) of $cases cases held (clean records pass; each planted value, and records that prove nothing, fail)."
  [ "$bad" -eq 0 ]
}
h2="$(content_hash)" || { echo "test-api: could not take the content hash after the tests." >&2; exit 1; }
echo "Content hash after:  $h2"
after_left="$(leftovers)" || { echo "test-api: could not count apitest- objects after the tests." >&2; exit 1; }
remove_query_rows
remove_users
remove_groups
query_rows_left="$(query_rows)" || query_rows_left="unreadable"
users_left="$(test_users)" || users_left="unreadable"
groups_left="$(test_groups)" || groups_left="unreadable"
constraint_left="$(fail_constraint)" || constraint_left="unreadable"
drop_fail_constraint
status=0
scan_audit_records || status=1
scan_self_test || status=1
run_list="$(printf '%s\n' "${RUN[@]}" | LC_ALL=C sort)"; ran_list="$(printf '%s\n' "${RAN[@]}" | LC_ALL=C sort)"
if [ "$run_list" != "$ran_list" ]; then
  echo "test-api: the programs that ran are not those of the table: wanted $(printf '%s' "$run_list" | tr '\n' ' '); ran $(printf '%s' "${ran_list:-none}" | tr '\n' ' ')." >&2; status=1
fi
if [ "$constraint_left" != 0 ]; then echo "test-api: the constraint $AUDIT_FAIL_CONSTRAINT was left on audit_log (or could not be read); it is dropped now." >&2; status=1; fi
if [ "$query_rows_left" != 0 ]; then echo "test-api: query_log rows of $QL_SUBJECT are left (or could not be counted)." >&2; status=1; fi
if [ -n "$users_left" ]; then echo "test-api: apitest-user- users are left in realm cubebi (or could not be listed)." >&2; status=1; fi
if [ -n "$groups_left" ]; then echo "test-api: apitest-group- groups are left in realm cubebi (or could not be listed)." >&2; status=1; fi
if [ "$rc" -ne 0 ]; then echo "test-api: the tests failed (node exit $rc)." >&2; status=1; fi
if [ "$h1" != "$h2" ]; then echo "test-api: the saved content changed during the tests." >&2; status=1; fi
if [ "$after_left" != 0 ]; then echo "test-api: $after_left apitest- object(s) were left behind." >&2; status=1; fi
if [ "$mode" = set ]; then
  if [ "$status" -eq 0 ]; then echo "API TEST SET $API_SET PASSED (a part, not the whole run; content unchanged, no apitest- object, user, group or audit constraint left)."; else echo "API TEST SET $API_SET FAILED."; fi
else
  if [ "$status" -eq 0 ]; then echo "API TESTS PASSED (content unchanged, no apitest- object, user, group or audit constraint left)."; else echo "API TESTS FAILED."; fi
fi
exit "$status"
