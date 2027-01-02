#!/usr/bin/env bash
# Builds a renamed copy of the stack, seeds and verifies it, then removes it, without touching the running stack.
#
#   ./scripts/rehearse-rebuild.sh [git-ref]              # the committed files of a commit (default: HEAD)
#   ./scripts/rehearse-rebuild.sh --worktree             # the working tree, uncommitted work included
#   ./scripts/rehearse-rebuild.sh --upgrade-from <ref> [git-ref | --worktree]
#                                                        # start <ref>, then bring the target (default: HEAD, or
#                                                        # the working tree) up over the same containers and volumes
#   ./scripts/rehearse-rebuild.sh --remove               # remove a copy left running by KEEP=1
#   KEEP=1 ./scripts/rehearse-rebuild.sh --quick --since <commit> [git-ref | --worktree]
#                                                        # a quick copy, no rehearsal: for a fix round that changed
#                                                        # only page code since <commit>; everything else is refused
#   ./scripts/rehearse-rebuild.sh --self-test            # the guards, the file list and the quick form, on made-up
#                                                        # files with a stand-in docker; no Docker
#   --slot N (any form): the slot (plan 1.1 package 8); the same as CUBEBI_SLOT=N, and refused when the two differ
#
# Slots (plan 1.1 package 8, ADR 0027; the table and the binding are in scripts/slots.sh). CUBEBI_SLOT (or --slot) must
# be the slot of the tree this script lies in (unset means slot 0 only in the main checkout while no slot worktree
# exists). Slot 0 is the copy described below (cubebi-rb, 1855x, 10.246.11.0/24, folders cubebi-rehearsal-XXXXXX). Slot N
# (1 to 9) is the copy cubebi-rbN on 127.0.0.1:18550+10N to 18556+10N and 10.246.(11+20N).0/24, its folders
# cubebi-rehearsalN-XXXXXX, and TMPDIR must be set and be that slot's scratch folder (a folder named slotN). Every name,
# port, subnet and folder pattern below is the slot's; a name, subnet or port of another slot left in a compose file
# fails the guards like a live one, and the cleanup and --remove touch only the slot's own objects and folders. The
# trees' own scripts run with CUBEBI_SLOT set. A tree from before package 8 runs in slot 0 only (its scripts know only
# 1855x), one from before package 12 in the first four slots only (its scripts refuse a higher number): rehearse such a
# tree, or --upgrade-from it, there.
#
# Machine load (plan 1.1 package 12, D-1.1-w9). Before a copy is made (a normal run, --upgrade-from and --quick; not
# --remove or --self-test), once the arguments have been read and before anything is exported:
#   - Tickets. The run takes one of the files <scratch>/tickets/1, 2, ... (<scratch>: the folder TMPDIR lies in) with a
#     lock and holds it until it ends, however it ends; so many rehearsals run at once as there are files. With none free it
#     waits, says so every minute, and after 90 minutes ends with exit 2. The orchestrator makes the files, and makes them
#     again after a restart of the host; this script never writes there. Without them slots 1 to 9 refuse (exit 2); slot 0
#     (CI, a clone without slots) says "no cap" and goes on. If the holder of the ticket ended during the run, a line
#     before the last one says so; the verdict and the exit status stay.
#   - Free disk. TMPDIR and Docker's data folder must have 200 GB free, 20 GB in slot 0, and so must /var/lib/containerd when
#     Docker keeps its images with containerd's snapshotter (docker info names it). Less, or a folder or size that cannot be
#     read, is refused (exit 2); only one of Docker's folders that does not exist on this host is passed over, and said. A
#     containerd that keeps its data elsewhere is not found. No option and no variable lowers the line.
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
#      --upgrade-from takes a hash of the saved content (reports, dashboards, dashboard_items, dashboard_presets, dashboard_versions, folders and grants) after seeding and
#      again after the upgrade, fails if they differ or the content is empty, and runs the target tree's verify.sh,
#      test-api.sh, test-ui.sh and test-restore-runbook.sh. It also lists the containers the upgrade recreated, created and
#      removed, with what differed for each recreated one (Compose configuration hash, image, folder), and fails if it
#      recreated Cube Store without changing its digest or replaced its data volume. It redeploys from the same folder (as every
#      live deploy is made), lists what that recreated, and fails if it recreated the database or Cube Store.
#   5. Removes the copy: containers, volumes, network, built image and folders.
#
# The quick form (--quick --since <commit>, plan 1.1 package 10; docs/guide/workflow.md, "Fix rounds") makes a copy with
# steps 1 to 3 and, of step 4, the two seeds and verify.sh, and stops: no API, browser, restore or refusal tests. It is not
# a rehearsal, never prints a rehearsal's last line, and the head that is merged still needs a full run. Before anything is
# exported or an earlier copy is touched it compares the commit's files with the target's (path, kind and mode, bytes; the
# working tree's untracked files included) and prints every path that differs. Unless all of them are page code, its checks
# and docs pages by the table QUICK_TABLE below, with at least one under web/client/, it refuses with exit 2; so it does for
# a commit that does not exist or is no ancestor of the target, for a link, a submodule or a changed mode, for no difference,
# and for a list it could not read. The exported files are then compared with what was checked. Its last line before the
# KEEP=1 block is "QUICK COPY READY (no rehearsal; since <commit>: N changed path(s), page code only)." with exit 0, or
# "QUICK COPY FAILED." with exit 1, whatever stopped it. The script cannot know whether <commit> passed a full run: the
# build log names it and the reviewer checks it.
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
# Exit status: 0 when the copy passed, non-zero otherwise. The quick form: 2 is a refusal, nothing was done; 1 is every other
# failure. The other forms: a refusal is 2 as well, but 2 alone does not say that nothing was done, since a run ends with the
# status of a step that failed, which may be 2. KEEP=1 leaves the copy running and prints the six
# variables that point verify.sh at it (CUBEBI_ADMIN_URL is the copy's admin listener, 127.0.0.1:18556; the last,
# CUBEBI_ENV_FILE, names the copy's own .env, so no live secret is sent to the copy), the commands of the tests, and
# `./scripts/rehearse-rebuild.sh --remove` as the way to remove it. After "QUICK COPY FAILED." no test command is printed, and
# when no container of the copy exists it says what is left instead.
# Needs: bash, git, tar, df (GNU), docker with compose, curl, python3, openssl, ss (the self-test: flock too). Takes a few minutes.
set -euo pipefail

ROOT="$(realpath "$(git -C "$(dirname "$0")" rev-parse --show-toplevel)")"
# shellcheck source=scripts/slots.sh
. "$ROOT/scripts/slots.sh"
# --slot N is read before anything else, so that the binding sees it.
for ((i = 1; i <= $#; i++)); do
  if [ "${!i}" = --slot ]; then
    j=$((i + 1)); want="${!j:-}"
    [[ "$want" =~ ^$SLOT_RE$ ]] || { echo "rehearse-rebuild: --slot takes one digit, 0 to 9" >&2; exit 2; }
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
  PORT4="$(slot_port4 "$n")"                        # 1855 in slot 0 to 1864 in slot 9
  OCTET="$(slot_octet "$n" 11)"                     # 11 in slot 0, 31, 51, ... 191 in slot 9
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

usage() { sed -n '2,15p' "$0" | sed 's/^# \{0,1\}//'; exit 2; }
die() { printf 'rehearse-rebuild: %s\n' "$*" >&2; exit 1; }
# refuse: a refusal of the quick form, or for want of a ticket or of disk (exit 2), before anything is exported, made or
# removed.
refuse() { printf 'rehearse-rebuild: refused: %s Nothing was done.\n' "$*" >&2; exit 2; }

# parse_args <arguments>: sets mode, worktree, ref, from, quick and since, or prints why (or the usage) and exits 2. It
# runs nothing and reads only KEEP, so the self-test calls it with every form.
parse_args() {
  mode=run; worktree=0; ref=""; from=""; quick=0; since=""
  while [ $# -gt 0 ]; do
    case "$1" in
      --worktree) worktree=1 ;;
      --remove) [ "$mode" = run ] || usage; mode=remove ;;
      --upgrade-from) { [ "$mode" = run ] && [ $# -ge 2 ]; } || usage; mode=upgrade; from="$2"; shift ;;
      --self-test) [ "$mode" = run ] || usage; mode=self-test ;;
      --quick) quick=1 ;;
      --since)
        [ -z "$since" ] || refuse "--since is given twice."
        case "${2:-}" in "" | -*) refuse "--since needs a commit (the last one whose tree passed a full run of this script)." ;; esac
        since="$2"; shift ;;
      --slot) shift ;;   # read above
      -h | --help) usage ;;
      -*) echo "rehearse-rebuild: unknown option $1" >&2; usage ;;
      *) [ -z "$ref" ] || usage; ref="$1" ;;
    esac
    shift
  done
  if [ "$quick" = 1 ]; then
    case "$mode" in
      upgrade) refuse "--quick and --upgrade-from do not go together (an upgrade is a full rehearsal)." ;;
      remove) refuse "--quick and --remove do not go together." ;;
      self-test) refuse "--quick and --self-test do not go together." ;;
    esac
    [ "$KEEP" = 1 ] || refuse "--quick needs KEEP=1 (a quick copy is made to be looked at and tested, then removed with --remove)."
    [ -n "$since" ] || refuse "--quick needs --since <commit> (the last one whose tree passed a full run of this script)."
  elif [ -n "$since" ]; then
    refuse "--since goes only with --quick."
  fi
  case "$mode" in remove | self-test) { [ "$worktree" = 0 ] && [ -z "$ref" ]; } || usage ;; esac
  if [ "$worktree" = 1 ] && [ -n "$ref" ]; then usage; fi
}
parse_args "$@"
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
  # Another slot's subnet or ports (plan 1.1 package 8): every 10.246.x. is this slot's, every port of the copies' range (18550 to 18649) too.
  leftover="$( { grep -oE '10\.246\.[0-9]+\.' "$f" | grep -vx "10\.246\.$OCTET\." || true
    grep -oE "(127\.0\.0\.1|localhost):$SLOT_COPY_PORT_RE" "$f" | grep -vE ":$PORT4[0-9]\$" || true; } | sort -u | tr '\n' ' ')"
  [ -z "$leftover" ] || { echo "another slot's subnet or ports are in the compose file: $leftover"; return 1; }
  return 0
}

# resolved_problems <tree>: the checks of check_resolved on the JSON of `docker compose config` read on stdin (the
# self-test feeds it made-up JSON). Prints why and returns 1 on failure.
RESOLVED_PY='
import json, os, re, sys
tree, project, subnet, port4 = os.path.realpath(sys.argv[1]), sys.argv[2], sys.argv[3], sys.argv[4]
pre = project + "-"
# Another slot copy address (plan 1.1 package 8): a host and a port of the copies (SLOT_COPY_PORT_RE of slots.sh, the
# fifth argument) outside the ten of this slot.
OTHER_SLOT = re.compile(r"(?<![A-Za-z0-9.-])(?:\[[0-9A-Fa-f:.]+\]|[A-Za-z0-9](?:[A-Za-z0-9.-]*[A-Za-z0-9])?):(?P<port>" + sys.argv[5] + r")(?![0-9])")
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
        if value is not None and any(m.group("port")[:4] != port4 for m in OTHER_SLOT.finditer(str(value))):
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
resolved_problems() { python3 -I -c "$RESOLVED_PY" "$1" "$PROJECT" "$COPY_SUBNET" "$PORT4" "$SLOT_COPY_PORT_RE"; }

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
# nor inside it; nor, in any slot, the main checkout or a slot worktree (<main>-slot1 to -slot9, whether it exists or
# not), one of their parents or inside one (G1 pass 1 of package 8, notes). Prints why and returns 1 otherwise.
# Every mode but --self-test checks it at the start, and new_tree again before mktemp, so a refused TMPDIR leaves no
# empty folder behind.
tmp_base_ok() {
  local b="${1%/}/" t n
  case "$ROOT/" in "$b"*) echo "TMPDIR ($1) is the repository or one of its parents"; return 1 ;; esac
  case "$b" in "$ROOT"/*) echo "TMPDIR ($1) is inside the repository"; return 1 ;; esac
  if [ -n "${SLOT_MAIN:-}" ]; then
    for n in $SLOT_ALL; do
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

# ---------------------------------------------------------------------------------------------------------------
# Machine load: the ticket and the free disk (plan 1.1 package 12)

TICKET_DIR="$(dirname -- "$TMP_BASE")/tickets"
TICKET_FD=""      # the pipe from the ticket's holder
TICKET_HELD=0     # 1 once the holder has said that it has a ticket (a refusal while waiting has lost none)
TICKET_SAID=0
# The holder: a process of its own, because a lock on a handle this script opened would pass to every program it starts, and
# one left running would keep the ticket. It takes the first free file, says so, and ends as soon as its parent is no longer
# this script. It ignores the signals a terminal or a stopped run sends to the whole group, so the ticket is still held
# while the copy is removed. Arguments: the pid of this script, how long to wait, how often to say so, the files.
TICKET_PY='
import fcntl, os, signal, sys, time
os.closerange(3, 256)
parent, wait, every, paths = int(sys.argv[1]), float(sys.argv[2]), float(sys.argv[3]), sys.argv[4:]
for s in (signal.SIGINT, signal.SIGHUP, signal.SIGTERM, signal.SIGQUIT):
    signal.signal(s, signal.SIG_IGN)
def say(text):
    print(text, flush=True)
def fail(path, e):
    say("error %s: %s" % (path, e.strerror)); sys.exit(1)
fds, start, said = [], time.monotonic(), None
for p in paths:
    try:
        fds.append((p, os.open(p, os.O_RDONLY | os.O_NOFOLLOW)))   # a ticket is a file of that folder, never a link
    except OSError as e:
        fail(p, e)
while os.getppid() == parent:
    for p, fd in fds:
        try:
            fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            continue
        except OSError as e:
            fail(p, e)
        say("held %s %d" % (os.path.basename(p), os.getpid()))
        while os.getppid() == parent:
            time.sleep(0.25)
        sys.exit(0)
    waited = time.monotonic() - start
    if waited >= wait:
        say("timeout"); sys.exit(0)
    if said is None or waited - said >= every:
        say("waiting %d" % (waited // 60)); said = waited
    time.sleep(0.5)
'
# ticket_files <folder>: its tickets, the plain files named by a number (no symbolic link), in order. Nothing for a folder
# that is missing.
ticket_files() {
  local f
  for f in "$1"/*; do
    if [[ "${f##*/}" =~ ^[1-9][0-9]*$ ]] && [ -f "$f" ] && [ ! -L "$f" ]; then printf '%s\n' "${f##*/}"; fi
  done | sort -n | sed "s|^|$1/|"
}
# take_ticket <folder> <seconds to wait> <seconds between two messages>: takes a ticket for this shell and leaves its
# holder running, or refuses. After it this script must never use a bare `wait`: bash then waits for the holder too, which
# ends only when the script does, so it would hang for good. Wait for a process by its number (`wait "$!"`).
take_ticket() {
  local dir="$1" me="$BASHPID" files=() line
  mapfile -t files < <(ticket_files "$dir")
  if [ "${#files[@]}" -eq 0 ]; then
    [ "$SLOT" = 0 ] || refuse "the tickets folder $dir is missing or holds no ticket, and without one a rehearsal in slot $SLOT would run past the cap (D-1.1-w9). The orchestrator makes it: mkdir -p $dir && (cd $dir && chmod 755 . && touch 1 2 3 4 5 6 && chmod 444 1 2 3 4 5 6 && chmod 555 .)."
    echo "No tickets in $dir: no cap on how many rehearsals run at once (slot 0)."
    return 0
  fi
  exec {TICKET_FD}< <(exec python3 -I -c "$TICKET_PY" "$me" "$2" "$3" "${files[@]}" </dev/null 2>/dev/null)
  while IFS= read -r -u "$TICKET_FD" line; do
    case "$line" in
      "held "*) read -r _ line me <<<"$line"; TICKET_HELD=1; echo "Ticket $line of ${#files[@]} taken in $dir (holder process $me)."; return 0 ;;
      "waiting "*) echo "All ${#files[@]} tickets in $dir are taken: waiting for one (${line#* } minute(s) so far)." ;;
      timeout) refuse "no ticket in $dir came free in $(($2 / 60)) minutes." ;;
      *) refuse "a ticket could not be opened or locked (${line#error })." ;;
    esac
  done
  refuse "the holder of the ticket ended before it had one."
}
# ticket_note: one line when a ticket was taken and its holder no longer lives (its pipe is at its end: only the holder has
# the other side). Said once, before the last line of the run.
ticket_note() {
  local rc=0 x
  if [ "$TICKET_HELD" = 0 ] || [ "$TICKET_SAID" = 1 ]; then return 0; fi
  IFS= read -r -t 0.2 -u "$TICKET_FD" x || rc=$?
  if [ "$rc" -le 128 ]; then
    TICKET_SAID=1
    echo "Ticket lost: its holder ended during this run, so another rehearsal may have run past the cap. The result below stands."
  fi
  return 0
}

# disk_free <path>: the free bytes there, a plain number, or nothing and 1.
disk_free() {
  local b
  b="$(df -B1 --output=avail -- "$1" 2>/dev/null | tail -n 1 | tr -d ' ')" || return 1
  [[ "$b" =~ ^[0-9]+$ ]] || return 1
  printf '%s' "$b"
}
# folder_state <path>: "there", or "absent" when it does not exist (ENOENT, and no broken link has the name); nothing and 1
# when neither can be said, as for a folder below one that may not be entered ([ -e ] calls that absent).
folder_state() {
  python3 -I -c '
import os, sys
p = sys.argv[1]
try:
    os.stat(p)
    print("there")
except FileNotFoundError:
    if os.path.lexists(p):
        sys.exit(1)
    print("absent")
except (OSError, ValueError):
    sys.exit(1)' "$1" 2>/dev/null
}
# With containerd's snapshotter the image layers and the build cache lie in containerd's own folder, not in Docker's. Docker
# does not say where that is, so this is containerd's default place.
CONTAINERD_ROOT=/var/lib/containerd
# disk_check: refuses unless TMPDIR and Docker's data folders have the space a rehearsal may need. The build cache fills the
# disk every project on the host shares, and no rule lets us prune it.
disk_check() {
  local need=200 info p b state folders=("$TMP_BASE")
  [ "$SLOT" != 0 ] || need=20
  # Two lines: the data folder, then the storage driver's status (null when it has none).
  info="$(docker info -f $'{{.DockerRootDir}}\n{{json .DriverStatus}}' 2>/dev/null)" && [[ "$info" == /*$'\n'?* ]] ||
    refuse "Docker's data folder and storage driver could not be read (docker info), so its free space is unknown."
  folders+=("${info%%$'\n'*}")
  case "${info#*$'\n'}" in *io.containerd.snapshotter*) folders+=("$CONTAINERD_ROOT") ;; esac
  for p in "${folders[@]}"; do
    state="$(folder_state "$p")" || refuse "whether $p is on this host could not be read, so its free space is unknown."
    if [ "$state" = absent ] && [ "$p" != "$TMP_BASE" ]; then
      echo "Docker's data folder $p is not on this host: its free space is not checked."; continue
    fi
    b="$(disk_free "$p")" || refuse "the free space of $p could not be read."
    [ "${#b}" -gt 15 ] || [ "$b" -ge $((need * 1000 * 1000 * 1000)) ] ||
      refuse "$p has $((b / 1000000000)) GB free, under the $need GB a rehearsal in slot $SLOT needs (D-1.1-w9)."
  done
}
# machine_ready: both, before a copy is made. The disk is read again after the ticket, which may have taken long to come.
machine_ready() { disk_check; take_ticket "$TICKET_DIR" 5400 60; disk_check; }

# worktree_list <repo>: NUL-separated paths of the tracked files plus the untracked files that are not ignored,
# minus tracked files deleted in the working tree. Returns 1 when git could not list them.
worktree_list() {
  local repo="$1" f
  declare -A gone=()
  while IFS= read -r -d '' f; do gone["$f"]=1; done < <(git -C "$repo" ls-files -z --deleted)
  wait "$!" || return 1
  while IFS= read -r -d '' f; do
    if [ -z "${gone[$f]:-}" ]; then printf '%s\0' "$f"; fi
  done < <(git -C "$repo" ls-files -z --cached --others --exclude-standard | sort -zu)
  wait "$!" || return 1
}

# PostgreSQL reads the committed db/init bind mount as its own UID. A private
# caller umask would make the exported scripts unreadable. Limit the modes
# below to tracked source inside the private scratch directory. The caller
# creates .env separately, after extraction, with its original umask.
export_commit() (
  umask 022
  git -C "$ROOT" -c tar.umask=0022 archive "$1" | tar -x -C "$2"
)
export_worktree() { worktree_list "$ROOT" | tar -C "$ROOT" --null --no-recursion -T - -cf - | tar -x -C "$1"; }
# export_checked <dir>: the quick form's export of the working tree: the list quick_check read, not a second one.
export_checked() { printf '%s\0' "${QUICK_LIST[@]}" | tar -C "$ROOT" --null --no-recursion -T - -cf - | tar -x -C "$1"; }

# ---------------------------------------------------------------------------------------------------------------
# The quick copy (--quick --since <commit>; plan 1.1 package 10): which changed files it accepts

# What page code is, for a quick copy. One row per line: a verb and a shell pattern for the whole path, in which * also
# matches a slash; the first row that matches decides, and a path no row matches is refused, so a new folder is refused
# until someone adds it here. Refused in the client: the files that hold the session, sign-in, the CSRF token or a
# decision by role, or a view-as context. A page may ask can() and hide a control (the server decides, and CI and the full rehearsal run the API
# tests); a file that comes to hold the session, a view-as context or a role decision joins the refused rows in the
# package that adds it. Beside page code its checks and docs pages may change, never on their own (D-1.1-u5). The table
# is a constant: no option and no variable changes it.
readonly QUICK_TABLE='refuse .gitattributes
refuse */.gitattributes
refuse .gitignore
refuse */.gitignore
refuse web/client/src/api.js
refuse web/client/src/AuthViews.jsx
refuse web/client/src/App.jsx
refuse web/client/src/main.jsx
refuse web/client/src/ui/Shell.jsx
refuse web/client/src/ui/NoAccess.jsx
refuse web/client/src/components/viewAs.js
refuse web/client/src/components/reportQuery.js
refuse web/client/src/components/returnRoute.js
refuse web/client/src/ui/ViewAsPanel.jsx
refuse web/client/src/ui/ViewAsBanner.jsx
refuse web/client/src/components/sharing/*
refuse docs/runbooks/*
refuse docs/guide/workflow.md
refuse docs/design/operating-model.md
refuse docs/reference/versions.md
refuse docs/.vitepress/*
refuse docs/package.json
refuse docs/package-lock.json
allow web/client/src/*
allow web/client/public/*
allow tests/web/*
allow tests/ui/pages/*
allow docs/*.md'

# quick_verdict_of <table> <path>: prints "allow" or "refuse" for the path: the verb of the first row that matches, and
# "refuse" when none does or the verb is neither.
quick_verdict_of() {
  local LC_ALL=C verb pattern
  while read -r verb pattern; do
    [ -n "$pattern" ] || continue
    # shellcheck disable=SC2053  # the right side is a pattern on purpose
    if [[ "$2" == $pattern ]]; then
      if [ "$verb" = allow ]; then echo allow; else echo refuse; fi
      return 0
    fi
  done <<<"$1"
  echo refuse
}

# The entries of a tree, as [path]="<kind> <hash>" in an associative array the caller names. Kind: file or exec (a plain
# file, without or with the executable bit; no other bit counts), link, submodule or other. Both readers return 1 when
# anything could not be read, or when there is nothing to read.
# quick_read_commit <repo> <commit> <array>
quick_read_commit() {
  local line meta kind
  local -n _into="$3"
  _into=()
  while IFS= read -r -d '' line; do
    meta="${line%%$'\t'*}"
    case "${meta%% *}" in
      100755) kind=exec ;; 100*) kind=file ;; 120000) kind=link ;; 160000) kind=submodule ;; *) kind=other ;;
    esac
    _into["${line#*$'\t'}"]="$kind ${meta##* }"
  done < <(git -C "$1" ls-tree -r -z --full-tree "$2" 2>/dev/null)
  wait "$!" || return 1
  [ "${#_into[@]}" -gt 0 ]
}
# quick_read_files <folder> <array> <path>...: files on disk. The kind is read first and follows no link, neither the
# entry's nor one of its folders'; only plain files are hashed (git hash-object --no-filters: the bytes as they lie).
quick_read_files() {
  local top="$1" p dir kind i out plain=() modes=() hashes=()
  local -n _into="$2"
  local -A folder=()
  shift 2
  _into=()
  [ $# -gt 0 ] || return 1
  # One line per path, in order: the raw mode in hexadecimal. A path that is gone fails the command.
  out="$(cd "$top" && stat -c %f -- "$@" 2>/dev/null)" || return 1
  mapfile -t modes <<<"$out"
  [ "${#modes[@]}" -eq $# ] || return 1
  i=0
  for p in "$@"; do
    case $((16#${modes[$i]} & 0170000)) in
      $((0100000))) if [ $((16#${modes[$i]} & 0100)) -ne 0 ]; then kind=exec; else kind=file; fi ;;
      $((0120000))) kind=link ;;
      $((0040000))) kind=submodule ;;   # git lists a folder only for a submodule or another repository in the tree
      *) kind=other ;;
    esac
    i=$((i + 1))
    dir="$p"
    while [ "${dir%/*}" != "$dir" ]; do
      dir="${dir%/*}"
      if [ -z "${folder["$dir"]:-}" ]; then
        if [ -L "$top/$dir" ]; then folder["$dir"]=link; else folder["$dir"]=real; fi
      fi
      if [ "${folder["$dir"]}" = link ]; then kind=link; fi
    done
    _into["$p"]="$kind -"
    case "$kind" in file | exec) plain+=("$p") ;; esac
  done
  [ "${#plain[@]}" -gt 0 ] || return 0
  out="$(git -C "$ROOT" hash-object --no-filters -- "${plain[@]/#/$top/}" 2>/dev/null)" || return 1
  mapfile -t hashes <<<"$out"
  [ "${#hashes[@]}" -eq "${#plain[@]}" ] || return 1
  i=0
  for p in "${plain[@]}"; do
    [[ "${hashes[$i]}" =~ ^([0-9a-f]{40}|[0-9a-f]{64})$ ]] || return 1
    _into["$p"]="${_into["$p"]%% *} ${hashes[$i]}"
    i=$((i + 1))
  done
}

# quick_check <repo> <commit> <target: --worktree or a ref> <table>: compares the commit's tree with the target, entry by
# entry (path, kind, bytes), prints every path that differs, and returns 0 only when the table allows them all. Otherwise it
# prints every reason and returns 2. A moved file counts with both paths. It changes nothing. It sets QUICK_SINCE and
# QUICK_TARGET (commits; the target of --worktree is HEAD), QUICK_N, QUICK_LIST (the working tree's list, which the export
# then takes) and QUICK_TREE (the target's entries, which the copy's files are compared with).
quick_check() {
  local LC_ALL=C repo="$1" target="$3" table="$4" p b t rc shown mark client=0 why=() differ=()
  local -A base=()
  QUICK_SINCE=""; QUICK_TARGET=""; QUICK_N=0; QUICK_LIST=(); QUICK_TREE=()
  no() { printf 'rehearse-rebuild: --quick refused: %s\n' "$1" >&2; }
  nothing_done() { echo "rehearse-rebuild: a change like this is proved by a full run of this script. Nothing was done." >&2; return 2; }

  if ! QUICK_SINCE="$(git -C "$repo" rev-parse --verify -q "$2^{commit}" 2>/dev/null)" || [ -z "$QUICK_SINCE" ]; then
    no "--since $2 is not a commit of this repository."; nothing_done; return 2
  fi
  t="$target"; [ "$target" != --worktree ] || t=HEAD
  if ! QUICK_TARGET="$(git -C "$repo" rev-parse --verify -q "$t^{commit}" 2>/dev/null)" || [ -z "$QUICK_TARGET" ]; then
    no "the target $t is not a commit of this repository."; nothing_done; return 2
  fi
  rc=0; git -C "$repo" merge-base --is-ancestor "$QUICK_SINCE" "$QUICK_TARGET" 2>/dev/null || rc=$?
  case "$rc" in
    0) ;;
    1) no "--since ${QUICK_SINCE:0:7} is not an ancestor of the target (${QUICK_TARGET:0:7})."; nothing_done; return 2 ;;
    *) no "git could not tell whether ${QUICK_SINCE:0:7} is an ancestor of ${QUICK_TARGET:0:7}."; nothing_done; return 2 ;;
  esac
  if ! quick_read_commit "$repo" "$QUICK_SINCE" base; then
    no "the files of commit ${QUICK_SINCE:0:7} could not be read."; nothing_done; return 2
  fi
  if [ "$target" = --worktree ]; then
    mapfile -d '' -t QUICK_LIST < <(worktree_list "$repo" 2>/dev/null)
    if ! wait "$!" || [ "${#QUICK_LIST[@]}" -eq 0 ]; then
      no "the list of the working tree's files could not be read."; nothing_done; return 2
    fi
    if ! quick_read_files "$repo" QUICK_TREE "${QUICK_LIST[@]}"; then
      no "a file of the working tree could not be read and hashed."; nothing_done; return 2
    fi
  elif ! quick_read_commit "$repo" "$QUICK_TARGET" QUICK_TREE; then
    no "the files of commit ${QUICK_TARGET:0:7} could not be read."; nothing_done; return 2
  fi

  while IFS= read -r -d '' p; do
    b="${base["$p"]:-}"; t="${QUICK_TREE["$p"]:-}"
    # An entry that is not a plain file is refused wherever it lies, changed or not: neither its bytes nor what it names
    # can be compared.
    case "${t%% *}" in "" | file | exec) ;; *) differ+=("$p"); continue ;; esac
    [ "$b" = "$t" ] || differ+=("$p")
  done < <(printf '%s\0' "${!base[@]}" "${!QUICK_TREE[@]}" | LC_ALL=C sort -zu)
  wait "$!" || { no "the two lists of files could not be compared."; nothing_done; return 2; }
  QUICK_N="${#differ[@]}"
  if [ "$QUICK_N" -eq 0 ]; then
    no "nothing differs from commit ${QUICK_SINCE:0:7}."; nothing_done; return 2
  fi

  echo "Changed since ${QUICK_SINCE:0:7} (A added, M modified, D deleted, T not a plain file or its mode changed): $QUICK_N path(s)"
  for p in "${differ[@]}"; do
    b="${base["$p"]:-}"; t="${QUICK_TREE["$p"]:-}"; shown="$p"
    # Anything but printable ASCII is shown quoted, so always on one line; a line break or control character is refused.
    case "$p" in *[![:print:]]*) printf -v shown '%q' "$p" ;; esac
    case "$p" in *[[:cntrl:]]*) why+=("$shown holds a line break or another control character.") ;; esac
    case "${b%% *}" in "" | file | exec) ;; *) why+=("$shown was not a plain file (${b%% *}) in ${QUICK_SINCE:0:7}.") ;; esac
    case "${t%% *}" in "" | file | exec) ;; *) why+=("$shown is not a plain file (${t%% *}).") ;; esac
    if [ -z "$b" ]; then mark=A; elif [ -z "$t" ]; then mark=D; else
      mark=M
      if [ "${b%% *}" != "${t%% *}" ]; then mark=T; why+=("$shown changed its mode or kind (${b%% *} to ${t%% *})."); fi
    fi
    case "${b%% *} ${t%% *}" in *link* | *submodule* | *other*) mark=T ;; esac
    printf '  %s  %s\n' "$mark" "$shown"
    [ "$(quick_verdict_of "$table" "$p")" = allow ] || why+=("$shown is not page code (the table of this script).")
    case "$p" in web/client/*) client=1 ;; esac
  done
  [ "$client" = 1 ] || why+=("no changed path lies under web/client/ (its checks and docs pages never go alone).")
  [ "${#why[@]}" -gt 0 ] || return 0
  for p in "${why[@]}"; do no "$p"; done
  nothing_done
}

# quick_copy_problems <tree>: compares the exported files with the entries quick_check recorded (QUICK_TREE), before
# anything in the tree is renamed or built. Prints what differs and returns 1.
quick_copy_problems() {
  local tree="$1" p bad=() list=()
  local -A got=()
  mapfile -d '' -t list < <(cd "$tree" && find . -mindepth 1 ! -type d -printf '%P\0')
  wait "$!" || { echo "the files of $tree could not be listed"; return 1; }
  [ "${#list[@]}" -gt 0 ] || { echo "$tree holds no file"; return 1; }
  quick_read_files "$tree" got "${list[@]}" || { echo "a file of $tree could not be read and hashed"; return 1; }
  for p in "${!QUICK_TREE[@]}"; do [ "${got["$p"]:-}" = "${QUICK_TREE["$p"]}" ] || bad+=("$p"); done
  for p in "${!got[@]}"; do [ -n "${QUICK_TREE["$p"]:-}" ] || bad+=("$p"); done
  [ "${#bad[@]}" -eq 0 ] && return 0
  echo "${#bad[@]} file(s) of the export are not what was checked, for example $(printf '%q' "${bad[0]}")"
  return 1
}

# quick_verdict <exit status so far>: the last line of a quick copy, printed by the exit trap, so that every way out says
# one of the two: READY only when the run came to its end (QUICK_DONE=1) with status 0. Sets QUICK_RC (0 or 1).
QUICK=0; QUICK_DONE=0; QUICK_RC=1; QUICK_N=0; QUICK_SINCE=""; QUICK_TARGET=""; QUICK_LIST=()
declare -A QUICK_TREE=()
quick_verdict() {
  if [ "$QUICK_DONE" = 1 ] && [ "$1" -eq 0 ]; then
    QUICK_RC=0
    echo "QUICK COPY READY (no rehearsal; since ${QUICK_SINCE:0:7}: $QUICK_N changed path(s), page code only)."
  else
    QUICK_RC=1
    echo "QUICK COPY FAILED."
  fi
}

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

# content_hash: SHA-256 of the copy's saved content (rule 5 of the 1.1 plan): the ordered rows of reports, dashboards,
# dashboard_items, dashboard_presets and folders, every column, the history of dashboard_versions as dashboard_id, number, document,
# published_at and published_by_name, and the grants of content_grants as object, principal and level (no ids of
# their own and no times: ADR 0041). Before migration 0013 (task 2.1.3) dashboards had no draft, revision or published_version and
# there was no dashboard_versions: those columns are then left out of dashboards and the history is taken as empty, so an upgrade
# across 0013 keeps the hash when it only adds the new columns at their defaults. Before migration 0009 (plan 1.6 package 3) there were no grants and no dashboard had an
# owner: dashboards are then read with owner_sub null, and the grants as 0009 writes them, everyone full on each
# top-level folder and on each report and dashboard in no folder. Before 0008 (plan 1.6 package 2) nothing was in a folder: reports
# and dashboards are then read with folder_id null, as 0008 leaves them, and the list of folders as empty. Before 0007 (plan 1.6 package 1) the reports were the table
# charts: its rows are then read as 0007 leaves them (query_kind 'json', owner_sub null, version 1, and a tile's chart_id
# named report_id), so the hashes from before and after an upgrade across them are equal only when it kept every row and
# gave the new columns exactly those defaults. Read through docker exec as bi_app (never cubebi_ops: the stack may predate that role,
# ADR 0038). Only the hash is printed; exit 2 if the content is empty.
content_hash() {
  # Only upgrades crossing 0010 generate new UUIDs and documents. Compare all
  # source columns then. For newer sources include the full documents and UUIDs.
  local report=t dashboard=t
  if [ ! -f "$A/platform/migrations/0010_dashboard_documents.sql" ]; then
    report="to_jsonb(t) - 'uid'"; dashboard="to_jsonb(t) - 'document' - 'slug' - 'draft' - 'revision' - 'published_version'"
  elif [ ! -f "$A/platform/migrations/0012_dashboard_slugs.sql" ]; then
    dashboard="to_jsonb(t) - 'slug' - 'draft' - 'revision' - 'published_version'"
  elif [ ! -f "$A/platform/migrations/0013_dashboard_versions.sql" ]; then
    dashboard="to_jsonb(t) - 'draft' - 'revision' - 'published_version'"
  fi
  local presets="select '[]'" versions="select '[]'"
  if [ -f "$A/platform/migrations/0013_dashboard_versions.sql" ] && [ "$(docker exec "$PROJECT-db" psql -X -U bi_app -d bi_app -At -c "select to_regclass('public.dashboard_versions') is not null")" = t ]; then
    versions="select coalesce(json_agg(v order by v.dashboard_id, v.number), '[]') from (select dashboard_id, number, document, published_at, published_by_name from dashboard_versions) v"
  fi
  if [ "$(docker exec "$PROJECT-db" psql -X -U bi_app -d bi_app -At -c "select to_regclass('public.dashboard_presets') is not null")" = t ]; then
    presets="select coalesce(json_agg(t order by t.id), '[]') from dashboard_presets t"
  fi
  local out n reports=reports items=dashboard_items dashboards=dashboards folders="select coalesce(json_agg(t order by t.id), '[]') from folders t"
  local rows roots="select 'folder' as kind, id from folders where parent_id is null union all"
  local kind="case when folder_id is not null then 'folder' when report_id is not null then 'report' else 'dashboard' end as kind, coalesce(folder_id, report_id, dashboard_id) as id"
  rows="select $kind, principal_type, principal, level from content_grants"
  out="$(docker exec "$PROJECT-db" psql -X -U bi_app -d bi_app -v ON_ERROR_STOP=1 -At \
    -c "select (to_regclass('public.reports') is null) || ' ' || (to_regclass('public.folders') is null) || ' ' || (to_regclass('public.content_grants') is null)" 2>/dev/null)" || return 1
  if [ "$out" = "true true true" ]; then
    reports="(select c.*, 'json'::text as query_kind, null::text as owner_sub, 1 as version from charts c)"
    items="(select id, dashboard_id, chart_id as report_id, position, width from dashboard_items)"
  fi
  case "$out" in
    *" true true")
      reports="(select r.*, null::int as folder_id from $reports r)"
      dashboards="(select d.*, null::int as folder_id from dashboards d)"; folders="select '[]'"; roots="" ;;
  esac
  case "$out" in
    *" true")
      dashboards="(select d.*, null::text as owner_sub from $dashboards d)"
      rows="select o.*, 'everyone' as principal_type, '' as principal, 'full' as level from ($roots
        select 'report' as kind, id from $reports r where folder_id is null union all select 'dashboard' as kind, id from $dashboards d where folder_id is null) o" ;;
  esac
  out="$(docker exec "$PROJECT-db" psql -X -U bi_app -d bi_app -v ON_ERROR_STOP=1 -At \
    -c "select (select count(*) from $reports t) + (select count(*) from dashboards) + (select count(*) from dashboard_items)" \
    -c "select coalesce(json_agg($report order by t.id), '[]') from $reports t" \
    -c "select coalesce(json_agg($dashboard order by t.id), '[]') from $dashboards t" \
    -c "select coalesce(json_agg(t order by t.id), '[]') from $items t" -c "$presets" -c "$versions" -c "$folders" \
    -c "select coalesce(json_agg(g order by g.kind, g.id, g.principal_type, g.principal), '[]') from ($rows) g" 2>/dev/null)" || return 1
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
# A changed pin requires a different container, but the pre-aggregation volume must survive.
# Check the actual image against the resolved pin in each tree, including on Docker engines
# where a container image ID is the platform config digest instead of the index digest.
store_state() {
  local ref image mounted created
  ref="$(compose "$1" config --images cubestore)" || return 1
  [[ $ref =~ ^cubejs/cubestore:[A-Za-z0-9._-]+@sha256:[0-9a-f]{64}$ ]] || return 1
  image="$(docker image inspect -f '{{.Id}}' "$ref")" || return 1
  mounted="$(docker container inspect -f '{{.Image}} {{range .Mounts}}{{if eq .Destination "/cube/data"}}{{.Type}}:{{.Name}}{{end}}{{end}}' "$PROJECT-cubestore")" || return 1
  [[ -n $image && $mounted == "$image volume:$PROJECT-cubestore" ]] || return 1
  created="$(docker volume inspect -f '{{.CreatedAt}}' "$PROJECT-cubestore")" || return 1
  [[ -n $created && $created != '<no value>' ]] || return 1
  printf '%s %s\n' "${ref##*@}" "$created"
}

upgrade_report() {
  local before="$1" after="$2" old_store="$3" new_store="$4"
  if [[ -z $old_store || -z $new_store || ${old_store#* } != "${new_store#* }" ]]; then
    echo "rehearse-rebuild: Cube Store data volume changed or could not be verified." >&2
    return 1
  fi
  if [[ ${old_store%% *} != "${new_store%% *}" ]]; then
    local old_id new_id
    old_id="$(awk -v name="$PROJECT-cubestore" '$1 == name { print $2 }' <<<"$before")"
    new_id="$(awk -v name="$PROJECT-cubestore" '$1 == name { print $2 }' <<<"$after")"
    if [[ -z $old_id || -z $new_id || $old_id == "$new_id" ]]; then
      echo "rehearse-rebuild: expected a new Cube Store container for the new digest." >&2
      return 1
    fi
    echo "Cube Store digest changed. Verified both image pins and retained the data volume."
    recreation_report "$before" "$after" ""
  else
    recreation_report "$before" "$after"
  fi
}

# recreation_report <before> <after> [containers that must be kept]: which containers an `up` recreated, created or
# removed, and for each recreated one what changed among its Compose configuration hash, its image and the folder it
# was started from (Compose recreates a container when its configuration hash or its image differs). Returns 1 when a
# required container (by default Cube Store) was replaced or disappeared. Only a verified digest change permits a
# replacement on the first pass. On a copy $PROJECT-db is recreated by the upgrade of
# every --upgrade-from, because its db/init bind mount names the target tree's folder, so it is checked only in the
# redeploy step.
recreation_report() {
  local before="$1" after="$2" keep="${3-$PROJECT-cubestore}" name id hash img dir b_id b_hash b_img b_dir why rc=0 k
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
    case " ${kept[*]} " in
      *" $k "*) ;;
      *) echo "rehearse-rebuild: $k must be kept." >&2; rc=1 ;;
    esac
  done
  return "$rc"
}

COPY_VARS="CUBEBI_PREFIX=$PROJECT CUBEBI_URL=$P_URL CUBE_URL=$P_CUBE CUBEBI_SUBNET=$COPY_SUBNET CUBEBI_ADMIN_URL=$P_ADMIN"

cleanup() {
  local rc=$? t d i in_use keep_dir="" vars left failed_quick=0
  local remove_hint="Remove it with: CUBEBI_SLOT=$SLOT ./scripts/rehearse-rebuild.sh --remove   (a new run also replaces it; TMPDIR as now)"
  trap - EXIT
  ticket_note
  if [ "$QUICK" = 1 ]; then quick_verdict "$rc"; rc="$QUICK_RC"; [ "$rc" -eq 0 ] || failed_quick=1; fi
  if [ "$STARTED" = 1 ] && [ "$KEEP" = 1 ]; then
    in_use="$(copy_dirs)"
    for d in "${OWN_DIRS[@]}"; do
      if [ -e "$d" ] && ! printf '%s\n' "$in_use" | grep -qxF -- "$d"; then remove_dir "$d" own || true; fi
    done
    # The hint names the last folder this run made that the copy uses: the target tree after --upgrade-from (its
    # unchanged containers can still refer to the first folder), the only tree otherwise.
    for ((i = ${#OWN_DIRS[@]} - 1; i >= 0; i--)); do
      if printf '%s\n' "$in_use" | grep -qxF -- "${OWN_DIRS[$i]}"; then keep_dir="${OWN_DIRS[$i]}"; break; fi
    done
    echo
    # A failed quick copy: "left running" is said only of a copy that has a container.
    if [ "$failed_quick" = 1 ]; then
      if ! left="$(copy_resources 2>/dev/null)"; then
        echo "KEEP=1: what is left of the failed quick copy could not be read from Docker."; echo "$remove_hint"; exit "$rc"
      elif ! grep -q '^container ' <<<"$left"; then
        echo "KEEP=1: the failed quick copy has no container. Left of it: $(paste -sd, - <<<"${left:-nothing}" | sed 's/,/, /g')"
        echo "$remove_hint"; exit "$rc"
      fi
    fi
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
    if [ "$failed_quick" = 1 ]; then
      echo "The quick copy failed, so the commands of the tests are left out: fix what failed and make a new quick copy."
      echo "$remove_hint"; exit "$rc"
    fi
    echo "Run the API tests against it (they create and delete apitest- objects on the copy only):"
    echo "  CUBEBI_SLOT=$SLOT CUBEBI_URL=$P_URL ./scripts/test-api.sh"
    echo "Run the browser checks against it (the same objects rule; TMPDIR as now; screenshots in a new folder there):"
    echo "  CUBEBI_SLOT=$SLOT ./scripts/test-ui.sh"
    if [ -n "$keep_dir" ] && [ -f "$keep_dir/scripts/test-restore-runbook.sh" ]; then
      echo "Run the restore runbook test against it (from the copy's folder; it stops and starts the copy's platform):"
      echo "  (cd $keep_dir && CUBEBI_SLOT=$SLOT CUBEBI_URL=$P_URL ./scripts/test-restore-runbook.sh)"
    fi
    echo "$remove_hint"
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

# self_test_quick: the argument parsing of every form, the check of the changed files on a made-up repository, and the
# script itself run whole in another one, with a stand-in docker and ss in front on its PATH and made-up scripts for the
# seeds and the checks. Called by self_test, whose $tmp, expect and counters it uses.
self_test_quick() {
  local out rc p want text row verb pattern found hit allow_all='allow *'
  has_text() { case "$out" in *"$1"*) echo yes ;; *) echo no ;; esac; }
  # parsed <KEEP> <arguments>: what parse_args makes of them, in a subshell; sets rc and out.
  parsed() {
    local keep="$1"; shift
    rc=0
    out="$(KEEP="$keep"; parse_args "$@" 2>&1
      echo "mode=$mode worktree=$worktree ref=$ref from=$from quick=$quick since=$since")" || rc=$?
  }

  echo "The arguments: today's forms, and the quick form"
  while IFS='|' read -r p want; do
    # shellcheck disable=SC2086  # words on purpose
    parsed 0 $p
    expect "'$p' is read as before" "0 $want quick=0 since=" "$rc $out"
  done <<'FORMS'
|mode=run worktree=0 ref= from=
phase-0|mode=run worktree=0 ref=phase-0 from=
--worktree|mode=run worktree=1 ref= from=
--upgrade-from main|mode=upgrade worktree=0 ref= from=main
--upgrade-from main HEAD~1|mode=upgrade worktree=0 ref=HEAD~1 from=main
--upgrade-from HEAD --worktree|mode=upgrade worktree=1 ref= from=HEAD
--worktree --upgrade-from HEAD|mode=upgrade worktree=1 ref= from=HEAD
--remove|mode=remove worktree=0 ref= from=
--self-test|mode=self-test worktree=0 ref= from=
--slot 1|mode=run worktree=0 ref= from=
--slot 1 --worktree|mode=run worktree=1 ref= from=
--upgrade-from main --slot 2 HEAD|mode=upgrade worktree=0 ref=HEAD from=main
FORMS
  while read -r p; do
    # shellcheck disable=SC2086
    parsed 0 $p
    expect "'$p' is refused with the usage, as before" "2 yes" "$rc $(has_text 'rehearse-rebuild.sh --upgrade-from')"
  done <<'FORMS'
--remove HEAD
--remove --worktree
--self-test HEAD
--worktree HEAD
--upgrade-from
--remove --self-test
HEAD main
--unknown
FORMS
  parsed 1 --quick --since abc1234; expect "KEEP=1 --quick --since <commit> is read" \
    "0 mode=run worktree=0 ref= from= quick=1 since=abc1234" "$rc $out"
  parsed 1 --worktree --since abc1234 --quick; expect "  ... with --worktree, in any order" \
    "0 mode=run worktree=1 ref= from= quick=1 since=abc1234" "$rc $out"
  parsed 1 --quick --since abc1234 HEAD~1; expect "  ... and with a ref" \
    "0 mode=run worktree=0 ref=HEAD~1 from= quick=1 since=abc1234" "$rc $out"
  while IFS='|' read -r want p text; do
    # shellcheck disable=SC2086
    parsed "$want" $p
    expect "KEEP=$want '$p' is refused, saying why" "2 yes" "$rc $(has_text "$text")"
  done <<'FORMS'
0|--quick --since abc1234|--quick needs KEEP=1
yes|--quick --since abc1234 --worktree|--quick needs KEEP=1
1|--quick|--quick needs --since <commit>
1|--quick --worktree|--quick needs --since <commit>
1|--since abc1234|--since goes only with --quick
1|--worktree --since abc1234|--since goes only with --quick
1|--quick --since|--since needs a commit
1|--quick --since --worktree|--since needs a commit
1|--quick --since abc1234 --since def5678|--since is given twice
1|--quick --since abc1234 --upgrade-from main|--quick and --upgrade-from do not go together
1|--upgrade-from main --since abc1234|--since goes only with --quick
1|--quick --since abc1234 --remove|--quick and --remove do not go together
1|--remove --since abc1234|--since goes only with --quick
1|--quick --since abc1234 --self-test|--quick and --self-test do not go together
1|--self-test --since abc1234|--since goes only with --quick
FORMS

  echo "The table of page code (QUICK_TABLE), against this tree"
  local files=()
  mapfile -d '' -t files < <(worktree_list "$ROOT")
  while read -r verb pattern; do
    case "$pattern" in '*/.gitattributes' | '*/.gitignore') continue ;; esac   # no such file today, on purpose refused
    found=no
    for p in "${files[@]}"; do
      # shellcheck disable=SC2053
      if [[ "$p" == $pattern ]]; then found=yes; break; fi
    done
    expect "the row '$verb $pattern' still names a file of this tree (a renamed file needs its new row)" yes "$found"
  done <<<"$QUICK_TABLE"

  echo "The check of the changed files, on a made-up repository"
  local q="$tmp/quick" base
  q() { env GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1 git -C "$q" -c user.name=self-test -c user.email=self-test@example.invalid "$@"; }
  # Every path here is one the table refuses (one for each row with no wildcard, at least one for each with), or one of no row.
  local refused=(.gitattributes .gitignore web/client/src/api.js web/client/src/AuthViews.jsx web/client/src/App.jsx
    web/client/src/main.jsx web/client/src/ui/Shell.jsx web/client/src/ui/NoAccess.jsx web/client/src/components/viewAs.js
    web/client/src/components/reportQuery.js web/client/src/components/returnRoute.js web/client/src/ui/ViewAsPanel.jsx web/client/src/ui/ViewAsBanner.jsx web/client/src/components/sharing/contentAccess.js docs/runbooks/r.md
    docs/guide/workflow.md docs/design/operating-model.md docs/reference/versions.md docs/.vitepress/config.mts
    docs/.vitepress/theme/note.md docs/package.json docs/package-lock.json docs/roadmap/Tree.vue web/package.json
    web/package-lock.json web/client/index.html web/client/vite.config.js tests/ui/driver.mjs tests/api/a.test.mjs
    platform/src/server.ts proxy/Caddyfile cube/cube.js scripts/verify.sh docker-compose.yml CLAUDE.md README.md)
  local allowed=(web/client/src/pages/Page.jsx web/client/src/styles.css web/client/public/logo.svg tests/web/a.test.mjs
    tests/ui/pages/page.mjs docs/index.md docs/guide/pages.md)
  mkdir "$q"; q init -q -b main
  for p in "${refused[@]}" "${allowed[@]}" "web/client/src/pages/Old.jsx"; do
    mkdir -p "$q/$(dirname "$p")"; printf 'text of %s\n' "$p" >"$q/$p"
  done
  printf 'ignored.txt\n' >"$q/.gitignore"; printf '# made up\n' >"$q/.gitattributes"
  q add -A; q commit -q -m base; base="$(q rev-parse HEAD)"
  fresh() { q reset -q --hard "$base"; q clean -fdxq; }
  page() { printf 'changed\n' >>"$q/web/client/src/pages/Page.jsx"; }
  # checked [since] [target] [table]: quick_check on the made-up repository; sets rc and out.
  checked() {
    rc=0; out="$(quick_check "$q" "${1:-$base}" "${2:---worktree}" "${3:-$QUICK_TABLE}" 2>&1)" || rc=$?
  }
  local short="${base:0:7}"

  page; checked; expect "a changed page is accepted, and printed" "0 yes yes" \
    "$rc $(has_text "Changed since $short") $(has_text '  M  web/client/src/pages/Page.jsx')"
  quick_check "$q" "$base" --worktree "$QUICK_TABLE" >/dev/null 2>&1 || true
  expect "  ... one path, the commit and the target known" "1 $base $base" "$QUICK_N $QUICK_SINCE $QUICK_TARGET"
  for p in "${allowed[@]}"; do
    fresh; page; printf 'changed\n' >>"$q/$p"; checked; expect "a changed $p beside a page is accepted" 0 "$rc"
  done
  for p in "${refused[@]}"; do
    fresh; page; printf '# changed\n' >>"$q/$p"
    checked; expect "a changed $p is refused, by name" "2 yes yes" \
      "$rc $(has_text "refused: $p is not page code") $(has_text "  M  $p"$'\n')"
    checked "" "" "$allow_all"; expect "  ... and let through by a table that allows everything (the control)" 0 "$rc"
  done
  fresh; printf 'new\n' >"$q/web/client/src/pages/New.jsx"; checked
  expect "an untracked page file is accepted" "0 yes" "$rc $(has_text '  A  web/client/src/pages/New.jsx')"
  while IFS='|' read -r p text; do
    fresh; page; mkdir -p "$q/$(dirname "$p")"; printf 'new\n' >"$q/$p"
    checked; expect "an untracked $p is refused ($text)" "2 yes yes" "$rc $(has_text "refused: $p is not page code") $(has_text "  A  $p"$'\n')"
    checked "" "" "$allow_all"; expect "  ... and let through by the control" 0 "$rc"
  done <<'PATHS'
platform/src/x.ts|server code
newfolder/page.jsx|a folder no row names
web/client/src/pages/.gitignore|it changes which files the list holds
web/client/src/.gitattributes|it changes what git exports
docs/notes.txt|under docs/, not Markdown
web/client/.env.example|beside the client's source
PATHS
  fresh; page; printf 'x\n' >"$q/ignored.txt"; checked; expect "a git-ignored file is no part of either list" "0 no" "$rc $(has_text ignored.txt)"
  fresh; page; rm "$q/platform/src/server.ts"; checked; expect "a deleted server file is refused" "2 yes yes" \
    "$rc $(has_text 'refused: platform/src/server.ts is not page code') $(has_text '  D  platform/src/server.ts')"
  checked "" "" "$allow_all"; expect "  ... and let through by the control" 0 "$rc"
  fresh; rm "$q/web/client/src/pages/Old.jsx"; checked; expect "a deleted page file is accepted" "0 yes" "$rc $(has_text '  D  web/client/src/pages/Old.jsx')"
  fresh; mv "$q/platform/src/server.ts" "$q/web/client/src/server.ts"; checked
  expect "a file moved from platform/ into web/client/src/ is refused, with both paths printed" "2 yes yes yes" \
    "$rc $(has_text 'refused: platform/src/server.ts is not page code') $(has_text '  D  platform/src/server.ts') $(has_text '  A  web/client/src/server.ts')"
  checked "" "" "$allow_all"; expect "  ... and let through by the control" 0 "$rc"
  fresh; page; chmod +x "$q/web/client/src/pages/Old.jsx"; checked
  expect "a page file whose mode changed is refused" "2 yes" "$rc $(has_text 'web/client/src/pages/Old.jsx changed its mode or kind (file to exec)')"
  checked "" "" "$allow_all"; expect "  ... under the control too" "2 yes" "$rc $(has_text 'changed its mode')"
  fresh; page; chmod g+w,o-r "$q/web/client/src/pages/Old.jsx"; checked; expect "  ... but no other bit of the mode counts" "0 no" "$rc $(has_text Old.jsx)"
  fresh; page; ln -s ../../../platform/src/server.ts "$q/web/client/src/link.js"; checked
  expect "a symbolic link in web/client/src/ is refused, not followed" "2 yes" "$rc $(has_text 'web/client/src/link.js is not a plain file (link)')"
  checked "" "" "$allow_all"; expect "  ... under the control too" "2 yes" "$rc $(has_text 'is not a plain file (link)')"
  fresh; mv "$q/web/client/src/pages" "$tmp/moved-pages"; ln -s "$tmp/moved-pages" "$q/web/client/src/pages"; checked "" "" "$allow_all"
  expect "a folder replaced by a link to the same files is refused, under the control too" "2 yes" "$rc $(has_text 'is not a plain file (link)')"
  printf 'web/client/src/pages\n' >>"$q/.git/info/exclude"; checked "" "" "$allow_all"
  expect "  ... also when git ignores the link itself and lists only the files behind it" "2 yes" \
    "$rc $(has_text 'web/client/src/pages/Page.jsx is not a plain file (link)')"
  : >"$q/.git/info/exclude"; rm "$q/web/client/src/pages"; mv "$tmp/moved-pages" "$q/web/client/src/pages"
  fresh; page; git init -q "$q/web/client/src/nested"; printf 'x\n' >"$q/web/client/src/nested/x.js"; checked "" "" "$allow_all"
  expect "another repository inside web/client/src/ is refused, under the control too" "2 yes" "$rc $(has_text 'web/client/src/nested/ is not a plain file')"
  rm -rf -- "$q/web/client/src/nested"
  fresh; checked; expect "no difference is refused" "2 yes" "$rc $(has_text "nothing differs from commit $short")"
  checked "" "" "$allow_all"; expect "  ... under the control too" "2 yes" "$rc $(has_text 'nothing differs')"
  fresh; page
  for p in 0123456789abcdef0123456789abcdef01234567 no-such-branch; do
    checked "$p"; expect "an unknown commit ($p) is refused" "2 yes" "$rc $(has_text "--since $p is not a commit of this repository")"
    checked "$p" "" "$allow_all"; expect "  ... under the control too" "2 yes" "$rc $(has_text 'is not a commit')"
  done
  fresh; printf 'changed\n' >>"$q/tests/ui/pages/page.mjs"; checked
  expect "a tests/ui/pages/ file alone is refused" "2 yes" "$rc $(has_text 'no changed path lies under web/client/')"
  fresh; printf 'changed\n' >>"$q/docs/index.md"; checked
  expect "a docs page alone is refused" "2 yes" "$rc $(has_text 'no changed path lies under web/client/')"
  fresh; page; printf 'changed\n' >>"$q/docs/index.md"; printf 'changed\n' >>"$q/tests/ui/pages/page.mjs"; checked
  expect "a page with a docs page and a check is accepted, sorted" "0 docs/index.md|tests/ui/pages/page.mjs|web/client/src/pages/Page.jsx" \
    "$rc $(printf '%s\n' "$out" | sed -n 's/^  M  //p' | paste -sd'|' -)"
  fresh; printf 'x\n' >"$q/web/client/src/pages/two words.jsx"; checked
  expect "a path with a space is one path" "0 yes 1" "$rc $(has_text '  A  web/client/src/pages/two words.jsx') $(printf '%s\n' "$out" | grep -c '^  [AMDT]  ')"
  fresh; mkdir -p "$q/web/client/src/a"$'\n'"platform/src"; printf 'x\n' >"$q/web/client/src/a"$'\n'"platform/src/x.ts"; checked
  expect "a path with a line break is refused, on one line" "2 yes 1" \
    "$rc $(has_text 'holds a line break or another control character') $(printf '%s\n' "$out" | grep -c '^  [AMDT]  ')"

  echo "  (a commit as the target)"
  fresh; page; q commit -qam "a page"; p="$(q rev-parse HEAD)"
  printf 'x\n' >"$q/platform/src/untracked.ts"
  checked "$base" "$p"; expect "a commit that changed a page is accepted, whatever lies in the working tree" "0 no" "$rc $(has_text platform)"
  checked "$p" "$base"; expect "a commit that is no ancestor of the target is refused" "2 yes" "$rc $(has_text 'is not an ancestor of the target')"
  checked "$p" "$base" "$allow_all"; expect "  ... under the control too" "2 yes" "$rc $(has_text 'is not an ancestor')"
  checked "$p" "$p"; expect "a commit against itself is no difference" "2 yes" "$rc $(has_text 'nothing differs')"
  checked "$base" no-such-ref; expect "an unknown target is refused" "2 yes" "$rc $(has_text 'the target no-such-ref is not a commit')"
  q add -A; q commit -qm "a server file"; checked "$base" HEAD
  expect "a commit that also added a server file is refused" "2 yes" "$rc $(has_text 'refused: platform/src/untracked.ts is not page code')"
  q reset -q --hard "$p"; chmod +x "$q/web/client/src/pages/Old.jsx"; ln -s x "$q/web/client/src/l"; q add -A; q commit -qm modes
  checked "$base" HEAD "$allow_all"; expect "a commit with a changed mode and a link is refused, under the control too" "2 yes yes" \
    "$rc $(has_text 'changed its mode or kind') $(has_text 'web/client/src/l is not a plain file (link)')"
  q checkout -q --detach "$base"; q commit -q --allow-empty -m aside; checked "$p"
  expect "with --worktree, a commit that is no ancestor of HEAD is refused" "2 yes" "$rc $(has_text 'is not an ancestor of the target')"

  echo "  (a list or a hash that cannot be read)"
  fresh; page
  # broken <git subcommand> <what it does instead>: quick_check with that one subcommand of git broken.
  broken() {
    local sub="$1" how="$2"
    rc=0
    out="$(git() { case " $* " in *" $sub "*) eval "$how" ;; *) command git "$@" ;; esac; }
      quick_check "$q" "$base" --worktree "$allow_all" 2>&1)" || rc=$?
  }
  broken ls-tree 'return 128'; expect "the commit's files cannot be listed: refused" "2 yes" "$rc $(has_text 'could not be read')"
  broken ls-tree 'command git "$@" | head -c 300; return 128'; expect "  ... nor when only some of them came" "2 yes" "$rc $(has_text 'could not be read')"
  broken ls-tree 'return 0'; expect "  ... nor when the list is empty" "2 yes" "$rc $(has_text 'could not be read')"
  broken ls-files 'return 128'; expect "the working tree's files cannot be listed: refused" "2 yes" "$rc $(has_text "list of the working tree's files could not be read")"
  broken 'ls-files -z --cached' 'command git "$@" | head -z -n 5; return 128'; expect "  ... nor when only some of them came" "2 yes" "$rc $(has_text "list of the working tree's files")"
  broken 'ls-files -z --deleted' 'return 128'; expect "  ... nor when git cannot say which are deleted" "2 yes" "$rc $(has_text 'could not be read')"
  broken ls-files 'return 0'; expect "  ... nor when the list is empty" "2 yes" "$rc $(has_text 'could not be read')"
  broken hash-object 'return 128'; expect "a file cannot be hashed: refused" "2 yes" "$rc $(has_text 'could not be read and hashed')"
  broken hash-object 'command git "$@" | head -n 3'; expect "  ... nor when a hash is missing" "2 yes" "$rc $(has_text 'could not be read and hashed')"
  broken hash-object 'command git "$@" | sed "s/^..../xxxx/"'; expect "  ... nor when it is no hash" "2 yes" "$rc $(has_text 'could not be read and hashed')"
  broken merge-base 'return 128'; expect "git cannot tell whether the commit is an ancestor: refused" "2 yes" "$rc $(has_text 'could not tell')"
  broken nothing ':'; expect "  ... (with nothing broken it is accepted)" 0 "$rc"

  echo "  (the exported files against what was checked)"
  quick_check "$q" "$base" --worktree "$QUICK_TABLE" >/dev/null 2>&1 || true
  copied() { rm -rf -- "$tmp/quick-copy"; mkdir "$tmp/quick-copy"; printf '%s\0' "${QUICK_LIST[@]}" | tar -C "$q" --null --no-recursion -T - -cf - | tar -x -C "$tmp/quick-copy"; }
  copied; run quick_copy_problems "$tmp/quick-copy"; expect "the files as they were checked pass" "0 " "$rc $out"
  printf 'later\n' >>"$tmp/quick-copy/web/client/src/pages/Page.jsx"; run quick_copy_problems "$tmp/quick-copy"
  expect "a file that changed after the check is found" "1 yes" "$rc $(has_text 'for example web/client/src/pages/Page.jsx')"
  copied; printf 'x\n' >"$tmp/quick-copy/more.ts"; run quick_copy_problems "$tmp/quick-copy"; expect "  ... and a file that was not checked" "1 yes" "$rc $(has_text more.ts)"
  copied; rm "$tmp/quick-copy/cube/cube.js"; run quick_copy_problems "$tmp/quick-copy"; expect "  ... and one that is missing" "1 yes" "$rc $(has_text cube.js)"
  copied; chmod +x "$tmp/quick-copy/cube/cube.js"; run quick_copy_problems "$tmp/quick-copy"; expect "  ... and one whose mode changed" "1 yes" "$rc $(has_text cube.js)"
  rm -rf -- "$tmp/quick-copy"; mkdir "$tmp/quick-copy"; run quick_copy_problems "$tmp/quick-copy"; expect "  ... and an empty folder" "1 yes" "$rc $(has_text 'holds no file')"

  echo "The last line of a quick copy (printed by the exit trap)"
  QUICK_SINCE="$base"; QUICK_N=2
  expect "READY only at the end of the run and with status 0" \
    "QUICK COPY READY (no rehearsal; since $short: 2 changed path(s), page code only). 0" "$({ QUICK_DONE=1; quick_verdict 0; echo "$QUICK_RC"; } | paste -sd' ' -)"
  expect "a run that stopped before its end is FAILED, status 0 or not (a signal)" "QUICK COPY FAILED. 1 QUICK COPY FAILED. 1" \
    "$({ QUICK_DONE=0; quick_verdict 0; echo "$QUICK_RC"; quick_verdict 143; echo "$QUICK_RC"; } | paste -sd' ' -)"
  expect "a run that came to its end with another status is FAILED" "QUICK COPY FAILED. 1" "$({ QUICK_DONE=1; quick_verdict 3; echo "$QUICK_RC"; } | paste -sd' ' -)"

  echo "The script run whole, in a made-up repository with a stand-in docker"
  local left m="$tmp/whole/main" sc="$tmp/whole/scratch" bin="$tmp/whole/bin" log="$tmp/whole/docker.log" since folders
  mkdir -p "$m/scripts" "$m/web/client/src/pages" "$m/platform/src" "$sc" "$bin"
  cp "$ROOT/scripts/rehearse-rebuild.sh" "$ROOT/scripts/slots.sh" "$m/scripts/"
  printf 'name: cubebi\nservices:\n  x:\n    container_name: cubebi-x\n' >"$m/docker-compose.yml"
  printf 'page\n' >"$m/web/client/src/pages/Page.jsx"; printf 'server\n' >"$m/platform/src/server.ts"
  # The made-up scripts of the tree: each says that it ran, and fails with the status FAIL_<name> gives.
  # verify with KILL_HOLDER (the file the run's output goes to): it ends the ticket's holder that output names.
  printf '%s\n' '#!/bin/sh' '[ -n "${FAIL_init:-}" ] && exit "$FAIL_init"' 'echo CUBEBI_ALLOWED_HOSTS= >.env' >"$m/scripts/init-env.sh"
  for p in seed-demo seed-users verify test-api test-ui test-restore-runbook; do
    printf '%s\n' '#!/bin/sh' "echo \"RAN $p; created now: 0;\"" "exit \"\${FAIL_$(printf '%s' "$p" | tr - _):-0}\"" >"$m/scripts/$p.sh"
  done
  sed -i '2i [ -z "${KILL_HOLDER:-}" ] || kill -9 "$(sed -n "s/.*(holder process \\([0-9]*\\)).*/\\1/p" "$KILL_HOLDER")"' "$m/scripts/verify.sh"
  chmod +x "$m"/scripts/*.sh
  # docker: writes down every call; `up` is remembered with its folder, which the label query then gives, and leaves one
  # container and one image until `down`. With FAIL_up the build failed: an image, no container. With FAIL_wait the
  # container exists and the start failed. No container can be inspected, as on a tree without one-shot services.
  cat >"$bin/docker" <<'STANDIN'
#!/bin/bash
[ "$1" != info ] || { [ -z "${FAIL_info:-}" ] || exit 1; printf '%s\n%s\n' "$STANDIN_ROOT" "${STANDIN_STATUS-null}"; exit 0; }   # no call that changes anything
printf '%s\n' "$*" >>"$STANDIN_LOG"
P="${STANDIN_PROJECT:-cubebi-rb}"
case " $* " in
  *" config "*) echo '{"name":"'"$P"'","services":{"x":{"container_name":"'"$P"'-x"}}}' ;;
  *" up "*) : >"$STANDIN_LOG.image"; [ -z "${FAIL_up:-}" ] || exit "$FAIL_up"
    printf '%s\n' "$*" | sed 's/.*--project-directory \([^ ]*\) .*/\1/' >"$STANDIN_LOG.up"; echo "Container Started"; exit "${FAIL_wait:-0}" ;;
  *" down "*) rm -f "$STANDIN_LOG.up" "$STANDIN_LOG.image" ;;
  *" ps "*working_dir*) cat "$STANDIN_LOG.up" 2>/dev/null ;;
  *" ps "*"container {{"*) [ ! -e "$STANDIN_LOG.up" ] || echo "container $P-x $P" ;;
  " images "*) [ -z "${FAIL_images:-}" ] || exit 1; [ ! -e "$STANDIN_LOG.image" ] || echo "image $P-x:local -" ;;
  *" inspect "*) exit 1 ;;
esac
exit 0
STANDIN
  # df: the free bytes DF_TMP, DF_DOCKER and DF_CONTAINERD give (500 GB when unset) for TMPDIR, for Docker's data folder and
  # for containerd's. The copy of this script looks for the last one in the made-up $cr: its line is changed, since no
  # variable does that.
  local cr="$tmp/whole/containerd"
  printf '%s\n' '#!/bin/sh' 'for a; do last="$a"; done; echo "Avail"' 'case "$last" in' \
    '"$STANDIN_ROOT") echo " ${DF_DOCKER:-500000000000}" ;;' "'$cr') echo \" \${DF_CONTAINERD:-500000000000}\" ;;" \
    '*) echo " ${DF_TMP:-500000000000}" ;; esac' >"$bin/df"
  expect "containerd's folder is a fixed path in this script, set once" "CONTAINERD_ROOT=/var/lib/containerd" "$(grep '^ *CONTAINERD_ROOT=' "$ROOT/scripts/rehearse-rebuild.sh")"
  sed -i "s|^CONTAINERD_ROOT=.*|CONTAINERD_ROOT='$cr'|" "$m/scripts/rehearse-rebuild.sh"; mkdir "$cr"
  printf '#!/bin/sh\nexit 0\n' >"$bin/ss"; chmod +x "$bin/docker" "$bin/ss" "$bin/df"
  # The runs below use the names of real slots, so the stand-in is proved first; if it is not the docker they would run, the
  # self-test stops.
  STANDIN_LOG="$log" slot_stub_is_docker "$bin:$PATH" "$log" "$bin/docker" ||
    { echo "rehearse-rebuild: --self-test stopped: the stand-in $bin/docker is not the docker the whole runs would use (cannot be run, or another docker comes first); none of them was run" >&2; exit 2; }
  mkdir "$tmp/whole/docker-root"
  m() { env GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1 git -C "$m" -c user.name=self-test -c user.email=self-test@example.invalid "$@"; }
  m init -q -b main; m add -A; m commit -q -m base; since="$(m rev-parse HEAD)"
  # whole <variables, or -> <arguments>: the made-up repository's own script; sets rc, out, folders (the copies' folders
  # after it) and calls (how often docker was asked, "docker info" left out). It runs in slot $WS (0 when unset), from that
  # slot's checkout, with $sc as its scratch folder.
  local calls WS="" wout="$tmp/whole/out"
  whole() {
    local vars=() w="$m${WS:+-slot$WS}"; [ "$1" = - ] || read -r -a vars <<<"$1"; shift
    : >"$log"; rc=0
    (cd "$w" && env -i PATH="$bin:$PATH" HOME="$tmp" TMPDIR="$sc" CUBEBI_SLOT="${WS:-0}" STANDIN_LOG="$log" STANDIN_PROJECT="cubebi-rb$WS" \
      STANDIN_ROOT="$tmp/whole/docker-root" GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1 "${vars[@]}" \
      ./scripts/rehearse-rebuild.sh "$@" >"$wout" 2>&1 </dev/null) || rc=$?
    out="$(cat "$wout")"
    folders="$(ls "$sc" | paste -sd' ' -)"; calls="$(wc -l <"$log")"
  }
  # block: which of its lines the KEEP=1 block holds: the first, then the commands of verify.sh and of each test, and --remove.
  block() {
    local b="${out#*$'\n'KEEP=1: }" w; [ "$b" != "$out" ] || { echo none; return; }
    case "$b" in "the copy is left running."*) printf 'running' ;; *) printf '%s' "${b%%$'\n'*}" ;; esac
    for w in verify test-api test-ui test-restore-runbook; do case "$b" in *"./scripts/$w.sh"*) printf ' %s' "$w" ;; esac; done
    case "$b" in *"./scripts/rehearse-rebuild.sh --remove"*) echo " --remove" ;; *) echo ;; esac
  }
  # last_line: the last line that is not empty before the KEEP=1 block (or of the whole output without one).
  last_line() { printf '%s\n' "$out" | sed '/^KEEP=1: /,$d' | grep -v '^$' | tail -n 1; }
  printf 'changed\n' >>"$m/web/client/src/pages/Page.jsx"
  whole - --quick --since "$since" --worktree
  expect "without KEEP=1: exit 2, docker never asked, no folder" "2 yes 0 " "$rc $(has_text 'needs KEEP=1') $calls $folders"
  printf 'x\n' >"$m/platform/src/x.ts"
  whole KEEP=1 --quick --since "$since" --worktree
  expect "a planted server file: exit 2 and its name, docker never asked, no folder" "2 yes 0 " \
    "$rc $(has_text 'refused: platform/src/x.ts is not page code') $calls $folders"
  expect "  ... and neither of a quick copy's last lines" "no" "$(has_text 'QUICK COPY')"
  rm "$m/platform/src/x.ts"
  whole KEEP=1 --quick --since "$since" --worktree
  expect "a changed page: exit 0 and the last line before the KEEP=1 block" \
    "0 QUICK COPY READY (no rehearsal; since ${since:0:7}: 1 changed path(s), page code only)." "$rc $(last_line)"
  expect "  ... both seeds and verify.sh ran, in that order, and nothing after them" "seed-demo seed-users seed-users verify" \
    "$(printf '%s\n' "$out" | sed -n 's/^RAN \([a-z-]*\);.*/\1/p' | paste -sd' ' -)"
  expect "  ... the copy stays, with the changed page; the command of the browser checks follows; no rehearsal's line" "changed yes no" \
    "$(tail -n 1 "$sc/$folders/web/client/src/pages/Page.jsx") $(case "${out#*QUICK COPY READY}" in *"CUBEBI_SLOT=0 ./scripts/test-ui.sh"*) echo yes ;; *) echo no ;; esac) $(has_text REHEARSAL)"
  p="$folders"; printf 'x\n' >"$m/platform/src/x.ts"
  whole KEEP=1 --quick --since "$since" --worktree
  expect "a refusal while that copy stands leaves it alone" "2 0 $p" "$rc $calls $folders"
  rm "$m/platform/src/x.ts"
  while IFS='|' read -r want p left text; do
    rm -rf -- "${sc:?}" "$log.up" "$log.image"; mkdir "$sc"
    whole "KEEP=1 $want" --quick --since "$since" --worktree
    hit="$([ -n "$folders" ] && echo kept || echo none)"
    expect "$text: exit 1 and QUICK COPY FAILED., no other last line" "1 QUICK COPY FAILED. no no $p" \
      "$rc $(last_line) $(has_text REHEARSAL) $(has_text 'QUICK COPY READY') $hit"
    expect "  ... its KEEP=1 block" "$left" "$(block)"
  done <<'WAYS'
FAIL_verify=3|kept|running verify --remove|verify.sh failed
FAIL_seed_users=1|kept|running verify --remove|the demo users' seed failed
FAIL_seed_demo=7|kept|running verify --remove|the demo dashboard's seed failed (the script ends there, set -e)
FAIL_wait=1|kept|running verify --remove|the start failed with a container made (it ends in die)
FAIL_up=1|none|the failed quick copy has no container. Left of it: image cubebi-rb-x:local --remove|the build failed, no container made
FAIL_up=1 FAIL_images=1|none|what is left of the failed quick copy could not be read from Docker. --remove|the build failed and Docker no longer answers
FAIL_init=5|none|none|the secrets could not be made, before anything started
WAYS
  rm -rf -- "${sc:?}" "$log.up" "$log.image"; mkdir "$sc"
  m commit -qam "a page"; whole KEEP=1 --quick --since "$since"
  expect "a commit as the target (HEAD by default)" "0 QUICK COPY READY (no rehearsal; since ${since:0:7}: 1 changed path(s), page code only)." "$rc $(last_line)"
  expect "  ... its KEEP=1 block has every command" "running verify test-api test-ui test-restore-runbook --remove" "$(block)"
  whole KEEP=1 --quick --since HEAD --worktree; expect "nothing changed since the commit: exit 2" "2 yes 0" "$rc $(has_text 'nothing differs') $calls"
  whole - --worktree
  expect "a normal run is still a rehearsal, with every step" "0 REHEARSAL PASSED. seed-demo seed-users seed-users verify test-api test-ui test-restore-runbook" \
    "$rc $(printf '%s\n' "$out" | grep -x 'REHEARSAL [A-Z]*\.') $(printf '%s\n' "$out" | sed -n 's/^RAN \([a-z-]*\);.*/\1/p' | paste -sd' ' -)"
  expect "  ... and removes its copy" " no" "$folders $(has_text 'QUICK COPY')"
  whole FAIL_verify=3 --worktree; expect "  ... its failure keeps its own status and line" "3 yes" "$rc $(has_text 'REHEARSAL FAILED.')"
  while IFS='|' read -r want p text; do
    whole "KEEP=1 $want" --worktree
    expect "a normal run with KEEP=1, $text: its block has every command, as before" "$p running verify test-api test-ui test-restore-runbook --remove" "$rc $(block)"
  done <<'NORMAL'
FAIL_verify=0|0|passed
FAIL_test_ui=2|2|a step that ended with 2 (a status that is no refusal here)
NORMAL
  rm -rf -- "${sc:?}" "$log.up" "$log.image"; mkdir "$sc"
  whole "KEEP=1 FAIL_up=1" --worktree
  expect "  ... and after a build that failed, unchanged too" "1 running test-api test-ui --remove" "$rc $(block)"

  echo "Tickets and free disk, the script run whole in slots 0, 1 and 9 (plan 1.1 package 12)"
  rm -f "$log.up" "$log.image"; m worktree add -q --detach "$m-slot1" HEAD; m worktree add -q --detach "$m-slot9" HEAD
  local sl td="$tmp/whole/tickets" gb=1000000000
  # at <slot>: the next runs are in that slot, with its own empty scratch folder.
  at() { WS="${1#0}"; sc="$tmp/whole/$([ "$1" = 0 ] && echo scratch || echo "slot$1")"; rm -rf -- "${sc:?}"; mkdir "$sc"; }
  # no_tickets: the tickets folder is gone (it may have been made read-only).
  no_tickets() { [ ! -e "$td" ] || chmod 755 "$td"; rm -rf -- "${td:?}"; }
  for sl in 1 9; do
    at "$sl"
    # "read-only" is an empty folder of mode 555; "links" holds only links named by a number, to a file outside it.
    for text in missing empty read-only links; do
      no_tickets; [ "$text" = missing ] || { mkdir "$td"; : >"$td/notes.txt"; }
      [ "$text" != read-only ] || chmod 555 "$td"
      [ "$text" != links ] || { : >"$tmp/whole/outside"; ln -s ../outside "$td/1"; ln -s ../outside "$td/3"; }
      whole - --worktree
      expect "slot $sl, tickets folder $text: exit 2, 'Nothing was done', the line that makes it, no docker call, no folder" "2 yes yes 0 " \
        "$rc $(has_text 'Nothing was done.') $(has_text "The orchestrator makes it: mkdir -p $td && ") $calls $folders"
      [ "$text" != links ] || continue
      p="$(printf '%s\n' "$out" | sed -n 's/.* The orchestrator makes it: \(.*\)\. Nothing was done\.$/\1/p')"
      rc=0; bash -c "${p:-false}" || rc=$?
      expect "  ... and that line, run as it stands, makes six tickets, files 444 in a folder 555" "0 6 444 555" \
        "$rc $(ticket_files "$td" | wc -l) $(stat -c %a "$td"/[1-6] | sort -u | paste -sd, -) $(stat -c %a "$td")"
    done
    no_tickets; mkdir "$td"
    whole KEEP=1 --upgrade-from HEAD --worktree; expect "  ... --upgrade-from is refused too" "2 yes 0 " "$rc $(has_text 'holds no ticket') $calls $folders"
    printf 'changed\n' >>"$m-slot$sl/web/client/src/pages/Page.jsx"
    whole KEEP=1 --quick --since HEAD --worktree
    expect "  ... and --quick, with neither of its last lines" "2 yes no 0 " "$rc $(has_text 'holds no ticket') $(has_text 'QUICK COPY') $calls $folders"
    whole - --remove; expect "  ... but --remove asks for none" "0 yes" "$rc $(has_text 'No rehearsal copy found')"
  done
  at 0
  for text in missing empty; do
    no_tickets; [ "$text" = missing ] || mkdir "$td"
    whole - --worktree; expect "slot 0, tickets folder $text: it says 'no cap' and passes" "0 yes yes" "$rc $(has_text 'no cap') $(has_text 'REHEARSAL PASSED.')"
  done
  # From here on the tickets are as the orchestrator makes them: files 444 in a folder 555.
  mkdir -p "$td"; (cd "$td" && touch 1 2 3 4 5 6 && chmod 444 1 2 3 4 5 6 && chmod 555 .)
  for sl in 0 1 9; do
    at "$sl"; whole - --worktree
    expect "slot $sl with read-only tickets: one is taken, the run passes, and no word of a lost one" "0 yes yes no" \
      "$rc $(has_text 'Ticket 1 of 6 taken') $(has_text 'REHEARSAL PASSED.') $(has_text 'Ticket lost')"
    rc=0; until_true 5 ticket_free "$td/1" || rc=$?; expect "  ... and is free again after it" 0 "$rc"
  done
  at 1; whole "KILL_HOLDER=$wout" --worktree
  expect "the holder ended during the run: the line before the last one says so; verdict and exit status stay" \
    "0 Ticket lost: REHEARSAL PASSED." "$rc $(printf '%s\n' "$out" | grep -B1 -x 'REHEARSAL PASSED.' | cut -c1-17 | sed 's/^Ticket lost:.*/Ticket lost:/' | paste -sd' ' -)"
  at 1; whole "KILL_HOLDER=$wout FAIL_verify=3" --worktree
  expect "  ... a failed run too" "3 yes yes" "$rc $(has_text 'Ticket lost') $(has_text 'REHEARSAL FAILED.')"
  at 1; whole "KEEP=1 KILL_HOLDER=$wout" --quick --since HEAD --worktree
  expect "  ... and a quick copy, whose last line is the last one still" "0 1 QUICK COPY READY" \
    "$rc $(printf '%s\n' "$out" | grep -c '^Ticket lost') $(last_line | cut -c1-16)"
  rm -f "$log.up" "$log.image"
  # Free disk: under, at and above each line, for TMPDIR, for Docker's data folder and for containerd's (read only when docker
  # info names its snapshotter: ON).
  local on='STANDIN_STATUS=[["driver-type","io.containerd.snapshotter.v1"]]' other='STANDIN_STATUS=[["Backing_Filesystem","extfs"]]'
  while read -r sl want p text; do
    at "$sl"; p="${p/#ON,/$on }"; p="${p/#OTHER,/$other }"; whole "$p" --worktree
    if [ "$want" = 0 ]; then expect "slot $sl with $p ($text): goes on" "0 yes" "$rc $(has_text 'REHEARSAL PASSED.')"
    else expect "slot $sl with $p ($text): refused, nothing done" "2 yes yes 0 " "$rc $(has_text 'Nothing was done.') $(has_text "GB free, under the $([ "$sl" = 0 ] && echo 20 || echo 200) GB") $calls $folders"; fi
  done <<WAYS
1 2 DF_TMP=$((200 * gb - 1)) one byte under
1 0 DF_TMP=$((200 * gb)) at the line
1 0 DF_TMP=$((201 * gb)) above
9 2 DF_DOCKER=$((200 * gb - 1)) one byte under
9 0 DF_DOCKER=$((200 * gb)) at the line
0 2 DF_TMP=$((20 * gb - 1)) one byte under
0 0 DF_TMP=$((20 * gb)) at the line
0 0 DF_DOCKER=$((21 * gb)) above
0 2 DF_DOCKER=$((20 * gb - 1)) one byte under
1 2 ON,DF_CONTAINERD=$((200 * gb - 1)) one byte under
9 0 ON,DF_CONTAINERD=$((200 * gb)) at the line
0 2 ON,DF_CONTAINERD=$((20 * gb - 1)) one byte under
1 2 ON,DF_DOCKER=$((200 * gb - 1)) one byte under in Docker's own folder
1 0 DF_CONTAINERD=1 no storage status, so containerd's folder does not count
1 0 OTHER,DF_CONTAINERD=1 another storage driver, so containerd's folder does not count
WAYS
  for p in DF_TMP=- DF_DOCKER=lots DF_TMP=-5 FAIL_info=1 "STANDIN_ROOT=" "STANDIN_STATUS=" "$on DF_CONTAINERD=-"; do
    at 1; whole "$p" --worktree
    expect "slot 1 with a size that cannot be read ($p): refused" "2 yes yes 0 " "$rc $(has_text 'could not be read') $(has_text 'Nothing was done.') $calls $folders"
  done
  at 1; whole "STANDIN_ROOT=$tmp/whole/not-here" --worktree
  expect "a data folder that is not on this host (Docker in a virtual machine): said, not checked" "0 yes" "$rc $(has_text "folder $tmp/whole/not-here is not on this host")"
  # A folder whose state cannot be read is not one that is absent: below a file, below a folder that may not be entered (the
  # superuser may enter every one), and a link that leads nowhere. By turns it is Docker's folder and containerd's.
  local shut="$tmp/whole/shut" states=(below-a-file broken-link)
  : >"$tmp/whole/file"; ln -s "$tmp/whole/nowhere" "$tmp/whole/broken-link"; mkdir -p "$shut/docker"
  [ "$(id -u)" = 0 ] || states+=(below-a-shut-folder)
  for text in "${states[@]}"; do
    case "$text" in below-a-file) p="$tmp/whole/file/docker" ;; broken-link) p="$tmp/whole/broken-link" ;; *) p="$shut/docker"; chmod 0 "$shut" ;; esac
    at 1; whole "STANDIN_ROOT=$p" --worktree
    expect "Docker's data folder cannot be seen ($text): refused, not taken for absent" "2 yes yes no 0 " \
      "$rc $(has_text "whether $p is on this host could not be read") $(has_text 'Nothing was done.') $(has_text 'is not on this host:') $calls $folders"
    sed -i "s|^CONTAINERD_ROOT=.*|CONTAINERD_ROOT='$p'|" "$m-slot1/scripts/rehearse-rebuild.sh"
    at 1; whole "$on" --worktree
    expect "  ... the same for containerd's folder" "2 yes yes no 0 " \
      "$rc $(has_text "whether $p is on this host could not be read") $(has_text 'Nothing was done.') $(has_text 'is not on this host:') $calls $folders"
    sed -i "s|^CONTAINERD_ROOT=.*|CONTAINERD_ROOT='$cr'|" "$m-slot1/scripts/rehearse-rebuild.sh"; chmod 755 "$shut"
  done
  rm -r -- "${cr:?}"; at 1; whole "$on" --worktree
  expect "containerd's folder does not exist: said, not checked" "0 yes" "$rc $(has_text "folder $cr is not on this host")"
  no_tickets
  at 1; whole "DF_TMP=1" --remove; expect "--remove asks for no disk" 0 "$rc"
}

# until_true <seconds> <command...>: tries it until it is true; ticket_free <file>: nobody holds that ticket.
until_true() { local end=$((SECONDS + $1)); shift; until "$@"; do [ "$SECONDS" -lt "$end" ] || return 1; sleep 0.1; done; }
ticket_free() { flock -n "$1" true; }

# self_test_tickets: the ticket functions among real processes. Called by self_test, whose $tmp and expect it uses.
self_test_tickets() {
  local d="$tmp/t-scratch/tickets" k pids=() kids=() rc out
  mkdir -p "$d"; (cd "$d" && touch 1 2 3 4 5 6 notes.txt); mkdir "$d/7"
  said() { grep -q "$2" "$tmp/taker$1" 2>/dev/null; }
  # taker <n> <seconds to wait>: a shell of its own that takes a ticket, starts a child that outlives it and waits.
  taker() {
    ( SLOT=1; take_ticket "$d" "$2" 1; sleep 120 </dev/null >/dev/null 2>&1 & echo $! >"$tmp/kid$1"; wait "$!" ) >"$tmp/taker$1" 2>&1 &
    pids[$1]=$!
  }
  echo "Tickets: seven takers, six tickets"
  for k in 1 2 3 4 5 6; do taker "$k" 60; done
  for k in 1 2 3 4 5 6; do until_true 10 said "$k" '^Ticket ' || true; done
  expect "six takers hold the six tickets, one each" "1 2 3 4 5 6" "$(sed -n 's/^Ticket \([0-9]*\) of 6 taken.*/\1/p' "$tmp"/taker[1-6] | sort -n | paste -sd' ' -)"
  taker 7 60; until_true 10 said 7 'waiting for one (0 minute(s) so far)' || true
  expect "the seventh waits, and says so" "yes no" "$(said 7 'All 6 tickets' && echo yes || echo no) $(said 7 '^Ticket ' && echo yes || echo no)"
  rc=0; out="$( (SLOT=1; trap ticket_note EXIT; take_ticket "$d" 1 1) 2>&1)" || rc=$?
  expect "one that waited its whole time ends with exit 2 and 'Nothing was done', and speaks of no lost ticket" "2 yes" \
    "$rc $(case "$out" in *"Ticket lost"*) echo no ;; *"waiting for one"*"came free in"*"Nothing was done.") echo yes ;; *) echo no ;; esac)"
  k="$(sed -n 's/^Ticket \([0-9]*\) of 6.*/\1/p' "$tmp/taker3")"
  kill -9 "${pids[3]}"; wait "${pids[3]}" 2>/dev/null || true; until_true 10 said 7 '^Ticket ' || true
  expect "a taker ended with kill -9, its child still running: the seventh has its ticket" "$k yes" \
    "$(sed -n 's/^Ticket \([0-9]*\) of 6.*/\1/p' "$tmp/taker7") $(kill -0 "$(cat "$tmp/kid3")" 2>/dev/null && echo yes || echo no)"
  k="$(sed -n 's/.*(holder process \([0-9]*\)).*/\1/p' "$tmp/taker7")"
  kill -TERM "$k"; kill -INT "$k"; sleep 0.6
  expect "a holder does not end by the signals a stopped run gets with it" yes "$(kill -0 "$k" 2>/dev/null && echo yes || echo no)"
  for k in 1 2 4 5 6 7; do kill -9 "${pids[$k]}" 2>/dev/null || true; done
  wait "${pids[@]}" 2>/dev/null || true
  for k in 1 2 3 4 5 6; do until_true 5 ticket_free "$d/$k" || out="ticket $k is still held"; done
  expect "all takers gone: every ticket is free, though their children run on" "yes 7" \
    "$(case "$out" in *"still held"*) echo no ;; *) echo yes ;; esac) $(for k in 1 2 3 4 5 6 7; do kill -0 "$(cat "$tmp/kid$k")" 2>/dev/null && echo x; done | grep -c x)"
  ( SLOT=1; take_ticket "$d" 5 1; sleep 120 </dev/null >/dev/null 2>&1 & echo $! >"$tmp/kid8" ) >"$tmp/taker8" 2>&1
  rc=0; until_true 2 ticket_free "$d/1" || rc=$?
  expect "a script that ends with a child still running has given its ticket back" "0 yes" "$rc $(kill -0 "$(cat "$tmp/kid8")" 2>/dev/null && echo yes || echo no)"
  ( exec {k}<"$d/1"; flock -n "$k"; sleep 120 </dev/null >/dev/null 2>&1 & echo $! >"$tmp/kid9" )
  rc=0; until_true 2 ticket_free "$d/1" || rc=$?
  expect "  ... the control: a handle the script opened itself is kept by that child" 1 "$rc"
  mapfile -t kids < <(cat "$tmp"/kid[1-9]); kill "${kids[@]}" 2>/dev/null || true
  chmod 0 "$d/1"
  if [ "$(id -u)" != 0 ]; then
    rc=0; out="$( (SLOT=1; trap ticket_note EXIT; take_ticket "$d" 5 1) 2>&1)" || rc=$?
    expect "a ticket that cannot be opened: refused, not waited for" "2 yes" "$rc $(case "$out" in *"Ticket lost"*) echo no ;; *"could not be opened or locked"*"Nothing was done."*) echo yes ;; *) echo no ;; esac)"
  fi
  chmod 644 "$d/1"
  # A link is no ticket: it would hold a file outside the folder, for as long as the run takes.
  : >"$tmp/t-scratch/outside"; ln -s ../outside "$d/8"
  expect "a link named by a number is no ticket" "$(printf '%s\n' "$d"/[1-6])" "$(ticket_files "$d")"
  out="$(timeout 10 python3 -I -c "$TICKET_PY" "$$" 1 1 "$d/8" 2>&1)" || true
  expect "  ... and a holder that is given one (put there after the list was made) does not follow it" yes \
    "$(case "$out" in "error $d/8: "*) echo yes ;; *) echo "no: $out" ;; esac)"
  rm "$d/8"
  # As the orchestrator makes them: files 444 in a folder 555.
  chmod 444 "$d"/[1-6]; chmod 555 "$d"
  rc=0; out="$( (SLOT=1; take_ticket "$d" 5 1; flock -n "$d/1" true && echo free || echo held) 2>&1)" || rc=$?
  expect "a ticket is taken and held from read-only files in a read-only folder" "0 1 held" \
    "$rc $(printf '%s\n' "$out" | sed -n 's/^Ticket \([0-9]*\) of 6 taken.*/\1/p') ${out##*$'\n'}"
  chmod 755 "$d"; chmod 644 "$d"/[1-6]
}

# ---------------------------------------------------------------------------------------------------------------
# Self-test: the folder test, the textual guards and the file list, on made-up folders and a throwaway repository.
# It runs no Docker command. Only self_test_quick calls a script: a copy of this one in a made-up repository, with a
# stand-in docker.
self_test() {
  unset GIT_DIR GIT_INDEX_FILE GIT_WORK_TREE GIT_OBJECT_DIRECTORY GIT_ALTERNATE_OBJECT_DIRECTORIES GIT_COMMON_DIR
  local passes=0 failures=0 rc out p
  tmp="$(realpath "$(mktemp -d "$TMP_BASE/cubebi-rehearsal-selftest.XXXXXX")")"
  # The cases below are written for slot 0's names; the slot cases at the end switch to slots 1 and 2 (functions only).
  slot_names 0
  # A case makes a folder read-only, or shuts one: the way is opened first.
  trap 'chmod -R u+rwX -- "$tmp" 2>/dev/null || true; rm -rf -- "$tmp"' EXIT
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
  run tmp_base_ok "$tmp/mainco-slot4/slot1"; expect "TMPDIR inside slot 4's worktree is refused" 1 "$rc"
  run tmp_base_ok "$tmp/mainco-slot9"; expect "TMPDIR = slot 9's worktree is refused" 1 "$rc"
  run tmp_base_ok "$tmp/mainco-slot10/slot1"; expect "a folder beside them that is no slot's (mainco-slot10) passes" 0 "$rc"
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

  echo "Committed sources under a private caller umask"
  mkdir -p "$tmp/repo/db/init"
  printf '#!/bin/sh\nexit 0\n' >"$tmp/repo/db/init/start.sh"
  chmod 755 "$tmp/repo/db/init/start.sh"
  "${g[@]}" add db/init/start.sh
  "${g[@]}" commit -q -m mounted-source
  out="$(
    umask 077
    mkdir "$tmp/committed"
    ROOT="$tmp/repo" export_commit HEAD "$tmp/committed"
    touch "$tmp/committed/private-after"
    stat -c %a "$tmp/committed" "$tmp/committed/db/init" "$tmp/committed/db/init/start.sh" \
      "$tmp/committed/tracked.txt" "$tmp/committed/private-after" | paste -sd' ' -
  )"
  expect "the mounted source is readable and executable, the root and subsequent files stay private" \
    "700 755 755 644 600" "$out"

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
  local replaced="${after/id1 h1 sha256:i1/id9 h9 sha256:i9}"
  rc=0; upgrade_report "$before" "$replaced" "pin1 time1" "pin2 time1" >/dev/null 2>&1 || rc=1
  expect "a changed Cube Store digest can replace the container on the same data volume" 0 "$rc"
  rc=0; upgrade_report "$before" "$replaced" "pin1 time1" "pin1 time1" >/dev/null 2>&1 || rc=1
  expect "a replacement with an unchanged pin fails" 1 "$rc"
  rc=0; upgrade_report "$before" "$after" "pin1 time1" "pin2 time1" >/dev/null 2>&1 || rc=1
  expect "a changed pin with no replacement fails" 1 "$rc"
  rc=0; upgrade_report "$before" "$replaced" "pin1 time1" "pin2 time2" >/dev/null 2>&1 || rc=1
  expect "a different volume fails even when the pin changed" 1 "$rc"
  rc=0; upgrade_report "$before" "$replaced" "pin1 time1" "" >/dev/null 2>&1 || rc=1
  expect "missing volume evidence fails" 1 "$rc"
  rc=0; recreation_report "$before" "${after#*$'\n'}" >/dev/null 2>&1 || rc=1
  expect "a missing Cube Store fails" 1 "$rc"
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
  local k
  for k in 18590 18599 18640 18649; do
    sed "s/127\.0\.0\.1:18560/127.0.0.1:$k/" "$tmp/s1/docker-compose.yml" >"$tmp/s1-port9.yml"
    run check_text "$tmp/s1-port9.yml"; expect "slot 1's file with the port $k of slot $(((k - 18550) / 10)) is refused as another slot's" "1 yes" \
      "$rc $(case "$out" in *"another slot's subnet or ports"*"127.0.0.1:$k"*) echo yes ;; *) echo no ;; esac)"
  done
  for k in 18540 18549 18650; do
    { cat "$tmp/s1/docker-compose.yml"; printf '# 127.0.0.1:%s\n' "$k"; } >"$tmp/s1-none.yml"
    run check_text "$tmp/s1-none.yml"; expect "the port $k is no slot's: not taken for another slot's" "0 " "$rc $out"
  done
  { cat "$tmp/s1/docker-compose.yml"; printf '  extra:\n    name: cubebi-rb2-pgdata\n'; } >"$tmp/s1-name.yml"
  run check_text "$tmp/s1-name.yml"; expect "slot 1's file naming a volume of slot 2's copy is refused" 1 "$rc"
  run resolved_problems "$tmp" < <(resolved_json '{"KC_URL":"http://127.0.0.1:18560/auth"}')
  expect "a resolved configuration of slot 1 with its own address passes" 0 "$rc"
  for value in "http://127.0.0.1:18570/auth" "http://localhost:18550" "http://[::1]:18586" "http://127.0.0.1:18590/auth" \
    "http://localhost:18646" "http://[::1]:18649"; do
    run resolved_problems "$tmp" < <(resolved_json "{\"KC_URL\":\"$value\"}")
    expect "an environment value naming another slot's copy address ($value) is refused in slot 1" "1 yes" \
      "$rc $(case "$out" in *"names another slot"*) echo yes ;; *) echo no ;; esac)"
  done
  for value in "http://127.0.0.1:18549" "http://127.0.0.1:18650" "x185901" "18590"; do
    run resolved_problems "$tmp" < <(resolved_json "{\"KC_URL\":\"$value\"}")
    expect "a value that is no copy's address ($value) passes" "0 " "$rc $out"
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
  # Slots 5, 6 and 8: their .111, .131 and .171 begin like slot 0's .11, .13 and .17.
  for k in 5 6 8; do
    slot_names "$k"; mkdir "$tmp/s$k"; cp "$ROOT/docker-compose.yml" "$tmp/s$k/docker-compose.yml"; rename_tree "$tmp/s$k"
    run check_text "$tmp/s$k/docker-compose.yml"; expect "slot $k's renamed compose file passes for slot $k" 0 "$rc"
    run check_text "$tmp/t/docker-compose.yml"; expect "  ... slot 0's is refused there" 1 "$rc"
    sed 's/10\.246\.'"$OCTET"'\./10.246.11./' "$tmp/s$k/docker-compose.yml" >"$tmp/s$k-net.yml"
    run check_text "$tmp/s$k-net.yml"; expect "  ... and its own with slot 0's subnet alone" "1 yes" "$rc $(case "$out" in *"another slot's subnet or ports"*) echo yes ;; *) echo no ;; esac)"
    p="$OCTET"; slot_names 0
    run check_text "$tmp/s$k/docker-compose.yml"; expect "  ... slot $k's is refused in slot 0" 1 "$rc"
    sed 's/10\.246\.11\./10.246.'"$p"'./' "$tmp/t/docker-compose.yml" >"$tmp/s0-net$k.yml"
    run check_text "$tmp/s0-net$k.yml"; expect "  ... and slot 0's own with the subnet .$p alone" "1 yes" "$rc $(case "$out" in *"another slot's subnet or ports"*) echo yes ;; *) echo no ;; esac)"
  done
  # Planted folders of other slots in one scratch folder: each slot's stray-folder search finds only its own.
  local sb="$tmp/strays" d
  mkdir "$sb"
  for k in $SLOT_ALL; do
    d="$sb/cubebi-rehearsal$(slot_sfx "$k")-Pl000$k"; mkdir "$d"
    slot_names "$k"; cp "$ROOT/docker-compose.yml" "$d/docker-compose.yml"; rename_tree "$d"
  done
  for k in $SLOT_ALL; do
    slot_names "$k"
    expect "slot $k's stray-folder search finds only its own planted folder" "cubebi-rehearsal$(slot_sfx "$k")-Pl000$k" \
      "$(TMP_BASE="$sb"; OWN_DIRS=(); stray_dirs | xargs -r -n1 basename | paste -sd' ' -)"
  done
  slot_names 2
  run dir_shape_ok "$sb/cubebi-rehearsal1-Pl0001"; expect "slot 2's folder test refuses slot 1's folder" 1 "$rc"
  run remove_dir "$sb/cubebi-rehearsal1-Pl0001" found; expect "  ... and slot 2 never deletes it" 1 "$rc"
  [ -d "$sb/cubebi-rehearsal1-Pl0001" ] && rc=0 || rc=1; expect "  ... it still exists" 0 "$rc"
  slot_names "$SLOT"

  self_test_tickets
  self_test_quick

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
  if [ "$quick" = 1 ]; then
    echo "== 0. Check the changed files (a quick copy is for page code only)"
    if [ "$worktree" = 1 ]; then A_TARGET=--worktree; else A_TARGET="${ref:-HEAD}"; fi
    quick_check "$ROOT" "$since" "$A_TARGET" "$QUICK_TABLE" || exit 2
    machine_ready   # a refusal here is still one before anything was done: exit 2, no last line of a quick copy
    QUICK=1   # from here every way out prints one of the two last lines (quick_verdict, in the exit trap)
    if [ "$worktree" = 0 ]; then A_COMMIT="$QUICK_TARGET"; A_SRC="commit ${A_COMMIT:0:7}"; fi
  elif [ "$worktree" = 0 ]; then
    A_COMMIT="$(resolve_commit "${ref:-HEAD}")"; A_SRC="commit ${A_COMMIT:0:7}"
  fi
  if [ "$quick" = 0 ]; then machine_ready; fi
  new_tree; A="$NEW_TREE"
  echo "== 1. Export the $A_SRC to $A"
  if [ "$worktree" = 0 ]; then export_commit "$A_COMMIT" "$A"
  elif [ "$quick" = 1 ]; then export_checked "$A"
  else export_worktree "$A"; fi
  if [ "$quick" = 1 ]; then
    why="$(quick_copy_problems "$A")" || die "$why. Nothing was started."
    echo "The exported files are the ones that were checked."
  fi
  echo "== 2. Rename resources and check the rename"
  prepare_tree "$A" new
else
  A_COMMIT="$(resolve_commit "$from")"
  B_SRC="working tree"
  if [ "$worktree" = 0 ]; then B_COMMIT="$(resolve_commit "${ref:-HEAD}")"; B_SRC="commit ${B_COMMIT:0:7}"; fi
  machine_ready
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
  old_store="$(store_state "$A")" || die "the original Cube Store image or data volume could not be verified."
  start_tree "$B" --remove-orphans
  new_store="$(store_state "$B")" || die "the upgraded Cube Store image or data volume could not be verified."
  upgrade_report "$before_ids" "$(container_ids)" "$old_store" "$new_store" || status=1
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
  if [ "$quick" = 1 ]; then
    QUICK_DONE=1   # the end of a quick copy: no API, browser, restore or refusal tests, and no rehearsal's last line
    exit "$status"
  fi
  echo "== 6. API tests"
  api_test_tree "$A" || status=$?
  echo "== 6b. Browser checks"
  ui_test_tree "$A" || status=$?
  echo "== 7. Restore runbook test"
  restore_test_tree "$A" || status=$?
  echo "== 8. Refusal cases of the deployed-configuration checks"
  refusal_cases "$A" || status=$?
fi

ticket_note
if [ "$status" -eq 0 ]; then echo "REHEARSAL PASSED."; else echo "REHEARSAL FAILED."; fi
exit "$status"
