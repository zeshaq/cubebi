#!/usr/bin/env bash
# The clean-merge check (plan 1.1 packages 8 and 13; merge condition 1, second limb): whether <head> is <approved head>
# plus record commits and clean merges of main, so that the approval still covers what is merged.
#
#   ./scripts/check-clean-merge.sh [options] <approved head> <head>   # exit 0 with a one-line verdict, 1 naming the
#                                                           # first failed condition, 2 on usage or an unreadable tip
#     --remote-tip                 the tip of main is what the remote answers now, not the local origin/main
#     --docs-only                  the change is documentation by a fixed table, and nothing else
#     --base <lower approved head> the package was built ahead on this one, which is merged as it was approved
#   ./scripts/check-clean-merge.sh --self-test              # every condition, in throwaway repositories (TMPDIR)
#
# All of these must hold (the tip of main is origin/main as the orchestrator's own last fetch left it, or with
# --remote-tip the remote's answer):
#   1. Walking first parents from <head> reaches <approved head>.
#   2. Every commit on that walk that is not a merge touches only the record paths: docs/history/build-log.md,
#      docs/history/reviews/**, docs/roadmap/** and docs/plans/** (the same list as docs/guide/workflow.md).
#   3. Every merge on the walk has exactly two parents, and:
#      a. its tree equals the tree `git merge-tree --write-tree` computes for its two parents, with no conflict, the
#         attributes read from the second parent's tree (--attr-source), so nothing was edited by hand;
#      b. the paths changed on the branch's side since the merge base and those changed on main's side share none
#         except the record paths (a git diff that fails there fails the condition);
#      c. its second parent is a commit of main (an ancestor of the tip).
#   4. The newest merge's second parent is the tip.
#   5. <head> contains the tip (also when the walk holds no merge: a branch behind main fails).
#   6. Every numbered file (NNNN_...) that <head> has and the tip lacks under platform/migrations/ or keycloak/realm/
#      has a number above the highest one in that folder at the tip, and no two of them share a number: the runner and
#      the realm driver of a stack that has the higher number refuse the lower one (plan 1.1, D-1.1-w17).
# With --remote-tip also: the remote answers one commit, its object is here (else exit 2, with the command that fetches
#   it and moves no ref), and it follows the local origin/main by merges of two parents only, each a whole merge (below).
#   History that was rewritten or a push straight to main, a merge edited by hand or made from a branch behind main
#   included, is exit 1: stop, and tell the owner. A clean local merge pushed by hand looks like a merged pull request
#   and passes: the orchestrator compares each new step of main with the merge commits GitHub reported for its own merges.
# With --docs-only also: something changed since the merge base with the tip, every changed path (a rename is two) is in
#   the table of docs_path below, and each is a plain file at <head> or gone there.
# With --base also: the lower approved head is an ancestor of <approved head>, and one merge decides: the first commit on
#   main's first-parent path that contains the lower approved head. It is a whole merge of two parents, and from its
#   second parent first parents lead back to that head over nothing but record commits and clean merges of main as main
#   was before it (conditions 1 to 3). Otherwise it is exit 1, and no later merge is looked at. A lower package that was
#   merged so and reverted on main afterwards is not seen here (docs/guide/workflow.md, "Building ahead").
# A whole merge is what a merged pull request leaves, whose head contained main's tip (condition 5): the second parent
#   contains the first, and the merge holds exactly the second parent's tree.
# The orchestrator runs it on the head it pushes, and again right before merging: after its own git fetch while no agent
# runs, or for documentation while agents run with --remote-tip --docs-only. A moved tip means another merge of main
# into the branch.
#
# Read-only: it makes no ref and writes nothing in a work tree; git merge-tree --write-tree writes only loose objects
# into the object store. Needs: bash, git 2.40 or later (--attr-source).
set -euo pipefail

RECORD_RE='^(docs/history/build-log\.md|docs/history/reviews/.+|docs/roadmap/.+|docs/plans/.+)$'

usage() { sed -n '2,11p' "$0" | sed 's/^# \{0,1\}//'; exit 2; }
fail() { echo "CLEAN-MERGE: FAILED ($*)"; exit 1; }

# The caller's GIT_* variables never choose another repository or index.
G=(env -u GIT_DIR -u GIT_WORK_TREE -u GIT_INDEX_FILE -u GIT_OBJECT_DIRECTORY -u GIT_ALTERNATE_OBJECT_DIRECTORIES
  -u GIT_COMMON_DIR -u GIT_ATTR_SOURCE git -c core.fsmonitor=false -c core.hooksPath=/dev/null --no-optional-locks)

# not_records <paths on stdin>: prints the paths that are not record paths.
not_records() { grep -vE "$RECORD_RE" || true; }

# The folders whose files are applied in the order of their numbers, and the command of the documentation merge that
# fetches main's objects and moves no ref (docs/guide/workflow.md, "Documentation merges").
NUMBERED="platform/migrations keycloak/realm"
FETCH_OBJECTS="git -c gc.auto=0 -c maintenance.auto=false -c remote.origin.followRemoteHEAD=never fetch --refmap= --no-tags --no-write-fetch-head origin refs/heads/main"

# git_list <git arguments>: the NUL-separated answer of a git command in the array LIST; fails when the command failed,
# so that an answer that could not be read is never an empty one.
git_list() {
  local last
  mapfile -d '' -t LIST < <("${G[@]}" "$@" 2>/dev/null && printf 'git-ok\0')
  [ "${#LIST[@]}" -gt 0 ] || return 1
  last=$((${#LIST[@]} - 1))
  [ "${LIST[$last]}" = git-ok ] || return 1
  unset "LIST[$last]"
}

# number_of <path>: its four digits when the file name is NNNN_..., nothing otherwise. The digits are written out: in a
# language locale [0-9] takes more than ten characters.
number_of() {
  local d='[0123456789]' name="${1##*/}"
  # shellcheck disable=SC2053  # a pattern on purpose
  [[ "$name" == $d$d$d${d}_* ]] && printf '%s' "${name:0:4}" || true
}

# docs_path <path>: whether --docs-only accepts it. The refused rows come first; what no row names is refused.
docs_path() {
  case "/$1" in
    # The rules, in pages; the restore runbook, whose blocks are commands; files that steer agents or git, at any depth.
    /docs/guide/workflow.md | /docs/design/operating-model.md | /docs/runbooks/backup-restore.md) return 1 ;;
    # The snapshot of Cube's docs, never committed (hard rule 7); what Cloudflare Pages runs as code, or takes as the list
    # of requests that code gets. (It reads functions/ where the deploy is run, the root, which no row accepts.)
    /docs/cloud-vs-core/source/*) return 1 ;;
    /docs/public/_worker.js | /docs/public/_worker.js/* | /docs/public/_routes.json | /docs/public/functions/*) return 1 ;;
    */CLAUDE.md | */CLAUDE.local.md | */AGENTS.md | */.claude/* | */.gitattributes) return 1 ;;
    /docs/*.md | /docs/public/* | /docs/.vitepress/config.mts) return 0 ;;
    /README.md | /CHANGELOG.md | /CONTRIBUTING.md | /SECURITY.md | /LICENSE) return 0 ;;
  esac
  return 1
}

# walk <approved head> <head> <tip>: conditions 1 to 3. Sets W_COMMITS, W_MERGES and W_NEWEST (the newest merge's second
# parent). --base runs it in a subshell, where set -e does not hold: every git command that can fail says so itself.
walk() {
  local approved="$1" head="$2" tip="$3" c parents p1 p2 tree want base shared n=0
  W_COMMITS=0 W_MERGES=0 W_NEWEST=""
  # 1. The first-parent walk.
  local chain=() found=0
  c="$head"
  while :; do
    if [ "$c" = "$approved" ]; then found=1; break; fi
    chain+=("$c")
    c="$("${G[@]}" rev-parse --verify -q "$c^1" 2>/dev/null)" || break
    n=$((n + 1)); [ "$n" -le 10000 ] || break
  done
  [ "$found" = 1 ] || fail "condition 1: walking first parents from ${head:0:12} does not reach the approved head ${approved:0:12}"
  # Oldest first, so that "the newest merge" is the last one seen.
  local i
  for ((i = ${#chain[@]} - 1; i >= 0; i--)); do
    c="${chain[$i]}"
    read -r -a parents <<<"$("${G[@]}" rev-list --parents -n 1 "$c" | cut -d' ' -f2-)"
    if [ "${#parents[@]}" -eq 1 ]; then
      # 2. A record commit.
      shared="$("${G[@]}" diff-tree --no-commit-id --name-only -r --no-renames "$c" | not_records)" ||
        fail "condition 2: the paths of commit ${c:0:12} cannot be read"
      [ -z "$shared" ] || fail "condition 2: commit ${c:0:12} after the approval is not a merge and touches $(printf '%s' "$shared" | paste -sd' ' -) (only record paths may change)"
      continue
    fi
    W_MERGES=$((W_MERGES + 1))
    # 3. A merge: two parents.
    [ "${#parents[@]}" -eq 2 ] || fail "condition 3: merge ${c:0:12} has ${#parents[@]} parents (an octopus merge); exactly two are needed"
    p1="${parents[0]}"; p2="${parents[1]}"
    # 3c. Its second parent is a commit of main.
    "${G[@]}" merge-base --is-ancestor "$p2" "$tip" ||
      fail "condition 3c: the second parent ${p2:0:12} of merge ${c:0:12} is not a commit of main (no ancestor of $TIP_NAME ${tip:0:12})"
    # 3a. The tree git computes, with the second parent's attributes, no conflict, equal to the commit's.
    want="$("${G[@]}" --attr-source="$p2" merge-tree --write-tree --no-messages "$p1" "$p2" 2>/dev/null)" ||
      fail "condition 3a: merge ${c:0:12} has a conflict when merged again by git merge-tree"
    want="$(printf '%s\n' "$want" | head -n 1)"
    tree="$("${G[@]}" rev-parse "$c^{tree}")" || fail "condition 3a: the tree of merge ${c:0:12} cannot be read"
    [ "$want" = "$tree" ] ||
      fail "condition 3a: the tree of merge ${c:0:12} is not the tree git merge-tree computes for its parents (something was edited by hand)"
    # 3b. The two sides share no path but the record paths. Each list is read on its own first, so a git diff that
    # fails is a failure, never an empty list (G1 pass 1 of package 8, notes).
    base="$("${G[@]}" merge-base "$p1" "$p2")" || fail "condition 3b: merge ${c:0:12} has no merge base"
    local side1 side2
    side1="$("${G[@]}" diff --name-only --no-renames "$base" "$p1")" ||
      fail "condition 3b: merge ${c:0:12}: git diff of the branch's side since the merge base failed"
    side2="$("${G[@]}" diff --name-only --no-renames "$base" "$p2")" ||
      fail "condition 3b: merge ${c:0:12}: git diff of main's side since the merge base failed"
    shared="$(LC_ALL=C comm -12 <(printf '%s\n' "$side1" | grep -v '^$' | LC_ALL=C sort -u) \
      <(printf '%s\n' "$side2" | grep -v '^$' | LC_ALL=C sort -u) | not_records)"
    [ -z "$shared" ] ||
      fail "condition 3b: merge ${c:0:12}: the branch and main both changed $(printf '%s' "$shared" | paste -sd' ' -)"
    W_NEWEST="$p2"
  done
  W_COMMITS=${#chain[@]}
}

# whole_merge <merge> <first parent> <second parent>: whether the merge is what a merged pull request leaves (see the
# header); prints why not. A git command that fails is a no.
whole_merge() {
  local tree side
  "${G[@]}" merge-base --is-ancestor "$2" "$3" ||
    { echo "its second parent ${3:0:12} does not contain main as it was before, ${2:0:12}"; return 1; }
  tree="$("${G[@]}" rev-parse --verify -q "$1^{tree}")" && side="$("${G[@]}" rev-parse --verify -q "$3^{tree}")" ||
    { echo "its tree cannot be read"; return 1; }
  [ "$tree" = "$side" ] || { echo "its tree is not the tree of its second parent ${3:0:12}: it was made or edited by hand"; return 1; }
}

# remote_tip <local origin/main>: sets TIP to the commit the remote's main is at now.
remote_tip() {
  local answer rc=0 path line first last="" why
  answer="$(GIT_TERMINAL_PROMPT=0 timeout 120 "${G[@]}" ls-remote origin refs/heads/main 2>/dev/null)" || rc=$?
  [ "$rc" = 0 ] ||
    { echo "check-clean-merge: the remote cannot be read (git ls-remote origin refs/heads/main: exit $rc)" >&2; exit 2; }
  [[ "$answer" =~ ^([0123456789abcdef]{40,64})$'\t'refs/heads/main$ ]] ||
    { echo "check-clean-merge: the remote did not answer one commit for refs/heads/main" >&2; exit 2; }
  TIP="${BASH_REMATCH[1]}"
  "${G[@]}" cat-file -e "$TIP^{commit}" 2>/dev/null ||
    { printf 'check-clean-merge: main is at %s on the remote, and that commit is not here. Fetch its objects (this moves no ref):\n  %s\n' \
        "${TIP:0:12}" "$FETCH_OBJECTS" >&2; exit 2; }
  "${G[@]}" merge-base --is-ancestor "$1" "$TIP" ||
    fail "remote tip: main on the remote (${TIP:0:12}) does not contain the local origin/main ${1:0:12}: its history was rewritten; stop, and tell the owner"
  # Every step from the local tip to the remote's is a merge of two parents, and first parents lead back to the local
  # one: a branch pushed over main reaches it only by a second parent.
  path="$("${G[@]}" rev-list --first-parent --parents "$1..$TIP")" || fail "remote tip: main's new commits cannot be read"
  first="$TIP"
  while read -r -a line; do
    [ "${#line[@]}" -gt 0 ] || continue
    last="${line[0]}"
    [ "${#line[@]}" -eq 3 ] ||
      fail "remote tip: commit ${last:0:12} on main is not a merge of two parents: a push straight to main; stop, and tell the owner"
    why="$(whole_merge "${line[@]}")" ||
      fail "remote tip: merge ${last:0:12} on main is not a merged pull request ($why): a push straight to main; stop, and tell the owner"
    first="${line[1]}"
  done <<<"$path"
  [ "$first" = "$1" ] ||
    fail "remote tip: first parents from ${TIP:0:12} do not lead back to the local origin/main ${1:0:12}: a push straight to main; stop, and tell the owner"
}

# check_numbers <head> <tip>: condition 6.
check_numbers() {
  local head="$1" tip="$2" added=() path folder n highest seen
  git_list diff --name-only --diff-filter=A --no-renames --no-relative --ignore-submodules=none -z "$tip" "$head" ||
    fail "condition 6: the files ${head:0:12} adds to main cannot be read"
  added=("${LIST[@]}")
  for folder in $NUMBERED; do
    git_list ls-tree -r --name-only --full-tree -z "$tip" -- "$folder/" ||
      fail "condition 6: $folder/ at main's tip ${tip:0:12} cannot be read"
    highest=""
    for path in "${LIST[@]}"; do
      n="$(number_of "$path")"
      if [ -n "$n" ] && { [ -z "$highest" ] || [ "$((10#$n))" -gt "$((10#$highest))" ]; }; then highest="$n"; fi
    done
    seen=" "
    for path in "${added[@]}"; do
      case "$path" in "$folder"/*) n="$(number_of "$path")" ;; *) continue ;; esac
      [ -n "$n" ] || continue
      [ -z "$highest" ] || [ "$((10#$n))" -gt "$((10#$highest))" ] ||
        fail "condition 6: $(printf '%q' "$path") does not have a number above $highest, the highest in $folder/ on main: take the next free one"
      case "$seen" in *" $n "*) fail "condition 6: two new files in $folder/ have the number $n, $(printf '%q' "$path") among them" ;; esac
      seen="$seen$n "
    done
  done
}

# check_docs_only <head> <tip>: --docs-only.
check_docs_only() {
  local head="$1" tip="$2" base i meta path mode
  base="$("${G[@]}" merge-base "$tip" "$head")" || fail "docs only: ${head:0:12} and main have no merge base"
  # Each entry is two fields: ":<old mode> <new mode> <old id> <new id> <status>" and the path.
  git_list diff-tree -r --raw --no-renames --no-relative --ignore-submodules=none -z "$base" "$head" ||
    fail "docs only: the changed paths cannot be read"
  [ "${#LIST[@]}" -gt 0 ] || fail "docs only: nothing changed since main"
  for ((i = 0; i < ${#LIST[@]}; i += 2)); do
    read -r -a meta <<<"${LIST[$i]}"
    path="${LIST[$((i + 1))]-}"; mode="${meta[1]-}"
    [ -n "$path" ] || fail "docs only: the changed paths cannot be read"
    docs_path "$path" || fail "docs only: $(printf '%q' "$path") is not documentation by the table of this check"
    [ "$mode" = 100644 ] || [ "$mode" = 000000 ] ||
      fail "docs only: $(printf '%q' "$path") is not a plain file (mode $mode; a link, a submodule or an executable file)"
  done
  DOCS_PATHS=$((${#LIST[@]} / 2))
}

# check_base <lower approved head> <approved head> <tip>: --base.
check_base() {
  local lower="$1" approved="$2" tip="$3" path c rc line=() why
  "${G[@]}" merge-base --is-ancestor "$lower" "$approved" ||
    fail "base: the approved head ${approved:0:12} does not contain the lower approved head ${lower:0:12}"
  "${G[@]}" merge-base --is-ancestor "$lower" "$tip" ||
    fail "base: the lower approved head ${lower:0:12} is not in main (not merged yet, or not with a merge commit)"
  # The first commit of main that contains the lower approved head decides, whatever comes after it.
  path="$("${G[@]}" rev-list --first-parent --reverse --parents "$lower..$tip")" || fail "base: the commits of main cannot be read"
  while read -r -a line; do
    [ "${#line[@]}" -gt 0 ] || break
    c="${line[0]}" rc=0
    "${G[@]}" merge-base --is-ancestor "$lower" "$c" || rc=$?
    [ "$rc" -le 1 ] || fail "base: commit ${c:0:12} of main cannot be read"
    [ "$rc" = 1 ] || break
    line=()
  done <<<"$path"
  # None, or one whose first parent contains it already: that head is itself a commit of main's first-parent path.
  if [ "${#line[@]}" -lt 2 ] || "${G[@]}" merge-base --is-ancestor "$lower" "${line[1]}"; then
    fail "base: the lower approved head ${lower:0:12} was put on main without a merge"
  fi
  [ "${#line[@]}" -eq 3 ] || fail "base: commit ${c:0:12}, which brought the lower approved head ${lower:0:12} into main, is not a merge of two parents"
  # Main as it was before this merge: any branch the lower one took in is an ancestor of today's tip.
  why="$(TIP_NAME="main before that merge,"; walk "$lower" "${line[2]}" "${line[1]}")" ||
    fail "base: merge ${c:0:12} brought more than was approved: ${why#CLEAN-MERGE: FAILED }"
  why="$(whole_merge "${line[@]}")" || fail "base: merge ${c:0:12}, which brought the lower approved head into main, did not take it as it was approved: $why"
  BASE_MERGE="$c"
}

check() {
  local approved head tip lower="" extra=""
  approved="$("${G[@]}" rev-parse --verify -q "$1^{commit}")" || { echo "check-clean-merge: not a commit: $1" >&2; exit 2; }
  head="$("${G[@]}" rev-parse --verify -q "$2^{commit}")" || { echo "check-clean-merge: not a commit: $2" >&2; exit 2; }
  if [ -n "$BASE" ]; then
    lower="$("${G[@]}" rev-parse --verify -q "$BASE^{commit}")" || { echo "check-clean-merge: not a commit: $BASE" >&2; exit 2; }
  fi
  tip="$("${G[@]}" rev-parse --verify -q "refs/remotes/origin/main^{commit}")" ||
    { echo "check-clean-merge: there is no origin/main to compare with (fetch first)" >&2; exit 2; }
  TIP_NAME="origin/main"
  if [ "$REMOTE_TIP" = 1 ]; then remote_tip "$tip"; tip="$TIP"; TIP_NAME="main on the remote"; fi
  # The base first: a lower package that was squashed would otherwise show as a path both sides changed.
  if [ -n "$lower" ]; then
    check_base "$lower" "$approved" "$tip"
    extra="; its base ${lower:0:12} was merged as approved in ${BASE_MERGE:0:12}"
  fi
  # 1 to 3.
  walk "$approved" "$head" "$tip"
  # 4. The newest merge merged the tip.
  if [ "$W_MERGES" -gt 0 ] && [ "$W_NEWEST" != "$tip" ]; then
    fail "condition 4: the newest merge's second parent ${W_NEWEST:0:12} is not the tip of $TIP_NAME ${tip:0:12} (main moved: merge it again)"
  fi
  # 5. The head contains the tip.
  "${G[@]}" merge-base --is-ancestor "$tip" "$head" ||
    fail "condition 5: ${head:0:12} does not contain the tip of $TIP_NAME ${tip:0:12} (main moved: merge it into the branch)"
  # 6. The numbers of new migrations and realm scripts.
  check_numbers "$head" "$tip"
  if [ "$DOCS_ONLY" = 1 ]; then check_docs_only "$head" "$tip"; extra="$extra; documentation only, $DOCS_PATHS path(s)"; fi
  echo "CLEAN-MERGE: PASSED (${head:0:12} is the approved head ${approved:0:12} plus $((W_COMMITS - W_MERGES)) record commit(s) and $W_MERGES clean merge(s) of main; it contains $TIP_NAME ${tip:0:12}$extra)"
}

self_test() {
  unset GIT_DIR GIT_INDEX_FILE GIT_WORK_TREE GIT_OBJECT_DIRECTORY GIT_ALTERNATE_OBJECT_DIRECTORIES GIT_COMMON_DIR
  [ -n "${TMPDIR:-}" ] && [ -d "$TMPDIR" ] || { echo "check-clean-merge: --self-test needs TMPDIR (the scratch folder)" >&2; exit 2; }
  local passes=0 failures=0 out rc R
  tmp="$(mktemp -d "$(cd "$TMPDIR" && pwd -P)/cubebi-cleanmerge-selftest.XXXXXX")"
  trap 'rm -rf -- "$tmp"' EXIT
  R="$tmp/repo"
  t() { GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1 git -C "$R" -c user.name=self-test \
        -c user.email=self-test@example.invalid -c core.hooksPath=/dev/null "$@"; }
  expect() { if [ "$2" = "$3" ]; then printf '  PASS  %s\n' "$1"; passes=$((passes + 1));
             else printf '  FAIL  %s (wanted %s, got %s)\n' "$1" "$2" "$3"; failures=$((failures + 1)); fi; }
  # chk <approved> <head>: runs this script in the throwaway repository; sets out and rc.
  chk() { if out="$(cd "$R" && bash "$SELF" "$1" "$2" 2>&1)"; then rc=0; else rc=$?; fi; printf '%s\n' "$out" | sed 's/^/        /'; }
  why() { case "$out" in *"$1"*) echo yes ;; *) echo no ;; esac; }
  w() { mkdir -p "$(dirname "$R/$1")"; printf '%s\n' "$2" >>"$R/$1"; }
  commit() { t add -A; t commit -q -m "$1"; t rev-parse HEAD; }
  setmain() { t update-ref refs/remotes/origin/main "$(t rev-parse "${1:-main}")"; }
  mergemain() { t merge -q --no-edit "${1:-origin/main}" >/dev/null 2>&1; t rev-parse HEAD; }

  echo "Set-up: a throwaway repository with main, origin/main and union attributes for the record files"
  mkdir -p "$R"; t init -q -b main
  printf 'docs/history/build-log.md merge=union\ndocs/roadmap/phase-*.md merge=union\ndocs/plans/*.md merge=union\n' >"$R/.gitattributes"
  w docs/history/build-log.md "# Build log"; w docs/plans/p.md "| gate log |"; w platform/a.ts "a"; w web/b.ts "b"
  commit base >/dev/null; setmain
  local A H base1
  base1="$(t rev-parse main)"

  echo "1. A clean merge of disjoint files"
  t switch -q -c b1 "$base1"; w web/b.ts "branch change"; A="$(commit "branch work")"
  t switch -q main; w platform/a.ts "main change"; commit "main work" >/dev/null; setmain
  t switch -q b1; H="$(mergemain)"
  chk "$A" "$H"; expect "a clean merge of disjoint files: exit 0" 0 "$rc"
  chk "$A" "$A"; expect "the approved head behind main, no merge: exit 1 (condition 5, pass 3 S1)" "1 yes" "$rc $(why 'condition 5')"
  # Condition 3b reads both path lists; a git diff that fails there is a failure, never "no shared path" (G1 pass 1 of
  # package 8, notes). A git in front of the real one fails exactly those two calls.
  mkdir -p "$tmp/gitbin"
  printf '#!/bin/sh\ncase " $* " in *" diff --name-only --no-renames "*) echo "self-test: this git diff fails" >&2; exit 128 ;; esac\nexec "%s" "$@"\n' \
    "$(command -v git)" >"$tmp/gitbin/git"
  chmod +x "$tmp/gitbin/git"
  if out="$(cd "$R" && PATH="$tmp/gitbin:$PATH" bash "$SELF" "$A" "$H" 2>&1)"; then rc=0; else rc=$?; fi
  printf '%s\n' "$out" | sed 's/^/        /'
  expect "the same clean merge, with the git diff of condition 3b failing: exit 1 (condition 3b)" "1 yes" "$rc $(why 'condition 3b')"

  echo "2. Disjoint apart from two build-log appends and two gate-log rows (union)"
  t switch -q -c b2 "$base1"; w web/b.ts "b2"; w docs/history/build-log.md "branch entry"; w docs/plans/p.md "| branch row |"
  A="$(commit "b2 work and records")"
  t switch -q main; w docs/history/build-log.md "main entry"; w docs/plans/p.md "| main row |"; commit "main records" >/dev/null; setmain
  t switch -q b2; H="$(mergemain)"
  chk "$A" "$H"; expect "build-log and gate-log appended on both sides: exit 0" 0 "$rc"
  expect "  ... both entries and both rows are kept" "yes yes yes yes" \
    "$(t show "$H:docs/history/build-log.md" | grep -qx 'branch entry' && echo yes || echo no) $(t show "$H:docs/history/build-log.md" | grep -qx 'main entry' && echo yes || echo no) $(t show "$H:docs/plans/p.md" | grep -qx '| branch row |' && echo yes || echo no) $(t show "$H:docs/plans/p.md" | grep -qx '| main row |' && echo yes || echo no)"

  echo "3. Record commits after the approval, then two merges of a moving main"
  t switch -q -c b3 main~1; w web/c.ts "c"; A="$(commit "b3 work")"
  w docs/roadmap/phase-1.md "tick"; commit "b3 roadmap tick" >/dev/null
  w docs/history/reviews/r.md "report"; commit "b3 review filed" >/dev/null
  t switch -q main; w platform/d.ts "d"; commit "main moves" >/dev/null; setmain
  t switch -q b3; mergemain >/dev/null
  t switch -q main; w platform/e.ts "e"; commit "main moves again" >/dev/null; setmain
  t switch -q b3; H="$(mergemain)"
  chk "$A" "$H"; expect "record commits, then two merges of a moving main: exit 0" 0 "$rc"
  t switch -q main; w platform/f.ts "f"; commit "main moves a third time" >/dev/null; setmain
  chk "$A" "$H"; expect "  ... and once main moved again: exit 1 (condition 4: the newest merge is not of the tip)" "1 yes" "$rc $(why 'condition 4')"

  echo "4. A hand edit in the merge, a conflict, and a path both sides changed"
  t switch -q -c b4 main; w web/g.ts "g"; A="$(commit "b4 work")"
  t switch -q main; w platform/h.ts "h"; commit "main h" >/dev/null; setmain
  t switch -q b4; t merge -q --no-commit origin/main >/dev/null 2>&1 || true; w web/g.ts "edited during the merge"; H="$(commit "merge with a hand edit")"
  chk "$A" "$H"; expect "a hand edit in the merge: exit 1 (condition 3a)" "1 yes" "$rc $(why 'edited by hand')"
  t switch -q -c b5 main~1; w platform/a.ts "branch edit of a.ts"; A="$(commit "b5 touches a.ts")"
  t switch -q main; w platform/a.ts "main edit of a.ts"; commit "main touches a.ts" >/dev/null; setmain
  t switch -q b5; t merge -q --no-edit origin/main >/dev/null 2>&1 || true
  printf 'resolved\n' >"$R/platform/a.ts"; H="$(commit "conflict resolved by hand")"
  chk "$A" "$H"; expect "a conflict (resolved by hand): exit 1" "1 yes" "$rc $(why 'conflict')"
  t switch -q -c b6 main~1; w platform/new.ts "x"; A="$(commit "b6 adds platform/new.ts")"
  t switch -q main; w platform/other.ts "y"; w platform/new2.ts "z"; commit "main platform" >/dev/null; setmain
  t switch -q b6; printf 'one line\n' >"$R/platform/other.ts"; commit "b6 also writes platform/other.ts" >/dev/null
  A="$(t rev-parse HEAD)"; t merge -q --no-edit origin/main >/dev/null 2>&1 || true
  t checkout -q --theirs platform/other.ts 2>/dev/null || true; H="$(commit "merge")"
  chk "$A" "$H"; expect "a platform/ path both sides changed: exit 1" 1 "$rc"
  t switch -q -c b6b main~1; w web/q.ts "q"; A="$(commit "b6b")"
  t switch -q main; w docs/guide/x.md "main guide"; commit "main docs guide" >/dev/null; setmain
  t switch -q b6b; w docs/guide/x.md "branch guide"; commit "b6b writes the same guide page" >/dev/null
  t merge -q --no-edit -X ours origin/main >/dev/null 2>&1 || true; H="$(t rev-parse HEAD)"
  chk "$A" "$H"; expect "a shared non-record path in a merge git could make: exit 1 (3a or 3b)" 1 "$rc"

  echo "5. The walk: a chain that does not reach the approved head, a non-record commit after it, an octopus merge"
  t switch -q -c b7 main; w web/i.ts "i"; A="$(commit "b7")"
  t switch -q -c b8 main~1; w web/j.ts "j"; H="$(commit "b8, unrelated")"
  chk "$A" "$H"; expect "a first-parent chain that does not reach the approved head: exit 1" "1 yes" "$rc $(why 'condition 1')"
  t switch -q b7; w web/k.ts "k"; H="$(commit "b7 code after the approval")"
  chk "$A" "$H"; expect "a non-record commit after the approved head: exit 1" "1 yes" "$rc $(why 'condition 2')"
  t switch -q -c b9 main; w web/l.ts "l"; A="$(commit "b9")"
  t switch -q -c side main; w web/m.ts "m"; commit "side" >/dev/null
  t switch -q b9
  H="$(t commit-tree "$(t rev-parse "$A^{tree}")" -p "$A" -p side -p origin/main -m "octopus")"
  chk "$A" "$H"; expect "an octopus merge: exit 1" "1 yes" "$rc $(why 'octopus')"

  echo "6. Second parents that are not main's (pass 2 B1)"
  t switch -q -c b10 main; w web/n.ts "n"; A="$(commit "b10")"
  t switch -q -c other main; w web/o.ts "o"; commit "a branch that is not on main" >/dev/null
  t switch -q b10; t merge -q --no-edit other >/dev/null 2>&1; H="$(t rev-parse HEAD)"
  chk "$A" "$H"; expect "a clean merge of a branch that is not on main: exit 1 (condition 3c)" "1 yes" "$rc $(why 'condition 3c')"
  t switch -q main; w platform/p.ts "p"; commit "main p" >/dev/null; setmain
  t switch -q b10; H="$(mergemain)"
  chk "$A" "$H"; expect "  ... followed by a merge of main's tip: still exit 1" "1 yes" "$rc $(why 'condition 3c')"
  t switch -q -c b11 main~1; w web/r.ts "r"; A="$(commit "b11")"; H="$(mergemain main~1)"
  t switch -q main; w platform/s.ts "s"; commit "main s" >/dev/null; setmain
  chk "$A" "$H"; expect "a second parent that is a commit of main but not its tip (and the head behind main): exit 1" 1 "$rc"

  echo "7. Union attributes: the second parent's, not the folder's (--attr-source, pass 1 S2d)"
  # Main drops the union line for the build log; the branch keeps it (the folder's file is the branch's).
  t switch -q main; printf 'docs/plans/*.md merge=union\n' >"$R/.gitattributes"; commit "main drops build-log union" >/dev/null; setmain
  t switch -q -c b12 main~1; w web/u.ts "u"; w docs/history/build-log.md "b12 entry"; A="$(commit "b12")"
  t switch -q main; w docs/history/build-log.md "main entry 2"; commit "main entry" >/dev/null; setmain
  t switch -q b12; t merge -q --no-edit origin/main >/dev/null 2>&1 || true
  if t rev-parse -q --verify MERGE_HEAD >/dev/null; then
    printf '# Build log\nbranch entry\nmain entry\nb12 entry\nmain entry 2\n' >"$R/docs/history/build-log.md"
    H="$(commit "merge (folder: union; main: no union)")"
  else
    H="$(t rev-parse HEAD)"
  fi
  chk "$A" "$H"
  expect "the folder's .gitattributes has union, the second parent's does not: the second parent's result (a conflict): exit 1" 1 "$rc"
  t switch -q main; printf 'docs/history/build-log.md merge=union\ndocs/plans/*.md merge=union\n' >"$R/.gitattributes"
  commit "main restores build-log union" >/dev/null; setmain
  t switch -q -c b13 main; printf 'docs/plans/*.md merge=union\n' >"$R/.gitattributes"; w web/v.ts "v"
  w docs/history/build-log.md "b13 entry"; A="$(commit "b13 (its own .gitattributes without union for the build log)")"
  t switch -q main; w docs/history/build-log.md "main entry 3"; commit "main entry 3" >/dev/null; setmain
  t switch -q b13; t merge -q --no-edit origin/main >/dev/null 2>&1 || true
  if [ -n "$(t diff --name-only --diff-filter=U)" ]; then
    t merge --abort 2>/dev/null || true
    H=""
  else
    H="$(t rev-parse HEAD)"
  fi
  if [ -z "$H" ]; then
    # The folder's attributes (no union) made git conflict; the merge git makes with main's attributes is clean, so
    # build that merge with the second parent's attributes and commit its tree.
    local mt; mt="$(t --attr-source=origin/main merge-tree --write-tree --no-messages HEAD origin/main | head -n 1)"
    H="$(t commit-tree "$mt" -p HEAD -p origin/main -m "merge built with main's attributes")"
  fi
  chk "$A" "$H"
  expect "the folder's .gitattributes has no union, the second parent's does: the second parent's result (clean): exit 0" 0 "$rc"
  expect "  ... with both entries" "yes yes" \
    "$(t show "$H:docs/history/build-log.md" | grep -qx 'b13 entry' && echo yes || echo no) $(t show "$H:docs/history/build-log.md" | grep -qx 'main entry 3' && echo yes || echo no)"

  echo "8. Usage"
  if out="$(cd "$R" && bash "$SELF" 2>&1)"; then rc=0; else rc=$?; fi; expect "no arguments: exit 2" 2 "$rc"
  if out="$(cd "$R" && bash "$SELF" nosuchcommit HEAD 2>&1)"; then rc=0; else rc=$?; fi; expect "an approved head that is not a commit: exit 2" 2 "$rc"
  t update-ref -d refs/remotes/origin/main
  if out="$(cd "$R" && bash "$SELF" HEAD HEAD 2>&1)"; then rc=0; else rc=$?; fi; expect "no origin/main: exit 2" 2 "$rc"
  expect "the script made no ref and left no work-tree change in the repository it checked" "" \
    "$(t for-each-ref --format='%(refname)' refs/ | grep -vE '^refs/heads/' || true)$(t status --porcelain -uall)"

  # From here on (plan 1.1 package 13) each part has a repository of its own; R names the one in use.
  # chko <arguments...>: this script with options. newrepo <name>: a repository whose main has both numbered folders.
  chko() { if out="$(cd "$R" && bash "$SELF" "$@" 2>&1)"; then rc=0; else rc=$?; fi; printf '%s\n' "$out" | sed 's/^/        /'; }
  newrepo() {
    R="$tmp/$1"; mkdir -p "$R"; t init -q -b main
    printf 'docs/history/build-log.md merge=union\n' >"$R/.gitattributes"
    w docs/history/build-log.md "# Build log"; w docs/a.md "a"; w docs/b.md "b"; w web/b.ts "b"; w scripts/x.sh "echo x"
    w platform/migrations/0008_eight.sql "select 8;"; w keycloak/realm/0008_eight.sh "# realm: cubebi"; w keycloak/realm/driver.sh "# driver"
    commit base >/dev/null; setmain
  }
  # allrefs: every ref of the repository with its commit, and whether there is a FETCH_HEAD.
  allrefs() { t for-each-ref --format='%(refname) %(objectname)'; [ -e "$R/.git/FETCH_HEAD" ] && echo "FETCH_HEAD" || true; }

  echo "9. --remote-tip: a bare repository as the remote, and a clone in which GitHub's merges are made"
  newrepo remotetip; w web/b.ts "more"; commit "a second commit" >/dev/null; setmain
  local gh="$tmp/github" bare="$tmp/remote.git" D before cmd local_tip merged
  g() { GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1 git -C "$gh" -c user.name=self-test \
        -c user.email=self-test@example.invalid -c core.hooksPath=/dev/null "$@"; }
  t init -q --bare -b main "$bare"; t remote add origin "$bare"; t push -q origin main
  t switch -q -c other; w docs/a.md "another pull request"; commit "other pull request" >/dev/null; t push -q origin other
  t switch -q -c doc main; w docs/b.md "a documentation change"; D="$(commit "documentation")"; t push -q origin doc
  local_tip="$(t rev-parse origin/main)"
  chko --remote-tip "$D" "$D"; expect "main on the remote is the local origin/main: exit 0" "0 yes" "$rc $(why 'it contains main on the remote')"
  GIT_CONFIG_GLOBAL=/dev/null git clone -q "$bare" "$gh"
  g merge -q --no-ff -m "Merge pull request #1" origin/other; g push -q origin main; merged="$(g rev-parse HEAD)"
  before="$(allrefs)"
  chko --remote-tip "$D" "$D"
  expect "a pull request was merged on the remote, its objects are not here: exit 2, with the fetch command" "2 yes yes" \
    "$rc $(why 'that commit is not here') $(why "$FETCH_OBJECTS")"
  cmd="$(printf '%s\n' "$out" | sed -n 's/^  git /git /p')"
  (cd "$R" && GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1 bash -c "$cmd" >/dev/null 2>&1) || true
  expect "  ... that command, as printed, brings the commit and moves no ref, FETCH_HEAD included" "commit same" \
    "$(t cat-file -t "$merged" 2>/dev/null) $([ "$(allrefs)" = "$before" ] && echo same || echo moved)"
  chko --remote-tip "$D" "$D"
  expect "the branch does not hold the merged pull request: exit 1 (condition 5)" "1 yes" "$rc $(why 'condition 5')"
  chko "$D" "$D"; expect "  ... the control: without --remote-tip it passes on the stale origin/main" 0 "$rc"
  H="$(mergemain "$merged")"
  chko --remote-tip "$D" "$H"; expect "the remote's main merged into the branch, the local origin/main still behind: exit 0" 0 "$rc"
  chko --remote-tip --docs-only "$D" "$H"
  expect "  ... with --docs-only only the branch's own path counts" "0 yes" "$rc $(why 'documentation only, 1 path(s)')"
  chko "$D" "$H"; expect "  ... the control: without --remote-tip that merge is not of main as known here: exit 1" "1 yes" "$rc $(why 'condition 3c')"
  before="$(allrefs)"
  chko --remote-tip "$D" "$H"
  expect "  ... the check moved no ref; origin/main is where it was" "same $local_tip" \
    "$([ "$(allrefs)" = "$before" ] && echo same || echo moved) $(t rev-parse origin/main)"
  # fetched: the remote's main brought here as the orchestrator does it.
  fetched() { t fetch -q --refmap= --no-tags --no-write-fetch-head origin refs/heads/main; }
  printf 'direct\n' >>"$gh/docs/a.md"; g commit -q -am "a push straight to main"; g push -q origin main; fetched
  chko --remote-tip "$D" "$(mergemain "$(g rev-parse HEAD)")"
  expect "a commit pushed straight to main: exit 1, tell the owner" "1 yes yes" "$rc $(why 'a push straight to main') $(why 'tell the owner')"
  t switch -q doc; t reset -q --hard "$H"
  # Merges of two parents that no pull request leaves (G1 pass 1 of package 13, S1).
  g switch -q -c pr "$merged"; printf 'c\n' >"$gh/docs/c.md"; g add -A; g commit -q -m "a pull request"
  g switch -q -c handmade "$merged"; g merge -q --no-ff --no-commit pr; printf 'evil\n' >"$gh/web/evil.ts"; g add -A
  g commit -q -m "a local merge with a hand edit"; g push -q -f origin HEAD:main; fetched
  chko --remote-tip --docs-only "$D" "$(mergemain "$(g rev-parse HEAD)")"
  expect "a local merge with a hand edit pushed to main: exit 1, tell the owner" "1 yes yes" "$rc $(why 'edited by hand') $(why 'tell the owner')"
  t reset -q --hard "$H"
  g switch -q -c stale "$local_tip"; printf 'c\n' >"$gh/docs/c.md"; g add -A; g commit -q -m "a branch behind main"
  g push -q -f origin "$(g commit-tree 'stale^{tree}' -p "$merged" -p stale -m "takes the branch's tree whole"):refs/heads/main"; fetched
  chko --remote-tip --docs-only "$D" "$(mergemain "$(git -C "$bare" rev-parse main)")"
  expect "a merge that took a stale branch's tree and dropped what main had: exit 1" "1 yes yes" \
    "$rc $(why 'does not contain main as it was before') $(why 'tell the owner')"
  t reset -q --hard "$H"
  g switch -q -c over "$local_tip^"; g merge -q --no-ff -m "main merged into a branch" "$local_tip"; g push -q -f origin HEAD:main; fetched
  chko --remote-tip "$D" "$D"
  expect "a branch pushed over main, which reaches the old main by a second parent only: exit 1" "1 yes" "$rc $(why 'do not lead back to the local origin/main')"
  g switch -q -c rewritten "$local_tip"; g commit -q --amend --no-edit -m "rewritten"; g push -q -f origin HEAD:main; fetched
  chko --remote-tip "$D" "$D"
  expect "history rewritten on the remote: exit 1, tell the owner" "1 yes yes" "$rc $(why 'rewritten') $(why 'tell the owner')"
  g push -q origin HEAD:refs/other/refs/heads/main
  chko --remote-tip "$D" "$D"; expect "the remote answers two refs: exit 2" "2 yes" "$rc $(why 'did not answer one commit')"
  g push -q origin :refs/other/refs/heads/main; g push -q origin HEAD:refs/heads/spare
  GIT_CONFIG_GLOBAL=/dev/null git -C "$bare" update-ref -d refs/heads/main
  chko --remote-tip "$D" "$D"; expect "the remote has no main: exit 2" "2 yes" "$rc $(why 'did not answer one commit')"
  t remote set-url origin "$tmp/no-such-remote.git"
  chko --remote-tip "$D" "$D"; expect "a remote that cannot be read: exit 2" "2 yes" "$rc $(why 'cannot be read')"

  echo "10. Condition 6: the numbers of new migrations and realm scripts"
  local folder ext num
  for folder in platform/migrations keycloak/realm; do
    ext=sql; [ "$folder" = platform/migrations ] || ext=sh
    newrepo "numbers-${folder%%/*}"
    # nr <branch> <file...>: a branch from before main's 0010 that adds these files, with main merged in; checks it.
    nr() { local b="$1" f; shift; t switch -q -c "$b" old; for f in "$@"; do w "$folder/$f" "x"; done
           A="$(commit "$b")"; H="$(mergemain)"; chko "$A" "$H"; }
    t branch old; w "$folder/0010_ten.$ext" "ten"; commit "main adds 0010" >/dev/null; setmain
    nr n9 "0009_nine.$ext"
    expect "$folder: 0009 when main has 0010: exit 1, naming both" "1 yes yes" "$rc $(why "$folder/0009_nine.$ext") $(why 'above 0010')"
    nr n10 "0010_other.$ext"
    expect "$folder: another 0010: exit 1" "1 yes" "$rc $(why "$folder/0010_other.$ext")"
    nr n11 "0011_eleven.$ext"; expect "$folder: 0011: exit 0" 0 "$rc"
    nr n12 "0012_gap.$ext"; expect "$folder: 0012, leaving a gap: exit 0" 0 "$rc"
    nr n11b "0011_a.$ext" "0011_b.$ext"
    expect "$folder: two new files with the number 0011: exit 1" "1 yes" "$rc $(why 'have the number 0011')"
    nr nnl "0009_"$'odd\nname'".$ext"
    expect "$folder: 0009 in a file name git would quote: exit 1" "1 yes" "$rc $(why 'condition 6')"
    nr nno "driver.sh" "notes.md" "001_short.$ext"
    expect "$folder: driver.sh changed and files without a number added: no effect, exit 0" 0 "$rc"
    # The numbers are read with two git commands; either one failing is a failure, never "no files".
    for num in "diff --name-only --diff-filter=A" "ls-tree -r"; do
      printf '#!/bin/sh\ncase " $* " in *" %s "*) exit 128 ;; esac\nexec "%s" "$@"\n' "$num" "$(command -v git)" >"$tmp/gitbin/git"
      t switch -q n11; H="$(t rev-parse HEAD)"; A="$(t rev-parse HEAD^1)"
      if out="$(cd "$R" && PATH="$tmp/gitbin:$PATH" bash "$SELF" "$A" "$H" 2>&1)"; then rc=0; else rc=$?; fi
      expect "$folder: git ${num%% *} fails there: exit 1 (condition 6, cannot be read)" "1 yes yes" "$rc $(why 'condition 6') $(why 'cannot be read')"
    done
    t switch -q main; t rm -rq "$folder"; commit "main without the folder" >/dev/null; setmain
    t switch -q -c nfirst main; w "$folder/0003_first.$ext" "x"; A="$(commit "first")"
    chko "$A" "$A"; expect "$folder: the folder is absent on main: any number, exit 0" 0 "$rc"
  done

  echo "11. --docs-only: the table, a plain file, an empty difference"
  newrepo docsonly
  local p n
  # dc <branch> <path> [link|module|exec]: a branch that adds this one path; checks it with --docs-only.
  dc() {
    t switch -q -f -c "$1" main; mkdir -p "$(dirname "$R/$2")"
    case "${3:-}" in
      link) ln -s a.md "$R/$2"; t add -A ;;
      module) t update-index --add --cacheinfo "160000,$(t rev-parse main),$2" ;;
      exec) printf 'x\n' >"$R/$2"; chmod +x "$R/$2"; t add -A ;;
      *) printf 'x\n' >>"$R/$2"; t add -A ;;
    esac
    t commit -q -m "$1"; A="$(t rev-parse HEAD)"; chko --docs-only "$A" "$A"
  }
  n=0
  for p in docs/new.md docs/reference/deep/new.md docs/public/logo.svg docs/.vitepress/config.mts docs/cloud-vs-core/README.md README.md CHANGELOG.md CONTRIBUTING.md SECURITY.md LICENSE; do
    n=$((n + 1)); dc "ok$n" "$p"; expect "accepted: $p" "0 yes" "$rc $(why 'documentation only, 1 path(s)')"
  done
  for p in docs/guide/workflow.md docs/design/operating-model.md docs/runbooks/backup-restore.md CLAUDE.md AGENTS.md docs/CLAUDE.md \
    docs/public/.gitattributes .claude/agents/a.md docs/.claude/agents/a.md kimi/builder.md .gitattributes scripts/x.sh \
    platform/migrations/0009_nine.sql docs/package.json docs/.vitepress/theme/index.ts docs/new.md.sh notes.md \
    docs/cloud-vs-core/source/page.md docs/public/_worker.js docs/public/_worker.js/index.js docs/public/_routes.json \
    docs/public/functions/api.js functions/api.js; do
    n=$((n + 1)); dc "no$n" "$p"; expect "refused: $p" "1 yes" "$rc $(why 'is not documentation by the table')"
  done
  dc link docs/x.md link; expect "refused: docs/x.md that is a link" "1 yes" "$rc $(why 'mode 120000')"
  dc module docs/m.md module; expect "refused: docs/m.md that is a submodule" "1 yes" "$rc $(why 'mode 160000')"
  t config diff.ignoreSubmodules all; chko --docs-only "$A" "$A"; t config --unset diff.ignoreSubmodules
  expect "  ... also when git is told to leave submodules out" "1 yes" "$rc $(why 'mode 160000')"
  dc exec docs/e.md exec; expect "refused: docs/e.md that is executable" "1 yes" "$rc $(why 'mode 100755')"
  t switch -q -f -c moved main; t mv scripts/x.sh docs/x.md; A="$(commit "a script moved to docs/")"
  chko --docs-only "$A" "$A"; expect "refused: a file moved from scripts/ to docs/" "1 yes" "$rc $(why 'scripts/x.sh is not documentation')"
  t switch -q -c renamed main; t mv scripts/x.sh docs/x.sh; A="$(commit "a script renamed docs/x.sh")"
  chko --docs-only "$A" "$A"; expect "refused: a script renamed docs/x.sh" "1 yes" "$rc $(why 'docs/x.sh is not documentation')"
  t switch -q -c gone main; t rm -q docs/a.md; A="$(commit "a page removed")"
  chko --docs-only "$A" "$A"; expect "accepted: a page removed" 0 "$rc"
  t switch -q -c mixed main; w docs/a.md "x"; w web/b.ts "x"; A="$(commit "a page and code")"
  chko --docs-only "$A" "$A"; expect "refused: a page together with web/b.ts" "1 yes" "$rc $(why 'web/b.ts is not documentation')"
  chko --docs-only main main; expect "refused: an empty difference" "1 yes" "$rc $(why 'nothing changed')"
  printf '#!/bin/sh\ncase " $* " in *" diff-tree -r --raw "*) exit 128 ;; esac\nexec "%s" "$@"\n' "$(command -v git)" >"$tmp/gitbin/git"
  if out="$(cd "$R" && PATH="$tmp/gitbin:$PATH" bash "$SELF" --docs-only gone gone 2>&1)"; then rc=0; else rc=$?; fi
  expect "the git command that lists the paths fails: exit 1" "1 yes" "$rc $(why 'docs only: the changed paths cannot be read')"

  echo "12. --base: a package built ahead on another one"
  newrepo ahead
  local LA LH UA M
  t switch -q -c lower main; w web/lower.ts "l"; w platform/migrations/0009_lower.sql "x"; LA="$(commit "lower package, approved")"
  t switch -q -c upper; w web/upper.ts "u"; w platform/migrations/0010_upper.sql "x"; UA="$(commit "upper package, approved")"
  chko "$UA" "$UA"; expect "before the lower merge: 0009 and 0010 are both new and above 0008: exit 0" 0 "$rc"
  chko --base "$LA" "$UA" "$UA"; expect "the lower package is not merged yet: exit 1" "1 yes" "$rc $(why 'is not in main')"
  t switch -q main; w docs/a.md "main moves"; commit "main moves" >/dev/null; setmain
  t switch -q lower; w docs/history/build-log.md "review outcome"; commit "lower: record commit" >/dev/null; LH="$(mergemain)"
  t switch -q main; t merge -q --no-ff -m "Merge the lower package" "$LH"; setmain
  t switch -q upper; H="$(mergemain)"
  chko --base "$LA" "$UA" "$H"
  expect "merged as approved, with a record commit and a clean merge of main: exit 0; after that merge 0010 is still above 0009" \
    "0 yes" "$rc $(why 'was merged as approved in')"
  chko --base "$(t rev-parse "$LH")" "$UA" "$H"
  expect "a lower approved head the upper approved head does not contain: exit 1" "1 yes" "$rc $(why 'does not contain the lower approved head')"
  # aheadcase <name>: a fresh lower and upper package on main; the caller merges the lower one in its own way.
  aheadcase() {
    t switch -q -c "l-$1" main; w "web/l-$1.ts" "l"; LA="$(commit "lower $1")"
    t switch -q -c "u-$1"; w "web/u-$1.ts" "u"; UA="$(commit "upper $1")"
  }
  aheadcase squashed
  t switch -q main; t merge -q --squash "l-squashed" >/dev/null; commit "lower, squashed" >/dev/null; setmain
  t switch -q u-squashed; H="$(mergemain)"; chko --base "$LA" "$UA" "$H"
  expect "the lower package was squashed: exit 1" "1 yes" "$rc $(why 'is not in main')"
  aheadcase changed
  t switch -q l-changed; w web/l-changed.ts "changed after the approval"; commit "lower changed after its approval" >/dev/null
  t switch -q main; t merge -q --no-ff -m "Merge the changed lower package" l-changed; setmain
  t switch -q u-changed; H="$(mergemain)"; chko --base "$LA" "$UA" "$H"
  expect "the lower package changed after the approval: exit 1" "1 yes yes" "$rc $(why 'brought more than was approved') $(why 'condition 2')"
  chko "$UA" "$H"; expect "  ... the control: without --base it passes" 0 "$rc"
  aheadcase through
  t switch -q -c carrier main; w web/carrier.ts "c"; commit "another package" >/dev/null; t merge -q --no-ff -m "takes the lower one along" l-through
  t switch -q main; t merge -q --no-ff -m "Merge the other package" carrier; setmain
  t switch -q u-through; H="$(mergemain)"; chko --base "$LA" "$UA" "$H"
  expect "the lower package came into main inside another branch only: exit 1" "1 yes yes" "$rc $(why 'brought more than was approved') $(why 'condition 1')"
  aheadcase ff
  t switch -q main; t merge -q --ff-only l-ff; setmain
  t switch -q u-ff; w docs/history/build-log.md "record"; H="$(commit "record")"
  chko --base "$LA" "$UA" "$H"; expect "the lower package was put on main without a merge: exit 1" "1 yes" "$rc $(why 'was put on main without a merge')"
  # One merge decides (G1 pass 1 of package 13, B1). laterbranch <name>: a second branch from the same lower approved head,
  # with a record only, merged after the lower package; then the upper package takes main in and is checked.
  laterbranch() {
    t switch -q -c "r-$1" "$LA"; w docs/plans/next.md "a plan ($1)"; commit "plan $1" >/dev/null
    t switch -q main; t merge -q --no-ff -m "Merge the plan branch $1" "r-$1"; setmain
    t switch -q "u-$1"; H="$(mergemain)"; chko --base "$LA" "$UA" "$H"
  }
  aheadcase changed2
  t switch -q l-changed2; w web/l-changed2.ts "changed after the approval"; commit "lower changed after its approval" >/dev/null
  t switch -q main; t merge -q --no-ff -m "Merge the changed lower package" l-changed2; M="$(t rev-parse --short=12 HEAD)"
  laterbranch changed2
  expect "changed after the approval, then a plan branch from the same head merged: exit 1, naming the first merge" "1 yes yes" \
    "$rc $(why "merge $M brought more than was approved") $(why 'condition 2')"
  aheadcase squashed2
  t switch -q main; t merge -q --squash l-squashed2 >/dev/null; commit "lower, squashed" >/dev/null
  laterbranch squashed2
  expect "squashed, then a records branch from the same head merged: exit 1" "1 yes" "$rc $(why 'does not contain main as it was before')"
  aheadcase ff2
  t switch -q main; t merge -q --ff-only l-ff2
  laterbranch ff2
  expect "put on main without a merge, then a records branch from it merged: exit 1" "1 yes" "$rc $(why 'was put on main without a merge')"
  aheadcase took
  t switch -q -c unreviewed main; w web/unreviewed.ts "x"; commit "a branch nobody reviewed" >/dev/null
  t switch -q l-took; t merge -q --no-ff -m "takes another branch in" unreviewed
  t switch -q main; t merge -q --no-ff -m "Merge the lower package" l-took; setmain
  t switch -q u-took; H="$(mergemain)"; chko --base "$LA" "$UA" "$H"
  expect "the lower package took an unreviewed branch in after its approval: exit 1" "1 yes" "$rc $(why 'condition 3c')"
  # What the deciding merge itself holds (S1).
  aheadcase dropped
  t switch -q main; t merge -q --no-ff -s ours -m "Merge the lower package" l-dropped; setmain
  t switch -q u-dropped; H="$(mergemain)"; chko --base "$LA" "$UA" "$H"
  expect "the merge dropped the lower package (-s ours): exit 1" "1 yes" "$rc $(why 'edited by hand')"
  aheadcase edited
  t switch -q main; t merge -q --no-ff --no-commit l-edited; w web/evil.ts "x"; commit "Merge the lower package, with a hand edit" >/dev/null; setmain
  t switch -q u-edited; H="$(mergemain)"; chko --base "$LA" "$UA" "$H"
  expect "the merge of the lower package was edited by hand: exit 1" "1 yes" "$rc $(why 'edited by hand')"
  # --base with --remote-tip: the lower package was merged on the remote, the local origin/main is behind.
  aheadcase both
  t switch -q main; t merge -q --no-ff -m "Merge the lower package" l-both
  t init -q --bare -b main "$tmp/ahead.git"; t push -q "$tmp/ahead.git" main; t remote add origin "$tmp/ahead.git"
  t switch -q u-both; H="$(mergemain main)"
  chko --remote-tip --base "$LA" "$UA" "$H"
  expect "--base with --remote-tip, the local origin/main behind: exit 0" "0 yes yes" "$rc $(why 'was merged as approved in') $(why 'main on the remote')"
  chko --base "$LA" "$UA" "$H"; expect "  ... without --remote-tip: exit 1" "1 yes" "$rc $(why 'is not in main')"
  chko --remote-tip --docs-only --base "$LA" "$UA" "$H"
  expect "  ... with --docs-only, for a package of code: exit 1" "1 yes" "$rc $(why 'is not documentation by the table')"

  echo "13. Usage of the options"
  local text='[options] <approved head> <head>'
  chko main; expect "one commit only: exit 2 with the usage" "2 yes" "$rc $(why "$text")"
  chko main main --base; expect "--base without a commit: exit 2 with the usage" "2 yes" "$rc $(why "$text")"
  chko --base nosuchcommit main main; expect "--base with a name that is no commit: exit 2" "2 yes" "$rc $(why 'not a commit')"
  chko --base main --base main main main; expect "--base twice: exit 2 with the usage" "2 yes" "$rc $(why "$text")"
  chko --docs main main; expect "an unknown option: exit 2 with the usage" "2 yes" "$rc $(why "$text")"

  echo "Self-test: $passes assertion(s) passed, $failures failed."
  [ "$failures" -eq 0 ] && { echo "Self-test passed."; return 0; }
  echo "Self-test FAILED."; return 1
}

SELF="$(cd "$(dirname "$0")" && pwd -P)/$(basename "$0")"
REMOTE_TIP=0 DOCS_ONLY=0 BASE="" TIP="" TIP_NAME="" DOCS_PATHS=0 BASE_MERGE=""
case "${1:-}" in
  --self-test) [ $# -eq 1 ] || usage; self_test; exit ;;
esac
heads=()
while [ $# -gt 0 ]; do
  case "$1" in
    --remote-tip) REMOTE_TIP=1 ;;
    --docs-only) DOCS_ONLY=1 ;;
    --base) [ $# -ge 2 ] && [ -n "$2" ] && [ -z "$BASE" ] || usage; BASE="$2"; shift ;;
    -* | "") usage ;;
    *) heads+=("$1") ;;
  esac
  shift
done
[ "${#heads[@]}" -eq 2 ] || usage
check "${heads[0]}" "${heads[1]}"
