#!/bin/bash
# cubebi-realm (ADR 0022; decision D-1.2-c): the one-shot realm driver, run with the image cubebi-realm:local after
# cubebi-keycloak is healthy, on every `docker compose up`. cubebi-proxy starts only after it has exited with code 0.
#
# Package 1 of the 1.2 plan gives it the per-install reconciliation of realm master (rule 4), run on every run:
#   1. Sign in to master as the permanent administrator (KEYCLOAK_ADMIN_USERNAME, password KEYCLOAK_ADMIN_PASSWORD).
#      When that is refused, sign in as the temporary bootstrap admin (KEYCLOAK_BOOTSTRAP_ADMIN_USERNAME and _PASSWORD:
#      Keycloak creates it only on its first start, or `kc.sh bootstrap-admin` creates it with Keycloak stopped), then
#      create the permanent administrator if it is missing, set its password from the environment, give it master's
#      admin role, and sign in as it. When both are refused, stop with a non-zero exit and the rotation path.
#   2. Remove every temporary admin from master (Keycloak marks them with the attribute is_temporary_admin).
#   3. Set master's frontendUrl to the admin console's public base URL (KEYCLOAK_ADMIN_URL), so the console on the admin
#      listener signs in through that listener and never through the sign-in listener; read it back.
# The versioned realm scripts (package 2) will run between 1 and 2; this driver refuses to run if it finds one, rather
# than ignore it.
#
# Secrets (rule 1 of the 1.2 plan): kcadm.sh signs in with KC_CLI_PASSWORD in its environment (never --password), and a
# password reaches the server only in a JSON body read from stdin (-f -), built with shell builtins; no password is on
# any command line or printed. kcadm.sh keeps its signed-in token in a configuration file on a tmpfs mount
# (KCADM_CONFIG_DIR), removed when this script exits, so nothing survives the container.
#
# Environment: KEYCLOAK_URL (inside the network, http://keycloak:8080/auth), KEYCLOAK_ADMIN_URL,
# KEYCLOAK_ADMIN_USERNAME, KEYCLOAK_ADMIN_PASSWORD, KEYCLOAK_BOOTSTRAP_ADMIN_USERNAME,
# KEYCLOAK_BOOTSTRAP_ADMIN_PASSWORD, KCADM_CONFIG_DIR (default /run/cubebi-kcadm, which must be a tmpfs mount).
set -euo pipefail
umask 077

KCADM=/opt/keycloak/bin/kcadm.sh
say() { printf 'cubebi-realm: %s\n' "$*"; }
die() { printf 'cubebi-realm: %s\n' "$1" >&2; exit "${2:-1}"; }

# ---- Inputs ----------------------------------------------------------------------------------------------------------
for v in KEYCLOAK_URL KEYCLOAK_ADMIN_URL KEYCLOAK_ADMIN_USERNAME KEYCLOAK_ADMIN_PASSWORD \
  KEYCLOAK_BOOTSTRAP_ADMIN_USERNAME KEYCLOAK_BOOTSTRAP_ADMIN_PASSWORD; do
  [ -n "${!v:-}" ] || die "$v is empty or unset; nothing was changed." 2
done
for v in KEYCLOAK_ADMIN_PASSWORD KEYCLOAK_BOOTSTRAP_ADMIN_PASSWORD; do
  [[ ! "${!v}" =~ [[:cntrl:]] ]] || die "$v holds a control character; nothing was changed." 2
done
[[ "$KEYCLOAK_URL" =~ ^http://[a-z0-9.-]+:[0-9]+/auth$ ]] || die "KEYCLOAK_URL must look like http://<host>:<port>/auth." 2
[[ "$KEYCLOAK_ADMIN_URL" =~ ^https?://[A-Za-z0-9.-]+(:[0-9]+)?/auth$ ]] ||
  die "KEYCLOAK_ADMIN_URL must look like http://<host>:<port>/auth (the admin console's public base URL)." 2
ADMIN="$KEYCLOAK_ADMIN_USERNAME"; BOOT="$KEYCLOAK_BOOTSTRAP_ADMIN_USERNAME"
for u in "$ADMIN" "$BOOT"; do
  [[ "$u" =~ ^[a-z0-9][a-z0-9._-]*$ ]] || die "the user name '$u' is not a plain lower-case name." 2
done
[ "$ADMIN" != "$BOOT" ] || die "the administrator and the bootstrap admin must have different names." 2

# kcadm.sh's configuration (its signed-in token) only on a tmpfs mount.
CFG_DIR="${KCADM_CONFIG_DIR:-/run/cubebi-kcadm}"
[ -d "$CFG_DIR" ] && [ -w "$CFG_DIR" ] || die "$CFG_DIR is not a writable folder; nothing was changed." 2
fstype=""
while read -r _ mnt type _; do if [ "$mnt" = "$CFG_DIR" ]; then fstype="$type"; fi; done </proc/mounts
[ "$fstype" = tmpfs ] || die "$CFG_DIR is not a tmpfs mount (got '${fstype:-none}'); kcadm.sh's token must not reach a disk." 2
CFG="$CFG_DIR/kcadm.config"
trap 'rm -f -- "$CFG"' EXIT

# Versioned realm scripts arrive in package 2 of the 1.2 plan; this driver does not apply them yet.
shopt -s nullglob
scripts=(/opt/cubebi/realm/[0-9][0-9][0-9][0-9]_*)
shopt -u nullglob
[ "${#scripts[@]}" -eq 0 ] || die "found versioned realm scripts (${scripts[*]##*/}), which this driver cannot apply yet; nothing was changed." 2

# ---- kcadm.sh helpers ------------------------------------------------------------------------------------------------
kc() { "$KCADM" "$@" --config "$CFG" </dev/null; }
# kc_in <arguments...>: kcadm.sh with a JSON body on stdin (-f - among the arguments).
kc_in() { "$KCADM" "$@" --config "$CFG"; }
# json_str <text>: the text as a JSON string (backslash and double quote escaped; control characters were refused).
json_str() { local s="$1"; s="${s//\\/\\\\}"; s="${s//\"/\\\"}"; printf '"%s"' "$s"; }

# sign_in <user> <password>: 0 signed in; 1 the credentials were refused; 2 Keycloak could not be asked (after retries).
# The password reaches kcadm.sh only as KC_CLI_PASSWORD in its environment.
LAST=""
sign_in() {
  local i out
  for i in $(seq 1 10); do
    if out="$(KC_CLI_PASSWORD="$2" "$KCADM" config credentials --server "$KEYCLOAK_URL" --realm master --user "$1" \
      --config "$CFG" </dev/null 2>&1)"; then
      return 0
    fi
    LAST="$(printf '%s' "$out" | tail -n 1)"
    case "$out" in *"Invalid user credentials"* | *invalid_grant* | *"Account disabled"* | *"not fully set up"*) return 1 ;; esac
    sleep 3
  done
  return 2
}

# user_ids <username>: the ids of master's users with exactly that name, one per line.
user_ids() { kc get users -r master -q username="$1" -q exact=true --fields id --format csv --noquotes; }

# ---- 1. Sign in --------------------------------------------------------------------------------------------------------
rc=0; sign_in "$ADMIN" "$KEYCLOAK_ADMIN_PASSWORD" || rc=$?
if [ "$rc" -eq 0 ]; then
  say "signed in to master as the administrator $ADMIN."
elif [ "$rc" -eq 2 ]; then
  die "could not reach Keycloak at $KEYCLOAK_URL to sign in ($LAST); nothing was changed."
else
  say "the administrator $ADMIN could not sign in ($LAST); trying the temporary bootstrap admin $BOOT."
  rc=0; sign_in "$BOOT" "$KEYCLOAK_BOOTSTRAP_ADMIN_PASSWORD" || rc=$?
  if [ "$rc" -ne 0 ]; then
    say "the bootstrap admin $BOOT could not sign in either ($LAST)." >&2
    say "If KEYCLOAK_ADMIN_PASSWORD was changed in .env alone: change the administrator's password in the admin console" >&2
    say "first and then in .env, or create a temporary admin with 'kc.sh bootstrap-admin user' while Keycloak is stopped" >&2
    say "(ADR 0022, 'Rotating the administrator's password', and docs/runbooks/rebuild.md); then deploy again." >&2
    die "Nothing was changed."
  fi
  say "signed in to master as the bootstrap admin $BOOT."
  ids="$(user_ids "$ADMIN")"
  if [ -z "$ids" ]; then
    printf '{"username":%s,"enabled":true}' "$(json_str "$ADMIN")" | kc_in create users -r master -f - >/dev/null
    ids="$(user_ids "$ADMIN")"
    [ -n "$ids" ] || die "the administrator $ADMIN could not be created."
    say "created the administrator $ADMIN in master."
  fi
  [ "$(printf '%s\n' "$ids" | wc -l)" -eq 1 ] || die "more than one user named $ADMIN in master."
  kc update "users/$ids" -r master -s enabled=true
  printf '{"type":"password","temporary":false,"value":%s}' "$(json_str "$KEYCLOAK_ADMIN_PASSWORD")" |
    kc_in update "users/$ids/reset-password" -r master -f -
  kc add-roles -r master --uusername "$ADMIN" --rolename admin
  say "set the password of $ADMIN from the environment and gave it master's admin role."
  rc=0; sign_in "$ADMIN" "$KEYCLOAK_ADMIN_PASSWORD" || rc=$?
  [ "$rc" -eq 0 ] || die "the administrator $ADMIN still cannot sign in ($LAST)."
  say "signed in to master as the administrator $ADMIN."
fi

# ---- 2. No temporary admin is left -------------------------------------------------------------------------------------
# temp_admin_ids: the ids of every temporary admin (the bootstrap admin by name, and every user Keycloak marks
# is_temporary_admin), one per line, sorted. Each search is captured with its exit status, and a failed one fails this
# function, so a read that failed is never taken for "none" (G1 review of package 1, S4).
temp_admin_ids() {
  local by_name marked
  by_name="$(user_ids "$BOOT")" || return 1
  marked="$(kc get users -r master -q q=is_temporary_admin:true --fields id --format csv --noquotes)" || return 1
  printf '%s\n%s\n' "$by_name" "$marked" | grep -v '^$' | LC_ALL=C sort -u || true
}
removed=0
found="$(temp_admin_ids)" ||
  die "the search for temporary admins in master failed; none was removed, and one may be left. Deploy again once Keycloak answers."
for id in $found; do
  kc delete "users/$id" -r master
  removed=$((removed + 1))
done
left="$(temp_admin_ids)" ||
  die "the search for temporary admins in master failed after $removed were removed; one may be left. Deploy again once Keycloak answers."
[ -z "$left" ] || die "a temporary admin is still in master after removing it."
say "temporary admins removed from master: $removed (none is left)."

# ---- 3. master's frontendUrl ---------------------------------------------------------------------------------------------
kc update realms/master -s "attributes.frontendUrl=$KEYCLOAK_ADMIN_URL"
# The issuer changes with frontendUrl, so the token signed in before is no longer accepted: sign in again, which also
# proves the administrator can sign in after the change, and read the value back.
rc=0; sign_in "$ADMIN" "$KEYCLOAK_ADMIN_PASSWORD" || rc=$?
[ "$rc" -eq 0 ] || die "the administrator could not sign in after master's frontendUrl was set ($LAST)."
got="$(kc get realms/master --fields 'attributes(frontendUrl)' --format csv --noquotes)"
[ "$got" = "$KEYCLOAK_ADMIN_URL" ] || die "master's frontendUrl reads back as '$got', not '$KEYCLOAK_ADMIN_URL'."
say "master's frontendUrl is $KEYCLOAK_ADMIN_URL."
say "done."
