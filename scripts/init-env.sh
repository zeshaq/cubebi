#!/usr/bin/env bash
# Creates .env with freshly generated secrets, or adds the keys an existing .env lacks. Never overwrites a value.
#
#   ./scripts/init-env.sh                              # a new .env; the sample data ends today
#   SEED_ANCHOR_DATE=2026-12-02 ./scripts/init-env.sh  # a new .env that reproduces the original dataset exactly
#   ./scripts/init-env.sh --add-missing                # an existing .env: append only the keys it lacks (rule 5 of the
#                                                      # 1.2 plan); used before deploying a change that adds keys
#   ./scripts/init-env.sh --self-test                  # --add-missing on made-up files under TMPDIR; no .env touched
#
# --add-missing appends each key of .env.example that the file does not have (present means a line KEY=..., whatever
# its value, even empty), with a generated value, below a dated comment. It never changes, removes or reorders a line
# that is there: the old file is the new file's first part, byte for byte. It writes a temporary file in the same
# folder (mode 600) and renames it over .env (atomic), removes that file when it is interrupted (INT, TERM, HUP), and
# prints key names only, never a value. It refuses, changing nothing: a .env that is missing, not a regular file, or
# a symbolic link; a .env.example that is missing, unreadable or lists no key; a .env that sets a key of
# .env.example in a form other than KEY=... at the start of a line (export KEY=..., an indented line, a space before
# the =, or the YAML-style KEY: value), which Compose reads too, so an appended KEY=... would silently replace its
# value; and a .env whose first bytes are a UTF-8 byte-order mark, which Compose skips, so a key on the first line
# would not be seen here. (Compose's reading of both forms was checked in the source of compose-go v2.10.1, the
# version in Compose v5.1.1: dotenv/parser.go ends a key name at '=' or ':', and dotenv/godotenv.go strips a leading
# byte-order mark before parsing; package 2 of the 1.2 plan.) In this mode
# SEED_ANCHOR_DATE is not taken from the caller's environment: a missing SEED_ANCHOR_DATE is added empty (the sample
# data then ends on the day cubebi-db is first started), so a variable left in the shell cannot change cubebi-db's
# configuration.
#
# Needs: bash, openssl.
set -euo pipefail

# The keys and how a value is made, in the order a new .env lists them. .env.example must list the same keys.
# CUBEJS_SQL_PASSWORD is no longer made (plan 1.4 package 3, task 1.4.10, ADR 0029): Cube's SQL protocol has no login.
# An existing .env keeps the unused key; --add-missing never removes a line.
# The fourteen optional keys of the identity provider (CUBEBI_OIDC_* and CUBEBI_COOKIE_PREFIX, plan 1.4 package 4, ADR
# 0035) are not made here and not added by --add-missing: .env.example lists them commented out, and with none set the
# platform signs people in through CubeBI's own Keycloak as before.
KEYS=(POSTGRES_PASSWORD CUBE_READER_PASSWORD APP_DB_PASSWORD CUBEJS_API_SECRET CUBEBI_INTERNAL_TOKEN
  SEED_ANCHOR_DATE CUBEBI_ALLOWED_HOSTS KEYCLOAK_DB_PASSWORD KEYCLOAK_BOOTSTRAP_ADMIN_PASSWORD KEYCLOAK_ADMIN_PASSWORD
  KEYCLOAK_DIRECTORY_CLIENT_SECRET KEYCLOAK_PLATFORM_CLIENT_SECRET DEMO_USERS_PASSWORD CUBEBI_SESSION_KEY CUBEBI_FIRST_ADMIN_PASSWORD)
rand() { openssl rand -hex "$1"; }
# value_for <key>: a new value for the key (a secret is random; the two settings are empty unless given).
value_for() {
  case "$1" in
    CUBEJS_API_SECRET) rand 48 ;;
    KEYCLOAK_DIRECTORY_CLIENT_SECRET | CUBEBI_INTERNAL_TOKEN | KEYCLOAK_PLATFORM_CLIENT_SECRET) rand 32 ;;
    CUBEBI_SESSION_KEY) rand 32 ;;   # exactly 64 hexadecimal characters: cubebi-platform refuses any other shape
    SEED_ANCHOR_DATE) printf '%s' "${SEED_ANCHOR_DATE:-}" ;;
    CUBEBI_ALLOWED_HOSTS) printf '' ;;
    *) rand 24 ;;
  esac
}
# keys <file>: the keys a file sets (lines KEY=...), sorted.
keys() { grep -oE '^[A-Z][A-Z0-9_]*=' "$1" | tr -d '=' | sort -u; }

# add_missing <env file> <example file>: appends the keys of the example that the env file lacks. Prints the names it
# added, or that none were missing. Returns 1 (changing nothing) on a file it refuses or a key it cannot make.
add_missing() {
  local f="$1" example="$2" k missing=() odd=() tmp dir ex_keys
  if [ -L "$f" ] || [ ! -f "$f" ]; then
    echo "init-env.sh: $f is missing, not a regular file, or a symbolic link; nothing was changed." >&2
    return 1
  fi
  if [ ! -f "$example" ] || [ ! -r "$example" ] || ! ex_keys="$(keys "$example")" || [ -z "$ex_keys" ]; then
    echo "init-env.sh: $example is missing, cannot be read, or lists no key; nothing was changed." >&2
    return 1
  fi
  # Compose skips a UTF-8 byte-order mark at the start of the file; this script would not see a key on that line.
  if [ "$(head -c 3 -- "$f" | od -An -tx1 | tr -d ' \n')" = efbbbf ]; then
    echo "init-env.sh: $f starts with a byte-order mark, which Compose skips but this script does not read;" \
      "save it without one first. Nothing was changed." >&2
    return 1
  fi
  for k in $ex_keys; do
    # A line Compose reads as this key (export, indentation, spaces around = or :, the YAML-style KEY: value) that is
    # not KEY=... at column 0.
    if grep -E "^[[:space:]]*(export[[:space:]]+)?$k[[:space:]]*[=:]" -- "$f" | grep -qvE "^$k="; then odd+=("$k"); fi
    grep -qE "^$k=" -- "$f" || missing+=("$k")
  done
  if [ "${#odd[@]}" -gt 0 ]; then
    echo "init-env.sh: $f sets ${odd[*]} in a form this script does not read (export, indentation, a space around =," \
      "or KEY: value); write each as KEY=value at the start of a line first. Nothing was changed." >&2
    return 1
  fi
  for k in "${missing[@]}"; do
    case " ${KEYS[*]} " in *" $k "*) ;; *) echo "init-env.sh: $example has $k, which this script cannot make; nothing was changed." >&2; return 1 ;; esac
  done
  if [ "${#missing[@]}" -eq 0 ]; then
    echo "No key is missing from $f; nothing was changed."
    return 0
  fi
  # The new lines are made first, so a value that cannot be made stops the run before any file is written.
  local add="" v
  for k in "${missing[@]}"; do
    if [ "$k" = SEED_ANCHOR_DATE ]; then
      v=""   # never from the caller's environment in this mode (see the header)
    else
      v="$(value_for "$k")" || { echo "init-env.sh: could not make a value for $k; nothing was changed." >&2; return 1; }
    fi
    case "$k" in
      SEED_ANCHOR_DATE | CUBEBI_ALLOWED_HOSTS) ;;
      *) [ -n "$v" ] || { echo "init-env.sh: could not make a value for $k; nothing was changed." >&2; return 1; } ;;
    esac
    add+="$k=$v"$'\n'
  done
  dir="$(dirname -- "$f")"
  # An interrupted run removes its temporary file (the .env itself is replaced only by the rename at the end).
  ADD_MISSING_TMP=""
  trap 'rm -f -- "$ADD_MISSING_TMP"; exit 130' INT
  trap 'rm -f -- "$ADD_MISSING_TMP"; exit 143' TERM
  trap 'rm -f -- "$ADD_MISSING_TMP"; exit 129' HUP
  tmp="$(umask 077 && mktemp "$dir/.env.add-missing.XXXXXX")" || { trap - INT TERM HUP; echo "init-env.sh: could not make a temporary file in $dir; nothing was changed." >&2; return 1; }
  ADD_MISSING_TMP="$tmp"
  {
    cat -- "$f" &&
      # A last line without its line end would otherwise run into the first added key.
      if [ -s "$f" ] && [ -n "$(tail -c 1 -- "$f")" ]; then printf '\n'; fi &&
      printf '# Added by scripts/init-env.sh --add-missing on %s.\n%s' "$(date -u +%F)" "$add"
  } >"$tmp" || { rm -f -- "$tmp"; trap - INT TERM HUP; echo "init-env.sh: could not write $tmp; nothing was changed." >&2; return 1; }
  if ! { chmod 600 "$tmp" && mv -f -- "$tmp" "$f"; }; then
    rm -f -- "$tmp"; trap - INT TERM HUP
    echo "init-env.sh: could not put $tmp in place of $f; nothing was changed." >&2
    return 1
  fi
  trap - INT TERM HUP
  echo "Added to $f: ${missing[*]}"
}

self_test() {
  local tmp passes=0 failures=0 out rc before
  ST_TMP="$(mktemp -d "${TMPDIR:-/tmp}/cubebi-init-env-selftest.XXXXXX")"; tmp="$ST_TMP"
  trap 'rm -rf -- "$ST_TMP"' EXIT
  expect() { if [ "$2" = "$3" ]; then echo "  PASS  $1"; passes=$((passes + 1)); else echo "  FAIL  $1 (wanted '$2', got '$3')"; failures=$((failures + 1)); fi; }
  printf 'A=\nB=\nC=\n' >"$tmp/example"
  # The real value_for is kept as real_value_for for the SEED_ANCHOR_DATE case below, the real KEYS as REAL_KEYS for
  # the CUBEBI_SESSION_KEY cases, and this repository's .env.example is read for those.
  eval "real_$(declare -f value_for)"
  REAL_KEYS=("${KEYS[@]}"); ST_EXAMPLE="$(pwd)/.env.example"
  KEYS=(A B C); value_for() { printf 'made-up-value-%s' "$1"; }

  printf '# a comment\nB=keep me\nA=\n' >"$tmp/env"; chmod 600 "$tmp/env"; before="$(cat "$tmp/env"; echo x)"
  rc=0; out="$(add_missing "$tmp/env" "$tmp/example" 2>&1)" || rc=$?
  expect "a missing key is appended" "0 1" "$rc $(grep -c '^C=made-up-value-C$' "$tmp/env")"
  expect "  ... the lines that were there are unchanged, in order, as the file's first part" "yes" \
    "$([ "$(head -n 3 "$tmp/env"; echo x)" = "$before" ] && echo yes || echo no)"
  expect "  ... a key present with an empty value is left alone" "1 A=" "$(grep -c '^A=' "$tmp/env") $(grep '^A=' "$tmp/env")"
  expect "  ... the output names the key and holds no value" "yes no" \
    "$(case "$out" in *"C"*) echo yes ;; *) echo no ;; esac) $(case "$out" in *made-up-value*) echo yes ;; *) echo no ;; esac)"
  expect "  ... the file keeps mode 600" 600 "$(stat -c %a "$tmp/env")"
  expect "  ... and no temporary file is left" 0 "$(find "$tmp" -name '.env.add-missing.*' | wc -l)"
  before="$(sha256sum <"$tmp/env")"
  rc=0; out="$(add_missing "$tmp/env" "$tmp/example" 2>&1)" || rc=$?
  expect "a second run adds nothing and leaves the file byte for byte" "0 yes" \
    "$rc $([ "$(sha256sum <"$tmp/env")" = "$before" ] && echo yes || echo no)"
  printf 'A=1\nB=2' >"$tmp/env2"
  add_missing "$tmp/env2" "$tmp/example" >/dev/null 2>&1
  expect "a last line without its line end is kept whole, the new key on its own line" "A=1|B=2|C=made-up-value-C" \
    "$(grep -v '^#' "$tmp/env2" | paste -sd'|' -)"
  rc=0; add_missing "$tmp/nothere" "$tmp/example" >/dev/null 2>&1 || rc=$?
  expect "a missing file is refused and not created" "1 no" "$rc $([ -e "$tmp/nothere" ] && echo yes || echo no)"
  ln -s "$tmp/env" "$tmp/link"; before="$(sha256sum <"$tmp/env")"
  rc=0; add_missing "$tmp/link" "$tmp/example" >/dev/null 2>&1 || rc=$?
  expect "a symbolic link is refused, its target unchanged" "1 yes" "$rc $([ "$(sha256sum <"$tmp/env")" = "$before" ] && echo yes || echo no)"
  printf 'A=\nB=\nC=\nD=\n' >"$tmp/example2"; printf 'A=1\n' >"$tmp/env3"; before="$(sha256sum <"$tmp/env3")"
  rc=0; add_missing "$tmp/env3" "$tmp/example2" >/dev/null 2>&1 || rc=$?
  expect "a key the script cannot make is refused, nothing changed" "1 yes" "$rc $([ "$(sha256sum <"$tmp/env3")" = "$before" ] && echo yes || echo no)"
  value_for() { [ "$1" != C ] || return 1; printf 'made-up-value-%s' "$1"; }
  printf 'A=1\n' >"$tmp/env4"; before="$(sha256sum <"$tmp/env4")"
  rc=0; add_missing "$tmp/env4" "$tmp/example" >/dev/null 2>&1 || rc=$?
  expect "a value that cannot be made stops the run before anything is written" "1 yes 0" \
    "$rc $([ "$(sha256sum <"$tmp/env4")" = "$before" ] && echo yes || echo no) $(find "$tmp" -name '.env.add-missing.*' | wc -l)"

  # G1 review of package 1 of the 1.2 plan: S5 and the notes on init-env.sh.
  value_for() { printf 'made-up-value-%s' "$1"; }
  for form in 'export C=kept' '  C=kept' 'C =kept' 'export  C = kept'; do
    printf 'A=1\nB=2\n%s\n' "$form" >"$tmp/env5"; before="$(sha256sum <"$tmp/env5")"
    rc=0; out="$(add_missing "$tmp/env5" "$tmp/example" 2>&1)" || rc=$?
    expect "a key set as '${form%%=*}=' (a form Compose reads) is refused, naming it, nothing changed (S5)" "1 yes yes" \
      "$rc $(case "$out" in *"sets C in a form"*) echo yes ;; *) echo no ;; esac) $([ "$(sha256sum <"$tmp/env5")" = "$before" ] && echo yes || echo no)"
  done
  printf 'A=1\nB=2\nC=3\n# C=commented out\nCC=4\n' >"$tmp/env6"; before="$(sha256sum <"$tmp/env6")"
  rc=0; add_missing "$tmp/env6" "$tmp/example" >/dev/null 2>&1 || rc=$?
  expect "  ... but a comment naming the key, or a longer key, is not such a form (nothing missing, exit 0)" "0 yes" \
    "$rc $([ "$(sha256sum <"$tmp/env6")" = "$before" ] && echo yes || echo no)"
  # Package 2 of the 1.2 plan (G1 of package 1, pass 2, note 2): the YAML-style KEY: value and a byte-order mark.
  for form in 'C: kept' 'C:kept' '  C : kept' 'export C: kept'; do
    printf 'A=1\nB=2\n%s\n' "$form" >"$tmp/env5"; before="$(sha256sum <"$tmp/env5")"
    rc=0; out="$(add_missing "$tmp/env5" "$tmp/example" 2>&1)" || rc=$?
    expect "a key set as '$form' (YAML style, which Compose reads) is refused, naming it, nothing changed" "1 yes yes" \
      "$rc $(case "$out" in *"sets C in a form"*) echo yes ;; *) echo no ;; esac) $([ "$(sha256sum <"$tmp/env5")" = "$before" ] && echo yes || echo no)"
  done
  printf 'A=1\nB=http://x.example:1\nC=a:b\n' >"$tmp/env10"; before="$(sha256sum <"$tmp/env10")"
  rc=0; add_missing "$tmp/env10" "$tmp/example" >/dev/null 2>&1 || rc=$?
  expect "  ... but a ':' inside a value is not such a form (nothing missing, exit 0)" "0 yes" \
    "$rc $([ "$(sha256sum <"$tmp/env10")" = "$before" ] && echo yes || echo no)"
  printf '\xef\xbb\xbfC=kept\nA=1\nB=2\n' >"$tmp/env11"; before="$(sha256sum <"$tmp/env11")"
  rc=0; out="$(add_missing "$tmp/env11" "$tmp/example" 2>&1)" || rc=$?
  expect "a .env that starts with a byte-order mark (Compose skips it) is refused, nothing changed" "1 yes yes" \
    "$rc $(case "$out" in *"byte-order mark"*) echo yes ;; *) echo no ;; esac) $([ "$(sha256sum <"$tmp/env11")" = "$before" ] && echo yes || echo no)"
  printf 'A=1\nB=2\n\xef\xbb\xbf\n' >"$tmp/env12"
  rc=0; add_missing "$tmp/env12" "$tmp/example" >/dev/null 2>&1 || rc=$?
  expect "  ... but those bytes later in the file are not a byte-order mark (C appended, exit 0)" "0 1" "$rc $(grep -c '^C=' "$tmp/env12")"
  printf 'A=1\n' >"$tmp/env7"; before="$(sha256sum <"$tmp/env7")"
  rc=0; out="$(add_missing "$tmp/env7" "$tmp/no-such-example" 2>&1)" || rc=$?
  expect "a missing .env.example is an error (exit 1), nothing changed" "1 yes" "$rc $([ "$(sha256sum <"$tmp/env7")" = "$before" ] && echo yes || echo no)"
  cp "$tmp/example" "$tmp/example-unreadable"; chmod 000 "$tmp/example-unreadable"
  if [ -r "$tmp/example-unreadable" ]; then
    echo "  ....  an unreadable .env.example: skipped (this user can read a file of mode 000)"
  else
    rc=0; out="$(add_missing "$tmp/env7" "$tmp/example-unreadable" 2>&1)" || rc=$?
    expect "an unreadable .env.example is an error (exit 1), not 'No key is missing', nothing changed" "1 no yes" \
      "$rc $(case "$out" in *"No key is missing"*) echo yes ;; *) echo no ;; esac) $([ "$(sha256sum <"$tmp/env7")" = "$before" ] && echo yes || echo no)"
  fi
  printf '# no keys\n' >"$tmp/example-empty"
  rc=0; add_missing "$tmp/env7" "$tmp/example-empty" >/dev/null 2>&1 || rc=$?
  expect "a .env.example that lists no key is an error (exit 1)" 1 "$rc"
  # An interrupted run: TERM arrives while the temporary file exists (chmod is replaced by a kill of this subshell).
  printf 'A=1\n' >"$tmp/env8"; before="$(sha256sum <"$tmp/env8")"
  rc=0; ( chmod() { kill -TERM "$BASHPID"; }; add_missing "$tmp/env8" "$tmp/example" >/dev/null 2>&1 ) || rc=$?
  expect "an interrupted run (TERM before the rename) removes its temporary file, the .env unchanged" "143 0 yes" \
    "$rc $(find "$tmp" -name '.env.add-missing.*' | wc -l) $([ "$(sha256sum <"$tmp/env8")" = "$before" ] && echo yes || echo no)"
  find "$tmp" -name '.env.add-missing.*' -delete
  # SEED_ANCHOR_DATE in --add-missing mode: the real value_for, and a value in the caller's environment.
  KEYS=(A B C SEED_ANCHOR_DATE); value_for() { case "$1" in SEED_ANCHOR_DATE) real_value_for "$1" ;; *) printf 'made-up-value-%s' "$1" ;; esac; }
  printf 'A=\nB=\nC=\nSEED_ANCHOR_DATE=\n' >"$tmp/example3"; printf 'A=1\nB=2\nC=3\n' >"$tmp/env9"
  rc=0; SEED_ANCHOR_DATE=not-a-date add_missing "$tmp/env9" "$tmp/example3" >/dev/null 2>&1 || rc=$?
  expect "a missing SEED_ANCHOR_DATE is added empty, whatever the caller's environment holds" "0 SEED_ANCHOR_DATE=" \
    "$rc $(grep '^SEED_ANCHOR_DATE' "$tmp/env9")"

  # Plan 1.3 package 1: CUBEBI_SESSION_KEY, made with rand 32 (64 hexadecimal characters, which the platform requires).
  # The real KEYS and value_for of this script; the values are checked by shape and never printed.
  KEYS=("${REAL_KEYS[@]}"); eval "$(declare -f real_value_for | sed '1s/real_value_for/value_for/')"
  local k1 k2
  k1="$(value_for CUBEBI_SESSION_KEY)"; k2="$(value_for CUBEBI_SESSION_KEY)"
  expect "CUBEBI_SESSION_KEY is made as exactly 64 lower-case hexadecimal characters" yes \
    "$([[ "$k1" =~ ^[0-9a-f]{64}$ ]] && echo yes || echo no)"
  expect "  ... and a new one each time" yes "$([ "$k1" != "$k2" ] && echo yes || echo no)"
  unset k1 k2
  expect "the script's keys are exactly those of this repository's .env.example" yes \
    "$([ "$(printf '%s\n' "${KEYS[@]}" | sort -u)" = "$(keys "$ST_EXAMPLE")" ] && echo yes || echo no)"
  grep -vE '^(CUBEBI_SESSION_KEY|CUBEBI_FIRST_ADMIN_PASSWORD)=' "$ST_EXAMPLE" | sed 's/^\([A-Z][A-Z0-9_]*\)=$/\1=made-up/' >"$tmp/env13"
  chmod 600 "$tmp/env13"; before="$(cat "$tmp/env13"; echo x)"; local lines; lines="$(wc -l <"$tmp/env13")"
  rc=0; out="$(add_missing "$tmp/env13" "$ST_EXAMPLE" 2>&1)" || rc=$?
  expect "--add-missing on a .env from before plan 1.3 adds CUBEBI_FIRST_ADMIN_PASSWORD and CUBEBI_SESSION_KEY" \
    "0 Added to $tmp/env13: CUBEBI_FIRST_ADMIN_PASSWORD CUBEBI_SESSION_KEY" "$rc $out"
  expect "  ... the session key is one line of 64 lower-case hexadecimal characters" 1 "$(grep -cE '^CUBEBI_SESSION_KEY=[0-9a-f]{64}$' "$tmp/env13")"
  expect "  ... and the first-admin value is one line of 48 hexadecimal characters (20 to 128 are accepted)" 1 \
    "$(grep -cE '^CUBEBI_FIRST_ADMIN_PASSWORD=[0-9a-f]{48}$' "$tmp/env13")"
  expect "  ... after the lines that were there, unchanged" yes \
    "$([ "$(head -n "$lines" "$tmp/env13"; echo x)" = "$before" ] && echo yes || echo no)"
  expect "  ... and its output holds neither value" no \
    "$(case "$out" in *"$(grep -E '^CUBEBI_SESSION_KEY=' "$tmp/env13" | cut -d= -f2-)"* | *"$(grep -E '^CUBEBI_FIRST_ADMIN_PASSWORD=' "$tmp/env13" | cut -d= -f2-)"*) echo yes ;; *) echo no ;; esac)"

  # Plan 1.4 package 3 (task 1.4.10): CUBEJS_SQL_PASSWORD is no longer made, and an existing one is left alone.
  expect "CUBEJS_SQL_PASSWORD is neither among the script's keys nor in this repository's .env.example" "0 0" \
    "$(printf '%s\n' "${KEYS[@]}" | grep -cx CUBEJS_SQL_PASSWORD) $(keys "$ST_EXAMPLE" | grep -cx CUBEJS_SQL_PASSWORD)"
  { keys "$ST_EXAMPLE" | sed 's/$/=made-up/'; echo 'CUBEJS_SQL_PASSWORD=made-up-old-sql-password'; } >"$tmp/env14"
  chmod 600 "$tmp/env14"; before="$(sha256sum <"$tmp/env14")"
  rc=0; out="$(add_missing "$tmp/env14" "$ST_EXAMPLE" 2>&1)" || rc=$?
  expect "--add-missing on a .env from before task 1.4.10 keeps its CUBEJS_SQL_PASSWORD line and changes nothing" \
    "0 yes 1" "$rc $([ "$(sha256sum <"$tmp/env14")" = "$before" ] && echo yes || echo no) $(grep -c '^CUBEJS_SQL_PASSWORD=made-up-old-sql-password$' "$tmp/env14")"

  echo "Self-test: $passes assertion(s) passed, $failures failed."
  [ "$failures" -eq 0 ]
}

cd "$(dirname "$0")/.."
case "${1:-}" in
  --self-test) self_test; exit $? ;;
  --add-missing) add_missing .env .env.example; exit $? ;;
  "") ;;
  *) echo "init-env.sh: unknown argument $1 (options: --add-missing, --self-test)" >&2; exit 2 ;;
esac

if [ -e .env ] || [ -L .env ]; then
  echo ".env already exists; not overwriting it. Remove it first if you really want new secrets, or add the keys it lacks with --add-missing." >&2
  exit 1
fi
if [ -n "${SEED_ANCHOR_DATE:-}" ] && ! printf '%s' "$SEED_ANCHOR_DATE" | grep -Eq '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'; then
  echo "SEED_ANCHOR_DATE must look like YYYY-MM-DD (for example 2026-12-02); got: $SEED_ANCHOR_DATE" >&2
  exit 1
fi

umask 077
{
  echo "# Generated by scripts/init-env.sh on $(date -u +%F). Local secrets: never commit this file."
  for k in "${KEYS[@]}"; do printf '%s=%s\n' "$k" "$(value_for "$k")"; done
} >.env

# Guard against drift: every key documented in .env.example must have been written.
if ! diff <(keys .env.example) <(keys .env) > /dev/null; then
  echo "init-env.sh is out of date with .env.example. Differences (< example, > generated):" >&2
  diff <(keys .env.example) <(keys .env) >&2 || true
  rm -f .env
  exit 1
fi
echo "Wrote .env with $(keys .env | wc -l) keys."
