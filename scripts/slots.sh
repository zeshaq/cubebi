#!/usr/bin/env bash
# Slots (plan 1.1 package 8, ADR 0027): the closed table of names, ports and subnets per slot, and the slot binding.
# Every slot-aware script sources this file (". <its folder>/slots.sh") and calls slot_bind on the tree it lies in
# before it does anything else. Run directly:
#
#   ./scripts/slots.sh --table [N]   # the table of slot N (default: all four), one "what value" line each
#   ./scripts/slots.sh --self-test   # the table, the binding and the slot-aware scripts' refusals, in a throwaway
#                                    # repository with throwaway worktrees (TMPDIR), and the start-of-run cleanups of
#                                    # the test scripts on planted dummies in test-prefix mode (cubebi-slottest…)
#
# A slot is 0, 1, 2 or 3 (CUBEBI_SLOT). Slot 0 is the main checkout and today's names: the copy cubebi-rb on
# 127.0.0.1:18550-18556 and 10.246.11.0/24, the test families cubebi-kctest-…, cubebi-proxytest-…, … Slot N (1 to 3)
# is the worktree <repo>-slotN beside the main checkout, its scratch folder <scratch>/slotN, the copy cubebi-rbN on
# 18550+10N to 18556+10N and 10.246.(11+20N).0/24, the test families cubebi-kctestN-… on the third octet + 20N, and
# Kimi's cubebi-kimi-runN, cubebi-kimi-netN (10.246.(16+20N).0/24), cubebi-kimi-homeN, cubebi-kimi-guardN.
#
# The binding (slot_bind <tree>): the tree a script lies in decides its slot. The main checkout (a folder whose .git is
# the repository's own folder) is slot 0; <main>-slotN, a linked worktree of the same repository, is slot N; a copy
# folder of rehearse-rebuild.sh is the slot its name says (cubebi-rehearsal-XXXXXX: 0; cubebi-rehearsalN-XXXXXX, which
# must lie in a folder named slotN: N). Anything else is refused. CUBEBI_SLOT must equal that slot. Unset, it means slot
# 0 only in the main checkout and only while no slot worktree exists (git worktree list); in a slot worktree, in a copy
# folder, and in the main checkout while a slot worktree exists, unset is refused, so a shell that fell back to the
# main checkout cannot act as slot 0. A refusal prints "slot: refused: <why>" and returns 2, before anything else ran.
#
# Test-prefix mode (the self-tests only): CUBEBI_SLOT_TEST_PREFIX=cubebi-slottest- (or cubebi-slottestN-, the slot the
# self-test runs in) replaces "cubebi-" at the start of every test-family and copy name, so a self-test can plant and
# remove dummies of every slot without touching a real slot's names. The binding refuses it outside the self-test's
# throwaway repository (<TMPDIR>/cubebi-slottest.XXXXXX/repo and its worktrees repo-slotN).

# ---- The table ------------------------------------------------------------------------------------------------------

# The fixed test families and their third subnet octet in slot 0 (- for a family without a network of its own).
SLOT_FAMILIES="migtest:12 kctest:13 proxytest:14 kimitest:17 selftest:- rrtest:- apitest:- uitest:- hooktest:- docs-build:-"

slot_sfx() { if [ "$1" = 0 ]; then printf ''; else printf '%s' "$1"; fi; }
# slot_base: the start of every name (cubebi-, or the test prefix).
slot_base() { printf '%s' "${SLOT_TEST_PREFIX:-cubebi-}"; }
# slot_copy_project <N>: cubebi-rb or cubebi-rbN.
slot_copy_project() { printf '%srb%s' "$(slot_base)" "$(slot_sfx "$1")"; }
# slot_port <N> <slot-0 port>: the port in slot N (18550 + 10N, ...).
slot_port() { printf '%s' "$(($2 + 10 * $1))"; }
# slot_port4 <N>: the first four digits of slot N's copy ports (1855, 1856, 1857, 1858).
slot_port4() { printf '%s' "$((1855 + $1))"; }
# slot_octet <N> <slot-0 octet>: the third octet in slot N (+ 20N).
slot_octet() { printf '%s' "$(($2 + 20 * $1))"; }
slot_copy_subnet() { printf '10.246.%s.0/24' "$(slot_octet "$1" 11)"; }
slot_test_subnet() { printf '10.246.%s.0/24' "$(slot_octet "$1" "$2")"; }
# slot_family <N> <family>: the name prefix of a test family in slot N (cubebi-kctest, cubebi-kctest2, ...).
slot_family() { printf '%s%s%s' "$(slot_base)" "$2" "$(slot_sfx "$1")"; }
# Kimi (real runs in slots 1 to 3 only, D-1.1-p10; slot 0's names are those of package 7).
slot_kimi_run() { printf 'cubebi-kimi-run%s' "$(slot_sfx "$1")"; }
slot_kimi_helper() { printf 'cubebi-kimi-helper%s' "$(slot_sfx "$1")"; }
slot_kimi_net() { printf 'cubebi-kimi-net%s' "$(slot_sfx "$1")"; }
slot_kimi_subnet() { printf '10.246.%s.0/24' "$(slot_octet "$1" 16)"; }
slot_kimi_home() { printf 'cubebi-kimi-home%s' "$(slot_sfx "$1")"; }
slot_kimi_guard() { printf 'cubebi-kimi-guard%s' "$(slot_sfx "$1")"; }
slot_kimi_image() { printf 'cubebi-kimi%s:local' "$(slot_sfx "$1")"; }

# slot_of_name <docker object name>: "<slot> <class>" by the closed table, or "- none" for a name in no row (today's
# rules apply to it). Classes: copy (a throwaway copy), test (a throwaway test object, the self-tests' cubebi-slottest…
# names included), kimi (a Kimi run's container or network), kimi-standing (Kimi's sign-in and guard volumes, which are
# never throwaway).
slot_of_name() {
  local n="$1" s
  if [[ "$n" =~ ^cubebi-rb-  ]]; then echo "0 copy"; return; fi
  if [[ "$n" =~ ^cubebi-rb([1-3])- ]]; then echo "${BASH_REMATCH[1]} copy"; return; fi
  if [[ "$n" =~ ^cubebi-(migtest|kctest|proxytest|kimitest|selftest|rrtest|apitest)([1-3]?)- ]] ||
     [[ "$n" =~ ^cubebi-(apitest|uitest|hooktest|docs-build)([1-3]?)$ ]] || [[ "$n" =~ ^cubebi-(slottest)([1-3]?)- ]]; then
    s="${BASH_REMATCH[2]}"; echo "${s:-0} test"; return
  fi
  if [[ "$n" =~ ^cubebi-kimi-(home|guard)([1-3]?)$ ]]; then s="${BASH_REMATCH[2]}"; echo "${s:-0} kimi-standing"; return; fi
  if [[ "$n" =~ ^cubebi-kimi-(run|net)([1-3]?)$ ]] || [[ "$n" =~ ^cubebi-kimi-(helper)([1-3]?)- ]]; then
    s="${BASH_REMATCH[2]}"; echo "${s:-0} kimi"; return
  fi
  echo "- none"
}

# ---- The binding ----------------------------------------------------------------------------------------------------

_slot_git() {
  env -u GIT_DIR -u GIT_WORK_TREE -u GIT_INDEX_FILE -u GIT_COMMON_DIR -u GIT_OBJECT_DIRECTORY \
    -u GIT_ALTERNATE_OBJECT_DIRECTORIES -u GIT_CEILING_DIRECTORIES git -c core.fsmonitor=false -c core.hooksPath=/dev/null "$@"
}
_slot_refuse() { printf 'slot: refused: %s\n' "$*" >&2; return 2; }

# slot_tree_info <tree>: sets SLOT_KIND (main, worktree or copy), SLOT_TREE_SLOT, SLOT_TREE, SLOT_MAIN (empty for a copy
# folder) and SLOT_WORKTREES (the slot worktrees that exist, space-separated numbers), or prints why and returns 2.
slot_tree_info() {
  local t base parent top common main list n p
  SLOT_KIND=""; SLOT_TREE_SLOT=""; SLOT_MAIN=""; SLOT_WORKTREES=""
  t="$(cd "$1" 2>/dev/null && pwd -P)" || { _slot_refuse "the folder $1 does not exist"; return 2; }
  SLOT_TREE="$t"
  base="$(basename -- "$t")"; parent="$(basename -- "$(dirname -- "$t")")"
  if [[ "$base" =~ ^cubebi-rehearsal-[A-Za-z0-9]{6}$ ]]; then
    SLOT_KIND=copy; SLOT_TREE_SLOT=0; return 0
  fi
  if [[ "$base" =~ ^cubebi-rehearsal([1-3])-[A-Za-z0-9]{6}$ ]]; then
    n="${BASH_REMATCH[1]}"
    [ "$parent" = "slot$n" ] ||
      { _slot_refuse "$t is a copy folder of slot $n, but it does not lie in that slot's scratch folder (a folder named slot$n)"; return 2; }
    SLOT_KIND=copy; SLOT_TREE_SLOT="$n"; return 0
  fi
  { [ -e "$t/.git" ] || [ -L "$t/.git" ]; } ||
    { _slot_refuse "$t is neither a checkout of this repository (no .git) nor a copy folder of rehearse-rebuild.sh"; return 2; }
  top="$(_slot_git -C "$t" rev-parse --show-toplevel 2>/dev/null)" && top="$(cd "$top" && pwd -P)" ||
    { _slot_refuse "git cannot read the checkout $t"; return 2; }
  [ "$top" = "$t" ] || { _slot_refuse "$t is not the top of its checkout ($top)"; return 2; }
  common="$(_slot_git -C "$t" rev-parse --path-format=absolute --git-common-dir 2>/dev/null)" &&
    common="$(cd "$common" && pwd -P)" || { _slot_refuse "git cannot read the repository folder of $t"; return 2; }
  [ "$(basename -- "$common")" = .git ] || { _slot_refuse "the repository folder of $t is not a .git folder ($common)"; return 2; }
  main="$(dirname -- "$common")"
  SLOT_MAIN="$main"
  list="$(_slot_git -C "$main" worktree list --porcelain 2>/dev/null)" || { _slot_refuse "git worktree list failed in $main"; return 2; }
  for n in 1 2 3; do
    while IFS= read -r p; do
      [ "$p" = "worktree $main-slot$n" ] && SLOT_WORKTREES="${SLOT_WORKTREES:+$SLOT_WORKTREES }$n"
    done <<<"$list"
  done
  if [ "$t" = "$main" ]; then
    [ -d "$t/.git" ] && [ ! -L "$t/.git" ] || { _slot_refuse "$t/.git is not a folder"; return 2; }
    SLOT_KIND=main; SLOT_TREE_SLOT=0; return 0
  fi
  if [[ "$t" =~ ^"$main"-slot([1-3])$ ]]; then
    n="${BASH_REMATCH[1]}"
    [ -f "$t/.git" ] && [ ! -L "$t/.git" ] || { _slot_refuse "$t is not a linked worktree (its .git is not a file)"; return 2; }
    case " $SLOT_WORKTREES " in *" $n "*) ;; *) _slot_refuse "$t is not in git worktree list of $main"; return 2 ;; esac
    SLOT_KIND=worktree; SLOT_TREE_SLOT="$n"; return 0
  fi
  _slot_refuse "$t is a checkout of $main but neither the main checkout nor a slot worktree ($main-slot1 to -slot3)"
  return 2
}

# slot_bind <tree> [what]: the binding. Sets SLOT, SLOT_SFX, SLOT_BASE and everything slot_tree_info sets, and exports
# CUBEBI_SLOT=SLOT for the scripts this one starts; or prints why and returns 2. [what] names the script in the message.
slot_bind() {
  local want="${CUBEBI_SLOT-}" who="${2:-this script}"
  SLOT_TEST_PREFIX=""
  if [ -n "${CUBEBI_SLOT_TEST_PREFIX:-}" ]; then
    [[ "$CUBEBI_SLOT_TEST_PREFIX" =~ ^cubebi-slottest[1-3]?-$ ]] ||
      { _slot_refuse "CUBEBI_SLOT_TEST_PREFIX must be cubebi-slottest- or cubebi-slottestN- (the self-tests' mode)"; return 2; }
    SLOT_TEST_PREFIX="$CUBEBI_SLOT_TEST_PREFIX"
  fi
  if [ -n "$want" ] && ! [[ "$want" =~ ^[0-3]$ ]]; then
    _slot_refuse "CUBEBI_SLOT=$want: a slot is 0, 1, 2 or 3"; return 2
  fi
  slot_tree_info "$1" || return 2
  # Test-prefix mode only in a self-test's throwaway repository (<TMPDIR>/cubebi-slottest.XXXXXX/repo and its
  # worktrees), never in a real checkout or a copy folder (G1 pass 1 of package 8, notes): with the prefix a real copy
  # would be built under cubebi-slottest… names, and run-kimi.sh would no longer see its slot's real copy.
  if [ -n "$SLOT_TEST_PREFIX" ]; then
    [ "$SLOT_KIND" != copy ] && [[ "$SLOT_MAIN" =~ /cubebi-slottest\.[A-Za-z0-9]{6}/repo$ ]] ||
      { _slot_refuse "CUBEBI_SLOT_TEST_PREFIX is set, but $SLOT_TREE is not in a self-test's throwaway repository (<TMPDIR>/cubebi-slottest.XXXXXX/repo); unset it"; return 2; }
  fi
  if [ -z "$want" ]; then
    case "$SLOT_KIND" in
      copy) _slot_refuse "CUBEBI_SLOT is unset in the copy folder $SLOT_TREE (slot $SLOT_TREE_SLOT): set it to that slot"; return 2 ;;
      worktree) _slot_refuse "CUBEBI_SLOT is unset in the slot worktree $SLOT_TREE: set CUBEBI_SLOT=$SLOT_TREE_SLOT (no default while a slot worktree exists)"; return 2 ;;
      main)
        if [ -n "$SLOT_WORKTREES" ]; then
          _slot_refuse "CUBEBI_SLOT is unset in the main checkout while slot worktrees exist ($SLOT_WORKTREES): it has no default then; set CUBEBI_SLOT=0 for the main checkout"
          return 2
        fi
        want=0 ;;
    esac
  fi
  if [ "$want" != "$SLOT_TREE_SLOT" ]; then
    _slot_refuse "CUBEBI_SLOT=$want, but $who lies in $SLOT_TREE, which is slot $SLOT_TREE_SLOT ($SLOT_KIND)"; return 2
  fi
  SLOT="$want"; SLOT_SFX="$(slot_sfx "$SLOT")"; SLOT_BASE="$(slot_base)"
  export CUBEBI_SLOT="$SLOT"
  return 0
}

# slot_main_env: the main checkout's .env (a linked worktree has none; plan 1.1 package 8, step 3), or the tree's own.
slot_main_env() { if [ -n "${SLOT_MAIN:-}" ]; then printf '%s/.env' "$SLOT_MAIN"; else printf '%s/.env' "$SLOT_TREE"; fi; }

# slot_url_ok <url> <slot>: prints the container prefix the URL names for that slot (cubebi-rbN for the slot's copy
# address 127.0.0.1:1855x+10N, cubebi for the live 18450), or nothing and returns 1. One optional trailing slash.
slot_url_prefix() {
  local url="${1%/}" s="$2"
  if [[ "$url" =~ ^http://127\.0\.0\.1:$(slot_port4 "$s")[0-9]$ ]]; then slot_copy_project "$s"; return 0; fi
  if [[ "$url" =~ ^http://127\.0\.0\.1:18450$ ]]; then printf 'cubebi'; return 0; fi
  return 1
}

# ---- Run directly ---------------------------------------------------------------------------------------------------

_slot_table() {
  local n="$1" f fam oct
  echo "slot $n"
  echo "  copy project       $(slot_copy_project "$n") (containers, volumes and images $(slot_copy_project "$n")-…)"
  echo "  copy ports         127.0.0.1:$(slot_port "$n" 18550)-$(slot_port "$n" 18556)"
  echo "  copy subnet        $(slot_copy_subnet "$n")"
  echo "  copy folders       cubebi-rehearsal$(slot_sfx "$n")-XXXXXX$([ "$n" = 0 ] || echo " under <scratch>/slot$n")"
  for f in $SLOT_FAMILIES; do
    fam="${f%%:*}"; oct="${f##*:}"
    printf '  test family        %s%s\n' "$(slot_family "$n" "$fam")" "$([ "$oct" = - ] || echo " ($(slot_test_subnet "$n" "$oct"))")"
  done
  echo "  kimi run           $(slot_kimi_run "$n"), helpers $(slot_kimi_helper "$n")-…"
  echo "  kimi network       $(slot_kimi_net "$n") ($(slot_kimi_subnet "$n"))"
  echo "  kimi volumes       $(slot_kimi_home "$n") $(slot_kimi_guard "$n")"
  echo "  kimi image         $(slot_kimi_image "$n")"
}

# The scripts the self-test runs for their binding refusals: "<script> <arguments...>" (each must refuse before it
# runs docker, git commands that write, or anything else).
SLOT_SCRIPTS='scripts/rehearse-rebuild.sh --remove
scripts/verify.sh --deploy-only
scripts/test-api.sh
scripts/test-ui.sh
scripts/seed-demo.sh
scripts/seed-users.sh --unforced
scripts/test-restore-runbook.sh
scripts/test-migrations.sh
scripts/test-keycloak.sh
scripts/test-realm.sh
scripts/test-proxy.sh
scripts/run-kimi.sh --check /nonexistent
scripts/agent-fingerprint.sh capture /nonexistent/capture.txt --no-docker'

_slot_self_test() {
  unset GIT_DIR GIT_INDEX_FILE GIT_WORK_TREE GIT_OBJECT_DIRECTORY GIT_ALTERNATE_OBJECT_DIRECTORIES GIT_COMMON_DIR
  local here passes=0 failures=0 out rc tmp
  here="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd -P)"
  [ -n "${TMPDIR:-}" ] && [ -d "$TMPDIR" ] || { echo "slots: --self-test needs TMPDIR (the slot's scratch folder)" >&2; return 2; }
  # The slot this self-test runs in: its own planted names carry it (cubebi-slottest-, cubebi-slottestN-).
  slot_bind "$here" "slots.sh" || return 2
  # Globals (not local): the EXIT trap runs after this function has returned.
  SLOTTEST_TP="cubebi-slottest$(slot_sfx "$SLOT")-"
  local TP="$SLOTTEST_TP"
  SLOTTEST_TMP="$(mktemp -d "$(cd "$TMPDIR" && pwd -P)/cubebi-slottest.XXXXXX")"
  tmp="$SLOTTEST_TMP"
  local planted=()
  _cleanup() {
    local x TP="${SLOTTEST_TP:-}"
    # Never with an empty or unexpected prefix: the filters below would then match other names.
    [[ "$TP" =~ ^cubebi-slottest[1-3]?-$ ]] || { echo "slots: cleanup refused: no test prefix" >&2; return 0; }
    for x in $(docker ps -a --filter "name=^$TP" --format '{{.Names}}' 2>/dev/null); do
      case "$x" in "$TP"*) docker rm -fv "$x" >/dev/null 2>&1 || true ;; esac
    done
    for x in $(docker volume ls --filter "name=^$TP" --format '{{.Name}}' 2>/dev/null); do
      case "$x" in "$TP"*) docker volume rm "$x" >/dev/null 2>&1 || true ;; esac
    done
    case "${SLOTTEST_TMP:-}" in */cubebi-slottest.??????) rm -rf -- "$SLOTTEST_TMP" ;; esac
  }
  trap _cleanup EXIT
  expect() { if [ "$2" = "$3" ]; then printf '  PASS  %s\n' "$1"; passes=$((passes + 1))
             else printf '  FAIL  %s (wanted %s, got %s)\n' "$1" "${2:-(empty)}" "${3:-(empty)}"; failures=$((failures + 1)); fi; }

  echo "The closed table (slots 0 to 3)"
  local SLOT_TEST_PREFIX=""
  expect "slot 0 is today's names" "cubebi-rb 18550 18556 10.246.11.0/24 cubebi-kctest 10.246.13.0/24 cubebi-kimi-net 10.246.16.0/24 cubebi-kimi-home" \
    "$(slot_copy_project 0) $(slot_port 0 18550) $(slot_port 0 18556) $(slot_copy_subnet 0) $(slot_family 0 kctest) $(slot_test_subnet 0 13) $(slot_kimi_net 0) $(slot_kimi_subnet 0) $(slot_kimi_home 0)"
  expect "slot 1" "cubebi-rb1 18560 18566 10.246.31.0/24 cubebi-migtest1 10.246.32.0/24 cubebi-kimi-net1 10.246.36.0/24 cubebi-kimi-guard1 cubebi-kimi1:local" \
    "$(slot_copy_project 1) $(slot_port 1 18550) $(slot_port 1 18556) $(slot_copy_subnet 1) $(slot_family 1 migtest) $(slot_test_subnet 1 12) $(slot_kimi_net 1) $(slot_kimi_subnet 1) $(slot_kimi_guard 1) $(slot_kimi_image 1)"
  expect "slot 2" "cubebi-rb2 18570 18576 10.246.51.0/24 cubebi-proxytest2 10.246.54.0/24 cubebi-kimitest2 10.246.57.0/24 cubebi-kimi-net2 10.246.56.0/24" \
    "$(slot_copy_project 2) $(slot_port 2 18550) $(slot_port 2 18556) $(slot_copy_subnet 2) $(slot_family 2 proxytest) $(slot_test_subnet 2 14) $(slot_family 2 kimitest) $(slot_test_subnet 2 17) $(slot_kimi_net 2) $(slot_kimi_subnet 2)"
  expect "slot 3" "cubebi-rb3 18580 18586 10.246.71.0/24 cubebi-kctest3 10.246.73.0/24 10.246.78.0/24 cubebi-kimi-run3 10.246.76.0/24" \
    "$(slot_copy_project 3) $(slot_port 3 18550) $(slot_port 3 18556) $(slot_copy_subnet 3) $(slot_family 3 kctest) $(slot_test_subnet 3 13) $(slot_test_subnet 3 18) $(slot_kimi_run 3) $(slot_kimi_subnet 3)"
  local name want
  while read -r name want; do
    expect "slot_of_name $name" "${want/_/ }" "$(slot_of_name "$name")"
  done <<'EOF'
cubebi-rb-db 0_copy
cubebi-rb1-db 1_copy
cubebi-rb3-pgdata 3_copy
cubebi-rb4-db -_none
cubebi-rb10-db -_none
cubebi-rbx-db -_none
cubebi-db -_none
cubebi-pgdata -_none
cubebi-kctest-db 0_test
cubebi-kctest2-net 2_test
cubebi-migtest3-run-e1 3_test
cubebi-proxytest-proxy 0_test
cubebi-kimitest1-run1 1_test
cubebi-selftest-db 0_test
cubebi-rrtest2-x 2_test
cubebi-apitest 0_test
cubebi-apitest1 1_test
cubebi-apitest2-sessions 2_test
cubebi-uitest 0_test
cubebi-uitest1 1_test
cubebi-uitest3 3_test
cubebi-uitest4 -_none
cubebi-uitest-x -_none
cubebi-uitests -_none
cubebi-hooktest3 3_test
cubebi-docs-build 0_test
cubebi-docs-build2 2_test
cubebi-slottest-kctest2-dummy 0_test
cubebi-slottest1-kctest2-dummy 1_test
cubebi-kimi-home 0_kimi-standing
cubebi-kimi-home2 2_kimi-standing
cubebi-kimi-guard1 1_kimi-standing
cubebi-kimi-run1 1_kimi
cubebi-kimi-net3 3_kimi
cubebi-kimi-helper2-probe-1 2_kimi
cubebi-kimi-home4 -_none
cubebi-kctest4-db -_none
EOF
  # Slot 0's standing Kimi volumes keep today's rules by name too (they are retired after the merge, D-1.1-p10).
  expect "slot_of_name cubebi-kimi-guard (slot 0, kept as non-throwaway)" "0 kimi-standing" "$(slot_of_name cubebi-kimi-guard)"

  echo "The binding: a throwaway repository, its main checkout and worktrees for slots 1 and 2"
  local M="$tmp/repo" g=(env GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1 git -c user.name=self-test
    -c user.email=self-test@example.invalid -c core.hooksPath=/dev/null)
  mkdir -p "$M"
  # The tree: this tree's tracked and untracked (not ignored) files, so the scripts are the ones under test.
  (cd "$here" && git ls-files -z --cached --others --exclude-standard) | (cd "$here" && while IFS= read -r -d '' f; do
    if [ -f "$f" ] && [ ! -L "$f" ]; then printf '%s\0' "$f"; fi; done) | (cd "$here" && tar --null -T - -cf -) | tar -xf - -C "$M"
  "${g[@]}" -C "$M" init -q -b main
  "${g[@]}" -C "$M" add -A
  "${g[@]}" -C "$M" commit -qm "slottest base"
  bind() { # bind <tree> [CUBEBI_SLOT|-]: prints the slot or "refused"
    ( if [ "${2:--}" = - ]; then unset CUBEBI_SLOT; else export CUBEBI_SLOT="$2"; fi
      unset CUBEBI_SLOT_TEST_PREFIX
      if slot_bind "$1" 2>/dev/null; then echo "$SLOT"; else echo refused; fi )
  }
  expect "the main checkout, no slot worktree, CUBEBI_SLOT unset: slot 0" 0 "$(bind "$M")"
  expect "  ... CUBEBI_SLOT=0: slot 0" 0 "$(bind "$M" 0)"
  expect "  ... CUBEBI_SLOT=1: refused" refused "$(bind "$M" 1)"
  "${g[@]}" -C "$M" worktree add -q --detach "$M-slot1" main
  "${g[@]}" -C "$M" worktree add -q --detach "$M-slot2" main
  "${g[@]}" -C "$M" worktree add -q --detach "$tmp/elsewhere" main
  expect "the main checkout while slot worktrees exist, CUBEBI_SLOT unset: refused (no default)" refused "$(bind "$M")"
  expect "  ... CUBEBI_SLOT=0: slot 0" 0 "$(bind "$M" 0)"
  expect "  ... CUBEBI_SLOT=1: refused" refused "$(bind "$M" 1)"
  expect "slot 1's worktree, CUBEBI_SLOT=1: slot 1" 1 "$(bind "$M-slot1" 1)"
  expect "slot 1's worktree, CUBEBI_SLOT unset: refused" refused "$(bind "$M-slot1")"
  expect "slot 2's worktree, CUBEBI_SLOT=1: refused" refused "$(bind "$M-slot2" 1)"
  expect "slot 2's worktree, CUBEBI_SLOT=2: slot 2" 2 "$(bind "$M-slot2" 2)"
  expect "slot 2's worktree, CUBEBI_SLOT=0: refused" refused "$(bind "$M-slot2" 0)"
  expect "CUBEBI_SLOT=4: refused" refused "$(bind "$M-slot2" 4)"
  expect "CUBEBI_SLOT=x: refused" refused "$(bind "$M" x)"
  expect "a worktree that is not a slot's: refused" refused "$(bind "$tmp/elsewhere" 0)"
  expect "a sub-folder of a checkout: refused" refused "$(bind "$M/scripts" 0)"
  mkdir -p "$tmp/plain"
  expect "a folder that is no checkout and no copy folder: refused" refused "$(bind "$tmp/plain" 0)"
  mkdir -p "$tmp/slot1/cubebi-rehearsal1-Ab12Cd" "$tmp/slot2/cubebi-rehearsal1-Ef34Gh" "$tmp/x/cubebi-rehearsal-Ij56Kl"
  expect "slot 1's copy folder under slot1/, CUBEBI_SLOT=1: slot 1" 1 "$(bind "$tmp/slot1/cubebi-rehearsal1-Ab12Cd" 1)"
  expect "  ... CUBEBI_SLOT=2: refused" refused "$(bind "$tmp/slot1/cubebi-rehearsal1-Ab12Cd" 2)"
  expect "  ... CUBEBI_SLOT unset: refused" refused "$(bind "$tmp/slot1/cubebi-rehearsal1-Ab12Cd")"
  expect "a copy folder of slot 1 under slot2/: refused" refused "$(bind "$tmp/slot2/cubebi-rehearsal1-Ef34Gh" 1)"
  expect "slot 0's copy folder, CUBEBI_SLOT=0: slot 0" 0 "$(bind "$tmp/x/cubebi-rehearsal-Ij56Kl" 0)"
  expect "  ... CUBEBI_SLOT=1: refused" refused "$(bind "$tmp/x/cubebi-rehearsal-Ij56Kl" 1)"
  expect "the main checkout's .env is the env file of every slot" "$M/.env $M/.env" \
    "$( (export CUBEBI_SLOT=2; slot_bind "$M-slot2" 2>/dev/null; slot_main_env); echo -n ' '; (export CUBEBI_SLOT=0; slot_bind "$M" 2>/dev/null; slot_main_env))"
  expect "a test prefix that is not cubebi-slottest[N]-: refused" refused \
    "$( (export CUBEBI_SLOT=0 CUBEBI_SLOT_TEST_PREFIX=cubebi-rb-; slot_bind "$M" 2>/dev/null && echo "$SLOT" || echo refused) )"
  # The test prefix only in the self-test's throwaway repository (G1 pass 1 of package 8, notes).
  pbind() { # pbind <tree> <CUBEBI_SLOT>: binds with this self-test's prefix; prints the slot or "refused"
    ( export CUBEBI_SLOT="$2" CUBEBI_SLOT_TEST_PREFIX="$TP"; if slot_bind "$1" 2>/dev/null; then echo "$SLOT"; else echo refused; fi )
  }
  expect "the test prefix in the self-test's throwaway repository (main checkout, slot 2's worktree): bound" "0 2" \
    "$(pbind "$M" 0) $(pbind "$M-slot2" 2)"
  expect "the test prefix in this real checkout: refused" refused "$(pbind "$here" "$SLOT")"
  "${g[@]}" init -q -b main "$tmp/other"
  expect "the test prefix in another repository's main checkout: refused (unset there: slot 0)" "refused 0" \
    "$(pbind "$tmp/other" 0) $(bind "$tmp/other" 0)"
  expect "the test prefix in a copy folder: refused" refused "$(pbind "$tmp/x/cubebi-rehearsal-Ij56Kl" 0)"

  echo "Every slot-aware script refuses before it does anything (a stub docker records any call)"
  mkdir -p "$tmp/bin"
  printf '#!/bin/sh\necho "$*" >>"%s/docker-calls"\nexit 1\n' "$tmp" >"$tmp/bin/docker"; chmod +x "$tmp/bin/docker"
  # The stub must be the docker these cases run (G1 pass 2 of package 8, notes): if it could not be run (a TMPDIR on a
  # noexec mount, a failed chmod), bash would fall through to the real docker. stub_is_docker <PATH> <record file>:
  # docker resolves to the stub on that PATH, and a call through it lands in its record file. Otherwise the self-test
  # stops here (exit 2), before any case.
  stub_is_docker() {
    local got
    got="$(env PATH="$1" bash --noprofile --norc -c 'command -v docker' 2>/dev/null)" || return 1
    case "$got" in "$tmp/bin/docker" | "$tmp/sbin/docker") ;; *) return 1 ;; esac
    rm -f "$2"
    env PATH="$1" bash --noprofile --norc -c 'docker stub-probe' >/dev/null 2>&1
    [ -s "$2" ] && grep -qx 'stub-probe' "$2" || return 1
    rm -f "$2"
  }
  stub_is_docker "$tmp/bin:$PATH" "$tmp/docker-calls" ||
    { echo "slots: --self-test stopped: the stub $tmp/bin/docker is not the docker the cases would run (cannot be run, or another docker comes first); no case was run" >&2; return 2; }
  # The cases that get past every check to a docker call (seed-demo.sh, test-ui.sh) run with a PATH that holds only the stub and the
  # tools they need, so they cannot reach the real docker at all, stub or not.
  local t tp
  mkdir -p "$tmp/sbin"
  for t in bash sh env git dirname basename cat tail head sed grep tr cut realpath find sort wc; do
    tp="$(command -v "$t")" && [ "${tp#/}" != "$tp" ] && ln -s "$tp" "$tmp/sbin/$t" ||
      { echo "slots: --self-test stopped: $t is not an executable on PATH" >&2; return 2; }
  done
  ln -s "$tmp/bin/docker" "$tmp/sbin/docker"
  expect "the sealed PATH for the cases that reach a docker call holds no docker but the stub" "$tmp/sbin/docker yes" \
    "$(env PATH="$tmp/sbin" bash --noprofile --norc -c 'command -v docker') $(stub_is_docker "$tmp/sbin" "$tmp/docker-calls" && echo yes || echo no)"
  local line script args tree s what
  while IFS= read -r line; do
    script="${line%% *}"; args="${line#"$script"}"
    for what in "main|-" "main|1" "slot2|1" "slot2|4" "slot2|-" "slot1|2"; do
      tree="${what%%|*}"; s="${what#*|}"
      case "$tree" in main) tree="$M" ;; slot1) tree="$M-slot1" ;; slot2) tree="$M-slot2" ;; esac
      rm -f "$tmp/docker-calls"
      # shellcheck disable=SC2086 # the arguments are fixed words
      out="$(cd "$tree" && if [ "$s" = - ]; then unset CUBEBI_SLOT; else export CUBEBI_SLOT="$s"; fi
        env -u CUBEBI_URL -u CUBEBI_PREFIX -u CUBEBI_ENV_FILE TMPDIR="$tmp" PATH="$tmp/bin:$PATH" bash "$tree/$script" $args 2>&1)" &&
        rc=0 || rc=$?
      expect "$script in ${what%%|*} with CUBEBI_SLOT=${s/-/(unset)}: refused by the binding, exit 2, no docker call" \
        "2 yes no" "$rc $(case "$out" in *"slot: refused:"*) echo yes ;; *) echo no ;; esac) $([ -e "$tmp/docker-calls" ] && echo yes || echo no)"
    done
  done <<<"$SLOT_SCRIPTS"

  echo "One slot's prefix with another slot's ports (verify.sh, test-api.sh, test-ui.sh, seed-demo.sh): refused before any docker call"
  # Each case checks the text of its own refusal too: another exit 2 (the binding's, a missing tool) is not the case's.
  local spec url pfx why
  for script in scripts/verify.sh scripts/test-api.sh scripts/seed-demo.sh; do
    for spec in "http://127.0.0.1:18570|" "http://127.0.0.1:18560|cubebi-rb2" "http://127.0.0.1:18550|" \
      "http://127.0.0.1:18560|cubebi-rb" "http://127.0.0.1:18460|"; do
      url="${spec%%|*}"; pfx="${spec#*|}"
      case "$script|$pfx" in
        scripts/verify.sh\|) why="; got $url " ;;                    # the live prefix (the default) with a copy's address
        scripts/verify.sh\|*) why="CUBEBI_PREFIX=$pfx is neither the live stack (cubebi) nor slot 1's copy (cubebi-rb1)" ;;
        *\|) why="refusing CUBEBI_URL=$url: in slot 1 only " ;;
        *) why="CUBEBI_PREFIX=$pfx does not match $url " ;;
      esac
      rm -f "$tmp/docker-calls"
      out="$(cd "$M-slot1" && env -u CUBEBI_PREFIX CUBEBI_SLOT=1 CUBEBI_URL="$url" ${pfx:+CUBEBI_PREFIX="$pfx"} TMPDIR="$tmp" PATH="$tmp/bin:$PATH" \
        bash "$M-slot1/$script" 2>&1)" && rc=0 || rc=$?
      expect "$script in slot 1 with CUBEBI_URL=$url${pfx:+ CUBEBI_PREFIX=$pfx}: refused (exit 2) with its own text, no docker call" \
        "2 yes no" "$rc $(case "$out" in *"$why"*) echo yes ;; *) echo no ;; esac) $([ -e "$tmp/docker-calls" ] && echo yes || echo no)"
    done
  done
  # test-ui.sh refuses a TMPDIR not named slot1 with exit 2 too, so its cases have one it accepts, and each checks the
  # text of its own refusal (G1 pass 2 of package 9, S1). First the baseline: what they differ from reaches docker.
  local ui_text
  rm -f "$tmp/docker-calls"
  out="$(cd "$M-slot1" && env -u CUBEBI_UI_TESTS_DIR CUBEBI_SLOT=1 CUBEBI_URL=http://127.0.0.1:18560 CUBEBI_PREFIX=cubebi-rb1 \
    TMPDIR="$tmp/slot1" PATH="$tmp/sbin" bash "$M-slot1/scripts/test-ui.sh" 2>&1)" && rc=0 || rc=$?
  expect "scripts/test-ui.sh in slot 1 with its own address and prefix gets past the checks (to the stub docker, cubebi-rb1-db)" "2 yes yes" \
    "$rc $(case "$out" in *"could not read cubebi-rb1-db"*) echo yes ;; *) echo no ;; esac) $([ -e "$tmp/docker-calls" ] && grep -q '^exec cubebi-rb1-db ' "$tmp/docker-calls" && echo yes || echo no)"
  while IFS='|' read -r url pfx ui_text; do
    rm -f "$tmp/docker-calls"
    out="$(cd "$M-slot1" && env -u CUBEBI_PREFIX -u CUBEBI_UI_TESTS_DIR CUBEBI_SLOT=1 CUBEBI_URL="$url" ${pfx:+CUBEBI_PREFIX="$pfx"} \
      TMPDIR="$tmp/slot1" PATH="$tmp/bin:$PATH" bash "$M-slot1/scripts/test-ui.sh" 2>&1)" && rc=0 || rc=$?
    expect "scripts/test-ui.sh in slot 1 with CUBEBI_URL=$url${pfx:+ CUBEBI_PREFIX=$pfx}: refused (exit 2) with its own text, no docker call" \
      "2 yes no" "$rc $(case "$out" in *"$ui_text"*) echo yes ;; *) echo no ;; esac) $([ -e "$tmp/docker-calls" ] && echo yes || echo no)"
  done <<'EOF'
http://127.0.0.1:18570||http://127.0.0.1:18570 is the copy of another slot; slot 1's is
http://127.0.0.1:18560|cubebi-rb2|CUBEBI_PREFIX=cubebi-rb2 does not match http://127.0.0.1:18560
http://127.0.0.1:18550||http://127.0.0.1:18550 is the copy of another slot; slot 1's is
http://127.0.0.1:18560|cubebi-rb|CUBEBI_PREFIX=cubebi-rb does not match http://127.0.0.1:18560
http://127.0.0.1:18460||CUBEBI_URL=http://127.0.0.1:18460 is not the address of slot 1's copy
EOF
  rm -f "$tmp/docker-calls"
  out="$(cd "$M-slot1" && env CUBEBI_SLOT=1 CUBEBI_URL=http://127.0.0.1:18560 CUBEBI_PREFIX=cubebi-rb1 TMPDIR="$tmp" \
    PATH="$tmp/sbin" bash "$M-slot1/scripts/seed-demo.sh" 2>&1)" && rc=0 || rc=$?
  expect "seed-demo.sh in slot 1 with its own address and prefix gets past the allow-list (to the stub docker)" "yes" \
    "$([ -e "$tmp/docker-calls" ] && grep -q 'cubebi-rb1-db' "$tmp/docker-calls" && echo yes || echo no)"

  # test-api.sh's sets (plan 1.4 package 10). Each case runs as CI's job api-sets does (no address, no prefix, no
  # CUBEBI_TESTS_ALLOW_LIVE) and checks the exit status, the script's own text and that the stub docker was not called: a
  # case that only looked at the status would also pass on the allow-list's refusal, which is exit 2 too.
  echo "test-api.sh's sets: the arguments, --list-sets and the table against the tests folder, before the allow-list"
  local api_dir api_args want_text api_copy="$M/scripts/test-api-planted.sh" live_text="that is the live stack"
  api_run() { # api_run <script> <tests folder or -> [arguments...]: sets rc, out (stdout) and err (stderr)
    local s="$1" d="$2"; shift 2
    rm -f "$tmp/docker-calls"
    out="$(cd "$M" && if [ "$d" = - ]; then unset CUBEBI_TESTS_DIR; else export CUBEBI_TESTS_DIR="$d"; fi
      env -u CUBEBI_URL -u CUBEBI_PREFIX -u CUBEBI_TESTS_ALLOW_LIVE CUBEBI_SLOT=0 TMPDIR="$tmp" PATH="$tmp/bin:$PATH" \
        bash "$s" "$@" 2>"$tmp/api-err")" && rc=0 || rc=$?
    err="$(cat "$tmp/api-err")"
  }
  local err
  api_refused() { # api_refused <what> <text>: the last api_run was refused with that text, printed nothing, asked no docker
    expect "$1: exit 2, its own text, no name printed, no docker call" "2 yes yes no" \
      "$rc $(case "$err" in *"$2"*) echo yes ;; *) echo no ;; esac) $([ -z "$out" ] && echo yes || echo no) $([ -e "$tmp/docker-calls" ] && echo yes || echo no)"
  }
  api_run "$M/scripts/test-api.sh" - --list-sets
  expect "--list-sets prints exactly core, sessions, roles, audit and view-as, nothing else: exit 0, no docker call" "0 core sessions roles audit view-as (end) no" \
    "$rc $(printf '%s\n' "$out" | tr '\n' ' ')(end)${err:+ stderr} $([ -e "$tmp/docker-calls" ] && echo yes || echo no)"
  while IFS='|' read -r api_args want_text; do
    # shellcheck disable=SC2086 # the arguments are fixed words
    api_run "$M/scripts/test-api.sh" - $api_args
    api_refused "test-api.sh ${api_args:-(no argument)}" "$want_text"
  done <<EOF
--set nosuch|unknown set 'nosuch'; the sets are: core sessions roles audit view-as.
--set cor|unknown set 'cor'
--set|--set needs the name of a set
--set core roles|unexpected argument 'roles' after --set core
--list-sets core|unexpected argument 'core' after --list-sets
core|unexpected argument 'core'
|$live_text
--set core|$live_text
--set sessions|$live_text
--set roles|$live_text
--set audit|$live_text
--set view-as|$live_text
EOF
  api_run "$M/scripts/test-api.sh" - --set ""
  api_refused "test-api.sh --set with an empty name" "--set needs the name of a set"
  api_run "$M/scripts/test-api.sh" - ""
  api_refused "test-api.sh with an empty argument" "unexpected argument ''"
  # The tests folder of the case's own, by a normal start and by --list-sets.
  api_dir="$tmp/api-tests"
  api_both() { # api_both <what> <script> <tests folder or -> <text>
    api_run "$2" "$3"; api_refused "$1, a normal start" "$4"
    api_run "$2" "$3" --list-sets; api_refused "$1, --list-sets" "$4"
  }
  fresh_tests() { rm -rf -- "$tmp/api-tests"; cp -R -- "$M/tests/api" "$tmp/api-tests"; }
  fresh_tests
  api_run "$M/scripts/test-api.sh" "$api_dir" --list-sets
  expect "a copy of the tests folder, unchanged: --list-sets prints the five sets (the baseline of the cases below)" "0 core sessions roles audit view-as " \
    "$rc $(printf '%s\n' "$out" | tr '\n' ' ')"
  : >"$api_dir/apitest-new-program.mjs"
  api_both "a new program in no set and no library" "$M/scripts/test-api.sh" "$api_dir" "apitest-new-program.mjs in $api_dir is in no set of the table"
  fresh_tests; rm -- "$api_dir/view-as.mjs"
  api_both "a program of the table missing from the folder" "$M/scripts/test-api.sh" "$api_dir" "the table of sets names view-as.mjs (set view-as), which is not a file in $api_dir"
  fresh_tests; rm -- "$api_dir/access-lib.mjs"
  api_both "a listed library missing from the folder" "$M/scripts/test-api.sh" "$api_dir" "the list of libraries names access-lib.mjs, which is not a file in $api_dir"
  fresh_tests; rm -- "$api_dir/"*.test.mjs
  api_both "a folder without a *.test.mjs file" "$M/scripts/test-api.sh" "$api_dir" "no *.test.mjs files in $api_dir"
  rm -rf -- "$api_dir"; mkdir -p "$api_dir"
  api_both "an empty tests folder" "$M/scripts/test-api.sh" "$api_dir" "the tests folder $api_dir holds no *.mjs file"
  fresh_tests; chmod 0 "$api_dir"
  api_both "an unreadable tests folder" "$M/scripts/test-api.sh" "$api_dir" "the tests folder $api_dir could not be listed"
  chmod 700 "$api_dir"; rm -rf -- "$api_dir"
  api_both "a tests folder that does not exist" "$M/scripts/test-api.sh" "$api_dir" "no tests folder: $api_dir"
  # Planted copies of the script: each differs from the script, and the unplanted copy beside them is the baseline.
  cp -- "$M/scripts/test-api.sh" "$api_copy"
  api_run "$api_copy" - --list-sets
  expect "an unplanted copy of the script: --list-sets prints the five sets (the baseline of the plants below)" "0 core sessions roles audit view-as " \
    "$rc $(printf '%s\n' "$out" | tr '\n' ' ')"
  api_plant() { # api_plant <what> <sed program> <text>
    sed "$2" "$M/scripts/test-api.sh" >"$api_copy"
    expect "the plant is in the copy ($1)" differs "$(cmp -s "$M/scripts/test-api.sh" "$api_copy" && echo same || echo differs)"
    api_both "planted: $1" "$api_copy" - "$3"
  }
  api_plant "a program taken out of the table" "s/^\(API_SETS='core: \*\.test\.mjs\) access-matrix.mjs\$/\1/" "access-matrix.mjs in $M/tests/api is in no set of the table"
  api_plant "a program put in both sets" "s/^roles: roles.mjs\$/roles: roles.mjs sessions.mjs/" "the table of sets names sessions.mjs twice (sets sessions and roles)"
  api_plant "a set left without a program" "s/^roles: roles.mjs\$/roles:/" "the set roles holds no program"
  api_plant "a set name outside [a-z][a-z0-9-]*" "s/^roles: roles.mjs\$/Roles: roles.mjs/" "the line 'Roles: roles.mjs' does not begin with a set name"
  api_plant "a set named twice" "s/^roles: roles.mjs\$/core: roles.mjs/" "the table of sets names the set core twice"
  api_plant "a program that is also a listed library" "s/^API_LIBRARIES='lib.mjs /API_LIBRARIES='lib.mjs roles.mjs /" "roles.mjs is both a program (set roles) and a listed library"
  api_plant "a table without the *.test.mjs entry" "s/^API_SETS='core: \*\.test\.mjs /API_SETS='core: /" "is run by no set (the table lacks the entry *.test.mjs)"
  rm -f -- "$api_copy"

  echo "Slot-specific refusals"
  rm -f "$tmp/docker-calls"
  out="$(cd "$M-slot1" && env -u CUBEBI_URL CUBEBI_SLOT=1 TMPDIR="$tmp" PATH="$tmp/bin:$PATH" bash "$M-slot1/scripts/seed-demo.sh" 2>&1)" &&
    rc=0 || rc=$?
  expect "seed-demo.sh in slot 1 with no CUBEBI_URL (the live stack by default): refused, no docker call" "2 yes no" \
    "$rc $(case "$out" in *"seeded only from the main checkout"*) echo yes ;; *) echo no ;; esac) $([ -e "$tmp/docker-calls" ] && echo yes || echo no)"
  out="$(cd "$M-slot1" && env CUBEBI_SLOT=1 CUBEBI_URL=http://127.0.0.1:18450 CUBEBI_PREFIX=cubebi TMPDIR="$tmp" PATH="$tmp/bin:$PATH" \
    bash "$M-slot1/scripts/seed-demo.sh" 2>&1)" && rc=0 || rc=$?
  expect "  ... and with CUBEBI_URL=http://127.0.0.1:18450 named: refused, no docker call" "2 yes no" \
    "$rc $(case "$out" in *"seeded only from the main checkout"*) echo yes ;; *) echo no ;; esac) $([ -e "$tmp/docker-calls" ] && echo yes || echo no)"
  rm -f "$tmp/docker-calls"
  out="$(cd "$M" && env -u CUBEBI_URL CUBEBI_SLOT=0 TMPDIR="$tmp" PATH="$tmp/sbin" bash "$M/scripts/seed-demo.sh" 2>&1)" &&
    rc=0 || rc=$?
  expect "seed-demo.sh in the main checkout with no CUBEBI_URL gets past the checks (to the stub docker on the sealed PATH, cubebi-db)" yes \
    "$([ -e "$tmp/docker-calls" ] && grep -q 'cubebi-db' "$tmp/docker-calls" && echo yes || echo no)"
  out="$(cd "$M-slot1" && env CUBEBI_SLOT=1 CUBEBI_PREFIX=cubebi TMPDIR="$tmp" PATH="$tmp/bin:$PATH" \
    bash "$M-slot1/scripts/seed-users.sh" --unforced 2>&1)" && rc=0 || rc=$?
  expect "seed-users.sh --unforced for the prefix cubebi: refused" 2 "$rc"
  rm -f "$tmp/docker-calls"
  out="$(cd "$M-slot1" && env CUBEBI_SLOT=1 CUBEBI_PREFIX=cubebi TMPDIR="$tmp" PATH="$tmp/bin:$PATH" \
    bash "$M-slot1/scripts/seed-users.sh" --live 2>&1)" && rc=0 || rc=$?
  expect "seed-users.sh --live in a linked worktree: refused, no docker call" "2 yes no" \
    "$rc $(case "$out" in *"linked worktree"*) echo yes ;; *) echo no ;; esac) $([ -e "$tmp/docker-calls" ] && echo yes || echo no)"
  rm -f "$tmp/docker-calls"
  out="$(cd "$M-slot1" && env CUBEBI_SLOT=1 CUBEBI_URL=http://127.0.0.1:18450 CUBEBI_TESTS_ALLOW_LIVE=1 TMPDIR="$tmp" \
    PATH="$tmp/bin:$PATH" bash "$M-slot1/scripts/test-restore-runbook.sh" 2>&1)" && rc=0 || rc=$?
  expect "test-restore-runbook.sh against the live address in a linked worktree: refused, no docker call" "2 yes no" \
    "$rc $(case "$out" in *"linked worktree"*) echo yes ;; *) echo no ;; esac) $([ -e "$tmp/docker-calls" ] && echo yes || echo no)"
  out="$(cd "$M-slot1" && env CUBEBI_SLOT=1 TMPDIR="$tmp" PATH="$tmp/bin:$PATH" bash "$M-slot1/scripts/rehearse-rebuild.sh" --remove 2>&1)" &&
    rc=0 || rc=$?
  expect "rehearse-rebuild.sh in slot 1 with a TMPDIR that is not a folder named slot1: refused" "1 yes" \
    "$rc $(case "$out" in *"slot1"*) echo yes ;; *) echo no ;; esac)"
  local tdir
  for tdir in "$M/slot1" "$M-slot2/slot1" "$M-slot1/slot1"; do
    mkdir -p "$tdir"; rm -f "$tmp/docker-calls"
    out="$(cd "$M-slot1" && env CUBEBI_SLOT=1 TMPDIR="$tdir" PATH="$tmp/bin:$PATH" bash "$M-slot1/scripts/rehearse-rebuild.sh" --remove 2>&1)" &&
      rc=0 || rc=$?
    expect "rehearse-rebuild.sh in slot 1 with TMPDIR ${tdir#"$tmp"/} (named slot1, inside a checkout): refused, no docker call" "1 yes no" \
      "$rc $(case "$out" in *"TMPDIR ("*") is inside"*) echo yes ;; *) echo no ;; esac) $([ -e "$tmp/docker-calls" ] && echo yes || echo no)"
    rmdir "$tdir"
  done
  # test-ui.sh writes its screenshots under TMPDIR: the same rules (G1 pass 1 of package 9, notes).
  for tdir in "$tmp" "$tmp/slot2" "$M/slot1" "$M-slot2/slot1" "$M-slot1/slot1"; do
    mkdir -p "$tdir"; rm -f "$tmp/docker-calls"
    out="$(cd "$M-slot1" && env -u CUBEBI_URL -u CUBEBI_PREFIX -u CUBEBI_UI_TESTS_DIR CUBEBI_SLOT=1 TMPDIR="$tdir" PATH="$tmp/bin:$PATH" \
      bash "$M-slot1/scripts/test-ui.sh" 2>&1)" && rc=0 || rc=$?
    expect "test-ui.sh in slot 1 with TMPDIR $([ "$tdir" = "$tmp" ] && echo "not named slot1" || echo "${tdir#"$tmp"/}"): refused (exit 2), no docker call" "2 yes no" \
      "$rc $(case "$out" in *"TMPDIR ("*") is not slot 1's scratch folder"* | *"TMPDIR ("*") is inside"*) echo yes ;; *) echo no ;; esac) $([ -e "$tmp/docker-calls" ] && echo yes || echo no)"
    case "$tdir" in "$M"*) rmdir "$tdir" ;; esac
  done

  echo "tests/api/lib.mjs: the slot's copy ports only (in the pinned Node image, no network)"
  local node_image
  node_image="$(sed -n 's/^NODE_IMAGE="\(node:[^"]*@sha256:[0-9a-f]\{64\}\)"$/\1/p' "$here/scripts/test-api.sh" | head -n 1)"
  [ -z "$node_image" ] || docker image inspect "$node_image" >/dev/null 2>&1 || docker pull -q "$node_image" >/dev/null 2>&1 || true
  if [ -z "$node_image" ] || ! docker image inspect "$node_image" >/dev/null 2>&1; then
    expect "the pinned Node image of scripts/test-api.sh is present" yes no
  else
    lib_case() { # lib_case <slot or -> <url> [allow-live]: "ok" or "refused"
      local e=(-e CUBEBI_URL="$2")
      [ "$1" = - ] || e+=(-e CUBEBI_SLOT="$1")
      [ -z "${3:-}" ] || e+=(-e CUBEBI_TESTS_ALLOW_LIVE=1)
      docker run --rm --name "${TP}libmjs" --network none --read-only --user "$(id -u):$(id -g)" \
        -v "$here/tests/api:/t:ro" "${e[@]}" "$node_image" \
        node -e 'import("/t/lib.mjs").then(() => console.log("ok"), () => console.log("refused"))' 2>/dev/null
    }
    expect "slot 1 with 18560: accepted" ok "$(lib_case 1 http://127.0.0.1:18560)"
    expect "slot 1 with 18566/: accepted" ok "$(lib_case 1 http://127.0.0.1:18566/)"
    expect "slot 1 with 18570 (slot 2's): refused" refused "$(lib_case 1 http://127.0.0.1:18570)"
    expect "slot 1 with 18550 (slot 0's): refused" refused "$(lib_case 1 http://127.0.0.1:18550)"
    expect "slot 0 with 18550: accepted" ok "$(lib_case 0 http://127.0.0.1:18550)"
    expect "slot 0 with 18560: refused" refused "$(lib_case 0 http://127.0.0.1:18560)"
    expect "slot 4: refused" refused "$(lib_case 4 http://127.0.0.1:18590)"
    expect "CUBEBI_SLOT unset: refused" refused "$(lib_case - http://127.0.0.1:18550)"
    expect "slot 2 with the live 18450 and CUBEBI_TESTS_ALLOW_LIVE=1: accepted (as today)" ok "$(lib_case 2 http://127.0.0.1:18450 1)"
  fi

  echo "The start-of-run cleanups of the test scripts touch only their own slot (planted dummies, test-prefix mode $TP)"
  local pg_image fam k sc
  pg_image="$(sed -n 's/^ *image: \(postgres:[^ ]*@sha256:[0-9a-f]\{64\}\)$/\1/p' "$here/docker-compose.yml" | head -n 1)"
  if [ -z "$pg_image" ]; then
    expect "the pinned Postgres image is named in docker-compose.yml" yes no
  else
    docker image inspect "$pg_image" >/dev/null 2>&1 || docker pull -q "$pg_image" >/dev/null
    for fam in kctest proxytest migtest; do
      for k in 0 1 2 3; do
        name="${TP}${fam}$(slot_sfx "$k")-dummy"
        docker create --name "$name" --network none "$pg_image" >/dev/null
        planted+=("$name")
      done
    done
    present() { docker container inspect "$1" >/dev/null 2>&1 && echo present || echo gone; }
    for sc in "test-keycloak.sh kctest" "test-realm.sh kctest" "test-proxy.sh proxytest" "test-migrations.sh migtest"; do
      script="${sc% *}"; fam="${sc#* }"
      for name in "${TP}${fam}1-dummy" "${TP}${fam}-dummy"; do
        docker container inspect "$name" >/dev/null 2>&1 || docker create --name "$name" --network none "$pg_image" >/dev/null
      done
      out="$(cd "$M-slot1" && env CUBEBI_SLOT=1 CUBEBI_SLOT_TEST_PREFIX="$TP" TMPDIR="$tmp" bash "$M-slot1/scripts/$script" --cleanup-only 2>&1)" &&
        rc=0 || rc=$?
      expect "$script --cleanup-only in slot 1: exit 0" 0 "$rc"
      expect "  ... it listed slot 1's dummy and no other slot's" "yes no no" \
        "$(case "$out" in *"${TP}${fam}1-dummy"*) echo yes ;; *) echo no ;; esac) $(case "$out" in *"${TP}${fam}2-dummy"*) echo yes ;; *) echo no ;; esac) $(case "$out" in *"${TP}${fam}-dummy"*) echo yes ;; *) echo no ;; esac)"
      expect "  ... slot 1's dummy is removed; slot 2's, slot 3's and slot 0's are left" "gone present present present" \
        "$(present "${TP}${fam}1-dummy") $(present "${TP}${fam}2-dummy") $(present "${TP}${fam}3-dummy") $(present "${TP}${fam}-dummy")"
      out="$(cd "$M" && env CUBEBI_SLOT=0 CUBEBI_SLOT_TEST_PREFIX="$TP" TMPDIR="$tmp" bash "$M/scripts/$script" --cleanup-only 2>&1)" &&
        rc=0 || rc=$?
      expect "$script --cleanup-only in slot 0: exit 0; slot 0's dummy removed, slot 2's and slot 3's left" "0 gone present present" \
        "$rc $(present "${TP}${fam}-dummy") $(present "${TP}${fam}2-dummy") $(present "${TP}${fam}3-dummy")"
    done
    out="$(cd "$M-slot1" && env CUBEBI_SLOT=1 TMPDIR="$tmp" bash "$M-slot1/scripts/test-proxy.sh" --cleanup-only 2>&1)" && rc=0 || rc=$?
    expect "--cleanup-only outside test-prefix mode: refused" 2 "$rc"
  fi

  echo "The docs build command of CLAUDE.md (a stub docker prints its arguments)"
  local block
  block="$(python3 -I - "$here/CLAUDE.md" <<'PY'
import sys
lines = open(sys.argv[1], encoding="utf-8").read().split("\n")
i = next(n for n, l in enumerate(lines) if l.startswith("Build docs locally"))
s = next(n for n in range(i, len(lines)) if lines[n].strip() == "```sh")
e = next(n for n in range(s + 1, len(lines)) if lines[n].strip() == "```")
print("\n".join(lines[s + 1:e]))
PY
)"
  printf '#!/bin/sh\nprintf "%%s\\n" "$@" >"%s/docs-docker"\n' "$tmp" >"$tmp/bin/docker"; chmod +x "$tmp/bin/docker"
  stub_is_docker "$tmp/bin:$PATH" "$tmp/docs-docker" ||
    { echo "slots: --self-test stopped: the docs stub $tmp/bin/docker is not the docker the docs cases would run" >&2; return 2; }
  docs_case() { # docs_case <folder> <CUBEBI_SLOT or -> : "ran <container>" or "refused"
    rm -f "$tmp/docs-docker"
    ( cd "$1" && if [ "$2" = - ]; then unset CUBEBI_SLOT; else export CUBEBI_SLOT="$2"; fi
      PATH="$tmp/bin:$PATH" bash -c "$block" >/dev/null 2>&1 )
    if [ -e "$tmp/docs-docker" ]; then echo "ran $(sed -n '/^--name$/{n;p}' "$tmp/docs-docker")"; else echo refused; fi
  }
  expect "outside a clone: refused" refused "$(docs_case "$tmp/plain" -)"
  expect "in the main checkout while slot worktrees exist, CUBEBI_SLOT unset: refused" refused "$(docs_case "$M" -)"
  expect "in the main checkout with CUBEBI_SLOT=0: runs as cubebi-docs-build" "ran cubebi-docs-build" "$(docs_case "$M" 0)"
  expect "in slot 2's worktree with CUBEBI_SLOT=2: runs as cubebi-docs-build2" "ran cubebi-docs-build2" "$(docs_case "$M-slot2" 2)"
  expect "  ... mounting the common .git read-only, the worktree's docs/ and its .git file, each at its host path" yes \
    "$(grep -qx "$M/.git:$M/.git:ro" "$tmp/docs-docker" && grep -qx "$M-slot2/docs:$M-slot2/docs" "$tmp/docs-docker" &&
       grep -qx "$M-slot2/.git:$M-slot2/.git:ro" "$tmp/docs-docker" && grep -qx "$M-slot2/docs" "$tmp/docs-docker" && echo yes || echo no)"
  expect "in slot 2's worktree with CUBEBI_SLOT=1: refused" refused "$(docs_case "$M-slot2" 1)"
  expect "in a sub-folder of slot 2's worktree with CUBEBI_SLOT=2: runs for that worktree" "ran cubebi-docs-build2" "$(docs_case "$M-slot2/docs" 2)"
  expect "in a worktree that is not a slot's: refused" refused "$(docs_case "$tmp/elsewhere" 0)"
  expect "in a worktree that is not a slot's with CUBEBI_SLOT=x (the no-slot marker): refused" refused "$(docs_case "$tmp/elsewhere" x)"
  expect "in a folder outside any clone with CUBEBI_SLOT=x: refused" refused "$(docs_case "$tmp/plain" x)"

  echo "Self-test: $passes assertion(s) passed, $failures failed."
  [ "$failures" -eq 0 ] && { echo "Self-test passed."; return 0; }
  echo "Self-test FAILED."; return 1
}

if [ "${BASH_SOURCE[0]}" = "$0" ]; then
  set -euo pipefail
  case "${1:-}" in
    --table)
      if [ -n "${2:-}" ]; then [[ "$2" =~ ^[0-3]$ ]] || { echo "slots: a slot is 0, 1, 2 or 3" >&2; exit 2; }; _slot_table "$2"
      else for n in 0 1 2 3; do _slot_table "$n"; done; fi ;;
    --self-test) set +e; _slot_self_test; exit $? ;;
    *) sed -n '2,8p' "$0" | sed 's/^# \{0,1\}//'; exit 2 ;;
  esac
fi
