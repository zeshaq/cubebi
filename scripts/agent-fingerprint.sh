#!/usr/bin/env bash
# Fingerprint of the repository and the stack, taken by the orchestrator before and after every sub-agent, so
# that what a sub-agent changed is checked rather than trusted (docs/design/operating-model.md, "Guards").
#
#   ./scripts/agent-fingerprint.sh capture <file>
#   ./scripts/agent-fingerprint.sh compare <before> <after> --role reviewer|builder [--allow-env KEY1,KEY2]
#   ./scripts/agent-fingerprint.sh --self-test
#
# Options for capture: --repo <path> (default: this repository), --env-file <path> (default: <repo>/.env),
# --no-docker (leave out the Docker sections; both captures must then use it, and compare says Docker was not
# compared). The capture file must be outside the work tree (use the session's scratch folder); a path inside it
# is refused. A capture ends with a marker line; compare rejects a file without it (a capture that stopped).
#
# A capture records:
#   git      HEAD and the current branch, every ref with its object id, the stash list,
#            git status --porcelain -uall, a SHA-256 of git diff HEAD, a SHA-256 of each untracked file, and
#            SHA-256s of .git/config, .git/info/exclude and every hook file that is not a .sample file;
#   index    whether anything is staged against HEAD ("(none)", or a SHA-256 of git diff --cached), and each staged
#            path with its status (format v7);
#   .env     the key names with a SHA-256 per key (never a value). Only KEY=value lines start a key; the further
#            lines of a quoted value that spans lines belong to that key;
#   ignored  a listing of the git-ignored docs/cloud-vs-core/source/ and backups/;
#   live     the names of the live containers: the union of a positive list read from <repo>/docker-compose.yml at
#            that moment (container_name, or <project>-<service>-1 for a service without one) and, when Docker is
#            captured, every existing container whose Compose project label is cubebi (a daemon-side filter, so no
#            other project's labels are read). "(none)" if both are empty. A service-level line or a container_name
#            value the parser cannot read (an anchor, a quoted or flow-style service, a variable in the name, a merge
#            key, a tab in the indentation, no project name for a service without container_name) is recorded as
#            "live-unreadable" with its line number. Each name the label query returned is also recorded as
#            "live-label" (format v6);
#   docker   the cubebi-... containers (ID, start time, state, attached networks), volumes (creation time) and
#            networks (ID, and the names of the containers attached to each); every other container by ID with its
#            name and state, and the names of every other volume and network. For other projects nothing else is
#            read: no environment, no labels, no inspect (a cubebi-... network's member list names them only).
#
# compare prints each difference in plain words, then a verdict. Rules:
#   both      HEAD, refs, stash and the .git/ files (config, info/exclude, hooks) must be identical. A container
#             that is not a cubebi-... container and joined a cubebi-... network is a failure.
#             Other projects' containers, volumes and networks that appeared, disappeared, were renamed or changed
#             state are a WARN that lists their names, never a failure: other projects on this host start and stop
#             their own containers, so the orchestrator attributes the change before accepting the result.
#   reviewer  everything belonging to this project must be identical.
#   builder   env keys may change only if named in --allow-env. Working-tree changes are the builder's work and
#             are listed (a changed live list included). A staged change where the "before" capture had none (the
#             index differs from HEAD: git add, git rm or git mv) is a failure, and so is a path staged that was
#             not staged before when something was; any other change to what was already staged (the same paths,
#             or fewer) is listed under CHECK. A cubebi-... volume removed or recreated, a file removed or
#             changed under backups/, and a live container (one named in the "before" capture's live list) that
#             appeared, changed, was recreated, stopped or was removed, or whose networks changed, is a failure, and
#             so is a live-label record that appeared or disappeared (a container of Compose project cubebi that
#             appeared between the captures, even one the "before" list did not name).
#             Other cubebi-... container (the cubebi-rb-... copy, throwaway containers), network and network-member
#             changes and other ignored-folder changes are listed under CHECK; when there are any, the verdict says
#             how many need the orchestrator's judgement against the plan instead of saying that the rule holds.
#   both      a one-shot container of the live stack (cubebi-migrate, which applies the migrations at every deploy,
#             and cubebi-db-setup and cubebi-realm, Keycloak's database and realm driver; each runs at a deploy and
#             then stays exited) found in the "after" capture in any state other than "exited" is a failure.
#             That it is not running is never a difference; like every live container, a builder that changed,
#             recreated or removed it fails by the rule above.
#   both      when Docker is compared, an empty or unreadable live list in the "before" capture is a failure, and so
#             is any live-unreadable record in the "before" capture (whether or not Docker is compared); a
#             live-unreadable record that appears in the "after" capture is listed under CHECK for a builder.
# compare refuses (exit 2) two paths that are the same file, and a capture of another format version.
# Exit codes: 0 no rule broken (read the verdict line), 1 the rule is broken, 2 usage or capture error.
# Needs: bash, git, python3, sha256sum, realpath, docker (unless --no-docker). Writes only the capture file.
set -euo pipefail

usage() { sed -n '2,40p' "$0" | sed 's/^# \{0,1\}//'; exit 2; }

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

FORMAT=v7
# Containers of the live stack that run once and then stay in state "exited" by design (docker-compose.yml).
ONE_SHOT="cubebi-migrate cubebi-db-setup cubebi-realm"
END_MARKER=$'end\tcapture\tcomplete'
# One record per line: section <TAB> key <TAB> value. Lines starting with # are comments and are not compared.
rec() { printf '%s\t%s\t%s\n' "$1" "$2" "$3"; }
sha() { sha256sum | cut -c1-64; }
die() { echo "agent-fingerprint: $*" >&2; exit 2; }

capture_records() {
  local g
  g=(git -C "$repo" --no-optional-locks)
  echo "# cubebi agent fingerprint $FORMAT, taken $(date -u +%Y-%m-%dT%H:%M:%SZ)"
  rec meta format "$FORMAT"
  rec meta repo "$(cd "$repo" && pwd)"
  rec meta env-file "$env_file"
  rec meta docker "$([ "$docker_on" = 1 ] && echo on || echo off)"

  local head
  head="$("${g[@]}" rev-parse --verify -q HEAD || true)"
  rec head commit "${head:-none}"
  rec head branch "$("${g[@]}" symbolic-ref -q HEAD || echo detached)"
  "${g[@]}" for-each-ref --format='ref%09%(refname)%09%(objectname)'
  if "${g[@]}" rev-parse --verify -q refs/stash >/dev/null; then
    "${g[@]}" stash list --format='stash%09%gd%09%H'
  fi

  "${g[@]}" status --porcelain -uall | while IFS= read -r line; do rec status "$line" ""; done
  # A diff that cannot be read is an error, never hashed as empty.
  local diff_sha
  diff_sha="$("${g[@]}" diff "${head:-4b825dc642cb6eb9a060e54bf8d69288fbee4904}" --binary --no-color --no-ext-diff \
    --no-textconv | sha)" || die "git diff HEAD failed in $repo"
  rec diff "git diff HEAD" "$diff_sha"
  # The index: what is staged against HEAD, one record per path and one hash over the staged diff (format v7). A
  # builder never stages (no git add, git rm or git mv), so a staged change where there was none is a failure.
  local staged staged_sha
  staged="$("${g[@]}" diff --cached --name-status --no-renames -z "${head:-4b825dc642cb6eb9a060e54bf8d69288fbee4904}" |
    tr '\0' '\n')" || die "git diff --cached failed in $repo"
  if [ -z "$staged" ]; then
    rec index staged "(none)"
  else
    staged_sha="$("${g[@]}" diff --cached --binary --no-color --no-ext-diff --no-textconv \
      "${head:-4b825dc642cb6eb9a060e54bf8d69288fbee4904}" | sha)" || die "git diff --cached failed in $repo"
    rec index staged "$staged_sha"
    printf '%s\n' "$staged" | paste - - | while IFS=$'\t' read -r st f; do rec staged "$f" "$st"; done
  fi
  "${g[@]}" ls-files --others --exclude-standard -z | while IFS= read -r -d '' f; do
    if [ -L "$repo/$f" ]; then rec untracked "$f" "symlink:$(readlink "$repo/$f" | sha)"
    elif [ -f "$repo/$f" ]; then rec untracked "$f" "$(sha <"$repo/$f")"
    else rec untracked "$f" "unreadable"; fi
  done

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

  # The live containers: a positive list of names from the compose file, not everything outside a name pattern,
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
' "$repo/docker-compose.yml"

  for d in docs/cloud-vs-core/source backups; do
    if [ -d "$repo/$d" ]; then
      (cd "$repo" && find "$d" -type f -printf 'ignored\t%p\t%s bytes, modified %TY-%Tm-%Td %TH:%TM:%TS\n' | LC_ALL=C sort)
    else
      rec ignored "$d" "(absent)"
    fi
  done

  if [ "$docker_on" = 1 ]; then
    local v id name state n info
    docker volume ls -q | LC_ALL=C sort | while IFS= read -r v; do
      case "$v" in
        cubebi-*) rec volume "$v" "created $(docker volume inspect -f '{{.CreatedAt}}' "$v" 2>/dev/null || echo '(gone)')" ;;
        *) rec other-volume "$v" "" ;;
      esac
    done
    docker network ls --no-trunc --format '{{.Name}}	{{.ID}}' | LC_ALL=C sort | while IFS=$'\t' read -r n id; do
      case "$n" in
        cubebi-*)
          rec network "$n" "id $id"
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
            rec container "$name" "id $id, started ${info%%|*}, state $state"
            rec container-net "$name" "$(printf '%s' "${info#*|}" | tr ' ' '\n' | grep -v '^$' | LC_ALL=C sort | paste -sd, -)"
            ;;
          *) rec other-container "$id" "$name $state" ;;
        esac
      done
  fi
  printf '%s\n' "$END_MARKER"
}

capture() {
  local out="$1" top gitdir out_abs
  git -C "$repo" rev-parse --git-dir >/dev/null 2>&1 || die "$repo is not a git repository"
  [ "$docker_on" = 0 ] || command -v docker >/dev/null || die "docker not found (use --no-docker)"
  top="$(realpath "$(git -C "$repo" rev-parse --show-toplevel)")"
  gitdir="$(realpath "$(git -C "$repo" rev-parse --absolute-git-dir)")"
  out_abs="$(realpath -m "$out")"
  case "$out_abs/" in
    "$top"/* | "$gitdir"/*)
      die "refusing to write the capture inside the work tree ($top): it would show up in the capture itself and" \
        "could be committed. Write it to the session's scratch folder." ;;
  esac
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
  echo "agent-fingerprint: captured $(grep -vc '^#' "$out_abs") records to $out_abs"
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
  # The live containers named in the "before" capture, that is in the compose file at the starting commit.
  local live_list="," live_name
  while IFS= read -r live_name; do live_list+="$live_name,"; done < <(awk -F'\t' '$1 == "live" && $3 == "listed" { print $2 }' "$before")
  if ! grep -q $'^meta\tdocker\toff$' "$before" && ! grep -q $'^meta\tdocker\toff$' "$after" && [ "$live_list" = "," ]; then
    fails=$((fails + 1))
    printf '  %-5s %s\n' FAIL "the list of live containers in the before capture is empty or unreadable, so live containers cannot be told apart"
  fi
  # Whether the "before" capture had anything staged ("none" or "some").
  local staged_before=some
  if grep -qx $'index\tstaged\t(none)' "$before"; then staged_before=none; fi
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
  local US=$'\x1f'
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
    case "$kind" in
      added) text="new: $key${new:+ ($new)}" ;;
      removed) text="gone: $key${old:+ (was $old)}" ;;
      *) text="changed: $key (was ${old:-(empty)}, now ${new:-(empty)})" ;;
    esac
    case "$section" in
      meta) level=FAIL; text="the captures were taken differently: $key (was '$old', now '$new')" ;;
      head) level=FAIL; text="HEAD $text" ;;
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
        if [ "$kind" = added ]; then level=CHECK; else level=FAIL; text="$text (a live volume was removed or recreated)"; fi ;;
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
    # For a reviewer, any difference in this project's records breaks the rule.
    [ "$role" = reviewer ] && level=FAIL
    case "$level" in
      FAIL) fails=$((fails + 1)) ;; CHECK) checks=$((checks + 1)) ;; WORK) works=$((works + 1)) ;;
    esac
    printf '  %-5s %s\n' "$level" "$text"
  done < <(awk -F'\t' -v OFS="$US" '
    /^#/ { next }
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
  echo "Summary for role $role: $fails failure(s), $warns warning(s), $checks item(s) to check against the plan, $works working-tree change(s)."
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
  base=("$0" --repo "$tmp/repo" --env-file "$tmp/fake.env" --no-docker)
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
  if grep -qx $'index\tstaged\t(none)' "$tmp/s0.txt"; then rc=0; else rc=1; fi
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
  self-test) self_test ;;
  *) usage ;;
esac
