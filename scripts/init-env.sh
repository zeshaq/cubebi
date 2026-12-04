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
# folder (mode 600) and renames it over .env (atomic), and prints key names only, never a value. It refuses a .env
# that is missing, not a regular file, or a symbolic link.
#
# Needs: bash, openssl.
set -euo pipefail

# The keys and how a value is made, in the order a new .env lists them. .env.example must list the same keys.
KEYS=(POSTGRES_PASSWORD CUBE_READER_PASSWORD APP_DB_PASSWORD CUBEJS_API_SECRET CUBEBI_INTERNAL_TOKEN CUBEJS_SQL_PASSWORD
  SEED_ANCHOR_DATE CUBEBI_ALLOWED_HOSTS KEYCLOAK_DB_PASSWORD KEYCLOAK_BOOTSTRAP_ADMIN_PASSWORD KEYCLOAK_ADMIN_PASSWORD)
rand() { openssl rand -hex "$1"; }
# value_for <key>: a new value for the key (a secret is random; the two settings are empty unless given).
value_for() {
  case "$1" in
    CUBEJS_API_SECRET) rand 48 ;;
    CUBEBI_INTERNAL_TOKEN) rand 32 ;;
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
  local f="$1" example="$2" k missing=() tmp dir
  if [ -L "$f" ] || [ ! -f "$f" ]; then
    echo "init-env.sh: $f is missing, not a regular file, or a symbolic link; nothing was changed." >&2
    return 1
  fi
  for k in $(keys "$example"); do
    grep -qE "^$k=" "$f" || missing+=("$k")
  done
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
    v="$(value_for "$k")" || { echo "init-env.sh: could not make a value for $k; nothing was changed." >&2; return 1; }
    case "$k" in
      SEED_ANCHOR_DATE | CUBEBI_ALLOWED_HOSTS) ;;
      *) [ -n "$v" ] || { echo "init-env.sh: could not make a value for $k; nothing was changed." >&2; return 1; } ;;
    esac
    add+="$k=$v"$'\n'
  done
  dir="$(dirname -- "$f")"
  tmp="$(umask 077 && mktemp "$dir/.env.add-missing.XXXXXX")"
  {
    cat -- "$f" &&
      # A last line without its line end would otherwise run into the first added key.
      if [ -s "$f" ] && [ -n "$(tail -c 1 -- "$f")" ]; then printf '\n'; fi &&
      printf '# Added by scripts/init-env.sh --add-missing on %s.\n%s' "$(date -u +%F)" "$add"
  } >"$tmp" || { rm -f -- "$tmp"; echo "init-env.sh: could not write $tmp; nothing was changed." >&2; return 1; }
  chmod 600 "$tmp"
  mv -f -- "$tmp" "$f"
  echo "Added to $f: ${missing[*]}"
}

self_test() {
  local tmp passes=0 failures=0 out rc before
  ST_TMP="$(mktemp -d "${TMPDIR:-/tmp}/cubebi-init-env-selftest.XXXXXX")"; tmp="$ST_TMP"
  trap 'rm -rf -- "$ST_TMP"' EXIT
  expect() { if [ "$2" = "$3" ]; then echo "  PASS  $1"; passes=$((passes + 1)); else echo "  FAIL  $1 (wanted '$2', got '$3')"; failures=$((failures + 1)); fi; }
  printf 'A=\nB=\nC=\n' >"$tmp/example"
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
