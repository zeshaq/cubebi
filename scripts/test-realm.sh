#!/usr/bin/env bash
# Tests of the versioned realm scripts, the realm driver (keycloak/realm/, ADR 0023; package 2 of the 1.2 plan), the
# realm's security settings and the demo users (package 4) on throwaway containers. Run locally and in CI:
#
#   TMPDIR=<scratch folder> ./scripts/test-realm.sh
#   TMPDIR=<scratch folder> ./scripts/test-realm.sh --idp   # only the proof with a second identity provider (plan 1.4
#                                                           # package 4, task 1.4.8; the --idp block below; CI job idp)
#   CI selects one group with --bootstrap, --recovery or --accounts on separate runners.
#   --cleanup-only is reserved for the slot self-test.
#   Any other argument, or more than one, is refused (exit 2) before anything is started.
#
# What it does:
#   1. Builds from this tree, under their own tags: cubebi-kctest-db-setup:local, cubebi-kctest-keycloak:local,
#      cubebi-kctest-realm:local, and small images FROM the realm image for the refusal cases (an edited applied script,
#      extra test scripts numbered above this tree's own, a kcadm.sh that fails on a given call, from the n-th such
#      call on) and for the control of 0004 (the realm image without 0004_no_offline_access.sh).
#   2. Starts a throwaway Postgres (the pinned image, logging as cubebi-db) and Keycloak (production mode, memory
#      limit 1536m) on their own internal network cubebi-kctest-net (10.246.13.0/24), with made-up passwords and a
#      made-up client secret generated for this run, and sets up Keycloak's database with cubebi-db-setup.
#   3. The cases (the acceptance checks of packages 2 and 4 of the 1.2 plan, and package 2 of the 1.3 plan):
#        0. the control of 0004 (plan 1.3, D-1.3-l): the realm image without 0004 creates realm cubebi with 0001 to 0003 (and 0005, 0006),
#           and a standard flow for bi-platform that asks for scope=openid offline_access gets a refresh token of type
#           Offline and an offline session (what the spike found, Q11); the realm is then deleted, so case AE1 starts
#           from no realm;
#        AE1 and AE2 (plan 1.7 package 3, the realm script 0006_admin_events.sh): the realm image without 0006 creates
#           realm cubebi with 0001 to 0005, which holds admin events, details and login events off and no expiration;
#           0006 then refuses (stops unrecorded, the realm document unchanged) a realm with details on, one with an
#           admin events expiration set and one with login events on; on the realm as 0001 to 0005 left it, it turns
#           admin events on, and the realm document before and after differs only in adminEventsEnabled and its record;
#           applied again (its record dropped), it changes nothing; the realm is then deleted, so case A starts from no
#           realm;
#        A. a first run creates realm cubebi as specified (settings, user profile, groups finance and all-countries,
#           roles, client bi-platform and its mappers, the per-install values, and 0003's security settings: password
#           policy, brute-force detection, OTP policy, no client with a direct grant, the session settings left as
#           Keycloak makes them, 0004's client scopes of bi-platform: no offline_access, and 0006's events settings: admin
#           events on, details off, no expiration, login events off) and records the six scripts; 0005 finds no first administrator on the fresh realm and only creates all-countries, and the
#           driver's step 6 puts the owner it creates in it (plan 1.4 package 2); the process lists inside the realm, Keycloak and Postgres containers and on the host,
#           sampled while it runs, hold no secret;
#        B. a second run changes nothing (an export without secrets, the user profile, master's frontendUrl and the
#           client secret's hash compared, ids included), and writes no admin event of realm cubebi (counted in the
#           keycloak database directly before and after the run; plan 1.7 package 3);
#        C. a changed KEYCLOAK_PLATFORM_CLIENT_SECRET reaches the realm on the next run;
#        D. the standard flow (form posts that follow the login page, never a direct grant; tests/realm/oidc-flow.mjs
#           in a throwaway Node container): with PKCE S256 a user signs in and the code is redeemed, the ID token
#           carries groups, country and roles; the token endpoint refuses the code with a wrong PKCE verifier, and
#           without the client secret; without PKCE, or with a redirect URI that is not listed, the authorization
#           request is refused; through the account API the user cannot change country; after 0004 a flow that asks for
#           scope=openid offline_access is refused by Keycloak (invalid_scope, no code, so no refresh token of type
#           Offline) and no offline session exists (D-1.3-l);
#        E. an applied script that was edited is refused (exit 3), nothing changed;
#        F. a script that was never applied but is numbered below the newest applied one is refused, nothing changed;
#        G. a run stopped half-way (a kcadm.sh that fails on the record of 0001, then one that fails on the user
#           profile) runs again to the same realm as a first run (exports compared without ids);
#        H. review pass 2 S6: scripts that update realm cubebi and master with an attributes map (through
#           realm_update) leave every record and master's frontendUrl in place (the test scripts are numbered above
#           this tree's own, 0001 to 0006: 0007 and 0008 here, 0007 and 0008 in F, 0007 in J, 0009 in FA6);
#        I. a realm that records a version this image does not have (H's) is refused (exit 3), nothing changed;
#        J. a script that replaces the attributes (a plain update, not realm_update) stops the run, naming the lost
#           record, and is itself not recorded; the next run is not stuck (it applies 0001 to 0003 again and stops on
#           the faulty script again, never exit 3), and once that script is taken out the run after completes with
#           every record back (0001 to 0006) (S3 of the G1 review of package 2); a failed read of a realm's records before a
#           pending script stops the run with the script not applied (note 2 of that review);
#        K. scripts/seed-users.sh --unforced (CUBEBI_PREFIX=cubebi-kctest, the passwords by name) creates the 17 demo
#           users, each with its country, group and role (demo-admin in all-countries); a second run changes nothing
#           (users, ids, creation times, credentials, finance, all-countries and roles hashed);
#        AC1 to AC5 (plan 1.4 package 2, the realm script 0005_all_countries.sh, run again by dropping its record and,
#           first, that of 0006, which then runs again on a realm already at its target):
#           with a first-administrator marker, its account and demo-admin outside the group, 0005 adds both; a second
#           run changes nothing; with a marker that names a deleted account it adds no first administrator; with a
#           kcadm.sh that fails on the read of the marker's account it fails unrecorded, and the next run adds the
#           account; on a realm with an owner and no marker, the driver's step 6 puts the adopted account in the group;
#        AE3 (plan 1.7 package 3): a user of the test's own disabled and enabled again, then realm cubebi's admin events,
#           read in the keycloak database: every group-membership event has details with exactly email and username, or
#           username alone for a user without an e-mail (D-1.7-k), every user update with details has exactly
#           previous_enabled and updated_enabled, each "true" or "false" (D-1.7-l; the test's two updates read
#           true>false, then false>true), no other event has details, none a representation; ten made-up events (an extra
#           or a missing key, a missing or empty map, another value, another kind of event, a representation, no JSON
#           object), each added to the scan alone in the query, turn it to a failure, and two allowed ones do not;
#        L. a direct grant is refused by admin-cli and by bi-platform (400 unauthorized_client), with a demo user's
#           right password;
#        M. demo users sign in through the standard flow, three times in a row without being locked out, and their ID
#           tokens carry their country, finance and role; a user without a one-time code is not asked for one;
#        N. five wrong passwords (more than a second apart) lock a demo user out, four do not; the right password is
#           refused while locked out; after the 60 s the realm sets, the right password signs in and the failures are
#           cleared; then, with only waitIncrementSeconds lowered to 1 s on this test realm, the 19th wrong password in
#           a row leaves another demo user enabled (15 temporary lockouts) and the 20th disables it; enabled again by
#           the administrator, it signs in;
#        O. the password policy refuses, through the admin API, a password of 10 characters, the user name and the
#           e-mail; the seed without options (forced, the default) creates a missing user with a forced password
#           change, which refuses 10 characters, the e-mail and the current password with the policy's messages and
#           accepts a new one; the next sign-in asks for no change;
#        P. a user asked to set up a one-time code does so at the sign-in; signing in again it is asked for the code,
#           a wrong code is refused and the right one completes the sign-in;
#        Q. through the account API a user cannot change country or leave finance;
#        R. no secret in the log of Keycloak or Postgres, or in any output of the driver, the seed or the sign-ins.
#   4. Removes everything it created (containers with their volumes, the network, the images), also on failure.
#
# Every Docker object it creates is named cubebi-kctest-... (in slot N, cubebi-kctestN-... on 10.246.(13+20N).0/24;
# CUBEBI_SLOT and the slot binding of scripts/slots.sh, plan 1.1 package 8); it is never attached to cubebi-net, and the
# network is internal (no way out). It refuses to start (exit 2) if any such object of its own slot exists already, so
# it cannot run at the same time as scripts/test-keycloak.sh in the same slot, and its cleanup touches only its own
# slot's names. --cleanup-only (the self-test of scripts/slots.sh, in test-prefix mode only) lists and removes its
# slot's objects and exits. No live container, volume or file is touched. It writes one file: the stderr of the
# oidc runs (cases D and K to Q) goes to $TMPDIR/<prefix>-oidc-stderr.XXXXXX (cubebi-kctest-oidc-stderr in slot 0) (default TMPDIR /tmp; mode 0600, emptied after
# each read, removed when the script exits, also on failure); every other output is kept in shell variables. A secret
# reaches a container only through its environment, passed by name (-e NAME), or on stdin; outputs are printed only
# after they were checked to hold no secret.
#
# Exit status: 0 every case passed; 1 a case failed; 2 the test could not be set up, or an unknown argument.
# Needs: bash, docker, openssl, python3, ps. Takes a few minutes (case N waits a minute for a lockout to end).
set -uo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
# shellcheck source=scripts/slots.sh
. "$ROOT/scripts/slots.sh"
slot_bind "$ROOT" test-realm.sh || exit 2
cd "$ROOT"
PFX="$(slot_family "$SLOT" kctest)"
NET="$PFX-net"
SUBNET="$(slot_test_subnet "$SLOT" 13)"
DB="$PFX-db"; KC="$PFX-keycloak"; REALM="$PFX-realm"; SETUP="$PFX-db-setup"; NODE_C="$PFX-oidc"
IMG_SETUP="$PFX-db-setup:local"; IMG_KC="$PFX-keycloak:local"; IMG_REALM="$PFX-realm:local"
IMG_EDITED="$PFX-realm-edited:local"; IMG_FAIL="$PFX-realm-failing:local"; IMG_S6="$PFX-realm-s6:local"
IMG_REPLACE="$PFX-realm-replace:local"; IMG_HIGH="$PFX-realm-high:local"; IMG_LOW="$PFX-realm-low:local"
IMG_PRE4="$PFX-realm-pre0004:local"; IMG_SECRET_ENV="$PFX-realm-secret-env:local"; IMG_PRE6="$PFX-realm-pre0006:local"
TEST_IMAGES=("$PFX-realm-low-step:local" "$PFX-realm-s6-step:local" "$IMG_EDITED" "$IMG_FAIL" "$IMG_S6" "$IMG_REPLACE" "$IMG_HIGH" "$IMG_LOW" "$IMG_PRE4" "$IMG_PRE6" "$IMG_SECRET_ENV" "$IMG_SETUP" "$IMG_KC" "$IMG_REALM")
PG_IMAGE="$(sed -n 's/^ *image: \(postgres:[^ ]*@sha256:[0-9a-f]\{64\}\) *$/\1/p' docker-compose.yml | head -n 1)"
NODE_IMAGE="$(sed -n 's/^NODE_IMAGE="\(node:[^"]*@sha256:[0-9a-f]\{64\}\)"$/\1/p' scripts/test-api.sh | head -n 1)"
KC_HEAP="$(sed -n 's/^ *JAVA_OPTS_KC_HEAP: //p' docker-compose.yml | head -n 1)"
# Made-up public base URLs: nothing is published, these are only values Keycloak and the driver are given. On 127.0.0.1,
# never localhost: the one address (plan 1.3, rule 6; package 0's G1 note 7).
KC_PUBLIC="http://127.0.0.1:18950/auth"
KC_ADMIN="http://127.0.0.1:18956/auth"
APP_URL="http://127.0.0.1:18950"
ADMIN_USER="admin"; BOOT_USER="temp-admin"
TEST_USER="apitest-realm-user"
HEALTH='exec 3<>/dev/tcp/127.0.0.1/9000 && printf "GET /health/ready HTTP/1.0\r\nHost: localhost\r\n\r\n" >&3 && head -n 1 <&3 | grep -q " 200"'

die() { echo "test-realm: $*" >&2; exit 2; }
# One argument at most, and only a known one: a mistyped flag would otherwise run the ordinary cases (nothing started).
case "$#:${1:-}" in
  0: | 1:--idp | 1:--cleanup-only) group=all ;;
  1:--bootstrap | 1:--recovery | 1:--accounts) group="${1#--}" ;;
  *) die "unknown arguments (expected no arguments, --bootstrap, --recovery, --accounts, --idp or --cleanup-only); nothing started" ;;
esac
[ -n "$PG_IMAGE" ] || die "could not read the pinned postgres image from docker-compose.yml"
[ -n "$NODE_IMAGE" ] || die "could not read the pinned Node image from scripts/test-api.sh"
[ -n "$KC_HEAP" ] || die "could not read JAVA_OPTS_KC_HEAP from docker-compose.yml"
[ -f tests/realm/oidc-flow.mjs ] || die "tests/realm/oidc-flow.mjs is missing"
[ -f keycloak/realm/0004_no_offline_access.sh ] || die "keycloak/realm/0004_no_offline_access.sh is missing"
[ -f keycloak/realm/0006_admin_events.sh ] || die "keycloak/realm/0006_admin_events.sh is missing"
command -v openssl >/dev/null || die "openssl not found"
command -v python3 >/dev/null || die "python3 not found"

leftovers() {
  {
    docker ps -a --filter "name=^$PFX-" --format 'container {{.Names}}'
    docker network ls --filter "name=^$PFX-" --format 'network {{.Name}}'
    docker volume ls --filter "name=^$PFX-" --format 'volume {{.Name}}'
    docker images --format 'image {{.Repository}}:{{.Tag}}' | grep -E "^image $PFX-" || true
  } | grep -E "^(container|network|volume|image) $PFX-" || true
}
remove_objects() {
  local c
  for c in $(docker ps -a --filter "name=^$PFX-" --format '{{.Names}}'); do
    case "$c" in "$PFX"-*) docker rm -fv "$c" >/dev/null 2>&1 || true ;; esac
  done
  docker network rm "$NET" >/dev/null 2>&1 || true
  docker image rm "${TEST_IMAGES[@]}" >/dev/null 2>&1 || true
  # The named volumes of --idp (the authorities' certificates and the driver's jars); none exists without the flag.
  for c in $(docker volume ls --filter "name=^$PFX-" --format '{{.Name}}'); do
    case "$c" in "$PFX"-*) docker volume rm "$c" >/dev/null 2>&1 || true ;; esac
  done
}
if [ "${1:-}" = --cleanup-only ]; then
  [ -n "$SLOT_TEST_PREFIX" ] || die "--cleanup-only is for the self-test of scripts/slots.sh (test-prefix mode) only"
  echo "objects of slot $SLOT: $(leftovers | paste -sd, -)"; remove_objects; echo "left: $(leftovers | paste -sd, -)"; exit 0
fi
# --idp (plan 1.4 package 4): only the proof with a second identity provider (the block before the cases below).
IDP_MODE=0; [ "${1:-}" = --idp ] && IDP_MODE=1
left="$(leftovers)"
[ -z "$left" ] || die "objects of an earlier run exist; remove them first: $(printf '%s' "$left" | paste -sd, -)"

cleanup() {
  local rc=$?
  trap - EXIT
  remove_objects
  [ -z "${OIDC_ERR:-}" ] || rm -f "$OIDC_ERR"
  left="$(leftovers)"
  if [ -n "$left" ]; then
    echo "test-realm: could not remove: $(printf '%s' "$left" | paste -sd, -)" >&2
    [ "$rc" -ne 0 ] || rc=2
  else
    echo "Removed the throwaway containers, volumes, network and images."
  fi
  exit "$rc"
}
OIDC_ERR=""   # set before the trap, so cleanup never removes a file named by the caller's environment
trap cleanup EXIT

# Made-up secrets for this run only (exported: containers get them by name).
rand() { openssl rand -hex "${1:-18}"; }
export POSTGRES_PASSWORD KEYCLOAK_DB_PASSWORD KEYCLOAK_ADMIN_PASSWORD KEYCLOAK_BOOTSTRAP_ADMIN_PASSWORD
export KEYCLOAK_DIRECTORY_CLIENT_SECRET
KEYCLOAK_DIRECTORY_CLIENT_SECRET="$(openssl rand -hex 32)"
export KEYCLOAK_PLATFORM_CLIENT_SECRET OIDC_PASSWORD OIDC_CLIENT_SECRET DEMO_USERS_PASSWORD OIDC_NEW_PASSWORD CUBEBI_FIRST_ADMIN_PASSWORD
export APP_DB_PASSWORD
APP_DB_PASSWORD="$(rand)"
POSTGRES_PASSWORD="$(rand)"; KEYCLOAK_DB_PASSWORD="$(rand)"; KEYCLOAK_ADMIN_PASSWORD="$(rand)"
KEYCLOAK_BOOTSTRAP_ADMIN_PASSWORD="$(rand)"; KEYCLOAK_PLATFORM_CLIENT_SECRET="$(rand 32)"; OIDC_PASSWORD="$(rand)"
DEMO_USERS_PASSWORD="$(rand 24)"; OIDC_NEW_PASSWORD="$(rand)"; CUBEBI_FIRST_ADMIN_PASSWORD="$(rand 24)"
OIDC_CLIENT_SECRET=""
SECRETS=("$KEYCLOAK_DIRECTORY_CLIENT_SECRET" "$POSTGRES_PASSWORD" "$KEYCLOAK_DB_PASSWORD" "$KEYCLOAK_ADMIN_PASSWORD" "$KEYCLOAK_BOOTSTRAP_ADMIN_PASSWORD"
  "$KEYCLOAK_PLATFORM_CLIENT_SECRET" "$OIDC_PASSWORD" "$DEMO_USERS_PASSWORD" "$OIDC_NEW_PASSWORD" "$CUBEBI_FIRST_ADMIN_PASSWORD"
  "$APP_DB_PASSWORD")
remember() { SECRETS+=("$1"); }

passes=0; failures=0
check() { if [ "$2" = "$3" ]; then echo "  PASS  $1"; passes=$((passes + 1)); else echo "  FAIL  $1 (wanted '$3', got '$2')"; failures=$((failures + 1)); fi; }
# leaks <text>: the number of lines of the text that hold a secret used so far. The values are handed to grep as a
# pattern file on a pipe (-f /dev/fd/3), never on its command line.
leaks() { printf '%s\n' "$1" | grep -cF -f /dev/fd/3 3< <(printf '%s\n' "${SECRETS[@]}") || true; }
show() {
  if [ "$(leaks "$1")" != 0 ]; then echo "    (output withheld: it holds a secret)"; failures=$((failures + 1)); return; fi
  printf '%s\n' "$1" | grep -v '^$' | sed 's/^/    | /'
}
has() { case "$1" in *"$2"*) echo yes ;; *) echo no ;; esac; }
ALL_OUTPUT=""
# make_bi_app: role bi_app and a database it owns, as the first-start script makes them (db/init), before cubebi-db-setup
# runs: its grants for cubebi_ops are made as bi_app (ADR 0038). The password goes on stdin.
make_bi_app() {
  printf "CREATE ROLE bi_app LOGIN PASSWORD '%s';\n" "$APP_DB_PASSWORD" |
    docker exec -i "$DB" psql -X -q -v ON_ERROR_STOP=1 -U cubebi_admin -d postgres >/dev/null || die "could not create bi_app"
  docker exec "$DB" psql -X -q -v ON_ERROR_STOP=1 -U cubebi_admin -d postgres -c "CREATE DATABASE bi_app OWNER bi_app" >/dev/null ||
    die "could not create the database bi_app"
}

# ---- --idp: the proof with a second identity provider (plan 1.4 package 4, task 1.4.8; ADR 0035) ----------------------
# Only this proof runs with the flag; without it nothing below runs and the script does what it did before. It needs
# no running stack: on its own internal network (the same names and subnet as the cases below, so the two never run at
# once in one slot) it starts a throwaway Postgres (Keycloak's database and bi_app, the migrations applied by the
# platform image's runner), a second Keycloak from this tree's image whose realm idp-proof, client, claim names,
# role-carrying group names and issuer differ from CubeBI's own in every setting, made by the test through the admin API
# (tests/realm/idp-flow.mjs, never a numbered realm script), behind an https back channel: the pinned Caddy image of
# proxy/ with certificates from a made-up authority it makes at start (a second authority beside it for the "another
# authority" case), the certificates copied to a volume for the platform and never written on the host or in the tree;
# a second Caddy that answers for another host name with that authority's certificate for idp-backchannel; a stub Cube
# upstream from the pinned Node image that records each Authorization header and holds a port that never
# answers (tests/realm/idp-stub.mjs); a throwaway cubebi-platform built from this tree, restarted with each setting
# under test; and the flow driver (tests/realm/idp-flow.mjs) in a container. The provider's public address is a made-up
# loopback address, https://127.0.0.1:18951/auth, reached by the driver inside the network; the platform's own is
# http://127.0.0.1:18950. Every secret is made up for the run and passed by name; every output is checked for them.
if [ "$IDP_MODE" = 1 ]; then
  IDP_T0=$SECONDS
  IMG_PLAT="$PFX-platform:local"; TEST_IMAGES+=("$IMG_PLAT")
  PLAT="$PFX-platform"; TLS="$PFX-tls"; TLS2="$PFX-tls-other-name"; STUB="$PFX-cube"; CA_VOL="$PFX-idp-ca"
  STATE_VOL="$PFX-idp-state"; CADDY_VOL="$PFX-idp-caddy"
  CADDY_IMAGE="$(sed -n 's/^FROM \(caddy:[^ ]*@sha256:[0-9a-f]\{64\}\)$/\1/p' proxy/Dockerfile | head -n 1)"
  [ -n "$CADDY_IMAGE" ] || die "could not read the pinned Caddy image from proxy/Dockerfile"
  [ -f tests/realm/idp-flow.mjs ] && [ -f tests/realm/idp-stub.mjs ] || die "tests/realm/idp-flow.mjs or idp-stub.mjs is missing"
  IDP_REALM="idp-proof"; IDP_CLIENT="idp-proof-client"; IDP_PUBLIC="https://127.0.0.1:18951/auth"
  IDP_ISSUER="$IDP_PUBLIC/realms/$IDP_REALM"
  IDP_OIDC="https://idp-backchannel/auth/realms/$IDP_REALM/protocol/openid-connect"
  IDP_PREFIX="idpproof"
  ROLE_NAMES="viewer=/idp-role-viewer,explorer=/idp-role-explorer,developer=/idp-role-developer,admin=/idp-role-admin"
  export CUBE_SECRET CUBEBI_SESSION_KEY IDP_ADMIN_PASSWORD CUBEBI_OIDC_CLIENT_SECRET
  CUBE_SECRET="$(rand 32)"; CUBEBI_SESSION_KEY="$(rand 32)"; OIDC_CLIENT_SECRET="$(rand 32)"
  CUBEBI_OIDC_CLIENT_SECRET="$OIDC_CLIENT_SECRET"   # the platform's name for it, passed by name (-e NAME)
  IDP_ADMIN_PASSWORD="$KEYCLOAK_BOOTSTRAP_ADMIN_PASSWORD"
  remember "$CUBE_SECRET"; remember "$CUBEBI_SESSION_KEY"; remember "$OIDC_CLIENT_SECRET"

  # field <path> [default]: one field of the JSON on stdin (dotted, list indexes as numbers); a string as itself,
  # anything else as compact JSON; NOT-JSON when the input is not one JSON document.
  field() { python3 -I -c 'import json,sys
try:
    d = json.loads(sys.stdin.read())
except ValueError:
    print("NOT-JSON"); sys.exit(0)
for k in sys.argv[1].split("."):
    if isinstance(d, list) and k.isdigit(): d = d[int(k)] if int(k) < len(d) else None
    elif isinstance(d, dict): d = d.get(k)
    else: d = None
print(d if isinstance(d, str) else json.dumps(d, separators=(",", ":"), sort_keys=True))' "$1"; }
  # step <n> <path>: a field of the n-th step of the last driver run.
  step() { printf '%s' "$R_OUT" | field "steps.$1.$2"; }
  # drive <options as JSON>: one run of tests/realm/idp-flow.mjs (R_OUT: its stdout); its output is checked for secrets.
  drive() {
    local rc=0 err
    R_OUT="$(docker run -i --rm --name "$NODE_C" --network "$NET" --memory 256m -v "$STATE_VOL:/state" \
      -e IDP_ADMIN_PASSWORD -e OIDC_PASSWORD -e OIDC_CLIENT_SECRET -e CUBE_SECRET \
      "$NODE_IMAGE" node --input-type=module - "$1" <tests/realm/idp-flow.mjs 2>"$OIDC_ERR")" || rc=$?
    err="$(cat "$OIDC_ERR")"; : >"$OIDC_ERR"
    ALL_OUTPUT+="$R_OUT"$'\n'"$err"$'\n'
    if [ "$(leaks "$R_OUT$err")" != 0 ]; then echo "    (driver output withheld: it holds a secret)"; failures=$((failures + 1)); R_OUT='{}'; fi
    [ -z "$err" ] || { echo "    (stderr of the driver:)"; printf '%s\n' "$err" | head -n 5 | sed 's/^/    | /'; }
    [ "$rc" -eq 0 ] || echo "    (the driver exited $rc)"
    [ -z "$(printf '%s' "$R_OUT" | field error | grep -vx null)" ] || echo "    (driver error: $(printf '%s' "$R_OUT" | field error))"
  }
  MAP='{"127.0.0.1:18950":"platform:8080","127.0.0.1:18951":"keycloak:8080"}'
  steps() { drive "{\"action\":\"steps\",\"map\":$MAP,\"publicUrl\":\"$APP_URL\",\"prefix\":\"$IDP_PREFIX\",\"realm\":\"$IDP_REALM\",\"steps\":$1}"; }
  # The platform's log, kept across restarts (each container's log is read before it is removed).
  PLAT_LOG=""
  plat_log() { printf '%s\n%s' "$PLAT_LOG" "$(docker logs "$PLAT" 2>&1)"; }
  # count_in <text> <fixed string>: lines of the text holding it.
  count_in() { printf '%s\n' "$1" | grep -cF -- "$2" || true; }
  tls_count() { docker logs "$TLS" 2>&1 | grep -cF "\"uri\":\"$1" || true; }
  stub_count() { docker exec "$STUB" wget -qO- http://127.0.0.1:4000/__records 2>/dev/null | python3 -I -c 'import json,sys; print(len(json.load(sys.stdin)))' 2>/dev/null || echo unreadable; }
  sessions_sql() { docker exec "$DB" psql -X -U cubebi_ops -d bi_app -Atc "$1" 2>/dev/null; }
  # The full settings of the second provider (each differs from CubeBI's own default).
  IDP_ENV=(-e CUBEBI_OIDC_ISSUER="$IDP_ISSUER" -e CUBEBI_OIDC_AUTHORIZATION_URL="$IDP_ISSUER/protocol/openid-connect/auth"
    -e CUBEBI_OIDC_TOKEN_URL="$IDP_OIDC/token" -e CUBEBI_OIDC_JWKS_URL="$IDP_OIDC/certs"
    -e CUBEBI_OIDC_REVOCATION_URL="$IDP_OIDC/revoke" -e CUBEBI_OIDC_CLIENT_ID="$IDP_CLIENT"
    -e CUBEBI_OIDC_CLIENT_SECRET -e CUBEBI_OIDC_SCOPES="openid profile"
    -e CUBEBI_OIDC_GROUPS_CLAIM=member_of -e CUBEBI_OIDC_COUNTRY_CLAIM=region -e CUBEBI_OIDC_ROLES_CLAIM=member_of
    -e CUBEBI_OIDC_ROLE_NAMES="$ROLE_NAMES" -e CUBEBI_COOKIE_PREFIX="$IDP_PREFIX")
  # platform <label> [-e KEY=value ...]: (re)starts the platform with the full settings, the CA file of the first
  # authority, and the given changes after them (a later -e of the same key wins); waits until it answers.
  platform() {
    local label="$1"; shift
    if docker inspect "$PLAT" >/dev/null 2>&1; then PLAT_LOG+="$(docker logs "$PLAT" 2>&1)"$'\n'; docker rm -fv "$PLAT" >/dev/null; fi
    APP_DB_URL="postgres://bi_app:$APP_DB_PASSWORD@db:5432/bi_app" CUBEJS_API_SECRET="$CUBE_SECRET" \
      docker run -d --name "$PLAT" --network "$NET" --network-alias platform --memory 512m -v "$CA_VOL:/ca:ro" \
      -e APP_DB_URL -e CUBEJS_API_SECRET -e CUBEBI_SESSION_KEY -e KEYCLOAK_DIRECTORY_CLIENT_SECRET -e KEYCLOAK_PLATFORM_CLIENT_SECRET \
      -e KEYCLOAK_ADMIN_URL=http://127.0.0.1:18456/auth -e PORT=8080 -e CUBE_URL=http://cube:4000 -e CUBEBI_PUBLIC_URL="$APP_URL" -e KEYCLOAK_PUBLIC_URL="$APP_URL/auth" \
      -e KEYCLOAK_URL=http://keycloak:8080/auth "${IDP_ENV[@]}" -e CUBEBI_OIDC_CA_FILE=/ca/local.pem "$@" "$IMG_PLAT" >/dev/null ||
      die "could not start $PLAT ($label)"
    local t0=$SECONDS
    until docker exec "$PLAT" wget -qO- http://127.0.0.1:8080/api/health >/dev/null 2>&1; do
      if [ "$(docker inspect -f '{{.State.Running}}' "$PLAT" 2>/dev/null)" != true ] || [ $((SECONDS - t0)) -ge 60 ]; then
        docker logs "$PLAT" 2>&1 | tail -n 3 | sed 's/^/    | /'; die "$PLAT did not start ($label)"
      fi
      sleep 1
    done
    echo "  ....  $PLAT started: $label"
  }

  echo "== Build the images from this tree (Keycloak, cubebi-db-setup, the platform)"
  docker build -q -t "$IMG_SETUP" db/setup >/dev/null || die "the build of $IMG_SETUP failed"
  docker build -q --target server -t "$IMG_KC" keycloak >/dev/null || die "the build of $IMG_KC failed"
  docker build -q -t "$IMG_PLAT" -f platform/Dockerfile . >/dev/null || die "the build of $IMG_PLAT failed"
  docker image inspect "$NODE_IMAGE" >/dev/null 2>&1 || docker pull -q "$NODE_IMAGE" >/dev/null || die "could not pull $NODE_IMAGE"
  docker image inspect "$CADDY_IMAGE" >/dev/null 2>&1 || docker pull -q "$CADDY_IMAGE" >/dev/null || die "could not pull $CADDY_IMAGE"
  docker network create --internal --subnet "$SUBNET" "$NET" >/dev/null || die "could not create $NET"
  docker volume create "$CA_VOL" >/dev/null && docker volume create "$STATE_VOL" >/dev/null &&
    docker volume create "$CADDY_VOL" >/dev/null || die "could not create the volumes"
  OIDC_ERR="$(mktemp "${TMPDIR:-/tmp}/$PFX-oidc-stderr.XXXXXX")" || die "could not create a temporary file in ${TMPDIR:-/tmp}"

  echo "== Throwaway Postgres, Keycloak's database, bi_app and its migrations"
  docker run -d --name "$DB" --network "$NET" --network-alias db --memory 512m -e POSTGRES_USER=cubebi_admin \
    -e POSTGRES_PASSWORD -e POSTGRES_DB=postgres "$PG_IMAGE" >/dev/null || die "could not start $DB"
  for _ in $(seq 1 60); do docker exec "$DB" pg_isready -q -h 127.0.0.1 -U cubebi_admin 2>/dev/null && break; sleep 1; done
  docker exec "$DB" pg_isready -q -h 127.0.0.1 -U cubebi_admin || die "$DB did not become ready"
  make_bi_app
  OUT="$(PGPASSWORD="$POSTGRES_PASSWORD" docker run --rm --name "$SETUP" --network "$NET" --memory 256m --tmpfs /var/lib/postgresql/data \
    -e PGHOST=db -e PGUSER=cubebi_admin -e PGDATABASE=postgres -e PGPASSWORD -e KEYCLOAK_DB_PASSWORD -e APP_DB_PASSWORD "$IMG_SETUP" 2>&1)" ||
    { show "$OUT"; die "cubebi-db-setup failed"; }
  ALL_OUTPUT+="$OUT"$'\n'
  OUT="$(APP_DB_URL="postgres://bi_app:$APP_DB_PASSWORD@db:5432/bi_app" docker run --rm --name "$PFX-migrate" --network "$NET" \
    -e APP_DB_URL "$IMG_PLAT" node dist/migrate-main.js 2>&1)" || { show "$OUT"; die "the migrations failed"; }
  ALL_OUTPUT+="$OUT"$'\n'
  # The newest migration of this tree, by name (G1 pass 1 B1 of plan 1.4 package 8: a new migration changes this line).
  check "the migrations of this tree applied (bi_app at 0032, sessions with its issuer column, not null, and its view_as column, nullable)" \
    "$(sessions_sql "select max(version) from schema_migrations") $(sessions_sql "select attnotnull from pg_attribute where attrelid = 'public.sessions'::regclass and attname = 'issuer'") $(sessions_sql "select attnotnull from pg_attribute where attrelid = 'public.sessions'::regclass and attname = 'view_as' and not attisdropped")" "0032 t f"

  KC_DB_PASSWORD="$KEYCLOAK_DB_PASSWORD" KC_BOOTSTRAP_ADMIN_PASSWORD="$KEYCLOAK_BOOTSTRAP_ADMIN_PASSWORD" \
    docker run -d --name "$KC" --network "$NET" --network-alias keycloak --memory 1536m --cpus 2 \
    -e KC_DB_URL=jdbc:postgresql://db:5432/keycloak -e KC_DB_USERNAME=keycloak -e KC_DB_PASSWORD \
    -e KC_HTTP_ENABLED=true -e KC_HOSTNAME="$IDP_PUBLIC" -e KC_HOSTNAME_BACKCHANNEL_DYNAMIC=true \
    -e KC_BOOTSTRAP_ADMIN_USERNAME="$BOOT_USER" -e KC_BOOTSTRAP_ADMIN_PASSWORD \
    -e JAVA_OPTS_KC_HEAP="$KC_HEAP" "$IMG_KC" >/dev/null || die "could not start $KC"

  echo "== The https back channel (Caddy, pinned in proxy/Dockerfile; authorities made at its start) and the stub Cube"
  # The first Caddy makes the two authorities and the certificate of idp-backchannel in its data volume; a second one,
  # started once they exist, answers as idp-other-name with that same certificate (the configured authority's, for
  # another host name) and forwards to Keycloak like the first, so only the client's host-name check can refuse it.
  CADDYFILE="{
	admin off
	pki {
		ca other {
			name \"made-up other authority\"
		}
	}
}
https://idp-backchannel {
	tls internal
	log {
		output stderr
		format json
	}
	redir /redirect/* $IDP_OIDC/token 307
	reverse_proxy keycloak:8080
}
https://idp-otherca {
	tls {
		issuer internal {
			ca other
		}
	}
	respond \"made-up\" 200
}"
  CADDYFILE="$CADDYFILE" docker run -d --name "$TLS" --network "$NET" --network-alias idp-backchannel \
    --network-alias idp-otherca --memory 256m -v "$CADDY_VOL:/data" -e CADDYFILE "$CADDY_IMAGE" \
    sh -c 'printf "%s\n" "$CADDYFILE" >/etc/caddy/Caddyfile && exec caddy run --config /etc/caddy/Caddyfile --adapter caddyfile' \
    >/dev/null || die "could not start $TLS"
  STUB_SRC="$(cat tests/realm/idp-stub.mjs)" docker run -d --name "$STUB" --network "$NET" --network-alias cube \
    --network-alias idp-hang --memory 128m -e STUB_SRC "$NODE_IMAGE" sh -c 'exec node --input-type=module -e "$STUB_SRC"' \
    >/dev/null || die "could not start $STUB"
  ok=no
  for _ in $(seq 1 60); do
    if docker exec "$TLS" sh -c 'test -s /data/caddy/pki/authorities/local/root.crt && test -s /data/caddy/pki/authorities/other/root.crt && ls /data/caddy/certificates/local/idp-backchannel/idp-backchannel.crt' >/dev/null 2>&1; then ok=yes; break; fi
    sleep 1
  done
  [ "$ok" = yes ] || die "$TLS made no certificates"
  CERT_DIR=/certs/caddy/certificates/local/idp-backchannel
  CADDYFILE2="{
	admin off
	auto_https disable_redirects
}
https://idp-other-name {
	tls $CERT_DIR/idp-backchannel.crt $CERT_DIR/idp-backchannel.key
	log {
		output stderr
		format json
	}
	reverse_proxy keycloak:8080
}"
  CADDYFILE="$CADDYFILE2" docker run -d --name "$TLS2" --network "$NET" --network-alias idp-other-name --memory 256m \
    -v "$CADDY_VOL:/certs:ro" -e XDG_DATA_HOME=/tmp/caddy-data -e XDG_CONFIG_HOME=/tmp/caddy-config -e CADDYFILE "$CADDY_IMAGE" \
    sh -c 'printf "%s\n" "$CADDYFILE" >/etc/caddy/Caddyfile && exec caddy run --config /etc/caddy/Caddyfile --adapter caddyfile' \
    >/dev/null || die "could not start $TLS2"
  # The two roots (certificates, never a key) to the volume the platform mounts read-only.
  for a in local other; do
    docker exec "$TLS" cat "/data/caddy/pki/authorities/$a/root.crt" |
      docker run -i --rm --name "$PFX-ca-copy" --network none -v "$CA_VOL:/ca" "$NODE_IMAGE" sh -c "cat >/ca/$a.pem && chmod 644 /ca/$a.pem" ||
      die "could not copy the $a authority"
  done
  check "the volume holds the two authorities' certificates and no key" \
    "$(docker run --rm --name "$PFX-ca-copy" --network none -v "$CA_VOL:/ca:ro" "$NODE_IMAGE" sh -c 'ls /ca | paste -sd, -; grep -c "BEGIN CERTIFICATE" /ca/local.pem /ca/other.pem | cut -d: -f2 | paste -sd, -; grep -l "PRIVATE KEY" /ca/* | wc -l')" \
    "$(printf 'local.pem,other.pem\n1,1\n0')"

  t0=$SECONDS
  until docker exec "$KC" bash -c "$HEALTH" 2>/dev/null; do
    [ $((SECONDS - t0)) -lt 240 ] || die "$KC did not become ready within 240 s"
    sleep 2
  done
  echo "  ....  $KC ready after $((SECONDS - t0)) s"

  echo "== The second provider's realm $IDP_REALM (through the admin API, by the driver)"
  USERS='[{"username":"apitest-idp-viewer","groups":["/idp-role-viewer","/finance"],"region":"Germany"},
    {"username":"apitest-idp-explorer","groups":["/idp-role-explorer"],"region":"France"},
    {"username":"apitest-idp-developer","groups":["/idp-role-developer"]},
    {"username":"apitest-idp-admin","groups":["/idp-role-admin","/idp-role-viewer"]},
    {"username":"apitest-idp-norole","groups":["/finance"],"region":"Spain"},
    {"username":"apitest-idp-nogroup","groups":[],"region":"Italy"},
    {"username":"apitest-idp-case","groups":["/IDP-Role-Admin"]}]'
  drive "$(printf '{"action":"setup","map":%s,"adminUser":"%s","realm":"%s","clientId":"%s","redirectUri":"%s/api/auth/callback","groups":["idp-role-viewer","idp-role-explorer","idp-role-developer","idp-role-admin","IDP-Role-Admin","finance"],"users":%s,"groupsClaim":"member_of","countryClaim":"region"}' \
    "$MAP" "$BOOT_USER" "$IDP_REALM" "$IDP_CLIENT" "$APP_URL" "$(printf '%s' "$USERS" | tr -d '\n')")"
  check "the realm, its user profile (200), six groups, the client and seven users are created (201 each)" \
    "$(printf '%s' "$R_OUT" | field setup.realm) $(printf '%s' "$R_OUT" | field setup.profile) $(printf '%s' "$R_OUT" | field setup.groups) $(printf '%s' "$R_OUT" | field setup.client) $(printf '%s' "$R_OUT" | field setup.users)" \
    "201 200 [201,201,201,201,201,201] 201 [201,201,201,201,201,201,201]"
  check "  ... the users hold their groups and regions as set" \
    "$(printf '%s' "$R_OUT" | field setup.readBack.apitest-idp-viewer) $(printf '%s' "$R_OUT" | field setup.readBack.apitest-idp-case) $(printf '%s' "$R_OUT" | field setup.readBack.apitest-idp-nogroup)" \
    '{"groups":["/finance","/idp-role-viewer"],"region":"Germany"} {"groups":["/IDP-Role-Admin"],"region":null} {"groups":[],"region":"Italy"}'

  echo "Case IDP1: sign-in, the token for Cube, a session check, sign-out and sign-out everywhere with the second provider"
  platform "the second provider's settings, its authority's file"
  check "the platform's log says nothing about its configuration (it started)" "$(plat_log | grep -c 'Configuration error' || true)" 0
  T0="$(tls_count "/auth/realms/$IDP_REALM/protocol/openid-connect/revoke")"
  S='['
  for u in viewer explorer developer admin norole nogroup case; do
    S+="{\"do\":\"signin\",\"jar\":\"$u\",\"user\":\"apitest-idp-$u\"},{\"do\":\"me\",\"jar\":\"$u\"},{\"do\":\"cube\",\"jar\":\"$u\"},"
  done
  S+='{"do":"default-prefix","jar":"viewer"},{"do":"rename","user":"apitest-idp-viewer","firstName":"Checked"},'
  S+='{"do":"wait-check","jar":"viewer","from":"Apitest apitest-idp-viewer","limitMs":150000},{"do":"cube","jar":"viewer"},'
  S+='{"do":"logout","jar":"viewer"},{"do":"me","jar":"viewer"},'
  S+='{"do":"signin","jar":"explorer2","user":"apitest-idp-explorer"},{"do":"logout-everywhere","jar":"explorer"},'
  S+='{"do":"me","jar":"explorer"},{"do":"me","jar":"explorer2"}]'
  steps "$S"
  # Each user: steps 3i (signin), 3i+1 (me), 3i+2 (cube).
  i=0
  for spec in "viewer|viewer|finance,idp-role-viewer|Germany" "explorer|explorer|idp-role-explorer|France" \
      "developer|developer|idp-role-developer|-" "admin|admin|idp-role-admin,idp-role-viewer|-" "norole|viewer|finance|Spain" \
      "nogroup|viewer||Italy" "case|viewer|IDP-Role-Admin|-"; do
    IFS='|' read -r u role groups country <<<"$spec"
    s=$((3 * i)); m=$((s + 1)); c=$((s + 2)); i=$((i + 1))
    want_groups="[$(printf '%s' "$groups" | sed 's/[^,][^,]*/"&"/g')]"
    want_attrs="{}"; [ "$country" = - ] || want_attrs="{\"country\":\"$country\"}"
    check "apitest-idp-$u signs in (one login): back on the app with a session; the sign-in and session cookies are idpproof_, no other" \
      "$(step $s final) $(step $s session) $(step $s logins) $(step $s platformCookies | python3 -I -c 'import json,re,sys
n = json.load(sys.stdin)
ok = n and all(x.startswith("idpproof_") for x in n) and any(re.fullmatch("idpproof_signin_[0-9a-f]{8}", x) for x in n) and "idpproof_session" in n
print("idpproof-only" if ok else "other:" + ",".join(n))')" \
      "#/dashboards true 1 idpproof-only"
    check "  ... /api/me: role $role, the groups read through member_of" "$(step $m status) $(step $m role) $(step $m groups)" "200 $role $want_groups"
    check "  ... the token the stub Cube upstream got verifies with the made-up secret (HS256, 300 s) and carries exactly sub, cubeCloud, cubebi, iat, exp" \
      "$(step $c status) $(step $c forwarded) $(step $c tokens.0.verified) $(step $c tokens.0.alg) $(step $c tokens.0.lifetime) $(step $c tokens.0.keys)" \
      '200 1 true HS256 300 ["cubeCloud","cubebi","exp","iat","sub"]'
    check "  ... its sub is the person's, groups and country through the other claim names, the role mapped from the group name" \
      "$( [ "$(step $c tokens.0.payload.sub)" = "$(step $m sub)" ] && echo same-sub) $(step $c tokens.0.payload.cubeCloud) $(step $c tokens.0.payload.cubebi)" \
      "same-sub {\"groups\":$want_groups,\"userAttributes\":$want_attrs} {\"role\":\"$role\"}"
  done
  NOGROUP_SUB="$(step 16 sub)"
  check "the person in no group: the groups claim missing is written once, at sign-in, with the subject only" \
    "$(count_in "$(plat_log)" "cube identity: groups claim missing, no groups (subject $NOGROUP_SUB)")" 1
  check "the session cookie's value under the default name cubebi_session is no session (401)" "$(step 21 held) $(step 21 status)" "true 401"
  check "after a session check (waited for on the name the check stores, not a sleep), /api/me shows the new name" \
    "$(step 22 status) $(step 23 status) $(step 23 displayName)" "204 200 Checked apitest-idp-viewer"
  echo "    (the check came $(step 23 afterMs) ms after the rename)"
  check "  ... and the token for Cube still carries the same groups, country and role" \
    "$(step 24 tokens.0.verified) $(step 24 tokens.0.payload.cubeCloud) $(step 24 tokens.0.payload.cubebi)" \
    'true {"groups":["finance","idp-role-viewer"],"userAttributes":{"country":"Germany"}} {"role":"viewer"}'
  check "  ... the platform logged the check by its outcome" "$( [ "$(count_in "$(plat_log)" 'session check ok')" -ge 1 ] && echo yes)" yes
  check "sign-out: 200, the session cookie removed and the marker set, both idpproof_; then 401" \
    "$(step 25 status) $(step 25 cookies) $(step 26 status)" '200 ["idpproof_session","idpproof_signed_out"] 401'
  check "sign-out everywhere ends both of explorer's browsers (200, then 401 for each)" \
    "$(step 27 final) $(step 28 status) $(step 29 status) $(step 30 status)" "#/dashboards 200 401 401"
  check "every refresh token was revoked at the provider's revocation address through the back channel (three: one sign-out, two everywhere)" \
    "$(count_in "$(plat_log)" 'sign-out revocation ok') $(( $(tls_count "/auth/realms/$IDP_REALM/protocol/openid-connect/revoke") - T0 ))" "3 3"
  check "every session row carries the configured issuer" \
    "$(sessions_sql "select count(*) filter (where issuer = '$IDP_ISSUER') || '/' || count(*) from public.sessions")" \
    "$(sessions_sql "select count(*) || '/' || count(*) from public.sessions")"
  check "no cookie with the default prefix was ever set" "$(printf '%s' "$R_OUT" | grep -c 'cubebi_signin_\|cubebi_signed_out\|"cubebi_session"' || true)" 0

  echo "Case IDP2: the country claim set to - (the provider carries none)"
  platform "country claim -" -e CUBEBI_OIDC_COUNTRY_CLAIM=-
  steps '[{"do":"forget","jar":"viewer"},{"do":"signin","jar":"viewer","user":"apitest-idp-viewer"},{"do":"cube","jar":"viewer"},
    {"do":"signin","jar":"keep","user":"apitest-idp-norole"},{"do":"me","jar":"keep"}]'
  check "the same person signs in again; the token for Cube carries no country, the same groups and role" \
    "$(step 1 final) $(step 2 tokens.0.verified) $(step 2 tokens.0.payload.cubeCloud) $(step 2 tokens.0.payload.cubebi)" \
    '#/dashboards true {"groups":["finance","idp-role-viewer"],"userAttributes":{}} {"role":"viewer"}'
  check "a session kept for the next case (apitest-idp-norole, under the configured issuer)" "$(step 3 session) $(step 4 status)" "true 200"

  echo "Case IDP3: the platform restarted with another issuer value: the kept session and a new sign-in"
  OTHER_ISSUER="$IDP_PUBLIC/realms/$IDP_REALM-other"
  platform "another issuer" -e CUBEBI_OIDC_ISSUER="$OTHER_ISSUER"
  R0="$(tls_count "/auth/realms/$IDP_REALM/protocol/openid-connect/revoke")"
  K0="$(tls_count "/auth/realms/$IDP_REALM/protocol/openid-connect/token")"
  N0="$(sessions_sql "select count(*) from public.sessions where issuer = '$IDP_ISSUER' and username = 'apitest-idp-norole'")"
  steps '[{"do":"me","jar":"keep"},{"do":"logout","jar":"keep"},{"do":"logout-everywhere","jar":"keep"},
    {"do":"signin","jar":"fresh","user":"apitest-idp-explorer"}]'
  check "a session made under the first issuer is not loaded under the other: /api/me, sign-out and sign-out everywhere answer 401" \
    "$(step 0 status) $(step 1 status) $(step 2 status)" "401 401 401"
  check "  ... no call reached the revocation address, and the rows are still there under their own issuer" \
    "$(( $(tls_count "/auth/realms/$IDP_REALM/protocol/openid-connect/revoke") - R0 )) $([ "$N0" -ge 1 ] 2>/dev/null && echo "$N0") $(sessions_sql "select count(*) from public.sessions where issuer = '$IDP_ISSUER' and username = 'apitest-idp-norole'")" "0 $N0 $N0"
  check "a callback from the provider is refused on its iss parameter, before the code is redeemed (no token request), nothing signed" \
    "$(step 3 final) $(step 3 session) $(( $(tls_count "/auth/realms/$IDP_REALM/protocol/openid-connect/token") - K0 )) $(count_in "$(plat_log)" 'sign-in failed: failed (oauth_invalid_response)')" \
    "#/sign-in?error=failed false 0 1"

  # transport <label> <expected log code> [-e ...]: the platform restarted with that change; one sign-in must fail
  # closed, classified in the log by that code, with no session row and no token for Cube.
  transport() {
    local label="$1" code="$2"; shift 2
    platform "$label" "$@"
    local rows0 stub0 log0
    rows0="$(sessions_sql "select count(*) from public.sessions")"; stub0="$(stub_count)"; log0="$(count_in "$(plat_log)" "sign-in failed: failed ($code)")"
    steps '[{"do":"forget","jar":"t"},{"do":"signin","jar":"t","user":"apitest-idp-developer"},{"do":"cube","jar":"t"}]'
    check "$label: sign-in fails closed, classified ($code), nothing signed, no session row" \
      "$(step 1 final) $(step 1 session) $(( $(count_in "$(plat_log)" "sign-in failed: failed ($code)") - log0 )) $(step 2 status) $(sessions_sql "select count(*) from public.sessions") $(stub_count)" \
      "#/sign-in?error=failed false 1 401 $rows0 $stub0"
  }
  echo "Case IDP4: the back channel's transport (D-1.4-u)"
  transport "without the certificate file (Node's own trust)" tls_untrusted -e CUBEBI_OIDC_CA_FILE=
  transport "with another authority's file" tls_untrusted -e CUBEBI_OIDC_CA_FILE=/ca/other.pem
  transport "a certificate of the configured authority for another host name" tls_host_name \
    -e CUBEBI_OIDC_TOKEN_URL="https://idp-other-name/auth/realms/$IDP_REALM/protocol/openid-connect/token"
  transport "a back channel that does not answer" timeout -e CUBEBI_OIDC_TOKEN_URL=https://idp-hang:8443/token
  check "  ... cut at the 5-second limit (the callback took 5 to 7 s)" \
    "$(ms="$(step 1 callbackMs)"; [ "$ms" -ge 5000 ] 2>/dev/null && [ "$ms" -lt 7000 ] && echo in-limit || echo "out: $ms")" in-limit
  K0="$(tls_count "/auth/realms/$IDP_REALM/protocol/openid-connect/token")"
  D0="$(tls_count "/redirect/token")"
  transport "a 3xx from the token address" oauth_response_is_not_conform -e CUBEBI_OIDC_TOKEN_URL=https://idp-backchannel/redirect/token
  check "  ... the redirect was answered once and not followed (no request reached the address it named)" \
    "$(( $(tls_count "/redirect/token") - D0 )) $(( $(tls_count "/auth/realms/$IDP_REALM/protocol/openid-connect/token") - K0 ))" "1 0"

  echo "Case IDP5: no secret in any output"
  PLAT_LOG="$(plat_log)"
  check "no secret in the platform's log (every run), Caddy's, Keycloak's or Postgres's, or the driver's output" \
    "$(leaks "$PLAT_LOG")/$(leaks "$(docker logs "$TLS" 2>&1)")/$(leaks "$(docker logs "$KC" 2>&1)")/$(leaks "$(docker logs "$DB" 2>&1)")/$(leaks "$ALL_OUTPUT")" "0/0/0/0/0"
  check "the platform's log holds only lines of its allow-list or its start line (no URL, token or code)" \
    "$(printf '%s\n' "$PLAT_LOG" | grep -v '^$' | grep -cvE '^(cubebi-platform listening on 8080|session check (ok|ended: [a-z_]+|failed: [a-z_]+)|sign-out revocation (ok|failed: [a-z_]+)|sign-in (failed: [a-z]+( \([a-z_]+\))?|retried: auth_time)|cube identity: groups claim (missing|malformed), no groups \(subject [A-Za-z0-9_-]+\))$' || true)" 0

  echo
  echo "test-realm --idp: $passes check(s) passed, $failures failed, in $((SECONDS - IDP_T0)) s."
  [ "$failures" -eq 0 ] || exit 1
  exit 0
fi

echo "== Build the images from this tree"
docker build -q -t "$IMG_SETUP" db/setup >/dev/null || die "the build of $IMG_SETUP failed"
docker build -q --target server -t "$IMG_KC" keycloak >/dev/null || die "the build of $IMG_KC failed"
# This fixture exercises historical migrations and deliberately installs its own 0007.
# The normal copy tests exercise the full directory migration.
{ cat keycloak/Dockerfile; printf '\nUSER 0\nRUN rm /opt/cubebi/realm/0007_directory_client.sh && sed -i "/^# directory client: begin/,/^# directory client: end/d" /opt/cubebi/realm/driver.sh\nUSER 1000\n'; } | docker build -q --target realm -t "$IMG_REALM" -f - keycloak >/dev/null || die "the build of $IMG_REALM failed"
# The pinned Node image for tests/realm/oidc-flow.mjs is pulled here, before any case, so no `docker run` of it pulls
# (G1 review of package 2, pass 3, B1: on a machine without it, the first run's pull messages blanked case D's checks).
# Only when it is not here yet (G1 review of package 2, pass 4, note 1: a pull asks the registry even then).
docker image inspect "$NODE_IMAGE" >/dev/null 2>&1 || docker pull -q "$NODE_IMAGE" >/dev/null || die "could not pull $NODE_IMAGE"
# derived <tag> <base image> <path in the image> <content>: a throwaway image FROM <base> with one file written (mode
# 644, or 755 for a kcadm.sh); the content is handed over as a build argument, so no file is written on the host.
derived() {
  local mode=644; case "$3" in */kcadm.sh) mode=755 ;; esac
  printf 'FROM %s\nUSER 0\nARG CONTENT\nRUN if [ "%s" = /opt/keycloak/bin/kcadm.sh ]; then mv /opt/keycloak/bin/kcadm.sh /opt/keycloak/bin/kcadm-real.sh; fi && printf "%%s\\n" "$CONTENT" >"%s" && chmod %s "%s"\nUSER 1000\n' \
    "$2" "$3" "$3" "$mode" "$3" | CONTENT="$4" docker build -q --build-arg CONTENT -t "$1" - >/dev/null || die "the build of $1 failed"
}
R=/opt/cubebi/realm
# 0 (plan 1.3, D-1.3-l): the realm image without 0004, the control of 0004's case. It keeps 0005 (plan 1.4 package 2),
# which the driver's step 6 needs: the group all-countries.
printf 'FROM %s\nUSER 0\nRUN rm %s/0004_no_offline_access.sh && test ! -e %s/0004_no_offline_access.sh\nUSER 1000\n' \
  "$IMG_REALM" "$R" "$R" | docker build -q -t "$IMG_PRE4" - >/dev/null || die "the build of $IMG_PRE4 failed"
# AE (plan 1.7 package 3): the realm image without 0006, so that 0006 can be applied to an existing realm made by 0001 to
# 0005, and refused there.
printf 'FROM %s\nUSER 0\nRUN rm %s/0006_admin_events.sh && test ! -e %s/0006_admin_events.sh\nUSER 1000\n' \
  "$IMG_REALM" "$R" "$R" | docker build -q -t "$IMG_PRE6" - >/dev/null || die "the build of $IMG_PRE6 failed"
# E: 0001 edited after it was applied (one value changed).
printf 'FROM %s\nUSER 0\nRUN sed -i "s/\\"displayName\\": \\"CubeBI\\"/\\"displayName\\": \\"CubeBI edited\\"/" %s/0001_realm.json && grep -q "CubeBI edited" %s/0001_realm.json\nUSER 1000\n' \
  "$IMG_REALM" "$R" "$R" | docker build -q -t "$IMG_EDITED" - >/dev/null || die "the build of $IMG_EDITED failed"
# G and J: a kcadm.sh that fails on every call whose arguments hold KCADM_FAIL_ON (with KCADM_FAIL_FROM=n, only from the
# n-th such call on, counted in a file on the run's tmpfs), and hands everything else to the real one.
derived "$IMG_FAIL" "$IMG_REALM" /opt/keycloak/bin/kcadm.sh '#!/bin/bash
if [ -n "${KCADM_FAIL_ON:-}" ] && [[ " $* " == *"$KCADM_FAIL_ON"* ]]; then
  n=1
  if [ -n "${KCADM_FAIL_FROM:-}" ]; then n=$(( $(cat /run/cubebi-kcadm/fail-count 2>/dev/null || echo 0) + 1 )); echo "$n" >/run/cubebi-kcadm/fail-count; fi
  if [ "$n" -ge "${KCADM_FAIL_FROM:-1}" ]; then echo "made-up failure of kcadm.sh" >&2; exit 1; fi
fi
exec /opt/keycloak/bin/kcadm-real.sh "$@"'
# F: a no-op script 0008 (applied first), then an image that also has a never-applied 0007. (The test scripts are
# numbered above this tree's own, 0001 to 0006; a made-up 0006 beside the real one would make the image exit 2.)
NOOP='# realm: cubebi
kc get realms/cubebi --fields realm >/dev/null'
derived "$IMG_HIGH" "$IMG_REALM" "$R/0008_test_noop.sh" "$NOOP"
derived "$PFX-realm-low-step:local" "$IMG_HIGH" "$R/0007_test_noop.sh" "$NOOP"
docker tag "$PFX-realm-low-step:local" "$IMG_LOW" && docker image rm "$PFX-realm-low-step:local" >/dev/null
# H (review pass 2 S6): realm-level updates carrying an attributes map, through realm_update, of cubebi and of master.
derived "$PFX-realm-s6-step:local" "$IMG_REALM" "$R/0007_test_attributes.sh" '# realm: cubebi
printf "%s" "{\"attributes\":{\"cubebiTestAttribute\":\"set by 0007\"},\"displayName\":\"CubeBI\"}" | realm_update "$REALM" >/dev/null'
derived "$IMG_S6" "$PFX-realm-s6-step:local" "$R/0008_test_master_attributes.sh" '# realm: master
printf "%s" "{\"attributes\":{\"frontendUrl\":\"http://wrong.example/auth\"}}" | realm_update "$REALM" >/dev/null'
docker image rm "$PFX-realm-s6-step:local" >/dev/null
# J: a script that replaces realm cubebi's attributes with a plain update (what realm_update exists to prevent).
derived "$IMG_REPLACE" "$IMG_REALM" "$R/0007_test_replace.sh" '# realm: cubebi
printf "%s" "{\"attributes\":{\"cubebiTestAttribute\":\"replaced\"}}" | kc_in update "realms/$REALM" -f - >/dev/null'
# Revision 11 S4: a script above this tree's numbers fails if any driver secret reaches its environment.
derived "$IMG_SECRET_ENV" "$IMG_REALM" "$R/0009_test_secret_environment.sh" '# realm: cubebi
for v in KEYCLOAK_ADMIN_PASSWORD KEYCLOAK_BOOTSTRAP_ADMIN_PASSWORD KEYCLOAK_DIRECTORY_CLIENT_SECRET KEYCLOAK_PLATFORM_CLIENT_SECRET CUBEBI_FIRST_ADMIN_PASSWORD; do
  [ -z "${!v:-}" ] || die "$v reached a versioned realm script"
done'
docker network create --internal --subnet "$SUBNET" "$NET" >/dev/null || die "could not create $NET"

# Postgres logs as cubebi-db does (the image's defaults: no statement is logged, and no parameter of a failed one).
# Keycloak keeps the client secret in its database in plain text, so with log_statement=all Postgres's log would hold
# it (seen while building this test): statement logging stays off on cubebi-db (ADR 0023).
echo "== Throwaway Postgres (logging as cubebi-db), cubebi-db-setup, Keycloak"
docker run -d --name "$DB" --network "$NET" --network-alias db --memory 512m -e POSTGRES_USER=cubebi_admin \
  -e POSTGRES_PASSWORD -e POSTGRES_DB=postgres "$PG_IMAGE" >/dev/null ||
  die "could not start $DB"
for _ in $(seq 1 60); do docker exec "$DB" pg_isready -q -h 127.0.0.1 -U cubebi_admin 2>/dev/null && break; sleep 1; done
docker exec "$DB" pg_isready -q -h 127.0.0.1 -U cubebi_admin || die "$DB did not become ready"
make_bi_app
docker exec "$DB" psql -X -U cubebi_admin -d postgres -qc "create database warehouse" >/dev/null
OUT="$(PGPASSWORD="$POSTGRES_PASSWORD" docker run --rm --name "$SETUP" --network "$NET" --memory 256m --tmpfs /var/lib/postgresql/data \
  -e PGHOST=db -e PGUSER=cubebi_admin -e PGDATABASE=postgres -e PGPASSWORD -e KEYCLOAK_DB_PASSWORD -e APP_DB_PASSWORD "$IMG_SETUP" 2>&1)" ||
  { show "$OUT"; die "cubebi-db-setup failed"; }
ALL_OUTPUT+="$OUT"$'\n'
KC_DB_PASSWORD="$KEYCLOAK_DB_PASSWORD" KC_BOOTSTRAP_ADMIN_PASSWORD="$KEYCLOAK_BOOTSTRAP_ADMIN_PASSWORD" \
  docker run -d --name "$KC" --network "$NET" --network-alias keycloak --memory 1536m --cpus 2 \
  -e KC_DB_URL=jdbc:postgresql://db:5432/keycloak -e KC_DB_USERNAME=keycloak -e KC_DB_PASSWORD \
  -e KC_HTTP_ENABLED=true -e KC_HOSTNAME="$KC_PUBLIC" -e KC_HOSTNAME_ADMIN="$KC_ADMIN" \
  -e KC_HOSTNAME_BACKCHANNEL_DYNAMIC=true -e KC_BOOTSTRAP_ADMIN_USERNAME="$BOOT_USER" -e KC_BOOTSTRAP_ADMIN_PASSWORD \
  -e JAVA_OPTS_KC_HEAP="$KC_HEAP" "$IMG_KC" >/dev/null || die "could not start $KC"
t0=$SECONDS
until docker exec "$KC" bash -c "$HEALTH" 2>/dev/null; do
  [ $((SECONDS - t0)) -lt 240 ] || die "$KC did not become ready within 240 s"
  sleep 2
done
echo "  ....  $KC ready after $((SECONDS - t0)) s"

# The driver's environment; every secret goes by name only.
REALM_ENV=(-e KEYCLOAK_URL=http://keycloak:8080/auth -e KEYCLOAK_ADMIN_URL="$KC_ADMIN" -e CUBEBI_PUBLIC_URL="$APP_URL"
  -e KEYCLOAK_ADMIN_USERNAME="$ADMIN_USER" -e KEYCLOAK_ADMIN_PASSWORD -e KEYCLOAK_BOOTSTRAP_ADMIN_USERNAME="$BOOT_USER"
  -e KEYCLOAK_BOOTSTRAP_ADMIN_PASSWORD -e KEYCLOAK_DIRECTORY_CLIENT_SECRET -e KEYCLOAK_PLATFORM_CLIENT_SECRET -e CUBEBI_FIRST_ADMIN_PASSWORD)
TMPFS=(--tmpfs /run/cubebi-kcadm:uid=1000,gid=0,mode=0700)
# run_driver [image] [extra docker run options...]: one run of the realm driver; sets OUT and RC.
run_driver() {
  local img="${1:-$IMG_REALM}"; shift || true
  RC=0
  OUT="$(docker run --rm --name "$REALM" --network "$NET" --memory 512m "${TMPFS[@]}" "$@" "${REALM_ENV[@]}" "$img" 2>&1)" || RC=$?
  ALL_OUTPUT+="$OUT"$'\n'
}
# kcq <kcadm arguments...>: kcadm.sh inside Keycloak's container as the administrator, signed in on the fly
# (--no-config: no file), the password passed by name; stdin is passed on (for -f -).
kcq() {
  KC_CLI_PASSWORD="$KEYCLOAK_ADMIN_PASSWORD" docker exec -i -e KC_CLI_PASSWORD "$KC" /opt/keycloak/bin/kcadm.sh "$@" \
    --no-config --server http://localhost:8080/auth --realm master --user "$ADMIN_USER" 2>/dev/null
}
# STATE_PY: reads the parts of the state as JSON documents separated by lines "----" on stdin and prints the SHA-256 of
# the whole. Lists are sorted (Keycloak does not always list in the same order). With "noids", every id, containerId
# and parentId, the generated keys and the client secret's creation time are left out, so a realm created again
# compares equal to the first one.
STATE_PY='
import hashlib, json, sys
noids = sys.argv[1] == "noids"
parts = [json.loads(p) for p in sys.stdin.read().split("\n----\n")]
if len(parts) != 5 or any(p is None for p in parts):
    sys.exit(1)
def norm(x):
    if isinstance(x, dict):
        out = {}
        for k, v in x.items():
            if noids and k == "cubebi_first_admin":
                out[k] = "present (generated time and user id omitted)"
                continue
            if noids and k in ("id", "containerId", "parentId", "_id", "client.secret.creation.time"):
                continue
            if noids and k == "components" and isinstance(v, dict):
                v = {t: c for t, c in v.items() if t != "org.keycloak.keys.KeyProvider"}
            out[k] = norm(v)
        return out
    if isinstance(x, list):
        items = [norm(i) for i in x]
        return sorted(items, key=lambda i: json.dumps(i, sort_keys=True))
    return x
print(hashlib.sha256(json.dumps([norm(p) for p in parts], sort_keys=True).encode()).hexdigest())
'
# state <ids|noids>: a hash over realm cubebi's export (clients, groups and roles; Keycloak masks the client secret),
# its top-level settings and records, its user profile, master's attributes and the client secret's own hash. When any
# part could not be read (a failed or empty read, or one that is not JSON) it prints "unreadable: <part> <random>" and
# returns 1, so two unreadable states never compare equal (note 7 of the G1 review of package 2).
state() {
  local cid sec part out="" what
  unreadable() { echo "unreadable: $1 $(rand 8)"; return 1; }
  cid="$(kcq get clients -r cubebi -q clientId=bi-platform --fields id --format csv --noquotes </dev/null)" && [ -n "$cid" ] ||
    { unreadable "the id of bi-platform"; return 1; }
  sec="$(kcq get "clients/$cid/client-secret" -r cubebi </dev/null)" && [ -n "$sec" ] ||
    { unreadable "the client secret"; return 1; }
  sec="$(printf '%s' "$sec" | sha256sum | cut -c1-64)"
  for what in export realm profile master; do
    case "$what" in
      export) part="$(kcq create realms/cubebi/partial-export -q exportClients=true -q exportGroupsAndRoles=true -o </dev/null)" ;;
      realm) part="$(kcq get realms/cubebi </dev/null)" ;;
      profile) part="$(kcq get users/profile -r cubebi </dev/null)" ;;
      master) part="$(kcq get realms/master --fields attributes </dev/null)" ;;
    esac || { unreadable "$what"; return 1; }
    [ -n "$part" ] || { unreadable "$what"; return 1; }
    out+="$part"$'\n----\n'
  done
  out+="\"$sec\""
  printf '%s\n' "$out" | python3 -I -c "$STATE_PY" "$1" 2>/dev/null || { unreadable "a part that is not JSON"; return 1; }
}
# records: realm cubebi's and master's records, "realm NNNN value" per line. A realm that cannot be read (a failed
# kcadm.sh run, or output that is not JSON) prints "UNREADABLE <realm>" and returns 1, so a check never takes a failed
# read for "no record" (G1 review of package 2, pass 4, note 2); rec_count and realm_count below say "unreadable".
records() {
  local r doc
  for r in cubebi master; do
    doc="$(kcq get "realms/$r" </dev/null)" && [ -n "$doc" ] || { echo "UNREADABLE $r"; return 1; }
    printf '%s' "$doc" | python3 -I -c '
import json, sys
a = json.load(sys.stdin).get("attributes") or {}
for k in sorted(a):
    if k.startswith("cubebi_script_"):
        print(sys.argv[1], k[len("cubebi_script_"):], a[k])' "$r" 2>/dev/null || { echo "UNREADABLE $r"; return 1; }
  done
}
# rec_count <extended regular expression>: how many records match, or "unreadable" when a realm could not be read.
rec_count() { local r; r="$(records)" || { echo unreadable; return 0; }; printf '%s\n' "$r" | grep -cE "$1" || true; }
# realm_count <realm>: 1 when the realm exists, 0 when not, "unreadable" when the list of realms could not be read.
realm_count() {
  local out
  out="$(kcq get realms --fields realm --format csv --noquotes </dev/null)" || { echo unreadable; return 0; }
  printf '%s\n' "$out" | grep -cx -- "$1" || true
}
# drop_attribute <realm> <key>: removes one attribute (a plain update with the whole map minus that key).
drop_attribute() {
  kcq get "realms/$1" </dev/null | python3 -I -c '
import json, sys
a = json.load(sys.stdin).get("attributes") or {}
a.pop(sys.argv[1], None)
print(json.dumps({"attributes": a}))' "$2" | kcq update "realms/$1" -f - >/dev/null
}
# First-administrator proof helpers. Credentials are read as metadata only (id, type and creation time), never a value.
first_admin_id() { kcq get users -r cubebi -q username=owner -q exact=true --fields id --format csv --noquotes </dev/null; }
first_admin_marker() { kcq get realms/cubebi --fields 'attributes(cubebi_first_admin)' --format csv --noquotes </dev/null; }
first_admin_roles() { kcq get "users/$(first_admin_id)/role-mappings/realm" -r cubebi --fields name --format csv --noquotes </dev/null | LC_ALL=C sort | paste -sd, -; }
first_admin_account_state() {
  local id out
  id="$(first_admin_id)"; [ -n "$id" ] || { echo "unreadable $(rand 8)"; return 1; }
  out="$(kcq get "users/$id" -r cubebi </dev/null)" || return 1
  out+=$'\n----\n'"$(kcq get "users/$id/credentials" -r cubebi </dev/null)" || return 1
  printf '%s' "$out" | python3 -I -c '
import hashlib,json,sys
parts=[json.loads(p) for p in sys.stdin.read().split("\n----\n")]
print(hashlib.sha256(json.dumps(parts,sort_keys=True).encode()).hexdigest())' 2>/dev/null
}
first_admin_summary() {
  local id
  id="$(first_admin_id)"; [ -n "$id" ] || { echo missing; return; }
  kcq get "users/$id" -r cubebi </dev/null | python3 -I -c '
import json,sys
u=json.load(sys.stdin)
print(u.get("enabled"), u.get("email"), u.get("firstName"), u.get("lastName"), u.get("attributes"), sorted(u.get("requiredActions") or []))'
}
reset_first_admin() {
  local id
  id="$(first_admin_id)"; [ -z "$id" ] || kcq delete "users/$id" -r cubebi </dev/null >/dev/null
  drop_attribute cubebi cubebi_first_admin
}
make_beforehand_owner() { # make_beforehand_owner <true|false enabled>
  printf '{"username":"owner","enabled":%s,"credentials":[{"type":"password","temporary":false,"value":"%s"}],"requiredActions":[]}' \
    "$1" "$OIDC_NEW_PASSWORD" | kcq create users -r cubebi -f - >/dev/null
}
# cmdlines <container>: the command lines of every process in the container, one per line (read inside it).
cmdlines() { docker exec "$1" sh -c 'for f in /proc/[0-9]*/cmdline; do tr "\0" " " <"$f" 2>/dev/null; echo; done' 2>/dev/null; }
# oidc <options as JSON>: tests/realm/oidc-flow.mjs in a throwaway Node container on the test network; the user's
# password and the client secret by name only. Its stdout is the script's one line of JSON; anything Docker or Node
# say goes to its stderr, which the caller keeps apart.
oidc() {
  docker run -i --rm --name "$NODE_C" --network "$NET" --memory 256m -e OIDC_PASSWORD -e OIDC_CLIENT_SECRET -e OIDC_NEW_PASSWORD \
    "$NODE_IMAGE" node --input-type=module - "$1" <tests/realm/oidc-flow.mjs
}
# The oidc run's stderr goes to one temporary file in $TMPDIR, named cubebi-kctest-oidc-stderr.XXXXXX (mode 0600),
# emptied after each read and removed by cleanup (G1 review of package 2, pass 4, S1).
OIDC_ERR="$(mktemp "${TMPDIR:-/tmp}/$PFX-oidc-stderr.XXXXXX")" || die "could not create a temporary file in ${TMPDIR:-/tmp}"
# flow <options as JSON>: one oidc run. R_OUT is its stdout alone (what jget parses), so a message from Docker (a pull,
# a warning) cannot blank a check; its stderr is shown apart, after the output, and kept with it for case K (both
# withheld if they hold a secret), and a non-zero exit is said.
flow() {
  local rc=0 err
  R_OUT="$(oidc "$1" 2>"$OIDC_ERR")" || rc=$?
  err="$(cat "$OIDC_ERR")"; : >"$OIDC_ERR"
  ALL_OUTPUT+="$R_OUT"$'\n'"$err"$'\n'
  show "$R_OUT"
  if [ -n "$err" ]; then echo "    (stderr of the oidc run:)"; show "$err"; fi
  [ "$rc" -eq 0 ] || echo "    (the oidc run exited $rc)"
}
# jget <dotted path>: one field of the JSON on stdin (null when absent). Input that is not one JSON document, empty
# input included, prints NOT-JSON and the reason on stderr, so a check that reads it fails visibly.
jget() { python3 -I -c 'import json,sys
try:
    d = json.loads(sys.stdin.read())
except ValueError as e:
    print("test-realm: jget %s: the oidc output is not one JSON document (%s)" % (sys.argv[1], e), file=sys.stderr)
    print("NOT-JSON")
    sys.exit(0)
for k in sys.argv[1].split("."):
    d = d.get(k) if isinstance(d, dict) else None
print(json.dumps(d) if not isinstance(d, str) else d)' "$1"; }

# offline_count: bi-platform's offline sessions in realm cubebi (a read), or "unreadable".
offline_count() {
  local c
  c="$(kcq get clients -r cubebi -q clientId=bi-platform --fields id --format csv --noquotes </dev/null)" && [ -n "$c" ] || { echo unreadable; return; }
  kcq get "clients/$c/offline-session-count" -r cubebi </dev/null | python3 -I -c 'import json,sys; print(json.load(sys.stdin)["count"])' 2>/dev/null || echo unreadable
}
# client_scopes <default|optional>: bi-platform's client scopes of that kind, by name, sorted and comma-separated.
client_scopes() {
  local c
  c="$(kcq get clients -r cubebi -q clientId=bi-platform --fields id --format csv --noquotes </dev/null)" && [ -n "$c" ] || { echo unreadable; return; }
  kcq get "clients/$c/$1-client-scopes" -r cubebi --fields name --format csv --noquotes </dev/null | LC_ALL=C sort | paste -sd, -
}
# test_user: creates $TEST_USER (password OIDC_PASSWORD, in a JSON body on stdin) and prints its id.
test_user() {
  printf '{"username":"%s","enabled":true,"email":"%s@example.invalid","emailVerified":true,"firstName":"Api","lastName":"Test","attributes":{"country":["France"]},"credentials":[{"type":"password","temporary":false,"value":"%s"}]}' \
    "$TEST_USER" "$TEST_USER" "$OIDC_PASSWORD" | kcq create users -r cubebi -f - >/dev/null
  kcq get users -r cubebi -q username="$TEST_USER" -q exact=true --fields id --format csv --noquotes </dev/null
}

# ev_state: realm cubebi's events settings, "<adminEventsEnabled>,<adminEventsDetailsEnabled>,<eventsEnabled>
# <adminEventsExpiration, or none>", or "unreadable".
ev_state() {
  kcq get realms/cubebi </dev/null | python3 -I -c '
import json, sys
d = json.load(sys.stdin); a = d.get("attributes") or {}
print("%s,%s,%s %s" % tuple([json.dumps(d.get(k)) for k in ("adminEventsEnabled", "adminEventsDetailsEnabled", "eventsEnabled")] + [a.get("adminEventsExpiration", "none")]))' 2>/dev/null || echo unreadable
}

# admin_events: the number of realm cubebi's admin events, counted in the keycloak database (never a paged listing), or
# "unreadable".
admin_events() {
  local n
  n="$(docker exec "$DB" psql -X -U cubebi_admin -d keycloak -Atc \
    "select count(*) from admin_event_entity e join realm r on r.id = e.realm_id where r.name = 'cubebi'" 2>/dev/null)"
  [[ "$n" =~ ^[0-9]+$ ]] && echo "$n" || echo unreadable
}

# Every group runs A through C on its own database and finishes with R.
# The full rehearsal follows the original sequence in a single realm.
run_group() { [[ "$group" == all || "$group" == "$1" ]]; }
if run_group bootstrap; then
echo "Case FA0: invalid CUBEBI_FIRST_ADMIN_PASSWORD values stop before Keycloak is asked, changing nothing"
cubebi_db_count() { docker exec "$DB" psql -X -U cubebi_admin -d keycloak -Atc "select count(*) from realm where name = 'cubebi'" 2>/dev/null; }
RC=0; OUT="$(env -u CUBEBI_FIRST_ADMIN_PASSWORD docker run --rm --name "$REALM" --network "$NET" --memory 512m "${TMPFS[@]}" "${REALM_ENV[@]}" "$IMG_REALM" 2>&1)" || RC=$?
ALL_OUTPUT+="$OUT"$'\n'; show "$OUT"
check "the key missing: exit 2, no realm or user created" "$RC $(has "$OUT" "CUBEBI_FIRST_ADMIN_PASSWORD is empty or unset") $(cubebi_db_count)" "2 yes 0"
for bad_kind in short control long username; do
  case "$bad_kind" in
    short) bad_value="made-up-short-admin" ;;
    control) bad_value=$'made-up-control\ncharacter-password' ;;
    long) printf -v bad_value 'a%.0s' {1..129} ;;
    username) bad_value=owner ;;
  esac
  [ "$bad_kind" = username ] || remember "$bad_value"
  CUBEBI_FIRST_ADMIN_PASSWORD="$bad_value" run_driver "$IMG_REALM"; show "$OUT"
  check "a $bad_kind value: exit 2, nothing created" "$RC $(cubebi_db_count)" "2 0"
done
unset bad_value

echo "Case 0: the control of 0004: without it, bi-platform gets an offline token for scope=openid offline_access (plan 1.3, D-1.3-l)"
run_driver "$IMG_PRE4"; show "$OUT"
check "the realm image without 0004 creates realm cubebi and records 0001, 0002, 0003, 0005 and 0006 only" \
  "$RC $(has "$OUT" "0003_security.sh: recorded") $(records | grep '^cubebi ' | cut -d' ' -f2 | paste -sd, -)" "0 yes 0001,0002,0003,0005,0006"
check "  ... offline_access is among bi-platform's optional client scopes (as the spike found, Q11)" \
  "$(client_scopes default) | $(client_scopes optional)" \
  "acr,basic,email,profile,roles,web-origins | address,microprofile-jwt,offline_access,organization,phone"
uid="$(test_user)"
OIDC_CLIENT_SECRET="$KEYCLOAK_PLATFORM_CLIENT_SECRET"
flow "{\"base\":\"http://keycloak:8080/auth\",\"realm\":\"cubebi\",\"username\":\"$TEST_USER\",\"clientId\":\"bi-platform\",\"redirectUri\":\"$APP_URL/api/auth/callback\",\"pkce\":\"S256\",\"scope\":\"openid offline_access\"}"; r="$R_OUT"
check "  ... a standard flow with scope=openid offline_access: a code, redeemed, a refresh token of type Offline, scope offline_access granted" \
  "$(printf '%s' "$r" | jget login.redirect.code) $(printf '%s' "$r" | jget token.status) $(printf '%s' "$r" | jget token.refreshTyp) $(case " $(printf '%s' "$r" | jget token.scope) " in *" offline_access "*) echo granted ;; *) echo not-granted ;; esac)" \
  "true 200 Offline granted"
check "  ... and bi-platform has an offline session" "$(offline_count)" 1
OIDC_CLIENT_SECRET=""
kcq delete realms/cubebi </dev/null >/dev/null
check "realm cubebi deleted again (case AE1 starts from no realm; pass 5 note 4)" "$(realm_count cubebi)" 0

# ---- Plan 1.7 package 3: the realm script 0006_admin_events.sh on an existing realm made by 0001 to 0005 -------------
# realm_doc: realm cubebi's representation as one JSON line, keys sorted, or "unreadable <random>" (never equal twice).
realm_doc() {
  kcq get realms/cubebi </dev/null | python3 -I -c 'import json,sys; print(json.dumps(json.load(sys.stdin), sort_keys=True))' 2>/dev/null ||
    echo "unreadable $(rand 8)"
}
# realm_diff <before> <after>: the names of the top-level fields, and of the attributes (as attributes.<name>), whose
# values differ, comma-separated; "unreadable" when either is not JSON.
realm_diff() {
  python3 -I -c '
import json, sys
a, b = json.loads(sys.argv[1]), json.loads(sys.argv[2])
out = [k for k in sorted(set(a) | set(b)) if k != "attributes" and a.get(k) != b.get(k)]
aa, bb = a.get("attributes") or {}, b.get("attributes") or {}
out += ["attributes." + k for k in sorted(set(aa) | set(bb)) if aa.get(k) != bb.get(k)]
print(",".join(out))' "$1" "$2" 2>/dev/null || echo unreadable
}
echo "Case AE1: 0006 on an existing realm made by 0001 to 0005 refuses details on, an expiration and login events on"
run_driver "$IMG_PRE6"; show "$OUT"
check "the realm image without 0006 creates realm cubebi with 0001 to 0005: admin events, details and login events off, no expiration (as 0001 leaves them; spike question 1)" \
  "$RC $(records | grep '^cubebi ' | cut -d' ' -f2 | paste -sd, -) $(ev_state)" "0 0001,0002,0003,0004,0005 false,false,false none"
D0="$(realm_doc)"
# what~the setting changed (kcadm.sh update -s; a value kcadm.sh can read as JSON is sent as JSON, so the attribute's
# value is quoted: a number would not fit the attributes map)~how it is put back (an attribute is dropped)
while IFS='~' read -r what set back; do
  [ -n "$what" ] || continue
  kcq update realms/cubebi -s "$set" </dev/null >/dev/null
  before="$(realm_doc)"
  check "(the realm now has $what)" "$(ev_state)" \
    "$(case "$what" in "details on") echo "false,true,false none" ;; "login events on") echo "false,false,true none" ;; *) echo "false,false,false 3600" ;; esac)"
  run_driver; show "$OUT"
  check "a realm with $what: 0006 stops, naming the settings, nothing changed, not recorded; the realm document is unchanged" \
    "$([ "$RC" -ne 0 ] && echo non-zero) $(has "$OUT" "0006: realm cubebi's events settings are") $(has "$OUT" "nothing was changed") $(rec_count '^cubebi 0006 ') $([ "$(realm_doc)" = "$before" ] && echo unchanged || echo changed)" \
    "non-zero yes yes 0 unchanged"
  case "$back" in
    drop:*) drop_attribute cubebi "${back#drop:}" ;;
    *) kcq update realms/cubebi -s "$back" </dev/null >/dev/null ;;
  esac
done <<'REFUSALS'
details on~adminEventsDetailsEnabled=true~adminEventsDetailsEnabled=false
an admin events expiration set~attributes.adminEventsExpiration="3600"~drop:adminEventsExpiration
login events on~eventsEnabled=true~eventsEnabled=false
REFUSALS
check "(each setting put back: the realm document is as 0001 to 0005 left it)" "$(realm_doc)" "$D0"
echo "Case AE2: 0006 applied to that realm turns admin events on and changes nothing else; applied again, no change"
run_driver; show "$OUT"
check "exit 0, 0006 applied (admin events were off) and recorded" \
  "$RC $(has "$OUT" "0006: admin events of realm cubebi on (they were off)") $(has "$OUT" "0006_admin_events.sh: recorded")" "0 yes yes"
check "  ... admin events on, details off, login events off, no expiration" "$(ev_state)" "true,false,false none"
D1="$(realm_doc)"
check "  ... and the realm document differs from before only in adminEventsEnabled and the record of 0006" \
  "$(realm_diff "$D0" "$D1")" "adminEventsEnabled,attributes.cubebi_script_0006"
drop_attribute cubebi cubebi_script_0006
run_driver; show "$OUT"
check "applied again (its record dropped): exit 0, admin events already on, recorded again, the realm document unchanged" \
  "$RC $(has "$OUT" "0006: admin events of realm cubebi on (they were on)") $(rec_count '^cubebi 0006 ') $([ "$(realm_doc)" = "$D1" ] && echo unchanged || echo changed)" \
  "0 yes 1 unchanged"
kcq delete realms/cubebi </dev/null >/dev/null
check "realm cubebi deleted again (case A starts from no realm)" "$(realm_count cubebi)" 0

fi

# Shared first run, owner, idempotency and rotated secret. G needs C's snapshot.
echo "Case A: a first run creates realm cubebi; the process lists hold no secret"
docker run -d --name "$REALM" --network "$NET" --memory 512m "${TMPFS[@]}" "${REALM_ENV[@]}" "$IMG_REALM" >/dev/null ||
  die "could not start $REALM"
samples=0; seen_kcadm=0; sample_leaks=0; procs=0
while [ "$(docker inspect -f '{{.State.Running}}' "$REALM" 2>/dev/null)" = true ]; do
  realm_lines="$(cmdlines "$REALM")"
  lines="$realm_lines"$'\n'"$(cmdlines "$KC")"$'\n'"$(cmdlines "$DB")"$'\n'"$(ps -eww -o args= 2>/dev/null)"
  samples=$((samples + 1)); procs=$((procs + $(printf '%s\n' "$lines" | grep -c .)))
  case "$realm_lines" in *KcAdmMain*) seen_kcadm=$((seen_kcadm + 1)) ;; esac
  sample_leaks=$((sample_leaks + $(leaks "$lines")))
done
RC="$(docker wait "$REALM")"; OUT="$(docker logs "$REALM" 2>&1)"; ALL_OUTPUT+="$OUT"$'\n'
docker rm -fv "$REALM" >/dev/null
show "$OUT"
check "it exits 0, applying and recording 0001_realm.json, 0002_user_profile.sh, 0003_security.sh, 0004_no_offline_access.sh, 0005_all_countries.sh and 0006_admin_events.sh" \
  "$RC $(has "$OUT" "0001_realm.json: created realm cubebi") $(has "$OUT" "0001_realm.json: recorded") $(has "$OUT" "0002_user_profile.sh: recorded") $(has "$OUT" "0003_security.sh: recorded") $(has "$OUT" "0004_no_offline_access.sh: recorded") $(has "$OUT" "0005_all_countries.sh: recorded") $(has "$OUT" "0006_admin_events.sh: recorded")" \
  "0 yes yes yes yes yes yes yes"
check "0005 on the fresh realm: it creates all-countries and finds no first administrator and no demo-admin (plan 1.4 package 2)" \
  "$(has "$OUT" "0005: group all-countries created; no marker; no demo-admin.")" yes
check "0006 on the fresh realm: admin events on, details off, login events off, no expiration (plan 1.7 package 3)" \
  "$(has "$OUT" "0006: admin events of realm cubebi on (they were off)") $(ev_state)" "yes true,false,false none"
echo "  ....  $samples samples, $procs command lines read, $seen_kcadm samples with kcadm.sh running"
check "the process lists (realm, Keycloak, Postgres, host) were sampled while kcadm.sh ran, and none holds a secret" \
  "$([ "$seen_kcadm" -gt 0 ] && echo yes || echo no) $sample_leaks" "yes 0"
check "the records are 0001 to 0006 in realm cubebi, none in master, with the files' SHA-256" "$(records)" \
  "$(for f in keycloak/realm/0001_realm.json keycloak/realm/0002_user_profile.sh keycloak/realm/0003_security.sh keycloak/realm/0004_no_offline_access.sh keycloak/realm/0005_all_countries.sh keycloak/realm/0006_admin_events.sh; do n="${f##*/}"; echo "cubebi ${n:0:4} sha256:$(sha256sum <"$f" | cut -c1-64) $n"; done)"
realm_json="$(kcq get realms/cubebi </dev/null)"
check "realm cubebi: enabled, sslRequired external, registration off" \
  "$(printf '%s' "$realm_json" | python3 -I -c 'import json,sys; d=json.load(sys.stdin); print(d["enabled"], d["sslRequired"], d["registrationAllowed"])')" "True external False"
check "no identity provider" "$(kcq get identity-provider/instances -r cubebi </dev/null | python3 -I -c 'import json,sys; print(len(json.load(sys.stdin)))')" 0
check "groups all-countries and finance (top level) and realm roles admin, developer, explorer, viewer" \
  "$(kcq get groups -r cubebi --fields path --format csv --noquotes </dev/null | LC_ALL=C sort | paste -sd, -) $(kcq get roles -r cubebi --fields name --format csv --noquotes </dev/null | grep -vE '^(offline_access|uma_authorization|default-roles-cubebi)$' | LC_ALL=C sort | paste -sd, -)" \
  "/all-countries,/finance admin,developer,explorer,viewer"
check "the user profile: country, one value, viewed by admin and user, edited by admin only; unmanaged attributes off" \
  "$(kcq get users/profile -r cubebi </dev/null | python3 -I -c '
import json,sys
d=json.load(sys.stdin); a=[x for x in d["attributes"] if x["name"]=="country"]
print(len(a), a[0].get("multivalued"), sorted(a[0]["permissions"]["view"]), a[0]["permissions"]["edit"], d.get("unmanagedAttributePolicy"))')" \
  "1 False ['admin', 'user'] ['admin'] None"
client="$(kcq get clients -r cubebi -q clientId=bi-platform </dev/null | python3 -I -c '
import json,sys
cs=json.load(sys.stdin); c=cs[0]; a=c.get("attributes") or {}
print(len(cs), c["publicClient"], c["bearerOnly"], c["clientAuthenticatorType"], c["standardFlowEnabled"], c["implicitFlowEnabled"],
      c["directAccessGrantsEnabled"], c["serviceAccountsEnabled"], c.get("authorizationServicesEnabled", False), c["fullScopeAllowed"],
      a.get("pkce.code.challenge.method"), json.dumps(c["redirectUris"]), a.get("post.logout.redirect.uris"))
for m in sorted(c.get("protocolMappers") or [], key=lambda m: m["name"]):
    k=m["config"]
    print(m["name"], m["protocolMapper"], k.get("claim.name"), k.get("full.path", "-"), k.get("user.attribute", "-"),
          k.get("id.token.claim"), k.get("userinfo.token.claim"), k.get("access.token.claim"))')"
check "client bi-platform: confidential, standard flow only, PKCE S256, no implicit, direct grant or service account, full scope off, the redirect URIs" \
  "$(printf '%s\n' "$client" | head -n 1)" \
  "1 False False client-secret True False False False False False S256 [\"$APP_URL/api/auth/callback\"] $APP_URL/"
check "its mappers: groups (full path off), country, roles, into the ID token and userinfo only" \
  "$(printf '%s\n' "$client" | tail -n +2 | paste -sd'|' -)" \
  "country oidc-usermodel-attribute-mapper country - country true true false|groups oidc-group-membership-mapper groups false - true true false|roles oidc-usermodel-realm-role-mapper roles - - true true false"
check "the scope of bi-platform is the four roles" \
  "$(kcq get "clients/$(kcq get clients -r cubebi -q clientId=bi-platform --fields id --format csv --noquotes </dev/null)/scope-mappings/realm" -r cubebi --fields name --format csv --noquotes </dev/null | LC_ALL=C sort | paste -sd, -)" \
  "admin,developer,explorer,viewer"
cid="$(kcq get clients -r cubebi -q clientId=bi-platform --fields id --format csv --noquotes </dev/null)"
secret_ok() { kcq get "clients/$cid/client-secret" -r cubebi </dev/null | python3 -I -c 'import json,os,sys; print("yes" if json.load(sys.stdin)["value"] == os.environ["KEYCLOAK_PLATFORM_CLIENT_SECRET"] else "no")' 2>/dev/null; }
check "bi-platform's secret is KEYCLOAK_PLATFORM_CLIENT_SECRET (compared in memory)" "$(secret_ok)" yes
check "master's frontendUrl is the admin URL" "$(kcq get realms/master --fields 'attributes(frontendUrl)' --format csv --noquotes </dev/null)" "$KC_ADMIN"
# Package 4 of the 1.2 plan: 0003_security.sh (task 1.2.3), and the session settings it must leave as they are (epic
# 1.3 pins them: SSO idle 1800 s, maximum 36000 s, remember-me off, no session override on bi-platform).
check "0003: password policy, brute-force detection (5 failures, 60 s per 5, permanent after 15 temporary lockouts), OTP policy, browser flow" \
  "$(printf '%s' "$realm_json" | python3 -I -c '
import json,sys; d=json.load(sys.stdin)
print(d.get("passwordPolicy"), "|", d.get("bruteForceProtected"), d.get("bruteForceStrategy"), d.get("failureFactor"), d.get("waitIncrementSeconds"),
      d.get("maxFailureWaitSeconds"), d.get("quickLoginCheckMilliSeconds"), d.get("minimumQuickLoginWaitSeconds"), d.get("maxDeltaTimeSeconds"),
      d.get("permanentLockout"), d.get("maxTemporaryLockouts"), "|", d.get("otpPolicyType"), d.get("otpPolicyAlgorithm"), d.get("otpPolicyDigits"),
      d.get("otpPolicyPeriod"), d.get("otpPolicyLookAheadWindow"), d.get("otpPolicyCodeReusable"), d.get("browserFlow"))')" \
  "length(12) and maxLength(128) and notUsername(undefined) and notEmail(undefined) and passwordHistory(3) | True MULTIPLE 5 60 900 1000 60 43200 True 15 | totp HmacSHA1 6 30 1 False browser"
check "  ... and the session settings as Keycloak made them: SSO idle 1800 s, maximum 36000 s, remember-me off, none on bi-platform" \
  "$(printf '%s' "$realm_json" | python3 -I -c 'import json,sys; d=json.load(sys.stdin); print(d["ssoSessionIdleTimeout"], d["ssoSessionMaxLifespan"], d["rememberMe"], d.get("ssoSessionIdleTimeoutRememberMe"), d.get("ssoSessionMaxLifespanRememberMe"))') $(kcq get clients -r cubebi -q clientId=bi-platform </dev/null | python3 -I -c '
import json,sys; a=json.load(sys.stdin)[0].get("attributes") or {}
print(sorted(k for k in a if "session" in k and a[k] not in ("", None)))')" \
  "1800 36000 False 0 0 []"
check "  ... and no client of realm cubebi allows a direct access grant (admin-cli's turned off; G1 review of package 2, S4)" \
  "$(kcq get clients -r cubebi --fields clientId,directAccessGrantsEnabled --format csv --noquotes </dev/null | LC_ALL=C sort | paste -sd' ' -)" \
  "account,false account-console,false admin-cli,false bi-platform,false broker,false realm-management,false security-admin-console,false"
check "0004: bi-platform's default client scopes acr, basic, email, profile, roles, web-origins; optional ones without offline_access" \
  "$(client_scopes default) | $(client_scopes optional)" \
  "acr,basic,email,profile,roles,web-origins | address,microprofile-jwt,organization,phone"
check "  ... and the realm's own offline_access (role and client scope) left in place" \
  "$(kcq get roles -r cubebi --fields name --format csv --noquotes </dev/null | grep -cx offline_access) $(kcq get client-scopes -r cubebi --fields name --format csv --noquotes </dev/null | grep -cx offline_access)" "1 1"
echo "Case FA1: the first run creates the once-only owner, enabled, with a temporary password, UPDATE_PASSWORD and VERIFY_PROFILE"
check "owner: enabled, no e-mail, name or attributes, both required actions, and the group all-countries alone (step 6, plan 1.4 package 2)" \
  "$(first_admin_summary) $(kcq get "users/$(first_admin_id)/groups" -r cubebi --fields path --format csv --noquotes </dev/null | paste -sd, -)" \
  "True None None None None ['UPDATE_PASSWORD', 'VERIFY_PROFILE'] /all-countries"
check "owner's realm roles are exactly admin and default-roles-cubebi; no client role was assigned" \
  "$(first_admin_roles) $(kcq get "users/$(first_admin_id)/role-mappings" -r cubebi </dev/null | python3 -I -c 'import json,sys; print(sorted((json.load(sys.stdin).get("clientMappings") or {}).keys()))')" \
  "admin,default-roles-cubebi []"
check "the temporary credential and once-only marker (creation time and the same user id) read back" \
  "$(kcq get "users/$(first_admin_id)/credentials" -r cubebi </dev/null | python3 -I -c 'import json,sys; c=json.load(sys.stdin); print(len(c), c[0].get("type"), bool(c[0].get("id")), bool(c[0].get("createdDate")))') $(first_admin_marker | python3 -I -c 'import re,sys; m=sys.stdin.read().strip().split(); print(len(m)==2 and bool(re.fullmatch(r"[0-9T:Z-]+",m[0])), m[-1]==sys.argv[1])' "$(first_admin_id)")" \
  "1 password True True True True"
OWNER_ACCOUNT="$(first_admin_account_state)"; OWNER_ROLES="$(first_admin_roles)"; OWNER_MARKER="$(first_admin_marker)"
S_IDS="$(state ids)"; S_NOIDS="$(state noids)"

echo "Case B: a second run changes nothing"
# Plan 1.7 package 3: two counts of realm cubebi's admin events in the keycloak database, taken directly around the run.
# The first run's own changes after 0006 (its record, the client's per-install values, the first administrator) are
# events already, so the count is above zero.
ae_before="$(admin_events)"; run_driver; ae_after="$(admin_events)"; show "$OUT"
check "it exits 0 with nothing pending" "$RC $(has "$OUT" "pending: 0")" "0 yes"
check "  ... and writes no admin event of realm cubebi (counted in the keycloak database directly before and after the run; the first run's are there)" \
  "$([[ "$ae_before" =~ ^[0-9]+$ ]] && [ "$ae_before" -gt 0 ] && echo counted) $([ "$ae_before" = "$ae_after" ] && echo same || echo "$ae_before then $ae_after")" "counted same"
check "the export, settings, records, user profile, master's attributes and the secret's hash are unchanged (ids included)" "$(state ids)" "$S_IDS"
check "owner's representation, credential creation time, role mappings and marker are identical on the second run" \
  "$(first_admin_account_state) $(first_admin_roles) $(first_admin_marker)" "$OWNER_ACCOUNT $OWNER_ROLES $OWNER_MARKER"

echo "Case C: a changed KEYCLOAK_PLATFORM_CLIENT_SECRET reaches the realm on the next run"
OLD_SECRET="$KEYCLOAK_PLATFORM_CLIENT_SECRET"; KEYCLOAK_PLATFORM_CLIENT_SECRET="$(rand 32)"; remember "$KEYCLOAK_PLATFORM_CLIENT_SECRET"
run_driver; show "$OUT"
check "it exits 0, and the client secret is the new value" "$RC $(secret_ok)" "0 yes"
S_IDS="$(state ids)"; S_NOIDS="$(state noids)"

if run_group bootstrap; then
echo "Case D: the standard flow (no direct grant), PKCE, redirect URIs and the account API"
uid="$(test_user)"
gid="$(kcq get groups -r cubebi -q search=finance --fields id --format csv --noquotes </dev/null | head -n 1)"
kcq update "users/$uid/groups/$gid" -r cubebi -n </dev/null >/dev/null
kcq add-roles -r cubebi --uid "$uid" --rolename explorer </dev/null >/dev/null
check "a test user $TEST_USER exists in finance, with role explorer and country France (set by the administrator)" \
  "$(kcq get "users/$uid/groups" -r cubebi --fields name --format csv --noquotes </dev/null) $(kcq get "users/$uid/role-mappings/realm" -r cubebi --fields name --format csv --noquotes </dev/null | grep -c '^explorer$')" "finance 1"
BASE="\"base\":\"http://keycloak:8080/auth\",\"realm\":\"cubebi\",\"username\":\"$TEST_USER\""
OIDC_CLIENT_SECRET="$KEYCLOAK_PLATFORM_CLIENT_SECRET"
flow "{$BASE,\"clientId\":\"bi-platform\",\"redirectUri\":\"$APP_URL/api/auth/callback\",\"pkce\":\"S256\"}"; r="$R_OUT"
check "with PKCE S256: the login page, a code at the redirect URI, the code redeemed with the verifier and the secret" \
  "$(printf '%s' "$r" | jget authorize.loginForm) $(printf '%s' "$r" | jget login.redirect.code) $(printf '%s' "$r" | jget login.redirect.to) $(printf '%s' "$r" | jget token.status)" \
  "true true $APP_URL/api/auth/callback 200"
check "  ... the ID token: issuer, audience, groups [finance], country France, roles [explorer]" \
  "$(printf '%s' "$r" | jget token.idToken.iss) $(printf '%s' "$r" | jget token.idToken.aud) $(printf '%s' "$r" | jget token.idToken.groups) $(printf '%s' "$r" | jget token.idToken.country) $(printf '%s' "$r" | jget token.idToken.roles)" \
  "$KC_PUBLIC/realms/cubebi bi-platform [\"finance\"] France [\"explorer\"]"
flow "{$BASE,\"clientId\":\"bi-platform\",\"redirectUri\":\"$APP_URL/api/auth/callback\",\"pkce\":\"S256\",\"verifier\":\"wrong\"}"; r="$R_OUT"
check "the token endpoint, a code redeemed with the secret but a wrong PKCE verifier: refused (400 invalid_grant), no token" \
  "$(printf '%s' "$r" | jget login.redirect.code) $(printf '%s' "$r" | jget token.status) $(printf '%s' "$r" | jget token.error) $(printf '%s' "$r" | jget token.idToken)" \
  "true 400 invalid_grant null"
OIDC_CLIENT_SECRET=""
flow "{$BASE,\"clientId\":\"bi-platform\",\"redirectUri\":\"$APP_URL/api/auth/callback\",\"pkce\":\"S256\"}"; r="$R_OUT"
check "the token endpoint, a code redeemed with the right verifier but without the client secret: refused (401 unauthorized_client), no token" \
  "$(printf '%s' "$r" | jget login.redirect.code) $(printf '%s' "$r" | jget token.status) $(printf '%s' "$r" | jget token.error) $(printf '%s' "$r" | jget token.idToken)" \
  "true 401 unauthorized_client null"
flow "{$BASE,\"clientId\":\"bi-platform\",\"redirectUri\":\"$APP_URL/api/auth/callback\",\"pkce\":\"none\"}"; r="$R_OUT"
check "without PKCE: refused (no login page, back to the redirect URI with invalid_request and no code)" \
  "$(printf '%s' "$r" | jget authorize.loginForm) $(printf '%s' "$r" | jget authorize.redirect.error) $(printf '%s' "$r" | jget authorize.redirect.code)" \
  "false invalid_request false"
flow "{$BASE,\"clientId\":\"bi-platform\",\"redirectUri\":\"http://attacker.example/api/auth/callback\",\"pkce\":\"S256\"}"; r="$R_OUT"
check "with a redirect URI that is not listed: refused by Keycloak's error page (400), no login page, no redirect" \
  "$(printf '%s' "$r" | jget authorize.status) $(printf '%s' "$r" | jget authorize.loginForm) $(printf '%s' "$r" | jget authorize.error) $(printf '%s' "$r" | jget authorize.redirect)" \
  "400 false Invalid parameter: redirect_uri null"
flow "{$BASE,\"clientId\":\"bi-platform\",\"redirectUri\":\"$APP_URL/api/auth/callback/../../x\",\"pkce\":\"S256\"}"; r="$R_OUT"
check "  ... and one that only starts with the listed one: refused too" "$(printf '%s' "$r" | jget authorize.status) $(printf '%s' "$r" | jget authorize.loginForm)" "400 false"
flow "{$BASE,\"clientId\":\"account-console\",\"redirectUri\":\"$KC_PUBLIC/realms/cubebi/account/\",\"pkce\":\"S256\",\"account\":{\"country\":\"Elsewhere\"}}"; r="$R_OUT"
check "the account API with the user's own token: reads country France, refuses the change (400, read-only), country unchanged" \
  "$(printf '%s' "$r" | jget account.read) $(printf '%s' "$r" | jget account.countryBefore) $(printf '%s' "$r" | jget account.update) $(has "$(printf '%s' "$r" | jget account.updateError)" error-user-attribute-read-only) $(printf '%s' "$r" | jget account.countryAfter)" \
  "200 [\"France\"] 400 yes [\"France\"]"
check "  ... and the administrator reads country France" \
  "$(kcq get "users/$uid" -r cubebi </dev/null | python3 -I -c 'import json,sys; print(json.load(sys.stdin)["attributes"]["country"])')" "['France']"
# 0004 (plan 1.3, D-1.3-l): the same request as case 0's control now gets no offline token and makes no offline session.
OIDC_CLIENT_SECRET="$KEYCLOAK_PLATFORM_CLIENT_SECRET"
flow "{$BASE,\"clientId\":\"bi-platform\",\"redirectUri\":\"$APP_URL/api/auth/callback\",\"pkce\":\"S256\",\"scope\":\"openid offline_access\"}"; r="$R_OUT"
echo "    (scope=openid offline_access after 0004: authorize redirect error $(printf '%s' "$r" | jget authorize.redirect.error), code $(printf '%s' "$r" | jget login.redirect.code), token $(printf '%s' "$r" | jget token.status), refresh token type $(printf '%s' "$r" | jget token.refreshTyp), scope $(printf '%s' "$r" | jget token.scope))"
# Keycloak 26.8.2 refuses the request itself: the authorization endpoint redirects back with invalid_scope, before any
# login page, so no code and no token (observed on 2026-12-06; the spike's control, case 0, got an Offline token).
check "after 0004, a standard flow with scope=openid offline_access is refused (invalid_scope at the authorization endpoint): no code, no token" \
  "$(printf '%s' "$r" | jget authorize.redirect.error) $(printf '%s' "$r" | jget login.redirect.code) $(printf '%s' "$r" | jget token.status) $(printf '%s' "$r" | jget token.refreshTyp)" \
  "invalid_scope null null null"
check "  ... and bi-platform has no offline session" "$(offline_count)" 0
OIDC_CLIENT_SECRET=""
kcq delete "users/$uid" -r cubebi </dev/null >/dev/null
check "the test user is deleted again" "$(kcq get users -r cubebi -q username="$TEST_USER" -q exact=true --fields id --format csv --noquotes </dev/null || echo unreadable)" ""

echo "Case E: an edited applied script is refused, nothing changed"
S_IDS="$(state ids)"
run_driver "$IMG_EDITED"; show "$OUT"
check "exit 3, naming 0001 as changed since it was applied, before any change" \
  "$RC $(has "$OUT" "applied script 0001 has changed") $(has "$OUT" "temporary admins removed")" "3 yes no"
check "  ... and nothing changed" "$(state ids)" "$S_IDS"

echo "Case F: a never-applied script numbered below the newest applied one is refused"
run_driver "$IMG_HIGH"; show "$OUT"
check "an image with a new 0008 applies it (exit 0)" "$RC $(has "$OUT" "0008_test_noop.sh: recorded")" "0 yes"
S_IDS="$(state ids)"
run_driver "$IMG_LOW"; show "$OUT"
check "an image that also has a never-applied 0007: exit 3, naming 0007 and the newest applied 0008" \
  "$RC $(has "$OUT" "0007_test_noop.sh was never applied but is numbered below the newest applied script (0008)")" "3 yes"
check "  ... and nothing changed" "$(state ids)" "$S_IDS"
drop_attribute cubebi cubebi_script_0008
check "(the test's record 0008 removed again)" "$(rec_count ' 0008 ')" 0

fi

if run_group recovery; then
echo "Case G: a run stopped half-way runs again to the same realm as a first run"
kcq delete realms/cubebi </dev/null >/dev/null
check "realm cubebi deleted (the test starts again from no realm)" "$(realm_count cubebi)" 0
run_driver "$IMG_FAIL" -e "KCADM_FAIL_ON=attributes.cubebi_script_0001="; show "$OUT"
check "stopped after creating the realm, before its record: non-zero, the realm exists, no record" \
  "$([ "$RC" -ne 0 ] && echo non-zero) $(realm_count cubebi) $(rec_count '^cubebi ')" "non-zero 1 0"
run_driver "$IMG_FAIL" -e "KCADM_FAIL_ON=update users/profile"; show "$OUT"
check "the next run (failing on the user profile): 0001 applied again to the existing realm and recorded, 0002 fails unrecorded" \
  "$([ "$RC" -ne 0 ] && echo non-zero) $(has "$OUT" "existed without this script's record") $(has "$OUT" "0002_user_profile.sh failed") $(records | grep '^cubebi ' | cut -d' ' -f2 | paste -sd, -)" \
  "non-zero yes yes 0001"
run_driver; show "$OUT"
check "the next run completes (exit 0, 0002 to 0006 applied)" "$RC $(has "$OUT" "0002_user_profile.sh: recorded") $(has "$OUT" "0003_security.sh: recorded") $(has "$OUT" "0004_no_offline_access.sh: recorded") $(has "$OUT" "0005_all_countries.sh: recorded") $(has "$OUT" "0006_admin_events.sh: recorded")" "0 yes yes yes yes yes"
check "the realm equals the realm of a first run (export, settings, records, profile, master, secret; ids left out)" "$(state noids)" "$S_NOIDS"

echo "Case H: realm updates carrying an attributes map leave the records and master's frontendUrl (review pass 2 S6)"
run_driver "$IMG_S6"; show "$OUT"
check "exit 0, both test scripts applied and recorded" \
  "$RC $(has "$OUT" "0007_test_attributes.sh: recorded in realm cubebi") $(has "$OUT" "0008_test_master_attributes.sh: recorded in realm master")" "0 yes yes"
check "every record is in place (0001 to 0007 in cubebi, 0008 in master)" \
  "$(records | cut -d' ' -f1,2 | paste -sd, -)" "cubebi 0001,cubebi 0002,cubebi 0003,cubebi 0004,cubebi 0005,cubebi 0006,cubebi 0007,master 0008"
check "the attribute 0007 set is there, beside the records" \
  "$(kcq get realms/cubebi </dev/null | python3 -I -c 'import json,sys; print(json.load(sys.stdin)["attributes"].get("cubebiTestAttribute"))')" "set by 0007"
check "master's frontendUrl is the admin URL again (0008 set another; the reconciliation runs after the scripts)" \
  "$(kcq get realms/master --fields 'attributes(frontendUrl)' --format csv --noquotes </dev/null)" "$KC_ADMIN"

echo "Case I: a realm that records a version this image does not have is refused"
S_IDS="$(state ids)"
run_driver; show "$OUT"
check "exit 3, naming the unknown version, before any change" \
  "$RC $(case "$OUT" in *"records script 0007"* | *"records script 0008"*) echo yes ;; *) echo no ;; esac) $(has "$OUT" "which this image does not have") $(has "$OUT" "temporary admins removed")" "3 yes yes no"
check "  ... and nothing changed" "$(state ids)" "$S_IDS"

echo "Case J: a script that replaces the attributes stops the run"
drop_attribute cubebi cubebi_script_0007; drop_attribute master cubebi_script_0008
run_driver "$IMG_REPLACE"; show "$OUT"
check "non-zero, naming the first-administrator marker that 0007 removed" \
  "$([ "$RC" -ne 0 ] && echo non-zero) $(has "$OUT" "0007_test_replace.sh changed the first-administrator marker")" "non-zero yes"
check "  ... and 0007 is not recorded (the realm holds no record at all: the plain update replaced them)" "$(rec_count '^cubebi ')" 0
run_driver "$IMG_REPLACE"; show "$OUT"
check "the next run is not stuck (not exit 3): 0001 applied again to the existing realm and recorded, 0002 to 0006 too, then it stops on 0007 again, unrecorded" \
  "$([ "$RC" -ne 0 ] && [ "$RC" -ne 3 ] && echo "non-zero, not 3") $(has "$OUT" "pending: 7") $(has "$OUT" "existed without this script's record") $(has "$OUT" "0001_realm.json: recorded") $(has "$OUT" "0002_user_profile.sh: recorded") $(has "$OUT" "0003_security.sh: recorded") $(has "$OUT" "0004_no_offline_access.sh: recorded") $(has "$OUT" "0005_all_countries.sh: recorded") $(has "$OUT" "0006_admin_events.sh: recorded") $(has "$OUT" "0007_test_replace.sh removed the record") $(rec_count ' 0007 ')" \
  "non-zero, not 3 yes yes yes yes yes yes yes yes yes 0"
run_driver; show "$OUT"
check "with the faulty script taken out, the next run completes (exit 0) and every record of this tree is back, none in master" \
  "$RC $(has "$OUT" "0002_user_profile.sh: recorded") $(records | cut -d' ' -f1,2 | paste -sd, -)" "0 yes cubebi 0001,cubebi 0002,cubebi 0003,cubebi 0004,cubebi 0005,cubebi 0006"
# Note 2: the records of the realm a pending script applies to cannot be read before it (the second read of
# realms/cubebi in the run: the first is step 2's). The records of 0002 to 0006 are removed, 0006's first, so that all
# five are pending (with 0006 or 0005 recorded, a pending 0002 would be below the newest applied script and refused).
drop_attribute cubebi cubebi_script_0006; drop_attribute cubebi cubebi_script_0005; drop_attribute cubebi cubebi_script_0004; drop_attribute cubebi cubebi_script_0003; drop_attribute cubebi cubebi_script_0002
check "(the records of 0002 to 0006 removed, so all five are pending)" "$(records | cut -d' ' -f1,2 | paste -sd, -)" "cubebi 0001"
S_IDS="$(state ids)"
run_driver "$IMG_FAIL" -e "KCADM_FAIL_ON=get realms/cubebi --config" -e KCADM_FAIL_FROM=2; show "$OUT"
check "a failed read of the records before a pending script: non-zero, naming it, 0002 not applied or recorded" \
  "$([ "$RC" -ne 0 ] && echo non-zero) $(has "$OUT" "could not be read before 0002_user_profile.sh") $(has "$OUT" "0002_user_profile.sh: applied") $(records | cut -d' ' -f1,2 | paste -sd, -)" \
  "non-zero yes no cubebi 0001"
check "  ... and nothing changed" "$(state ids)" "$S_IDS"
run_driver; show "$OUT"
check "the next run applies 0002 to 0006 and records them (exit 0); 0006 finds admin events already on" "$RC $(has "$OUT" "0002_user_profile.sh: recorded") $(has "$OUT" "0003_security.sh: recorded") $(has "$OUT" "0004_no_offline_access.sh: recorded") $(has "$OUT" "0005_all_countries.sh: recorded") $(has "$OUT" "0006_admin_events.sh: recorded") $(has "$OUT" "0006: admin events of realm cubebi on (they were on)")" "0 yes yes yes yes yes yes"

fi

if run_group accounts; then
# ---- Package 4 of the 1.2 plan (tasks 1.2.3 and 1.2.4): the demo users and the security settings ---------------------
# Both C and the full run's J leave 0001 to 0006 applied and the owner present. Demo users sign in only through the
# standard flow; the one direct grant below is there to be refused.
# users_state: a hash over the demo users (their whole representation, ids and creation times included), each one's
# credentials as Keycloak lists them (id, type, creation time; no secret), the members of finance and of all-countries
# and the users of each role; "unreadable <random>" when a read failed.
users_state() {
  local out part id gid r
  out="$(kcq get users -r cubebi -q search=demo- -q briefRepresentation=false -q max=1000 </dev/null)" && [ -n "$out" ] ||
    { echo "unreadable $(rand 8)"; return 1; }
  for id in $(printf '%s' "$out" | python3 -I -c 'import json,sys; [print(u["id"]) for u in json.load(sys.stdin)]'); do
    part="$(kcq get "users/$id/credentials" -r cubebi </dev/null)" || { echo "unreadable $(rand 8)"; return 1; }
    out+=$'\n----\n'"$part"
  done
  gid="$(kcq get groups -r cubebi -q search=finance -q exact=true --fields id --format csv --noquotes </dev/null)" || { echo "unreadable $(rand 8)"; return 1; }
  out+=$'\n----\n'"$(kcq get "groups/$gid/members" -r cubebi -q max=1000 --fields username </dev/null)" || { echo "unreadable $(rand 8)"; return 1; }
  gid="$(ac_gid)" && [ -n "$gid" ] || { echo "unreadable $(rand 8)"; return 1; }
  out+=$'\n----\n'"$(kcq get "groups/$gid/members" -r cubebi -q max=1000 --fields username </dev/null)" || { echo "unreadable $(rand 8)"; return 1; }
  for r in admin developer explorer viewer; do
    part="$(kcq get "roles/$r/users" -r cubebi -q max=1000 --fields username </dev/null)" || { echo "unreadable $(rand 8)"; return 1; }
    out+=$'\n----\n'"$part"
  done
  printf '%s' "$out" | python3 -I -c '
import hashlib, json, sys
parts = [json.loads(p) for p in sys.stdin.read().split("\n----\n")]
print(hashlib.sha256(json.dumps(parts, sort_keys=True).encode()).hexdigest())' 2>/dev/null || { echo "unreadable $(rand 8)"; return 1; }
}
# seed [options]: scripts/seed-users.sh on these containers (prefix cubebi-kctest), the passwords from this script's
# environment (KEYCLOAK_ADMIN_PASSWORD, DEMO_USERS_PASSWORD, by name); sets OUT and RC.
seed() {
  RC=0; OUT="$(CUBEBI_PREFIX="$PFX" ./scripts/seed-users.sh --from-environment "$@" 2>&1)" || RC=$?
  ALL_OUTPUT+="$OUT"$'\n'
}
uid_of() { kcq get users -r cubebi -q username="$1" -q exact=true --fields id --format csv --noquotes </dev/null; }
# ac_gid: the id of the top-level group /all-countries (0005), or nothing. ac_members: its members' user names, sorted
# and comma-separated, or "unreadable". ac_out <user id>: takes a user out of all-countries.
ac_gid() {
  kcq get groups -r cubebi -q search=all-countries -q exact=true --fields id,path --format csv --noquotes </dev/null |
    awk -F, '$2 == "/all-countries" { print $1 }'
}
ac_members() {
  local g; g="$(ac_gid)" && [ -n "$g" ] || { echo unreadable; return 0; }
  kcq get "groups/$g/members" -r cubebi -q max=1000 --fields username --format csv --noquotes </dev/null | LC_ALL=C sort | paste -sd, - || echo unreadable
}
ac_out() { kcq delete "users/$1/groups/$(ac_gid)" -r cubebi </dev/null >/dev/null; }
# brute <user>: "<disabled> <failures>" from Keycloak's brute-force detection.
brute() { kcq get "attack-detection/brute-force/users/$(uid_of "$1")" -r cubebi </dev/null | python3 -I -c '
import json,sys; d=json.load(sys.stdin); print(d.get("disabled"), d.get("numFailures"))' 2>/dev/null || echo unreadable; }
DEMO="\"base\":\"http://keycloak:8080/auth\",\"realm\":\"cubebi\""
BI="\"clientId\":\"bi-platform\",\"redirectUri\":\"$APP_URL/api/auth/callback\",\"pkce\":\"S256\""
ACCOUNT="\"clientId\":\"account-console\",\"redirectUri\":\"$KC_PUBLIC/realms/cubebi/account/\",\"pkce\":\"S256\""
OIDC_PASSWORD="$DEMO_USERS_PASSWORD"; OIDC_CLIENT_SECRET="$KEYCLOAK_PLATFORM_CLIENT_SECRET"

echo "Case FA2: a marker is never undone; owner2 is not owner; stopped runs resume at the missing role or marker"
owner_id="$(first_admin_id)"; CURRENT_MARKER="$(first_admin_marker)"; kcq delete "users/$owner_id" -r cubebi </dev/null >/dev/null
run_driver; show "$OUT"
check "owner deleted after creation, then a run: not re-created, marker unchanged" \
  "$RC $(first_admin_id | grep -c . || true) $(first_admin_marker)" "0 0 $CURRENT_MARKER"
drop_attribute cubebi cubebi_first_admin
printf '{"username":"owner2","enabled":true}' | kcq create users -r cubebi -f - >/dev/null
run_driver; show "$OUT"
check "a user whose name only contains owner does not count: owner is created beside owner2" \
  "$RC $(first_admin_id | grep -c .) $(uid_of owner2 | grep -c .) $(first_admin_summary)" \
  "0 1 1 True None None None None ['UPDATE_PASSWORD', 'VERIFY_PROFILE']"
OWNER_ACCOUNT="$(first_admin_account_state)"
kcq remove-roles -r cubebi --uid "$(first_admin_id)" --rolename admin </dev/null >/dev/null
drop_attribute cubebi cubebi_first_admin
run_driver; show "$OUT"
check "stopped after user creation and before the role: the role is given, representation and credential unchanged" \
  "$RC $(first_admin_account_state) $(first_admin_roles) $(first_admin_marker | grep -c .)" "0 $OWNER_ACCOUNT admin,default-roles-cubebi 1"
OWNER_ROLES="$(first_admin_roles)"; drop_attribute cubebi cubebi_first_admin
run_driver; show "$OUT"
check "stopped after the role and before the marker: only the marker is written" \
  "$RC $(first_admin_account_state) $(first_admin_roles) $(first_admin_marker | grep -c .)" "0 $OWNER_ACCOUNT $OWNER_ROLES 1"

echo "Case FA3: a pre-existing owner is never reset, enabled or given required actions"
reset_first_admin; make_beforehand_owner false
beforehand="$(first_admin_account_state)"; run_driver; show "$OUT"
check "beforehand and disabled: representation and credential id/creation time unchanged, still disabled, role and marker added" \
  "$RC $(first_admin_account_state) $(first_admin_summary) $(first_admin_roles) $(first_admin_marker | grep -c .)" \
  "0 $beforehand False None None None None [] admin,default-roles-cubebi 1"
reset_first_admin; make_beforehand_owner true
beforehand="$(first_admin_account_state)"; run_driver; show "$OUT"
check "beforehand and enabled: representation and credential unchanged, role and marker added" \
  "$RC $(first_admin_account_state) $(first_admin_roles) $(first_admin_marker | grep -c .)" "0 $beforehand admin,default-roles-cubebi 1"
OIDC_PASSWORD="$OIDC_NEW_PASSWORD"
flow "{$DEMO,$BI,\"username\":\"owner\",\"profile\":{\"email\":\"owner@example.invalid\",\"firstName\":\"CubeBI\",\"lastName\":\"Owner\"}}"; r="$R_OUT"
check "the beforehand user's own password still signs in through the standard flow" \
  "$(printf '%s' "$r" | jget login.redirect.code) $(printf '%s' "$r" | jget token.status)" "true 200"
sleep 1.2
OIDC_PASSWORD="$CUBEBI_FIRST_ADMIN_PASSWORD"
flow "{$DEMO,$BI,\"username\":\"owner\",\"token\":false}"; r="$R_OUT"
check "the test value is refused once (more than a second later), because the driver did not reset it" \
  "$(printf '%s' "$r" | jget login.redirect.code) $(printf '%s' "$r" | jget login.page.loginForm)" "null true"

echo "Case FA4: a failed marker read is never taken for absent"
kcq delete "users/$(first_admin_id)" -r cubebi </dev/null >/dev/null
run_driver "$IMG_FAIL" -e "KCADM_FAIL_ON=attributes(cubebi_first_admin)"; show "$OUT"
check "marker set, user deleted, marker read fails: non-zero and no user created" \
  "$([ "$RC" -ne 0 ] && echo non-zero) $(first_admin_id | grep -c . || true) $(first_admin_marker | grep -c .)" "non-zero 0 1"

echo "Case FA5: a finished first sign-in changes the password, answers VERIFY_PROFILE, and returns roles [admin]"
drop_attribute cubebi cubebi_first_admin
run_driver; show "$OUT"
check "with no marker and no owner, a fresh temporary owner is created" "$RC $(first_admin_summary)" \
  "0 True None None None None ['UPDATE_PASSWORD', 'VERIFY_PROFILE']"
OWNER_ACCOUNT="$(first_admin_account_state)"; OWNER_ROLES="$(first_admin_roles)"; OWNER_MARKER="$(first_admin_marker)"
run_driver; show "$OUT"
check "its second run changes neither account, credential, roles nor marker" \
  "$(first_admin_account_state) $(first_admin_roles) $(first_admin_marker)" "$OWNER_ACCOUNT $OWNER_ROLES $OWNER_MARKER"
OIDC_PASSWORD="$CUBEBI_FIRST_ADMIN_PASSWORD"
flow "{$DEMO,$BI,\"username\":\"owner\",\"newPasswords\":[\"new\"],\"profile\":{\"email\":\"owner@example.invalid\",\"firstName\":\"CubeBI\",\"lastName\":\"Owner\"}}"; r="$R_OUT"
check "the first password reaches update-password; the combined page asks for the missing profile field, which is then answered" \
  "$(printf '%s' "$r" | jget login.passwordUpdate) $(printf '%s' "$r" | jget login.profileUpdate.done) $(printf '%s' "$r" | jget login.redirect.code) $(printf '%s' "$r" | jget token.status)" \
  '[{"answer": "new", "status": 200, "messages": ["Please specify this field."], "done": false}] true true 200'
check "the completed sign-in's ID token has exactly roles [admin]" "$(printf '%s' "$r" | jget token.idToken.roles)" '["admin"]'
check "the marker and user id survive the completed sign-in" "$(first_admin_marker)" "$OWNER_MARKER"
OIDC_PASSWORD="$OIDC_NEW_PASSWORD"
flow "{$DEMO,$BI,\"username\":\"owner\"}"; r="$R_OUT"
check "the new password really replaced the first one: a fresh standard flow needs no update/profile and redeems a code" \
  "$(printf '%s' "$r" | jget login.passwordUpdate) $(printf '%s' "$r" | jget login.profileUpdate) $(printf '%s' "$r" | jget login.redirect.code) $(printf '%s' "$r" | jget token.status)" \
  "null null true 200"

echo "Case FA6: no name in the driver's SECRET_VARS reaches a versioned script"
run_driver "$IMG_SECRET_ENV"; show "$OUT"
check "0009's guard fails on any secret variable; the driver exits 0 because it unsets every one" \
  "$RC $(has "$OUT" "0009_test_secret_environment.sh: recorded") $(first_admin_marker)" "0 yes $OWNER_MARKER"
OIDC_PASSWORD="$DEMO_USERS_PASSWORD"

echo "Case K: the demo users (scripts/seed-users.sh, unforced, as on a copy and in CI); a second run changes nothing"
check "before the seed, no demo user exists" "$(kcq get users -r cubebi -q search=demo- --fields username --format csv --noquotes </dev/null | grep -c . || true)" 0
seed --unforced; show "$OUT"
check "it exits 0 and creates the 17 demo users without a forced password change, each with its country, group and role" \
  "$RC $(has "$OUT" "created now: 17 (without a password change") $(has "$OUT" "every demo user is enabled, with its country, its group and its role")" "0 yes yes"
check "  ... each also with Keycloak's default roles (default-roles-cubebi), as a user made in the console gets them" \
  "$(kcq get roles/default-roles-cubebi/users -r cubebi -q max=1000 --fields username --format csv --noquotes </dev/null | grep -c '^demo-' || true)" 17
check "  ... one per country of the sample warehouse, one in finance, one per role" \
  "$(kcq get users -r cubebi -q search=demo- --fields username --format csv --noquotes </dev/null | LC_ALL=C sort | paste -sd' ' -)" \
  "demo-admin demo-ae demo-bh demo-de demo-developer demo-eg demo-explorer demo-finance demo-fr demo-gb demo-jo demo-kw demo-om demo-qa demo-sa demo-us demo-viewer"
U1="$(users_state)"
seed --unforced; show "$OUT"
check "a second run exits 0, creating nothing" "$RC $(has "$OUT" "created now: 0; there already: 17 (not changed)")" "0 yes"
check "  ... and changes nothing (users, ids, creation times, credentials, finance, roles)" "$(users_state)" "$U1"

check "  ... demo-admin is in all-countries, beside owner (plan 1.4 package 2)" "$(ac_members)" "demo-admin,owner"

# ---- Plan 1.4 package 2: the realm script 0005_all_countries.sh on a realm that already has its people ------------------
# 0005 runs once per realm; these cases run it again by dropping its record and, first, that of 0006 (with FA6's 0009
# record dropped too, 0006 is the newest script, and a pending 0005 below an applied 0006 would make the driver exit 3),
# so 0005 and 0006 are pending again without a gap; 0006 then runs again on a realm already at its target. On the realm
# the cases above left: a first-administrator marker naming owner, and demo-admin.
OWNER_ID="$(first_admin_id)"; ADMIN_ID="$(uid_of demo-admin)"; MARKER_NOW="$(first_admin_marker)"
drop_attribute cubebi cubebi_script_0009
check "(the record of FA6's test script 0009 removed again, so that 0006 is the newest)" "$(rec_count ' 0009 ')" 0
echo "Case AC1: with the marker, its account and demo-admin outside the group, 0005 adds both"
ac_out "$OWNER_ID"; ac_out "$ADMIN_ID"
check "(owner and demo-admin taken out of all-countries)" "$(ac_members)" ""
drop_attribute cubebi cubebi_script_0006; drop_attribute cubebi cubebi_script_0005
run_driver; show "$OUT"
check "exit 0, 0005 recorded again, adding the first administrator (by the marker's id) and demo-admin; 0006 recorded again, admin events already on" \
  "$RC $(has "$OUT" "0005: group all-countries existed; first administrator added; demo-admin added.") $(has "$OUT" "0005_all_countries.sh: recorded") $(has "$OUT" "0006: admin events of realm cubebi on (they were on)") $(has "$OUT" "0006_admin_events.sh: recorded")" "0 yes yes yes yes"
check "  ... both read back as members" "$(ac_members)" "demo-admin,owner"
echo "Case AC2: a second run of 0005 changes nothing"
S_IDS="$(state ids)"; U1="$(users_state)"
drop_attribute cubebi cubebi_script_0006; drop_attribute cubebi cubebi_script_0005
run_driver; show "$OUT"
check "exit 0, both already members, nothing added" \
  "$RC $(has "$OUT" "0005: group all-countries existed; first administrator already; demo-admin already.") $(ac_members)" "0 yes demo-admin,owner"
check "  ... the realm (export, settings, records, profile, master, secret) and the demo users are unchanged" "$(state ids) $(users_state)" "$S_IDS $U1"
echo "Case AC3: a marker that names a deleted account adds no first administrator"
tmp_id="$(printf '{"username":"apitest-realm-gone","enabled":false}' | kcq create users -r cubebi -f - -i)"
kcq delete "users/$tmp_id" -r cubebi </dev/null >/dev/null
kcq update realms/cubebi -s "attributes.cubebi_first_admin=2026-01-01T00:00:00Z $tmp_id" </dev/null >/dev/null
ac_out "$OWNER_ID"
drop_attribute cubebi cubebi_script_0006; drop_attribute cubebi cubebi_script_0005
run_driver; show "$OUT"
check "exit 0: 0005 says the marker's account no longer exists, and adds nobody in its place (owner, not the marker's account, stays out)" \
  "$RC $(has "$OUT" "the marker's account no longer exists; demo-admin already.") $(ac_members)" "0 yes demo-admin"
kcq update realms/cubebi -s "attributes.cubebi_first_admin=$MARKER_NOW" </dev/null >/dev/null
check "(the marker put back as it was)" "$(first_admin_marker)" "$MARKER_NOW"
echo "Case AC4: a failed read of the marker's account stops 0005 unrecorded; the next run adds the account"
drop_attribute cubebi cubebi_script_0006; drop_attribute cubebi cubebi_script_0005
run_driver "$IMG_FAIL" -e "KCADM_FAIL_ON=get users/$OWNER_ID -r"; show "$OUT"
check "non-zero, 0005 failed and is not recorded, owner not added" \
  "$([ "$RC" -ne 0 ] && echo non-zero) $(has "$OUT" "0005: the first administrator's account could not be read") $(has "$OUT" "0005_all_countries.sh failed") $(rec_count '^cubebi 0005 ') $(ac_members)" \
  "non-zero yes yes 0 demo-admin"
run_driver; show "$OUT"
check "the next run applies 0005, adds the first administrator and records it, and 0006 after it" \
  "$RC $(has "$OUT" "first administrator added") $(rec_count '^cubebi 0005 ') $(rec_count '^cubebi 0006 ') $(ac_members)" "0 yes 1 1 demo-admin,owner"
echo "Case AC5: an owner and no marker: the driver's step 6 puts the adopted account in all-countries"
ac_out "$OWNER_ID"; drop_attribute cubebi cubebi_first_admin
run_driver; show "$OUT"
check "exit 0, step 6 adopted owner (user existed: yes), put it in the group and wrote a marker naming it" \
  "$RC $(has "$OUT" "role admin and group all-countries present (user existed: yes)") $(ac_members) $(first_admin_marker | awk '{print $NF}')" \
  "0 yes demo-admin,owner $OWNER_ID"

# Plan 1.7 package 3 (D-1.7-g, D-1.7-k, D-1.7-l): what realm cubebi's admin events hold, read in the keycloak database
# after the cases above made group memberships (the seed, the driver's first administrator, 0005, the AC cases) and other
# changes, and after this case disables and re-enables a user of its own. Only counts and the strings "true" and
# "false" come back, never a name, an e-mail or an id.
# AE_SCAN_SQL: one row "<group-membership events>|<of them with allowed details>|<of them with the username alone>|
# <user updates with details>|<of them with allowed details>|<other events with details>|<with a representation>|<all>"
# over realm cubebi's events, plus the rows of the text ae_scan puts in place of the placeholder :extra (the refusal
# cases' made-up events; nothing for the real scan). A details_json that is not a JSON object makes the query fail, which fails the check.
AE_SCAN_SQL="with ev as (
  select e.resource_type as rt, e.operation_type as op, e.details_json as dj, e.representation as rep
  from admin_event_entity e join realm r on r.id = e.realm_id where r.name = 'cubebi'
  :extra
), k as (
  select ev.*, coalesce((select string_agg(x, ',' order by x) from json_object_keys(ev.dj::json) x), '') as keys from ev
)
select count(*) filter (where rt = 'GROUP_MEMBERSHIP'),
  count(*) filter (where rt = 'GROUP_MEMBERSHIP' and dj is not null and keys in ('email,username', 'username')),
  count(*) filter (where rt = 'GROUP_MEMBERSHIP' and dj is not null and keys = 'username'),
  count(*) filter (where rt = 'USER' and op = 'UPDATE' and dj is not null),
  count(*) filter (where rt = 'USER' and op = 'UPDATE' and dj is not null and keys = 'previous_enabled,updated_enabled'
    and dj::json->>'previous_enabled' in ('true', 'false') and dj::json->>'updated_enabled' in ('true', 'false')),
  count(*) filter (where dj is not null and rt <> 'GROUP_MEMBERSHIP' and not (rt = 'USER' and op = 'UPDATE')),
  count(*) filter (where rep is not null), count(*)
from k;"
# ae_scan [<extra rows>]: AE_SCAN_SQL's row, the SQL sent on stdin (the made-up rows hold double quotes), or "unreadable".
ae_scan() {
  local out sql="${AE_SCAN_SQL%%:extra*}${1:-}${AE_SCAN_SQL#*:extra}"
  out="$(printf '%s\n' "$sql" | docker exec -i "$DB" psql -X -q -v ON_ERROR_STOP=1 -U cubebi_admin -d keycloak -At 2>/dev/null)" || out=""
  [[ "$out" =~ ^[0-9]+(\|[0-9]+){7}$ ]] && echo "$out" || echo unreadable
}
# ae_verdict <scan>: "pass" when every group-membership event has {email, username} or {username}, every user update
# with details has exactly {previous_enabled, updated_enabled} with "true" or "false", no other event has details, none
# a representation, and there are both group-membership events and user updates with details; else "fail (<scan>)".
ae_verdict() {
  local gm gm_ok gm_name ue ue_ok other rep all
  IFS='|' read -r gm gm_ok gm_name ue ue_ok other rep all <<<"$1"
  if [[ "$1" != unreadable ]] && [ "$gm" -gt 0 ] && [ "$gm" = "$gm_ok" ] && [ "$ue" -gt 0 ] && [ "$ue" = "$ue_ok" ] &&
     [ "$other" = 0 ] && [ "$rep" = 0 ]; then echo pass; else echo "fail ($1)"; fi
}
echo "Case AE3: no representation; details only on group-membership events (the username, and the e-mail when the user has one) and on a user's enabled change (its old and new value)"
ae_uid="$(printf '{"username":"apitest-realm-ae3","email":"apitest-realm-ae3@example.invalid","enabled":true}' | kcq create users -r cubebi -f - -i)"
[[ "$ae_uid" =~ ^[0-9a-f-]{36}$ ]] || ae_uid=""
ae_enabled() { kcq get "users/$ae_uid" -r cubebi --fields enabled --format csv --noquotes </dev/null; }
kcq update "users/$ae_uid" -r cubebi -s enabled=false </dev/null >/dev/null; ae_off="$(ae_enabled)"
kcq update "users/$ae_uid" -r cubebi -s enabled=true </dev/null >/dev/null; ae_on="$(ae_enabled)"
check "a user of the test's own (apitest-realm-ae3, with an e-mail) created, disabled and enabled again through the admin API" \
  "$([ -n "$ae_uid" ] && echo created) $ae_off $ae_on" "created false true"
[ -z "$ae_uid" ] || kcq delete "users/$ae_uid" -r cubebi </dev/null >/dev/null
check "  ... and deleted again" "$(kcq get users -r cubebi -q username=apitest-realm-ae3 -q exact=true --fields id --format csv --noquotes </dev/null | grep -c . || true)" 0
ae_flips="$([ -n "$ae_uid" ] && docker exec "$DB" psql -X -U cubebi_admin -d keycloak -Atc "select string_agg(
    coalesce(e.details_json::json->>'previous_enabled', '-') || '>' || coalesce(e.details_json::json->>'updated_enabled', '-'),
    ' ' order by e.admin_event_time, e.id)
  from admin_event_entity e join realm r on r.id = e.realm_id
  where r.name = 'cubebi' and e.resource_type = 'USER' and e.operation_type = 'UPDATE' and e.resource_path = 'users/$ae_uid'" 2>/dev/null)"
check "  ... its two updates are recorded as user updates with the enabled flag's old and new value: true>false, then false>true (D-1.7-l)" \
  "${ae_flips:-none}" "true>false false>true"
AE_NOW="$(ae_scan)"
IFS='|' read -r ae_gm _ ae_gm_name ae_ue _ _ _ ae_all <<<"$AE_NOW"
echo "  ....  ${ae_all:-?} admin events of realm cubebi: ${ae_gm:-?} group-membership events (${ae_gm_name:-?} with the username alone: users without an e-mail), ${ae_ue:-?} user updates with details"
check "every group-membership event has details {email, username} or {username} (D-1.7-k), every user update with details has {previous_enabled, updated_enabled} with \"true\" or \"false\" (D-1.7-l), no other event has details, none a representation (D-1.7-g), and both kinds are there" \
  "$(ae_verdict "$AE_NOW")" pass
# The refusal cases: the same scan with one made-up event added (in the query only; nothing is written). Each must turn
# the verdict to fail on a scan that was read (an unreadable scan counts as "unreadable", not as "fail", so a broken
# query cannot pass them), except the last, where the query itself must fail. The first two add an allowed event and
# must keep it at pass: the controls that the made-up rows reach the scan.
while IFS='~' read -r want what row; do
  got="$(ae_scan "union all $row")"
  check "  ... made-up event added, $want: $what" \
    "$(case "$got" in unreadable) echo unreadable ;; *) case "$(ae_verdict "$got")" in pass) echo pass ;; *) echo fail ;; esac ;; esac)" "$want"
done <<'CASES'
pass~(control) a user update from false to true~select 'USER', 'UPDATE', '{"previous_enabled":"false","updated_enabled":"true"}', null
pass~(control) a group-membership event with the username alone~select 'GROUP_MEMBERSHIP', 'CREATE', '{"username":"x"}', null
fail~a group-membership event with a third key (firstName)~select 'GROUP_MEMBERSHIP', 'CREATE', '{"email":"x@example.invalid","firstName":"x","username":"x"}', null
fail~a group-membership event without details~select 'GROUP_MEMBERSHIP', 'DELETE', null, null
fail~a user update whose details also hold email~select 'USER', 'UPDATE', '{"email":"x@example.invalid","previous_enabled":"true","updated_enabled":"false"}', null
fail~a user update with one of the two keys~select 'USER', 'UPDATE', '{"updated_enabled":"false"}', null
fail~a user update whose old value is neither "true" nor "false"~select 'USER', 'UPDATE', '{"previous_enabled":"yes","updated_enabled":"false"}', null
fail~a user update with empty details~select 'USER', 'UPDATE', '{}', null
fail~a user creation with details~select 'USER', 'CREATE', '{"username":"x"}', null
fail~a client update with the enabled keys~select 'CLIENT', 'UPDATE', '{"previous_enabled":"true","updated_enabled":"false"}', null
fail~a user update with a representation~select 'USER', 'UPDATE', null, '{"username":"x"}'
unreadable~details that are not a JSON object~select 'USER', 'UPDATE', '["previous_enabled"]', null
CASES

echo "Case L: a direct grant is refused, by admin-cli and by bi-platform (G1 review of package 2, S4)"
OIDC_CLIENT_SECRET=""
flow "{$DEMO,\"username\":\"demo-ae\",\"clientId\":\"admin-cli\",\"directGrant\":true}"; r="$R_OUT"
check "admin-cli of realm cubebi, a demo user's right password: 400 unauthorized_client, no token" \
  "$(printf '%s' "$r" | jget directGrant.status) $(printf '%s' "$r" | jget directGrant.error) $(printf '%s' "$r" | jget directGrant.token)" "400 unauthorized_client false"
OIDC_CLIENT_SECRET="$KEYCLOAK_PLATFORM_CLIENT_SECRET"
flow "{$DEMO,\"username\":\"demo-ae\",\"clientId\":\"bi-platform\",\"directGrant\":true}"; r="$R_OUT"
check "bi-platform with its secret, the same: 400 unauthorized_client, no token" \
  "$(printf '%s' "$r" | jget directGrant.status) $(printf '%s' "$r" | jget directGrant.error) $(printf '%s' "$r" | jget directGrant.token)" "400 unauthorized_client false"

echo "Case M: demo users sign in through the standard flow; several sign-ins in a row are not locked out"
for i in 1 2 3; do
  flow "{$DEMO,$BI,\"username\":\"demo-fr\"}"; r="$R_OUT"
  check "demo-fr, sign-in $i of 3 with the right password: a code, redeemed; not asked for a one-time code" \
    "$(printf '%s' "$r" | jget login.redirect.code) $(printf '%s' "$r" | jget token.status) $(printf '%s' "$r" | jget login.otpAsked)" "true 200 null"
done
# A user in no group gets no claim groups at all (not an empty list): epic 1.4 must read a missing claim as "no group".
check "  ... the ID token: country France, no claim groups (the user is in no group), roles [viewer]" \
  "$(printf '%s' "$r" | jget token.idToken.country) $(printf '%s' "$r" | jget token.idToken.groups) $(printf '%s' "$r" | jget token.idToken.roles)" "France null [\"viewer\"]"
check "  ... and the brute-force detection holds nothing against demo-fr (not disabled, no failure)" "$(brute demo-fr)" "False 0"
flow "{$DEMO,$BI,\"username\":\"demo-finance\"}"; r="$R_OUT"
check "demo-finance: the ID token carries groups [finance], country United Arab Emirates, roles [viewer]" \
  "$(printf '%s' "$r" | jget token.idToken.groups) $(printf '%s' "$r" | jget token.idToken.country) $(printf '%s' "$r" | jget token.idToken.roles)" "[\"finance\"] United Arab Emirates [\"viewer\"]"
flow "{$DEMO,$BI,\"username\":\"demo-admin\"}"; r="$R_OUT"
check "demo-admin: roles [admin]" "$(printf '%s' "$r" | jget token.idToken.roles)" "[\"admin\"]"

echo "Case N: wrong passwords lock a demo user out, and the lockout ends as configured (5 failures, 60 s)"
# The failures are more than a second apart, so the quick-login check (1000 ms) does not lock first.
for i in 1 2 3 4; do sleep 1.2; flow "{$DEMO,$BI,\"username\":\"demo-ae\",\"wrongPassword\":true,\"token\":false}"; done
check "after 4 wrong passwords demo-ae is not locked out (disabled, failures)" "$(brute demo-ae)" "False 4"
sleep 1.2; flow "{$DEMO,$BI,\"username\":\"demo-ae\",\"wrongPassword\":true,\"token\":false}"; t5=$SECONDS
check "after the 5th: locked out (disabled, 5 failures), until 60 s after the last failure" \
  "$(brute demo-ae) $(kcq get "attack-detection/brute-force/users/$(uid_of demo-ae)" -r cubebi </dev/null | python3 -I -c 'import json,sys; d=json.load(sys.stdin); print(d["failedLoginNotBefore"] - d["lastFailure"] // 1000)')" "True 5 60"
flow "{$DEMO,$BI,\"username\":\"demo-ae\",\"token\":false}"; r="$R_OUT"
check "  ... the right password is refused while locked out: no code, the login page says only 'Invalid username or password.'" \
  "$(printf '%s' "$r" | jget login.redirect) $(printf '%s' "$r" | jget login.page.loginForm) $(printf '%s' "$r" | jget login.page.messages)" \
  "null true [\"Invalid username or password.\"]"
wait_s=$((t5 + 63 - SECONDS)); [ "$wait_s" -le 0 ] || { echo "  ....  waiting $wait_s s for the lockout to end"; sleep "$wait_s"; }
flow "{$DEMO,$BI,\"username\":\"demo-ae\"}"; r="$R_OUT"
check "after 60 s the lockout has ended: the right password signs in (a code, redeemed)" \
  "$(printf '%s' "$r" | jget login.redirect.code) $(printf '%s' "$r" | jget token.status)" "true 200"
check "  ... and the failures are cleared (not disabled, no failure)" "$(brute demo-ae)" "False 0"

# The count to the permanent lockout (G2 review of epic 1.2, S1): at the realm's own numbers the waits before the 20th
# failure add up to 30 minutes, so on this throwaway realm only waitIncrementSeconds is lowered to 1 s (the waits are
# then 1, 2 and 3 s; every other value stays 0003's, the quick-login check included, so each failure comes more than
# a second after the lockout before it ends). Keycloak counts exactly as at 60 s: the wait is waitIncrementSeconds
# times the failures divided by 5, and each positive wait is a temporary lockout.
echo "Case N, continued: the 19th wrong password in a row leaves the user enabled, the 20th disables it (maxTemporaryLockouts 15)"
kcq update realms/cubebi -s waitIncrementSeconds=1 </dev/null >/dev/null
check "  (on this test realm only, waitIncrementSeconds lowered to 1 s)" \
  "$(kcq get realms/cubebi --fields waitIncrementSeconds,maxTemporaryLockouts,failureFactor --format csv --noquotes </dev/null)" "1,15,5"
# lockouts <user>: "<enabled> <failures> <temporary lockouts>": the user's own enabled flag and Keycloak's counts.
lockouts() {
  printf '%s %s' "$(kcq get "users/$(uid_of "$1")" -r cubebi --fields enabled --format csv --noquotes </dev/null)" \
    "$(kcq get "attack-detection/brute-force/users/$(uid_of "$1")" -r cubebi </dev/null | python3 -I -c '
import json,sys; d=json.load(sys.stdin); print(d.get("numFailures"), d.get("numTemporaryLockouts"))' 2>/dev/null || echo unreadable)"
}
# wrong_once <user>: one sign-in with a wrong password; its output is kept for case R and checked to bring no code.
wrong_once() {
  local out err
  out="$(oidc "{$DEMO,$BI,\"username\":\"$1\",\"wrongPassword\":true,\"token\":false}" 2>"$OIDC_ERR")" || true
  err="$(cat "$OIDC_ERR")"; : >"$OIDC_ERR"; ALL_OUTPUT+="$out"$'\n'"$err"$'\n'
  [ "$(printf '%s' "$out" | jget login.redirect)" = null ] || echo "    (a wrong password brought a code: $(printf '%s' "$out" | jget login.redirect))"
}
n=0
while [ "$n" -lt 19 ]; do
  n=$((n + 1)); wrong_once demo-us
  sleep "$((n / 5 + 1)).2"   # past the lockout this failure caused (n/5 s), and more than the quick-login second
done
check "after 19 wrong passwords in a row demo-us is still enabled, with 19 failures and 15 temporary lockouts" "$(lockouts demo-us)" "true 19 15"
wrong_once demo-us
check "the 20th disables demo-us (a 16th lockout, more than 15)" "$(lockouts demo-us | cut -d' ' -f1)" false
sleep 4.5
flow "{$DEMO,$BI,\"username\":\"demo-us\",\"token\":false}"; r="$R_OUT"
check "  ... and its right password is refused after the waits are over: no code" "$(printf '%s' "$r" | jget login.redirect)" null
kcq update "users/$(uid_of demo-us)" -r cubebi -s enabled=true </dev/null >/dev/null
kcq delete "attack-detection/brute-force/users/$(uid_of demo-us)" -r cubebi </dev/null >/dev/null
kcq update realms/cubebi -s waitIncrementSeconds=60 </dev/null >/dev/null
flow "{$DEMO,$BI,\"username\":\"demo-us\"}"; r="$R_OUT"
check "an administrator enables demo-us again (and clears its failures): it signs in; the realm's wait is back at 60 s" \
  "$(printf '%s' "$r" | jget login.redirect.code) $(kcq get realms/cubebi --fields waitIncrementSeconds --format csv --noquotes </dev/null)" "true 60"

echo "Case O: the password policy; the forced password change is the seed's default"
uid="$(uid_of demo-developer)"
# pw_reset <made-up value>: the administrator sets demo-developer's password; prints Keycloak's message key, or
# "accepted". kcadm.sh's own messages are kept here (kcq drops them).
pw_reset() {
  local err
  err="$(printf '{"type":"password","temporary":false,"value":"%s"}' "$1" | KC_CLI_PASSWORD="$KEYCLOAK_ADMIN_PASSWORD" docker exec -i -e KC_CLI_PASSWORD "$KC" \
    /opt/keycloak/bin/kcadm.sh update "users/$uid/reset-password" -r cubebi -f - --no-config --server http://localhost:8080/auth \
    --realm master --user "$ADMIN_USER" 2>&1 >/dev/null)" && { echo accepted; return; }
  ALL_OUTPUT+="$err"$'\n'
  printf '%s' "$err" | grep -oE '\[[A-Za-z]+\]' | tail -n 1
}
check "the administrator sets demo-developer's password to 10 characters, to its user name, to its e-mail: each refused by the policy" \
  "$(pw_reset Made-up-10) $(pw_reset demo-developer) $(pw_reset demo-developer@example.invalid)" \
  "[invalidPasswordMinLengthMessage] [invalidPasswordNotUsernameMessage] [invalidPasswordNotEmailMessage]"
flow "{$DEMO,$BI,\"username\":\"demo-developer\"}"; r="$R_OUT"
check "  ... and the password is unchanged (demo-developer still signs in with it)" "$(printf '%s' "$r" | jget login.redirect.code)" true
kcq delete "users/$(uid_of demo-viewer)" -r cubebi </dev/null >/dev/null
seed; show "$OUT"
check "the seed without options (forced) creates the missing demo-viewer with a forced password change, and changes no other user" \
  "$RC $(has "$OUT" "created now: 1 (with a forced password change") $(has "$OUT" "there already: 16 (not changed)") $(kcq get "users/$(uid_of demo-viewer)" -r cubebi </dev/null | python3 -I -c 'import json,sys; print(json.load(sys.stdin)["requiredActions"])')" \
  "0 yes yes ['UPDATE_PASSWORD']"
flow "{$DEMO,$BI,\"username\":\"demo-viewer\",\"email\":\"demo-viewer@example.invalid\",\"newPasswords\":[\"short\",\"email\",\"current\",\"new\"]}"; r="$R_OUT"
check "demo-viewer signs in and must change the password: 10 characters, the e-mail and the current one are refused with the policy's messages" \
  "$(printf '%s' "$r" | python3 -I -c '
import json,sys; d=json.load(sys.stdin)["login"].get("passwordUpdate") or []
print(" | ".join("%s: %s" % (a["answer"], ", ".join(a["messages"]) or "-") for a in d))')" \
  "short: Invalid password: minimum length 12. | email: Invalid password: must not be equal to the email. | current: Invalid password: must not be equal to any of last 3 passwords. | new: -"
check "  ... a new password that meets the policy completes the sign-in (a code, redeemed)" \
  "$(printf '%s' "$r" | jget login.redirect.code) $(printf '%s' "$r" | jget token.status)" "true 200"
OIDC_PASSWORD="$OIDC_NEW_PASSWORD"
flow "{$DEMO,$BI,\"username\":\"demo-viewer\"}"; r="$R_OUT"
check "  ... and the next sign-in with the new password asks for no change" \
  "$(printf '%s' "$r" | jget login.redirect.code) $(printf '%s' "$r" | jget login.passwordUpdate)" "true null"
OIDC_PASSWORD="$DEMO_USERS_PASSWORD"

echo "Case P: a user with a one-time code set up is asked for it (the default conditional second factor)"
kcq update "users/$(uid_of demo-explorer)" -r cubebi -s 'requiredActions=["CONFIGURE_TOTP"]' </dev/null >/dev/null
flow "{$DEMO,$ACCOUNT,\"username\":\"demo-explorer\",\"otp\":\"setup\",\"token\":false}"; r="$R_OUT"
check "demo-explorer (asked by the administrator to set one up) sets up a one-time code at the sign-in and gets a code" \
  "$(printf '%s' "$r" | jget login.otpSetupForm) $(printf '%s' "$r" | jget login.otpSetup.status) $(printf '%s' "$r" | jget login.redirect.code)" "true 302 true"
check "  ... signing in again (a new browser): after the password it is asked for the code; a wrong one is refused" \
  "$(printf '%s' "$r" | jget second.login.otpAsked) $(printf '%s' "$r" | jget second.login.otpWrong.code) $(printf '%s' "$r" | jget second.login.otpWrong.messages)" \
  "true false [\"Invalid authenticator code.\"]"
check "  ... and the right one completes the sign-in (a code, redeemed)" \
  "$(printf '%s' "$r" | jget second.login.redirect.code) $(printf '%s' "$r" | jget second.token.status)" "true 200"
check "  ... the administrator sees an otp credential for demo-explorer" \
  "$(kcq get "users/$(uid_of demo-explorer)/credentials" -r cubebi </dev/null | python3 -I -c 'import json,sys; print(sorted(c["type"] for c in json.load(sys.stdin)))')" "['otp', 'password']"

echo "Case Q: a user cannot change country or leave finance through the account API"
flow "{$DEMO,$ACCOUNT,\"username\":\"demo-finance\",\"account\":{\"country\":\"Elsewhere\",\"leaveGroups\":true}}"; r="$R_OUT"
check "demo-finance, with its own token: country read, the change refused (400, read-only), country unchanged" \
  "$(printf '%s' "$r" | jget account.read) $(printf '%s' "$r" | jget account.countryBefore) $(printf '%s' "$r" | jget account.update) $(has "$(printf '%s' "$r" | jget account.updateError)" error-user-attribute-read-only) $(printf '%s' "$r" | jget account.countryAfter)" \
  "200 [\"United Arab Emirates\"] 400 yes [\"United Arab Emirates\"]"
check "  ... its groups [/finance]; leaving it is refused (no such endpoint, not a success), still in finance" \
  "$(printf '%s' "$r" | jget account.groupsBefore) $(printf '%s' "$r" | python3 -I -c 'import json,sys; l=(json.load(sys.stdin).get("account") or {}).get("leave"); print("refused" if l and all(s >= 400 for s in l) else "not refused %s" % l)') $(printf '%s' "$r" | jget account.groupsAfter)" \
  "[\"/finance\"] refused [\"/finance\"]"
check "  ... and the administrator reads demo-finance in finance with country United Arab Emirates" \
  "$(kcq get "users/$(uid_of demo-finance)/groups" -r cubebi --fields name --format csv --noquotes </dev/null) $(kcq get "users/$(uid_of demo-finance)" -r cubebi </dev/null | python3 -I -c 'import json,sys; print(json.load(sys.stdin)["attributes"]["country"])')" \
  "finance ['United Arab Emirates']"

fi

echo "Case R: no secret in any log or output"
check "Keycloak's log holds none" "$(leaks "$(docker logs "$KC" 2>&1)")" 0
check "Postgres's log (logging as cubebi-db) holds none" "$(leaks "$(docker logs "$DB" 2>&1)")" 0
check "the outputs of the setup, every driver run and every sign-in hold none" "$(leaks "$ALL_OUTPUT")" 0

echo
echo "Realm tests: $passes passed, $failures failed."
[ "$failures" -eq 0 ]
