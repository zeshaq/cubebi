#!/bin/bash
# cubebi-realm (ADRs 0022 and 0023; decision D-1.2-c): the one-shot realm driver, run with the image cubebi-realm:local
# after cubebi-keycloak is healthy, on every `docker compose up`. cubebi-proxy starts only after it has exited with 0.
#
# What a run does, in this order:
#   0. Checks the versioned realm scripts built into the image beside this file (NNNN_<name>.json or .sh), before it
#      asks Keycloak anything: names, one file per version, the realm each one names, and the rules for .json scripts
#      (below). A problem stops the run (exit 2) with nothing changed.
#   1. Signs in to master as the permanent administrator (KEYCLOAK_ADMIN_USERNAME, password KEYCLOAK_ADMIN_PASSWORD).
#      When that is refused, signs in as the temporary bootstrap admin (KEYCLOAK_BOOTSTRAP_ADMIN_USERNAME and _PASSWORD:
#      Keycloak creates it only on its first start, or `kc.sh bootstrap-admin` creates it with Keycloak stopped), then
#      creates the permanent administrator if it is missing, sets its password from the environment, gives it master's
#      admin role, and signs in as it. When both are refused, stops with a non-zero exit and the rotation path.
#   2. Reads the records of every realm (the attributes cubebi_script_NNNN = "sha256:<hex> <file name>") and compares
#      them with the scripts. It refuses (exit 3, nothing changed) when an applied script's checksum or name differs,
#      when a realm records a version no script in the image has (it was set up by newer code), or when a script that
#      was never applied is numbered below the newest applied one.
#   3. Removes every temporary admin from master (Keycloak marks them with the attribute is_temporary_admin).
#   4. Applies each pending script in order and, in the same run, records its version and checksum as an attribute of
#      the realm it applies to (of master for a script that names master). Before the script it reads that realm's
#      records (a failed read stops the run, nothing applied); after it, and before writing the script's own record, it
#      reads them again: a script that removed a record stops the run unrecorded, so the next run applies the scripts
#      whose records are gone, and this one, again instead of refusing (G1 review of package 2, S3). It then reads the
#      new record back. A script that fails is not recorded and runs again next time, so every script must be
#      idempotent (it ends in the same realm when it runs again after stopping half-way).
#        .json  a realm representation in Keycloak's own format, which creates its realm: it must be the first script of
#               that realm and may not name master. When the realm does not exist it is created from the whole file
#               (one request, so Keycloak creates all of it or nothing). When it exists (the run that created it stopped
#               before its record), its top-level settings are applied with `update --merge` (so an `attributes` map
#               is merged into the realm's attributes and never replaces them, review pass 2 S6) and the groups,
#               roles, clients and identity providers it lacks are added (partial import, existing ones skipped).
#        .sh    everything after that: a bash script run with the helpers below and REALM set, without any password or
#               secret in its environment. Its first line names its realm: "# realm: <name>".
#   5. Per-install reconciliation (rule 4 of the 1.2 plan), on every run, after the scripts: master's frontendUrl is the
#      admin console's public base URL (KEYCLOAK_ADMIN_URL); the client bi-platform of realm cubebi gets its redirect
#      URI (CUBEBI_PUBLIC_URL/api/auth/callback), its post-logout redirect (CUBEBI_PUBLIC_URL/) and its secret
#      (KEYCLOAK_PLATFORM_CLIENT_SECRET). Each is read back.
#   6. Creates realm cubebi's first administrator owner once, when cubebi_first_admin is absent. An existing owner is
#      never reset or enabled; the admin role is added if missing, the account is put in the group all-countries (made
#      by the realm script 0005; plan 1.4 package 2, ADR 0030) if it is not there, and the marker (time and user id) is
#      written last. Once the marker exists the account is never changed, even if deleted, disabled or renamed (on a
#      realm that had its marker before 0005, 0005 adds the marker's account to all-countries once).
#
# Secrets (rule 1 of the 1.2 plan): kcadm.sh signs in with KC_CLI_PASSWORD in its environment (never --password), and a
# password or secret reaches the server only in a JSON body read from stdin (-f -), built with shell builtins; no
# password or secret is on any command line or printed. kcadm.sh keeps its signed-in token in a configuration file on a
# tmpfs mount (KCADM_CONFIG_DIR), removed when this script exits, so nothing survives the container.
#
# Environment: KEYCLOAK_URL (inside the network, http://keycloak:8080/auth), KEYCLOAK_ADMIN_URL, CUBEBI_PUBLIC_URL (the
# app's public base URL, http://127.0.0.1:18450 on the live stack), KEYCLOAK_ADMIN_USERNAME, KEYCLOAK_ADMIN_PASSWORD,
# KEYCLOAK_BOOTSTRAP_ADMIN_USERNAME, KEYCLOAK_BOOTSTRAP_ADMIN_PASSWORD, KEYCLOAK_PLATFORM_CLIENT_SECRET,
# CUBEBI_FIRST_ADMIN_PASSWORD (the once-only owner of realm cubebi), KCADM_CONFIG_DIR (default /run/cubebi-kcadm,
# which must be a tmpfs mount).
set -euo pipefail
umask 077

KCADM=/opt/keycloak/bin/kcadm.sh
SCRIPTS_DIR=/opt/cubebi/realm
SECRET_VARS=(KEYCLOAK_ADMIN_PASSWORD KEYCLOAK_BOOTSTRAP_ADMIN_PASSWORD KEYCLOAK_DIRECTORY_CLIENT_SECRET KEYCLOAK_PLATFORM_CLIENT_SECRET CUBEBI_FIRST_ADMIN_PASSWORD)
say() { printf 'cubebi-realm: %s\n' "$*"; }
die() { printf 'cubebi-realm: %s\n' "$1" >&2; exit "${2:-1}"; }

# ---- Inputs ----------------------------------------------------------------------------------------------------------
for v in KEYCLOAK_URL KEYCLOAK_ADMIN_URL CUBEBI_PUBLIC_URL KEYCLOAK_ADMIN_USERNAME KEYCLOAK_ADMIN_PASSWORD \
  KEYCLOAK_BOOTSTRAP_ADMIN_USERNAME KEYCLOAK_BOOTSTRAP_ADMIN_PASSWORD KEYCLOAK_DIRECTORY_CLIENT_SECRET KEYCLOAK_PLATFORM_CLIENT_SECRET CUBEBI_FIRST_ADMIN_PASSWORD; do
  [ -n "${!v:-}" ] || die "$v is empty or unset; nothing was changed." 2
done
for v in "${SECRET_VARS[@]}"; do
  [[ ! "${!v}" =~ [[:cntrl:]] ]] || die "$v holds a control character; nothing was changed." 2
done
[[ "$KEYCLOAK_DIRECTORY_CLIENT_SECRET" =~ ^[A-Za-z0-9._~-]{32,}$ && "$KEYCLOAK_DIRECTORY_CLIENT_SECRET" != "$KEYCLOAK_PLATFORM_CLIENT_SECRET" ]] ||
  die "KEYCLOAK_DIRECTORY_CLIENT_SECRET must be independent and at least 32 URL-safe characters." 2
[[ "$KEYCLOAK_PLATFORM_CLIENT_SECRET" =~ ^[A-Za-z0-9._~-]{32,}$ ]] ||
  die "KEYCLOAK_PLATFORM_CLIENT_SECRET must be at least 32 letters, digits or . _ ~ - (scripts/init-env.sh makes one); nothing was changed." 2
[ "${#CUBEBI_FIRST_ADMIN_PASSWORD}" -ge 20 ] && [ "${#CUBEBI_FIRST_ADMIN_PASSWORD}" -le 128 ] ||
  die "CUBEBI_FIRST_ADMIN_PASSWORD must hold 20 to 128 characters; nothing was changed." 2
[ "$CUBEBI_FIRST_ADMIN_PASSWORD" != owner ] ||
  die "CUBEBI_FIRST_ADMIN_PASSWORD must not equal the user name owner; nothing was changed." 2
[[ "$KEYCLOAK_URL" =~ ^http://[a-z0-9.-]+:[0-9]+/auth$ ]] || die "KEYCLOAK_URL must look like http://<host>:<port>/auth." 2
[[ "$KEYCLOAK_ADMIN_URL" =~ ^https?://[A-Za-z0-9.-]+(:[0-9]+)?/auth$ ]] ||
  die "KEYCLOAK_ADMIN_URL must look like http://<host>:<port>/auth (the admin console's public base URL)." 2
[[ "$CUBEBI_PUBLIC_URL" =~ ^https?://[A-Za-z0-9.-]+(:[0-9]+)?$ ]] ||
  die "CUBEBI_PUBLIC_URL must look like http://<host>:<port> (the app's public base URL, no path)." 2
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

# ---- 0. The versioned scripts in the image ----------------------------------------------------------------------------
# S_VER, S_FILE, S_REALM, S_SUM, S_KIND: one entry per script, in version order.
S_VER=(); S_FILE=(); S_REALM=(); S_SUM=(); S_KIND=()
declare -A SEEN_VER=() FIRST_OF_REALM=()
shopt -s nullglob
entries=("$SCRIPTS_DIR"/*)
shopt -u nullglob
for path in "${entries[@]}"; do
  f="${path##*/}"
  [ "$f" = driver.sh ] && continue
  [ -f "$path" ] && [ ! -L "$path" ] || die "$f in $SCRIPTS_DIR is not a regular file; nothing was changed." 2
  [[ "$f" =~ ^([0-9]{4})_[a-z0-9_]+\.(json|sh)$ ]] ||
    die "$f in $SCRIPTS_DIR is not a realm script (NNNN_<lower-case name>.json or .sh); nothing was changed." 2
  ver="${BASH_REMATCH[1]}"; kind="${BASH_REMATCH[2]}"
  [ "$ver" != 0000 ] || die "$f: version 0000 is not allowed; nothing was changed." 2
  [ -z "${SEEN_VER[$ver]:-}" ] || die "two scripts have version $ver (${SEEN_VER[$ver]} and $f); nothing was changed." 2
  SEEN_VER[$ver]="$f"
  if [ "$kind" = json ]; then
    first="$(sed -n 1p "$path")"; second="$(sed -n 2p "$path")"
    [[ "$first" = "{" && "$second" =~ ^[[:space:]]*\"realm\"[[:space:]]*:[[:space:]]*\"([a-z][a-z0-9-]*)\"[[:space:]]*,[[:space:]]*$ ]] ||
      die "$f must start with a line '{' and then the line '\"realm\": \"<name>\",'; nothing was changed." 2
  else
    [[ "$(sed -n 1p "$path")" =~ ^#\ realm:\ ([a-z][a-z0-9-]*)$ ]] ||
      die "$f must start with the line '# realm: <name>'; nothing was changed." 2
  fi
  realm="${BASH_REMATCH[1]}"
  # A script may not write the driver's own records.
  ! grep -q 'cubebi_script_' "$path" || die "$f names a record attribute (cubebi_script_...); nothing was changed." 2
  S_VER+=("$ver"); S_FILE+=("$f"); S_REALM+=("$realm"); S_KIND+=("$kind")
  S_SUM+=("sha256:$(sha256sum <"$path" | cut -c1-64)")
done
# The glob is sorted, so the scripts are in version order. A .json script creates its realm: it is the first script of
# that realm, and never master's (master exists before any script runs).
for i in "${!S_VER[@]}"; do
  r="${S_REALM[$i]}"
  if [ "${S_KIND[$i]}" = json ]; then
    [ "$r" != master ] || die "${S_FILE[$i]}: a .json script creates its realm and cannot name master; write it as .sh. Nothing was changed." 2
    [ -z "${FIRST_OF_REALM[$r]:-}" ] ||
      die "${S_FILE[$i]}: a .json script must be the first script of realm $r (${FIRST_OF_REALM[$r]} comes before it); write later changes as .sh. Nothing was changed." 2
  fi
  [ -n "${FIRST_OF_REALM[$r]:-}" ] || FIRST_OF_REALM[$r]="${S_FILE[$i]}"
done
say "versioned realm scripts in the image: ${#S_VER[@]}${S_FILE[*]:+ (${S_FILE[*]})}."

# ---- kcadm.sh helpers (exported for the .sh scripts) ---------------------------------------------------------------------
kc() { "$KCADM" "$@" --config "$CFG" </dev/null; }
# kc_in <arguments...>: kcadm.sh with a JSON body on stdin (-f - among the arguments).
kc_in() { "$KCADM" "$@" --config "$CFG"; }
# realm_update <realm>: applies the JSON on stdin to the realm's top-level settings, merged into what is there (an
# attributes map is merged, never replaces the realm's attributes; review pass 2 S6). Scripts use this, never a plain
# `update realms/<realm> -f -`, which would replace the attributes and with them the driver's records.
realm_update() { "$KCADM" update "realms/$1" --merge -f - --config "$CFG"; }
# json_str <text>: the text as a JSON string (backslash and double quote escaped; control characters were refused).
json_str() { local s="$1"; s="${s//\\/\\\\}"; s="${s//\"/\\\"}"; printf '"%s"' "$s"; }
export KCADM CFG
export -f kc kc_in realm_update json_str say die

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

# records <realm>: the realm's records, one per line, "NNNN <value>", sorted. Fails when the realm cannot be read.
records() {
  local out
  out="$(kc get "realms/$1")" || return 1
  printf '%s\n' "$out" | grep -oE '"cubebi_script_[0-9]{4}" *: *"[^"]*"' |
    sed -E 's/^"cubebi_script_([0-9]{4})" *: *"([^"]*)"$/\1 \2/' | LC_ALL=C sort || true
}
# The once-only first-administrator marker. Empty means absent; a failed read is never that answer.
first_admin_marker() { kc get realms/cubebi --fields 'attributes(cubebi_first_admin)' --format csv --noquotes; }
first_admin_ids() { kc get users -r cubebi -q username=owner -q exact=true --fields id --format csv --noquotes; }
first_admin_roles() { kc get "users/$1/role-mappings/realm" -r cubebi --fields name --format csv --noquotes | LC_ALL=C sort; }
# all_countries_id: the id of realm cubebi's top-level group /all-countries (realm script 0005), or nothing.
all_countries_id() {
  local out
  out="$(kc get groups -r cubebi -q search=all-countries -q exact=true --fields id,path --format csv --noquotes)" || return 1
  local id path
  while IFS=, read -r id path; do [ "$path" != /all-countries ] || printf '%s\n' "$id"; done <<<"$out"
}
first_admin_groups() { kc get "users/$1/groups" -r cubebi --fields id --format csv --noquotes; }
# realm_exists <realm>: 0 it exists, 1 it does not, 2 it could not be read.
realm_exists() {
  local out
  if out="$(kc get "realms/$1" --fields realm --format csv --noquotes 2>&1)"; then
    [ "$out" = "$1" ] && return 0
    return 2
  fi
  case "$out" in *"Resource not found"* | *"Realm not found"* | *"404"*) return 1 ;; esac
  return 2
}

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
  kc update "users/$ids" -r master -s enabled=true >/dev/null
  printf '{"type":"password","temporary":false,"value":%s}' "$(json_str "$KEYCLOAK_ADMIN_PASSWORD")" |
    kc_in update "users/$ids/reset-password" -r master -f - >/dev/null
  kc add-roles -r master --uusername "$ADMIN" --rolename admin
  say "set the password of $ADMIN from the environment and gave it master's admin role."
  rc=0; sign_in "$ADMIN" "$KEYCLOAK_ADMIN_PASSWORD" || rc=$?
  [ "$rc" -eq 0 ] || die "the administrator $ADMIN still cannot sign in ($LAST)."
  say "signed in to master as the administrator $ADMIN."
fi

# ---- 2. The records against the scripts (read only) ----------------------------------------------------------------------
realms="$(kc get realms --fields realm --format csv --noquotes)" || die "the list of realms could not be read; nothing was changed."
declare -A APPLIED=()
max_applied=0000
for r in $realms; do
  rec="$(records "$r")" || die "the records of realm $r could not be read; nothing was changed."
  while read -r ver value; do
    [ -n "$ver" ] || continue
    i=-1
    for j in "${!S_VER[@]}"; do if [ "${S_VER[$j]}" = "$ver" ]; then i=$j; break; fi; done
    if [ "$i" -lt 0 ]; then
      die "realm $r records script $ver ($value), which this image does not have: it was set up by newer code. Deploy that code, or restore the keycloak backup. Nothing was changed." 3
    fi
    [ "${S_REALM[$i]}" = "$r" ] ||
      die "realm $r records script $ver, but ${S_FILE[$i]} applies to realm ${S_REALM[$i]}. Nothing was changed." 3
    [ "$value" = "${S_SUM[$i]} ${S_FILE[$i]}" ] ||
      die "the applied script $ver has changed since it was applied (recorded '$value', the image has '${S_SUM[$i]} ${S_FILE[$i]}'). An applied script is never edited: put it back and add a new script. Nothing was changed." 3
    APPLIED[$ver]=1
    [[ "$ver" > "$max_applied" ]] && max_applied="$ver"
  done <<<"$rec"
done
pending=()
for i in "${!S_VER[@]}"; do
  [ -n "${APPLIED[${S_VER[$i]}]:-}" ] && continue
  [[ "${S_VER[$i]}" > "$max_applied" ]] ||
    die "${S_FILE[$i]} was never applied but is numbered below the newest applied script ($max_applied); give it a number above. Nothing was changed." 3
  pending+=("$i")
done
say "scripts applied before this run: ${#APPLIED[@]}; pending: ${#pending[@]}."

# ---- 3. No temporary admin is left -------------------------------------------------------------------------------------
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

# ---- 4. The pending scripts --------------------------------------------------------------------------------------------
for i in "${pending[@]}"; do
  f="${S_FILE[$i]}"; r="${S_REALM[$i]}"; path="$SCRIPTS_DIR/$f"
  # The realm's records before the script. A realm that does not exist yet has none; any other failed read stops the
  # run with nothing applied, so the comparison below never passes for want of something to compare (note 2 of the G1
  # review of package 2).
  ex=0; realm_exists "$r" || ex=$?
  case "$ex" in
    0) before="$(records "$r")" || die "the records of realm $r could not be read before $f; $f is not applied."
       if [ "$r" = cubebi ]; then
         before_first="$(first_admin_marker)" || die "the first-administrator marker of realm $r could not be read before $f; $f is not applied."
       else before_first=""; fi ;;
    1) before=""; before_first="" ;;
    *) die "realm $r could not be read; $f is not applied." ;;
  esac
  if [ "${S_KIND[$i]}" = json ]; then
    case "$ex" in
      1) kc_in create realms -f - <"$path" >/dev/null || die "$f could not create realm $r; it is not recorded and runs again next time."
         say "$f: created realm $r." ;;
      0) realm_update "$r" <"$path" >/dev/null || die "$f could not update realm $r; it is not recorded and runs again next time."
         kc_in create partialImport -r "$r" -s ifResourceExists=SKIP -o -f - <"$path" >/dev/null ||
           die "$f: the partial import into realm $r failed; it is not recorded and runs again next time."
         say "$f: realm $r existed without this script's record; its settings were applied and what it lacked was added." ;;
    esac
  else
    # The script runs with the helpers, REALM and kcadm.sh's signed-in configuration, but without any secret.
    env -u KC_CLI_PASSWORD $(printf -- '-u %s ' "${SECRET_VARS[@]}") REALM="$r" \
      bash -c 'set -euo pipefail; source "$1" >/dev/null' "cubebi-realm $f" "$path" ||
      die "$f failed; it is not recorded and runs again next time (it must be idempotent)."
    say "$f: applied to realm $r."
  fi
  # A script for master may change what master's tokens look like (its frontendUrl, and with it the issuer), so the
  # driver signs in again before it records the script.
  if [ "$r" = master ]; then
    rc=0; sign_in "$ADMIN" "$KEYCLOAK_ADMIN_PASSWORD" || rc=$?
    [ "$rc" -eq 0 ] || die "the administrator could not sign in after $f ($LAST); $f is not recorded and runs again next time."
  fi
  # Every record the realm held before the script must still be there before the script's own record is written (S3 of
  # the G1 review of package 2): a script that removed one is not recorded, so the next run finds the lost scripts
  # pending and applies them again (each is idempotent) instead of refusing on a gap below a recorded version.
  now="$(records "$r")" || die "the records of realm $r could not be read after $f; $f is not recorded and runs again next time."
  if [ "$r" = cubebi ]; then
    now_first="$(first_admin_marker)" || die "the first-administrator marker of realm $r could not be read after $f; $f is not recorded."
    [ "$now_first" = "$before_first" ] ||
      die "$f changed the first-administrator marker of realm $r (only the driver's reconciliation may change it); $f is not recorded."
  fi
  while read -r line; do
    [ -z "$line" ] || printf '%s\n' "$now" | grep -qxF -- "$line" ||
      die "$f removed the record '$line' of realm $r (a script must change attributes with realm_update, never replace them); $f is not recorded. The next run applies again the scripts whose records are gone, and $f with them: take $f out or fix it first."
  done <<<"$before"
  kc update "realms/$r" -s "attributes.cubebi_script_${S_VER[$i]}=${S_SUM[$i]} $f" >/dev/null
  after="$(records "$r")" || die "the records of realm $r could not be read back after $f."
  if [ "$r" = cubebi ]; then
    now_first="$(first_admin_marker)" || die "the first-administrator marker of realm $r could not be read back after $f."
    [ "$now_first" = "$before_first" ] || die "recording $f changed the first-administrator marker of realm $r."
  fi
  printf '%s\n' "$after" | grep -qxF -- "${S_VER[$i]} ${S_SUM[$i]} $f" || die "the record of $f did not reach realm $r."
  while read -r line; do
    [ -z "$line" ] || printf '%s\n' "$after" | grep -qxF -- "$line" ||
      die "writing the record of $f removed the record '$line' of realm $r."
  done <<<"$before"
  say "$f: recorded in realm $r (${S_SUM[$i]:0:19}...)."
done

# ---- 5. Per-install reconciliation -------------------------------------------------------------------------------------
# master's frontendUrl.
kc update realms/master -s "attributes.frontendUrl=$KEYCLOAK_ADMIN_URL" >/dev/null
# The issuer changes with frontendUrl, so the token signed in before is no longer accepted: sign in again, which also
# proves the administrator can sign in after the change, and read the value back.
rc=0; sign_in "$ADMIN" "$KEYCLOAK_ADMIN_PASSWORD" || rc=$?
[ "$rc" -eq 0 ] || die "the administrator could not sign in after master's frontendUrl was set ($LAST)."
got="$(kc get realms/master --fields 'attributes(frontendUrl)' --format csv --noquotes)"
[ "$got" = "$KEYCLOAK_ADMIN_URL" ] || die "master's frontendUrl reads back as '$got', not '$KEYCLOAK_ADMIN_URL'."
say "master's frontendUrl is $KEYCLOAK_ADMIN_URL."

# The client bi-platform of realm cubebi: redirect URI, post-logout redirect and secret, from the environment. Each is
# written only when it differs (setting the secret again would change its creation time on every run), then all three
# are read back. The secret is compared in memory and never printed.
REDIRECT="$CUBEBI_PUBLIC_URL/api/auth/callback"; POST_LOGOUT="$CUBEBI_PUBLIC_URL/"
cid="$(kc get clients -r cubebi -q clientId=bi-platform --fields id --format csv --noquotes)" ||
  die "the client bi-platform of realm cubebi could not be read."
[ -n "$cid" ] && [ "$(printf '%s\n' "$cid" | wc -l)" -eq 1 ] || die "realm cubebi has no single client bi-platform."
# client_state: "<redirect URIs, comma-separated> <post-logout ok: yes|no> <secret ok: yes|no>".
client_state() {
  local uris client sec p=no k=no
  uris="$(kc get "clients/$cid" -r cubebi --fields redirectUris --format csv --noquotes)" || return 1
  client="$(kc get "clients/$cid" -r cubebi)" || return 1
  sec="$(kc get "clients/$cid/client-secret" -r cubebi)" || return 1
  if printf '%s\n' "$client" | grep -qF "\"post.logout.redirect.uris\" : \"$POST_LOGOUT\""; then p=yes; fi
  if [[ "$sec" == *"\"value\" : $(json_str "$KEYCLOAK_PLATFORM_CLIENT_SECRET")"* ]]; then k=yes; fi
  printf '%s %s %s' "${uris// /%20}" "$p" "$k"
}
now="$(client_state)" || die "the client bi-platform could not be read."
read -r uris post sec_ok <<<"$now"
body=""; changed=()
if [ "$uris" != "$REDIRECT" ]; then body="\"redirectUris\":[$(json_str "$REDIRECT")]"; changed+=("redirect URI"); fi
if [ "$post" != yes ]; then
  body="${body:+$body,}\"attributes\":{\"post.logout.redirect.uris\":$(json_str "$POST_LOGOUT")}"; changed+=("post-logout redirect")
fi
if [ "$sec_ok" != yes ]; then
  body="${body:+$body,}\"secret\":$(json_str "$KEYCLOAK_PLATFORM_CLIENT_SECRET")"; changed+=(secret)
fi
if [ -n "$body" ]; then
  printf '{%s}' "$body" | kc_in update "clients/$cid" -r cubebi --merge -f - >/dev/null
fi
unset body
now="$(client_state)" || die "the client bi-platform could not be read back."
[ "$now" = "$REDIRECT yes yes" ] ||
  die "bi-platform reads back as redirect URIs '${now%% *}', post-logout redirect and secret as expected: ${now#* } (wanted '$REDIRECT yes yes')."
say "bi-platform: redirect URI $REDIRECT, post-logout redirect $POST_LOGOUT, secret from KEYCLOAK_PLATFORM_CLIENT_SECRET (changed: ${changed[*]:-nothing})."
# directory client: begin
directory_id="$(kc get clients -r cubebi -q clientId=bi-directory --fields id --format csv --noquotes)"
[[ "$directory_id" =~ ^[0-9a-f-]{36}$ ]] || die "Expected a single bi-directory client."
directory_matches() {
  local secret
  secret="$(kc get "clients/$directory_id/client-secret" -r cubebi)" || die "Cannot read bi-directory secret."
  [[ "$secret" == *"\"value\" : $(json_str "$KEYCLOAK_DIRECTORY_CLIENT_SECRET")"* ]]
}
if ! directory_matches; then
  printf '{"secret":%s}' "$(json_str "$KEYCLOAK_DIRECTORY_CLIENT_SECRET")" |
    kc_in update "clients/$directory_id" -r cubebi --merge -f - >/dev/null
  directory_matches || die "Failed to configure bi-directory."
fi
# directory client: end


# ---- 6. The once-only first administrator of realm cubebi (plan 1.3 package 4, revision 10/11) -------------------------
# The marker is written last and holds the creation time and user id. Once present, deleting, disabling or renaming the
# account is never undone. With no marker, an existing owner is never reset or enabled: only its missing admin role and
# the marker are added. Every failed read stops rather than being mistaken for an absent marker, user or role.
marker="$(first_admin_marker)" || die "the first-administrator marker of realm cubebi could not be read; nothing was changed by this step."
if [ -n "$marker" ]; then
  say "the first administrator of realm cubebi was already created; the account is left as it is."
else
  ids="$(first_admin_ids)" || die "the exact search for user owner in realm cubebi failed; nothing was changed by this step."
  [ "$(printf '%s\n' "$ids" | grep -c .)" -le 1 ] || die "realm cubebi has more than one user named exactly owner; nothing was changed by this step."
  existed=no
  if [ -z "$ids" ]; then
    printf '{"username":"owner","enabled":true,"credentials":[{"type":"password","temporary":true,"value":%s}],"requiredActions":["UPDATE_PASSWORD","VERIFY_PROFILE"]}' \
      "$(json_str "$CUBEBI_FIRST_ADMIN_PASSWORD")" | kc_in create users -r cubebi -f - >/dev/null ||
      die "the first administrator owner could not be created."
    ids="$(first_admin_ids)" || die "the first administrator was created, but its id could not be read back."
    [ "$(printf '%s\n' "$ids" | grep -c .)" -eq 1 ] || die "the exact user owner did not read back once after creation."
    say "created the first administrator owner in realm cubebi, with a temporary password and profile completion required."
  else
    existed=yes
    say "user owner already existed in realm cubebi; its password, enabled state and required actions are left unchanged."
  fi
  roles="$(first_admin_roles "$ids")" || die "the realm role mappings of user owner could not be read; no role or marker was written."
  if ! printf '%s\n' "$roles" | grep -qx admin; then
    kc add-roles -r cubebi --uid "$ids" --rolename admin >/dev/null || die "the admin role could not be given to user owner; the marker was not written."
  fi
  roles="$(first_admin_roles "$ids")" || die "the realm role mappings of user owner could not be read back; the marker was not written."
  printf '%s\n' "$roles" | grep -qx admin || die "the admin role of user owner did not read back; the marker was not written."
  # The group all-countries (plan 1.4 package 2, ADR 0030): the first administrator sees every country's rows through
  # it. 0005 created the group before this step; a realm without it stops here, with no marker written.
  gid="$(all_countries_id)" || die "the groups of realm cubebi could not be read; the marker was not written."
  [[ "$gid" =~ ^[0-9a-f-]{36}$ ]] ||
    die "realm cubebi has no single group /all-countries (the realm script 0005 creates it); the marker was not written."
  groups="$(first_admin_groups "$ids")" || die "the groups of user owner could not be read; the marker was not written."
  if ! printf '%s\n' "$groups" | grep -qxF -- "$gid"; then
    kc update "users/$ids/groups/$gid" -r cubebi -n >/dev/null ||
      die "user owner could not be put in the group all-countries; the marker was not written."
  fi
  groups="$(first_admin_groups "$ids")" || die "the groups of user owner could not be read back; the marker was not written."
  printf '%s\n' "$groups" | grep -qxF -- "$gid" ||
    die "user owner's membership of all-countries did not read back; the marker was not written."
  marker="$(date -u +%Y-%m-%dT%H:%M:%SZ) $ids"
  printf '{"attributes":{"cubebi_first_admin":%s}}' "$(json_str "$marker")" | realm_update cubebi >/dev/null ||
    die "the first-administrator marker could not be written."
  got="$(first_admin_marker)" || die "the first-administrator marker could not be read back."
  [ "$got" = "$marker" ] || die "the first-administrator marker did not read back as written."
  say "first administrator owner: role admin and group all-countries present (user existed: $existed); the once-only marker was written and read back."
fi
unset marker ids roles groups gid got existed
say "done."
