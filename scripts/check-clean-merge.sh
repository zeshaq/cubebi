#!/usr/bin/env bash
# The clean-merge check (plan 1.1 package 8, L8; merge condition 1, second limb): whether <head> is <approved head>
# plus record commits and clean merges of main, so that the approval still covers what is merged.
#
#   ./scripts/check-clean-merge.sh <approved head> <head>   # exit 0 with a one-line verdict, 1 naming the first
#                                                           # failed condition, 2 on usage
#   ./scripts/check-clean-merge.sh --self-test              # every condition, in a throwaway repository (TMPDIR)
#
# All of these must hold (origin/main is the remote-tracking ref as the orchestrator's own last fetch left it):
#   1. Walking first parents from <head> reaches <approved head>.
#   2. Every commit on that walk that is not a merge touches only the record paths: docs/history/build-log.md,
#      docs/history/reviews/**, docs/roadmap/** and docs/plans/** (the same list as docs/guide/workflow.md).
#   3. Every merge on the walk has exactly two parents, and:
#      a. its tree equals the tree `git merge-tree --write-tree` computes for its two parents, with no conflict, the
#         attributes read from the second parent's tree (--attr-source), so nothing was edited by hand;
#      b. the paths changed on the branch's side since the merge base and those changed on main's side share none
#         except the record paths (a git diff that fails there fails the condition);
#      c. its second parent is a commit of main (an ancestor of the origin/main tip).
#   4. The newest merge's second parent is the origin/main tip.
#   5. <head> contains the origin/main tip (also when the walk holds no merge: a branch behind main fails).
# The orchestrator runs it on the head it pushes, and again right before merging, after its own git fetch while no
# agent runs; a moved origin/main means another merge of main into the branch.
#
# Read-only: it makes no ref and writes nothing in a work tree; git merge-tree --write-tree writes only loose objects
# into the object store. Needs: bash, git 2.40 or later (--attr-source).
set -euo pipefail

RECORD_RE='^(docs/history/build-log\.md|docs/history/reviews/.+|docs/roadmap/.+|docs/plans/.+)$'

usage() { sed -n '2,8p' "$0" | sed 's/^# \{0,1\}//'; exit 2; }
fail() { echo "CLEAN-MERGE: FAILED ($*)"; exit 1; }

# The caller's GIT_* variables never choose another repository or index.
G=(env -u GIT_DIR -u GIT_WORK_TREE -u GIT_INDEX_FILE -u GIT_OBJECT_DIRECTORY -u GIT_ALTERNATE_OBJECT_DIRECTORIES
  -u GIT_COMMON_DIR -u GIT_ATTR_SOURCE git -c core.fsmonitor=false -c core.hooksPath=/dev/null --no-optional-locks)

# not_records <paths on stdin>: prints the paths that are not record paths.
not_records() { grep -vE "$RECORD_RE" || true; }

check() {
  local approved head tip c parents p1 p2 tree want base shared newest_p2="" n=0 merges=0
  approved="$("${G[@]}" rev-parse --verify -q "$1^{commit}")" || { echo "check-clean-merge: not a commit: $1" >&2; exit 2; }
  head="$("${G[@]}" rev-parse --verify -q "$2^{commit}")" || { echo "check-clean-merge: not a commit: $2" >&2; exit 2; }
  tip="$("${G[@]}" rev-parse --verify -q "refs/remotes/origin/main^{commit}")" ||
    { echo "check-clean-merge: there is no origin/main to compare with (fetch first)" >&2; exit 2; }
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
      shared="$("${G[@]}" diff-tree --no-commit-id --name-only -r --no-renames "$c" | not_records)"
      [ -z "$shared" ] || fail "condition 2: commit ${c:0:12} after the approval is not a merge and touches $(printf '%s' "$shared" | paste -sd' ' -) (only record paths may change)"
      continue
    fi
    merges=$((merges + 1))
    # 3. A merge: two parents.
    [ "${#parents[@]}" -eq 2 ] || fail "condition 3: merge ${c:0:12} has ${#parents[@]} parents (an octopus merge); exactly two are needed"
    p1="${parents[0]}"; p2="${parents[1]}"
    # 3c. Its second parent is a commit of main.
    "${G[@]}" merge-base --is-ancestor "$p2" "$tip" ||
      fail "condition 3c: the second parent ${p2:0:12} of merge ${c:0:12} is not a commit of main (no ancestor of origin/main ${tip:0:12})"
    # 3a. The tree git computes, with the second parent's attributes, no conflict, equal to the commit's.
    want="$("${G[@]}" --attr-source="$p2" merge-tree --write-tree --no-messages "$p1" "$p2" 2>/dev/null)" ||
      fail "condition 3a: merge ${c:0:12} has a conflict when merged again by git merge-tree"
    want="$(printf '%s\n' "$want" | head -n 1)"
    tree="$("${G[@]}" rev-parse "$c^{tree}")"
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
    newest_p2="$p2"
  done
  # 4. The newest merge merged the tip.
  if [ "$merges" -gt 0 ] && [ "$newest_p2" != "$tip" ]; then
    fail "condition 4: the newest merge's second parent ${newest_p2:0:12} is not the origin/main tip ${tip:0:12} (main moved: merge it again)"
  fi
  # 5. The head contains the tip.
  "${G[@]}" merge-base --is-ancestor "$tip" "$head" ||
    fail "condition 5: ${head:0:12} does not contain the origin/main tip ${tip:0:12} (main moved: merge it into the branch)"
  echo "CLEAN-MERGE: PASSED (${head:0:12} is the approved head ${approved:0:12} plus $((${#chain[@]} - merges)) record commit(s) and $merges clean merge(s) of main; it contains origin/main ${tip:0:12})"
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

  echo "Self-test: $passes assertion(s) passed, $failures failed."
  [ "$failures" -eq 0 ] && { echo "Self-test passed."; return 0; }
  echo "Self-test FAILED."; return 1
}

SELF="$(cd "$(dirname "$0")" && pwd -P)/$(basename "$0")"
case "${1:-}" in
  --self-test) [ $# -eq 1 ] || usage; self_test ;;
  -h | --help | "") usage ;;
  *) [ $# -eq 2 ] || usage; check "$1" "$2" ;;
esac
