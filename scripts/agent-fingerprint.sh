#!/usr/bin/env bash
# Fingerprint of the repository and the stack, taken by the orchestrator before and after every sub-agent, so
# that what a sub-agent changed is checked rather than trusted (docs/design/operating-model.md, "Guards").
#
#   ./scripts/agent-fingerprint.sh capture <file>
#   ./scripts/agent-fingerprint.sh compare <before> <after> --role reviewer|builder [--allow-env KEY1,KEY2]
#   ./scripts/agent-fingerprint.sh --self-test
#
# Options for capture: --repo <path> (default: this repository), --env-file <path> (default: <repo>/.env),
# --no-docker (leave out the Docker sections; both captures must then use it).
#
# A capture records: HEAD and the current branch, every ref with its object id, the stash list,
# git status --porcelain -uall, a SHA-256 of git diff HEAD, a SHA-256 of each untracked file, the key names in
# the env file with a SHA-256 per key (never a value), a listing of the git-ignored docs/cloud-vs-core/source/
# and backups/, the cubebi-... volumes with their creation times, the cubebi-... containers with their IDs and
# start times, and the IDs of every other container and the names of every other volume on the host.
#
# compare prints each difference in plain words, then a verdict. Rules:
#   reviewer  everything must be identical.
#   builder   HEAD, refs and stash must be identical; env keys may change only if named in --allow-env.
#             Working-tree changes are the builder's work and are listed. Changes to cubebi-... containers and
#             volumes and to the ignored folders are listed under CHECK for the orchestrator to judge against
#             the plan. Changes to other projects' containers or volumes are a WARN (they can restart on their
#             own), not a failure.
# Exit codes: 0 the rule holds, 1 the rule is broken, 2 usage error.
# Needs: bash, git, python3, sha256sum, docker (unless --no-docker). Reads only; writes only the capture file.
set -euo pipefail

usage() { sed -n '2,26p' "$0" | sed 's/^# \{0,1\}//'; exit 2; }

repo="$(cd "$(dirname "$0")/.." && pwd)"
env_file=""
docker_on=1
role=""
allow_env=""
args=()
while [ $# -gt 0 ]; do
  case "$1" in
    --repo) [ $# -ge 2 ] || usage; repo="$2"; shift 2 ;;
    --env-file) [ $# -ge 2 ] || usage; env_file="$2"; shift 2 ;;
    --no-docker) docker_on=0; shift ;;
    --role) [ $# -ge 2 ] || usage; role="$2"; shift 2 ;;
    --allow-env) [ $# -ge 2 ] || usage; allow_env="$2"; shift 2 ;;
    --self-test) args=(self-test); shift ;;
    -h | --help) usage ;;
    -*) echo "agent-fingerprint: unknown option $1" >&2; usage ;;
    *) args+=("$1"); shift ;;
  esac
done
[ -n "$env_file" ] || env_file="$repo/.env"

# One record per line: section <TAB> key <TAB> value. Lines starting with # are comments and are not compared.
rec() { printf '%s\t%s\t%s\n' "$1" "$2" "$3"; }
sha() { sha256sum | cut -c1-64; }

capture() {
  local out="$1" g
  g=(git -C "$repo" --no-optional-locks)
  "${g[@]}" rev-parse --git-dir >/dev/null 2>&1 || { echo "agent-fingerprint: $repo is not a git repository" >&2; exit 2; }
  {
    echo "# cubebi agent fingerprint v1, taken $(date -u +%Y-%m-%dT%H:%M:%SZ)"
    rec meta format v1
    rec meta repo "$(cd "$repo" && pwd)"
    rec meta env-file "$env_file"
    rec meta docker "$([ "$docker_on" = 1 ] && echo on || echo off)"

    rec head commit "$("${g[@]}" rev-parse --verify -q HEAD || echo none)"
    rec head branch "$("${g[@]}" symbolic-ref -q HEAD || echo detached)"
    "${g[@]}" for-each-ref --format='ref%09%(refname)%09%(objectname)'
    "${g[@]}" stash list --format='stash%09%gd%09%H' || true

    "${g[@]}" status --porcelain -uall | while IFS= read -r line; do rec status "$line" ""; done
    rec diff "git diff HEAD" "$("${g[@]}" diff HEAD --binary --no-color --no-ext-diff --no-textconv 2>/dev/null | sha)"
    "${g[@]}" ls-files --others --exclude-standard -z | while IFS= read -r -d '' f; do
      if [ -L "$repo/$f" ]; then rec untracked "$f" "symlink:$(readlink "$repo/$f" | sha)"
      elif [ -f "$repo/$f" ]; then rec untracked "$f" "$(sha <"$repo/$f")"
      else rec untracked "$f" "unreadable"; fi
    done

    # Key names and one hash per key. The value is hashed inside python and never leaves it.
    python3 - "$env_file" <<'PY'
import hashlib, os, re, sys
path = sys.argv[1]
if not os.path.isfile(path):
    print("env\t(no env file)\t-")
    sys.exit(0)
seen = {}
with open(path, "rb") as fh:
    for raw in fh:
        m = re.match(rb"^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)=(.*?)\r?\n?$", raw)
        if not m:
            continue
        key = m.group(1).decode()
        seen[key] = seen.get(key, 0) + 1
        name = key if seen[key] == 1 else f"{key}#{seen[key]}"
        digest = hashlib.sha256(b"cubebi-fingerprint-v1\0" + m.group(1) + b"\0" + m.group(2)).hexdigest()
        print(f"env\t{name}\t{digest}")
PY

    local d
    for d in docs/cloud-vs-core/source backups; do
      if [ -d "$repo/$d" ]; then
        (cd "$repo" && find "$d" -type f -printf 'ignored\t%p\t%s bytes, modified %TY-%Tm-%Td %TH:%TM:%TS\n' | LC_ALL=C sort)
      else
        rec ignored "$d" "(absent)"
      fi
    done

    if [ "$docker_on" = 1 ]; then
      command -v docker >/dev/null || { echo "agent-fingerprint: docker not found (use --no-docker)" >&2; exit 2; }
      local v id name
      docker volume ls -q | LC_ALL=C sort | while IFS= read -r v; do
        case "$v" in
          cubebi-*) rec volume "$v" "created $(docker volume inspect -f '{{.CreatedAt}}' "$v" 2>/dev/null || echo '(gone)')" ;;
          *) rec other-volume "$v" "" ;;
        esac
      done
      docker ps -a --no-trunc --format '{{.ID}}	{{.Names}}' | LC_ALL=C sort -t$'\t' -k2 | while IFS=$'\t' read -r id name; do
        case "$name" in
          cubebi-*) rec container "$name" "id $id, started $(docker inspect -f '{{.State.StartedAt}}' "$id" 2>/dev/null || echo '(gone)')" ;;
          *) rec other-container "$id" "$name" ;;
        esac
      done
    fi
  } >"$out"
  echo "agent-fingerprint: captured $(grep -vc '^#' "$out") records to $out"
}

compare() {
  local before="$1" after="$2"
  case "$role" in reviewer | builder) ;; *) echo "agent-fingerprint: --role reviewer|builder is required" >&2; exit 2 ;; esac
  local f
  for f in "$before" "$after"; do
    [ -f "$f" ] || { echo "agent-fingerprint: no such file: $f" >&2; exit 2; }
    grep -q $'^meta\tformat\tv1$' "$f" || { echo "agent-fingerprint: $f is not a fingerprint" >&2; exit 2; }
  done
  local allowed=",${allow_env// /},"
  local fails=0 warns=0 checks=0 works=0 total=0 kind section key old new level text base
  # kind <TAB> section <TAB> key <TAB> before <TAB> after, for every record that differs.
  while IFS=$'\t' read -r kind section key old new; do
    total=$((total + 1))
    case "$kind" in
      added) text="new: $key${new:+ ($new)}" ;;
      removed) text="gone: $key${old:+ (was $old)}" ;;
      *) text="changed: $key (was $old, now $new)" ;;
    esac
    case "$section" in
      meta) level=FAIL; text="the captures were taken differently: $key (was '$old', now '$new')" ;;
      head) level=FAIL; text="HEAD $text" ;;
      ref) level=FAIL; text="ref $text" ;;
      stash) level=FAIL; text="stash entry $text" ;;
      status | diff | untracked) level=WORK; text="working tree, $section $text" ;;
      env)
        base="${key%%#*}"
        text="env key $kind: $base (values are never shown)"
        if [ "$role" = builder ] && [[ "$allowed" == *",$base,"* ]]; then level=CHECK; text="$text; allowed by --allow-env"
        else level=FAIL; fi ;;
      ignored) level=CHECK; text="git-ignored file $text" ;;
      volume) level=CHECK; text="cubebi volume $text" ;;
      container) level=CHECK; text="cubebi container $text" ;;
      other-container) level=WARN; text="another project's container $text" ;;
      other-volume) level=WARN; text="another project's volume $text" ;;
      *) level=FAIL; text="unknown record '$section' $text" ;;
    esac
    # For a reviewer, any difference at all breaks the rule.
    [ "$role" = reviewer ] && level=FAIL
    case "$level" in
      FAIL) fails=$((fails + 1)) ;; WARN) warns=$((warns + 1)) ;; CHECK) checks=$((checks + 1)) ;; WORK) works=$((works + 1)) ;;
    esac
    printf '  %-5s %s\n' "$level" "$text"
  done < <(awk -F'\t' -v OFS='\t' '
    /^#/ { next }
    NR == FNR { a[$1 FS $2] = $3; next }
    { k = $1 FS $2; seen[k] = 1
      if (!(k in a)) print "added", $1, $2, "", $3
      else if (a[k] != $3) print "changed", $1, $2, a[k], $3 }
    END { for (k in a) if (!(k in seen)) { split(k, p, FS); print "removed", p[1], p[2], a[k], "" } }
  ' "$before" "$after" | LC_ALL=C sort -t$'\t' -k2,2 -k3,3)

  if [ "$total" -eq 0 ]; then echo "  The two fingerprints are identical."; fi
  echo "Summary for role $role: $fails failure(s), $warns warning(s), $checks item(s) to check against the plan, $works working-tree change(s)."
  if [ "$fails" -gt 0 ]; then echo "RULE BROKEN: the $role changed something it must not."; return 1; fi
  echo "Rule holds for the $role."
}

self_test() {
  local rc out base
  tmp="$(mktemp -d "${TMPDIR:-/tmp}/cubebi-fingerprint-selftest.XXXXXX")"
  trap 'rm -rf "$tmp"' EXIT
  local failures=0
  expect() { # expect <description> <wanted exit> <actual exit>
    if [ "$2" = "$3" ]; then printf '  PASS  %s (exit %s)\n' "$1" "$3"
    else printf '  FAIL  %s (wanted exit %s, got %s)\n' "$1" "$2" "$3"; failures=$((failures + 1)); fi
  }
  g() { GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1 git -C "$tmp/repo" -c user.name=self-test \
        -c user.email=self-test@example.invalid "$@"; }
  base=("$0" --repo "$tmp/repo" --env-file "$tmp/fake.env" --no-docker)
  cap() { "${base[@]}" capture "$tmp/$1" >/dev/null; }
  cmp() { # cmp <before> <after> <role> [extra options...]
    local b="$1" a="$2" r="$3"; shift 3
    if out="$("$0" compare "$tmp/$b" "$tmp/$a" --role "$r" "$@")"; then rc=0; else rc=$?; fi
    printf '%s\n' "$out" | sed 's/^/        /'
  }

  # A throwaway repository and a fake env file. The secret is generated now, so this script holds none.
  local value
  value="$(python3 -c 'import secrets; print(secrets.token_hex(24))')"
  printf 'FAKE_DB_PASSWORD=%s\nFAKE_PORT=18450\n' "$value" >"$tmp/fake.env"
  mkdir "$tmp/repo"
  g init -q -b main
  printf 'one\n' >"$tmp/repo/tracked.txt"
  g add tracked.txt
  g commit -q -m init

  echo "Case 1: two captures with nothing changed, role reviewer"
  cap a.txt; cap b.txt
  cmp a.txt b.txt reviewer
  expect "identical captures pass for a reviewer" 0 "$rc"
  if grep -qF -e "$value" "$tmp/a.txt"; then rc=1; else rc=0; fi
  expect "the capture does not contain the env value" 0 "$rc"
  if grep $'^env\t' "$tmp/a.txt" | grep -qvE $'^env\t[A-Za-z_][A-Za-z0-9_]*(#[0-9]+)?\t[0-9a-f]{64}$'; then rc=1; else rc=0; fi
  expect "the env section holds only key names and 64-hex hashes" 0 "$rc"

  echo "Case 2: a tracked file edited, role reviewer"
  printf 'two\n' >>"$tmp/repo/tracked.txt"
  cap c.txt
  cmp b.txt c.txt reviewer
  expect "an edited tracked file fails for a reviewer" 1 "$rc"

  echo "Case 3: the same edit, role builder"
  cmp b.txt c.txt builder
  expect "working-tree changes pass for a builder" 0 "$rc"

  echo "Case 4: a new commit, role builder"
  g commit -q -am "builder commit"
  cap d.txt
  cmp c.txt d.txt builder
  expect "a new commit fails for a builder" 1 "$rc"

  echo "Case 5: an env key changed, role builder"
  cap e.txt
  printf 'FAKE_DB_PASSWORD=%s-changed\nFAKE_PORT=18450\n' "$value" >"$tmp/fake.env"
  cap f.txt
  cmp e.txt f.txt builder
  expect "a changed env key fails for a builder when not allowed" 1 "$rc"
  case "$out" in *"$value"*) rc=1 ;; *) rc=0 ;; esac
  expect "the comparison output does not contain the env value" 0 "$rc"

  echo "Case 6: the same env change, allowed"
  cmp e.txt f.txt builder --allow-env FAKE_PORT,FAKE_DB_PASSWORD
  expect "a changed env key passes for a builder when allowed" 0 "$rc"

  if [ "$failures" -eq 0 ]; then echo "Self-test passed."; return 0; fi
  echo "Self-test FAILED: $failures case(s)."; return 1
}

case "${args[0]:-}" in
  capture) [ "${#args[@]}" -eq 2 ] || usage; capture "${args[1]}" ;;
  compare) [ "${#args[@]}" -eq 3 ] || usage; compare "${args[1]}" "${args[2]}" ;;
  self-test) self_test ;;
  *) usage ;;
esac
