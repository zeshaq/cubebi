#!/usr/bin/env bash
# Runs the browser checks of the client (tests/ui/pages/*.mjs) against a slot's throwaway copy, with a headless Chromium in
# a container of ours (plan 1.1 package 9, task 1.1.10, ADR 0037), and takes the light and dark screenshots.
#
#   ./scripts/test-ui.sh                    # the whole run: every check file, light and dark, at 1280 and 390 px
#   ./scripts/test-ui.sh --only <file>      # one file of tests/ui/pages/ (a part, not the whole run)
#   ./scripts/test-ui.sh --shots <folder>   # screenshots into this folder (new or empty, under TMPDIR; also with --only);
#                                           # the default is a new folder there, its path printed
#   ./scripts/test-ui.sh --list             # the check files, one per line, and nothing else
#   ./scripts/test-ui.sh --clean            # removes the image and a container left under its name; no check runs
#   ./scripts/test-ui.sh --self-test        # the refusals (a stub docker that must not be called), the password's way to
#                                           # docker run (a stub docker that answers as a copy would), the verdict; no stack
#
# The address: CUBEBI_URL, or the slot's copy when it is unset. Only the app's port of that copy is accepted
# (http://127.0.0.1:18550, in slot N 18550+10N). The live address is refused always: no variable opens it (rule R1 of plan
# 2.0), because the checks sign people out and write. The copy needs the demo users of seed-users.sh --unforced, as every
# rehearsal seeds them; their password (DEMO_USERS_PASSWORD) is read from the copy's own .env, found through the
# working-directory label of <copy>-db, as test-api.sh finds it.
#
# The image, cubebi-uitest:local (slot N: cubebi-uitestN:local), is built on every run from this tree's
# tests/ui/Dockerfile, handed to docker on stdin with no build context (the layer cache keeps that short). Before that the
# file is held against an allow-list: comments (no parser directive), exactly one FROM with the Node image pinned in
# scripts/test-api.sh, and "RUN apk add --no-cache <names>"; anything else is refused. When the image does not exist (a first run,
# or after --clean) it is built with --no-cache, which is how a newer Chromium is taken.
#
# The container, cubebi-uitest (slot N: cubebi-uitestN), runs with a read-only root, no capability, no new privileges,
# this user's id, limits on memory and processes, tests/ui read-only and the screenshot folder as its one writable mount. It is
# attached to the copy's own network only (<copy>-net) and publishes no port; a forwarder on its own loopback (driver.mjs)
# passes 127.0.0.1:<port of the copy> on to <copy>-proxy:8080, so the browser uses the app's one address. Out of its reach
# are whatever listens on the host's loopback only (the live stack's ports, the other copies') and the containers on other
# bridges (the live stack on cubebi-net). Within reach are the copy's own containers, anything the host or another project
# publishes on a non-loopback address, and the internet by address.
#
# The script decides, not the container. It lists the check files itself, and prints "UI CHECKS PASSED" only when the
# container ended with 0, the runner's end line is there and its counts equal the lines read here, no line is FAIL, every
# file has at least one PASS for each theme and width, the saved content is unchanged (a hash), no apitest- object was
# left and no session of the copy holds a "view as" context. Otherwise the reasons and "UI CHECKS FAILED.". A run with --only or with CUBEBI_UI_TESTS_DIR ends in
# "UI CHECKS of … PASSED (a part, not the whole run)".
#
# Time: every wait in the browser has a limit (30 s, 90 s where Cube answers) and the whole run has one of 20 minutes. The
# container enforces the last one itself (timeout -s KILL), and it ends when this script goes away, killed or not: the
# script holds its stdin open, and nothing else does.
#
# Secrets: the password reaches the container as the first line of its stdin: it is in no process's environment there, on no
# command line and in no field of docker inspect. The runner keeps it in memory and types it into the sign-in form. The
# output is held back until the run has ended and is printed only when the password is not in it (the value goes to grep on
# a pipe; only the count is used); every file of the screenshot folder is searched too, and one that holds it is deleted.
# A hit fails the run.
#
# Leftovers: the objects of the checks are named apitest-ui-<random>-…. A check that is repeated (tests/ui/run.mjs) has what
# its first attempt made removed first, by the runner. The run refuses to start while an apitest- report, dashboard
# or folder exists. At the end it counts them, fails on any, deletes those of this run (that exact prefix and random part,
# in a psql session under SET ROLE bi_app), and counts again. The delete also runs when the script is interrupted. After a
# kill -9 of the script the container ends, but the objects stay and the next run refuses: make a new copy.
# A "view as" context (plan 1.4 package 9) belongs to a session, and the runner stops one that a failed check left. The
# copy's sessions with a context are counted before the run (any, or a count that cannot be read: refused) and after it
# (the same: failed). Nothing clears one: the platform's own stop writes an audit record, a change by hand would not. A copy
# that refuses for this reason is replaced through rehearse-rebuild.sh, or waited out (the session's 30 idle minutes, then
# the purge, every 10).
#
# Variables: CUBEBI_SLOT, CUBEBI_URL, CUBEBI_PREFIX (optional, must match), TMPDIR (required: the slot's scratch folder, in
# slot N a folder named slotN; never a checkout, inside one or a parent of one, nor another slot's scratch folder),
# CUBEBI_UI_TESTS_DIR (a scratch copy of tests/ui under TMPDIR, for trying a deliberately broken check; its Dockerfile is
# never built: the image always comes from this tree's).
# Exit status: 0 passed (or listed, cleaned); 1 a check failed, the content changed, a secret was found, or objects or a
# "view as" context were left; 2 refused or unusable (an argument, an address, a folder, the Dockerfile: before any docker
# command; a context that is active on the copy already).
# Needs: bash, docker, git, openssl, sha256sum, od.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd -P)"
refuse() { printf 'test-ui: refused: %s\n' "$*" >&2; exit 2; }

# ---- 0. The slot binding (plan 1.1 package 8) --------------------------------------------------------------------
# shellcheck source=scripts/slots.sh
. "$ROOT/scripts/slots.sh"
slot_bind "$ROOT" test-ui.sh || exit 2
CONTAINER="$(slot_family "$SLOT" uitest)"
IMAGE="$CONTAINER:local"
COPY="$(slot_copy_project "$SLOT")"
COPY_PORT="$(slot_port "$SLOT" 18550)"
COPY_URL="http://127.0.0.1:$COPY_PORT"
THEMES="light dark"
WIDTHS="desktop narrow"
RUN_LIMIT=1200                   # seconds; the runner's own limit (RUN_LIMIT in tests/ui/run.mjs)
KILL_AFTER=$((RUN_LIMIT + 20))   # when the container kills the runner, should it hang
PAGE_RE='^[a-z][a-z0-9-]*\.mjs$'

# ---- 1. What is checked before any docker command ----------------------------------------------------------------

# pinned_node <file>: the one Node image a script pins (NODE_IMAGE="node:<tag>@sha256:<64 hex>"), or nothing and 1.
pinned_node() {
  local found
  found="$(sed -n 's/^NODE_IMAGE="\(node:[a-z0-9.-]*@sha256:[0-9a-f]\{64\}\)"$/\1/p' "$1" 2>/dev/null)" || return 1
  [ -n "$found" ] && [ "$(printf '%s\n' "$found" | wc -l)" -eq 1 ] || return 1
  printf '%s' "$found"
}

# dockerfile_problem <Dockerfile> <the pinned image>: the allow-list of step 1 of the plan. Prints why the file is refused
# and returns 1, or prints nothing. Docker reads instructions in any case, so the comparison is made in lower case.
dockerfile_problem() {
  local f="$1" image="$2" line lower n=0 froms=0 name
  local -a words
  [ -f "$f" ] && [ ! -L "$f" ] && [ -r "$f" ] || { echo "it is not a readable file"; return 1; }
  [ "$(LC_ALL=C tr -d '\11\12\40-\176' <"$f" | wc -c)" = 0 ] || { echo "it holds a character that is not plain text"; return 1; }
  while IFS= read -r line || [ -n "$line" ]; do
    n=$((n + 1))
    lower="${line,,}"
    [[ "$lower" =~ ^[[:space:]]*$ ]] && continue
    if [[ "$lower" =~ ^[[:space:]]*# ]]; then
      [[ "$lower" =~ ^[[:space:]]*#[[:space:]]*[a-z]+[[:space:]]*= ]] && { echo "line $n is a parser directive (# name=value)"; return 1; }
      continue
    fi
    [[ "$lower" =~ [\\\`][[:space:]]*$ ]] && { echo "line $n is continued on the next line"; return 1; }
    read -ra words <<<"$lower"
    case "${words[0]}" in
      from)
        froms=$((froms + 1))
        [ "$froms" = 1 ] || { echo "line $n is a second FROM"; return 1; }
        [ "${#words[@]}" = 2 ] && [ "${words[1]}" = "$image" ] ||
          { echo "line $n does not name exactly the Node image pinned in scripts/test-api.sh"; return 1; } ;;
      run)
        [ "$froms" = 1 ] || { echo "line $n stands before FROM"; return 1; }
        [ "${#words[@]}" -ge 5 ] && [ "${words[*]:1:3}" = "apk add --no-cache" ] ||
          { echo "line $n is a RUN other than 'RUN apk add --no-cache <names>'"; return 1; }
        for name in "${words[@]:4}"; do
          [[ "$name" =~ ^[a-z0-9][a-z0-9._+-]*$ ]] || { echo "line $n installs '$name', which is not a plain package name"; return 1; }
        done ;;
      *) echo "line $n is an instruction that is not allowed (${words[0]})"; return 1 ;;
    esac
  done <"$f"
  [ "$froms" = 1 ] || { echo "it has no FROM"; return 1; }
}

# list_pages <tests folder>: sets PAGES to the check files, or refuses.
PAGES=()
list_pages() {
  local dir="$1/pages" listing f
  [ -d "$dir" ] || refuse "no folder of check files: $dir"
  listing="$(find "$dir" -mindepth 1 -maxdepth 1 -printf '%y %f\n' 2>/dev/null | LC_ALL=C sort)" || refuse "the folder $dir could not be listed"
  [ -n "$listing" ] || refuse "the folder $dir holds no check file"
  PAGES=()
  while IFS= read -r f; do
    [ "${f%% *}" = f ] && [[ "${f#* }" =~ $PAGE_RE ]] ||
      refuse "$dir holds '${f#* }', which is not a check file (a file named [a-z][a-z0-9-]*.mjs); helpers belong in tests/ui/"
    PAGES+=("${f#* }")
  done <<<"$listing"
}

# under_tmp <path>: whether the resolved path lies in TMPDIR (not TMPDIR itself).
under_tmp() { case "$1/" in "$TMP_BASE"/?*) return 0 ;; esac; return 1; }

# tmp_problem <resolved TMPDIR>: the rules of rehearse-rebuild.sh for the folder a script writes in: not the repository,
# one of its parents or inside it, nor (in any slot) the main checkout or a slot worktree, whether it exists or not; in
# slot N a folder named slotN. Also refused in slot 0: a folder named slot1 to slot9, which is another slot's. Inside a
# rehearsal's copy folder ROOT is that folder, which lies in TMPDIR by design, so only its slot's name is checked there.
# Prints why and returns 1, or prints nothing.
tmp_problem() {
  local b="${1%/}/" base n t what
  base="$(basename -- "$1")"
  if [ "$SLOT" != 0 ]; then
    [ "$base" = "slot$SLOT" ] || { echo "TMPDIR ($1) is not slot $SLOT's scratch folder (a folder named slot$SLOT)"; return 1; }
  elif [[ "$base" =~ ^slot$SLOT_N_RE$ ]]; then
    echo "TMPDIR ($1) is the scratch folder of another slot"; return 1
  fi
  [ "$SLOT_KIND" != copy ] || return 0
  for n in - $SLOT_ALL; do
    case "$n" in
      -) t="$ROOT"; what="the repository" ;;
      0) t="$SLOT_MAIN"; what="the main checkout" ;;
      *) t="$SLOT_MAIN-slot$n"; what="slot $n's worktree" ;;
    esac
    case "$t/" in "$b"*) echo "TMPDIR ($1) is $what or one of its parents"; return 1 ;; esac
    case "$b" in "$t"/*) echo "TMPDIR ($1) is inside $what"; return 1 ;; esac
  done
}

# ---- 2. The verdict ------------------------------------------------------------------------------------------------

# verdict <container's exit status> <output> <check files...>: prints every reason why the run did not pass, one per line,
# and returns 1; prints nothing and returns 0 when it did.
verdict() {
  local rc="$1" out="$2" line file round theme width why=0 pass=0 fail=0 ends=0 last="" e_pass="" e_fail=""
  shift 2
  local -A known=() seen=()
  for file in "$@"; do known["$file"]=1; done
  say_why() { printf 'test-ui: %s\n' "$*"; why=1; }
  case "$rc" in
    0 | 1) ;;
    2) say_why "the run had to stop (exit 2; see the line UI-STOP)" ;;
    137) say_why "the container was killed (exit 137): the run passed its limit of $KILL_AFTER s, or its memory" ;;
    *) say_why "the container ended with $rc" ;;
  esac
  while IFS= read -r line; do
    [ -n "$line" ] && last="$line"
    if [[ "$line" =~ ^UI-END\ pass=([0-9]+)\ fail=([0-9]+)$ ]]; then
      ends=$((ends + 1)); e_pass="${BASH_REMATCH[1]}"; e_fail="${BASH_REMATCH[2]}"
    elif [[ "$line" =~ ^[[:space:]]*(PASS|FAIL)([[:space:]]|$) ]]; then
      if [[ "$line" =~ ^\ \ (PASS|FAIL)\ \ ([a-z][a-z0-9-]*\.mjs)\ \[([a-z]+)\ ([a-z]+)\]\ . ]] && [ -n "${known[${BASH_REMATCH[2]}]:-}" ]; then
        if [ "${BASH_REMATCH[1]}" = PASS ]; then
          pass=$((pass + 1)); seen["${BASH_REMATCH[2]} ${BASH_REMATCH[3]} ${BASH_REMATCH[4]}"]=1
        else
          fail=$((fail + 1))
        fi
      else
        say_why "a result line that names no check file of this run"
      fi
    fi
  done <<<"$out"
  if [ "$ends" = 0 ]; then say_why "the runner's end line is missing: it did not run to its end"
  elif [ "$ends" != 1 ] || [[ "$last" != UI-END* ]]; then say_why "the runner's end line is not the one last line"
  elif [ "$e_pass" != "$pass" ] || [ "$e_fail" != "$fail" ]; then
    say_why "the runner counted $e_pass passed and $e_fail failed, but its lines are $pass and $fail"
  fi
  [ "$fail" = 0 ] || say_why "$fail check(s) failed"
  [ "$rc" != 1 ] || [ "$fail" != 0 ] || say_why "the container ended with 1 without a FAIL line"
  [ "$#" -gt 0 ] || say_why "no check file was named"
  for file in "$@"; do
    for theme in $THEMES; do
      for width in $WIDTHS; do
        round="$file $theme $width"
        [ -n "${seen[$round]:-}" ] || say_why "$file has no passed check in $theme at the $width width"
      done
    done
  done
  return "$why"
}

# holds_secret <value>: whether the text on stdin holds the value; a search that could not be made counts as a hit. The
# value reaches grep on a pipe, never its command line, and only the count is used.
holds_secret() {
  local n
  [ -n "$1" ] || return 0
  n="$(LC_ALL=C grep -acF -f /dev/fd/3 3< <(printf '%s\n' "$1") || true)"
  [ "$n" != 0 ]
}

# ---- 3. The self-test ----------------------------------------------------------------------------------------------
self_test() {
  local passes=0 failures=0 tmp rc out err calls text spec args url repo good made before after want ran
  expect() { if [ "$2" = "$3" ]; then printf '  PASS  %s\n' "$1"; passes=$((passes + 1));
             else printf '  FAIL  %s (wanted %s, got %s)\n' "$1" "$2" "$3"; failures=$((failures + 1)); fi; }
  tmp="$(mktemp -d "${TMPDIR:-/tmp}/cubebi-uitest-selftest.XXXXXX")" && tmp="$(cd "$tmp" && pwd -P)"
  # shellcheck disable=SC2064 # the path as it is now
  trap "rm -rf -- '$tmp'" EXIT
  # The cases run the whole script in a throwaway repository (its main checkout is slot 0, whatever slot this one is) with
  # a docker that only records its calls: an exported function, which no PATH can pass by.
  repo="$tmp/repo"
  mkdir -p "$repo/scripts" "$repo/tests" "$tmp/scratch"
  cp -- "$ROOT/scripts/test-ui.sh" "$ROOT/scripts/slots.sh" "$ROOT/scripts/test-api.sh" "$repo/scripts/"
  cp -R -- "$ROOT/tests/ui" "$repo/tests/ui"
  env -u GIT_DIR -u GIT_WORK_TREE -u GIT_INDEX_FILE GIT_CONFIG_GLOBAL=/dev/null git init -q -b main "$repo"
  docker() { echo "docker $*" >>"$UI_STUB_CALLS"; return 1; }
  export -f docker
  export UI_STUB_CALLS="$tmp/calls"
  run_ui() { # run_ui [VAR=value...] -- <arguments...>: sets rc, out, err and calls (how many docker calls)
    local -a vars=()
    while [ "$1" != -- ]; do vars+=("$1"); shift; done
    shift
    rm -f "$UI_STUB_CALLS"
    rc=0
    out="$(cd "$repo" && env -u CUBEBI_URL -u CUBEBI_PREFIX -u CUBEBI_UI_TESTS_DIR -u CUBEBI_SLOT_TEST_PREFIX -u CUBEBI_TESTS_ALLOW_LIVE \
      CUBEBI_SLOT=0 TMPDIR="$tmp/scratch" "${vars[@]}" bash "$repo/scripts/test-ui.sh" "$@" 2>"$tmp/err")" || rc=$?
    err="$(cat "$tmp/err")"
    calls=0; [ ! -e "$UI_STUB_CALLS" ] || calls="$(grep -c . "$UI_STUB_CALLS")"
  }
  has() { case "$err" in *"$1"*) echo yes ;; *) echo no ;; esac; }
  refused() { # refused <what> <text>: the last run was refused with that text, printed no verdict and called no docker
    expect "$1: exit 2, its own text, no docker call" "2 yes 0 -" "$rc $(has "$2") $calls ${out:--}"
  }

  echo "The baseline: what every refusal below differs from gets as far as docker"
  run_ui --
  expect "no argument, no address (the slot's copy): past every check, to the stub docker" "2 yes" "$rc $([ "$calls" -gt 0 ] && echo yes || echo no)"
  run_ui CUBEBI_URL=http://127.0.0.1:18550/ CUBEBI_PREFIX=cubebi-rb -- --only dashboards.mjs --shots "$tmp/scratch/shots"
  expect "the copy's address and prefix, --only and --shots: the same" "2 yes" "$rc $([ "$calls" -gt 0 ] && echo yes || echo no)"
  run_ui -- --list
  expect "--list prints the files of tests/ui/pages/ and nothing else, without docker" \
    "0 0 $(cd "$ROOT/tests/ui/pages" && printf '%s\n' *.mjs | LC_ALL=C sort | paste -sd' ' -)" "$rc $calls $(printf '%s\n' "$out" | paste -sd' ' -)"

  echo "Refused before any docker command: the address"
  run_ui CUBEBI_URL=http://127.0.0.1:18450 --; refused "the live address" "is the live stack"
  run_ui CUBEBI_URL=http://127.0.0.1:18450 CUBEBI_TESTS_ALLOW_LIVE=1 CI=true --
  refused "the live address with CUBEBI_TESTS_ALLOW_LIVE=1" "is the live stack"
  run_ui CUBEBI_URL=http://127.0.0.1:18456 --; refused "the live admin listener" "is the live stack"
  for url in http://127.0.0.1:18560 http://127.0.0.1:18570 http://127.0.0.1:18580 http://127.0.0.1:18590 http://127.0.0.1:18599 \
    http://127.0.0.1:18600 http://127.0.0.1:18640 http://127.0.0.1:18649; do
    run_ui CUBEBI_URL=$url --; refused "another slot's copy ($url)" "is the copy of another slot"
  done
  for url in http://127.0.0.1:18540 http://127.0.0.1:18549 http://127.0.0.1:18650; do
    run_ui CUBEBI_URL=$url --; refused "a port that is no slot's ($url)" "is not the address of"
  done
  for url in http://127.0.0.1:18551 http://127.0.0.1:18552 http://127.0.0.1:18554 http://127.0.0.1:18556; do
    run_ui CUBEBI_URL=$url --; refused "another port of the copy ($url)" "is not the app's port"
  done
  for url in http://localhost:18550 http://localhost:18450; do
    run_ui CUBEBI_URL=$url --; refused "$url" "never localhost"
  done
  for url in https://127.0.0.1:18550 http://127.0.0.1:18550/x http://127.0.0.1:18550@example.invalid http://example.invalid:18550; do
    run_ui CUBEBI_URL=$url --; refused "$url" "is not the address of"
  done
  run_ui CUBEBI_PREFIX=cubebi --; refused "the live prefix with the copy's address" "CUBEBI_PREFIX=cubebi does not match"
  run_ui CUBEBI_SLOT=1 --; expect "another slot's number: the binding's refusal" "2 yes 0" "$rc $(has "slot: refused:") $calls"

  echo "Refused before any docker command: the arguments and the folders"
  while IFS='|' read -r args text; do
    # shellcheck disable=SC2086 # fixed words
    run_ui -- $args; refused "test-ui.sh $args" "$text"
  done <<'EOF'
--nosuch|unknown argument '--nosuch'
dashboards.mjs|unknown argument 'dashboards.mjs'
--only|--only needs
--only nosuch.mjs|no check file 'nosuch.mjs'
--only ../run.mjs|no check file '../run.mjs'
--only dashboards.mjs --only model.mjs|--only is given twice
--shots|--shots needs
--list --clean|--clean goes with no other argument
--only dashboards.mjs --list|--list goes with no other argument
EOF
  run_ui -- ""; refused "an empty argument" "unknown argument ''"
  mkdir -p "$tmp/outside" "$tmp/scratch/full"; : >"$tmp/scratch/full/x"; ln -s "$tmp/outside" "$tmp/scratch/link"
  run_ui -- --shots "$tmp/outside/shots"; refused "a --shots folder outside TMPDIR" "is not under TMPDIR"
  run_ui -- --shots "$tmp/scratch/../outside/shots"; refused "  ... by a path through TMPDIR" "is not under TMPDIR"
  run_ui -- --shots "$tmp/scratch/link/shots"; refused "  ... by a symbolic link in TMPDIR" "is not under TMPDIR"
  run_ui -- --shots "$tmp/scratch"; refused "TMPDIR itself as the --shots folder" "is not under TMPDIR"
  run_ui -- --shots "$tmp/scratch/full"; refused "a --shots folder that holds something" "is not empty"
  run_ui TMPDIR= --; refused "TMPDIR unset" "TMPDIR must be set"
  run_ui TMPDIR="$repo" --; refused "TMPDIR = the checkout" "is the repository or one of its parents"
  run_ui TMPDIR="$repo/scripts" --; refused "TMPDIR inside the checkout" "is inside the repository"
  expect "  ... by a relative path (TMPDIR=.): refused, and no folder was made there" "2 yes 0 0" \
    "$(run_ui TMPDIR=. --; echo "$rc $(has "is the repository") $calls") $(find "$repo" -name 'cubebi-ui-shots*' | wc -l)"
  run_ui TMPDIR="$tmp" --; refused "TMPDIR = a parent of the checkout" "is the repository or one of its parents"
  run_ui TMPDIR=/ --; refused "TMPDIR = /" "is the repository or one of its parents"
  mkdir -p "$repo-slot2/x" "$tmp/other/slot1"; ln -s "$repo/tests" "$tmp/other/link"
  run_ui TMPDIR="$repo-slot2" --; refused "TMPDIR = a slot worktree" "is slot 2's worktree"
  run_ui TMPDIR="$repo-slot2/x" --; refused "TMPDIR inside a slot worktree" "is inside slot 2's worktree"
  run_ui TMPDIR="$tmp/other/link" --; refused "TMPDIR a symbolic link into the checkout" "is inside the repository"
  run_ui TMPDIR="$tmp/other/slot1" --; refused "another slot's scratch folder" "is the scratch folder of another slot"
  mkdir -p "$tmp/other/slot4" "$tmp/other/slot9" "$repo-slot9/x"
  run_ui TMPDIR="$tmp/other/slot4" --; refused "slot 4's scratch folder" "is the scratch folder of another slot"
  run_ui TMPDIR="$tmp/other/slot9" --; refused "slot 9's scratch folder" "is the scratch folder of another slot"
  run_ui TMPDIR="$repo-slot9/x" --; refused "TMPDIR inside slot 9's worktree" "is inside slot 9's worktree"
  in_slot() { # in_slot <kind> <slot> <TMPDIR>: what tmp_problem says there, with the throwaway repository as the main checkout
    ( SLOT="$2"; SLOT_KIND="$1"; SLOT_MAIN="$repo"; ROOT="$repo-slot$2"; tmp_problem "$3" || true )
  }
  expect "in slot 1 its own scratch folder is accepted" "" "$(in_slot worktree 1 "$tmp/other/slot1")"
  expect "in slot 9 its own is accepted, slot 1's is not" "|TMPDIR ($tmp/other/slot1) is not slot 9's scratch folder (a folder named slot9)" \
    "$(in_slot worktree 9 "$tmp/other/slot9")|$(in_slot worktree 9 "$tmp/other/slot1")"
  expect "  ... slot 2's is refused" "TMPDIR ($tmp/other/slot2) is not slot 1's scratch folder (a folder named slot1)" "$(in_slot worktree 1 "$tmp/other/slot2")"
  expect "  ... and a folder named slot1 inside the main checkout" "TMPDIR ($repo/slot1) is inside the main checkout" "$(in_slot worktree 1 "$repo/slot1")"
  expect "in slot 1's copy folder the rehearsal's TMPDIR, its parent, is accepted" "" \
    "$( SLOT=1; SLOT_KIND=copy; SLOT_MAIN=""; ROOT="$tmp/other/slot1/cubebi-rehearsal1-Ab12Cd"; tmp_problem "$tmp/other/slot1")"
  cp -R "$ROOT/tests/ui" "$tmp/outside/ui"
  run_ui CUBEBI_UI_TESTS_DIR="$tmp/outside/ui" --; refused "CUBEBI_UI_TESTS_DIR outside TMPDIR" "is not under TMPDIR"
  cp -R "$ROOT/tests/ui" "$tmp/scratch/ui"
  run_ui CUBEBI_UI_TESTS_DIR="$tmp/scratch/ui" --
  expect "a scratch copy of tests/ui under TMPDIR: accepted (to the stub docker; the baseline of the next three)" "2 yes" \
    "$rc $([ "$calls" -gt 0 ] && echo yes || echo no)"
  : >"$tmp/scratch/ui/pages/Notes.txt"
  run_ui CUBEBI_UI_TESTS_DIR="$tmp/scratch/ui" --; refused "a file in pages/ that is no check file" "holds 'Notes.txt'"
  rm -rf "$tmp/scratch/ui/pages"; mkdir "$tmp/scratch/ui/pages"
  run_ui CUBEBI_UI_TESTS_DIR="$tmp/scratch/ui" --; refused "an empty pages folder" "holds no check file"
  rmdir "$tmp/scratch/ui/pages"
  run_ui CUBEBI_UI_TESTS_DIR="$tmp/scratch/ui" --; refused "no pages folder" "no folder of check files"

  echo "Refused before any docker command: tests/ui/Dockerfile"
  good="$(cat "$repo/tests/ui/Dockerfile")"
  local pinned; pinned="$(pinned_node "$repo/scripts/test-api.sh")"
  plant() { # plant <what> <text> <the Dockerfile>
    printf '%s\n' "$3" >"$repo/tests/ui/Dockerfile"
    run_ui --; refused "$1" "$2"
  }
  plant "another base" "does not name exactly the Node image" "${good/FROM node:/FROM alpine:}"
  plant "the same tag without its digest" "does not name exactly the Node image" "FROM ${pinned%@*}"
  plant "a second FROM" "is a second FROM" "$good"$'\n'"FROM $pinned"
  plant "a lower-case from as a second stage" "is a second FROM" "$good"$'\n'"from alpine:edge as x"
  plant "a stage name on the one FROM" "does not name exactly the Node image" "FROM $pinned AS base"
  plant "a flag on the one FROM" "does not name exactly the Node image" "FROM --platform=linux/amd64 $pinned"
  plant "RUN --mount=type=bind,from=" "is a RUN other than" "$good"$'\n'"RUN --mount=type=bind,from=alpine:edge,target=/x apk add --no-cache x"
  plant "COPY --from=" "not allowed (copy)" "$good"$'\n'"COPY --from=alpine:edge /bin/true /x"
  plant "ADD of a URL" "not allowed (add)" "$good"$'\n'"ADD https://example.invalid/x /x"
  plant "a parser directive: # syntax=" "is a parser directive" "# syntax=docker/dockerfile:1"$'\n'"$good"
  plant "a parser directive: #escape=" "is a parser directive" '#escape=`'$'\n'"$good"
  plant "a parser directive: # check=" "is a parser directive" "# Check = skip=all"$'\n'"$good"
  plant "a continued line" "is continued" "$good"$'\n''RUN apk add \'$'\n'"  --no-cache x"
  plant "a RUN with a second command" "is not a plain package name" "$good"$'\n'"RUN apk add --no-cache x && wget example.invalid"
  plant "a package repository of its own" "is not a plain package name" "$good"$'\n'"RUN apk add --no-cache --repository=https://example.invalid x"
  plant "another instruction (ENV)" "not allowed (env)" "$good"$'\n'"ENV A=b"
  plant "a here-document" "is a RUN other than" "$good"$'\n'"RUN <<EOF"
  plant "no FROM" "it has no FROM" "# nothing"
  rm -f "$repo/tests/ui/Dockerfile"; run_ui --; refused "no Dockerfile" "is not a readable file"
  printf '%s\n' "$good" >"$repo/tests/ui/Dockerfile"
  mkdir "$tmp/scratch/ui/pages"; cp "$ROOT"/tests/ui/pages/*.mjs "$tmp/scratch/ui/pages/"
  printf 'FROM alpine:edge\n' >"$tmp/scratch/ui/Dockerfile"
  run_ui CUBEBI_UI_TESTS_DIR="$tmp/scratch/ui" --
  expect "the Dockerfile of CUBEBI_UI_TESTS_DIR is not the one that is used (a broken one there changes nothing)" "2 yes" \
    "$rc $([ "$calls" -gt 0 ] && echo yes || echo no)"
  sed 's/^NODE_IMAGE=/NODE_IMAGE_X=/' "$ROOT/scripts/test-api.sh" >"$repo/scripts/test-api.sh"
  run_ui --; refused "no pinned Node image in scripts/test-api.sh" "pins no one Node image"
  unset -f docker
  cp -- "$ROOT/scripts/test-api.sh" "$repo/scripts/test-api.sh"

  echo "How the password (a made-up one) reaches docker run: a whole run on a stub docker that answers as a copy would"
  local stub="$tmp/stub" pw
  pw="made-up-$(openssl rand -hex 8)"
  mkdir -p "$stub/bin" "$stub/copy"
  printf 'DEMO_USERS_PASSWORD=%s\n' "$pw" >"$stub/copy/.env"
  cat >"$stub/bin/docker" <<'EOF'
#!/bin/sh
case "$1 $2" in
  "ps "* | "image inspect") exit 0 ;;
  "build "*) cat >/dev/null; exit 0 ;;
  "exec "*)
    case "$*" in
      *"view_as is not null"*)
        # The sessions with a context, by itself: the first time UI_STUB_BEFORE, then UI_STUB_AFTER (unset: 0). "fails" is
        # a database that does not answer; any other text is printed as it is.
        if [ -e "$UI_STUB/asked" ]; then left="${UI_STUB_AFTER-0}"; else left="${UI_STUB_BEFORE-0}"; : >"$UI_STUB/asked"; fi
        [ "$left" != fails ] || exit 1
        echo "$left" ;;
      *"select (select count"*) echo 0 ;;
      *) echo '[]' ;;
    esac
    exit 0 ;;
  "inspect "*) case "$*" in *NetworkSettings*) echo "cubebi-rb-net " ;; *) echo "$UI_STUB/copy" ;; esac; exit 0 ;;
  "run "*) ;;
  *) echo "stub $*"; exit 1 ;;
esac
# What it counts is all it writes: no argument, no variable and no line of stdin reaches a file.
made_up="$(sed -n 's/^DEMO_USERS_PASSWORD=//p' "$UI_STUB/copy/.env")"
hits() { printf '%s ' "$(printf '%s\n' "$args" | grep -cF -- "$1")" "$(env | grep -cF -- "$1")"; }
args="$*"; IFS= read -r line
{ hits "$made_up"; hits DEMO_USERS_PASSWORD; [ "$line" = "$made_up" ] && echo yes || echo no; } >"$UI_STUB/seen"
n=0
for f; do
  case "$f" in /*) continue ;; *.mjs) ;; *) continue ;; esac
  for r in "light desktop" "light narrow" "dark desktop" "dark narrow"; do echo "  PASS  $f [$r] made up"; n=$((n + 1)); done
done
echo "UI-END pass=$n fail=0"
EOF
  chmod +x "$stub/bin/docker"
  if [ "$(env PATH="$stub/bin:$PATH" bash --noprofile --norc -c 'command -v docker')" != "$stub/bin/docker" ] ||
     [ "$("$stub/bin/docker" probe x)" != "stub probe x" ]; then
    expect "the stub is the docker this case runs; without it the case is not run" yes no
  else
    # held: what the stub counted at docker run: the value in its arguments and its environment, the variable's name in
    # both, and whether the value was the first line of stdin.
    held() { cat "$stub/seen" 2>/dev/null || echo "docker run was not called"; }
    printf '\n' | env UI_STUB="$stub" DEMO_USERS_PASSWORD="$pw" "$stub/bin/docker" run "DEMO_USERS_PASSWORD=$pw" >/dev/null
    expect "the baseline: planted as an argument and in a variable, value and name are found in both, and not on stdin" "1 1 1 1 no" "$(held)"
    rm -f "$stub/seen"
    run_ui PATH="$stub/bin:$PATH" UI_STUB="$stub" --
    expect "the whole run passes, with the password as the first line of stdin; its value and its variable's name in no argument and no variable" "0 yes 0 0 0 0 yes" \
      "$rc $(case "$out" in *"UI CHECKS PASSED: "*) echo yes ;; *) echo no ;; esac) $(held)"
    expect "  ... nor is the value shown" 0 "$(printf '%s\n%s\n' "$out" "$err" | grep -cF -- "$pw")"

    echo "The sessions with a \"view as\" context, counted before and after the run (the same stub)"
    counted() { # counted <before> <after>: a whole run on the stub; sets rc, out, err and ran (whether docker run was called)
      rm -f "$stub/seen" "$stub/asked"
      run_ui PATH="$stub/bin:$PATH" UI_STUB="$stub" UI_STUB_BEFORE="$1" UI_STUB_AFTER="$2" --
      if [ -e "$stub/seen" ]; then ran=yes; else ran=no; fi
    }
    in_out() { case "$out" in *"$1"*) echo yes ;; *) echo no ;; esac; }
    counted 0 0
    expect "the baseline: none before, none after: the run passes" "0 yes yes" "$rc $ran $(in_out "UI CHECKS PASSED: ")"
    while IFS='|' read -r before want; do
      counted "$before" 0
      expect "before the run '$before': refused (exit 2), for that reason, and nothing ran" "2 no yes no" "$rc $ran $(has "$want") $(in_out "UI CHECKS")"
    done <<'EOF'
fails|could not count the sessions with a "view as" context
|could not count the sessions with a "view as" context
two|could not count the sessions with a "view as" context
1|1 session(s) of cubebi-rb-db hold a "view as" context
EOF
    while IFS='|' read -r after want; do
      counted 0 "$after"
      expect "after the run '$after': failed (exit 1), for that reason" "1 yes yes yes" "$rc $ran $(in_out "$want") $(in_out "UI CHECKS FAILED.")"
    done <<'EOF'
fails|the sessions with a "view as" context could not be counted after the run
|the sessions with a "view as" context could not be counted after the run
two|the sessions with a "view as" context could not be counted after the run
1|1 session(s) hold a "view as" context after the run
EOF
  fi

  expect "the runner's own limit (RUN_LIMIT in tests/ui/run.mjs) is this script's" "$((RUN_LIMIT / 60))" \
    "$(sed -n 's/^const RUN_LIMIT = \([0-9]*\) \* 60_000;$/\1/p' "$ROOT/tests/ui/run.mjs")"

  echo "The verdict, on made-up runner output for two files"
  made="Chromium: made up"
  for spec in a.mjs b.mjs; do for text in "light desktop" "light narrow" "dark desktop" "dark narrow"; do
    made+=$'\n'"  PASS  $spec [$text] a check"; done; done
  judge() { # judge <what> <wanted: passed, or a text of the reason> <exit status> <output>
    local why got
    if why="$(verdict "$3" "$4" a.mjs b.mjs)"; then got=passed; else got=failed; fi
    if [ "$2" = passed ]; then expect "$1" "passed -" "$got ${why:--}"
    else expect "$1: failed, for that reason" "failed yes" "$got $(case "$why" in *"$2"*) echo yes ;; *) echo no ;; esac)"; fi
  }
  local end=$'\n'"UI-END pass=8 fail=0"
  judge "the baseline: eight PASS lines, the end line, exit 0" passed 0 "$made$end"
  judge "a missing end line" "end line is missing" 0 "$made"
  judge "counts that differ" "but its lines are 8 and 0" 0 "$made"$'\n'"UI-END pass=9 fail=0"
  judge "a file without a PASS in one theme" "b.mjs has no passed check in dark at the desktop width" 0 \
    "${made/$'\n'"  PASS  b.mjs [dark desktop] a check"/}"$'\n'"UI-END pass=7 fail=0"
  judge "a file that never ran" "b.mjs has no passed check in light at the narrow width" 0 \
    "$(printf '%s\n' "$made" | grep -v b.mjs)"$'\n'"UI-END pass=4 fail=0"
  judge "a FAIL line with exit 0 and matching counts" "1 check(s) failed" 0 "$made"$'\n'"  FAIL  a.mjs [light desktop] another: why"$'\n'"UI-END pass=8 fail=1"
  judge "a FAIL line the runner did not count" "1 check(s) failed" 0 "$made"$'\n'"  FAIL  a.mjs [light desktop] another: why$end"
  judge "exit 1 without a FAIL line" "without a FAIL line" 1 "$made$end"
  judge "exit 2 (the run had to stop)" "had to stop" 2 "$made"$'\n'"UI-STOP made up$end"
  judge "exit 137 (killed at the limit)" "was killed" 137 "$made"
  judge "another exit status" "ended with 125" 125 "$made$end"
  judge "a line after the end line" "not the one last line" 0 "$made$end"$'\n'"more"
  judge "two end lines" "not the one last line" 0 "$made$end$end"
  judge "a PASS line for a file that is not in the run" "names no check file" 0 "$made"$'\n'"  PASS  c.mjs [light desktop] x"$'\n'"UI-END pass=9 fail=0"
  judge "no output at all" "end line is missing" 0 ""
  expect "no check file at all is not a pass" failed "$(if verdict 0 "UI-END pass=0 fail=0" >/dev/null; then echo passed; else echo failed; fi)"

  echo "The search for the password (a made-up one)"
  expect "a planted password is found in the output" found "$(if printf '%s\nx made-up-0123456789 y\n' "$made" | holds_secret made-up-0123456789; then echo found; else echo none; fi)"
  expect "  ... and not where it is not" none "$(if printf '%s\n' "$made" | holds_secret made-up-0123456789; then echo found; else echo none; fi)"
  expect "  ... in a file with binary bytes too" found "$(if printf 'a\0b\377made-up-0123456789\0' | holds_secret made-up-0123456789; then echo found; else echo none; fi)"
  expect "  ... an empty value is never a clean search" found "$(if printf 'x\n' | holds_secret ""; then echo found; else echo none; fi)"
  expect "  ... nor is a search that could not be made" found "$(grep() { return 2; }; if printf 'x\n' | holds_secret made-up; then echo found; else echo none; fi)"

  echo "Self-test: $passes assertion(s) passed, $failures failed."
  [ "$failures" -eq 0 ] && { echo "Self-test passed."; return 0; }
  echo "Self-test FAILED."; return 1
}

# ---- 4. The arguments and the checks -------------------------------------------------------------------------------
USAGE="usage: test-ui.sh [--only <file>] [--shots <folder>] | --list | --clean | --self-test"
mode=run; ONLY=""; SHOTS=""
while [ $# -gt 0 ]; do
  case "$1" in
    --only)
      [ -z "$ONLY" ] || refuse "--only is given twice ($USAGE)"
      [ -n "${2:-}" ] || refuse "--only needs the name of a check file ($USAGE; --list prints the names)"
      ONLY="$2"; shift ;;
    --shots)
      [ -z "$SHOTS" ] || refuse "--shots is given twice ($USAGE)"
      [ -n "${2:-}" ] || refuse "--shots needs a folder under TMPDIR ($USAGE)"
      SHOTS="$2"; shift ;;
    --list | --clean | --self-test)
      [ "$mode" = run ] && [ -z "$ONLY$SHOTS" ] && [ $# = 1 ] || refuse "$([ $# = 1 ] && echo "$1" || echo "$2") goes with no other argument ($USAGE)"
      mode="${1#--}" ;;
    *) refuse "unknown argument '$1' ($USAGE)" ;;
  esac
  shift
done

if [ "$mode" = self-test ]; then set +e; self_test; exit $?; fi
if [ "$mode" = clean ]; then
  if [ -n "$(docker ps -a --filter "name=^$CONTAINER\$" --format '{{.Names}}')" ]; then docker rm -fv "$CONTAINER"; fi
  if docker image inspect "$IMAGE" >/dev/null 2>&1; then docker image rm "$IMAGE"; else echo "No image $IMAGE."; fi
  exit 0
fi

TMP_BASE=""
if [ "$mode" = run ]; then
  url="${CUBEBI_URL:-$COPY_URL}"; url="${url%/}"
  if [ "$url" != "$COPY_URL" ]; then
    # Another slot's copy: any port of the copies' range (18550 to 18649, scripts/slots.sh) but this slot's own ten.
    if [[ "$url" =~ ^http://127\.0\.0\.1:$SLOT_COPY_PORT_RE$ ]] && [[ "$url" != http://127.0.0.1:"$(slot_port4 "$SLOT")"? ]]; then
      refuse "$url is the copy of another slot; slot $SLOT's is $COPY_URL"
    fi
    case "$url" in
      http://localhost:* | http://localhost) refuse "CUBEBI_URL=$url: the one address is $COPY_URL, never localhost" ;;
      http://127.0.0.1:1845[0-9]) refuse "$url is the live stack: the checks sign people out and write, and no variable opens it. Point CUBEBI_URL at the slot's copy ($COPY_URL)" ;;
      http://127.0.0.1:"$(slot_port4 "$SLOT")"[0-9]) refuse "$url is not the app's port of the copy, which is $COPY_URL" ;;
      *) refuse "CUBEBI_URL=$url is not the address of slot $SLOT's copy ($COPY_URL)" ;;
    esac
  fi
  [ -z "${CUBEBI_PREFIX:-}" ] || [ "$CUBEBI_PREFIX" = "$COPY" ] || refuse "CUBEBI_PREFIX=$CUBEBI_PREFIX does not match $COPY_URL (container prefix $COPY)"
fi
if [ "$mode" = run ] || [ -n "${CUBEBI_UI_TESTS_DIR:-}" ]; then
  [ -n "${TMPDIR:-}" ] && TMP_BASE="$(realpath -e -- "$TMPDIR" 2>/dev/null)" && [ -d "$TMP_BASE" ] ||
    refuse "TMPDIR must be set to the slot's scratch folder (the screenshots go there)"
  why="$(tmp_problem "$TMP_BASE")" || refuse "$why; set TMPDIR to the slot's scratch folder"
fi
TESTS="$ROOT/tests/ui"
if [ -n "${CUBEBI_UI_TESTS_DIR:-}" ]; then
  TESTS="$(realpath -e -- "$CUBEBI_UI_TESTS_DIR" 2>/dev/null)" || refuse "no folder CUBEBI_UI_TESTS_DIR=$CUBEBI_UI_TESTS_DIR"
  under_tmp "$TESTS" || refuse "CUBEBI_UI_TESTS_DIR=$CUBEBI_UI_TESTS_DIR is not under TMPDIR ($TMP_BASE)"
fi
list_pages "$TESTS"
if [ "$mode" = list ]; then printf '%s\n' "${PAGES[@]}"; exit 0; fi
for f in run.mjs driver.mjs; do [ -f "$TESTS/$f" ] || refuse "$TESTS holds no $f"; done
RUN=("${PAGES[@]}")
if [ -n "$ONLY" ]; then
  RUN=()
  for f in "${PAGES[@]}"; do if [ "$f" = "$ONLY" ]; then RUN=("$f"); fi; done
  [ "${#RUN[@]}" = 1 ] || refuse "no check file '$ONLY' in $TESTS/pages (--list prints the names)"
fi
if [ -n "$SHOTS" ]; then
  SHOTS="$(realpath -m -- "$SHOTS")"
  under_tmp "$SHOTS" || refuse "the --shots folder $SHOTS is not under TMPDIR ($TMP_BASE)"
  if [ -e "$SHOTS" ]; then
    [ -d "$SHOTS" ] || refuse "the --shots folder $SHOTS is not a folder"
    [ -z "$(ls -A -- "$SHOTS")" ] || refuse "the --shots folder $SHOTS is not empty"
  fi
fi
NODE_IMAGE="$(pinned_node "$ROOT/scripts/test-api.sh")" || refuse "scripts/test-api.sh pins no one Node image (NODE_IMAGE), so tests/ui/Dockerfile cannot be checked"
why="$(dockerfile_problem "$ROOT/tests/ui/Dockerfile" "$NODE_IMAGE")" || refuse "tests/ui/Dockerfile: $why. Nothing was built."

# ---- 5. The copy ---------------------------------------------------------------------------------------------------
psql_q() { docker exec "$COPY-db" psql -X -U bi_app -d bi_app -v ON_ERROR_STOP=1 -At "$@"; }
# leftovers: the number of reports, dashboards and folders whose name starts with apitest- (as test-api.sh counts them).
leftovers() {
  psql_q -c "select (select count(*) from reports where name like 'apitest-%') + (select count(*) from dashboards where name like 'apitest-%') + (select count(*) from folders where name like 'apitest-%')"
}
# contexts: the number of sessions that hold a "view as" context; returns 1 when it is not read as a number.
contexts() {
  local n
  n="$(psql_q -c "select count(*) from sessions where view_as is not null" 2>/dev/null)" || return 1
  [[ "$n" =~ ^[0-9]+$ ]] || return 1
  printf '%s' "$n"
}
# content_hash: rule 5 of the 1.1 plan, as in test-api.sh: only the hash leaves the function.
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

[ -z "$(docker ps -a --filter "name=^$CONTAINER\$" --format '{{.Names}}')" ] ||
  refuse "a container named $CONTAINER already exists (another run?); it is not removed automatically (test-ui.sh --clean removes it)"
before_left="$(leftovers)" || refuse "could not read $COPY-db (is the copy running? KEEP=1 ./scripts/rehearse-rebuild.sh --worktree)"
[ "$before_left" = 0 ] || {
  echo "test-ui: $before_left apitest- report(s), dashboard(s) or folder(s) already exist on $COPY-db; refusing to run." >&2
  echo "test-ui: they are left from a run that was killed, or were made by hand; make a new copy." >&2
  exit 1
}
before_contexts="$(contexts)" || refuse "could not count the sessions with a \"view as\" context on $COPY-db"
[ "$before_contexts" = 0 ] ||
  refuse "$before_contexts session(s) of $COPY-db hold a \"view as\" context already; make a new copy, or wait until the sessions have ended (up to 40 minutes). Nothing clears one by hand."
h1="$(content_hash)" || refuse "could not take the content hash on $COPY-db"
docker inspect -f '{{range $n, $_ := .NetworkSettings.Networks}}{{$n}} {{end}}' "$COPY-proxy" 2>/dev/null | tr ' ' '\n' | grep -qx -- "$COPY-net" ||
  refuse "$COPY-proxy is not attached to $COPY-net"
db_dir="$(docker inspect -f '{{index .Config.Labels "com.docker.compose.project.working_dir"}}' "$COPY-db" 2>/dev/null)" ||
  refuse "could not read the working-directory label of $COPY-db"
[ -n "$db_dir" ] && [ -f "$db_dir/.env" ] && [ -r "$db_dir/.env" ] || refuse "the copy's .env ($db_dir/.env) is missing or unreadable"
DEMO_PW="$(grep -E '^DEMO_USERS_PASSWORD=' "$db_dir/.env" | head -n 1 | cut -d= -f2-)" || DEMO_PW=""
[ "${#DEMO_PW}" -ge 12 ] && [[ ! "$DEMO_PW" =~ [[:cntrl:]] ]] || refuse "$db_dir/.env holds no usable DEMO_USERS_PASSWORD"

if [ -n "$SHOTS" ]; then mkdir -p -- "$SHOTS"; else SHOTS="$(mktemp -d "$TMP_BASE/cubebi-ui-shots$SLOT_SFX.XXXXXX")"; fi
PART=""
[ -z "${CUBEBI_UI_TESTS_DIR:-}" ] || PART="the scratch folder $TESTS"
[ -z "$ONLY" ] || PART="$ONLY${PART:+ in $PART}"
echo "UI checks against slot $SLOT's copy: $COPY_URL (containers $COPY-…)${PART:+; only $PART (a part, not the whole run)}"
echo "Content hash before: $h1"

# The image: always this tree's Dockerfile, on stdin, without a build context. No attestation, so the id is the layers'.
fresh=()
docker image inspect "$IMAGE" >/dev/null 2>&1 || { fresh=(--no-cache); echo "No image $IMAGE yet: building it without the layer cache (about a minute)."; }
docker build -q --attest type=provenance,disabled=true "${fresh[@]}" -t "$IMAGE" - <"$ROOT/tests/ui/Dockerfile" >/dev/null ||
  refuse "the image $IMAGE could not be built from tests/ui/Dockerfile"
echo "Image: $IMAGE $(docker image inspect -f '{{.Id}}' "$IMAGE")"

# ---- 6. The run ----------------------------------------------------------------------------------------------------
OBJECTS="apitest-ui-$(openssl rand -hex 4)"
[[ "$OBJECTS" =~ ^apitest-ui-[0-9a-f]{8}$ ]] || refuse "no random name for this run's objects"
# delete_own: this run's dashboards and reports, then its folders, by that exact prefix, as the app's own role. The folders
# go leaves first in the tree they form now (a check may have moved them): each round deletes those that hold nothing.
delete_own() {
  psql_q -q -c "begin; set local role bi_app; delete from dashboards where name like '$OBJECTS-%'; delete from reports where name like '$OBJECTS-%';
    do \$\$ begin loop
      delete from folders f where f.name like '$OBJECTS-%' and not exists (select from folders c where c.parent_id = f.id)
        and not exists (select from reports r where r.folder_id = f.id) and not exists (select from dashboards d where d.folder_id = f.id);
      exit when not found;
    end loop; end \$\$; commit" >/dev/null
}
started=0; judged=0
on_exit() {
  local rc=$? n
  trap - EXIT INT TERM HUP
  if [ "$started" = 1 ]; then
    # The container is removed first, so that nothing is created after the delete.
    { exec {to_ui}>&-; } 2>/dev/null || true
    for n in 1 2 3 4 5 6 7 8 9 10; do
      docker rm -f "$CONTAINER" >/dev/null 2>&1 || true
      kill -0 "$ui_pid" 2>/dev/null || break
      sleep 0.5
    done
  fi
  if [ "$started" = 1 ] || [ "$judged" = 0 ]; then
    delete_own || echo "test-ui: this run's objects ($OBJECTS-…) could not be deleted on $COPY-db" >&2
    echo "test-ui: the run was interrupted; its container and its objects are removed." >&2
    echo "UI CHECKS FAILED."
    [ "$rc" != 0 ] || rc=1
  fi
  exit "$rc"
}
trap on_exit EXIT
trap 'exit 130' INT
trap 'exit 143' TERM HUP

t0="$(date +%s)"
# The container's stdin is a pipe whose one writing end this shell holds. Its first line is the password, written by the
# shell's own printf, so no command line and no environment has it. When the script goes away, however it ends, the runner
# sees the end of its stdin and stops. The output is read by the shell itself (no child holds that pipe meanwhile).
ui_pid=""; output=""; rc=0
started=1
coproc UI {
  CUBEBI_UI_PORT="$COPY_PORT" CUBEBI_UI_UPSTREAM="$COPY-proxy" CUBEBI_UI_OBJECTS="$OBJECTS" \
    exec docker run -i --rm --init --name "$CONTAINER" --network "$COPY-net" --read-only --user "$(id -u):$(id -g)" \
    --cap-drop ALL --security-opt no-new-privileges --memory 2g --memory-swap 2g --pids-limit 2048 \
    --tmpfs /tmp:rw,nosuid,nodev,size=512m,mode=1777 -v "$TESTS:/ui:ro" -v "$SHOTS:/shots" -w /ui \
    -e CUBEBI_UI_PORT -e CUBEBI_UI_UPSTREAM -e CUBEBI_UI_OBJECTS \
    "$IMAGE" timeout -s KILL "$KILL_AFTER" node /ui/run.mjs "${RUN[@]}" 2>&1
}
ui_pid="$UI_PID"
exec {from_ui}<&"${UI[0]}" {to_ui}>&"${UI[1]}"
# In a subshell, so that a container that ended at once costs this line and not the script (SIGPIPE): the verdict says why.
(printf '%s\n' "$DEMO_PW" >&"$to_ui") 2>/dev/null || true
echo "Running ${#RUN[@]} check file(s); the output is shown when the run has ended and was searched for the password."
IFS= read -r -d '' output <&"$from_ui" || true
wait "$ui_pid" || rc=$?
started=0
took=$(($(date +%s) - t0))

# ---- 7. What it left, and the verdict ------------------------------------------------------------------------------
bad=0; hidden=0
fail() { printf 'test-ui: %s\n' "$*"; bad=1; }
if printf '%s' "$output" | holds_secret "$DEMO_PW"; then
  fail "the output held the demo users' password, so it is not shown (exit $rc)"
  output=""; hidden=1
else
  printf '%s' "$output"
fi
while IFS= read -r -d '' f; do
  if holds_secret "$DEMO_PW" <"$f"; then rm -f -- "$f"; fail "$(basename -- "$f") in the screenshot folder held the password; it is deleted"; fi
done < <(find "$SHOTS" -type f -print0)
unset DEMO_PW

after_left="$(leftovers)" || { after_left="an unknown number of"; }
if [ "$after_left" != 0 ]; then
  fail "$after_left apitest- object(s) were left by the checks"
  delete_own || fail "this run's objects could not be deleted"
  echo "test-ui: after deleting this run's ($OBJECTS-…): $(leftovers || echo "an unknown number") left"
fi
if after_contexts="$(contexts)"; then
  [ "$after_contexts" = 0 ] || fail "$after_contexts session(s) hold a \"view as\" context after the run"
else
  fail "the sessions with a \"view as\" context could not be counted after the run"
fi
h2="$(content_hash)" || h2="(could not be read)"
echo "Content hash after:  $h2"
[ "$h1" = "$h2" ] || fail "the saved content changed"
judged=1

if [ "$hidden" = 0 ]; then # an output that is not shown is not judged either: the run has failed already
  reasons="$(verdict "$rc" "$output" "${RUN[@]}")" || { printf '%s\n' "$reasons"; bad=1; }
fi
n_pass="$(printf '%s\n' "$output" | grep -c '^  PASS  ' || true)"
echo "Screenshots and requests.txt: $SHOTS"
echo "The run took $took s."
if [ "$bad" != 0 ]; then
  echo "UI CHECKS FAILED."
  [ "$rc" = 2 ] && exit 2
  exit 1
fi
if [ -n "$PART" ]; then echo "UI CHECKS of $PART PASSED (a part, not the whole run): $n_pass checks."
else echo "UI CHECKS PASSED: $n_pass checks in ${#RUN[@]} files, each in light and dark at 1280 and 390 px."; fi
