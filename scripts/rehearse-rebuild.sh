#!/usr/bin/env bash
# Builds a renamed copy of the stack, seeds and verifies it, then removes it, without touching the running stack.
#
#   ./scripts/rehearse-rebuild.sh [git-ref]              # the committed files of a commit (default: HEAD)
#   ./scripts/rehearse-rebuild.sh --worktree             # the working tree, uncommitted work included
#   ./scripts/rehearse-rebuild.sh --upgrade-from <ref> [git-ref | --worktree]
#                                                        # start <ref>, then bring the target (default: HEAD, or
#                                                        # the working tree) up over the same containers and volumes
#   ./scripts/rehearse-rebuild.sh --remove               # remove a copy left running by KEEP=1
#   ./scripts/rehearse-rebuild.sh --self-test            # the guards and the file list, on made-up files; no Docker
#   --slot N (any form): the slot (plan 1.1 package 8); the same as CUBEBI_SLOT=N, and refused when the two differ
#
# Slots (plan 1.1 package 8, ADR 0027; the table and the binding are in scripts/slots.sh). CUBEBI_SLOT (or --slot) must
# be the slot of the tree this script lies in (unset means slot 0 only in the main checkout while no slot worktree
# exists). Slot 0 is the copy described below (cubebi-rb, 1855x, 10.246.11.0/24, folders cubebi-rehearsal-XXXXXX). Slot N
# (1 to 3) is the copy cubebi-rbN on 127.0.0.1:18550+10N to 18556+10N and 10.246.(11+20N).0/24, its folders
# cubebi-rehearsalN-XXXXXX, and TMPDIR must be set and be that slot's scratch folder (a folder named slotN). Every name,
# port, subnet and folder pattern below is the slot's; a name, subnet or port of another slot left in a compose file
# fails the guards like a live one, and the cleanup and --remove touch only the slot's own objects and folders. The
# trees' own scripts run with CUBEBI_SLOT set. A tree from before package 8 cannot run in slot 1 to 3 (its scripts
# know only 1855x): rehearse such a tree, or --upgrade-from it, in slot 0.
#
# What a run does:
#   1. Exports the tree into a new folder named cubebi-rehearsal-XXXXXX under $TMPDIR (default /tmp). A commit is
#      exported with git archive. --worktree copies exactly the tracked files plus the untracked files that are not
#      git-ignored, minus tracked files deleted in the working tree, so .env, backups/, node_modules and the docs
#      snapshot never enter the copy. --worktree refuses to run when TMPDIR is unset.
#   2. Renames every resource from cubebi-* to cubebi-rb-*, moves it to subnet 10.246.11.0/24 and ports 1855x
#      (127.0.0.1:1845x and localhost:1845x become 1855x). Guards: the rename must be complete in the text of the
#      compose file, and then in the configuration Compose resolves from it (project, container, volume, network and
#      built-image names, published ports, subnet, bind mounts inside the copy's folder, nothing external, and no
#      environment value naming a 1845x address: the refusal names the service and key, never the value). Every tree passes them before any Compose command other
#      than that read-only check uses its file, including the target tree of --upgrade-from; a tree that fails
#      stops the script before anything starts.
#   3. Generates new secrets, and writes two made-up host names into CUBEBI_ALLOWED_HOSTS of the copy's .env, so that
#      verify.sh's checks of listed names always run on a copy (--upgrade-from carries the first tree's .env into the
#      target tree and adds the keys the target needs with the target's own `scripts/init-env.sh --add-missing`, as the
#      orchestrator does on the live .env before such a deploy). Replaces a copy
#      left running by an earlier KEEP=1, builds and starts. A failed `docker compose up` fails the script, and so
#      does a one-shot cubebi-rb-migrate (the migrations of bi_app) that did not exit with code 0, or a platform
#      container started by that `up` before the migrations finished. A tree without a migrate service skips this. The
#      one-shot cubebi-rb-db-setup and cubebi-rb-realm (Keycloak's database and realm driver, ADR 0022) must also have
#      exited with code 0 when the tree has them.
#   4. Seeds the demo dashboard, and the demo users with the tree's own scripts/seed-users.sh --unforced when it has
#      one (twice: the second run must create nothing; --upgrade-from does this after the upgrade, with the target
#      tree's), and runs the tree's own scripts/verify.sh against the copy (with CUBEBI_ENV_FILE
#      naming the copy's own .env), then the tree's own
#      scripts/test-api.sh (the API tests) when the tree has one; an older commit without it is verified only. Then
#      the tree's own scripts/test-ui.sh, whole, when the tree has one (the browser checks of plan 1.1 package 9, with
#      CUBEBI_UI_TESTS_DIR unset): its screenshots go into .rehearsal-ui/ of the copy's folder and go with it, so only a
#      kept copy keeps them. Then
#      the tree's own scripts/test-restore-runbook.sh when the tree has one, from the copy's folder: it runs the
#      backup and restore runbook's blocks as written against the copy (it stops and starts the copy's platform,
#      and restores the copy's content). verify.sh runs with CUBEBI_EXPECT_TREE=1, so Cube must run the tree's files.
#      Then the refusal cases of verify.sh's deployed-configuration checks (refusal_cases below): a changed cube.js and
#      model do not reach the running Cube and the tree check says so; an image rebuilt but not deployed fails the
#      image-id check. The tree and the image's name are put back afterwards; nothing is recreated.
#      --upgrade-from takes a hash of the saved content (charts, dashboards, dashboard_items) after seeding and
#      again after the upgrade, fails if they differ or the content is empty, and runs the target tree's verify.sh,
#      test-api.sh, test-ui.sh and test-restore-runbook.sh. It also lists the containers the upgrade recreated, created and
#      removed, with what differed for each recreated one (Compose configuration hash, image, folder), and fails if it
#      recreated the Cube Store container; then it deploys the target again, unchanged, from the same folder (as every
#      live deploy is made), lists what that recreated, and fails if it recreated the database or Cube Store.
#   5. Removes the copy: containers, volumes, network, built image and folders.
#
# Every Compose command goes through one function with the fixed project name cubebi-rb and the copy's own compose
# file, which repeats the folder and rename checks each time. --remove deletes only folders that match the
# cubebi-rehearsal-XXXXXX pattern, lie outside the repository and hold a renamed compose file. When the folder a
# kept copy was started from no longer exists (a reboot cleared it), --remove uses a fresh renamed export of HEAD,
# as it does when no container names a folder. A folder whose `docker compose down` failed is kept while parts of
# the copy remain, so --remove can use it again. TMPDIR must be neither the repository, nor one of its parents,
# nor inside it, nor (in any slot) the main checkout, a slot worktree, one of their parents or inside one; that is
# checked before anything else runs.
#
# Exit status: 0 when the copy passed; non-zero otherwise. KEEP=1 leaves the copy running and prints the six
# variables that point verify.sh at it (CUBEBI_ADMIN_URL is the copy's admin listener, 127.0.0.1:18556; the last,
# CUBEBI_ENV_FILE, names the copy's own .env, so no live secret is sent to the copy), the test-api.sh command, and `./scripts/rehearse-rebuild.sh --remove` as the way to remove it.
# Needs: bash, git, tar, docker with compose, curl, python3, openssl, ss. Takes a few minutes.
set -euo pipefail

ROOT="$(realpath "$(git -C "$(dirname "$0")" rev-parse --show-toplevel)")"
# shellcheck source=scripts/slots.sh
. "$ROOT/scripts/slots.sh"
# --slot N is read before anything else, so that the binding sees it.
for ((i = 1; i <= $#; i++)); do
  if [ "${!i}" = --slot ]; then
    j=$((i + 1)); want="${!j:-}"
    [[ "$want" =~ ^[0-3]$ ]] || { echo "rehearse-rebuild: --slot takes 0, 1, 2 or 3" >&2; exit 2; }
    if [ -n "${CUBEBI_SLOT:-}" ] && [ "$CUBEBI_SLOT" != "$want" ]; then
      echo "rehearse-rebuild: --slot $want and CUBEBI_SLOT=$CUBEBI_SLOT differ" >&2; exit 2
    fi
    export CUBEBI_SLOT="$want"
  fi
done
slot_bind "$ROOT" rehearse-rebuild.sh || exit 2
# slot_names <N>: the copy's names, ports, subnet and folder pattern of slot N (the self-test switches between slots).
slot_names() {
  local n="$1" p
  PROJECT="$(slot_copy_project "$n")"
  PORT4="$(slot_port4 "$n")"                        # 1855, 1856, 1857 or 1858
  OCTET="$(slot_octet "$n" 11)"                     # 11, 31, 51 or 71
  P_URL="http://127.0.0.1:$(slot_port "$n" 18550)"
  P_CUBE="http://127.0.0.1:$(slot_port "$n" 18551)"
  P_ADMIN="http://127.0.0.1:$(slot_port "$n" 18556)"
  COPY_PORTS="$(for p in 18550 18551 18552 18554 18556; do printf '%s ' "$(slot_port "$n" "$p")"; done)"
  COPY_SUBNET="$(slot_copy_subnet "$n")"
  DIR_PREFIX="cubebi-rehearsal$(slot_sfx "$n")-"
  DIR_RE="^cubebi-rehearsal$(slot_sfx "$n")-[A-Za-z0-9]{6}\$"
}
slot_names "$SLOT"
KEEP="${KEEP:-0}"
ANCHOR="${SEED_ANCHOR_DATE:-2026-12-02}"
# Two made-up names for CUBEBI_ALLOWED_HOSTS in every new copy's .env (CI writes the same two). verify.sh checks
# that each is accepted and that near misses are refused; with CUBEBI_EXPECT_HOSTS=1 an empty list fails there.
COPY_ALLOWED_HOSTS="alpha.rehearsal.example,beta.rehearsal.example"

usage() { sed -n '2,11p' "$0" | sed 's/^# \{0,1\}//'; exit 2; }
die() { printf 'rehearse-rebuild: %s\n' "$*" >&2; exit 1; }

mode=run; worktree=0; ref=""; from=""
while [ $# -gt 0 ]; do
  case "$1" in
    --worktree) worktree=1 ;;
    --remove) [ "$mode" = run ] || usage; mode=remove ;;
    --upgrade-from) { [ "$mode" = run ] && [ $# -ge 2 ]; } || usage; mode=upgrade; from="$2"; shift ;;
    --self-test) [ "$mode" = run ] || usage; mode=self-test ;;
    --slot) shift ;;   # read above
    -h | --help) usage ;;
    -*) echo "rehearse-rebuild: unknown option $1" >&2; usage ;;
    *) [ -z "$ref" ] || usage; ref="$1" ;;
  esac
  shift
done
case "$mode" in remove | self-test) { [ "$worktree" = 0 ] && [ -z "$ref" ]; } || usage ;; esac
{ [ "$worktree" = 1 ] && [ -n "$ref" ]; } && usage
if [ "$worktree" = 1 ]; then
  [ -n "${TMPDIR:-}" ] || die "--worktree needs TMPDIR set to the session's scratch folder (the copy is written there); TMPDIR is unset."
  [ -d "$TMPDIR" ] || die "TMPDIR ($TMPDIR) is not a directory."
fi
TMP_BASE="$(realpath "${TMPDIR:-/tmp}")"
# In slot N the copy's folders are made, and looked for, only in that slot's scratch folder (plan 1.1 package 8).
if [ "$SLOT" != 0 ] && [ "$mode" != self-test ]; then
  [ -n "${TMPDIR:-}" ] || die "slot $SLOT needs TMPDIR set to the slot's scratch folder (<scratch>/slot$SLOT); TMPDIR is unset."
  [ "$(basename -- "$TMP_BASE")" = "slot$SLOT" ] ||
    die "slot $SLOT needs TMPDIR to be the slot's scratch folder, a folder named slot$SLOT (<scratch>/slot$SLOT); it is $TMP_BASE."
fi

# ---------------------------------------------------------------------------------------------------------------
# Folders and guards

# dir_shape_ok <dir>: the folder test used before every Compose command and every deletion. Prints why and returns
# 1 unless <dir> is an existing directory (not a symbolic link) named cubebi-rehearsal-XXXXXX that is neither the
# repository, nor one of its parents, nor inside it.
dir_shape_ok() {
  local d="$1" real base
  [ -n "$d" ] || { echo "empty folder name"; return 1; }
  [ ! -L "$d" ] || { echo "$d is a symbolic link"; return 1; }
  real="$(realpath -e -- "$d" 2>/dev/null)" || { echo "$d does not exist"; return 1; }
  [ -d "$real" ] || { echo "$real is not a directory"; return 1; }
  base="$(basename -- "$real")"
  [[ "$base" =~ $DIR_RE ]] || { echo "$real does not match ${DIR_PREFIX}XXXXXX"; return 1; }
  case "$ROOT/" in "$real"/*) echo "$real is the repository or one of its parents"; return 1 ;; esac
  case "$real/" in "$ROOT"/*) echo "$real is inside the repository"; return 1 ;; esac
  return 0
}

# rename_tree <tree>: rewrites the tree's compose file for the copy (names, subnet, and the 1845x addresses written as
# 127.0.0.1 or localhost, rule 3 of the 1.2 plan). Order matters: sed applies the expressions in
# turn to each line, so renaming the project line first would let the prefix rule rename it again (cubebi-rb-rb).
rename_tree() {
  sed -i -E \
    -e "s/cubebi-/$PROJECT-/g" \
    -e "s/^name: cubebi\$/name: $PROJECT/" \
    -e "s/10\.246\.10\./10.246.$OCTET./g" \
    -e "s/127\.0\.0\.1:1845/127.0.0.1:$PORT4/g" \
    -e "s/localhost:1845/localhost:$PORT4/g" \
    "$1/docker-compose.yml"
}

# check_text <compose file>: the textual guards. Prints why and returns 1 if the file could still name the real
# stack: a copy that kept a real name would recreate the real containers, and its cleanup would delete real volumes.
check_text() {
  local f="$1" leftover
  { [ -f "$f" ] && [ ! -L "$f" ]; } || { echo "no compose file at $f"; return 1; }
  grep -qx "name: $PROJECT" "$f" || { echo "the compose file does not declare 'name: $PROJECT'"; return 1; }
  [ "$(grep -cE '^name:' "$f")" = 1 ] || { echo "the compose file declares more than one project name"; return 1; }
  leftover="$(grep -oE 'cubebi-[a-z0-9-]*' "$f" | grep -vE "^$PROJECT(-|\$)" | sort -u | tr '\n' ' ' || true)"
  [ -z "$leftover" ] || { echo "real resource names remain in the compose file: $leftover"; return 1; }
  if grep -qE '10\.246\.10\.|127\.0\.0\.1:1845|localhost:1845' "$f"; then echo "the real subnet or ports remain in the compose file"; return 1; fi
  # Another slot's subnet or ports (plan 1.1 package 8): every 10.246.x. is this slot's, every 1855x to 1858x port too.
  leftover="$( { grep -oE '10\.246\.[0-9]+\.' "$f" | grep -vx "10\.246\.$OCTET\." || true
    grep -oE '(127\.0\.0\.1|localhost):185[5-8][0-9]' "$f" | grep -vE ":$PORT4[0-9]\$" || true; } | sort -u | tr '\n' ' ')"
  [ -z "$leftover" ] || { echo "another slot's subnet or ports are in the compose file: $leftover"; return 1; }
  return 0
}

# resolved_problems <tree>: the checks of check_resolved on the JSON of `docker compose config` read on stdin (the
# self-test feeds it made-up JSON). Prints why and returns 1 on failure.
RESOLVED_PY='
import json, os, re, sys
tree, project, subnet, port4 = os.path.realpath(sys.argv[1]), sys.argv[2], sys.argv[3], sys.argv[4]
pre = project + "-"
# Another slot copy address (plan 1.1 package 8): a host and a port of 18550-18589 outside the ten of this slot.
OTHER_SLOT = re.compile(r"(?<![A-Za-z0-9.-])(?:\[[0-9A-Fa-f:.]+\]|[A-Za-z0-9](?:[A-Za-z0-9.-]*[A-Za-z0-9])?):(185[5-8])[0-9](?![0-9])")
# A host (a name, an IPv4 address or a bracketed IPv6 address) followed by a port of the live range 18450-18459, not
# part of a longer word or number; digits that merely contain 1845 (a hex secret) do not match.
LIVE_ADDRESS = re.compile(r"(?<![A-Za-z0-9.-])(?:\[[0-9A-Fa-f:.]+\]|[A-Za-z0-9](?:[A-Za-z0-9.-]*[A-Za-z0-9])?):1845[0-9](?![0-9])")
cfg = json.load(sys.stdin)
bad = []
def inside(p):
    r = os.path.realpath(p) if p else ""
    return r == tree or r.startswith(tree + os.sep)
if cfg.get("name") != project:
    bad.append("project name %r" % cfg.get("name"))
services = cfg.get("services") or {}
if not services:
    bad.append("no services")
for name, s in services.items():
    cn = s.get("container_name") or ""
    if not cn.startswith(pre):
        bad.append("service %s: container name %r" % (name, cn))
    if s.get("build") is not None and not str(s.get("image") or "").startswith(pre):
        bad.append("service %s: built image %r" % (name, s.get("image")))
    # An image of this project (a cubebi-... name) used by a service that does not build it, such as the one-shot
    # migrate service: it must be an image of the copy too, never one of the live stack. (No apostrophe may appear
    # in RESOLVED_PY: it is a single-quoted shell string. One here once cut the program short, so this guard could
    # not fail; the self-test now feeds it refused configurations.)
    img = str(s.get("image") or "")
    if img.startswith("cubebi-") and not img.startswith(pre):
        bad.append("service %s: image %r of the live stack" % (name, img))
    for key in ("network_mode", "pid", "ipc"):
        v = str(s.get(key) or "")
        if v == "host" or v.startswith("container:"):
            bad.append("service %s: %s %s" % (name, key, v))
    if s.get("volumes_from"):
        bad.append("service %s: volumes_from" % name)
    for p in s.get("ports") or []:
        if p.get("host_ip") != "127.0.0.1" or not re.fullmatch(port4 + r"[0-9]", str(p.get("published") or "")):
            bad.append("service %s: published port %s:%s" % (name, p.get("host_ip"), p.get("published")))
    for v in s.get("volumes") or []:
        t = v.get("type")
        if t == "bind" and not inside(v.get("source")):
            bad.append("service %s: bind mount from outside the copy: %s" % (name, v.get("source")))
        elif t not in ("bind", "volume", "tmpfs"):
            bad.append("service %s: mount of type %s" % (name, t))
    for e in s.get("env_file") or []:
        path = e.get("path") if isinstance(e, dict) else e
        if not inside(path):
            bad.append("service %s: env_file outside the copy: %s" % (name, path))
    # Rule 3 of the 1.2 plan: no environment value may name an address (a host and port) in the 1845x range of the
    # live stack. The message names the service and the key, never the value, which may be a secret.
    env = s.get("environment") or {}
    if isinstance(env, list):
        env = dict((e.split("=", 1) + [""])[:2] for e in env)
    for key, value in env.items():
        if value is not None and LIVE_ADDRESS.search(str(value)):
            bad.append("service %s: environment %s names a 1845x address of the live stack" % (name, key))
        if value is not None and any(m.group(1) != port4 for m in OTHER_SLOT.finditer(str(value))):
            bad.append("service %s: environment %s names another slot%ss copy address" % (name, key, chr(39)))
for kind in ("volumes", "networks"):
    for key, v in (cfg.get(kind) or {}).items():
        v = v or {}
        if v.get("external"):
            bad.append("%s %s is external" % (kind, key))
        if not str(v.get("name") or "").startswith(pre):
            bad.append("%s %s: name %r" % (kind, key, v.get("name")))
        for c in ((v.get("ipam") or {}).get("config") or []):
            if c.get("subnet") != subnet:
                bad.append("network %s: subnet %s" % (key, c.get("subnet")))
for kind in ("secrets", "configs"):
    for key, v in (cfg.get(kind) or {}).items():
        if (v or {}).get("file") and not inside(v["file"]):
            bad.append("%s %s: file outside the copy" % (kind, key))
if bad:
    print("; ".join(bad)); sys.exit(1)
'
resolved_problems() { python3 -I -c "$RESOLVED_PY" "$1" "$PROJECT" "$COPY_SUBNET" "$PORT4"; }

# check_resolved <tree>: the guard on what Compose will actually use. Compose resolves the file with the tree's
# .env (read-only `config`), and every name, port, subnet, mount and environment value is checked. Prints why and
# returns 1 on failure.
check_resolved() {
  local tree="$1" json
  json="$(compose "$tree" config --format json 2>/dev/null)" || { echo "Compose could not resolve the compose file"; return 1; }
  printf '%s' "$json" | resolved_problems "$tree"
}

GUARDED=()   # trees that passed every guard; only these may be started, stopped or removed
OWN_DIRS=()  # folders this run created
is_guarded() { local t; for t in "${GUARDED[@]}"; do if [ "$t" = "$1" ]; then return 0; fi; done; return 1; }

# compose <tree> <arguments...>: the only place that runs docker compose. Fixed project name, the tree's own
# compose file and folder. It repeats the folder test and the textual guards on every call; any command other than
# `config` also needs the tree to have passed every guard. Returns 97 (and runs nothing) when a check fails.
compose() {
  local tree="$1" why; shift
  if ! why="$(dir_shape_ok "$tree")" || ! why="$(check_text "$tree/docker-compose.yml")"; then
    echo "rehearse-rebuild: refusing to run Compose on $tree: $why" >&2; return 97
  fi
  if [ "${1:-}" != config ] && ! is_guarded "$tree"; then
    echo "rehearse-rebuild: refusing to run Compose on $tree: it has not passed every guard" >&2; return 97
  fi
  docker compose -p "$PROJECT" -f "$tree/docker-compose.yml" --project-directory "$tree" "$@"
}

# tmp_base_ok <dir>: the folder copy folders are made in must be neither the repository, nor one of its parents,
# nor inside it; nor, in any slot, the main checkout or a slot worktree (<main>-slot1 to -slot3, whether it exists or
# not), one of their parents or inside one (G1 pass 1 of package 8, notes). Prints why and returns 1 otherwise.
# Every mode but --self-test checks it at the start, and new_tree again before mktemp, so a refused TMPDIR leaves no
# empty folder behind.
tmp_base_ok() {
  local b="${1%/}/" t n
  case "$ROOT/" in "$b"*) echo "TMPDIR ($1) is the repository or one of its parents"; return 1 ;; esac
  case "$b" in "$ROOT"/*) echo "TMPDIR ($1) is inside the repository"; return 1 ;; esac
  if [ -n "${SLOT_MAIN:-}" ]; then
    for n in 0 1 2 3; do
      if [ "$n" = 0 ]; then t="$SLOT_MAIN"; else t="$SLOT_MAIN-slot$n"; fi
      case "$t/" in "$b"*) echo "TMPDIR ($1) is $([ "$n" = 0 ] && echo "the main checkout" || echo "slot $n's worktree") or one of its parents"; return 1 ;; esac
      case "$b" in "$t"/*) echo "TMPDIR ($1) is inside $([ "$n" = 0 ] && echo "the main checkout" || echo "slot $n's worktree")"; return 1 ;; esac
    done
  fi
  return 0
}

# new_tree: creates a fresh folder for a tree and sets NEW_TREE to its real path.
new_tree() {
  local d why
  why="$(tmp_base_ok "$TMP_BASE")" || die "$why; set TMPDIR to the session's scratch folder. No folder was made."
  d="$(realpath "$(mktemp -d "$TMP_BASE/${DIR_PREFIX}XXXXXX")")"
  OWN_DIRS+=("$d")
  why="$(dir_shape_ok "$d")" || die "the new folder fails the folder test: $why"
  NEW_TREE="$d"
}

# The folder copies are made and looked for in is checked before anything else runs (every mode but --self-test).
if [ "$mode" != self-test ]; then
  why="$(tmp_base_ok "$TMP_BASE")" || die "$why; set TMPDIR to the slot's scratch folder. Nothing was done."
fi

# worktree_list <repo>: NUL-separated paths of the tracked files plus the untracked files that are not ignored,
# minus tracked files deleted in the working tree.
worktree_list() {
  local repo="$1" f
  declare -A gone=()
  while IFS= read -r -d '' f; do gone["$f"]=1; done < <(git -C "$repo" ls-files -z --deleted)
  while IFS= read -r -d '' f; do
    if [ -z "${gone[$f]:-}" ]; then printf '%s\0' "$f"; fi
  done < <(git -C "$repo" ls-files -z --cached --others --exclude-standard | sort -zu)
}

export_commit() { git -C "$ROOT" archive "$1" | tar -x -C "$2"; }
export_worktree() { worktree_list "$ROOT" | tar -C "$ROOT" --null --no-recursion -T - -cf - | tar -x -C "$1"; }

# set_copy_hosts <env file>: sets CUBEBI_ALLOWED_HOSTS to COPY_ALLOWED_HOSTS in a freshly generated .env (the key
# init-env.sh writes empty). Returns 1, changing nothing, unless the file has exactly one empty CUBEBI_ALLOWED_HOSTS=.
set_copy_hosts() {
  local f="$1"
  [ "$(grep -c '^CUBEBI_ALLOWED_HOSTS=' "$f")" = 1 ] && grep -qx 'CUBEBI_ALLOWED_HOSTS=' "$f" || return 1
  sed -i "s/^CUBEBI_ALLOWED_HOSTS=\$/CUBEBI_ALLOWED_HOSTS=$COPY_ALLOWED_HOSTS/" "$f"
}

# prepare_tree <tree> <new | path of an .env to carry over>: rename, guards, secrets (and, for a new .env, the two
# made-up host names). Dies (before anything is started) if a guard fails.
prepare_tree() {
  local tree="$1" envsrc="$2" why
  rename_tree "$tree"
  why="$(check_text "$tree/docker-compose.yml")" || die "Rename failed in $tree: $why. Nothing was started."
  if [ -e "$tree/.env" ] || [ -L "$tree/.env" ]; then
    die "$tree holds a .env from its source; a .env never enters the copy. Nothing was started."
  fi
  if [ "$envsrc" = new ]; then
    (cd "$tree" && SEED_ANCHOR_DATE="$ANCHOR" ./scripts/init-env.sh)
    set_copy_hosts "$tree/.env" || die "$tree/.env has no empty CUBEBI_ALLOWED_HOSTS= line to fill. Nothing was started."
    echo "Wrote the made-up host names $COPY_ALLOWED_HOSTS into CUBEBI_ALLOWED_HOSTS of $tree/.env."
  else
    (umask 077 && cp -- "$envsrc" "$tree/.env")
    echo "Carried the first tree's .env into $tree."
    # Rule 5 of the 1.2 plan: the keys the target tree adds reach the carried .env through the target's own
    # init-env.sh --add-missing, the command the orchestrator runs on the live .env before such a deploy.
    if grep -q -- '--add-missing' "$tree/scripts/init-env.sh" 2>/dev/null; then
      (cd "$tree" && ./scripts/init-env.sh --add-missing) || die "init-env.sh --add-missing failed in $tree. Nothing was started."
    fi
  fi
  why="$(check_resolved "$tree")" || die "Rename failed in $tree (resolved configuration): $why. Nothing was started."
  GUARDED+=("$tree")
}

# ---------------------------------------------------------------------------------------------------------------
# The copy in Docker

# copy_resources: every Docker object of the copy, as "kind name" lines: by Compose project label or by name prefix.
copy_resources() {
  {
    docker ps -a --format 'container {{.Names}} {{.Label "com.docker.compose.project"}}'
    docker volume ls --format 'volume {{.Name}} {{.Label "com.docker.compose.project"}}'
    docker network ls --format 'network {{.Name}} {{.Label "com.docker.compose.project"}}'
    docker images --format 'image {{.Repository}}:{{.Tag}} -'
  } | filter_copy_resources
}
# filter_copy_resources: of "kind name project" lines on stdin, the copy's own: Compose project label exactly $PROJECT,
# or a name starting with "$PROJECT-" (so cubebi-rb never takes cubebi-rb1-…, nor cubebi-rb1 cubebi-rb2-…).
filter_copy_resources() { awk -v p="$PROJECT" '$3 == p || index($2, p "-") == 1 { print $1, $2 }' | LC_ALL=C sort -u; }
# copy_dirs: the folders the copy's containers were started from (Compose's working_dir label).
copy_dirs() {
  docker ps -a --filter "label=com.docker.compose.project=$PROJECT" \
    --format '{{.Label "com.docker.compose.project.working_dir"}}' | grep -v '^$' | LC_ALL=C sort -u || true
}
# stray_dirs: folders under TMP_BASE, other than this run's own, that match the pattern and hold a renamed compose
# file: the folders of an earlier copy.
stray_dirs() {
  local d r t mine
  for d in "$TMP_BASE/$DIR_PREFIX"*; do
    [ -d "$d" ] || continue
    { dir_shape_ok "$d" >/dev/null && check_text "$d/docker-compose.yml" >/dev/null; } || continue
    r="$(realpath -e -- "$d")"; mine=0
    for t in "${OWN_DIRS[@]}"; do if [ "$t" = "$r" ]; then mine=1; fi; done
    [ "$mine" = 1 ] || printf '%s\n' "$r"
  done
  return 0
}

# remove_dir <dir> <own | found>: deletes a folder of the copy. Every folder must pass the folder test; a folder this
# run did not create must also hold a renamed compose file. Prints why and returns 1 otherwise.
remove_dir() {
  local d="$1" why t own=0
  why="$(dir_shape_ok "$d")" || { echo "Not deleting $d: $why" >&2; return 1; }
  if [ "$2" = own ]; then for t in "${OWN_DIRS[@]}"; do if [ "$t" = "$d" ]; then own=1; fi; done; fi
  if [ "$own" = 0 ]; then
    why="$(check_text "$d/docker-compose.yml")" || { echo "Not deleting $d: $why" >&2; return 1; }
  fi
  rm -rf -- "$(realpath -e -- "$d")"
}

DOWN_FAILED=()  # folders whose `docker compose down` failed while parts of the copy remain
# remove_tree_dir <dir> <own | found>: remove_dir, except that a folder whose `down` failed is kept, so that
# `--remove` can run Compose from it again.
remove_tree_dir() {
  local t
  for t in "${DOWN_FAILED[@]}"; do
    if [ "$t" = "$1" ]; then echo "Keeping $1: docker compose down failed there, and --remove needs it." >&2; return 1; fi
  done
  remove_dir "$1" "$2"
}

# remove_copy: removes a copy left by an earlier run (containers, volumes, network, built image, folders), with the
# same guards as the cleanup. Prints what it did; returns 1 if anything of the copy is left.
remove_copy() {
  local res d why out rc fallback="" dirs=() strays=() found=() gone=()
  res="$(copy_resources)"
  mapfile -t strays < <(stray_dirs)
  if [ -z "$res" ] && [ "${#strays[@]}" -eq 0 ]; then
    echo "No rehearsal copy found (no $PROJECT-… container, volume, network or image, and no copy folder under $TMP_BASE): nothing removed."
    return 0
  fi
  if [ -n "$res" ]; then
    echo "Removing the rehearsal copy: $(printf '%s\n' "$res" | paste -sd, - | sed 's/,/, /g')"
    mapfile -t found < <(copy_dirs)
    for d in "${found[@]}"; do
      # A folder that no longer exists (nothing at that path, not even a link) is handled by the fresh export
      # below; anything that exists must pass every guard.
      if [ ! -e "$d" ] && [ ! -L "$d" ]; then gone+=("$d"); continue; fi
      if ! why="$(dir_shape_ok "$d")" || ! why="$(check_text "$d/docker-compose.yml")" || ! why="$(check_resolved "$d")"; then
        echo "rehearse-rebuild: the copy was started from $d, which fails the guards ($why). Nothing removed." >&2
        return 1
      fi
      GUARDED+=("$d"); dirs+=("$d")
    done
    if [ "${#dirs[@]}" -eq 0 ] || [ "${#gone[@]}" -gt 0 ]; then
      # Volumes, a network or an image without containers, or containers whose folder is gone: a fresh export of
      # HEAD declares the same names, and Compose finds the containers by the project label.
      if [ "${#gone[@]}" -gt 0 ]; then
        echo "The folder the copy was started from no longer exists: $(printf '%s ' "${gone[@]}")"
      else
        echo "No container of the copy names its folder."
      fi
      new_tree; fallback="$NEW_TREE"
      echo "Using a fresh renamed export of HEAD to remove the copy."
      export_commit HEAD "$fallback"
      prepare_tree "$fallback" new >/dev/null
      dirs+=("$fallback")
    fi
    for d in "${dirs[@]}"; do
      rc=0; out="$(compose "$d" down -v --rmi local --remove-orphans 2>&1)" || rc=$?
      if [ "$rc" -ne 0 ]; then
        echo "docker compose down for $d failed (exit $rc):" >&2; printf '%s\n' "$out" | tail -n 15 >&2
        DOWN_FAILED+=("$d")
      fi
    done
    remove_refusal_tags
    # A failed `down` matters only while parts of the copy remain.
    if [ -z "$(copy_resources)" ]; then DOWN_FAILED=(); fi
  fi
  for d in "${dirs[@]}" "${strays[@]}"; do
    [ -e "$d" ] || continue
    if [ "$d" = "$fallback" ]; then remove_tree_dir "$d" own || true; else remove_tree_dir "$d" found || true; fi
  done
  res="$(copy_resources)"
  if [ -n "$res" ]; then
    echo "rehearse-rebuild: could not remove all of the copy; left: $(printf '%s\n' "$res" | paste -sd' ' -)" >&2
    return 1
  fi
  echo "The rehearsal copy is removed."
}

# start_tree <tree> [extra up options]: builds and starts the tree, failing on Compose's exit status, then checks the
# one-shot migrate container (check_one_shot) when the tree has one.
STARTED=0
start_tree() {
  local tree="$1" st t0 why; shift
  STARTED=1
  t0="$(date -u +%Y-%m-%dT%H:%M:%S.%NZ)"
  set +e
  compose "$tree" up -d --build --wait --wait-timeout 600 "$@" 2>&1 | tee "$tree/.rehearsal-up.log" |
    grep --line-buffered -E "Built|Started|Recreated|Healthy|Exited|Removed|rror"
  st=("${PIPESTATUS[@]}")
  set -e
  if [ "${st[0]}" -ne 0 ]; then
    echo "docker compose up failed (exit ${st[0]}). Its last lines:" >&2
    tail -n 25 "$tree/.rehearsal-up.log" >&2
    die "the copy did not start."
  fi
  why="$(check_one_shot "$t0")" || { printf '%s\n' "$why" >&2; die "the migrations of the copy did not run as required."; }
  [ -z "$why" ] || printf '%s\n' "$why"
  why="$(check_keycloak_one_shots)" || { printf '%s\n' "$why" >&2; die "a one-shot container of Keycloak did not exit with code 0."; }
  [ -z "$why" ] || printf '%s\n' "$why"
}

# check_keycloak_one_shots: the one-shot $PROJECT-db-setup and $PROJECT-realm (ADR 0022), when the copy has them (an
# older commit has neither; a copy with only one of them fails). Each must have exited with code 0.
check_keycloak_one_shots() {
  local c state found=0 out=""
  for c in "$PROJECT-db-setup" "$PROJECT-realm"; do
    state="$(docker inspect -f '{{.State.Status}} {{.State.ExitCode}}' "$c" 2>/dev/null)" || state=missing
    [ "$state" = missing ] || found=$((found + 1))
    out="$out $c: $state;"
  done
  if [ "$found" -eq 0 ]; then echo "No $PROJECT-db-setup or $PROJECT-realm container (this tree has no Keycloak)."; return 0; fi
  echo "Keycloak's one-shot containers:$out"
  case "$out" in *"db-setup: exited 0;"*"realm: exited 0;") return 0 ;; esac
  for c in "$PROJECT-db-setup" "$PROJECT-realm"; do docker logs --tail 15 "$c" 2>&1 | sed "s/^/  $c | /"; done
  return 1
}

# check_one_shot <time the up began>: the one-shot container $PROJECT-migrate (the migrations of bi_app), when the
# copy has one (an older commit has none). It must have exited with code 0, and if $PROJECT-platform was started
# during this up, it must have started after the migrations finished. Prints what it found; returns 1 otherwise.
check_one_shot() {
  local m="$PROJECT-migrate" p="$PROJECT-platform" state times
  state="$(docker inspect -f '{{.State.Status}} {{.State.ExitCode}}' "$m" 2>/dev/null)" || {
    echo "No $m container (this tree has no migrate service)."; return 0; }
  if [ "$state" != "exited 0" ]; then
    echo "$m is '$state', expected 'exited 0'. Its last lines:"; docker logs --tail 15 "$m" 2>&1; return 1
  fi
  times="$(docker inspect -f '{{.State.FinishedAt}}' "$m") $(docker inspect -f '{{.State.StartedAt}}' "$p" 2>/dev/null)"
  python3 -I - "$1" $times <<'PY'
import re, sys
from datetime import datetime
def t(s):  # RFC 3339 with up to nine fractional digits, in UTC
    m = re.fullmatch(r"(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d)(?:\.(\d+))?Z", s)
    if not m:
        raise SystemExit("unreadable time %r" % s)
    return datetime.fromisoformat(m.group(1)).timestamp() + float("0." + (m.group(2) or "0"))
if len(sys.argv) != 4:
    print("the start time of the platform container could not be read"); sys.exit(1)
began, done, platform = (t(x) for x in sys.argv[1:])
if platform < began:
    print("migrate exited 0 (finished %s); the platform container kept running from before this start." % sys.argv[2])
elif platform >= done:
    print("migrate exited 0 (finished %s); the platform started after it (%s)." % (sys.argv[2], sys.argv[3]))
else:
    print("the platform started at %s, before the migrations finished at %s" % (sys.argv[3], sys.argv[2])); sys.exit(1)
PY
}

# content_hash: SHA-256 of the copy's saved content (rule 5 of the 1.1 plan): the ordered rows of charts,
# dashboards and dashboard_items, read through docker exec. Only the hash is printed; exit 2 if the content is empty.
content_hash() {
  local out n
  out="$(docker exec "$PROJECT-db" psql -X -U cubebi_admin -d bi_app -v ON_ERROR_STOP=1 -At \
    -c "select (select count(*) from charts) + (select count(*) from dashboards) + (select count(*) from dashboard_items)" \
    -c "select coalesce(json_agg(t order by t.id), '[]') from charts t" \
    -c "select coalesce(json_agg(t order by t.id), '[]') from dashboards t" \
    -c "select coalesce(json_agg(t order by t.id), '[]') from dashboard_items t" 2>/dev/null)" || return 1
  n="${out%%$'\n'*}"
  { [[ "$n" =~ ^[0-9]+$ ]] && [ "$n" -gt 0 ]; } || return 2
  printf '%s' "${out#*$'\n'}" | sha256sum | cut -c1-64
}

# container_ids: "name id config-hash image working-dir" for every container of the copy, sorted by name (docker inspect
# -f of the Compose labels only; nothing else of a container is read).
container_ids() {
  local c
  for c in $(docker ps -a --filter "label=com.docker.compose.project=$PROJECT" --format '{{.Names}}' | LC_ALL=C sort); do
    docker inspect -f '{{.Name}} {{.Id}} {{index .Config.Labels "com.docker.compose.config-hash"}} {{index .Config.Labels "com.docker.compose.image"}} {{index .Config.Labels "com.docker.compose.project.working_dir"}}' "$c" 2>/dev/null |
      sed 's|^/||'
  done
}
# recreation_report <before> <after> [containers that must be kept]: which containers an `up` recreated, created or
# removed, and for each recreated one what changed among its Compose configuration hash, its image and the folder it
# was started from (Compose recreates a container when its configuration hash or its image differs). Returns 1 when a
# container that must be kept (default $PROJECT-cubestore, whose volume holds the pre-aggregations) was recreated. On
# the live stack neither cubebi-db nor cubebi-cubestore may be; on a copy $PROJECT-db is recreated by the upgrade of
# every --upgrade-from, because its db/init bind mount names the target tree's folder, so it is checked only in the
# redeploy step.
recreation_report() {
  local before="$1" after="$2" keep="${3:-$PROJECT-cubestore}" name id hash img dir b_id b_hash b_img b_dir why rc=0 k
  local recreated=() created=() kept=()
  while read -r name id hash img dir; do
    [ -n "$name" ] || continue
    read -r _ b_id b_hash b_img b_dir < <(printf '%s\n' "$before" | grep -E "^$name " || true)
    if [ -z "${b_id:-}" ]; then created+=("$name"); continue; fi
    if [ "$b_id" = "$id" ]; then kept+=("$name"); b_id=""; continue; fi
    why=()
    [ "$b_hash" = "$hash" ] || why+=("configuration hash")
    [ "$b_img" = "$img" ] || why+=("image ${b_img#sha256:} -> ${img#sha256:}")
    [ "$b_dir" = "$dir" ] || why+=("started from the target's folder")
    recreated+=("$name (${why[*]:-no label differs})")
    b_id=""
  done <<<"$after"
  echo "Containers the upgrade recreated: ${#recreated[@]}"
  local x; for x in "${recreated[@]}"; do echo "  - $x"; done
  echo "Created: ${created[*]:-none}. Kept (same container): ${kept[*]:-none}."
  echo "Removed: $(printf '%s\n' "$before" | while read -r name _; do [ -z "$name" ] || printf '%s\n' "$after" | grep -qE "^$name " || printf '%s ' "$name"; done)"
  for k in $keep; do
    case " ${recreated[*]} " in *" $k ("*) echo "rehearse-rebuild: $k was recreated; it must be kept." >&2; rc=1 ;; esac
  done
  return "$rc"
}

COPY_VARS="CUBEBI_PREFIX=$PROJECT CUBEBI_URL=$P_URL CUBE_URL=$P_CUBE CUBEBI_SUBNET=$COPY_SUBNET CUBEBI_ADMIN_URL=$P_ADMIN"

cleanup() {
  local rc=$? t d i in_use keep_dir="" vars
  trap - EXIT
  if [ "$STARTED" = 1 ] && [ "$KEEP" = 1 ]; then
    in_use="$(copy_dirs)"
    for d in "${OWN_DIRS[@]}"; do
      if [ -e "$d" ] && ! printf '%s\n' "$in_use" | grep -qxF -- "$d"; then remove_dir "$d" own || true; fi
    done
    # The hint names the last folder this run made that the copy uses: the target tree after --upgrade-from (its
    # cubestore container keeps the first tree's folder), the only tree otherwise.
    for ((i = ${#OWN_DIRS[@]} - 1; i >= 0; i--)); do
      if printf '%s\n' "$in_use" | grep -qxF -- "${OWN_DIRS[$i]}"; then keep_dir="${OWN_DIRS[$i]}"; break; fi
    done
    echo
    echo "KEEP=1: the copy is left running. Folder(s) in use: $(printf '%s\n' "$in_use" | paste -sd' ' -)"
    if [ -n "$keep_dir" ]; then
      vars="$COPY_VARS CUBEBI_ENV_FILE=$keep_dir/.env"
      echo "Point verify.sh at it with these six variables (CUBEBI_ENV_FILE names the copy's own .env, so no live"
      echo "secret is sent to the copy), with CUBEBI_SLOT=$SLOT (slot $SLOT, plan 1.1 package 8):"
      echo "  $vars"
      echo "for example from this slot's checkout ($ROOT):"
      echo "  CUBEBI_SLOT=$SLOT $vars ./scripts/verify.sh"
      echo "or with the copy's own verify.sh (the target tree's after --upgrade-from):"
      echo "  (cd $keep_dir && CUBEBI_SLOT=$SLOT $vars ./scripts/verify.sh)"
    else
      echo "No folder this run made is in use by the copy, so no env file can be named for verify.sh."
    fi
    echo "Run the API tests against it (they create and delete apitest- objects on the copy only):"
    echo "  CUBEBI_SLOT=$SLOT CUBEBI_URL=$P_URL ./scripts/test-api.sh"
    echo "Run the browser checks against it (the same objects rule; TMPDIR as now; screenshots in a new folder there):"
    echo "  CUBEBI_SLOT=$SLOT ./scripts/test-ui.sh"
    if [ -n "$keep_dir" ] && [ -f "$keep_dir/scripts/test-restore-runbook.sh" ]; then
      echo "Run the restore runbook test against it (from the copy's folder; it stops and starts the copy's platform):"
      echo "  (cd $keep_dir && CUBEBI_SLOT=$SLOT CUBEBI_URL=$P_URL ./scripts/test-restore-runbook.sh)"
    fi
    echo "Remove it with: CUBEBI_SLOT=$SLOT ./scripts/rehearse-rebuild.sh --remove   (a new run also replaces it; TMPDIR as now)"
    exit "$rc"
  fi
  if [ "$STARTED" = 1 ]; then
    echo "Removing the rehearsal copy..."
    for ((i = ${#GUARDED[@]} - 1; i >= 0; i--)); do
      t="${GUARDED[$i]}"
      if [ -e "$t" ]; then compose "$t" down -v --rmi local --remove-orphans >/dev/null 2>&1 || DOWN_FAILED+=("$t"); fi
    done
    remove_refusal_tags
    # A failed `down` matters only while parts of the copy remain; then its folder is kept for --remove.
    if [ -z "$(copy_resources)" ]; then DOWN_FAILED=(); fi
  fi
  for d in "${OWN_DIRS[@]}"; do
    [ -e "$d" ] || continue
    remove_tree_dir "$d" own || true
  done
  if [ "$STARTED" = 1 ] && [ -n "$(copy_resources)" ]; then
    echo "rehearse-rebuild: parts of the copy are left: $(copy_resources | paste -sd' ' -). Run ./scripts/rehearse-rebuild.sh --remove." >&2
    [ "$rc" -ne 0 ] || rc=1
  fi
  exit "$rc"
}

check_ports() {
  local port
  for port in $COPY_PORTS; do
    if ss -tlnH 2>/dev/null | grep -q ":$port "; then die "port $port is in use; cannot rehearse."; fi
  done
}

resolve_commit() { git -C "$ROOT" rev-parse --verify -q "$1^{commit}" || die "not a commit: $1"; }

verify_tree() { # verify_tree <tree>: the tree's own verify.sh against the copy (CUBEBI_EXPECT_HOSTS=1: the list
  local expect=0  # of made-up host names must reach the proxy; an older tree's verify.sh ignores the variable)
  [ "$ANCHOR" = "2026-12-02" ] && expect=1
  (cd "$1" && env CUBEBI_SLOT="$SLOT" CUBEBI_PREFIX="$PROJECT" CUBEBI_URL="$P_URL" CUBE_URL="$P_CUBE" \
    CUBEBI_ADMIN_URL="$P_ADMIN" \
    CUBEBI_SUBNET="$COPY_SUBNET" CUBEBI_ENV_FILE="$1/.env" CUBEBI_EXPECT_REFERENCE="$expect" CUBEBI_EXPECT_HOSTS=1 \
    CUBEBI_EXPECT_TREE=1 ./scripts/verify.sh)
}

# deploy_only <tree> <CUBEBI_EXPECT_TREE>: the tree's verify.sh --deploy-only (the five deployed-configuration checks)
# against the copy, its output without colours; returns its exit status.
deploy_only() {
  (cd "$1" && env CUBEBI_SLOT="$SLOT" CUBEBI_PREFIX="$PROJECT" CUBEBI_URL="$P_URL" CUBE_URL="$P_CUBE" \
    CUBEBI_ADMIN_URL="$P_ADMIN" \
    CUBEBI_SUBNET="$COPY_SUBNET" CUBEBI_ENV_FILE="$1/.env" CUBEBI_EXPECT_TREE="$2" ./scripts/verify.sh --deploy-only) 2>&1 |
    sed 's/\x1b\[[0-9;]*m//g'
  return "${PIPESTATUS[0]}"
}

# The two extra names the refusal cases give the copy's Cube image for a moment: :deployed holds the image the
# containers run while :local names a rebuilt one, and :refusal the rebuilt one while the first is named :local again.
# remove_refusal_tags removes them if a run stopped half-way (the cleanup and --remove call it after `down`).
REFUSAL_TAGS="$PROJECT-cube:deployed $PROJECT-cube:refusal"
remove_refusal_tags() {
  local t
  for t in $REFUSAL_TAGS; do
    if docker image inspect "$t" >/dev/null 2>&1; then docker image rm "$t" >/dev/null 2>&1 || true; fi
  done
}

# refusal_cases <tree>: the refusal cases of verify.sh's deployed-configuration checks (task 1.2.5), on the running
# copy, never by hand: (1) a change to the tree's cube.js, a new model file and a removed one do not reach the running
# Cube, and the tree check reports all three (a failure with CUBEBI_EXPECT_TREE=1, information lines without it);
# (2) Cube's image rebuilt from that tree but not deployed fails the image-id check for both Cube containers. Then the
# first image gets its name back, the extra names are removed, the tree is put back and all five checks pass again.
# Nothing is recreated. Skipped for an older tree without these checks.
refusal_cases() {
  local t="$1" out rc failures=0 victim extra="model/views/rehearsal_refusal_case.yml" save old new
  r_expect() { if [ "$2" = "$3" ]; then echo "  PASS  $1"; else echo "  FAIL  $1 (wanted $2, got $3)"; failures=$((failures + 1)); fi; }
  has() { case "$out" in *"$1"*) echo yes ;; *) echo no ;; esac; }
  passes() { printf '%s\n' "$out" | grep -c '^  PASS' || true; }
  if [ ! -f "$t/cube/Dockerfile" ] || ! grep -q -- '--deploy-only' "$t/scripts/verify.sh"; then
    echo "This tree has no deployed-configuration checks (an older commit); the refusal cases are skipped."
    return 0
  fi
  victim="$(cd "$t/cube" && find model -type f -name '*.yml' | LC_ALL=C sort | head -n 1)"
  [ -n "$victim" ] && [ ! -e "$t/cube/$extra" ] || { echo "rehearse-rebuild: no model file to move, or $extra exists" >&2; return 1; }
  save="$t/.rehearsal-refusal"   # in the copy's folder, outside cube/, so never in an image
  mkdir "$save"
  cp -p "$t/cube/cube.js" "$save/cube.js"; mv "$t/cube/$victim" "$save/victim"
  printf '// rehearsal refusal case: a change that was not deployed\n' >>"$t/cube/cube.js"
  printf '# rehearsal refusal case: a model file the running Cube does not have\n' >"$t/cube/$extra"

  echo "-- The copy's tree changed (cube.js changed, $extra added, $victim removed), nothing deployed"
  rc=0; out="$(deploy_only "$t" 1)" || rc=$?; printf '%s\n' "$out" | sed 's/^/    /'
  r_expect "with CUBEBI_EXPECT_TREE=1, verify.sh --deploy-only fails" 1 "$rc"
  r_expect "  ... the tree check fails for both Cube containers" 2 \
    "$(printf '%s\n' "$out" | grep -c '^  FAIL  .* runs cube.js and the model files of this tree' || true)"
  r_expect "  ... naming the changed cube.js" yes "$(has 'cube.js differs (SHA-256)')"
  r_expect "  ... the new model file the running Cube lacks" yes "$(has "$extra is missing from the container")"
  r_expect "  ... and the model file the tree lost" yes "$(has "$victim is in the container but not in the tree")"
  r_expect "  ... while the mount, image-name and image-id checks pass" 3 "$(passes)"
  rc=0; out="$(deploy_only "$t" 0)" || rc=$?; printf '%s\n' "$out" | sed 's/^/    /'
  r_expect "without CUBEBI_EXPECT_TREE it passes, with an information line for each Cube container" "0 2" \
    "$rc $(printf '%s\n' "$out" | grep -c "does not run this tree's cube.js and model" || true)"

  echo "-- Cube's image rebuilt from the changed tree, not deployed"
  docker tag "$PROJECT-cube:local" "$PROJECT-cube:deployed"
  rc=0; out="$(compose "$t" build cube 2>&1)" || rc=$?
  [ "$rc" -eq 0 ] || { printf '%s\n' "$out" | tail -n 15 >&2; echo "rehearse-rebuild: the build of $PROJECT-cube failed" >&2; }
  old="$(docker image inspect -f '{{.Id}}' "$PROJECT-cube:deployed")"; new="$(docker image inspect -f '{{.Id}}' "$PROJECT-cube:local")"
  r_expect "the build gave $PROJECT-cube:local a new image id" yes "$([ "$rc" -eq 0 ] && [ "$old" != "$new" ] && echo yes || echo no)"
  docker tag "$PROJECT-cube:local" "$PROJECT-cube:refusal"
  rc=0; out="$(deploy_only "$t" 1)" || rc=$?; printf '%s\n' "$out" | sed 's/^/    /'
  r_expect "verify.sh --deploy-only fails" 1 "$rc"
  r_expect "  ... the image-id check names $PROJECT-cube and $PROJECT-cube-refresh" "yes yes" \
    "$(has "$PROJECT-cube runs ") $(has "$PROJECT-cube-refresh runs ")"

  echo "-- Put back: the deployed image named $PROJECT-cube:local again, the rebuilt one removed, the tree restored"
  docker tag "$PROJECT-cube:deployed" "$PROJECT-cube:local"
  remove_refusal_tags
  mv "$save/cube.js" "$t/cube/cube.js"; mv "$save/victim" "$t/cube/$victim"; rm -f -- "$t/cube/$extra"; rmdir "$save"
  rc=0; out="$(deploy_only "$t" 1)" || rc=$?; printf '%s\n' "$out" | sed 's/^/    /'
  r_expect "all five deployed-configuration checks pass again" "0 5" "$rc $(passes)"
  r_expect "no extra name of the image is left" "" "$(for x in $REFUSAL_TAGS; do docker image inspect "$x" >/dev/null 2>&1 && echo "$x"; done)"
  echo "Refusal cases: $failures failed."
  [ "$failures" -eq 0 ]
}

api_test_tree() { # api_test_tree <tree>: the tree's own test-api.sh against the copy, if the tree has one
  if [ ! -f "$1/scripts/test-api.sh" ]; then
    echo "This tree has no scripts/test-api.sh (an older commit); the API tests are skipped."
    return 0
  fi
  (cd "$1" && env -u CUBEBI_TESTS_ALLOW_LIVE -u CUBEBI_TESTS_DIR CUBEBI_SLOT="$SLOT" CUBEBI_PREFIX="$PROJECT" \
    CUBEBI_URL="$P_URL" ./scripts/test-api.sh)
}

ui_test_tree() { # ui_test_tree <tree>: the tree's own test-ui.sh, whole, against the copy, if the tree has one (plan 1.1
  # package 9). TMPDIR is handed over, because slot 0 may rehearse a commit without one; the screenshots lie in the tree.
  if [ ! -f "$1/scripts/test-ui.sh" ]; then
    echo "This tree has no scripts/test-ui.sh (an older commit); the browser checks are skipped."
    return 0
  fi
  (cd "$1" && env -u CUBEBI_UI_TESTS_DIR CUBEBI_SLOT="$SLOT" CUBEBI_PREFIX="$PROJECT" CUBEBI_URL="$P_URL" \
    TMPDIR="$TMP_BASE" ./scripts/test-ui.sh --shots "$1/.rehearsal-ui")
}

seed_users_tree() { # seed_users_tree <tree>: the tree's own scripts/seed-users.sh on the copy, if it has one: the demo
  # users without the forced password change (--unforced, allowed for a copy's prefix, never cubebi), the
  # copy's own .env; then a second run, which must create nothing (package 4 of the 1.2 plan).
  local out rc=0
  if [ ! -f "$1/scripts/seed-users.sh" ]; then
    echo "This tree has no scripts/seed-users.sh (an older commit); the demo users are not seeded."
    return 0
  fi
  (cd "$1" && env CUBEBI_SLOT="$SLOT" CUBEBI_PREFIX="$PROJECT" CUBEBI_ENV_FILE="$1/.env" ./scripts/seed-users.sh --unforced) || return 1
  out="$(cd "$1" && env CUBEBI_SLOT="$SLOT" CUBEBI_PREFIX="$PROJECT" CUBEBI_ENV_FILE="$1/.env" ./scripts/seed-users.sh --unforced)" || rc=$?
  printf '%s\n' "$out"
  [ "$rc" -eq 0 ] || return 1
  case "$out" in
    *"created now: 0;"*) echo "The second run of the seed created nothing." ;;
    *) echo "The second run of the seed created users: it is not idempotent." >&2; return 1 ;;
  esac
}

restore_test_tree() { # restore_test_tree <tree>: the tree's own test-restore-runbook.sh against the copy, if it has one
  if [ ! -f "$1/scripts/test-restore-runbook.sh" ]; then
    echo "This tree has no scripts/test-restore-runbook.sh (an older commit); the restore runbook test is skipped."
    return 0
  fi
  (cd "$1" && env -u CUBEBI_TESTS_ALLOW_LIVE CUBEBI_SLOT="$SLOT" CUBEBI_PREFIX="$PROJECT" CUBEBI_URL="$P_URL" \
    ./scripts/test-restore-runbook.sh)
}

# ---------------------------------------------------------------------------------------------------------------
# Self-test: the folder test, the textual guards and the file list, on made-up folders and a throwaway repository.
# It runs no Docker command and never calls the script itself.
self_test() {
  unset GIT_DIR GIT_INDEX_FILE GIT_WORK_TREE GIT_OBJECT_DIRECTORY GIT_ALTERNATE_OBJECT_DIRECTORIES GIT_COMMON_DIR
  local passes=0 failures=0 rc out
  tmp="$(realpath "$(mktemp -d "$TMP_BASE/cubebi-rehearsal-selftest.XXXXXX")")"
  # The cases below are written for slot 0's names; the slot cases at the end switch to slots 1 and 2 (functions only).
  slot_names 0
  trap 'rm -rf -- "$tmp"' EXIT
  expect() { if [ "$2" = "$3" ]; then printf '  PASS  %s\n' "$1"; passes=$((passes + 1));
             else printf '  FAIL  %s (wanted %s, got %s)\n' "$1" "$2" "$3"; failures=$((failures + 1)); fi; }
  run() { if out="$("$@" 2>&1)"; then rc=0; else rc=1; fi; }

  echo "Textual guards"
  cp "$ROOT/docker-compose.yml" "$tmp/real.yml"
  run check_text "$tmp/real.yml"; expect "the real compose file is refused" 1 "$rc"
  mkdir "$tmp/t"; cp "$ROOT/docker-compose.yml" "$tmp/t/docker-compose.yml"; rename_tree "$tmp/t"
  run check_text "$tmp/t/docker-compose.yml"; expect "the renamed compose file passes" 0 "$rc"
  sed 's/^name: cubebi-rb$/name: "cubebi"/' "$tmp/t/docker-compose.yml" >"$tmp/quoted.yml"
  run check_text "$tmp/quoted.yml"; expect "a project name the rename missed (quoted) is refused" 1 "$rc"
  { cat "$tmp/t/docker-compose.yml"; printf 'name: cubebi\n'; } >"$tmp/second.yml"
  run check_text "$tmp/second.yml"; expect "a second, real project name is refused" 1 "$rc"
  { cat "$tmp/t/docker-compose.yml"; printf '  extra:\n    name: cubebi-pgdata\n'; } >"$tmp/vol.yml"
  run check_text "$tmp/vol.yml"; expect "a real volume name left in the file is refused" 1 "$rc"
  sed 's/10\.246\.11\./10.246.10./' "$tmp/t/docker-compose.yml" >"$tmp/subnet.yml"
  run check_text "$tmp/subnet.yml"; expect "the real subnet left in the file is refused" 1 "$rc"
  sed 's/127\.0\.0\.1:18550/127.0.0.1:18450/' "$tmp/t/docker-compose.yml" >"$tmp/port.yml"
  run check_text "$tmp/port.yml"; expect "a real port left in the file is refused" 1 "$rc"
  run check_text "$tmp/missing.yml"; expect "a missing compose file is refused" 1 "$rc"
  grep -q '^  migrate:$' "$tmp/t/docker-compose.yml" && rc=0 || rc=1
  expect "the compose file has the one-shot migrate service" 0 "$rc"
  awk '/^  migrate:$/ { m = 1 } /^  platform:$/ { m = 0 } m && /image: cubebi-rb-platform:local/ { sub(/cubebi-rb-platform/, "cubebi-platform") } { print }' \
    "$tmp/t/docker-compose.yml" >"$tmp/oneshot.yml"
  grep -q 'image: cubebi-platform:local' "$tmp/oneshot.yml" && rc=0 || rc=1
  expect "  ... (made-up file: the migrate service given the live image)" 0 "$rc"
  run check_text "$tmp/oneshot.yml"; expect "the live platform image left on the one-shot service is refused" 1 "$rc"
  # The published address is the proxy's, renamed to the copy's port; the platform publishes nothing.
  out="$(awk '/^  [a-z-]+:$/ { svc = $1 } /^ +- "127\.0\.0\.1:1855[0-9]:/ { print svc, $2 }' "$tmp/t/docker-compose.yml" | paste -sd' ' -)"
  expect "the copy's 18550 is published by the proxy, and the platform publishes no port" \
    'proxy: "127.0.0.1:18550:8080"' "$(printf '%s\n' "$out" | grep -oE 'proxy: "127\.0\.0\.1:18550:8080"' || true)"
  expect "  ... (no port line under the platform service)" "" \
    "$(awk '/^  [a-z-]+:$/ { svc = $1 } svc == "platform:" && /^ +- "127\.0\.0\.1:/ { print }' "$tmp/t/docker-compose.yml")"
  expect "the copy's admin listener 18556 is published by the proxy, and Keycloak publishes no port" \
    'proxy: "127.0.0.1:18556:8081"|' \
    "$(printf '%s\n' "$out" | grep -oE 'proxy: "127\.0\.0\.1:18556:8081"' || true)|$(awk '/^  [a-z-]+:$/ { svc = $1 } svc == "keycloak:" && /^ +- "127\.0\.0\.1:/ { print }' "$tmp/t/docker-compose.yml")"
  expect "Keycloak's two public base URLs are renamed to the copy's ports" \
    "http://127.0.0.1:18550/auth|http://127.0.0.1:18556/auth" \
    "$(sed -n 's/^  \(public\|admin\): &keycloak-[a-z]*-url //p' "$tmp/t/docker-compose.yml" | paste -sd'|' -)"
  expect "the proxy's fixed address is moved to the copy's subnet" 1 "$(grep -c 'ipv4_address: 10\.246\.11\.250$' "$tmp/t/docker-compose.yml")"

  echo "Rule 3 of the 1.2 plan: 1845x addresses written as localhost, and environment values naming one"
  printf 'name: cubebi\nservices:\n  x:\n    container_name: cubebi-x\n    environment:\n      A: http://localhost:18450/auth\n      B: http://127.0.0.1:18456/auth/admin/\n' \
    >"$tmp/env.yml"
  run check_text "$tmp/env.yml"; expect "a compose file naming localhost:18450 is refused before the rename" 1 "$rc"
  mkdir "$tmp/e"; cp "$tmp/env.yml" "$tmp/e/docker-compose.yml"; rename_tree "$tmp/e"
  expect "the rename rewrites localhost:1845x and 127.0.0.1:1845x to 1855x" "http://localhost:18550/auth|http://127.0.0.1:18556/auth/admin/" \
    "$(sed -n 's/^      [AB]: //p' "$tmp/e/docker-compose.yml" | paste -sd'|' -)"
  run check_text "$tmp/e/docker-compose.yml"; expect "  ... and the renamed file passes" 0 "$rc"
  # resolved_json <environment as a JSON object>: a made-up resolved configuration that passes every other guard.
  resolved_json() {
    printf '{"name":"%s","services":{"keycloak":{"container_name":"%s-keycloak","environment":%s}},"networks":{"net":{"name":"%s-net","ipam":{"config":[{"subnet":"%s"}]}}}}' \
      "$PROJECT" "$PROJECT" "$1" "$PROJECT" "$COPY_SUBNET"
  }
  local value
  run resolved_problems "$tmp" < <(resolved_json '{"KC_URL":"http://localhost:18550/auth","N":null}')
  expect "a resolved configuration with the copy's own addresses passes" 0 "$rc"
  # The guard as a whole can fail (before package 0 of epic 1.2 a quote in its program meant it never did).
  run resolved_problems "$tmp" < <(printf '{"name":"cubebi","services":{"db":{"container_name":"cubebi-db"}}}')
  expect "a resolved configuration of the live project is refused" "1 yes" \
    "$rc $(case "$out" in *"project name 'cubebi'"*"container name 'cubebi-db'"*) echo yes ;; *) echo no ;; esac)"
  run resolved_problems "$tmp" < <(resolved_json '{}' | sed "s|\"environment\":{}|\"volumes\":[{\"type\":\"bind\",\"source\":\"$ROOT/cube\",\"target\":\"/cube/conf\"}]|")
  expect "a bind mount from outside the copy (the repository) is refused" "1 yes" \
    "$rc $(case "$out" in *"bind mount from outside the copy"*) echo yes ;; *) echo no ;; esac)"
  run resolved_problems "$tmp" < <(printf 'not json')
  expect "output that is not JSON is refused" 1 "$rc"
  for value in "http://localhost:18450/auth" "http://127.0.0.1:18456/auth/admin/" "http://[::1]:18451" \
    "postgres://u@db.example:18452/x" "localhost:18459"; do
    run resolved_problems "$tmp" < <(resolved_json "{\"KC_HOSTNAME\":\"$value\"}")
    expect "an environment value naming the live address $value is refused" 1 "$rc"
    expect "  ... the refusal names the service and the key" yes \
      "$(case "$out" in *"service keycloak: environment KC_HOSTNAME names a 1845x address"*) echo yes ;; *) echo no ;; esac)"
    expect "  ... and never the value" no "$(case "$out" in *"$value"*|*":184"*) echo yes ;; *) echo no ;; esac)"
  done
  for value in "a1845b018450c9f" "18450" "x-18450" "deadbeef18451845"; do
    run resolved_problems "$tmp" < <(resolved_json "{\"SECRET\":\"$value\"}")
    expect "a value that merely contains 1845 ($value) is not an address and passes" 0 "$rc"
  done
  run resolved_problems "$tmp" < <(printf '{"name":"%s","services":{"k":{"container_name":"%s-k","environment":["A=1","B=http://localhost:18450"]}}}' "$PROJECT" "$PROJECT")
  expect "the list form of environment is checked too" "1 yes" \
    "$rc $(case "$out" in *"environment B names"*) echo yes ;; *) echo no ;; esac)"

  echo "The made-up host names of a new copy's .env"
  printf 'A=1\nCUBEBI_ALLOWED_HOSTS=\nB=2\n' >"$tmp/hosts.env"
  run set_copy_hosts "$tmp/hosts.env"; expect "an empty CUBEBI_ALLOWED_HOSTS= is filled" 0 "$rc"
  expect "  ... with the two names, the other lines unchanged" "A=1|CUBEBI_ALLOWED_HOSTS=$COPY_ALLOWED_HOSTS|B=2" \
    "$(paste -sd'|' "$tmp/hosts.env")"
  printf 'CUBEBI_ALLOWED_HOSTS=bi.example.org\n' >"$tmp/hosts2.env"
  run set_copy_hosts "$tmp/hosts2.env"; expect "a list that is not empty is refused, unchanged" "1 CUBEBI_ALLOWED_HOSTS=bi.example.org" \
    "$rc $(cat "$tmp/hosts2.env")"
  printf 'A=1\n' >"$tmp/hosts3.env"
  run set_copy_hosts "$tmp/hosts3.env"; expect "a file without the key is refused" 1 "$rc"

  echo "Folder test and deletion"
  run dir_shape_ok "$ROOT"; expect "the repository is refused" 1 "$rc"
  run dir_shape_ok "$(dirname "$ROOT")"; expect "the repository's parent is refused" 1 "$rc"
  run dir_shape_ok /; expect "/ is refused" 1 "$rc"
  run dir_shape_ok "$tmp/${DIR_PREFIX}nothere"; expect "a folder that does not exist is refused" 1 "$rc"
  mkdir "$tmp/${DIR_PREFIX}short"; run dir_shape_ok "$tmp/${DIR_PREFIX}short"
  expect "a folder whose name does not match the pattern is refused" 1 "$rc"
  mkdir "$tmp/${DIR_PREFIX}Ab12Cd"; ln -s "$tmp/${DIR_PREFIX}Ab12Cd" "$tmp/${DIR_PREFIX}Link01"
  run dir_shape_ok "$tmp/${DIR_PREFIX}Link01"; expect "a symbolic link to a matching folder is refused" 1 "$rc"
  run dir_shape_ok "$tmp/${DIR_PREFIX}Ab12Cd"; expect "a matching folder passes the folder test" 0 "$rc"
  run remove_dir "$tmp/${DIR_PREFIX}Ab12Cd" found
  expect "a found matching folder without a compose file is not deleted" 1 "$rc"
  [ -d "$tmp/${DIR_PREFIX}Ab12Cd" ] && rc=0 || rc=1; expect "  ... and still exists" 0 "$rc"
  cp "$ROOT/docker-compose.yml" "$tmp/${DIR_PREFIX}Ab12Cd/docker-compose.yml"
  run remove_dir "$tmp/${DIR_PREFIX}Ab12Cd" found
  expect "a found matching folder with a compose file that was not renamed is not deleted" 1 "$rc"
  [ -d "$tmp/${DIR_PREFIX}Ab12Cd" ] && rc=0 || rc=1; expect "  ... and still exists" 0 "$rc"
  mkdir "$tmp/wrong-name"; cp "$tmp/t/docker-compose.yml" "$tmp/wrong-name/"
  run remove_dir "$tmp/wrong-name" found; expect "a folder with a renamed compose file but another name is not deleted" 1 "$rc"
  [ -d "$tmp/wrong-name" ] && rc=0 || rc=1; expect "  ... and still exists" 0 "$rc"
  run remove_dir "$ROOT" own; expect "the repository is never deleted, even as 'own'" 1 "$rc"
  run remove_dir "$tmp/${DIR_PREFIX}short" own; expect "'own' still needs the pattern" 1 "$rc"
  cp "$tmp/t/docker-compose.yml" "$tmp/${DIR_PREFIX}Ab12Cd/docker-compose.yml"
  run remove_dir "$tmp/${DIR_PREFIX}Ab12Cd" found
  expect "a found matching folder with a renamed compose file is deleted" 0 "$rc"
  [ -e "$tmp/${DIR_PREFIX}Ab12Cd" ] && rc=1 || rc=0; expect "  ... and is gone" 0 "$rc"
  [ -d "$tmp/t" ] && [ -e "$ROOT/.git" ] && rc=0 || rc=1; expect "nothing else was deleted" 0 "$rc"

  echo "A failed docker compose down, and where folders are made"
  mkdir "$tmp/${DIR_PREFIX}Df12Gh"; cp "$tmp/t/docker-compose.yml" "$tmp/${DIR_PREFIX}Df12Gh/docker-compose.yml"
  DOWN_FAILED=("$tmp/${DIR_PREFIX}Df12Gh")
  run remove_tree_dir "$tmp/${DIR_PREFIX}Df12Gh" found
  expect "a folder whose down failed is not deleted" 1 "$rc"
  [ -f "$tmp/${DIR_PREFIX}Df12Gh/docker-compose.yml" ] && rc=0 || rc=1; expect "  ... and still holds its compose file" 0 "$rc"
  DOWN_FAILED=()
  run remove_tree_dir "$tmp/${DIR_PREFIX}Df12Gh" found
  expect "the same folder is deleted once no down failed there" 0 "$rc"
  [ -e "$tmp/${DIR_PREFIX}Df12Gh" ] && rc=1 || rc=0; expect "  ... and is gone" 0 "$rc"
  run tmp_base_ok "$ROOT"; expect "TMPDIR = the repository is refused" 1 "$rc"
  run tmp_base_ok "$ROOT/docs"; expect "TMPDIR inside the repository is refused" 1 "$rc"
  run tmp_base_ok "$(dirname "$ROOT")"; expect "TMPDIR = a parent of the repository is refused" 1 "$rc"
  run tmp_base_ok /; expect "TMPDIR = / is refused" 1 "$rc"
  run tmp_base_ok "$ROOT-sibling"; expect "a sibling folder whose name starts with the repository's passes" 0 "$rc"
  run tmp_base_ok "$tmp"; expect "a scratch folder outside the repository passes" 0 "$rc"
  # Inside the main checkout or any slot worktree, from any slot (G1 pass 1 of package 8, notes): SLOT_MAIN is set
  # by the binding; a made-up main checkout stands for it here.
  local sm_keep="${SLOT_MAIN:-}"
  SLOT_MAIN="$tmp/mainco"
  run tmp_base_ok "$tmp/mainco/slot1"; expect "TMPDIR inside the main checkout (a folder named slot1 there) is refused" 1 "$rc"
  run tmp_base_ok "$tmp/mainco-slot2/x/slot1"; expect "TMPDIR inside another slot's worktree is refused" 1 "$rc"
  run tmp_base_ok "$tmp/mainco-slot3"; expect "TMPDIR = a slot worktree is refused" 1 "$rc"
  run tmp_base_ok "$tmp/mainco-slot4/slot1"; expect "a folder beside them that is no slot's (mainco-slot4) passes" 0 "$rc"
  run tmp_base_ok "$tmp/scratch/slot1"; expect "a slot's scratch folder outside every checkout passes" 0 "$rc"
  SLOT_MAIN="$sm_keep"

  echo "Working-tree file list"
  local g=(env GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1 git -C "$tmp/repo" -c user.name=self-test
    -c user.email=self-test@example.invalid)
  mkdir "$tmp/repo"; "${g[@]}" init -q -b main
  printf '.env\nbackups/\nnode_modules/\nignored.txt\n' >"$tmp/repo/.gitignore"
  printf 'one\n' >"$tmp/repo/tracked.txt"; printf 'two\n' >"$tmp/repo/to-delete.txt"
  mkdir -p "$tmp/repo/sub dir"; printf 'three\n' >"$tmp/repo/sub dir/spaced name.txt"
  "${g[@]}" add -A; "${g[@]}" commit -q -m init
  printf 'marker\n' >>"$tmp/repo/tracked.txt"; rm "$tmp/repo/to-delete.txt"
  printf 'new\n' >"$tmp/repo/untracked.txt"; printf 'x\n' >"$tmp/repo/ignored.txt"; printf 'S=1\n' >"$tmp/repo/.env"
  mkdir -p "$tmp/repo/backups" "$tmp/repo/node_modules/m"; printf 'd\n' >"$tmp/repo/backups/b.dump"
  printf 'm\n' >"$tmp/repo/node_modules/m/i.js"
  out="$(worktree_list "$tmp/repo" | tr '\0' '\n' | LC_ALL=C sort | paste -sd'|' -)"
  expect "the list is exactly the tracked and untracked, not ignored, not deleted files" \
    ".gitignore|sub dir/spaced name.txt|tracked.txt|untracked.txt" "$out"
  mkdir "$tmp/copy"; (cd "$tmp/repo" && worktree_list "$tmp/repo" | tar --null --no-recursion -T - -cf - | tar -x -C "$tmp/copy")
  grep -q marker "$tmp/copy/tracked.txt" && rc=0 || rc=1; expect "the copy holds the uncommitted change" 0 "$rc"
  { [ -e "$tmp/copy/.env" ] || [ -e "$tmp/copy/backups" ] || [ -e "$tmp/copy/node_modules" ] ||
    [ -e "$tmp/copy/to-delete.txt" ] || [ -e "$tmp/copy/ignored.txt" ]; } && rc=1 || rc=0
  expect "the copy holds no .env, backups/, node_modules, deleted or ignored file" 0 "$rc"

  echo "The list of containers an upgrade recreated (made-up container records)"
  local before after rep
  before="$PROJECT-cubestore id1 h1 sha256:i1 /a
$PROJECT-db id2 h2 sha256:i2 /a
$PROJECT-cube id3 h3 sha256:i3 /a
$PROJECT-web id4 h4 sha256:i4 /a"
  after="$PROJECT-cubestore id1 h1 sha256:i1 /a
$PROJECT-db id5 h2 sha256:i2 /b
$PROJECT-cube id6 h3x sha256:i3x /b
$PROJECT-realm id7 h7 sha256:i7 /b"
  rc=0; rep="$(recreation_report "$before" "$after")" || rc=1
  expect "a kept Cube Store passes" 0 "$rc"
  expect "  ... the database recreated from the target's folder is named with that reason" yes \
    "$(case "$rep" in *"- $PROJECT-db (started from the target's folder)"*) echo yes ;; *) echo no ;; esac)"
  expect "  ... Cube with its configuration hash and image (and folder)" yes \
    "$(case "$rep" in *"- $PROJECT-cube (configuration hash image i3 -> i3x started from the target's folder)"*) echo yes ;; *) echo no ;; esac)"
  expect "  ... a new container is listed as created, a gone one as removed, the kept one as kept" "yes yes yes" \
    "$(case "$rep" in *"Created: $PROJECT-realm."*) echo yes ;; *) echo no ;; esac) $(case "$rep" in *"Removed: $PROJECT-web "*) echo yes ;; *) echo no ;; esac) $(case "$rep" in *"Kept (same container): $PROJECT-cubestore."*) echo yes ;; *) echo no ;; esac)"
  rc=0; recreation_report "$before" "${after/id1 h1/id9 h1}" >/dev/null 2>&1 || rc=1
  expect "a recreated Cube Store fails" 1 "$rc"
  rc=0; recreation_report "$before" "$after" "$PROJECT-db $PROJECT-cubestore" >/dev/null 2>&1 || rc=1
  expect "in the redeploy step, a recreated database fails too" 1 "$rc"

  echo "The browser checks' step (plan 1.1 package 9), on made-up trees"
  mkdir -p "$tmp/ui-none" "$tmp/ui-some/scripts"
  run ui_test_tree "$tmp/ui-none"; expect "a tree without scripts/test-ui.sh (an older commit) is skipped, and says so" "0 yes" \
    "$rc $(case "$out" in *"has no scripts/test-ui.sh"*) echo yes ;; *) echo no ;; esac)"
  printf '%s\n' '#!/bin/sh' 'echo "dir=${CUBEBI_UI_TESTS_DIR-unset} tmp=$TMPDIR url=$CUBEBI_URL args=$*"' 'exit 1' >"$tmp/ui-some/scripts/test-ui.sh"
  chmod +x "$tmp/ui-some/scripts/test-ui.sh"
  rc=0; out="$(export CUBEBI_UI_TESTS_DIR=/made/up; unset TMPDIR; ui_test_tree "$tmp/ui-some")" || rc=$?
  expect "a tree with one: the whole run, CUBEBI_UI_TESTS_DIR unset, TMPDIR handed over, screenshots in the tree; its failure is the step's" \
    "1 dir=unset tmp=$TMP_BASE url=$P_URL args=--shots $tmp/ui-some/.rehearsal-ui" "$rc $out"

  echo "Slots (plan 1.1 package 8): slot 1's and slot 2's copies, and what each must refuse"
  slot_names 1
  mkdir "$tmp/s1"; cp "$ROOT/docker-compose.yml" "$tmp/s1/docker-compose.yml"; rename_tree "$tmp/s1"
  run check_text "$tmp/s1/docker-compose.yml"; expect "slot 1's renamed compose file passes for slot 1" 0 "$rc"
  expect "  ... it is project cubebi-rb1 on 10.246.31. and 1856x, with no cubebi-rb- name" "name: cubebi-rb1|1|2|0" \
    "$(grep -x 'name: cubebi-rb1' "$tmp/s1/docker-compose.yml")|$(grep -c 'ipv4_address: 10\.246\.31\.250$' "$tmp/s1/docker-compose.yml")|$(grep -cE '"127\.0\.0\.1:1856[06]:808[01]"' "$tmp/s1/docker-compose.yml")|$(grep -c 'cubebi-rb-' "$tmp/s1/docker-compose.yml" || true)"
  run check_text "$tmp/t/docker-compose.yml"; expect "slot 0's renamed compose file is refused in slot 1" 1 "$rc"
  sed 's/10\.246\.31\./10.246.51./' "$tmp/s1/docker-compose.yml" >"$tmp/s1-subnet.yml"
  run check_text "$tmp/s1-subnet.yml"; expect "slot 1's file with slot 2's subnet is refused" "1 yes" \
    "$rc $(case "$out" in *"another slot"*) echo yes ;; *) echo no ;; esac)"
  sed 's/127\.0\.0\.1:18560/127.0.0.1:18570/' "$tmp/s1/docker-compose.yml" >"$tmp/s1-port.yml"
  run check_text "$tmp/s1-port.yml"; expect "slot 1's file with slot 2's port is refused" 1 "$rc"
  sed 's/127\.0\.0\.1:18560/127.0.0.1:18550/' "$tmp/s1/docker-compose.yml" >"$tmp/s1-port0.yml"
  run check_text "$tmp/s1-port0.yml"; expect "slot 1's file with slot 0's port is refused" 1 "$rc"
  { cat "$tmp/s1/docker-compose.yml"; printf '  extra:\n    name: cubebi-rb2-pgdata\n'; } >"$tmp/s1-name.yml"
  run check_text "$tmp/s1-name.yml"; expect "slot 1's file naming a volume of slot 2's copy is refused" 1 "$rc"
  run resolved_problems "$tmp" < <(resolved_json '{"KC_URL":"http://127.0.0.1:18560/auth"}')
  expect "a resolved configuration of slot 1 with its own address passes" 0 "$rc"
  for value in "http://127.0.0.1:18570/auth" "http://localhost:18550" "http://[::1]:18586"; do
    run resolved_problems "$tmp" < <(resolved_json "{\"KC_URL\":\"$value\"}")
    expect "an environment value naming another slot's copy address ($value) is refused in slot 1" "1 yes" \
      "$rc $(case "$out" in *"names another slot"*) echo yes ;; *) echo no ;; esac)"
  done
  run resolved_problems "$tmp" < <(printf '{"name":"cubebi-rb1","services":{"p":{"container_name":"cubebi-rb1-p","ports":[{"host_ip":"127.0.0.1","published":"18550"}]}}}')
  expect "slot 1 publishing slot 0's port is refused" 1 "$rc"
  expect "slot 1's resource filter takes only cubebi-rb1-… and project cubebi-rb1" \
    "container cubebi-rb1-db|volume cubebi-rb1-pgdata|volume x" \
    "$(printf '%s\n' 'container cubebi-rb-db cubebi-rb' 'container cubebi-rb1-db cubebi-rb1' 'container cubebi-rb2-db cubebi-rb2' \
      'volume cubebi-rb1-pgdata -' 'volume cubebi-rb10-x -' 'volume x cubebi-rb1' 'image cubebi-rb12-cube:local -' 'network cubebi-rb-net cubebi-rb' |
      filter_copy_resources | paste -sd'|' -)"
  slot_names 0
  expect "slot 0's resource filter takes no cubebi-rb1-… or cubebi-rb2-… object" "container cubebi-rb-db|network cubebi-rb-net" \
    "$(printf '%s\n' 'container cubebi-rb-db cubebi-rb' 'container cubebi-rb1-db cubebi-rb1' 'volume cubebi-rb2-pgdata -' \
      'network cubebi-rb-net cubebi-rb' 'network cubebi-rbx-net -' | filter_copy_resources | paste -sd'|' -)"
  # Planted folders of other slots in one scratch folder: each slot's stray-folder search finds only its own.
  local sb="$tmp/strays" d k
  mkdir "$sb"
  for k in 0 1 2; do
    d="$sb/cubebi-rehearsal$(slot_sfx "$k")-Pl000$k"; mkdir "$d"
    slot_names "$k"; cp "$ROOT/docker-compose.yml" "$d/docker-compose.yml"; rename_tree "$d"
  done
  for k in 0 1 2; do
    slot_names "$k"
    expect "slot $k's stray-folder search finds only its own planted folder" "cubebi-rehearsal$(slot_sfx "$k")-Pl000$k" \
      "$(TMP_BASE="$sb"; OWN_DIRS=(); stray_dirs | xargs -r -n1 basename | paste -sd' ' -)"
  done
  slot_names 2
  run dir_shape_ok "$sb/cubebi-rehearsal1-Pl0001"; expect "slot 2's folder test refuses slot 1's folder" 1 "$rc"
  run remove_dir "$sb/cubebi-rehearsal1-Pl0001" found; expect "  ... and slot 2 never deletes it" 1 "$rc"
  [ -d "$sb/cubebi-rehearsal1-Pl0001" ] && rc=0 || rc=1; expect "  ... it still exists" 0 "$rc"
  slot_names "$SLOT"

  echo "Self-test: $passes assertion(s) passed, $failures failed."
  [ "$failures" -eq 0 ] && { echo "Self-test passed."; return 0; }
  echo "Self-test FAILED."; return 1
}

# ---------------------------------------------------------------------------------------------------------------

if [ "$mode" = self-test ]; then self_test; exit $?; fi

trap cleanup EXIT

if [ "$mode" = remove ]; then
  remove_copy
  exit $?
fi

if [ "$mode" = run ]; then
  A_SRC="working tree"
  if [ "$worktree" = 0 ]; then A_COMMIT="$(resolve_commit "${ref:-HEAD}")"; A_SRC="commit ${A_COMMIT:0:7}"; fi
  new_tree; A="$NEW_TREE"
  echo "== 1. Export the $A_SRC to $A"
  if [ "$worktree" = 1 ]; then export_worktree "$A"; else export_commit "$A_COMMIT" "$A"; fi
  echo "== 2. Rename resources and check the rename"
  prepare_tree "$A" new
else
  A_COMMIT="$(resolve_commit "$from")"
  B_SRC="working tree"
  if [ "$worktree" = 0 ]; then B_COMMIT="$(resolve_commit "${ref:-HEAD}")"; B_SRC="commit ${B_COMMIT:0:7}"; fi
  new_tree; A="$NEW_TREE"; new_tree; B="$NEW_TREE"
  echo "== 1. Export commit ${A_COMMIT:0:7} to $A and the target ($B_SRC) to $B"
  export_commit "$A_COMMIT" "$A"
  if [ "$worktree" = 1 ]; then export_worktree "$B"; else export_commit "$B_COMMIT" "$B"; fi
  echo "== 2. Rename resources in both trees and check the rename"
  prepare_tree "$A" new
  prepare_tree "$B" "$A/.env"
fi

if [ -n "$(copy_resources)" ] || [ -n "$(stray_dirs)" ]; then
  echo "== Replace the copy left by an earlier run"
  remove_copy || die "the earlier copy could not be removed."
fi
check_ports

echo "== 3. Build and start ($([ "$mode" = upgrade ] && echo "commit ${A_COMMIT:0:7}" || echo "$A_SRC"))"
start_tree "$A"
echo "== 4. Seed the demo dashboard"
(cd "$A" && CUBEBI_SLOT="$SLOT" CUBEBI_URL="$P_URL" ./scripts/seed-demo.sh)

status=0
if [ "$mode" = upgrade ]; then
  rc=0; h1="$(content_hash)" || rc=$?
  [ "$rc" -eq 0 ] || die "the content hash after seeding could not be taken (exit $rc; 2 means the content is empty)."
  echo "Content hash after seeding: $h1"
  echo "== 5. Upgrade: bring the target ($B_SRC) up over the same containers and volumes"
  before_ids="$(container_ids)"
  start_tree "$B" --remove-orphans
  recreation_report "$before_ids" "$(container_ids)" || status=1
  # The live stack is always deployed from one folder. Deploying the target again, unchanged, from its own folder with
  # the same command shows what such a deploy recreates when nothing changed (the orchestrator's addition to package 2
  # of the 1.2 plan): it must keep the database and Cube Store.
  echo "== 5b. Deploy the target again, unchanged, from the same folder (as a live deploy with nothing changed)"
  before_ids="$(container_ids)"
  start_tree "$B" --remove-orphans
  recreation_report "$before_ids" "$(container_ids)" "$PROJECT-db $PROJECT-cubestore" || status=1
  rc=0; h2="$(content_hash)" || rc=$?
  [ "$rc" -eq 0 ] || die "the content hash after the upgrade could not be taken (exit $rc; 2 means the content is empty)."
  echo "Content hash after the upgrade: $h2"
  if [ "$h1" != "$h2" ]; then die "the saved content changed in the upgrade."; fi
  echo "The saved content is unchanged by the upgrade."
  echo "== 5c. Seed the demo users with the target tree's own seed-users.sh"
  seed_users_tree "$B" || status=1
  echo "== 6. Verify with the target tree's own verify.sh"
  verify_tree "$B" || status=$?
  echo "== 7. API tests with the target tree's own test-api.sh"
  api_test_tree "$B" || status=$?
  echo "== 7b. Browser checks with the target tree's own test-ui.sh"
  ui_test_tree "$B" || status=$?
  echo "== 8. Restore runbook test with the target tree's own test-restore-runbook.sh"
  restore_test_tree "$B" || status=$?
  echo "== 9. Refusal cases of the deployed-configuration checks (target tree)"
  refusal_cases "$B" || status=$?
else
  echo "== 4b. Seed the demo users"
  seed_users_tree "$A" || status=1
  echo "== 5. Verify"
  verify_tree "$A" || status=$?
  echo "== 6. API tests"
  api_test_tree "$A" || status=$?
  echo "== 6b. Browser checks"
  ui_test_tree "$A" || status=$?
  echo "== 7. Restore runbook test"
  restore_test_tree "$A" || status=$?
  echo "== 8. Refusal cases of the deployed-configuration checks"
  refusal_cases "$A" || status=$?
fi

if [ "$status" -eq 0 ]; then echo "REHEARSAL PASSED."; else echo "REHEARSAL FAILED."; fi
exit "$status"
