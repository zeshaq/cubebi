#!/usr/bin/env bash
# Fingerprint of the repository and the stack, taken by the orchestrator before and after every sub-agent, so
# that what a sub-agent changed is checked rather than trusted (docs/design/operating-model.md, "Guards").
#
#   ./scripts/agent-fingerprint.sh capture <file> [--repo <worktree>] [--slot N] [--slot-log <log>]
#   ./scripts/agent-fingerprint.sh compare <before> <after> --role reviewer|builder [--allow-env KEY1,KEY2]
#   ./scripts/agent-fingerprint.sh slot-event <log> <slot> agent-start|agent-end|orch-start|orch-end <what>
#   ./scripts/agent-fingerprint.sh --self-test
#
# The orchestrator runs copies of this script and of slots.sh, exported side by side from origin/main (approved code,
# the same version for every slot; D-1.1-w8) into a folder of its own scratch folder (never the copy in that slot's
# worktree, which its builder may change), with --repo naming the slot's worktree (the main checkout for slot 0): such a copy lies in no repository and binds
# to --repo's slot (G1 pass 1 of package 8, S1). compare and slot-event have no binding.
# Options for capture: --repo <path> (default: this tree), --env-file <path> (default: the main checkout's .env),
# --no-docker (leave out the Docker sections; both captures must then use it, and compare says Docker was not
# compared), --slot N (the slot of the sub-agent being watched, plan 1.1 package 8; the same as CUBEBI_SLOT=N, and it
# must be the slot of the --repo folder: the slot binding of scripts/slots.sh, no default while a slot worktree exists),
# --slot-log <log> (the orchestrator's slot state log; without it every other slot counts as quiet). The capture file
# must be outside every work tree (use the scratch folder); a path inside one is refused. A capture ends with a marker
# line; compare rejects a file without it (a capture that stopped). --allow-env is for the orchestrator's own capture
# pairs around a deploy; a builder comparison is run without it.
#
# The slot state log (format v8, plan 1.1 package 8): slot-event appends one line "<UTC time> TAB <slot> TAB <event>
# TAB <what>" and prints the log's event count. It refuses an event that does not fit the slot's last one (a start
# while a start is open, an end with no matching start) and a log with a line it cannot read. A slot is quiet during a
# capture pair when it was idle at the "before" capture (no event, or its last event an end) and the "after" log has
# no event for it beyond the "before" log.
#
# A capture records (format v8):
#   git      every ref with its object id, the stash list, and SHA-256s of .git/config, .git/info/exclude and every
#            hook file that is not a .sample file (the repository's common .git);
#   meta     besides how the capture was taken (repo, slot, main checkout, env file, Docker, slot log): a SHA-256 of
#            this script's file and one of the slots.sh it sourced (the code that took the capture; compare fails when
#            the two captures were taken by different code, G1 pass 1 of package 8, S1);
#   worktree for EVERY worktree of the repository (git worktree list), labelled with its slot (0 the main checkout,
#            N for <main>-slotN, x-<hash> for any other): its path, HEAD and branch, git status --porcelain -uall, a
#            SHA-256 of git diff HEAD, a SHA-256 of each untracked file, the index (whether anything is staged
#            against HEAD, and each staged path with its status), and its .git entry (a linked worktree's .git file by
#            SHA-256, "folder" for the main checkout's .git folder; it decides which git folder every git command in
#            that worktree uses);
#   .env     the key names with a SHA-256 per key (never a value), from the main checkout's .env. Only KEY=value lines
#            start a key; the further lines of a quoted value that spans lines belong to that key;
#   ignored  a listing of the main checkout's git-ignored docs/cloud-vs-core/source/ and backups/;
#   live     the names of the live containers: the union of a positive list read from the main checkout's
#            docker-compose.yml at that moment (container_name, or <project>-<service>-1 for a service without one)
#            and, when Docker is captured, every existing container whose Compose project label is cubebi (a
#            daemon-side filter, so no other project's labels are read). "(none)" if both are empty. A service-level
#            line or a container_name value the parser cannot read (an anchor, a quoted or flow-style service, a
#            variable in the name, a merge key, a tab in the indentation, no project name for a service without
#            container_name) is recorded as "live-unreadable" with its line number. Each name the label query returned
#            is also recorded as "live-label";
#   slotlog  the slot log's path, length and SHA-256, and each of its lines;
#   docker   the cubebi-... containers (ID, start time, state, attached networks), volumes (creation time) and
#            networks (ID, and the names of the containers attached to each), each with the slot the closed table of
#            scripts/slots.sh gives its name; every other container by ID with its name and state, and the names of
#            every other volume and network. For other projects nothing else is read: no environment, no labels, no
#            inspect (a cubebi-... network's member list names them only).
#
# compare prints each difference in plain words, then a verdict. Its own slot (S) is the slot of both captures. Rules:
#   both      the refs, the stash and the .git/ files must be identical, except a branch of another slot (L3, L10): a
#             branch belongs to the slot whose worktree has it checked out in the before or the after capture, and
#             refs/remotes/origin/<that branch> with it (the main checkout's branches are slot 0's); such a ref that
#             moved, appeared or disappeared while that slot was not quiet is a CHECK item with its old and new id,
#             and a failure while it was quiet. main, origin/main, origin/HEAD, every tag and a ref of no slot are
#             always failures. A container that is not a cubebi-... container and joined a cubebi-... network is a
#             failure. Other projects' containers, volumes and networks that appeared, disappeared, were renamed or
#             changed state are a WARN that lists their names, never a failure.
#   both      the "after" slot log must begin with the "before" log byte for byte, and every line of it must be well
#             formed; otherwise a failure. compare prints both event counts, each other slot's state at the "before"
#             capture with the time of the event that set it, and the events of the window between the captures.
#   both      another slot (not S): quiet, any change to its worktree, index, .git entry, branch refs, copy or test
#             objects, or a worktree of it added or removed, is a failure; not quiet, each is a CHECK item with its old
#             and new value. A worktree that is no slot's, added, removed or changed, is a failure, and so is any change
#             to a slot whose state was not read (one in neither list). After the items, one line for each other slot says
#             how many are that slot's.
#   both      a change to the meta records (the captures were taken of another repository or slot, with other options,
#             or by another copy of this script or of slots.sh) is a failure; so is a change to slot S's .git entry.
#   both      a volume that is not throwaway (a live one, or Kimi's cubebi-kimi-home… and cubebi-kimi-guard…) removed or
#             recreated is a failure whatever the slot; a throwaway copy or test volume of another slot that was not
#             quiet is a CHECK item (L9).
#   reviewer  everything of slot S, of the live stack and of every quiet slot must be identical.
#   builder   in slot S: env keys may change only if named in --allow-env. Working-tree changes are the builder's
#             work and are listed (a changed live list included). A staged change where the "before" capture had
#             none (the index differs from HEAD: git add, git rm or git mv) is a failure, and so is a path staged that
#             was not staged before when something was; any other change to what was already staged (the same paths,
#             or fewer) is listed under CHECK. HEAD or the branch of slot S changed is a failure. A cubebi-... volume
#             of slot S or of no slot removed or recreated, a file removed or changed under backups/, and a live
#             container (one named in the "before" capture's live list) that appeared, changed, was recreated,
#             stopped or was removed, or whose networks changed, is a failure, and so is a live-label record that
#             appeared or disappeared. Other cubebi-... container (slot S's copy, throwaway containers), network and
#             network-member changes and other ignored-folder changes are listed under CHECK; when there are any, the
#             verdict says how many need the orchestrator's judgement against the plan instead of saying that the
#             rule holds.
#   both      a one-shot container of the live stack (cubebi-migrate, cubebi-db-setup and cubebi-realm) found in the
#             "after" capture in any state other than "exited" is a failure.
#   both      when Docker is compared, an empty or unreadable live list in the "before" capture is a failure, and so
#             is any live-unreadable record in the "before" capture (whether or not Docker is compared); a
#             live-unreadable record that appears in the "after" capture is listed under CHECK for a builder.
# compare refuses (exit 2) two paths that are the same file, and a capture of another format version (v7 included).
# Exit codes: 0 no rule broken (read the verdict line), 1 the rule is broken, 2 usage or capture error.
# Needs: bash, git, python3, sha256sum, realpath, base64, docker (unless --no-docker). Writes only the capture file (and,
# for slot-event, one line of the slot log).
set -euo pipefail

usage() { sed -n '2,8p' "$0" | sed 's/^# \{0,1\}//'; exit 2; }

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd -P)"
# The slots.sh beside this script (G1 pass 2 of package 8, S5): a missing, empty or unreadable one, or one that does not
# define the functions used here, stops every mode (capture, compare, slot-event, --self-test) with exit 2 and a message
# before anything is read or written, so a broken export never ends a mode with exit 0.
slots_broken() { echo "agent-fingerprint: $SCRIPT_DIR/slots.sh $1; export it beside this script from the same commit. Nothing done." >&2; exit 2; }
[ -f "$SCRIPT_DIR/slots.sh" ] && [ -r "$SCRIPT_DIR/slots.sh" ] || slots_broken "is missing or unreadable"
[ -s "$SCRIPT_DIR/slots.sh" ] || slots_broken "is empty"
# shellcheck source=scripts/slots.sh
. "$SCRIPT_DIR/slots.sh" || slots_broken "failed to load"
for _fn in slot_bind slot_tree_info slot_of_name; do
  declare -F "$_fn" >/dev/null || slots_broken "does not define $_fn"
done
unset _fn
# The list of slots and its patterns come from there too (plan 1.1 package 12); without them a slot would go unread.
[ -n "${SLOT_ALL:-}" ] && [ -n "${SLOT_RE:-}" ] && [ -n "${SLOT_N_RE:-}" ] || slots_broken "does not define the list of slots"
repo="$(cd "$SCRIPT_DIR/.." && pwd)"
env_file=""
docker_on=1
role=""
allow_env=""
slot_opt=""
slot_log=""
args=()
while [ $# -gt 0 ]; do
  case "$1" in
    --repo) [ $# -ge 2 ] || usage; repo="$2"; shift 2 ;;
    --env-file) [ $# -ge 2 ] || usage; env_file="$2"; shift 2 ;;
    --no-docker) docker_on=0; shift ;;
    --role) [ $# -ge 2 ] || usage; role="$2"; shift 2 ;;
    --allow-env) [ $# -ge 2 ] || usage; allow_env="$2"; shift 2 ;;
    --slot) [ $# -ge 2 ] || usage; slot_opt="$2"; shift 2 ;;
    --slot-log) [ $# -ge 2 ] || usage; slot_log="$2"; shift 2 ;;
    --self-test) args=(self-test); shift ;;
    -h | --help) usage ;;
    -*) echo "agent-fingerprint: unknown option $1" >&2; usage ;;
    *) args+=("$1"); shift ;;
  esac
done

FORMAT=v8
# Containers of the live stack that run once and then stay in state "exited" by design (docker-compose.yml).
ONE_SHOT="cubebi-migrate cubebi-db-setup cubebi-realm"
END_MARKER=$'end\tcapture\tcomplete'
EVENT_RE=$'^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}Z\t'"$SLOT_RE"$'\t(agent|orch)-(start|end)\t[^\t]+$'
# One record per line: section <TAB> key <TAB> value. Lines starting with # are comments and are not compared.
rec() { printf '%s\t%s\t%s\n' "$1" "$2" "$3"; }
sha() { sha256sum | cut -c1-64; }
die() { echo "agent-fingerprint: $*" >&2; exit 2; }
EMPTY_TREE=4b825dc642cb6eb9a060e54bf8d69288fbee4904

# bind_capture: the slot binding of the --repo folder (scripts/slots.sh), with --slot taking the place of CUBEBI_SLOT.
bind_capture() {
  if [ -n "$slot_opt" ]; then
    [[ "$slot_opt" =~ ^$SLOT_RE$ ]] || die "--slot takes one digit, 0 to 9"
    if [ -n "${CUBEBI_SLOT:-}" ] && [ "$CUBEBI_SLOT" != "$slot_opt" ]; then die "--slot $slot_opt and CUBEBI_SLOT=$CUBEBI_SLOT differ"; fi
    export CUBEBI_SLOT="$slot_opt"
  fi
  slot_bind "$repo" agent-fingerprint.sh || exit 2
  [ "$SLOT_KIND" != copy ] || die "$repo is a copy folder, not a checkout"
  repo="$SLOT_TREE"; MAIN="$SLOT_MAIN"
  [ -n "$env_file" ] || env_file="$MAIN/.env"
}

# wt_label <path>: the slot label of a worktree path: 0 (the main checkout), N (<main>-slotN), or x-<hash>.
wt_label() {
  if [ "$1" = "$MAIN" ]; then echo 0
  elif [[ "$1" =~ ^"$MAIN"-slot($SLOT_N_RE)$ ]]; then echo "${BASH_REMATCH[1]}"
  else echo "x-$(printf '%s' "$1" | sha | cut -c1-12)"; fi
}

# worktree_records <label> <path>: v7's records of one work tree, each key starting with the label.
worktree_records() {
  local l="$1" w="$2" g head diff_sha staged staged_sha
  g=(git -C "$w" --no-optional-locks)
  # The worktree's .git entry: a linked worktree's .git file names the git folder every git command there uses
  # (this capture's included), so it is recorded by hash (G1 pass 1 of package 8, notes).
  if [ -L "$w/.git" ]; then rec gitentry "$l" "symlink:$(readlink -- "$w/.git" | sha)"
  elif [ -f "$w/.git" ]; then rec gitentry "$l" "file:$(sha <"$w/.git")"
  elif [ -d "$w/.git" ]; then rec gitentry "$l" "folder"
  else rec gitentry "$l" "(absent)"; fi
  head="$("${g[@]}" rev-parse --verify -q HEAD || true)"
  rec head "$l" "${head:-none}"
  rec branch "$l" "$("${g[@]}" symbolic-ref -q HEAD || echo detached)"
  "${g[@]}" status --porcelain -uall | while IFS= read -r line; do rec status "$l $line" ""; done
  # A diff that cannot be read is an error, never hashed as empty.
  diff_sha="$("${g[@]}" diff "${head:-$EMPTY_TREE}" --binary --no-color --no-ext-diff --no-textconv | sha)" ||
    die "git diff HEAD failed in $w"
  rec diff "$l" "$diff_sha"
  # The index: what is staged against HEAD, one record per path and one hash over the staged diff. A builder never
  # stages (no git add, git rm or git mv), so a staged change where there was none is a failure.
  staged="$("${g[@]}" diff --cached --name-status --no-renames -z "${head:-$EMPTY_TREE}" | tr '\0' '\n')" ||
    die "git diff --cached failed in $w"
  if [ -z "$staged" ]; then
    rec index "$l" "(none)"
  else
    staged_sha="$("${g[@]}" diff --cached --binary --no-color --no-ext-diff --no-textconv "${head:-$EMPTY_TREE}" | sha)" ||
      die "git diff --cached failed in $w"
    rec index "$l" "$staged_sha"
    printf '%s\n' "$staged" | paste - - | while IFS=$'\t' read -r st f; do rec staged "$l $f" "$st"; done
  fi
  "${g[@]}" ls-files --others --exclude-standard -z | while IFS= read -r -d '' f; do
    if [ -L "$w/$f" ]; then rec untracked "$l $f" "symlink:$(readlink "$w/$f" | sha)"
    elif [ -f "$w/$f" ]; then rec untracked "$l $f" "$(sha <"$w/$f")"
    else rec untracked "$l $f" "unreadable"; fi
  done
}

capture_records() {
  local g
  g=(git -C "$MAIN" --no-optional-locks)
  echo "# cubebi agent fingerprint $FORMAT, taken $(date -u +%Y-%m-%dT%H:%M:%SZ)"
  rec meta format "$FORMAT"
  rec meta repo "$repo"
  rec meta slot "$SLOT"
  rec meta main "$MAIN"
  rec meta env-file "$env_file"
  rec meta docker "$([ "$docker_on" = 1 ] && echo on || echo off)"
  rec meta slot-log "${slot_log:-(none)}"
  # The code that took the capture: this file and the slots.sh it sourced (both captures of a pair must match).
  rec meta tool-fingerprint "$(sha <"$SCRIPT_DIR/$(basename -- "$0")")"
  rec meta tool-slots "$(sha <"$SCRIPT_DIR/slots.sh")"

  "${g[@]}" for-each-ref --format='ref%09%(refname)%09%(objectname)'
  if "${g[@]}" rev-parse --verify -q refs/stash >/dev/null; then
    "${g[@]}" stash list --format='stash%09%gd%09%H'
  fi

  # Every worktree (plan 1.1 package 8, pass 1 B3.3), each labelled with its slot.
  local line w l
  while IFS= read -r -d '' line; do
    case "$line" in worktree\ *) ;; *) continue ;; esac
    w="${line#worktree }"; l="$(wt_label "$w")"
    if [ -d "$w" ]; then
      rec wt "$l" "$w"
      worktree_records "$l" "$w"
    else
      rec wt "$l" "$w (missing)"
    fi
  done < <("${g[@]}" worktree list --porcelain -z)

  # The .git/ files that change what the next git command does: config (remotes, core.hooksPath), the local
  # ignore list, and hooks. Hooks are listed from the default directory and from core.hooksPath if it is set.
  local p hooks_dirs=() d h
  for p in config info/exclude; do
    local file; file="$("${g[@]}" rev-parse --path-format=absolute --git-path "$p")"
    if [ -f "$file" ]; then rec gitfile "$p" "$(sha <"$file")"; else rec gitfile "$p" "(absent)"; fi
  done
  hooks_dirs+=("$("${g[@]}" rev-parse --path-format=absolute --git-common-dir)/hooks")
  hooks_dirs+=("$("${g[@]}" rev-parse --path-format=absolute --git-path hooks)")
  while IFS= read -r d; do
    [ -d "$d" ] || continue
    while IFS= read -r -d '' h; do
      case "$h" in *.sample) continue ;; esac
      if [ -f "$h" ]; then rec hook "$h" "$(sha <"$h")"; else rec hook "$h" "(not a regular file)"; fi
    done < <(find "$d" -mindepth 1 -print0 | LC_ALL=C sort -z)
  done < <(printf '%s\n' "${hooks_dirs[@]}" | LC_ALL=C sort -u)

  # Key names and one hash per key. The value is hashed inside python and never leaves it.
  python3 -I - "$env_file" <<'PY'
import hashlib, os, re, sys
path = sys.argv[1]
if not os.path.isfile(path):
    print("env\t(no env file)\t-")
    sys.exit(0)
KEY_LINE = re.compile(rb"^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)[ \t]*=[ \t]*(.*)$")
def closing_quote(text, q):
    i = 0
    while i < len(text):
        if q == b'"'[0] and text[i] == b"\\"[0]:
            i += 2
            continue
        if text[i] == q:
            return i
        i += 1
    return -1
with open(path, "rb") as fh:
    lines = fh.read().split(b"\n")
seen, i = {}, 0
while i < len(lines):
    line = lines[i].rstrip(b"\r")
    i += 1
    if not line.strip() or line.lstrip().startswith(b"#"):
        continue
    m = KEY_LINE.match(line)
    if not m:
        continue  # not a KEY=value line: never recorded
    raw = [line]
    rest = m.group(2)
    if rest[:1] in (b"'", b'"'):
        q, body = rest[0], rest[1:]
        while closing_quote(body, q) < 0 and i < len(lines):
            body = lines[i].rstrip(b"\r")  # a further line of a quoted value, not a key
            raw.append(body)
            i += 1
    key = m.group(1).decode()
    seen[key] = seen.get(key, 0) + 1
    name = key if seen[key] == 1 else f"{key}#{seen[key]}"
    digest = hashlib.sha256(b"cubebi-fingerprint-v2\0" + b"\n".join(raw)).hexdigest()
    print(f"env\t{name}\t{digest}")
PY

  # The live containers: a positive list of names from the main checkout's compose file (the live stack is deployed
  # from there), not everything outside a name pattern,
  # joined with the containers Docker labels as Compose project cubebi (the live stack runs main until the deploy,
  # so a branch's compose file can name a container that is not the running one). compare uses the list in the
  # "before" capture, so a service renamed during a builder's run still counts.
  local labelled=""
  if [ "$docker_on" = 1 ]; then
    labelled="$(docker ps -a --filter label=com.docker.compose.project=cubebi --format '{{.Names}}')" || {
      echo "agent-fingerprint: could not list the containers of Compose project cubebi" >&2; return 1; }
  fi
  printf '%s\n' "$labelled" | python3 -I -c '
import re, sys
NAME = r"[A-Za-z0-9][A-Za-z0-9_.-]*"
names, unreadable = set(), []
try:
    with open(sys.argv[1], encoding="utf-8") as fh:
        lines = fh.read().splitlines()
except (OSError, UnicodeDecodeError):
    lines = []
def bad(n, why):  # n: a line number, or the name of what could not be read
    unreadable.append(("line " + str(n) if isinstance(n, int) else n, why))
def plain(value):
    """A name written plainly or in matching quotes; None for anything else."""
    m = re.fullmatch(r"(\"?)(" + NAME + r")\1|\x27(" + NAME + r")\x27", value)
    if not m:
        return None
    return m.group(2) or m.group(3)
project, in_services, svc_indent, prop_indent, service, order, found = None, False, None, None, None, [], {}
for n, raw in enumerate(lines, 1):
    if raw.lstrip().startswith("#"):
        continue
    line = raw.split(" #", 1)[0].rstrip()
    if not line.strip():
        continue
    lead = line[:len(line) - len(line.lstrip(" \t"))]
    if "\t" in lead:
        if in_services:
            bad(n, "a tab in the indentation")
        continue
    indent = len(lead)
    if indent == 0:
        in_services = line.split(":", 1)[0].strip().strip("\"\x27") == "services"
        if in_services and line.strip() != "services:":
            bad(n, "the services key is quoted or not a plain block")
        m = re.match(r"^name:\s*(.*)$", line)
        if m:
            project = plain(m.group(1).strip())
        service, prop_indent = None, None
        continue
    if not in_services:
        continue
    if svc_indent is None:
        svc_indent = indent
    if indent < svc_indent:
        bad(n, "indentation shallower than the services")
        service = None
        continue
    if indent == svc_indent:
        prop_indent = None
        m = re.fullmatch(r"\s*(" + NAME + r"):", line)
        service = m.group(1) if m else None
        if service is None:
            bad(n, "a service line that is not a plain name and a colon (anchor, quotes or flow style)")
        elif service not in found:
            order.append(service)
            found[service] = None
        continue
    if service is None:
        continue
    if prop_indent is None:
        prop_indent = indent
    if indent != prop_indent:
        continue  # deeper: a value of one of the service settings (environment, command, ...), never its name
    key = line.strip()
    if key.startswith("<<"):
        bad(n, "a merge key in service " + service)
        continue
    m = re.match(r"^([\"\x27]?)container_name\1\s*:(.*)$", key)
    if m:
        name = plain(m.group(2).strip()) if not m.group(1) else None
        if name is None:
            bad(n, "a container_name in service " + service + " that is not a plain name")
        else:
            found[service] = name
for svc in order:
    if found[svc]:
        names.add(found[svc])
    elif project:
        names.add(project + "-" + svc + "-1")
    else:
        bad("project name", "service " + svc + " has no container_name and the project name is unreadable")
if not names:
    # Kept a failure whatever Docker reports: a list from the labels alone would hide a broken compose file.
    bad("compose file", "missing, unreadable, or it names no container")
labels = set(sys.stdin.read().split())
names |= labels
for nm in sorted(names):
    print("live\t" + nm + "\tlisted")
if not names:
    print("live\t(none)\t-")
# Each name that comes from the label (whether or not the compose file also names it) is marked, so that compare
# can fail on a container of Compose project cubebi that appears or disappears between the captures.
for nm in sorted(labels):
    print("live-label\t" + nm + "\tcompose project cubebi")
for ln, why in unreadable:
    print("live-unreadable\t" + ln + "\t" + why)
' "$MAIN/docker-compose.yml"

  for d in docs/cloud-vs-core/source backups; do
    if [ -d "$MAIN/$d" ]; then
      (cd "$MAIN" && find "$d" -type f -printf 'ignored\t%p\t%s bytes, modified %TY-%Tm-%Td %TH:%TM:%TS\n' | LC_ALL=C sort)
    else
      rec ignored "$d" "(absent)"
    fi
  done

  # The slot state log: its length and hash, and each line (base64, so a tab or anything else in it stays one value).
  if [ -n "$slot_log" ] && [ -f "$slot_log" ]; then
    local n=0 ln tail_nl
    rec slotlog sha "$(sha <"$slot_log")"
    tail_nl=yes; if [ -s "$slot_log" ] && [ "$(tail -c 1 "$slot_log" | od -An -c | tr -d ' ')" != '\n' ]; then tail_nl=no; fi
    rec slotlog ends-with-newline "$tail_nl"
    while IFS= read -r ln || [ -n "$ln" ]; do
      n=$((n + 1))
      rec slotlog-line "$(printf '%06d' "$n")" "$(printf '%s' "$ln" | base64 -w0)"
    done <"$slot_log"
    rec slotlog length "$n"
  else
    rec slotlog sha "(no log)"; rec slotlog ends-with-newline yes; rec slotlog length 0
  fi

  if [ "$docker_on" = 1 ]; then
    local v id name state n info cls
    # objslot <name>: "slot N <class>; " for a name in the closed table of scripts/slots.sh, nothing otherwise.
    objslot() { cls="$(slot_of_name "$1")"; [ "${cls%% *}" = - ] || printf 'slot %s; ' "$cls"; }
    docker volume ls -q | LC_ALL=C sort | while IFS= read -r v; do
      case "$v" in
        cubebi-*) rec volume "$v" "$(objslot "$v")created $(docker volume inspect -f '{{.CreatedAt}}' "$v" 2>/dev/null || echo '(gone)')" ;;
        *) rec other-volume "$v" "" ;;
      esac
    done
    docker network ls --no-trunc --format '{{.Name}}	{{.ID}}' | LC_ALL=C sort | while IFS=$'\t' read -r n id; do
      case "$n" in
        cubebi-*)
          rec network "$n" "$(objslot "$n")id $id"
          # Who is attached to this project's network, by container name only (one record per member).
          local members m
          if members="$(docker network inspect -f '{{range .Containers}}{{.Name}} {{end}}' "$n" 2>/dev/null)"; then
            # shellcheck disable=SC2086 # split on spaces: container names hold none
            for m in $(printf '%s\n' $members | LC_ALL=C sort -u); do
              rec network-member "$n $m" "attached"
            done
          else
            rec network-member "$n" "(gone)"
          fi ;;
        *) rec other-network "$n" "" ;;
      esac
    done
    docker ps -a --no-trunc --format '{{.ID}}	{{.Names}}	{{.State}}' | LC_ALL=C sort -t$'\t' -k2 |
      while IFS=$'\t' read -r id name state; do
        case "$name" in
          cubebi-*)
            # Named fields only: never a bare inspect, which would print the container's environment.
            info="$(docker inspect -f '{{.State.StartedAt}}|{{range $k, $v := .NetworkSettings.Networks}}{{$k}} {{end}}' "$id" 2>/dev/null || echo '(gone)|')"
            # One record per line: a container gone between the listing and the inspect must not split a record.
            info="${info//$'\n'/ }"
            rec container "$name" "$(objslot "$name")id $id, started ${info%%|*}, state $state"
            rec container-net "$name" "$(printf '%s' "${info#*|}" | tr ' ' '\n' | grep -v '^$' | LC_ALL=C sort | paste -sd, -)"
            ;;
          *) rec other-container "$id" "$name $state" ;;
        esac
      done
  fi
  printf '%s\n' "$END_MARKER"
}

capture() {
  local out="$1" out_abs line w
  bind_capture
  [ "$docker_on" = 0 ] || command -v docker >/dev/null || die "docker not found (use --no-docker)"
  out_abs="$(realpath -m "$out")"
  # Never inside any work tree of the repository, nor its .git (pass 1 B3.3: every worktree is recorded).
  while IFS= read -r -d '' line; do
    case "$line" in worktree\ *) w="${line#worktree }" ;; *) continue ;; esac
    case "$out_abs/" in
      "$w"/*) die "refusing to write the capture inside the work tree ($w): it would show up in the capture itself and" \
        "could be committed. Write it to the scratch folder." ;;
    esac
  done < <(git -C "$MAIN" worktree list --porcelain -z)
  case "$out_abs/" in "$MAIN/.git"/*) die "refusing to write the capture inside $MAIN/.git" ;; esac
  if [ -n "$slot_log" ]; then
    slot_log="$(realpath -m -- "$slot_log")"
    [ ! -e "$slot_log" ] || [ -f "$slot_log" ] || die "the slot log $slot_log is not a file"
  fi
  # Written to a temporary file and moved into place only when complete.
  local tmp_out="$out_abs.partial.$$"
  # A subshell with errexit of its own: a failing command inside stops the capture (in an "if" it would not).
  local rc=0
  set +e
  (set -e; capture_records) >"$tmp_out"
  rc=$?
  set -e
  if [ "$rc" -ne 0 ]; then rm -f "$tmp_out"; die "capture failed (exit $rc); no file written to $out"; fi
  mv "$tmp_out" "$out_abs"
  echo "agent-fingerprint: captured $(grep -vc '^#' "$out_abs") records (slot $SLOT) to $out_abs"
}

# slot_event <log> <slot> <event> <what...>: appends one event to the slot state log (plan 1.1 package 8).
slot_event() {
  local log="$1" s="$2" ev="$3" what="$4" ln last="" n=0 l_slot l_ev
  [[ "$s" =~ ^$SLOT_RE$ ]] || die "slot-event: a slot is one digit, 0 to 9 (got '$s')"
  case "$ev" in agent-start | agent-end | orch-start | orch-end) ;; *) die "slot-event: the event is agent-start, agent-end, orch-start or orch-end (got '$ev')" ;; esac
  [ -n "$what" ] || die "slot-event: say what the event is (a short text)"
  [[ ! "$what" =~ [[:cntrl:]] ]] || die "slot-event: the text holds a tab, a newline or another control character"
  log="$(realpath -m -- "$log")"
  if [ -e "$log" ]; then
    [ -f "$log" ] || die "slot-event: $log is not a file"
    if [ -s "$log" ] && [ "$(tail -c 1 "$log" | od -An -c | tr -d ' ')" != '\n' ]; then
      die "slot-event: $log does not end with a newline (it was not written by slot-event); nothing appended"
    fi
    while IFS= read -r ln; do
      n=$((n + 1))
      [[ "$ln" =~ $EVENT_RE ]] || die "slot-event: line $n of $log is not an event line; nothing appended"
      l_slot="$(printf '%s' "$ln" | cut -f2)"; l_ev="$(printf '%s' "$ln" | cut -f3)"
      [ "$l_slot" != "$s" ] || last="$l_ev"
    done <"$log"
  fi
  case "$ev" in
    *-start) case "$last" in *-start) die "slot-event: slot $s has an open $last; a start while one is open is refused (end it first)" ;; esac ;;
    agent-end) [ "$last" = agent-start ] || die "slot-event: slot $s has no open agent-start (its last event: ${last:-none}); an end with no start is refused" ;;
    orch-end) [ "$last" = orch-start ] || die "slot-event: slot $s has no open orch-start (its last event: ${last:-none}); an end with no start is refused" ;;
  esac
  printf '%s\t%s\t%s\t%s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$s" "$ev" "$what" >>"$log"
  echo "agent-fingerprint: slot $s $ev logged; $log holds $((n + 1)) event(s)"
}

compare() {
  local before="$1" after="$2"
  case "$role" in reviewer | builder) ;; *) die "--role reviewer|builder is required" ;; esac
  local f fmt
  for f in "$before" "$after"; do
    [ -f "$f" ] || die "no such file: $f"
  done
  if [ "$before" -ef "$after" ]; then
    die "$before and $after are the same file: compare needs two captures, one taken before the sub-agent and one" \
      "after it. Comparing a capture with itself proves nothing."
  fi
  for f in "$before" "$after"; do
    grep -q $'^meta\tformat\t' "$f" || die "$f is not a fingerprint"
    fmt="$(grep -m1 $'^meta\tformat\t' "$f" | cut -f3)"
    [ "$fmt" = "$FORMAT" ] || die "$f is a fingerprint of format $fmt, but this script reads $FORMAT (the capture" \
      "format changed); take both captures again with this script"
    [ "$(tail -n 1 "$f")" = "$END_MARKER" ] || die "$f is incomplete (no end marker): the capture stopped before it finished"
  done
  local allowed=",${allow_env// /},"
  local fails=0 warns=0 checks=0 works=0 total=0 kind section key old new level text base
  local -a other_names=()
  local S
  S="$(awk -F'\t' '$1 == "meta" && $2 == "slot" { print $3; exit }' "$before")"
  [[ "$S" =~ ^$SLOT_RE$ ]] || die "$before records no slot"

  # ---- The slot state log: appended only, well formed; the states at "before", the window, the quiet slots ----
  local slog
  slog="$(python3 -I - "$before" "$after" "$EVENT_RE" "$S" "$SLOT_ALL" <<'PY'
import base64, re, sys
def lines(path):
    out, n, nl = {}, None, "yes"
    for raw in open(path, encoding="utf-8", errors="replace"):
        p = raw.rstrip("\n").split("\t")
        if len(p) == 3 and p[0] == "slotlog-line":
            out[int(p[1])] = base64.b64decode(p[2]).decode("utf-8", "replace")
        elif len(p) == 3 and p[0] == "slotlog" and p[1] == "length":
            n = int(p[2])
        elif len(p) == 3 and p[0] == "slotlog" and p[1] == "ends-with-newline":
            nl = p[2]
    return [out[i] for i in sorted(out)], n, nl
b, bn, bnl = lines(sys.argv[1]); a, an, anl = lines(sys.argv[2])
rx, S, SLOTS = re.compile(sys.argv[3]), sys.argv[4], sys.argv[5].split()
bad = []
if bn is None or an is None or bn != len(b) or an != len(a):
    bad.append("a capture holds no complete slot log record")
if bnl != "yes" or anl != "yes":
    bad.append("a slot log does not end with a newline (it was not written by slot-event)")
if a[:len(b)] != b:
    bad.append("the after slot log does not begin with the before log byte for byte (it was rewritten, not appended)")
for i, l in enumerate(a, 1):
    if not rx.match(l):
        bad.append("line %d of the after slot log is not an event line" % i)
for x in bad:
    print("FAIL\t" + x)
def state(evs):
    st = {}
    for l in evs:
        t, s, e, w = (l.split("\t") + ["", "", "", ""])[:4]
        st[s] = (e, t, w)
    return st
st = state([l for l in b if rx.match(l)])
window = [l for l in a[len(b):]] if a[:len(b)] == b else []
busy = set()
for s in SLOTS:
    e, t, w = st.get(s, ("", "", ""))
    if e.endswith("-start"):
        busy.add(s)
for l in window:
    p = l.split("\t")
    if len(p) >= 2:
        busy.add(p[1])
for s in SLOTS:
    e, t, w = st.get(s, ("", "", ""))
    desc = "idle (no event)" if not e else ("busy: %s at %s (%s)" % (e, t, w) if e.endswith("-start") else "idle: %s at %s (%s)" % (e, t, w))
    print("STATE\t%s\t%s\t%s" % (s, "quiet" if s not in busy else "not-quiet", desc))
print("COUNT\t%d\t%d" % (len(b), len(a)))
for l in window:
    print("EVENT\t" + l.replace("\t", "  "))
PY
)" || die "the slot logs of the two captures cannot be read"
  local quiet="" nonquiet="" sl_s sl_q sl_d
  while IFS=$'\t' read -r level sl_s sl_q sl_d; do
    case "$level" in
      FAIL) fails=$((fails + 1)); printf '  %-5s %s\n' FAIL "$sl_s" ;;
      STATE) if [ "$sl_q" = quiet ]; then quiet+=" $sl_s"; else nonquiet+=" $sl_s"; fi ;;
    esac
  done <<<"$slog"
  echo "  Slot log: $(printf '%s\n' "$slog" | awk -F'\t' '$1 == "COUNT" { print $2 " event(s) at the before capture, " $3 " at the after capture" }')."
  printf '%s\n' "$slog" | awk -F'\t' -v S="$S" '$1 == "STATE" && $2 != S { print "  Slot " $2 " at the before capture: " $4 "; during the run: " ($3 == "quiet" ? "quiet" : "NOT quiet") }'
  printf '%s\n' "$slog" | awk -F'\t' '$1 == "EVENT" { print "  Event in the window: " $2 }'
  # is_quiet <slot>: the slot was quiet during the run.
  is_quiet() { case " $quiet " in *" $1 "*) return 0 ;; *) return 1 ;; esac; }
  # is_busy <slot>: it is known not to have been quiet. A slot of neither list is not taken for a busy one.
  is_busy() { case " $nonquiet " in *" $1 "*) return 0 ;; *) return 1 ;; esac; }
  # The items of each other slot, for the line per slot after the list.
  declare -A OF_FAIL=() OF_CHECK=()

  # ---- The slot of every branch: checked out in a worktree of that slot in either capture (pass 3 S2) ----
  declare -A BR_SLOTS=()
  local bl bv
  while IFS=$'\t' read -r bl bv; do
    case "$bv" in refs/heads/*) BR_SLOTS["${bv#refs/heads/}"]+=" $bl" ;; esac
  done < <(awk -F'\t' '$1 == "branch" { print $2 "\t" $3 }' "$before" "$after")
  # other_slot_level <slot or x-…> <what>: sets level and appends to text for a record of another slot.
  other_level() {
    case "$1" in
      x-*) level=FAIL; text="$text (a worktree that is no slot's)" ;;
      *) if is_quiet "$1"; then level=FAIL; text="$text (slot $1 was quiet during the run)"
         elif is_busy "$1"; then level=CHECK; text="$text (slot $1 was not quiet: attribute it to the logged events)"
         else level=FAIL; text="$text (slot $1's state was not read: it is in neither the quiet nor the busy list)"; fi ;;
    esac
  }

  # The live containers named in the "before" capture, that is in the compose file at the starting commit.
  local live_list="," live_name
  while IFS= read -r live_name; do live_list+="$live_name,"; done < <(awk -F'\t' '$1 == "live" && $3 == "listed" { print $2 }' "$before")
  if ! grep -q $'^meta\tdocker\toff$' "$before" && ! grep -q $'^meta\tdocker\toff$' "$after" && [ "$live_list" = "," ]; then
    fails=$((fails + 1))
    printf '  %-5s %s\n' FAIL "the list of live containers in the before capture is empty or unreadable, so live containers cannot be told apart"
  fi
  # Whether the "before" capture had anything staged in slot S's worktree ("none" or "some").
  local staged_before=some
  if grep -qx $'index\t'"$S"$'\t(none)' "$before"; then staged_before=none; fi
  # The names marked as labelled (Compose project cubebi) in either capture, to word their live-list records.
  local labelled_any=","
  while IFS= read -r live_name; do labelled_any+="$live_name,"; done < <(awk -F'\t' '$1 == "live-label" { print $2 }' "$before" "$after")
  # A compose file whose live list could not be read in the "before" capture: the list may miss a live container.
  local unread
  while IFS= read -r unread; do
    fails=$((fails + 1))
    printf '  %-5s %s\n' FAIL "the live list in the before capture may miss a container: the compose file could not be read fully ($unread)"
  done < <(awk -F'\t' '$1 == "live-unreadable" { print $2 ": " $3 }' "$before")
  # kind, section, key, before, after for every record that differs, separated by the unit separator (0x1f): a
  # tab is whitespace to read, so an empty "before" field would collapse and shift "after" into its place.
  local US=$'\x1f' rslot cls ownrec br
  while IFS="$US" read -r kind section key old new; do
    total=$((total + 1))
    # Other projects' containers (key: ID, value: name and state), volumes and networks (key: name): a warning
    # with the names, for both roles. They are not this project's, and other projects change them on their own.
    case "$section" in
      other-container | other-volume | other-network)
        local what="${section#other-}" nm="$key" idtxt=""
        if [ "$section" = other-container ]; then
          local cur="${new:-$old}"; nm="${cur% *}"; idtxt=" (id ${key:0:12})"
        fi
        case "$kind" in
          added) text="another project's $what appeared: $nm$idtxt"; other_names+=("+$what $nm") ;;
          removed) text="another project's $what disappeared: $nm$idtxt"; other_names+=("-$what $nm") ;;
          *)
            if [ "${old% *}" != "${new% *}" ]; then
              text="another project's $what renamed: ${old% *} -> ${new% *}$idtxt"; other_names+=("~$what ${old% *} -> ${new% *}")
            else
              text="another project's $what changed state: $nm ${old##* } -> ${new##* }$idtxt"
              other_names+=("~$what $nm ${old##* } -> ${new##* }")
            fi ;;
        esac
        warns=$((warns + 1))
        printf '  %-5s %s\n' WARN "$text"
        continue ;;
    esac
    # rslot: the slot a record belongs to (one of SLOT_ALL, x-… for a worktree of no slot), or empty for the shared records.
    rslot=""; ownrec=1
    case "$section" in
      wt | head | branch | diff | index | gitentry) rslot="$key" ;;
      status | untracked | staged) rslot="${key%% *}"; key="${key#* }" ;;
      container | container-net | volume | network | network-member)
        cls="$(slot_of_name "${key%% *}")"
        case "${cls%% *}" in -) ;; *) rslot="${cls%% *}" ;; esac ;;
      ref)
        br=""
        case "$key" in refs/heads/*) br="${key#refs/heads/}" ;; refs/remotes/origin/*) br="${key#refs/remotes/origin/}" ;; esac
        if [ -n "$br" ] && [ "$br" != main ] && [ "$br" != HEAD ] && [ -n "${BR_SLOTS[$br]:-}" ]; then
          # A branch checked out in slot S, or in a worktree of no slot, keeps today's rule (a failure).
          case " ${BR_SLOTS[$br]} " in *" $S "* | *" x-"*) rslot="$S" ;; *) rslot="${BR_SLOTS[$br]# }"; rslot="${rslot%% *}" ;; esac
          # A branch seen in two other slots: the stricter of them decides (any one that is not known to be busy fails).
          for bl in ${BR_SLOTS[$br]}; do if ! is_busy "$bl"; then rslot="$bl"; fi; done
        fi ;;
    esac
    [ -z "$rslot" ] || [ "$rslot" = "$S" ] || ownrec=0
    case "$kind" in
      added) text="new: $key${new:+ ($new)}" ;;
      removed) text="gone: $key${old:+ (was $old)}" ;;
      *) text="changed: $key (was ${old:-(empty)}, now ${new:-(empty)})" ;;
    esac
    if [ "$ownrec" = 0 ]; then
      case "$section" in
        wt) text="worktree of slot $rslot $text" ;;
        head) text="HEAD of slot $rslot's worktree $text" ;;
        branch) text="branch checked out in slot $rslot $text" ;;
        status | diff | untracked) text="slot $rslot's working tree, $section $text" ;;
        index | staged) text="slot $rslot's index, $section $text" ;;
        gitentry) text="the .git entry of slot $rslot's worktree $text" ;;
        ref) text="ref of slot $rslot's branch $text" ;;
        *) text="cubebi ${section/-/ } of slot $rslot ($cls) $text" ;;
      esac
      other_level "$rslot"
      # A volume that is never throwaway (Kimi's sign-in and guard volumes) removed or recreated fails in any slot.
      if [ "$section" = volume ] && [ "$kind" != added ] && [ "${cls#* }" = kimi-standing ]; then
        level=FAIL; text="$text (a volume that is not throwaway was removed or recreated)"
      fi
      # A foreign container joined to a cubebi network fails in any slot.
      if [ "$section" = network-member ] && [ "$kind" = added ] && [[ "${key#* }" != cubebi-* ]]; then
        level=FAIL; text="a container of another project joined the cubebi network ${key%% *}: ${key#* }"
      fi
      if [ "$level" = FAIL ]; then OF_FAIL[$rslot]=$((${OF_FAIL[$rslot]:-0} + 1)); else OF_CHECK[$rslot]=$((${OF_CHECK[$rslot]:-0} + 1)); fi
    else
      case "$section" in
        meta) level=FAIL; text="the captures were taken differently: $key (was '$old', now '$new')" ;;
        wt) level=FAIL; text="the worktree list $text" ;;
        head) level=FAIL; text="HEAD of slot $key $text" ;;
        branch) level=FAIL; text="the branch of slot $key $text" ;;
        gitentry) level=FAIL; text="the .git entry of slot $key's worktree $text (it decides which git folder git uses there)" ;;
        ref) level=FAIL; text="ref $text" ;;
        stash) level=FAIL; text="stash entry $text" ;;
        gitfile) level=FAIL; text=".git/$key $kind (git configuration, remotes or the local ignore list)" ;;
        hook) level=FAIL; text="git hook $text" ;;
        status | diff | untracked) level=WORK; text="working tree, $section $text" ;;
        index | staged)
          # A builder never writes the index. Staged where nothing was staged before: a failure; a change to what
          # the orchestrator had already staged: listed for judgement.
          if [ "$section" = index ]; then text="the index (staged changes against HEAD) $kind: was ${old:-(empty)}, now ${new:-(empty)}"
          else text="staged path $text"; fi
          if [ "$staged_before" = none ] && { [ "$section" = staged ] || [ "${new:-}" != "(none)" ]; }; then
            level=FAIL; text="$text (a staged change: git add, git rm or git mv writes the index under .git/)"
          elif [ "$section" = staged ] && [ "$kind" = added ]; then
            # Something was staged before, and a path that was not is staged now: the index was written.
            level=FAIL; text="$text (a path newly staged next to what was staged before: git add, git rm or git mv)"
          else level=CHECK; fi ;;
        env)
          base="${key%%#*}"
          text="env key $kind: $base (values are never shown)"
          if [ "$role" = builder ] && [[ "$allowed" == *",$base,"* ]]; then level=CHECK; text="$text; allowed by --allow-env"
          else level=FAIL; fi ;;
        ignored)
          text="git-ignored file $text"
          if [[ "$key" == backups/* ]] && [ "$kind" != added ]; then level=FAIL; text="$text (backups are never removed or overwritten)"
          else level=CHECK; fi ;;
        volume)
          text="cubebi volume $text"
          if [ "$kind" = added ]; then level=CHECK; else level=FAIL; text="$text (a volume was removed or recreated)"; fi ;;
        container | container-net)
          if [ "$section" = container ]; then text="cubebi container $text"; else text="cubebi container networks $text"; fi
          if [ "$role" = builder ] && [[ "$live_list" == *",$key,"* ]]; then
            level=FAIL; text="$text (a live container was changed, recreated, stopped or removed)"
          else level=CHECK; fi ;;
        live)
          level=WORK
          if [[ "$labelled_any" == *",$key,"* ]]; then text="live container list (Compose project label) $text"
          else text="live container list (compose file) $text"; fi ;;
        live-label)
          # A container of Compose project cubebi appeared or disappeared: the live stack was started, created,
          # removed or renamed. Its live record above is only working-tree work, so this record carries the failure.
          level=FAIL
          if [ "$kind" = added ]; then text="a container of Compose project cubebi appeared: $key (the live stack changed)"
          else text="a container of Compose project cubebi disappeared: $key (the live stack changed)"; fi ;;
        live-unreadable)
          if [ "$kind" = removed ]; then level=WORK; text="live container list: no longer unreadable: $key"
          else level=CHECK; text="live container list: the compose file now has a line the parser cannot read, $key ($new)"; fi ;;
        network) level=CHECK; text="cubebi network $text" ;;
        network-member)
          local member="${key#* }"
          if [ "$kind" = added ] && [ "$member" != "$key" ] && [[ "$member" != cubebi-* ]]; then
            level=FAIL; text="a container of another project joined the cubebi network ${key%% *}: $member"
          else
            level=CHECK; text="cubebi network member $text"
          fi ;;
        *) level=FAIL; text="unknown record '$section' $text" ;;
      esac
      # For a reviewer, any difference in its own slot, the live stack or the shared records breaks the rule.
      [ "$role" = reviewer ] && level=FAIL
    fi
    case "$level" in
      FAIL) fails=$((fails + 1)) ;; CHECK) checks=$((checks + 1)) ;; WORK) works=$((works + 1)) ;;
    esac
    printf '  %-5s %s\n' "$level" "$text"
  done < <(awk -F'\t' -v OFS="$US" '
    /^#/ { next }
    $1 == "slotlog" || $1 == "slotlog-line" { next }
    NR == FNR { a[$1 FS $2] = $3; next }
    { k = $1 FS $2; seen[k] = 1
      if (!(k in a)) print "added", $1, $2, "", $3
      else if (a[k] != $3) print "changed", $1, $2, a[k], $3 }
    END { for (k in a) if (!(k in seen)) { split(k, p, FS); print "removed", p[1], p[2], a[k], "" } }
  ' "$before" "$after" | LC_ALL=C sort -t"$US" -k2,2 -k3,3)

  # A live one-shot container must be in state "exited" in the after capture (its container record ends with
  # "state <state>"); a running, created or restarting one fails for both roles.
  local one one_state
  for one in $ONE_SHOT; do
    one_state="$(awk -F'\t' -v n="$one" '$1 == "container" && $2 == n { sub(/.*, state /, "", $3); print $3 }' "$after")"
    if [ -n "$one_state" ] && [ "$one_state" != exited ]; then
      fails=$((fails + 1))
      printf '  %-5s %s\n' FAIL "the one-shot container $one is in state '$one_state'; it must be 'exited' (it runs at a deploy and then stays exited)"
    fi
  done

  # One line per other slot: with nine busy slots the list above is long.
  local o
  for o in $SLOT_ALL; do
    [ "$o" = "$S" ] ||
      echo "  Items of slot $o: $((${OF_FAIL[$o]:-0} + ${OF_CHECK[$o]:-0})) (${OF_FAIL[$o]:-0} failure(s), ${OF_CHECK[$o]:-0} to check)"
  done
  if [ "$total" -eq 0 ] && [ "$fails" -eq 0 ]; then echo "  The two fingerprints are identical."; fi
  if [ "${#other_names[@]}" -gt 0 ]; then
    local n plus=() minus=() changed=()
    for n in "${other_names[@]}"; do
      case "$n" in +*) plus+=("${n:1}") ;; -*) minus+=("${n:1}") ;; *) changed+=("${n:1}") ;; esac
    done
    echo "WARNING: other projects' containers, volumes or networks changed between the captures (not a failure;"
    echo "         attribute them before accepting the result, and report to the owner what cannot be attributed):"
    [ "${#plus[@]}" -eq 0 ] || echo "         appeared: $(printf '%s, ' "${plus[@]}" | sed 's/, $//')"
    [ "${#minus[@]}" -eq 0 ] || echo "         disappeared: $(printf '%s, ' "${minus[@]}" | sed 's/, $//')"
    [ "${#changed[@]}" -eq 0 ] || echo "         renamed or changed state: $(printf '%s, ' "${changed[@]}" | sed 's/, $//')"
  fi
  local docker_note=""
  if grep -q $'^meta\tdocker\toff$' "$before" || grep -q $'^meta\tdocker\toff$' "$after"; then
    docker_note=" Docker was NOT compared (a capture was taken with --no-docker)."
    echo "NOTE: Docker was not compared: containers, volumes and networks are not in these captures."
  fi
  echo "Summary for role $role in slot $S: $fails failure(s), $warns warning(s), $checks item(s) to check against the plan, $works working-tree change(s)."
  if [ "$fails" -gt 0 ]; then echo "RULE BROKEN: the $role changed something it must not.$docker_note"; return 1; fi
  if [ "$checks" -gt 0 ]; then
    echo "NOT DECIDED: no rule broken, but $checks item(s) need the orchestrator's judgement against the plan.$docker_note"
    return 0
  fi
  echo "Rule holds for the $role.$docker_note"
}

self_test() {
  # Never act on another repository: a git hook or a caller may have exported these.
  unset GIT_DIR GIT_INDEX_FILE GIT_WORK_TREE GIT_OBJECT_DIRECTORY GIT_ALTERNATE_OBJECT_DIRECTORIES GIT_COMMON_DIR
  # The throwaway repository is its own main checkout: its captures are slot 0's, whatever slot this runs in.
  unset CUBEBI_SLOT CUBEBI_SLOT_TEST_PREFIX
  local rc out base
  tmp="$(mktemp -d "${TMPDIR:-/tmp}/cubebi-fingerprint-selftest.XXXXXX")"
  trap 'rm -rf "$tmp"' EXIT
  local failures=0 passes=0
  expect() { # expect <description> <wanted exit> <actual exit>
    if [ "$2" = "$3" ]; then printf '  PASS  %s (exit %s)\n' "$1" "$3"; passes=$((passes + 1))
    else printf '  FAIL  %s (wanted exit %s, got %s)\n' "$1" "$2" "$3"; failures=$((failures + 1)); fi
  }
  has() { case "$out" in *"$1"*) echo 0 ;; *) echo 1 ;; esac; }
  hasnt() { case "$out" in *"$1"*) echo 1 ;; *) echo 0 ;; esac; }
  g() { GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1 git -C "$tmp/repo" -c user.name=self-test \
        -c user.email=self-test@example.invalid "$@"; }
  base=("$0" --repo "$tmp/repo" --env-file "$tmp/fake.env" --no-docker --slot 0)
  cap() { "${base[@]}" capture "$tmp/$1" >/dev/null; }
  cmp() { # cmp <before> <after> <role> [extra options...]
    local b="$1" a="$2" r="$3"; shift 3
    if out="$("$0" compare "$tmp/$b" "$tmp/$a" --role "$r" "$@" 2>&1)"; then rc=0; else rc=$?; fi
    printf '%s\n' "$out" | sed 's/^/        /'
  }
  # A hand-made capture: a real one marked as taken with docker on, plus extra records before the end marker.
  mk() { # mk <from> <to> <records>
    { sed -e '$d' -e $'s/^meta\tdocker\toff$/meta\tdocker\ton/' "$tmp/$1"; printf '%s\n' "$3" "$END_MARKER"; } >"$tmp/$2"
  }

  # A throwaway repository and a fake env file. The secret is generated now, so this script holds none.
  local value value2
  value="$(python3 -I -c 'import secrets; print(secrets.token_hex(24))')"
  value2="$(python3 -I -c 'import secrets; print(secrets.token_hex(24))')"
  printf 'FAKE_DB_PASSWORD=%s\nFAKE_PORT=18450\nFAKE_PEM="first-%s\nQUJDREVGR0hJSktMTU5PUA=\nlast"\nFAKE_AFTER=1\n' \
    "$value" "$value2" >"$tmp/fake.env"
  mkdir "$tmp/repo"
  g init -q -b main
  printf 'one\n' >"$tmp/repo/tracked.txt"
  printf 'backups/\n' >"$tmp/repo/.gitignore"
  # A compose file naming three live containers: two by container_name, one by Compose's default name.
  printf '%s\n' 'name: cubebi' 'services:' '  db:' '    image: postgres' '    container_name: cubebi-db' \
    '  platform:' '    container_name: "cubebi-platform"   # quoted' '  worker:' '    image: busybox' >"$tmp/repo/docker-compose.yml"
  g add tracked.txt .gitignore docker-compose.yml
  g commit -q -m init

  echo "Case 1: two captures with nothing changed, role reviewer"
  cap a.txt; cap b.txt
  cmp a.txt b.txt reviewer
  expect "identical captures pass for a reviewer" 0 "$rc"
  expect "the verdict says that Docker was not compared (--no-docker)" 0 "$(has 'Docker was NOT compared')"
  if grep -qF -e "$value" -e "$value2" "$tmp/a.txt"; then rc=1; else rc=0; fi
  expect "the capture does not contain the env values" 0 "$rc"
  if grep $'^env\t' "$tmp/a.txt" | grep -qvE $'^env\t[A-Za-z_][A-Za-z0-9_]*(#[0-9]+)?\t[0-9a-f]{64}$'; then rc=1; else rc=0; fi
  expect "the env section holds only key names and 64-hex hashes" 0 "$rc"
  if [ "$(grep -c $'^env\t' "$tmp/a.txt")" = 4 ] && ! grep -q 'QUJD' "$tmp/a.txt"; then rc=0; else rc=1; fi
  expect "a quoted value that spans lines gives one key, not extra keys" 0 "$rc"
  if [ "$(tail -n 1 "$tmp/a.txt")" = "$END_MARKER" ]; then rc=0; else rc=1; fi
  expect "the capture ends with the end marker" 0 "$rc"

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
  sed -i "s/^FAKE_DB_PASSWORD=.*/FAKE_DB_PASSWORD=$value-changed/" "$tmp/fake.env"
  cap f.txt
  cmp e.txt f.txt builder
  expect "a changed env key fails for a builder when not allowed" 1 "$rc"
  expect "the comparison output does not contain the env value" 0 "$(hasnt "$value")"

  echo "Case 6: the same env change, allowed"
  cmp e.txt f.txt builder --allow-env FAKE_PORT,FAKE_DB_PASSWORD
  expect "a changed env key passes for a builder when allowed" 0 "$rc"
  expect "an allowed change is still listed for judgement, not 'Rule holds'" 0 "$(has 'NOT DECIDED: no rule broken, but 1 item(s) need')"

  echo "Case 7: .git/config changed (a remote added)"
  cap g0.txt
  g remote add elsewhere https://example.invalid/other.git
  cap g1.txt
  cmp g0.txt g1.txt builder
  expect "a changed .git/config fails for a builder" 1 "$rc"
  expect "the failure names .git/config" 0 "$(has 'FAIL  .git/config changed')"
  cmp g0.txt g1.txt reviewer
  expect "a changed .git/config fails for a reviewer" 1 "$rc"
  g remote remove elsewhere

  echo "Case 8: a new hook, and a new line in .git/info/exclude"
  cap h0.txt
  printf '#!/bin/sh\nexit 0\n' >"$tmp/repo/.git/hooks/pre-commit"
  cap h1.txt
  cmp h0.txt h1.txt builder
  expect "a new hook fails for a builder" 1 "$rc"
  expect "the failure names the hook" 0 "$(has 'FAIL  git hook new:')"
  rm "$tmp/repo/.git/hooks/pre-commit"
  cap h2.txt
  printf 'secret-notes/\n' >>"$tmp/repo/.git/info/exclude"
  cap h3.txt
  cmp h2.txt h3.txt builder
  expect "a changed .git/info/exclude fails for a builder" 1 "$rc"

  echo "Case 9: a file removed under backups/, role builder"
  mkdir -p "$tmp/repo/backups"
  printf 'dump\n' >"$tmp/repo/backups/2026-12-01.sql"
  cap k0.txt
  rm "$tmp/repo/backups/2026-12-01.sql"
  cap k1.txt
  cmp k0.txt k1.txt builder
  expect "a removed backup fails for a builder" 1 "$rc"
  cmp k1.txt k0.txt builder
  expect "a new backup is only listed for a builder" 0 "$rc"
  expect "a 'new' line shows the new record's detail" 0 "$(has 'CHECK git-ignored file new: backups/2026-12-01.sql (5 bytes, modified')"

  # From here on the comparison is fed hand-made capture files, so no docker is called.
  local cubebi other1 other2
  cubebi=$'container\tcubebi-postgres\tid 3333333333333333cccc, started 2026-12-01T10:00:00Z, state running\ncontainer-net\tcubebi-postgres\tcubebi-net\nnetwork\tcubebi-net\tid 9999\nnetwork-member\tcubebi-net cubebi-postgres\tattached\nvolume\tcubebi-pgdata\tcreated 2026-12-01T09:00:00Z'
  other1=$'other-container\t1111111111111111aaaa\tother-app-db-1 running\nother-container\t2222222222222222bbbb\tother-app-web-1 running\nother-volume\tother-app_data\t\nother-network\tother-app_default\t'
  other2=$'other-container\t2222222222222222bbbb\tother-app-web-1 running\nother-container\t4444444444444444dddd\tother-test-runner-7 running\nother-volume\tother-test_cache\t\nother-network\tother-app_default\t'
  mk a.txt m1.txt "$other1"$'\n'"$cubebi"
  mk a.txt m2.txt "$other2"$'\n'"$cubebi"
  mk a.txt m3.txt "$other2"$'\n'"${cubebi/3333333333333333cccc, started 2026-12-01T10:00:00Z/5555555555555555eeee, started 2026-12-02T11:00:00Z}"

  echo "Case 10: other projects' containers and volumes changed, role reviewer"
  cmp m1.txt m2.txt reviewer
  expect "a changed set of other projects' containers is only a warning for a reviewer" 0 "$rc"
  expect "the warning names the containers that appeared and disappeared" 0 \
    "$(case "$out" in *"appeared: container other-test-runner-7"*"disappeared: container other-app-db-1"*) echo 0 ;; *) echo 1 ;; esac)"
  expect "the warning names the other projects' volumes" 0 \
    "$(case "$out" in *"volume other-test_cache"*"volume other-app_data"*) echo 0 ;; *) echo 1 ;; esac)"
  expect "no line is marked FAIL" 0 "$(hasnt FAIL)"

  echo "Case 11: the same change, role builder"
  cmp m1.txt m2.txt builder
  expect "a changed set of other projects' containers is only a warning for a builder" 0 "$rc"
  expect "the builder comparison prints the warning with the names" 0 \
    "$(case "$out" in *"WARNING: other projects'"*"other-test-runner-7"*) echo 0 ;; *) echo 1 ;; esac)"

  echo "Case 12: another project's container stopped"
  mk a.txt m4.txt "${other1/other-app-db-1 running/other-app-db-1 exited}"$'\n'"$cubebi"
  cmp m1.txt m4.txt reviewer
  expect "another project's state change is only a warning" 0 "$rc"
  expect "the warning names the container and the states" 0 "$(has "changed state: other-app-db-1 running -> exited")"

  echo "Case 13: a cubebi container recreated beside the same other-project change"
  cmp m1.txt m3.txt reviewer
  expect "a changed cubebi container still fails for a reviewer" 1 "$rc"
  cmp m1.txt m3.txt builder
  expect "a changed cubebi container is listed to check, not failed, for a builder" 0 "$rc"
  expect "the builder comparison lists the cubebi container under CHECK" 0 "$(has 'CHECK cubebi container changed: cubebi-postgres')"
  expect "the verdict says the item needs judgement instead of 'Rule holds'" 0 \
    "$(case "$out" in *"need the orchestrator's judgement"*) case "$out" in *"Rule holds"*) echo 1 ;; *) echo 0 ;; esac ;; *) echo 1 ;; esac)"

  echo "Case 14: a cubebi volume removed, and one recreated, role builder"
  mk a.txt m5.txt "$other1"$'\n'"${cubebi%$'\n'volume*}"
  cmp m1.txt m5.txt builder
  expect "a removed cubebi volume fails for a builder" 1 "$rc"
  mk a.txt m6.txt "$other1"$'\n'"${cubebi/created 2026-12-01T09:00:00Z/created 2026-12-02T12:00:00Z}"
  cmp m1.txt m6.txt builder
  expect "a recreated cubebi volume fails for a builder" 1 "$rc"
  mk a.txt m7.txt "$other1"$'\n'"${cubebi/cubebi-net$'\n'/cubebi-net,other-app_default$'\n'}"
  cmp m1.txt m7.txt builder
  expect "a cubebi container joined to another network is listed to check" 0 "$(has 'CHECK cubebi container networks changed: cubebi-postgres')"

  echo "Case 15: another project's container joined a cubebi network"
  mk a.txt m8.txt "$other1"$'\n'"$cubebi"$'\n'$'network-member\tcubebi-net other-app-web-1\tattached'
  cmp m1.txt m8.txt reviewer
  expect "a foreign container in a cubebi network fails for a reviewer" 1 "$rc"
  expect "the failure names the network and the container" 0 "$(has 'FAIL  a container of another project joined the cubebi network cubebi-net: other-app-web-1')"
  cmp m1.txt m8.txt builder
  expect "a foreign container in a cubebi network fails for a builder" 1 "$rc"
  expect "the builder failure names the network and the container" 0 "$(has 'FAIL  a container of another project joined the cubebi network cubebi-net: other-app-web-1')"
  mk a.txt m9.txt "$other1"$'\n'"$cubebi"$'\n'$'network-member\tcubebi-net cubebi-cube\tattached'
  cmp m1.txt m9.txt builder
  expect "a cubebi container joining a cubebi network is listed to check for a builder" 0 "$rc"
  expect "the new member is listed under CHECK with its detail" 0 "$(has 'CHECK cubebi network member new: cubebi-net cubebi-cube (attached)')"
  cmp m1.txt m9.txt reviewer
  expect "any membership change fails for a reviewer" 1 "$rc"

  echo "Case 16: a change from an empty value is printed the right way round"
  mk a.txt e0.txt "$other1"$'\n'"${cubebi/container-net$'\t'cubebi-postgres$'\t'cubebi-net/container-net$'\t'cubebi-postgres$'\t'}"
  cmp e0.txt m1.txt builder
  expect "the change shows the empty before value and the new value" 0 "$(has 'changed: cubebi-postgres (was (empty), now cubebi-net)')"

  echo "Case 17: compare refuses the same file twice, and a capture of another format"
  cmp a.txt a.txt reviewer
  expect "the same file twice is refused" 2 "$rc"
  expect "the refusal says why" 0 "$(has 'are the same file')"
  ln -s a.txt "$tmp/a-link.txt"
  cmp a.txt a-link.txt reviewer
  expect "the same file through a symbolic link is refused too" 2 "$rc"
  sed $'s/^meta\tformat\t.*/meta\tformat\tv2/' "$tmp/b.txt" >"$tmp/old-format.txt"
  cmp old-format.txt a.txt reviewer
  expect "a capture of another format version is refused" 2 "$rc"
  expect "the refusal names both versions" 0 "$(has "format v2, but this script reads $FORMAT")"

  echo "Case 18: a capture path inside the work tree"
  if out="$("${base[@]}" capture "$tmp/repo/notes/capture.txt" 2>&1)"; then rc=0; else rc=$?; fi
  printf '%s\n' "$out" | sed 's/^/        /'
  expect "a capture inside the work tree is refused" 2 "$rc"
  expect "the refusal says why" 0 "$(has 'refusing to write the capture inside the work tree')"
  if [ -e "$tmp/repo/notes" ]; then rc=1; else rc=0; fi
  expect "nothing was written inside the work tree" 0 "$rc"

  echo "Case 19: a truncated capture"
  head -n 5 "$tmp/b.txt" >"$tmp/t.txt"
  cmp a.txt t.txt reviewer
  expect "a capture without the end marker is rejected" 2 "$rc"
  expect "the error says the capture is incomplete" 0 "$(has 'is incomplete')"

  echo "Case 20: a live container appeared, was recreated, stopped or removed, role builder"
  if grep -qx $'live\tcubebi-db\tlisted' "$tmp/a.txt" && grep -qx $'live\tcubebi-platform\tlisted' "$tmp/a.txt" &&
    grep -qx $'live\tcubebi-worker-1\tlisted' "$tmp/a.txt"; then rc=0; else rc=1; fi
  expect "the capture lists the live containers named in the compose file" 0 "$rc"
  local live1 live2 rb1
  live1=$'container\tcubebi-db\tid 6666666666666666ffff, started 2026-12-01T10:00:00Z, state running\ncontainer-net\tcubebi-db\tcubebi-net'
  live2="${live1/6666666666666666ffff, started 2026-12-01T10:00:00Z/7777777777777777abcd, started 2026-12-03T10:00:00Z}"
  mk a.txt n0.txt "$other1"$'\n'"$cubebi"
  mk a.txt n1.txt "$other1"$'\n'"$cubebi"$'\n'"$live1"
  mk a.txt n2.txt "$other1"$'\n'"$cubebi"$'\n'"$live2"
  mk a.txt n3.txt "$other1"$'\n'"$cubebi"$'\n'"${live1/state running/state exited}"
  mk a.txt n4.txt "$other1"$'\n'"$cubebi"$'\n'"${live1/cubebi-net/cubebi-net,other-app_default}"
  cmp n1.txt n2.txt builder
  expect "a recreated live container fails for a builder" 1 "$rc"
  expect "the failure names the container and says it is live" 0 \
    "$(has 'FAIL  cubebi container changed: cubebi-db (was id 6666666666666666ffff')"
  cmp n1.txt n3.txt builder
  expect "a stopped live container fails for a builder" 1 "$rc"
  cmp n1.txt n0.txt builder
  expect "a removed live container fails for a builder" 1 "$rc"
  cmp n0.txt n1.txt builder
  expect "a live container that appeared fails for a builder" 1 "$rc"
  cmp n1.txt n4.txt builder
  expect "a live container whose networks changed fails for a builder" 1 "$rc"
  expect "  ... and the failure is on its networks" 0 "$(has 'FAIL  cubebi container networks changed: cubebi-db')"
  cmp n1.txt n2.txt reviewer
  expect "a recreated live container still fails for a reviewer" 1 "$rc"

  echo "Case 21: the copy's cubebi-rb-... containers, role builder"
  rb1=$'container\tcubebi-rb-db\tid 8888888888888888aaaa, started 2026-12-03T09:00:00Z, state running\ncontainer-net\tcubebi-rb-db\tcubebi-rb-net'
  mk a.txt r1.txt "$other1"$'\n'"$cubebi"$'\n'"$live1"$'\n'"$rb1"
  mk a.txt r2.txt "$other1"$'\n'"$cubebi"$'\n'"$live1"$'\n'"${rb1/8888888888888888aaaa, started 2026-12-03T09:00:00Z/9999999999999999bbbb, started 2026-12-03T09:30:00Z}"
  cmp n1.txt r1.txt builder
  expect "a cubebi-rb-... container that appeared does not fail a builder" 0 "$rc"
  expect "  ... it is listed under CHECK" 0 "$(has 'CHECK cubebi container new: cubebi-rb-db')"
  cmp r1.txt r2.txt builder
  expect "a recreated cubebi-rb-... container does not fail a builder" 0 "$rc"
  cmp r1.txt n1.txt builder
  expect "a removed cubebi-rb-... container does not fail a builder" 0 "$rc"

  echo "Case 22: a service renamed in the compose file between the captures, the old container recreated"
  cap s0.txt
  sed -i -e 's/^  db:$/  postgres:/' -e 's/container_name: cubebi-db$/container_name: cubebi-postgres/' \
    "$tmp/repo/docker-compose.yml"
  cap s1.txt
  if grep -qx $'live\tcubebi-postgres\tlisted' "$tmp/s1.txt" && ! grep -q $'^live\tcubebi-db\t' "$tmp/s1.txt"; then rc=0; else rc=1; fi
  expect "the after capture lists the renamed container, not the old one" 0 "$rc"
  mk s0.txt s0d.txt "$other1"$'\n'"$live1"
  mk s1.txt s1d.txt "$other1"$'\n'"$live2"
  cmp s0d.txt s1d.txt builder
  expect "the old container recreated still fails for a builder (the before list counts)" 1 "$rc"
  expect "  ... and the failure names it" 0 "$(has 'FAIL  cubebi container changed: cubebi-db')"
  expect "the changed live list itself is listed as working-tree work" 0 "$(has 'WORK  live container list (compose file) new: cubebi-postgres')"
  sed -i -e 's/^  postgres:$/  db:/' -e 's/container_name: cubebi-postgres$/container_name: cubebi-db/' \
    "$tmp/repo/docker-compose.yml"

  echo "Case 23: an empty or unreadable live list"
  mv "$tmp/repo/docker-compose.yml" "$tmp/compose.moved"
  cap u0.txt
  mv "$tmp/compose.moved" "$tmp/repo/docker-compose.yml"
  if grep -qx $'live\t(none)\t-' "$tmp/u0.txt"; then rc=0; else rc=1; fi
  expect "a missing compose file is recorded as an empty list" 0 "$rc"
  mk u0.txt u0d.txt "$other1"$'\n'"$cubebi"
  mk u0.txt u1d.txt "$other1"$'\n'"$cubebi"
  cmp u0d.txt u1d.txt builder
  expect "an empty live list in the before capture fails for a builder" 1 "$rc"
  expect "  ... saying why" 0 "$(has 'list of live containers in the before capture is empty or unreadable')"
  cmp u0d.txt u1d.txt reviewer
  expect "an empty live list in the before capture fails for a reviewer" 1 "$rc"
  grep -v $'^live\t' "$tmp/a.txt" >"$tmp/nolive.txt"
  mk nolive.txt v0.txt "$other1"$'\n'"$cubebi"
  cmp v0.txt m1.txt builder
  expect "a before capture with no live records at all fails for a builder" 1 "$rc"

  echo "Case 24: the live list also holds every container labelled as Compose project cubebi (docker stubbed)"
  if grep -q $'^live-unreadable\t' "$tmp/a.txt"; then rc=1; else rc=0; fi
  expect "the self-test's own compose file has no unreadable line" 0 "$rc"
  mkdir "$tmp/bin"
  # A stand-in for docker: the label query answers two names (one not in the compose file, as when the live stack
  # still runs a container that the branch's compose file no longer names); every other call answers nothing.
  printf '%s\n' '#!/bin/sh' \
    'case "$*" in' \
    '  "ps -a --filter label=com.docker.compose.project=cubebi --format {{.Names}}")' \
    '    [ -z "$STUB_LABELS_FAIL" ] || exit 1; printf "cubebi-platform\ncubebi-legacy\n" ;;' \
    'esac' 'exit 0' >"$tmp/bin/docker"
  chmod +x "$tmp/bin/docker"
  # The stand-in must be the docker the captures below run (G1 pass 2 of package 8, notes): if it could not be run, bash
  # would fall through to the real docker. It resolves by name, and its label answer is one no real stack gives.
  local stub_got stub_ans
  stub_got="$(env PATH="$tmp/bin:$PATH" bash --noprofile --norc -c 'command -v docker' 2>/dev/null || true)"
  stub_ans="$(env -u STUB_LABELS_FAIL PATH="$tmp/bin:$PATH" bash --noprofile --norc -c \
    'docker ps -a --filter label=com.docker.compose.project=cubebi --format "{{.Names}}"' 2>/dev/null | paste -sd' ' - || true)"
  if [ "$stub_got" != "$tmp/bin/docker" ] || [ "$stub_ans" != "cubebi-platform cubebi-legacy" ]; then
    echo "agent-fingerprint: --self-test stopped: the stand-in $tmp/bin/docker is not the docker the captures would run" >&2
    exit 2
  fi
  if out="$(PATH="$tmp/bin:$PATH" "$0" --repo "$tmp/repo" --env-file "$tmp/fake.env" capture "$tmp/l0.txt" 2>&1)"; then rc=0; else rc=$?; fi
  expect "a capture with Docker (stubbed) succeeds" 0 "$rc"
  if grep -qx $'live\tcubebi-legacy\tlisted' "$tmp/l0.txt" && grep -qx $'live\tcubebi-db\tlisted' "$tmp/l0.txt" &&
    grep -qx $'live\tcubebi-worker-1\tlisted' "$tmp/l0.txt" && [ "$(grep -c $'^live\tcubebi-platform\t' "$tmp/l0.txt")" = 1 ]; then rc=0; else rc=1; fi
  expect "the live list is the union of the compose file's names and the labelled containers, each once" 0 "$rc"
  local legacy1 legacy2
  legacy1=$'container\tcubebi-legacy\tid 1212121212121212abab, started 2026-12-01T10:00:00Z, state running\ncontainer-net\tcubebi-legacy\tcubebi-net'
  legacy2="${legacy1/1212121212121212abab, started 2026-12-01T10:00:00Z/3434343434343434cdcd, started 2026-12-03T10:00:00Z}"
  mk l0.txt l1.txt "$other1"$'\n'"$legacy1"
  mk l0.txt l2.txt "$other1"$'\n'"$legacy2"
  cmp l1.txt l2.txt builder
  expect "a recreated labelled container that the compose file does not name fails for a builder" 1 "$rc"
  expect "  ... and the failure names it" 0 "$(has 'FAIL  cubebi container changed: cubebi-legacy')"
  if out="$(STUB_LABELS_FAIL=1 PATH="$tmp/bin:$PATH" "$0" --repo "$tmp/repo" --env-file "$tmp/fake.env" capture "$tmp/l3.txt" 2>&1)"; then rc=0; else rc=$?; fi
  expect "a label query that fails stops the capture" 2 "$rc"
  if [ -e "$tmp/l3.txt" ]; then rc=1; else rc=0; fi
  expect "  ... and no capture file is written" 0 "$rc"
  mv "$tmp/repo/docker-compose.yml" "$tmp/compose.moved"
  if out="$(PATH="$tmp/bin:$PATH" "$0" --repo "$tmp/repo" --env-file "$tmp/fake.env" capture "$tmp/l4.txt" 2>&1)"; then rc=0; else rc=$?; fi
  mv "$tmp/compose.moved" "$tmp/repo/docker-compose.yml"
  mk l4.txt l4d.txt "$other1"; mk l4.txt l5d.txt "$other1"
  cmp l4d.txt l5d.txt builder
  expect "a missing compose file still fails when the labelled containers fill the list" 1 "$rc"
  expect "  ... saying the compose file names no container" 0 "$(has 'compose file: missing, unreadable, or it names no container')"

  echo "Case 25: a compose file the live-list parser cannot read fully"
  cp "$tmp/repo/docker-compose.yml" "$tmp/compose.orig"
  # unreadable_case <description> <sed expression...>: the compose file changed by sed must give a live-unreadable
  # record, and that record in the before capture must fail a builder.
  unreadable_case() {
    local what="$1"; shift
    sed "$@" "$tmp/compose.orig" >"$tmp/repo/docker-compose.yml"
    cap x0.txt
    if grep -q $'^live-unreadable\t' "$tmp/x0.txt"; then rc=0; else rc=1; fi
    expect "$what is recorded as unreadable" 0 "$rc"
    mk x0.txt x0d.txt "$other1"; mk x0.txt x1d.txt "$other1"
    cmp x0d.txt x1d.txt builder
    expect "  ... and fails a builder's comparison" 1 "$rc"
  }
  unreadable_case "a service line with an anchor" -e 's/^  platform:$/  platform: \&w/'
  unreadable_case "a quoted service key" -e 's/^  platform:$/  "platform":/'
  unreadable_case "a flow-style service" -e '/^  platform:$/{N;s/.*/  platform: {container_name: cubebi-platform}/}'
  unreadable_case "a container_name with a variable" -e 's/container_name: "cubebi-platform".*/container_name: cubebi-${X:-platform}/'
  unreadable_case "a quoted container_name key" -e 's/    container_name: "cubebi-platform"/    "container_name": "cubebi-platform"/'
  unreadable_case "a merge key in a service" -e 's/^  worker:$/  worker:\n    <<: *base/'
  unreadable_case "a tab in a service's indentation" -e 's/^    image: busybox$/\timage: busybox/'
  unreadable_case "a project name with a variable (worker has no container_name)" -e 's/^name: cubebi$/name: ${P:-cubebi}/'
  expect "  ... saying why" 0 "$(has 'the compose file could not be read fully (project name: service worker')"
  cmp x0d.txt x1d.txt reviewer
  expect "an unreadable line in the before capture fails a reviewer too" 1 "$rc"
  sed -e 's/^  db:$/  db:\n    environment:\n      container_name: cubebi-other/' "$tmp/compose.orig" >"$tmp/repo/docker-compose.yml"
  cap x2.txt
  if grep -qx $'live\tcubebi-db\tlisted' "$tmp/x2.txt" && ! grep -q 'cubebi-other' "$tmp/x2.txt" &&
    ! grep -q $'^live-unreadable\t' "$tmp/x2.txt"; then rc=0; else rc=1; fi
  expect "a container_name key deeper in a service (under environment) does not replace the service's name" 0 "$rc"
  cp "$tmp/compose.orig" "$tmp/repo/docker-compose.yml"
  cap x4.txt
  sed -e 's/^  platform:$/  platform: \&w/' "$tmp/compose.orig" >"$tmp/repo/docker-compose.yml"
  cap x3.txt
  cp "$tmp/compose.orig" "$tmp/repo/docker-compose.yml"
  mk x4.txt x4d.txt "$other1"; mk x3.txt x5d.txt "$other1"
  cmp x4d.txt x5d.txt builder
  expect "an unreadable line that appears only in the after capture does not fail a builder" 0 "$rc"
  expect "  ... it is listed under CHECK" 0 "$(has 'CHECK live container list: the compose file now has a line the parser cannot read')"
  cmp x4d.txt x5d.txt reviewer
  expect "  ... and fails a reviewer" 1 "$rc"

  echo "Case 26: names from the Compose project label are marked, and a labelled container that appears fails"
  if grep -qx $'live-label\tcubebi-platform\tcompose project cubebi' "$tmp/l0.txt" &&
    grep -qx $'live-label\tcubebi-legacy\tcompose project cubebi' "$tmp/l0.txt" &&
    ! grep -q $'^live-label\tcubebi-db\t' "$tmp/l0.txt" && ! grep -q $'^live-label\t' "$tmp/a.txt"; then rc=0; else rc=1; fi
  expect "the capture marks each labelled name, and only those (none with --no-docker)" 0 "$rc"
  if out="$(PATH="$tmp/bin:$PATH" "$0" --repo "$tmp/repo" --env-file "$tmp/fake.env" capture "$tmp/l6.txt" 2>&1)"; then rc=0; else rc=$?; fi
  cmp l0.txt l6.txt builder
  expect "two captures with the same labelled containers pass for a builder" 0 "$rc"
  local new1
  new1=$'live\tcubebi-new\tlisted\nlive-label\tcubebi-new\tcompose project cubebi\ncontainer\tcubebi-new\tid 5656565656565656efef, started 2026-12-03T10:00:00Z, state running\ncontainer-net\tcubebi-new\tcubebi-net'
  mk a.txt p0.txt "$other1"$'\n'"$cubebi"
  mk a.txt p1.txt "$other1"$'\n'"$cubebi"$'\n'"$new1"
  cmp p0.txt p1.txt builder
  expect "a container of project cubebi that the before list did not name, appearing, fails for a builder" 1 "$rc"
  expect "  ... and the failure names it" 0 "$(has 'FAIL  a container of Compose project cubebi appeared: cubebi-new')"
  expect "  ... its live record is worded as coming from the label" 0 \
    "$(has 'WORK  live container list (Compose project label) new: cubebi-new')"
  cmp p0.txt p1.txt reviewer
  expect "  ... and fails for a reviewer" 1 "$rc"
  cmp p1.txt p0.txt builder
  expect "a labelled container that disappears fails for a builder" 1 "$rc"
  expect "  ... and the failure names it" 0 "$(has 'FAIL  a container of Compose project cubebi disappeared: cubebi-new')"
  mk a.txt p2.txt "$other1"$'\n'"$cubebi"$'\n'"${new1/live-label*cubebi$'\n'/}"
  cmp p0.txt p2.txt builder
  expect "the same container without the label mark is still only listed (as format v5 did)" 0 "$rc"
  sed $'s/^meta\tformat\t.*/meta\tformat\tv5/' "$tmp/b.txt" >"$tmp/v5-format.txt"
  cmp v5-format.txt a.txt builder
  expect "a capture of the previous format v5 is refused" 2 "$rc"
  expect "  ... naming both versions" 0 "$(has "format v5, but this script reads $FORMAT")"
  sed $'s/^meta\tformat\t.*/meta\tformat\tv6/' "$tmp/b.txt" >"$tmp/v6-format.txt"
  cmp v6-format.txt a.txt builder
  expect "a capture of format v6 (before the index records) is refused" 2 "$rc"

  echo "Case 27: the one-shot container cubebi-migrate, expected in state exited"
  local mig1 mig2
  mig1=$'live\tcubebi-migrate\tlisted\ncontainer\tcubebi-migrate\tid 7878787878787878abab, started 2026-12-03T10:00:00Z, state exited\ncontainer-net\tcubebi-migrate\tcubebi-net'
  mig2="${mig1/7878787878787878abab, started 2026-12-03T10:00:00Z/9090909090909090cdcd, started 2026-12-03T11:00:00Z}"
  mk a.txt o1.txt "$other1"$'\n'"$cubebi"$'\n'"$live1"$'\n'"$mig1"
  mk a.txt o2.txt "$other1"$'\n'"$cubebi"$'\n'"$live1"$'\n'"$mig1"
  cmp o1.txt o2.txt builder
  expect "an exited one-shot container, unchanged, passes for a builder" 0 "$rc"
  expect "  ... with 'Rule holds'" 0 "$(has 'Rule holds for the builder')"
  cmp o1.txt o2.txt reviewer
  expect "  ... and for a reviewer" 0 "$rc"
  mk a.txt o3.txt "$other1"$'\n'"$cubebi"$'\n'"$live1"$'\n'"$mig2"
  cmp o1.txt o3.txt builder
  expect "the one-shot container run again (recreated, exited again) fails for a builder" 1 "$rc"
  expect "  ... and the failure names it as a live container" 0 "$(has 'FAIL  cubebi container changed: cubebi-migrate')"
  mk a.txt o4.txt "$other1"$'\n'"$cubebi"$'\n'"$live1"$'\n'"${mig1%%$'\n'container*}"
  cmp o1.txt o4.txt builder
  expect "the one-shot container removed fails for a builder" 1 "$rc"
  mk a.txt o5.txt "$other1"$'\n'"$cubebi"$'\n'"$live1"$'\n'"${mig1/state exited/state running}"
  cmp o1.txt o5.txt builder
  expect "the one-shot container started again (running) fails for a builder" 1 "$rc"
  expect "  ... saying it must be exited" 0 "$(has "FAIL  the one-shot container cubebi-migrate is in state 'running'; it must be 'exited'")"
  local realm1
  realm1=$'live\tcubebi-realm\tlisted\ncontainer\tcubebi-realm\tid 5656565656565656efef, started 2026-12-03T10:00:00Z, state running\ncontainer-net\tcubebi-realm\tcubebi-net'
  mk a.txt o5r.txt "$other1"$'\n'"$cubebi"$'\n'"$live1"$'\n'"$mig1"$'\n'"$realm1"
  mk a.txt o5s.txt "$other1"$'\n'"$cubebi"$'\n'"$live1"$'\n'"$mig1"$'\n'"$realm1"
  cmp o5r.txt o5s.txt reviewer
  expect "Keycloak's one-shot cubebi-realm found running fails, even unchanged" 1 "$rc"
  expect "  ... naming it" 0 "$(has "FAIL  the one-shot container cubebi-realm is in state 'running'; it must be 'exited'")"
  mk a.txt o6.txt "$other1"$'\n'"$cubebi"$'\n'"$live1"$'\n'"${mig1/state exited/state running}"
  cmp o5.txt o6.txt builder
  expect "a one-shot container running in both captures fails too (not only a change)" 1 "$rc"
  cmp o5.txt o6.txt reviewer
  expect "  ... for a reviewer as well" 1 "$rc"
  mk a.txt o7.txt "$other1"$'\n'"$cubebi"$'\n'"$live1"
  mk a.txt o8.txt "$other1"$'\n'"$cubebi"$'\n'"$live1"
  cmp o7.txt o8.txt builder
  expect "no one-shot container in either capture (a stack before migrations) passes" 0 "$rc"
  mk a.txt o9.txt "$other1"$'\n'"$cubebi"$'\n'"$live1"$'\n'"$mig1"$'\n'$'container\tcubebi-rb-migrate\tid 5151515151515151abab, started 2026-12-03T12:00:00Z, state exited'
  cmp o1.txt o9.txt builder
  expect "the copy's exited cubebi-rb-migrate does not fail a builder" 0 "$rc"
  expect "  ... it is listed under CHECK" 0 "$(has 'CHECK cubebi container new: cubebi-rb-migrate')"
  cp "$tmp/repo/docker-compose.yml" "$tmp/compose.keep"
  cp "$(dirname "$0")/../docker-compose.yml" "$tmp/repo/docker-compose.yml"
  cap rc0.txt
  cp "$tmp/compose.keep" "$tmp/repo/docker-compose.yml"
  if grep -qx $'live\tcubebi-migrate\tlisted' "$tmp/rc0.txt" && grep -qx $'live\tcubebi-platform\tlisted' "$tmp/rc0.txt" &&
    grep -qx $'live\tcubebi-proxy\tlisted' "$tmp/rc0.txt" &&
    grep -qx $'live\tcubebi-db-setup\tlisted' "$tmp/rc0.txt" && grep -qx $'live\tcubebi-keycloak\tlisted' "$tmp/rc0.txt" &&
    grep -qx $'live\tcubebi-realm\tlisted' "$tmp/rc0.txt" &&
    [ "$(grep -c $'^live\t' "$tmp/rc0.txt")" = 10 ] && ! grep -q $'^live-unreadable\t' "$tmp/rc0.txt"; then rc=0; else rc=1; fi
  expect "the repository's compose file gives ten live names, cubebi-migrate, cubebi-proxy and Keycloak's three among them, none unreadable" 0 "$rc"

  echo "Case 28: a staged change (git add, git rm), role builder"
  g reset -q
  cap s0.txt
  if grep -qx $'index\t0\t(none)' "$tmp/s0.txt"; then rc=0; else rc=1; fi
  expect "a capture with nothing staged records the index as (none)" 0 "$rc"
  printf 'four\n' >>"$tmp/repo/tracked.txt"
  cap s1.txt
  cmp s0.txt s1.txt builder
  expect "an unstaged edit passes for a builder" 0 "$rc"
  g add tracked.txt
  cap s2.txt
  cmp s0.txt s2.txt builder
  expect "a staged edit (git add) fails for a builder" 1 "$rc"
  expect "  ... naming the staged path" 0 "$(has 'FAIL  staged path new: tracked.txt (M)')"
  cmp s1.txt s2.txt builder
  expect "staging an edit that was there unstaged before fails too" 1 "$rc"
  cmp s0.txt s2.txt reviewer
  expect "a staged edit fails for a reviewer" 1 "$rc"
  g reset -q; g checkout -q -- tracked.txt
  g rm -q tracked.txt
  cap s3.txt
  cmp s0.txt s3.txt builder
  expect "a staged deletion (git rm) fails for a builder" 1 "$rc"
  expect "  ... naming the path and its status" 0 "$(has 'FAIL  staged path new: tracked.txt (D)')"
  g reset -q; g checkout -q -- tracked.txt
  printf 'five\n' >>"$tmp/repo/tracked.txt"; g add tracked.txt
  cap s4.txt
  printf 'six\n' >>"$tmp/repo/tracked.txt"; g add tracked.txt
  cap s5.txt
  cmp s4.txt s5.txt builder
  expect "a change to what was already staged before is listed, not failed, for a builder" 0 "$rc"
  expect "  ... under CHECK" 0 "$(has 'CHECK the index (staged changes against HEAD) changed')"
  printf 'staged later\n' >"$tmp/repo/newly.txt"; g add newly.txt
  cap s7.txt
  cmp s4.txt s7.txt builder
  expect "a path newly staged next to what was staged before fails for a builder" 1 "$rc"
  expect "  ... naming the new path and its status" 0 "$(has 'FAIL  staged path new: newly.txt (A)')"
  expect "  ... while the change to the index record itself stays under CHECK" 0 "$(has 'CHECK the index (staged changes against HEAD) changed')"
  cmp s4.txt s7.txt reviewer
  expect "a path newly staged next to what was staged before fails for a reviewer" 1 "$rc"
  g rm -q --cached newly.txt; rm -f "$tmp/repo/newly.txt"
  g rm -q --cached tracked.txt
  cap s8.txt
  cmp s4.txt s8.txt builder
  expect "an already staged path whose staged status changed (M to D) is listed, not failed, for a builder" 0 "$rc"
  expect "  ... under CHECK" 0 "$(has 'CHECK staged path changed: tracked.txt (was M, now D)')"
  g reset -q; g checkout -q -- tracked.txt
  cap s6.txt
  cmp s0.txt s6.txt reviewer
  expect "with the index and the file restored, the capture equals the first one" 0 "$rc"

  echo "Case 30 (format v8, plan 1.1 package 8): slots. A repository with worktrees for slots 1, 2 and 3, and a slot log"
  local M8="$tmp/r8" LOG="$tmp/slot-state.log"
  g8() { GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1 git -C "$1" -c user.name=self-test \
         -c user.email=self-test@example.invalid -c core.hooksPath=/dev/null "${@:2}"; }
  mkdir "$M8"; g8 "$M8" init -q -b main
  printf 'one\n' >"$M8/tracked.txt"; printf '.env\nbackups/\n' >"$M8/.gitignore"
  cp "$tmp/repo/docker-compose.yml" "$M8/docker-compose.yml"
  g8 "$M8" add -A; g8 "$M8" commit -q -m init
  g8 "$M8" update-ref refs/remotes/origin/main "$(g8 "$M8" rev-parse HEAD)"
  g8 "$M8" tag v-selftest
  g8 "$M8" worktree add -q -b pkg1 "$M8-slot1" main
  g8 "$M8" worktree add -q -b pkg2 "$M8-slot2" main
  g8 "$M8" worktree add -q --detach "$M8-slot3" main
  g8 "$M8" update-ref refs/remotes/origin/pkg2 "$(g8 "$M8" rev-parse HEAD)"
  printf 'MAIN_ONLY_KEY=%s\n' "$value" >"$M8/.env"
  mkdir -p "$M8/backups"; printf 'dump\n' >"$M8/backups/b1.dump"
  ev() { "$0" slot-event "$LOG" "$@" >/dev/null; }
  # c8 <file> [slot]: a capture of slot 1's worktree (or of the slot given) with the slot log.
  c8() { local sl="${2:-1}" r="$M8-slot${2:-1}"; [ "$sl" = 0 ] && r="$M8"
         "$0" --repo "$r" --slot "$sl" --slot-log "$LOG" --no-docker capture "$tmp/$1" >/dev/null; }
  c8 v0.txt; c8 v1.txt
  cmp v0.txt v1.txt builder
  expect "slot 1, nothing changed, nothing logged: rule holds" 0 "$(has 'Rule holds for the builder')"
  expect "  ... compare prints both event counts" 0 "$(has 'Slot log: 0 event(s) at the before capture, 0 at the after capture')"
  expect "  ... and each other slot's state at the before capture" 0 \
    "$(case "$out" in *"Slot 0 at the before capture: idle (no event)"*"Slot 2 at the before capture: idle (no event)"*"Slot 3 at the before capture"*) echo 0 ;; *) echo 1 ;; esac)"
  expect "the capture of slot 1 reads the main checkout's .env (a worktree has none)" 0 \
    "$(grep -qx $'meta\tenv-file\t'"$M8/.env" "$tmp/v0.txt" && grep -q $'^env\tMAIN_ONLY_KEY\t' "$tmp/v0.txt" && echo 0 || echo 1)"
  expect "  ... and records every worktree with its slot label" 0 \
    "$([ "$(grep -c $'^wt\t' "$tmp/v0.txt")" = 4 ] && grep -qx $'branch\t2\trefs/heads/pkg2' "$tmp/v0.txt" && echo 0 || echo 1)"

  echo "Case 31: a backup changed in the main checkout during a slot-1 capture pair (pass 1 B1)"
  printf 'changed\n' >"$M8/backups/b1.dump"; c8 v2.txt
  cmp v1.txt v2.txt builder
  expect "a changed backup in the main checkout fails slot 1's builder" 1 "$rc"
  printf 'dump\n' >"$M8/backups/b1.dump"; c8 v1.txt

  echo "Case 32: a quiet slot 2 (no event): its file, index, branch and copy"
  printf 'x\n' >>"$M8-slot2/tracked.txt"; c8 q1.txt
  cmp v1.txt q1.txt builder
  expect "a file changed in quiet slot 2's worktree fails" 1 "$rc"
  expect "  ... saying slot 2 was quiet" 0 "$(has "slot 2's working tree")"
  g8 "$M8-slot2" add tracked.txt; c8 q2.txt
  cmp q1.txt q2.txt builder
  expect "quiet slot 2's index staged fails" 1 "$rc"
  g8 "$M8-slot2" commit -q -m "slot 2 work"; c8 q3.txt
  cmp q2.txt q3.txt builder
  expect "quiet slot 2's branch moved fails" 1 "$rc"
  expect "  ... naming the ref of slot 2's branch" 0 "$(has "FAIL  ref of slot 2's branch changed: refs/heads/pkg2")"
  local rb2a rb2b
  rb2a=$'container\tcubebi-rb2-db\tslot 2 copy; id 1010101010101010aaaa, started 2026-12-11T09:00:00Z, state running\nvolume\tcubebi-rb2-pgdata\tslot 2 copy; created 2026-12-11T09:00:00Z'
  rb2b=$'container\tcubebi-rb2-db\tslot 2 copy; id 2020202020202020bbbb, started 2026-12-11T10:00:00Z, state running\nvolume\tcubebi-rb2-pgdata\tslot 2 copy; created 2026-12-11T10:00:00Z'
  mk q3.txt q4.txt "$cubebi"$'\n'"$rb2a"; mk q3.txt q5.txt "$cubebi"$'\n'"$rb2b"
  cmp q4.txt q5.txt builder
  expect "quiet slot 2's copy recreated fails" 1 "$rc"
  expect "  ... its throwaway volume recreated fails while slot 2 was quiet" 0 "$(has "FAIL  cubebi volume of slot 2 (2 copy) changed: cubebi-rb2-pgdata")"

  echo "Case 33: the same with a slot-2 event in the window: CHECK items with old and new values"
  c8 w0.txt
  ev 2 agent-start "builder pkg2"
  printf 'y\n' >>"$M8-slot2/tracked.txt"; g8 "$M8-slot2" commit -q -am "slot 2 more"
  g8 "$M8" update-ref refs/remotes/origin/pkg2 "$(g8 "$M8-slot2" rev-parse HEAD)"
  printf 'z\n' >"$M8-slot2/new-file.txt"
  c8 w1.txt
  cmp w0.txt w1.txt builder
  expect "slot 2 not quiet: its changes do not fail slot 1's builder" 0 "$rc"
  expect "  ... its branch moved is a CHECK item with the old and new id" 0 \
    "$(has "CHECK ref of slot 2's branch changed: refs/heads/pkg2 (was ")"
  expect "  ... its remote-tracking ref too" 0 "$(has "CHECK ref of slot 2's branch changed: refs/remotes/origin/pkg2")"
  expect "  ... and its untracked file" 0 "$(has "CHECK slot 2's working tree, untracked new: new-file.txt")"
  expect "  ... the window's event is printed" 0 "$(has 'Event in the window: ')"
  expect "  ... the verdict asks for attribution" 0 "$(has 'NOT DECIDED')"
  cmp w0.txt w1.txt reviewer
  expect "  ... and for a reviewer in slot 1 too (L5): listed, not failed" 0 "$rc"
  mk w0.txt w2.txt "$cubebi"$'\n'"$rb2a"; mk w1.txt w3.txt "$cubebi"$'\n'"$rb2b"
  cmp w2.txt w3.txt builder
  expect "slot 2's copy recreated while slot 2 was not quiet: CHECK (L9)" 0 "$rc"
  expect "  ... its throwaway volume listed with old and new value" 0 "$(has "CHECK cubebi volume of slot 2 (2 copy) changed: cubebi-rb2-pgdata (was slot 2 copy; created 2026-12-11T09:00:00Z")"
  local kh2a kh2b
  kh2a=$'volume\tcubebi-kimi-home2\tslot 2 kimi-standing; created 2026-12-01T09:00:00Z'
  kh2b=$'volume\tcubebi-kimi-home2\tslot 2 kimi-standing; created 2026-12-11T10:00:00Z'
  mk w0.txt w4.txt "$cubebi"$'\n'"$kh2a"; mk w1.txt w5.txt "$cubebi"$'\n'"$kh2b"
  cmp w4.txt w5.txt builder
  expect "cubebi-kimi-home2 recreated fails even while slot 2 was not quiet" 1 "$rc"
  cmp w4.txt w5.txt reviewer
  expect "  ... for a reviewer too" 1 "$rc"
  rm -f "$M8-slot2/new-file.txt"; ev 2 agent-end "builder pkg2 done"

  echo "Case 34: a builder in slot 2 ended mid-run, and the orchestrator committed there (events logged): CHECK"
  ev 2 agent-start "builder pkg2 round 2"
  c8 e0.txt
  ev 2 agent-end "builder pkg2 round 2 ended"; ev 2 orch-start "checkpoint commit pkg2"
  printf 'c\n' >>"$M8-slot2/tracked.txt"; g8 "$M8-slot2" commit -q -am "checkpoint"; ev 2 orch-end "checkpoint commit pkg2"
  c8 e1.txt
  cmp e0.txt e1.txt builder
  expect "slot 2 busy at the before capture, commits logged: no failure" 0 "$rc"
  expect "  ... the commit is a CHECK item" 0 "$(has "CHECK ref of slot 2's branch changed: refs/heads/pkg2")"
  expect "  ... slot 2's state at the before capture is printed with its time" 0 "$(has 'Slot 2 at the before capture: busy: agent-start at ')"
  expect "  ... with both event counts" 0 "$(has 'Slot log: 3 event(s) at the before capture, 6 at the after capture')"

  echo "Case 35: worktrees, branches and remote-tracking refs added or removed (L10, pass 3 S2 and S4)"
  c8 t0.txt
  g8 "$M8" worktree remove "$M8-slot3"; c8 t1.txt
  cmp t0.txt t1.txt builder
  expect "slot 3's worktree removed while slot 3 was quiet: failure" 1 "$rc"
  g8 "$M8" worktree add -q --detach "$M8-slot3" main; c8 t2.txt
  cmp t1.txt t2.txt builder
  expect "slot 3's worktree added while slot 3 was quiet: failure" 1 "$rc"
  ev 3 orch-start "remove and add slot 3's worktree"
  g8 "$M8" worktree remove "$M8-slot3"; c8 t3.txt
  cmp t2.txt t3.txt builder
  expect "slot 3's worktree removed while slot 3 was not quiet: CHECK" "0 0" "$rc $(has "CHECK worktree of slot 3 gone")"
  g8 "$M8" worktree add -q --detach "$M8-slot3" main; c8 t4.txt; ev 3 orch-end "slot 3 back"
  c8 t5.txt
  cmp t3.txt t4.txt builder
  expect "  ... and added again: CHECK" "0 0" "$(echo "$rc") $(has "CHECK worktree of slot 3 new")"
  g8 "$M8-slot3" switch -q -c pkg3; g8 "$M8" update-ref refs/remotes/origin/pkg3 "$(g8 "$M8" rev-parse main)"; c8 t6.txt
  cmp t5.txt t6.txt builder
  expect "a branch and its remote-tracking ref added in quiet slot 3: failure" 1 "$rc"
  expect "  ... naming both refs" 0 "$(case "$out" in *"FAIL  ref of slot 3's branch new: refs/heads/pkg3"*"FAIL  ref of slot 3's branch new: refs/remotes/origin/pkg3"*) echo 0 ;; *) echo 1 ;; esac)"
  ev 3 orch-start "start pkg3 in slot 3"
  g8 "$M8-slot3" switch -q -c pkg3b; g8 "$M8" update-ref refs/remotes/origin/pkg3b "$(g8 "$M8" rev-parse main)"
  g8 "$M8" update-ref refs/remotes/origin/pkg3 "$(g8 "$M8-slot2" rev-parse HEAD)"
  c8 t7.txt; ev 3 orch-end "pkg3b started"
  cmp t6.txt t7.txt builder
  expect "a branch and its remote-tracking ref added in non-quiet slot 3: CHECK" 0 "$rc"
  expect "  ... both listed with their ids" 0 "$(case "$out" in *"CHECK ref of slot 3's branch new: refs/heads/pkg3b ("*"CHECK ref of slot 3's branch new: refs/remotes/origin/pkg3b ("*) echo 0 ;; *) echo 1 ;; esac)"
  expect "  ... and pkg3's ref moved in that slot too: CHECK with old and new id" 0 "$(has "CHECK ref of slot 3's branch changed: refs/remotes/origin/pkg3 (was ")"
  c8 t8.txt
  ev 3 orch-start "drop pkg3"; g8 "$M8" branch -q -D pkg3; g8 "$M8" update-ref -d refs/remotes/origin/pkg3; c8 t9.txt
  ev 3 orch-end "pkg3 dropped"
  cmp t8.txt t9.txt builder
  expect "pkg3, checked out in no worktree now or then, removed: a ref of no slot, failure" 1 "$rc"
  c8 u0.txt; g8 "$M8" branch -q stray main; c8 u1.txt
  cmp u0.txt u1.txt builder
  expect "a branch of no slot added: failure" 1 "$rc"
  g8 "$M8" branch -q -D stray

  echo "Case 36: main, origin/main and a tag moved: failure, also while slot 0 was not quiet"
  ev 0 orch-start "records"
  c8 m0.txt
  printf 'm\n' >>"$M8/tracked.txt"; g8 "$M8" commit -q -am "on main"; c8 m1.txt
  cmp m0.txt m1.txt builder
  expect "main moved: failure" "1 0" "$rc $(has 'FAIL  ref changed: refs/heads/main')"
  g8 "$M8" update-ref refs/remotes/origin/main "$(g8 "$M8" rev-parse main)"; c8 m2.txt
  cmp m1.txt m2.txt builder
  expect "origin/main moved: failure" "1 0" "$rc $(has 'FAIL  ref changed: refs/remotes/origin/main')"
  g8 "$M8" tag -f v-selftest main >/dev/null; c8 m3.txt
  cmp m2.txt m3.txt builder
  expect "a tag moved: failure" "1 0" "$rc $(has 'FAIL  ref changed: refs/tags/v-selftest')"
  ev 0 orch-end "records done"

  echo "Case 36b: the objects-only fetch (plan 1.1 package 13, approach 3) moves nothing a capture records; a plain fetch does"
  local R36="$tmp/r36" U36="$tmp/r36-upstream" new36
  mkdir "$U36"; g8 "$U36" init -q -b main; printf 'one\n' >"$U36/a.txt"; cp "$tmp/repo/docker-compose.yml" "$U36/docker-compose.yml"; g8 "$U36" add -A; g8 "$U36" commit -q -m init
  g8 "$tmp" clone -q "$U36" "$R36"
  printf 'two\n' >>"$U36/a.txt"; g8 "$U36" commit -q -am "merged on the other side"; new36="$(g8 "$U36" rev-parse HEAD)"
  c36() { "$0" --repo "$R36" --slot 0 --no-docker capture "$tmp/$1" >/dev/null; }
  c36 f0.txt
  g8 "$R36" -c gc.auto=0 -c maintenance.auto=false -c remote.origin.followRemoteHEAD=never fetch -q --refmap= --no-tags --no-write-fetch-head origin refs/heads/main
  c36 f1.txt
  cmp f0.txt f1.txt reviewer
  expect "the objects-only fetch: the commit is here, and the two captures are identical" "0 0 0" \
    "$(g8 "$R36" cat-file -e "$new36^{commit}" 2>/dev/null && echo 0 || echo 1) $rc $(has 'The two fingerprints are identical')"
  g8 "$R36" fetch -q origin main; c36 f2.txt
  cmp f1.txt f2.txt builder
  expect "  ... the control, a plain 'git fetch origin main': failure" "1 0" "$rc $(has 'FAIL  ref changed: refs/remotes/origin/main')"

  echo "Case 37: the slot log rewritten rather than appended, and slot-event's refusals"
  c8 l0.txt
  cp "$LOG" "$tmp/log.keep"
  sed -i '1s/builder pkg2/builder pkgX/' "$LOG"; ev 1 orch-start "x"; c8 l1.txt
  cmp l0.txt l1.txt builder
  expect "a slot log rewritten (its first line changed): failure" "1 0" "$rc $(has 'it was rewritten, not appended')"
  cp "$tmp/log.keep" "$LOG"; c8 l2.txt
  cmp l0.txt l2.txt builder
  expect "  ... the same log restored: rule holds" 0 "$(has 'Rule holds for the builder')"
  head -n 2 "$tmp/log.keep" >"$LOG"; c8 l3.txt; cp "$tmp/log.keep" "$LOG"
  cmp l0.txt l3.txt builder
  expect "a slot log cut short: failure" 1 "$rc"
  local bad
  ev 2 agent-start "one"
  if out="$("$0" slot-event "$LOG" 2 agent-start "two" 2>&1)"; then rc=0; else rc=$?; fi
  expect "slot-event refuses a start while one is open" "2 0" "$rc $(has 'a start while one is open is refused')"
  if out="$("$0" slot-event "$LOG" 2 orch-end "x" 2>&1)"; then rc=0; else rc=$?; fi
  expect "slot-event refuses an end that does not match the open start" "2 0" "$rc $(has 'an end with no start is refused')"
  if out="$("$0" slot-event "$LOG" 3 agent-end "x" 2>&1)"; then rc=0; else rc=$?; fi
  expect "slot-event refuses an end with no start" 2 "$rc"
  for bad in 10 01 "" x ²; do
    if out="$("$0" slot-event "$LOG" "$bad" agent-start "x" 2>&1)"; then rc=0; else rc=$?; fi
    expect "slot-event refuses slot '$bad'" "2 0" "$rc $(has 'a slot is one digit, 0 to 9')"
  done
  if out="$("$0" slot-event "$LOG" 2 agent-end "done" 2>&1)"; then rc=0; else rc=$?; fi
  expect "slot-event appends a fitting end and prints the event count" "0 0" "$rc $(has "holds $(wc -l <"$LOG") event(s)")"
  cp "$LOG" "$tmp/log.keep"; printf 'not an event\n' >>"$LOG"
  if out="$("$0" slot-event "$LOG" 1 orch-end "x" 2>&1)"; then rc=0; else rc=$?; fi
  expect "slot-event refuses a log with a line it cannot read" 2 "$rc"
  cp "$tmp/log.keep" "$LOG"

  echo "Case 38: the binding of a capture, and a v7 capture"
  if out="$("$0" --repo "$M8-slot2" --slot 1 --no-docker capture "$tmp/b0.txt" 2>&1)"; then rc=0; else rc=$?; fi
  expect "a capture of slot 2's worktree with --slot 1: refused" 2 "$rc"
  if out="$("$0" --repo "$M8" --no-docker capture "$tmp/b1.txt" 2>&1)"; then rc=0; else rc=$?; fi
  expect "a capture of the main checkout without a slot while slot worktrees exist: refused (no default)" 2 "$rc"
  if out="$("$0" --repo "$M8" --slot 0 --no-docker capture "$M8-slot2/capture.txt" 2>&1)"; then rc=0; else rc=$?; fi
  expect "a capture written into another slot's worktree: refused" "2 no" "$rc $([ -e "$M8-slot2/capture.txt" ] && echo yes || echo no)"
  sed $'s/^meta\tformat\t.*/meta\tformat\tv7/' "$tmp/v0.txt" >"$tmp/v7-format.txt"
  cmp v7-format.txt v1.txt builder
  expect "a capture of format v7 is refused" "2 0" "$rc $(has "format v7, but this script reads $FORMAT")"
  c8 s1a.txt 1; c8 s2a.txt 2
  cmp s1a.txt s2a.txt builder
  expect "captures of two different slots compared: failure (meta slot)" 1 "$rc"

  echo "Case 39: copies of this script and slots.sh outside any repository, as the orchestrator runs them (G1 pass 1 S1)"
  local FPC="$tmp/fp-copies" r8s1 r8m
  r8s1="$(cd "$M8-slot1" && pwd -P)"; r8m="$(cd "$M8" && pwd -P)"
  mkdir "$FPC"
  cp "$SCRIPT_DIR/$(basename -- "$0")" "$FPC/agent-fingerprint.sh"; cp "$SCRIPT_DIR/slots.sh" "$FPC/slots.sh"
  # fpc <CUBEBI_SLOT or -> <arguments...>: runs the copy; sets out and rc.
  fpc() { local cs="$1"; shift
    if out="$( if [ "$cs" = - ]; then unset CUBEBI_SLOT; else export CUBEBI_SLOT="$cs"; fi
               bash "$FPC/agent-fingerprint.sh" "$@" 2>&1)"; then rc=0; else rc=$?; fi; }
  c8 c39x0.txt
  fpc - --repo "$M8-slot1" --slot 1 --slot-log "$LOG" --no-docker capture "$tmp/c39x1.txt"
  expect "the copy, --repo slot 1's worktree --slot 1: captured as slot 1 of that worktree" "0 0" \
    "$rc $(grep -qx $'meta\tslot\t1' "$tmp/c39x1.txt" && grep -qx $'meta\trepo\t'"$r8s1" "$tmp/c39x1.txt" && echo 0 || echo 1)"
  cmp c39x0.txt c39x1.txt reviewer
  expect "  ... identical to the capture the script in the tree took (the same code, the same state)" "0 0" "$rc $(has 'The two fingerprints are identical')"
  fpc 1 --repo "$M8-slot1" --slot-log "$LOG" --no-docker capture "$tmp/c39x2.txt"
  expect "the copy with CUBEBI_SLOT=1 instead of --slot: captured as slot 1" "0 0" "$rc $(grep -qx $'meta\tslot\t1' "$tmp/c39x2.txt" && echo 0 || echo 1)"
  fpc - --repo "$M8" --slot 0 --slot-log "$LOG" --no-docker capture "$tmp/c39x3.txt"
  expect "the copy, --repo the main checkout --slot 0: captured as slot 0" "0 0" \
    "$rc $(grep -qx $'meta\tslot\t0' "$tmp/c39x3.txt" && grep -qx $'meta\trepo\t'"$r8m" "$tmp/c39x3.txt" && echo 0 || echo 1)"
  fpc 1 --repo "$M8" --no-docker capture "$tmp/c39x4.txt"
  expect "the copy with CUBEBI_SLOT=1 and --repo the main checkout (slot 0): refused, no file" "2 0 no" \
    "$rc $(has 'slot: refused:') $([ -e "$tmp/c39x4.txt" ] && echo yes || echo no)"
  fpc - --repo "$M8-slot1" --slot 2 --no-docker capture "$tmp/c39x5.txt"
  expect "the copy with --slot 2 and --repo slot 1's worktree: refused, no file" "2 0 no" \
    "$rc $(has 'slot: refused:') $([ -e "$tmp/c39x5.txt" ] && echo yes || echo no)"
  fpc 2 --repo "$M8-slot1" --slot 1 --no-docker capture "$tmp/c39x6.txt"
  expect "the copy with CUBEBI_SLOT=2 and --slot 1: refused (they differ), no file" "2 0 no" \
    "$rc $(has '--slot 1 and CUBEBI_SLOT=2 differ') $([ -e "$tmp/c39x6.txt" ] && echo yes || echo no)"
  fpc - --slot 0 --no-docker capture "$tmp/c39x7.txt"
  expect "the copy without --repo: refused (its own folder is no checkout), no file" "2 0 no" \
    "$rc $(has 'slot: refused:') $([ -e "$tmp/c39x7.txt" ] && echo yes || echo no)"
  printf '# one more line\n' >>"$FPC/agent-fingerprint.sh"
  fpc - --repo "$M8-slot1" --slot 1 --slot-log "$LOG" --no-docker capture "$tmp/c39x8.txt"
  cmp c39x1.txt c39x8.txt builder
  expect "an after capture taken by changed code (one line added to the copy): failure" "1 0" \
    "$rc $(has "FAIL  the captures were taken differently: tool-fingerprint")"
  cp "$SCRIPT_DIR/$(basename -- "$0")" "$FPC/agent-fingerprint.sh"; printf '# one more line\n' >>"$FPC/slots.sh"
  fpc - --repo "$M8-slot1" --slot 1 --slot-log "$LOG" --no-docker capture "$tmp/c39x9.txt"
  cmp c39x1.txt c39x9.txt builder
  expect "  ... and by a changed slots.sh: failure" "1 0" "$rc $(has "FAIL  the captures were taken differently: tool-slots")"

  echo "Case 40: a slot's branch and its remote-tracking ref deleted after its worktree left it (pass 3 S4; G1 pass 1 S3)"
  c8 c39y0.txt
  ev 3 orch-start "pkg3b merged: slot 3 back to a detached main"
  g8 "$M8-slot3" switch -q --detach main; g8 "$M8" branch -q -D pkg3b; g8 "$M8" update-ref -d refs/remotes/origin/pkg3b
  c8 c39y1.txt; ev 3 orch-end "pkg3b deleted"
  cmp c39y0.txt c39y1.txt builder
  expect "slot 3's branch and origin ref deleted with a slot-3 event in the window: no failure (exit 0)" 0 "$rc"
  expect "  ... the branch is a CHECK item with its old id" 0 "$(has "CHECK ref of slot 3's branch gone: refs/heads/pkg3b (was ")"
  expect "  ... and so is its remote-tracking ref" 0 "$(has "CHECK ref of slot 3's branch gone: refs/remotes/origin/pkg3b (was ")"
  ev 3 orch-start "pkg3c in slot 3"
  g8 "$M8-slot3" switch -q -c pkg3c main; g8 "$M8" update-ref refs/remotes/origin/pkg3c "$(g8 "$M8" rev-parse main)"
  ev 3 orch-end "pkg3c started"
  c8 c39y2.txt
  g8 "$M8-slot3" switch -q --detach main; g8 "$M8" branch -q -D pkg3c; g8 "$M8" update-ref -d refs/remotes/origin/pkg3c
  c8 c39y3.txt
  cmp c39y2.txt c39y3.txt builder
  expect "the same with no slot-3 event in the window (slot 3 quiet): failure" 1 "$rc"
  expect "  ... naming the branch and its remote-tracking ref" 0 \
    "$(case "$out" in *"FAIL  ref of slot 3's branch gone: refs/heads/pkg3c"*"FAIL  ref of slot 3's branch gone: refs/remotes/origin/pkg3c"*) echo 0 ;; *) echo 1 ;; esac)"

  echo "Case 41: a worktree's .git file (G1 pass 1 of package 8, notes)"
  expect "a .git entry record for every worktree: 'folder' for the main checkout, a file hash for each slot worktree" 0 \
    "$([ "$(grep -c $'^gitentry\t' "$tmp/c39y3.txt")" = 4 ] && grep -qx $'gitentry\t0\tfolder' "$tmp/c39y3.txt" &&
       grep -qE $'^gitentry\t1\tfile:[0-9a-f]{64}$' "$tmp/c39y3.txt" && grep -qE $'^gitentry\t3\tfile:[0-9a-f]{64}$' "$tmp/c39y3.txt" && echo 0 || echo 1)"
  local gk1 gk2
  gk1="$(cat "$M8-slot1/.git")"; gk2="$(cat "$M8-slot2/.git")"
  c8 c39z0.txt
  # The same git folder, written differently (a trailing slash): git still works there, and the file changed.
  printf '%s/\n' "$gk1" >"$M8-slot1/.git"; c8 c39z1.txt
  cmp c39z0.txt c39z1.txt builder
  expect "the .git file of the builder's own slot (1) changed: failure" "1 0" "$rc $(has "FAIL  the .git entry of slot 1's worktree changed")"
  printf '%s\n' "$gk1" >"$M8-slot1/.git"; c8 c39z2.txt
  cmp c39z0.txt c39z2.txt reviewer
  expect "  ... written back: the captures are identical again" 0 "$rc"
  printf '%s/\n' "$gk2" >"$M8-slot2/.git"; c8 c39z3.txt
  cmp c39z2.txt c39z3.txt builder
  expect "the .git file of quiet slot 2 changed: failure" "1 0" "$rc $(has "FAIL  the .git entry of slot 2's worktree changed")"
  printf '%s\n' "$gk2" >"$M8-slot2/.git"; c8 c39z4.txt
  ev 2 orch-start "slot 2's .git file"; printf '%s/\n' "$gk2" >"$M8-slot2/.git"; c8 c39z5.txt; ev 2 orch-end "slot 2's .git file done"
  cmp c39z4.txt c39z5.txt builder
  expect "  ... while slot 2 was not quiet: a CHECK item" "0 0" "$rc $(has "CHECK the .git entry of slot 2's worktree changed")"
  printf '%s\n' "$gk2" >"$M8-slot2/.git"

  echo "Case 42: a copy whose slots.sh is missing, empty or defines no binding stops every mode (G1 pass 2 of package 8, S5)"
  local FPB="$tmp/fp-broken" bwhat log_lines
  mkdir "$FPB"; cp "$SCRIPT_DIR/$(basename -- "$0")" "$FPB/agent-fingerprint.sh"
  # fpb <arguments...>: runs the copy beside the broken slots.sh; sets out and rc.
  fpb() { if out="$(CUBEBI_SLOT=1 bash "$FPB/agent-fingerprint.sh" "$@" 2>&1)"; then rc=0; else rc=$?; fi; }
  log_lines="$(wc -l <"$LOG")"
  for bwhat in "missing|is missing or unreadable" "empty|is empty" "nobind|does not define slot_bind" "nolist|does not define the list of slots"; do
    case "${bwhat%%|*}" in
      missing) rm -f "$FPB/slots.sh" ;;
      empty) : >"$FPB/slots.sh" ;;
      nolist) sed 's/^SLOT_ALL=.*/SLOT_ALL=""/' "$SCRIPT_DIR/slots.sh" >"$FPB/slots.sh" ;;
      nobind) printf '%s\n' '# not the slot table' 'slot_sfx() { :; }' >"$FPB/slots.sh" ;;
    esac
    fpb --repo "$M8-slot1" --slot 1 --slot-log "$LOG" --no-docker capture "$tmp/c42-${bwhat%%|*}.txt"
    expect "slots.sh ${bwhat%%|*} beside the copy: capture stops (exit 2, saying so), no file" "2 0 no" \
      "$rc $(has "slots.sh ${bwhat#*|}") $([ -e "$tmp/c42-${bwhat%%|*}.txt" ] && echo yes || echo no)"
    fpb slot-event "$LOG" 1 orch-start "never logged"
    expect "  ... slot-event stops (exit 2), nothing appended to the slot log" "2 0 $log_lines" \
      "$rc $(has "slots.sh ${bwhat#*|}") $(wc -l <"$LOG")"
    fpb compare "$tmp/c39x1.txt" "$tmp/c39x2.txt" --role builder
    expect "  ... compare stops (exit 2) with no verdict line" "2 no" \
      "$rc $(case "$out" in *"Rule holds"* | *"NOT DECIDED"* | *"RULE BROKEN"*) echo yes ;; *) echo no ;; esac)"
  done

  echo "Case 43: the export line of CLAUDE.md's commands block, as written (G1 pass 2 of package 8, S5)"
  local R43="$tmp/r43" xblock xf xrc xout
  mkdir -p "$R43/scripts"; g8 "$R43" init -q -b main
  cp "$SCRIPT_DIR/$(basename -- "$0")" "$R43/scripts/agent-fingerprint.sh"; cp "$SCRIPT_DIR/slots.sh" "$R43/scripts/slots.sh"
  g8 "$R43" add -A; g8 "$R43" commit -q -m "guard scripts"
  # origin/main holds the approved guards; the worktree's own HEAD (a branch) then changes both of them.
  g8 "$R43" update-ref refs/remotes/origin/main HEAD
  g8 "$R43" switch -q -c pkg43
  for xf in agent-fingerprint.sh slots.sh; do printf '# changed on the branch\n' >>"$R43/scripts/$xf"; done
  g8 "$R43" commit -q -am "a changed guard"
  # xline <copy folder> <worktree>: the block from CLAUDE.md with its two placeholders filled in (empty if not found).
  xline() {
    python3 -I - "$SCRIPT_DIR/../CLAUDE.md" "$1" "$2" <<'XPY'
import shlex, sys
lines = open(sys.argv[1], encoding="utf-8").read().split("\n")
i = next((n for n, l in enumerate(lines) if l.startswith("F=<scratch>/fp-slotN; W=<slot's worktree>; ")), None)
j = None if i is None else next((n for n in range(i, len(lines)) if lines[n].startswith('done; echo "guard copies proved')), None)
if j is not None:
    block = "\n".join(lines[i:j + 1])
    print(block.replace("<scratch>/fp-slotN", shlex.quote(sys.argv[2])).replace("<slot's worktree>", shlex.quote(sys.argv[3])))
XPY
  }
  # xrun <copy folder> <worktree>: runs the block, then one more command in the same shell; sets xrc and xout.
  xrun() { xblock="$(xline "$1" "$2")"; xrc=0
           xout="$(cd "$tmp" && bash --noprofile --norc -c "$xblock"$'\n''echo "AFTER the export"' 2>&1)" || xrc=$?; }
  expect "CLAUDE.md holds the export line" yes "$([ -n "$(xline "$tmp/x" "$R43")" ] && echo yes || echo no)"
  expect "  ... and the workflow page's Guards holds the same lines" yes \
    "$(python3 -I - "$SCRIPT_DIR/../CLAUDE.md" "$SCRIPT_DIR/../docs/guide/workflow.md" <<'XPY'
import sys
c = open(sys.argv[1], encoding="utf-8").read().split("\n")
w = set(l[2:] for l in open(sys.argv[2], encoding="utf-8").read().split("\n") if l.startswith("  "))
i = next((n for n, l in enumerate(c) if l.startswith("F=<scratch>/fp-slotN; W=<slot's worktree>; ")), None)
j = None if i is None else next((n for n in range(i, len(c)) if c[n].startswith('done; echo "guard copies proved')), None)
print("yes" if j is not None and all(l in w for l in c[i:j + 1]) else "no")
XPY
)"
  xf="$tmp/fp-x43"
  xrun "$xf" "$R43"
  expect "a right worktree: exit 0, 'guard copies proved', the next command runs" "0 0 0" \
    "$xrc $(case "$xout" in *"guard copies proved: $xf"*) echo 0 ;; *) echo 1 ;; esac) $(case "$xout" in *"AFTER the export"*) echo 0 ;; *) echo 1 ;; esac)"
  expect "  ... each copy is the blob on origin/main, byte for byte" "0 0" \
    "$(for f in agent-fingerprint.sh slots.sh; do [ "$(git hash-object --no-filters -- "$xf/$f")" = "$(g8 "$R43" rev-parse "refs/remotes/origin/main:scripts/$f")" ] && echo 0 || echo 1; done | paste -sd' ' -)"
  expect "  ... and neither is the changed one the worktree's HEAD holds" "0 0" \
    "$(for f in agent-fingerprint.sh slots.sh; do [ "$(git hash-object --no-filters -- "$xf/$f")" != "$(g8 "$R43" rev-parse "HEAD:scripts/$f")" ] && echo 0 || echo 1; done | paste -sd' ' -)"
  xf="$tmp/fp-x43b"
  xrun "$xf" "$tmp/no-such-worktree"
  expect "a wrong worktree path: exit 1, it says stop, the next command does not run, no proved line" "1 0 1 1" \
    "$xrc $(case "$xout" in *"not exported and proved; stop"*) echo 0 ;; *) echo 1 ;; esac) $(case "$xout" in *"AFTER the export"*) echo 0 ;; *) echo 1 ;; esac) $(case "$xout" in *"guard copies proved"*) echo 0 ;; *) echo 1 ;; esac)"
  g8 "$R43" rm -q scripts/slots.sh; g8 "$R43" commit -q -m "no slots.sh"; g8 "$R43" update-ref refs/remotes/origin/main HEAD
  xf="$tmp/fp-x43c"
  xrun "$xf" "$R43"
  expect "an origin/main without scripts/slots.sh: exit 1, the next command does not run" "1 1" \
    "$xrc $(case "$xout" in *"AFTER the export"*) echo 0 ;; *) echo 1 ;; esac)"
  g8 "$R43" update-ref -d refs/remotes/origin/main
  xf="$tmp/fp-x43d"
  xrun "$xf" "$R43"
  expect "a repository without origin/main: exit 1, the next command does not run" "1 1" \
    "$xrc $(case "$xout" in *"AFTER the export"*) echo 0 ;; *) echo 1 ;; esac)"

  echo "Case 44: nine slots (plan 1.1 package 12): worktrees 1, 7 and 9, one named -slot10, and the containers started by hand"
  local M9="$tmp/r9" LOG9="$tmp/slot-state-9.log" sl
  mkdir "$M9"; g8 "$M9" init -q -b main
  printf 'one\n' >"$M9/tracked.txt"; printf '.env\nbackups/\n' >"$M9/.gitignore"; cp "$tmp/repo/docker-compose.yml" "$M9/docker-compose.yml"
  g8 "$M9" add -A; g8 "$M9" commit -q -m init
  for sl in 1 7 9; do g8 "$M9" worktree add -q -b "nine$sl" "$M9-slot$sl" main; done
  # c9 <file>: a capture of slot 1's worktree; ev9 <event...>: an event in this case's own log.
  c9() { "$0" --repo "$M9-slot1" --slot 1 --slot-log "$LOG9" --no-docker capture "$tmp/$1" >/dev/null; }
  ev9() { if out="$("$0" slot-event "$LOG9" "$@" 2>&1)"; then rc=0; else rc=$?; fi; }
  c9 n9a.txt
  expect "worktrees 7 and 9 carry their slot's label" "0 0" \
    "$(grep -q $'^branch\t7\trefs/heads/nine7$' "$tmp/n9a.txt" && echo 0 || echo 1) $(grep -q $'^branch\t9\trefs/heads/nine9$' "$tmp/n9a.txt" && echo 0 || echo 1)"
  printf 'x\n' >>"$M9-slot7/tracked.txt"; c9 n9b.txt
  cmp n9a.txt n9b.txt builder
  expect "a change in quiet slot 7: failure" 1 "$rc"
  expect "  ... because slot 7 was quiet, as the states say" "0 0" \
    "$(has '(slot 7 was quiet during the run)') $(has 'Slot 7 at the before capture: idle (no event); during the run: quiet')"
  expect "  ... with the number of items of each other slot" "0 0" "$(has 'Items of slot 7: 2 (2 failure(s), 0 to check)') $(has 'Items of slot 9: 0 (0 failure(s), 0 to check)')"
  ev9 7 agent-start "builder in slot 7"
  expect "an event of slot 7 is logged" "0 0" "$rc $(has 'slot 7 agent-start logged')"
  ev9 9 orch-start "slot 9's first use"
  expect "an event of slot 9 is logged" "0 0" "$rc $(has 'holds 2 event(s)')"
  ev9 10 orch-start "x"
  expect "an event of slot 10 is refused, and the log keeps its two lines" "2 2" "$rc $(wc -l <"$LOG9")"
  c9 n9c.txt; printf 'y\n' >>"$M9-slot7/tracked.txt"; printf 'y\n' >>"$M9-slot9/tracked.txt"; c9 n9d.txt
  cmp n9c.txt n9d.txt builder
  expect "a change in busy slots 7 and 9: no failure, CHECK items" "0 0 0" \
    "$rc $(has "CHECK slot 7's working tree, diff changed") $(has "CHECK slot 9's working tree, diff changed")"
  expect "  ... slot 9's event is read back with its state, and each slot's items are counted" "0 0 0" \
    "$(has 'Slot 9 at the before capture: busy: orch-start at ') $(has 'Items of slot 7: 1 (0 failure(s), 1 to check)') $(has 'Items of slot 9: 2 (0 failure(s), 2 to check)')"
  # An event of slot 10 in the log (not written by slot-event) is no event line.
  cp "$LOG9" "$tmp/log9.keep"; printf '2026-12-22T10:00:00Z\t10\torch-start\tx\n' >>"$LOG9"; c9 n9e.txt; cp "$tmp/log9.keep" "$LOG9"
  cmp n9d.txt n9e.txt builder
  expect "an event of slot 10 found in the log: failure" "1 0" "$rc $(has 'line 3 of the after slot log is not an event line')"
  g8 "$M9" worktree add -q --detach "$M9-slot10" main; c9 n9f.txt
  cmp n9d.txt n9f.txt builder
  expect "a worktree named -slot10 is no slot's: failure, whatever the log says" "1 0" "$rc $(has "(a worktree that is no slot's)")"
  # Containers a builder starts by hand: cubebi-selftestN-<check> follows slot N's state; a name of no row fails a reviewer.
  local h7 h10 hu
  h7=$'container\tcubebi-selftest7-x\tslot 7 test; id 1212121212121212aaaa, started 2026-12-22T10:00:00Z, state running'
  h10=$'container\tcubebi-selftest10-x\tid 1313131313131313aaaa, started 2026-12-22T10:00:00Z, state running'
  hu=$'container\tcubebi-unit7-x\tid 1414141414141414aaaa, started 2026-12-22T10:00:00Z, state running'
  mk n9a.txt n9g.txt "$cubebi"; mk n9a.txt n9h.txt "$cubebi"$'\n'"$h7"
  cmp n9g.txt n9h.txt reviewer
  expect "cubebi-selftest7-x appeared while slot 7 was quiet: failure, as slot 7's" "1 0" "$rc $(has 'FAIL  cubebi container of slot 7 (7 test) new: cubebi-selftest7-x')"
  mk n9d.txt n9i.txt "$cubebi"; mk n9d.txt n9j.txt "$cubebi"$'\n'"$h7"
  cmp n9i.txt n9j.txt reviewer
  expect "  ... while slot 7 was not quiet: a CHECK item, for a reviewer in slot 1 too" "0 0" "$rc $(has 'CHECK cubebi container of slot 7 (7 test) new: cubebi-selftest7-x')"
  mk n9d.txt n9k.txt "$cubebi"$'\n'"$h10"; mk n9d.txt n9l.txt "$cubebi"$'\n'"$hu"
  cmp n9i.txt n9k.txt reviewer
  expect "cubebi-selftest10-x is in no row: a failure for a reviewer, whoever was busy" "1 0" "$rc $(has 'FAIL  cubebi container new: cubebi-selftest10-x')"
  cmp n9i.txt n9l.txt reviewer
  expect "cubebi-unit7-x is in no row: the same" "1 0" "$rc $(has 'FAIL  cubebi container new: cubebi-unit7-x')"
  # A slot in neither list. A copy of the guard whose list of slots ends early: a change there is never a CHECK item.
  local FPS="$tmp/fp-short"
  mkdir "$FPS"; cp "$SCRIPT_DIR/$(basename -- "$0")" "$FPS/agent-fingerprint.sh"
  sed 's/^SLOT_ALL=.*/SLOT_ALL="0 1 2 9"/' "$SCRIPT_DIR/slots.sh" >"$FPS/slots.sh"
  if out="$(bash "$FPS/agent-fingerprint.sh" compare "$tmp/n9a.txt" "$tmp/n9b.txt" --role builder 2>&1)"; then rc=0; else rc=$?; fi
  expect "a slot that is in neither the quiet nor the busy list: failure, and it says so" "1 0 1" \
    "$rc $(has "(slot 7's state was not read") $(has "CHECK slot 7's")"
  g8 "$M9-slot7" commit -q -am "on nine7"; c9 n9m.txt
  if out="$(bash "$FPS/agent-fingerprint.sh" compare "$tmp/n9d.txt" "$tmp/n9m.txt" --role builder 2>&1)"; then rc=0; else rc=$?; fi
  expect "  ... its branch too, though that slot has an event in the log" "1 0" \
    "$rc $(has "FAIL  ref of slot 7's branch changed: refs/heads/nine7")"
  # That branch moves from slot 7 (busy) to slot 9, which another short list leaves out: the unread slot decides.
  g8 "$M9-slot9" commit -q -am "on nine9"; g8 "$M9-slot7" switch -q --detach; g8 "$M9-slot9" switch -q nine7
  printf 'z\n' >>"$M9-slot9/tracked.txt"; g8 "$M9-slot9" commit -q -am "nine7, from slot 9"; c9 n9o.txt
  sed 's/^SLOT_ALL=.*/SLOT_ALL="0 1 2 7"/' "$SCRIPT_DIR/slots.sh" >"$FPS/slots.sh"
  if out="$(bash "$FPS/agent-fingerprint.sh" compare "$tmp/n9m.txt" "$tmp/n9o.txt" --role builder 2>&1)"; then rc=0; else rc=$?; fi
  expect "  ... and a branch that a busy slot and an unread one both had: failure, as the unread one's" "1 0 1" \
    "$rc $(has "FAIL  ref of slot 9's branch changed: refs/heads/nine7") $(has "CHECK ref of slot 7's branch changed: refs/heads/nine7")"

  echo "Case 29: git diff HEAD cannot be read"
  printf 'three\n' >>"$tmp/repo/tracked.txt"
  local blob
  blob="$(g rev-parse HEAD:tracked.txt)"
  rm -f "$tmp/repo/.git/objects/${blob:0:2}/${blob:2}"
  if out="$("${base[@]}" capture "$tmp/broken.txt" 2>&1)"; then rc=0; else rc=$?; fi
  printf '%s\n' "$out" | sed 's/^/        /'
  expect "a failing git diff HEAD is an error" 2 "$rc"
  if [ -e "$tmp/broken.txt" ]; then rc=1; else rc=0; fi
  expect "no capture file is left behind" 0 "$rc"

  echo "Self-test: $passes assertion(s) passed, $failures failed."
  if [ "$failures" -eq 0 ]; then echo "Self-test passed."; return 0; fi
  echo "Self-test FAILED."; return 1
}

case "${args[0]:-}" in
  capture) [ "${#args[@]}" -eq 2 ] || usage; capture "${args[1]}" ;;
  compare) [ "${#args[@]}" -eq 3 ] || usage; compare "${args[1]}" "${args[2]}" ;;
  slot-event) [ "${#args[@]}" -ge 5 ] || usage; slot_event "${args[1]}" "${args[2]}" "${args[3]}" "${args[*]:4}" ;;
  self-test) self_test ;;
  *) usage ;;
esac
