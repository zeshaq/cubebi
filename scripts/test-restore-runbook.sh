#!/usr/bin/env bash
# Runs the backup and restore runbook (docs/runbooks/backup-restore.md) against a running stack, block by block,
# exactly as written, and checks what every step leaves behind. The procedure removes and restores the app's saved
# content, so it runs against a throwaway stack only:
#
#   (in a copy's folder) ./scripts/test-restore-runbook.sh          # the rehearsal runs it so, against cubebi-rb-…
#   CUBEBI_TESTS_ALLOW_LIVE=1 ./scripts/test-restore-runbook.sh      # the stack on 18450: CI's own stack, or on the
#                                                                    # owner's word only
#   ./scripts/test-restore-runbook.sh --self-test                    # the allow-list, the block guards and the
#                                                                    # restore block's image check, with a stub
#                                                                    # docker; no container is touched
#
# The target, checked before any Docker command:
#   - CUBEBI_URL, with test-api.sh's allow-list: http://127.0.0.1:1855x or http://localhost:1855x (one optional
#     trailing slash) is a copy, container prefix cubebi-rb; http://127.0.0.1:18450 or http://localhost:18450 is the
#     stack on 18450, accepted only with CUBEBI_TESTS_ALLOW_LIVE=1, prefix cubebi; any other spelling is refused.
#     The default is http://127.0.0.1:18450, refused without CUBEBI_TESTS_ALLOW_LIVE=1. A CUBEBI_PREFIX that
#     disagrees is refused.
#   - The folder the blocks run in is the tree this script belongs to. Its docker-compose.yml must name the same
#     stack: for a copy exactly one "name: cubebi-rb" and no cubebi-… name, subnet or port of the live stack; for
#     the stack on 18450 "name: cubebi" and no cubebi-rb-… name. Then `docker compose config` (read-only), run with
#     the same clean environment as the blocks, must resolve to that project with every container named <prefix>-….
#   - The blocks, after the one mechanical change for a copy (every cubebi-… container name becomes cubebi-rb-…),
#     pass two guards. (1) Every command a block starts, also inside $( ), is on an allow-list: set, umask, mkdir, :,
#     echo, exit, [, cat, date, git rev-parse, docker and ./scripts/verify.sh, with the keywords if/then/else/elif/fi
#     and case/esac, and assignments to lower-case names. Everything else is refused, among them cd, pushd, popd,
#     eval, source, ".", exec, env and every shell; so is a shell's name or an option that changes folder (-C,
#     --chdir, --directory, --workdir, --work-tree, --git-dir, --project-directory) anywhere in a block, a backquote,
#     an arithmetic or process substitution, a here-document whose delimiter is not quoted, a quote or command
#     inside ${…}, and a block bash -n does not parse. (2) Every docker command is one of `docker exec [-i]
#     <prefix>-db`, `docker compose stop platform`, `docker compose up -d --wait`, `docker image inspect -f
#     '{{.Id}}' <prefix>-platform|proxy|cube:local` and `docker container inspect -f '{{.Image}}'
#     <prefix>-migrate|platform|proxy|cube|cube-refresh` (all read-only).
#
# The blocks are the fenced sh blocks whose first line is "# runbook-block: <name>" (backup, counts, restore,
# drop-saved, put-back, drop-older). Each runs as `bash -c <block>` in the folder with a clean environment (HOME,
# PATH, TMPDIR, LANG, Docker's own client variables if set, DUMP or OLDER when the case names one; for a copy also
# the six variables that point verify.sh at it). Nothing is added to a block: no `set -e`, no wrapper, no function.
#
# Cases (CUBEBI_RESTORE_CASES, a comma-separated subset, runs only those; default all, in this order):
#   success     back up; a backup never overwrites a file; change the content; back up again; restore the first
#               dump: the content and schema_migrations are the dump's, bi_app owns every table and sequence,
#               public is as a new database has it, the platform is up, the old content is in the set-aside
#               schema; drop it.
#   second      a second backup-and-restore cycle after the first (public is now a recreated schema).
#   unset       DUMP unset: the restore stops, nothing changed, the platform still runs; put it back (a no-op).
#   unreadable  a file pg_restore --list cannot read: the same.
#   damaged     a dump whose table of contents reads but whose data is cut short: the restore fails after the
#               content was set aside; put it back: the content is what it was.
#   earlier     after a restore that failed (damaged dump), the restore is run again with a good dump: it refuses,
#               says to put the earlier one back, and changes nothing; the drop block refuses too, because public
#               holds no app tables, and deletes nothing; put it back: the content is what it was.
#   refused     a dump from a newer version (a schema_migrations row no file has): the migrations refuse, `up`
#               fails, the platform is not started; put it back: everything is as before.
#   undo        put-back after a restore that completed: it prints what it is about to drop and put back, and the
#               content from before the restore is back.
#   older       a dump with no schema_migrations (taken before versioned migrations): the restore succeeds, the
#               runner applies and records the baseline 0001, and the content is the dump's.
#   two         a dump taken while a set-aside schema existed (as backups before 2026-12-03 could be): after its
#               restore there are two set-aside schemas; a backup now leaves both out; drop and put-back refuse;
#               drop-older refuses the newest and an unset OLDER, drops the older one; put it back.
# Each case checks the content hash (charts, dashboards, dashboard_items; only the hash is printed) and the rows of
# schema_migrations afterwards. Test content is a chart named apitest-restore-…; it ends in the set-aside schema
# and is dropped with it, or is deleted by the test. The dumps and env copies the blocks write into the folder's
# backups/ are removed at the end (only files that did not exist at the start); a scratch database
# cubebi_rrtest_future is made for the refused, older and two cases and dropped again.
#
# Exit status: 0 every check passed; 1 a check failed (or a set-aside schema is left: run the put-back block);
# 2 refused or unusable. Needs: bash, docker with compose, python3, sha256sum. Takes several minutes.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd -P)"
SELF="$ROOT/scripts/$(basename "$0")"
RUNBOOK="$ROOT/docs/runbooks/backup-restore.md"
BLOCK_NAMES="backup counts restore drop-saved put-back drop-older"
ALL_CASES="success,second,unset,unreadable,damaged,earlier,refused,undo,older,two"
SCRATCH_DB="cubebi_rrtest_future"

refuse() { printf 'test-restore-runbook: %s\n' "$*" >&2; exit 2; }

# ---- Guards (functions; the self-test calls them directly) -------------------------------------------------------

# choose_target <url> <allow-live> <prefix or empty>: prints "<prefix> <project> <url>" or the reason, returns 1.
choose_target() {
  local url="${1%/}" prefix
  if [[ "$url" =~ ^http://(127\.0\.0\.1|localhost):1855[0-9]$ ]]; then
    prefix="cubebi-rb"
  elif [[ "$url" =~ ^http://(127\.0\.0\.1|localhost):18450$ ]]; then
    if [ "$2" != 1 ]; then
      echo "refusing $url: that is the live stack, and the runbook test removes and restores its content. Run it" \
        "on a copy (the rehearsal does). Only the owner may ask for CUBEBI_TESTS_ALLOW_LIVE=1 (CI sets it for its" \
        "own throwaway stack)."
      return 1
    fi
    prefix="cubebi"
  else
    echo "refusing CUBEBI_URL=$url: only http://127.0.0.1:1855x or http://localhost:1855x (a copy) is accepted."
    return 1
  fi
  if [ -n "$3" ] && [ "$3" != "$prefix" ]; then
    echo "CUBEBI_PREFIX=$3 does not match $url (container prefix $prefix)."; return 1
  fi
  echo "$prefix $prefix $url"
}

# check_compose_text <compose file> <prefix>: the folder's compose file names the chosen stack. Reads the file only.
check_compose_text() {
  local f="$1" p="$2" names leftover
  { [ -f "$f" ] && [ ! -L "$f" ]; } || { echo "no compose file at $f"; return 1; }
  names="$(grep -E '^name:' "$f" || true)"
  [ "$names" = "name: $p" ] || { echo "$f does not declare exactly one 'name: $p' (it has: ${names:-none})"; return 1; }
  if [ "$p" = cubebi-rb ]; then
    leftover="$(grep -oE 'cubebi-[a-z0-9-]*' "$f" | grep -vE '^cubebi-rb(-|$)' | sort -u | tr '\n' ' ' || true)"
    [ -z "$leftover" ] || { echo "$f still names the live stack: $leftover"; return 1; }
    if grep -qE '10\.246\.10\.|127\.0\.0\.1:1845' "$f"; then echo "$f has the live subnet or ports"; return 1; fi
  else
    if grep -qE 'cubebi-rb' "$f"; then echo "$f names a copy (cubebi-rb-…), not the stack on 18450"; return 1; fi
  fi
  return 0
}

# extract_blocks <runbook>: prints the blocks as JSON {name: text}, or the reason and returns 1.
extract_blocks() {
  python3 - "$1" "$BLOCK_NAMES" <<'PY'
import json, re, sys
try:
    lines = open(sys.argv[1], encoding="utf-8").read().split("\n")
except OSError as e:
    print("cannot read the runbook: %s" % e); sys.exit(1)
want, found, i = sys.argv[2].split(), {}, 0
while i < len(lines):
    if lines[i].strip() == "```sh":
        j = i + 1
        while j < len(lines) and lines[j].strip() != "```":
            j += 1
        body = lines[i + 1:j]
        m = re.fullmatch(r"# runbook-block: ([a-z-]+)", body[0]) if body else None
        if m:
            if m.group(1) in found:
                print("two blocks are marked %s" % m.group(1)); sys.exit(1)
            found[m.group(1)] = "\n".join(body) + "\n"
        i = j
    i += 1
missing = [n for n in want if n not in found]
extra = [n for n in found if n not in want]
if missing or extra:
    print("runbook blocks: missing %s, unknown %s" % (missing, extra)); sys.exit(1)
print(json.dumps(found))
PY
}

# The guard of every block (S7 of package 5's review): an allow-list of what a block may start a command with, also
# inside $( ). Read into a variable, because adapt_blocks gets the blocks on stdin.
IFS= read -r -d '' COMMAND_GUARD_PY <<'PY' || true
import re, subprocess

ALLOWED = {"set", "umask", "mkdir", ":", "echo", "exit", "[", "cat", "date", "git", "docker", "./scripts/verify.sh"}
THEN_COMMAND = {"if", "then", "else", "elif", "!"}      # a command follows these keywords
SHELLS = {"sh", "bash", "dash", "zsh", "ksh", "mksh", "fish", "busybox"}
CHDIR = re.compile(r"-[A-Za-z]*C|--(chdir|directory|workdir|work-tree|git-dir|project-directory)(=|$)")
REDIR = re.compile(r"(\d*)(<<<|<<-|<<|>>|>&|<&|>\||<>|>|<)|&>>|&>")
OPS = ("&&", "||", ";;", "|&", ";", "&", "|", "(", ")")
WORD_END = set(" \t\n;&|()<>")


class Refused(Exception):
    pass


def skip_brace(t, i):
    """i: just after "${". Returns the index after the matching "}"; refuses anything but a plain expansion."""
    j = t.find("}", i)
    if j < 0:
        raise Refused("an unterminated ${")
    if re.search(r"['\"`{]|\$\(", t[i:j]):
        raise Refused("a quote, brace or command inside ${...}")
    return j + 1


def find_close(t, i):
    """i: just after "$(". Returns the index of the matching ")"."""
    depth = 1
    while i < len(t):
        c = t[i]
        if c == "\\":
            i += 2
            continue
        if c == "'":
            j = t.find("'", i + 1)
            if j < 0:
                raise Refused("an unterminated quote")
            i = j + 1
            continue
        if c == '"':
            i = skip_dq(t, i + 1, None)
            continue
        if c == "`":
            raise Refused("a backquote")
        if t.startswith("${", i):
            i = skip_brace(t, i + 2)
            continue
        if c == "(":
            depth += 1
        elif c == ")":
            depth -= 1
            if depth == 0:
                return i
        i += 1
    raise Refused("an unterminated $(")


def substitution(t, i, subs):
    """i: at "$(". Records the inner text (checked later like a block) and returns the index after the ")"."""
    if t.startswith("$((", i):
        raise Refused("an arithmetic expansion")
    j = find_close(t, i + 2)
    if subs is not None:
        subs.append(t[i + 2:j])
    return j + 1


def skip_dq(t, i, subs):
    """i: just after an opening double quote. Returns the index after the closing one."""
    while i < len(t):
        c = t[i]
        if c == "\\":
            i += 2
            continue
        if c == '"':
            return i + 1
        if c == "`":
            raise Refused("a backquote")
        if t.startswith("$(", i):
            i = substitution(t, i, subs)
            continue
        if t.startswith("${", i):
            i = skip_brace(t, i + 2)
            continue
        i += 1
    raise Refused("an unterminated double quote")


def read_word(t, i, subs):
    start = i
    while i < len(t) and t[i] not in WORD_END:
        c = t[i]
        if c == "\\":
            i += 2
        elif c == "'":
            j = t.find("'", i + 1)
            if j < 0:
                raise Refused("an unterminated quote")
            i = j + 1
        elif c == '"':
            i = skip_dq(t, i + 1, subs)
        elif c == "`":
            raise Refused("a backquote")
        elif t.startswith("$(", i):
            i = substitution(t, i, subs)
        elif t.startswith("${", i):
            i = skip_brace(t, i + 2)
        else:
            i += 1
    return t[start:i], i


def tokenize(t):
    toks, subs, pending, i = [], [], [], 0
    while i < len(t):
        c = t[i]
        if t.startswith("\\\n", i):
            i += 2
        elif c in " \t":
            i += 1
        elif c == "\n":
            toks.append(("op", "\n"))
            i += 1
            for delim, strip in pending:      # here-document bodies: quoted, so nothing in them expands
                while True:
                    if i >= len(t):
                        raise Refused("an unterminated here-document")
                    j = t.find("\n", i)
                    j = len(t) if j < 0 else j
                    line, i = t[i:j], j + 1
                    if (line.lstrip("\t") if strip else line) == delim:
                        break
            pending = []
        elif c == "#":
            j = t.find("\n", i)
            i = len(t) if j < 0 else j
        elif REDIR.match(t, i):
            m = REDIR.match(t, i)
            op, i = m.group(2) or m.group(0), m.end()
            while i < len(t) and t[i] in " \t":
                i += 1
            if i >= len(t) or t[i] in WORD_END:
                raise Refused("a redirection without a file (or a process substitution)")
            raw, i = read_word(t, i, subs)
            if op in ("<<", "<<-"):
                if not re.fullmatch(r"'[A-Za-z_]+'", raw):
                    raise Refused("a here-document whose delimiter is not quoted (%s)" % raw)
                pending.append((raw[1:-1], op == "<<-"))
            toks.append(("redir", raw))
        else:
            for op in OPS:
                if t.startswith(op, i):
                    toks.append(("op", op))
                    i += len(op)
                    break
            else:
                raw, i = read_word(t, i, subs)
                toks.append(("w", raw))
    if pending:
        raise Refused("an unterminated here-document")
    return toks, subs


def check_commands(t, depth=0):
    if depth > 4:
        raise Refused("command substitutions nested too deep")
    toks, subs = tokenize(t)
    expect, case, i = True, [], 0
    while i < len(toks):
        kind, v = toks[i]
        i += 1
        if kind == "redir":
            continue
        if kind == "op":
            if case and case[-1] == "pattern":
                if v == ")":
                    case[-1], expect = "body", True
                elif v not in ("\n", "|", "("):
                    raise Refused("%r in a case pattern" % v)
            elif v == ";;":
                if not case:
                    raise Refused(";; outside a case")
                case[-1] = "pattern"
            else:
                expect = v != ")"
            continue
        if v in SHELLS:
            raise Refused("another shell: %s" % v)
        if CHDIR.match(v):
            raise Refused("an option that changes folder: %s" % v)
        if case and case[-1] == "pattern":
            if v == "esac":
                case.pop()
                expect = False
            continue
        if not expect:
            continue
        if re.match(r"[A-Za-z_][A-Za-z0-9_]*\+?=", v):
            if not re.match(r"[a-z_][a-z0-9_]*=", v):
                raise Refused("an assignment to a name that is not lower case: %s" % v.split("=")[0])
            continue
        if v in THEN_COMMAND:
            continue
        if v == "fi" or (v == "esac" and case):
            if v == "esac":
                case.pop()
            expect = False
            continue
        if v == "case":
            if i + 1 >= len(toks) or toks[i][0] != "w" or toks[i + 1] != ("w", "in"):
                raise Refused("a case without in")
            i += 2
            case.append("pattern")
            continue
        if v not in ALLOWED:
            raise Refused("a command that is not on the allow-list: %s" % v[:40])
        if v == "git" and (i >= len(toks) or toks[i] != ("w", "rev-parse")):
            raise Refused("git other than git rev-parse")
        expect = False
    if case:
        raise Refused("an unterminated case")
    for sub in subs:
        check_commands(sub, depth + 1)


def command_guard(text):
    """None when every command the block starts is allowed, else the reason."""
    if subprocess.run(["bash", "-n"], input=text.encode(), capture_output=True).returncode != 0:
        return "bash -n does not parse it"
    try:
        check_commands(text)
    except Refused as e:
        return str(e)
    return None
PY

# adapt_blocks <prefix>: reads the JSON of extract_blocks on stdin, applies the one mechanical change for a copy
# (cubebi-<name> -> cubebi-rb-<name>), checks every command a block starts (the allow-list above) and every docker
# command, and prints the JSON again. Prints the reason and returns 1 if a block could reach anything but the chosen
# stack and folder.
adapt_blocks() {
  python3 -c "$COMMAND_GUARD_PY"'
import json, re, sys
prefix = sys.argv[1]
blocks = json.load(sys.stdin)
bad = []
for name, text in blocks.items():
    if prefix == "cubebi-rb":
        text = re.sub(r"\bcubebi-(?!rb-)(?=[a-z])", "cubebi-rb-", text)
    why = command_guard(text)
    if why:
        bad.append("%s: %s" % (name, why))
    for tok in re.findall(r"cubebi-[a-z0-9-]*", text):
        if not tok.startswith(prefix + "-") or (prefix == "cubebi" and tok.startswith("cubebi-rb")):
            bad.append("%s: the name %s is not a container of the chosen stack" % (name, tok))
    if re.search(r"docker-compose|COMPOSE_|DOCKER_|--project|--file|--context|--host", text):
        bad.append("%s: a Compose or Docker option or variable that could choose another stack" % name)
    p = re.escape(prefix)
    for m in re.finditer(r"\bdocker\b(.*)", text):
        rest = m.group(1)
        if re.match(r" exec (-i )?" + p + r"-db ", rest):
            continue
        if re.match(r" compose (stop platform|up -d --wait)(\s|$)", rest):
            continue
        if re.match(r" image inspect -f \x27\{\{\.Id\}\}\x27 " + p + r"-(platform|proxy|cube):local(\s|\)|$)", rest):
            continue
        if re.match(r" container inspect -f \x27\{\{\.Image\}\}\x27 " + p + r"-(migrate|platform|proxy|cube|cube-refresh)(\s|\)|$)", rest):
            continue
        bad.append("%s: docker command not allowed: docker %s" % (name, rest.strip()[:60]))
    blocks[name] = text
if bad:
    print("; ".join(bad)); sys.exit(1)
print(json.dumps(blocks))
' "$1"
}

# check_resolved <prefix>: the JSON of `docker compose config` on stdin resolves to that project and container names.
check_resolved() {
  python3 -c '
import json, sys
prefix = sys.argv[1]
try:
    cfg = json.loads(sys.stdin.read())
except ValueError:
    print("docker compose config did not print JSON"); sys.exit(1)
bad = []
if cfg.get("name") != prefix:
    bad.append("project %r" % cfg.get("name"))
services = cfg.get("services") or {}
if not services:
    bad.append("no services")
for n, s in services.items():
    c = str(s.get("container_name") or "")
    if not c.startswith(prefix + "-") or (prefix == "cubebi" and c.startswith("cubebi-rb")):
        bad.append("service %s: container %r" % (n, c))
if bad:
    print("Compose resolves this folder to something else: " + "; ".join(bad)); sys.exit(1)
' "$1"
}

# ---- Self-test ---------------------------------------------------------------------------------------------------
self_test() {
  local passes=0 failures=0 rc out url
  tmp="$(mktemp -d "${TMPDIR:-/tmp}/cubebi-rrtest-selftest.XXXXXX")"
  trap 'rm -rf -- "$tmp"' EXIT
  expect() { if [ "$2" = "$3" ]; then printf '  PASS  %s\n' "$1"; passes=$((passes + 1));
             else printf '  FAIL  %s (wanted %s, got %s)\n' "$1" "$2" "$3"; failures=$((failures + 1)); fi; }
  # A stub docker that records every call; the refusals must not call it at all.
  mkdir "$tmp/bin"
  printf '#!/bin/sh\necho "$*" >> "%s/docker-calls"\nexit 0\n' "$tmp" >"$tmp/bin/docker"
  chmod +x "$tmp/bin/docker"
  echo "The live stack, by any spelling, without CUBEBI_TESTS_ALLOW_LIVE=1 (stub docker; must exit 2 before any call)"
  for url in "" http://127.0.0.1:18450 http://localhost:18450/ http://127.0.0.1:18450/api HTTP://127.0.0.1:18450 \
    http://LOCALHOST:18450 'http://[::1]:18450' http://127.0.0.1.:18450 http://user@127.0.0.1:18450 \
    http://0.0.0.0:18450 http://127.1:18450 http://127.0.0.1:018450 https://127.0.0.1:18450 'http://127.0.0.1:18450 '; do
    rm -f "$tmp/docker-calls"
    rc=0
    if [ -z "$url" ]; then
      env -u CUBEBI_URL -u CUBEBI_TESTS_ALLOW_LIVE PATH="$tmp/bin:$PATH" bash "$SELF" >/dev/null 2>&1 || rc=$?
    else
      env -u CUBEBI_TESTS_ALLOW_LIVE PATH="$tmp/bin:$PATH" CUBEBI_URL="$url" bash "$SELF" >/dev/null 2>&1 || rc=$?
    fi
    expect "CUBEBI_URL='${url:-(unset)}' is refused with exit 2" 2 "$rc"
    expect "  ... before any docker command" no "$([ -e "$tmp/docker-calls" ] && echo yes || echo no)"
  done
  echo "Other refusals before any docker command"
  rm -f "$tmp/docker-calls"; rc=0
  env -u CUBEBI_TESTS_ALLOW_LIVE PATH="$tmp/bin:$PATH" CUBEBI_URL=http://127.0.0.1:18550 CUBEBI_PREFIX=cubebi \
    bash "$SELF" >/dev/null 2>&1 || rc=$?
  expect "a copy's address with CUBEBI_PREFIX=cubebi is refused" 2 "$rc"
  expect "  ... before any docker command" no "$([ -e "$tmp/docker-calls" ] && echo yes || echo no)"
  rm -f "$tmp/docker-calls"; rc=0
  env -u CUBEBI_TESTS_ALLOW_LIVE PATH="$tmp/bin:$PATH" CUBEBI_URL=http://127.0.0.1:18550 CUBEBI_RESTORE_CASES=nonsense \
    bash "$SELF" >/dev/null 2>&1 || rc=$?
  expect "an unknown case name is refused" 2 "$rc"
  if grep -qx 'name: cubebi' "$ROOT/docker-compose.yml"; then
    # This tree is the repository (not a copy): a copy's address must be refused, because the folder is the live one.
    rm -f "$tmp/docker-calls"; rc=0
    env -u CUBEBI_TESTS_ALLOW_LIVE PATH="$tmp/bin:$PATH" CUBEBI_URL=http://127.0.0.1:18550 bash "$SELF" >/dev/null 2>&1 || rc=$?
    expect "a copy's address run from the repository (compose name cubebi) is refused" 2 "$rc"
    expect "  ... before any docker command" no "$([ -e "$tmp/docker-calls" ] && echo yes || echo no)"
  fi

  echo "The target choice"
  out="$(choose_target http://127.0.0.1:18550/ 0 "")"; expect "a copy's address with one trailing slash is the copy" "cubebi-rb cubebi-rb http://127.0.0.1:18550" "$out"
  out="$(choose_target http://localhost:18450 1 "")"; expect "the stack on 18450 with CUBEBI_TESTS_ALLOW_LIVE=1" "cubebi cubebi http://localhost:18450" "$out"
  rc=0; choose_target http://127.0.0.1:18450 0 "" >/dev/null || rc=$?; expect "18450 without the allow is refused" 1 "$rc"
  rc=0; choose_target http://127.0.0.1:18550// 0 "" >/dev/null || rc=$?; expect "two trailing slashes are refused" 1 "$rc"

  echo "The compose file of the folder"
  cp "$ROOT/docker-compose.yml" "$tmp/c.yml"
  sed -i -E 's/^name: .*/name: cubebi/; s/cubebi-rb-/cubebi-/g; s/10\.246\.11\./10.246.10./g; s/127\.0\.0\.1:1855/127.0.0.1:1845/g' "$tmp/c.yml"
  rc=0; check_compose_text "$tmp/c.yml" cubebi >/dev/null || rc=$?; expect "the live compose file passes for the stack on 18450" 0 "$rc"
  rc=0; check_compose_text "$tmp/c.yml" cubebi-rb >/dev/null || rc=$?; expect "the live compose file is refused for a copy" 1 "$rc"
  sed -E 's/^name: cubebi$/name: cubebi-rb/; s/cubebi-/cubebi-rb-/g; s/name: cubebi-rb-rb/name: cubebi-rb/; s/10\.246\.10\./10.246.11./g; s/127\.0\.0\.1:1845/127.0.0.1:1855/g' "$tmp/c.yml" >"$tmp/r.yml"
  rc=0; check_compose_text "$tmp/r.yml" cubebi-rb >/dev/null || rc=$?; expect "a renamed compose file passes for a copy" 0 "$rc"
  rc=0; check_compose_text "$tmp/r.yml" cubebi >/dev/null || rc=$?; expect "a renamed compose file is refused for the stack on 18450" 1 "$rc"
  { cat "$tmp/r.yml"; printf '  x:\n    name: cubebi-pgdata\n'; } >"$tmp/r2.yml"
  rc=0; check_compose_text "$tmp/r2.yml" cubebi-rb >/dev/null || rc=$?; expect "a copy's file that still names a live volume is refused" 1 "$rc"
  { cat "$tmp/r.yml"; printf 'name: cubebi\n'; } >"$tmp/r3.yml"
  rc=0; check_compose_text "$tmp/r3.yml" cubebi-rb >/dev/null || rc=$?; expect "a second project name is refused" 1 "$rc"
  rc=0; printf '{"name":"cubebi","services":{"db":{"container_name":"cubebi-db"}}}' | check_resolved cubebi-rb >/dev/null || rc=$?
  expect "a folder Compose resolves to project cubebi is refused for a copy (for example COMPOSE_PROJECT_NAME in .env)" 1 "$rc"
  rc=0; printf '{"name":"cubebi-rb","services":{"db":{"container_name":"cubebi-db"}}}' | check_resolved cubebi-rb >/dev/null || rc=$?
  expect "a resolved live container name is refused for a copy" 1 "$rc"
  rc=0; printf '{"name":"cubebi-rb","services":{"db":{"container_name":"cubebi-rb-db"}}}' | check_resolved cubebi-rb >/dev/null || rc=$?
  expect "the copy's resolved configuration passes" 0 "$rc"

  echo "The runbook's blocks"
  local json
  json="$(extract_blocks "$RUNBOOK")" && rc=0 || rc=1; expect "this tree's runbook has the six marked blocks" 0 "$rc"
  rc=0; printf '%s' "$json" | adapt_blocks cubebi-rb >"$tmp/a.json" || rc=$?; expect "they pass the guards for a copy" 0 "$rc"
  if grep -q 'cubebi-db' "$tmp/a.json" || ! grep -q 'cubebi-rb-db' "$tmp/a.json"; then rc=1; else rc=0; fi
  expect "  ... with cubebi-db changed to cubebi-rb-db and nothing else named" 0 "$rc"
  rc=0; printf '%s' "$json" | adapt_blocks cubebi >/dev/null || rc=$?; expect "they pass the guards for the stack on 18450, unchanged" 0 "$rc"
  for t in 'docker compose -p cubebi up -d --wait' 'docker compose down -v' 'docker exec -i cubebi-platform true' \
    'docker rm -f cubebi-db' 'COMPOSE_PROJECT_NAME=cubebi docker compose up -d --wait' 'docker exec cubebi-rb-db true' \
    'docker compose up -d --wait --project-name cubebi'; do
    rc=0; python3 -c 'import json,sys; print(json.dumps({"x": sys.argv[1]}))' "$t" | adapt_blocks cubebi-rb >/dev/null || rc=$?
    case "$t" in
      'docker exec cubebi-rb-db true') expect "a copy's block 'docker exec cubebi-rb-db true' passes" 0 "$rc" ;;
      *) expect "a block with '$t' is refused" 1 "$rc" ;;
    esac
  done
  rc=0; python3 -c 'import json; print(json.dumps({"x": "docker exec cubebi-rb-db true"}))' | adapt_blocks cubebi >/dev/null || rc=$?
  expect "a copy's container name in a block for the stack on 18450 is refused" 1 "$rc"
  printf '# t\n\n```sh\n# runbook-block: backup\necho\n```\n' >"$tmp/rb.md"
  rc=0; extract_blocks "$tmp/rb.md" >/dev/null || rc=$?; expect "a runbook with a block missing is refused" 1 "$rc"

  echo "The allow-list of what a block may start a command with (a block that could leave its folder or stack)"
  # guard_one <block text>: the exit status of adapt_blocks for a copy; the reason is kept in $tmp/why.
  guard_one() {
    local rc=0
    python3 -c 'import json,sys; print(json.dumps({"x": sys.argv[1]}))' "$1" | adapt_blocks cubebi-rb >"$tmp/why" || rc=$?
    return "$rc"
  }
  local t
  for t in 'cd ~/cubebi' 'cd ..; docker compose up -d --wait' 'pushd /srv/other' 'popd' 'eval "echo hi"' \
    'source ./other.sh' '. ./other.sh' 'bash -c "echo hi"' 'sh -c "echo hi"' 'exec bash' 'env docker compose up -d --wait' \
    'git -C /srv/other rev-parse HEAD' 'git checkout main' 'mkdir -C /srv/other' 'docker exec -i cubebi-rb-db --workdir=/x true' \
    'docker exec cubebi-rb-db sh -c true' 'x="$(cd /srv/other && date)"' 'echo "$(bash -c date)"' 'echo `cd /`' \
    'if [ -d /srv ]; then cd /srv; fi' 'case x in a) cd / ;; esac' 'echo hi | xargs echo' 'PATH=/tmp docker exec cubebi-rb-db true' \
    '"$cmd" -i cubebi-rb-db true' 'cat <(echo hi)' $'cat <<SQL\n$(cd /)\nSQL' 'echo $((1 + 2))' 'echo "${x:-$(cd /)}"' \
    'f() { echo; }' 'while [ 1 ]; do exit; done' 'echo "unterminated'; do
    rc=0; guard_one "$t" || rc=$?
    expect "a block with '${t//$'\n'/\\n}' is refused ($(head -c 70 "$tmp/why"))" 1 "$rc"
  done
  rc=0; guard_one 'cd /srv/other' || rc=$?
  expect "  ... cd is refused by the allow-list" "1 yes" "$rc $(grep -q 'not on the allow-list: cd' "$tmp/why" && echo yes || echo no)"
  for t in 'x="$(date -u +%Y)"; echo "$x" >&2' $'case "$x" in\n  "") echo none ;;\n  *" "*) exit 1 ;;\n  *) : ;;\nesac' \
    $'(\n  set -euo pipefail\n  if [ -n "${y:-}" ]; then echo "${y:?unset}"; else exit 1; fi\n)' \
    $'docker exec -i cubebi-rb-db psql -X <<\'SQL\'\nSELECT 1; -- cd / $(bash) `x`\nSQL' \
    'stamp="$(git rev-parse --short HEAD 2>/dev/null || echo nogit)"'; do
    rc=0; guard_one "$t" || rc=$?
    expect "a block with '${t//$'\n'/\\n}' passes" 0 "$rc"
  done

  echo "The restore block's image check, with a stand-in docker (no container is touched)"
  # The stand-in answers the read-only calls of the restore block from variables, records every call, and fails
  # every other call (exit 99), so the block stops at the first command that would change something.
  mkdir "$tmp/stub" "$tmp/folder"
  cat >"$tmp/stub/docker" <<'STUB'
#!/bin/sh
printf '%s\n' "$*" >>"$STUB_CALLS"
case "$*" in
  "exec -i cubebi-selftest-db pg_restore --list") cat >/dev/null; exit 0 ;;
  "exec cubebi-selftest-db psql "*) exit 0 ;;
  "image inspect -f {{.Id}} cubebi-selftest-platform:local") [ -n "$STUB_IMAGE" ] || exit 1; echo "$STUB_IMAGE" ;;
  "image inspect -f {{.Id}} cubebi-selftest-proxy:local") [ -n "$STUB_PROXY_IMAGE" ] || exit 1; echo "$STUB_PROXY_IMAGE" ;;
  "image inspect -f {{.Id}} cubebi-selftest-cube:local") [ -n "$STUB_CUBE_IMAGE" ] || exit 1; echo "$STUB_CUBE_IMAGE" ;;
  "container inspect -f {{.Image}} cubebi-selftest-migrate") [ -n "$STUB_MIGRATE" ] || exit 1; echo "$STUB_MIGRATE" ;;
  "container inspect -f {{.Image}} cubebi-selftest-platform") [ -n "$STUB_PLATFORM" ] || exit 1; echo "$STUB_PLATFORM" ;;
  "container inspect -f {{.Image}} cubebi-selftest-proxy") [ -n "$STUB_PROXY" ] || exit 1; echo "$STUB_PROXY" ;;
  "container inspect -f {{.Image}} cubebi-selftest-cube") [ -n "$STUB_CUBE" ] || exit 1; echo "$STUB_CUBE" ;;
  "container inspect -f {{.Image}} cubebi-selftest-cube-refresh") [ -n "$STUB_REFRESH" ] || exit 1; echo "$STUB_REFRESH" ;;
  *) exit 99 ;;
esac
STUB
  chmod +x "$tmp/stub/docker"
  printf 'not read\n' >"$tmp/folder/x.dump"
  # The block under test: this tree's restore block, unchanged but for the container names (cubebi-selftest-…, which
  # no stack has), so even a call that missed the stand-in would find nothing.
  local restore_text
  restore_text="$(printf '%s' "$json" | python3 -c 'import json,sys; sys.stdout.write(json.load(sys.stdin)["restore"])' |
    sed 's/cubebi-/cubebi-selftest-/g')"
  local resolved_docker
  resolved_docker="$(env -i PATH="$tmp/stub:$PATH" bash --noprofile --norc -c 'command -v docker')"
  expect "the stand-in is the docker the block runs" "$tmp/stub/docker" "$resolved_docker"
  # stub_restore <platform image> <proxy image> <cube image> <migrate runs> <platform runs> <proxy runs> <cube runs>
  # <cube-refresh runs>: runs the block (an empty value: that image or container does not exist); sets rc, out, calls.
  stub_restore() {
    rm -f "$tmp/calls"; rc=0
    if [ "$resolved_docker" != "$tmp/stub/docker" ]; then rc=97; out=""; calls=""; return; fi
    out="$(cd "$tmp/folder" && env -i HOME="$HOME" PATH="$tmp/stub:$PATH" LANG=C.UTF-8 STUB_CALLS="$tmp/calls" \
      STUB_IMAGE="$1" STUB_PROXY_IMAGE="$2" STUB_CUBE_IMAGE="$3" STUB_MIGRATE="$4" STUB_PLATFORM="$5" STUB_PROXY="$6" \
      STUB_CUBE="$7" STUB_REFRESH="$8" DUMP=x.dump bash --noprofile --norc -c "$restore_text" 2>&1)" || rc=$?
    calls="$(cat "$tmp/calls" 2>/dev/null || true)"
  }
  # Images: platform a, proxy p, cube c. Each entry: what is wrong, then the eight values of stub_restore.
  local entry label v
  for entry in "the platform image does not exist,,p,c,a,a,p,c,c" "the proxy image does not exist,a,,c,a,a,p,c,c" \
    "the Cube image does not exist,a,p,,a,a,p,c,c" "cubebi-migrate does not exist,a,p,c,,a,p,c,c" \
    "cubebi-migrate runs another image,a,p,c,b,a,p,c,c" "cubebi-platform runs another image,a,p,c,a,b,p,c,c" \
    "cubebi-platform does not exist,a,p,c,a,,p,c,c" "cubebi-proxy runs another image,a,p,c,a,a,b,c,c" \
    "cubebi-proxy does not exist,a,p,c,a,a,,c,c" "cubebi-cube runs an image rebuilt since (not deployed),a,p,c,a,a,p,b,c" \
    "cubebi-cube-refresh runs another image,a,p,c,a,a,p,c,b" "cubebi-cube-refresh does not exist,a,p,c,a,a,p,c," \
    "cubebi-cube runs the platform image,a,p,c,a,a,p,a,c"; do
    label="${entry%%,*}"
    IFS=, read -r -a v <<<"${entry#*,},"
    stub_restore "${v[@]:0:8}"
    expect "restore, $label: the block stops (exit 1)" 1 "$rc"
    expect "  ... saying the stack does not run this folder's images" yes \
      "$(case "$out" in *"do not all run the images"*"Nothing was changed."*) echo yes ;; *) echo no ;; esac)"
    expect "  ... before any call that changes something (no compose, no psql with a schema name)" no \
      "$(printf '%s\n' "$calls" | grep -qE '^compose |-v saved=|pg_restore -U' && echo yes || echo no)"
  done
  stub_restore a p c a a p c c
  expect "restore, the stack runs the images: the check lets it through to 'docker compose stop platform'" yes \
    "$(printf '%s\n' "$calls" | tail -n 1 | grep -qx 'compose stop platform' && echo yes || echo no)"
  expect "  ... after asking about all three images and all five containers" "3 5" \
    "$(printf '%s\n' "$calls" | grep -c '^image inspect') $(printf '%s\n' "$calls" | grep -c '^container inspect')"

  echo "Self-test: $passes assertion(s) passed, $failures failed."
  [ "$failures" -eq 0 ] && { echo "Self-test passed."; return 0; }
  echo "Self-test FAILED."; return 1
}

if [ "${1:-}" = --self-test ]; then self_test; exit $?; fi
[ $# -eq 0 ] || refuse "unknown argument $1 (the only option is --self-test)"

# ---- 1. The target. Nothing above this point runs docker. ---------------------------------------------------------
target="$(choose_target "${CUBEBI_URL:-http://127.0.0.1:18450}" "${CUBEBI_TESTS_ALLOW_LIVE:-}" "${CUBEBI_PREFIX:-}")" ||
  refuse "$target"
read -r prefix project url <<<"$target"
cases="${CUBEBI_RESTORE_CASES:-$ALL_CASES}"
for c in ${cases//,/ }; do
  case ",$ALL_CASES," in *",$c,"*) ;; *) refuse "unknown case '$c' in CUBEBI_RESTORE_CASES (known: $ALL_CASES)" ;; esac
done
why="$(check_compose_text "$ROOT/docker-compose.yml" "$prefix")" || refuse "$why"
[ -f "$ROOT/.env" ] || refuse "$ROOT has no .env; the blocks run where the stack's .env is."
json="$(extract_blocks "$RUNBOOK")" || refuse "$json"
json="$(printf '%s' "$json" | adapt_blocks "$prefix")" || refuse "$json"
declare -A BLOCK
for n in $BLOCK_NAMES; do
  BLOCK[$n]="$(printf '%s' "$json" | python3 -c 'import json,sys; sys.stdout.write(json.load(sys.stdin)[sys.argv[1]])' "$n")"
done

# The clean environment every block runs in (and the read-only Compose check below).
CLEAN=(env -i HOME="$HOME" PATH="$PATH" TMPDIR="${TMPDIR:-/tmp}" LANG=C.UTF-8)
for v in DOCKER_HOST DOCKER_CONTEXT DOCKER_CONFIG DOCKER_CERT_PATH DOCKER_TLS_VERIFY; do
  if [ -n "${!v:-}" ]; then CLEAN+=("$v=${!v}"); fi
done
VERIFY_ENV=()
if [ "$prefix" = cubebi-rb ]; then
  VERIFY_ENV=(CUBEBI_PREFIX=cubebi-rb CUBEBI_URL="$url" CUBE_URL=http://127.0.0.1:18551 CUBEBI_SUBNET=10.246.11.0/24
    CUBEBI_ADMIN_URL=http://127.0.0.1:18556 CUBEBI_ENV_FILE="$ROOT/.env")
fi

# ---- 2. What Compose will use: read-only, no container is touched. ----------------------------------------------
resolved="$(cd "$ROOT" && "${CLEAN[@]}" docker compose config --format json 2>/dev/null)" ||
  refuse "docker compose config failed in $ROOT"
why="$(printf '%s' "$resolved" | check_resolved "$prefix")" || refuse "$why"

# ---- 3. Everything below acts on the chosen stack. -----------------------------------------------------------------
echo "Restore runbook test against $([ "$prefix" = cubebi ] && echo "the stack on 18450 (CUBEBI_TESTS_ALLOW_LIVE=1)" || echo "the throwaway copy"): containers $prefix-…, folder $ROOT"
echo "Cases: $cases"
DB="$prefix-db"
WORK="$(mktemp -d "${TMPDIR:-/tmp}/cubebi-rrtest.XXXXXX")"
mkdir -p "$ROOT/backups"
BACKUPS_BEFORE="$(cd "$ROOT/backups" && ls -A | LC_ALL=C sort)"

pass=0; fail=0
ok() { pass=$((pass + 1)); printf '  PASS  %s\n' "$1"; }
bad() { fail=$((fail + 1)); printf '  FAIL  %s\n' "$1"; [ -z "${2:-}" ] || printf '        %s\n' "$2"; }
check() { if [ "$2" = "$3" ]; then ok "$1"; else bad "$1" "expected '$3', got '$2'"; fi; }
yes_if() { if "$@"; then echo yes; else echo no; fi; }

psql_q() { docker exec -i "$DB" psql -X -U cubebi_admin -d bi_app -v ON_ERROR_STOP=1 -At "$@"; }
# content_hash: SHA-256 of the ordered rows of public.charts, dashboards and dashboard_items; "no-tables" if they
# cannot be read (an empty public).
content_hash() {
  local out
  out="$(psql_q -c "select coalesce(json_agg(t order by t.id), '[]') from public.charts t" \
    -c "select coalesce(json_agg(t order by t.id), '[]') from public.dashboards t" \
    -c "select coalesce(json_agg(t order by t.id), '[]') from public.dashboard_items t" 2>/dev/null)" || { echo no-tables; return 0; }
  printf '%s' "$out" | sha256sum | cut -c1-64
}
# saved_hash <schema>: the same over a set-aside schema.
saved_hash() {
  local out
  out="$(psql_q -c "select coalesce(json_agg(t order by t.id), '[]') from \"$1\".charts t" \
    -c "select coalesce(json_agg(t order by t.id), '[]') from \"$1\".dashboards t" \
    -c "select coalesce(json_agg(t order by t.id), '[]') from \"$1\".dashboard_items t" 2>/dev/null)" || { echo no-tables; return 0; }
  printf '%s' "$out" | sha256sum | cut -c1-64
}
migrations() {
  psql_q -c "select coalesce(string_agg(version || ' ' || name || ' ' || checksum, ',' order by version), '-') from public.schema_migrations" 2>/dev/null ||
    echo "(no schema_migrations)"
}
saved_schemas() { psql_q -c "select coalesce(string_agg(nspname, ' ' order by nspname), '') from pg_namespace where nspname like 'restore\_saved\_%'"; }
# owners_ok: every table, sequence and view in public belongs to bi_app (and there are tables), public belongs to
# pg_database_owner with the privileges of a new database.
owners_ok() {
  psql_q -c "select (select count(*) from pg_class c join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'public' and c.relkind in ('r','S','v','m','p','f') and pg_get_userbyid(c.relowner) <> 'bi_app') = 0
    and (select count(*) from pg_tables where schemaname = 'public') >= 5
    and (select pg_get_userbyid(nspowner) = 'pg_database_owner'
         and nspacl::text = '{pg_database_owner=UC/pg_database_owner,=U/pg_database_owner}'
         from pg_namespace where nspname = 'public')"
}
state() { docker inspect -f '{{.State.Status}} {{.State.ExitCode}}{{if .State.Health}} {{.State.Health.Status}}{{end}}' "$1" 2>/dev/null || echo missing; }
add_test_chart() { psql_q -c "insert into public.charts (name, query) values ('apitest-restore-$1', '{}')" >/dev/null; }
leftovers() {
  psql_q -c "select (select count(*) from public.charts where name like 'apitest-%') + (select count(*) from public.dashboards where name like 'apitest-%')" 2>/dev/null || echo unreadable
}

# run_block <name> [DUMP=<file>] [OLDER=<schema>]: the block, exactly as written (after the container rename for a
# copy), in the folder with the clean environment and the variables given. Sets RC and OUT (also printed, indented).
run_block() {
  local name="$1" extra=() v
  shift
  for v in "$@"; do
    case "$v" in DUMP=* | OLDER=*) extra+=("$v") ;; *) echo "run_block: unexpected $v" >&2; exit 2 ;; esac
  done
  RC=0
  OUT="$(cd "$ROOT" && "${CLEAN[@]}" "${VERIFY_ENV[@]}" "${extra[@]}" bash --noprofile --norc -c "${BLOCK[$name]}" 2>&1)" || RC=$?
  printf '%s\n' "$OUT" | sed 's/^/        | /' | tail -n 25
  printf '        (block %s: exit %s)\n' "$name" "$RC"
}
# backup: runs the backup block; sets NEW_DUMP to the one dump it wrote. The block's names have a resolution of one
# second, so it first waits for the next second.
backup() {
  sleep 1.1
  local before after
  before="$(cd "$ROOT/backups" && ls -A | LC_ALL=C sort)"
  run_block backup
  after="$(cd "$ROOT/backups" && ls -A | LC_ALL=C sort)"
  NEW_DUMP="$(LC_ALL=C comm -13 <(printf '%s\n' "$before") <(printf '%s\n' "$after") | grep -E '^bi_app-.*\.dump$' || true)"
  if [ "$RC" -eq 0 ] && [ "$(printf '%s\n' "$NEW_DUMP" | grep -c .)" = 1 ]; then
    ok "the backup block exits 0 and writes one dump ($NEW_DUMP)"; NEW_DUMP="backups/$NEW_DUMP"
  else
    bad "the backup block exits 0 and writes one dump" "exit $RC, new dumps: ${NEW_DUMP:-none}"; NEW_DUMP=""
  fi
}
platform_up() { check "$1" "$(state "$prefix-platform")" "running 0 healthy"; }
# expect_unchanged <what>: the content and schema_migrations are as at the start, no set-aside schema exists.
expect_unchanged() {
  check "$1: the content hash is as at the start" "$(content_hash)" "$H0"
  check "$1: schema_migrations is as at the start" "$(migrations)" "$M0"
  check "$1: no set-aside schema exists" "$(saved_schemas)" ""
}

cleanup() {
  local rc=$? left now f
  trap - EXIT
  set +e
  psql_q -c "delete from public.charts where name like 'apitest-restore-%'" >/dev/null 2>&1
  psql_q -c "select 1" >/dev/null 2>&1 && docker exec "$DB" psql -X -U cubebi_admin -d postgres -q \
    -c "DROP DATABASE IF EXISTS $SCRATCH_DB" >/dev/null 2>&1
  now="$(cd "$ROOT/backups" && ls -A | LC_ALL=C sort)"
  while IFS= read -r f; do
    case "$f" in bi_app-*.dump | env-*) rm -f -- "$ROOT/backups/$f" ;; esac
  done < <(LC_ALL=C comm -13 <(printf '%s\n' "$BACKUPS_BEFORE") <(printf '%s\n' "$now"))
  rm -rf -- "$WORK"
  left="$(saved_schemas 2>/dev/null)"
  if [ -n "$left" ]; then
    echo "test-restore-runbook: a set-aside schema is left ($left): run the put-back block of the runbook." >&2
    [ "$rc" -ne 0 ] || rc=1
  fi
  exit "$rc"
}
trap cleanup EXIT

# ---- Start state ------------------------------------------------------------------------------------------------
[ "$(saved_schemas)" = "" ] || refuse "a set-aside schema exists already ($(saved_schemas)); put it back or drop it first."
[ "$(leftovers)" = 0 ] || refuse "apitest- charts or dashboards exist on $DB; remove them first."
[ "$(state "$prefix-platform")" = "running 0 healthy" ] || refuse "$prefix-platform is not running and healthy."
H0="$(content_hash)"; M0="$(migrations)"
[ "$H0" != no-tables ] || refuse "the saved content of $DB cannot be read."
echo "Content hash at the start: $H0"
echo "schema_migrations at the start: $M0"
SHORT="$(cd "$ROOT" && "${CLEAN[@]}" bash -c 'git rev-parse --short HEAD 2>/dev/null || echo nogit')"

want() { case ",$cases," in *",$1,"*) return 0 ;; *) return 1 ;; esac; }

# restore_ok <case> <hash of the set-aside content>: the checks after a restore that succeeded, then the drop block.
restore_ok() {
  local c="$1" hs="$2" saved
  check "$c: the restore block exits 0" "$RC" 0
  check "$c: the content hash is the dump's" "$(content_hash)" "$H0"
  check "$c: schema_migrations is the dump's" "$(migrations)" "$M0"
  check "$c: bi_app owns every table and sequence; public is as a new database has it" "$(owners_ok)" t
  platform_up "$c: the platform is up (running, healthy)"
  check "$c: cubebi-migrate ran again and exited 0" "$(state "$prefix-migrate")" "exited 0"
  saved="$(saved_schemas)"
  check "$c: one set-aside schema holds the content from before the restore" \
    "$([[ "$saved" =~ ^restore_saved_[0-9]{8}_[0-9]{6}$ ]] && saved_hash "$saved")" "$hs"
  run_block counts
  check "$c: the counts block exits 0 and lists public and the set-aside schema" \
    "$RC $(printf '%s\n' "$OUT" | grep -cE '^ (public|restore_saved_[0-9_]+) +\|')" "0 2"
  run_block drop-saved
  check "$c: the drop block exits 0" "$RC" 0
  expect_unchanged "$c, after the drop"
}

# ---- Cases ------------------------------------------------------------------------------------------------------
if want success; then
  echo "Case success: back up, change the content, back up, restore the first dump, drop the set-aside schema"
  backup; D0="$NEW_DUMP"
  # A backup never overwrites a file: files under every name the next minute could give are there already.
  now_s="$(date -u +%s)"; made=()
  for ((t = now_s - 1; t <= now_s + 60; t++)); do
    f="$ROOT/backups/bi_app-$(date -u -d "@$t" +%Y%m%dT%H%M%SZ)-$SHORT.dump"
    if [ ! -e "$f" ]; then printf 'placeholder\n' >"$f"; made+=("$f"); fi
  done
  run_block backup
  check "a backup whose name exists already stops with an error" "$(yes_if [ "$RC" -ne 0 ])" yes
  check "  ... and the existing file is unchanged" "$(cat "${made[@]}" | sort -u)" placeholder
  rm -f -- "${made[@]}"
  add_test_chart success; H1="$(content_hash)"
  check "the content differs from the first dump's before the restore" "$(yes_if [ "$H1" != "$H0" ])" yes
  backup                                                     # step 1 of the procedure
  run_block restore DUMP="$D0"
  restore_ok success "$H1"
fi

if want second; then
  echo "Case second: a second backup-and-restore cycle after the first"
  backup; D2="$NEW_DUMP"
  add_test_chart second; H2="$(content_hash)"
  backup
  run_block restore DUMP="$D2"
  restore_ok second "$H2"
fi

if want unset; then
  echo "Case unset: DUMP is not set"
  backup
  run_block restore
  check "unset: the restore block stops with an error" "$(yes_if [ "$RC" -ne 0 ])" yes
  check "  ... naming DUMP" "$(case "$OUT" in *"set DUMP to the dump to restore first"*) echo yes ;; *) echo no ;; esac)" yes
  expect_unchanged "unset"
  platform_up "unset: the platform still runs"
  run_block put-back
  check "unset: the put-back block exits 0 and finds nothing to put back" \
    "$RC $(case "$OUT" in *"nothing to put back"*) echo yes ;; *) echo no ;; esac)" "0 yes"
  expect_unchanged "unset, after put-back"
  platform_up "unset, after put-back: the platform is up"
fi

if want unreadable; then
  echo "Case unreadable: a file pg_restore --list cannot read"
  backup
  printf 'this is not a dump\n' >"$WORK/unreadable.dump"
  run_block restore DUMP="$WORK/unreadable.dump"
  check "unreadable: the restore block stops with an error" "$(yes_if [ "$RC" -ne 0 ])" yes
  expect_unchanged "unreadable"
  platform_up "unreadable: the platform still runs"
  run_block put-back
  check "unreadable: the put-back block exits 0" "$RC" 0
  expect_unchanged "unreadable, after put-back"
  platform_up "unreadable, after put-back: the platform is up"
fi

# make_damaged <dump> <out>: the shortest cut at the end of the dump that --list still reads and a restore to a
# script fails on. Checks that one was made.
make_damaged() {
  local size cut cut_ok=""
  size="$(stat -c %s "$1")"
  for cut in 8 16 32 64 128 256; do
    head -c $((size - cut)) "$1" >"$2"
    if docker exec -i "$DB" pg_restore --list <"$2" >/dev/null 2>&1 &&
      ! docker exec -i "$DB" pg_restore -f /dev/null <"$2" >/dev/null 2>&1; then cut_ok="$cut"; break; fi
  done
  check "a damaged dump was made (its table of contents reads, its data does not)" "$(yes_if [ -n "$cut_ok" ])" yes
}
# scratch_db <dump> <sql>: the scratch database with the dump restored as the restore block does, then the SQL run
# in it as cubebi_admin. drop_scratch removes it.
scratch_db() {
  docker exec "$DB" psql -X -q -v ON_ERROR_STOP=1 -U cubebi_admin -d postgres -c "CREATE DATABASE $SCRATCH_DB OWNER bi_app" >/dev/null
  docker exec -i "$DB" pg_restore -U bi_app -d "$SCRATCH_DB" --no-owner --no-privileges --single-transaction <"$1"
  docker exec "$DB" psql -X -q -v ON_ERROR_STOP=1 -U cubebi_admin -d "$SCRATCH_DB" -c "$2" >/dev/null
}
drop_scratch() { docker exec "$DB" psql -X -q -U cubebi_admin -d postgres -c "DROP DATABASE $SCRATCH_DB" >/dev/null; }
has() { case "$OUT" in *"$1"*) echo yes ;; *) echo no ;; esac; }

if want damaged; then
  echo "Case damaged: the table of contents reads, the data is cut short"
  backup; make_damaged "$ROOT/$NEW_DUMP" "$WORK/damaged.dump"
  run_block restore DUMP="$WORK/damaged.dump"
  check "damaged: the restore block stops with an error" "$(yes_if [ "$RC" -ne 0 ])" yes
  check "  ... after the content was set aside, which still holds it" "$(saved="$(saved_schemas)"; [ -n "$saved" ] && saved_hash "$saved")" "$H0"
  check "  ... and public is empty (the restore was one transaction)" "$(content_hash)" no-tables
  check "  ... and the platform is stopped" "$(state "$prefix-platform" | cut -d' ' -f1)" exited
  run_block put-back
  check "damaged: the put-back block exits 0" "$RC" 0
  check "  ... having said that public holds none of the app tables" \
    "$(has "About to drop schema public, which holds none of the app tables.")" yes
  expect_unchanged "damaged, after put-back"
  check "damaged, after put-back: public is the original schema, as a new database has it" "$(owners_ok)" t
  platform_up "damaged, after put-back: the platform is up"
fi

if want earlier; then
  echo "Case earlier: the restore run again after a failed one; the drop block while public is empty"
  backup; good="$NEW_DUMP"; make_damaged "$ROOT/$NEW_DUMP" "$WORK/damaged.dump"
  run_block restore DUMP="$WORK/damaged.dump"
  check "earlier: the first restore fails with the content set aside" \
    "$(yes_if [ "$RC" -ne 0 ]) $(saved="$(saved_schemas)"; [ -n "$saved" ] && saved_hash "$saved")" "yes $H0"
  first_saved="$(saved_schemas)"
  run_block restore DUMP="$good"
  check "earlier: a second restore, with a good dump, stops with an error" "$(yes_if [ "$RC" -ne 0 ])" yes
  check "  ... saying to put the earlier one back if it failed, and to drop it only after a check" \
    "$(has "If that restore failed, or you have not checked the app it restored, put it back (the put-back block). Drop it (step 6) only after")" yes
  check "  ... and nothing changed: the same set-aside schema with the content, public still empty" \
    "$(saved_schemas) $(saved_hash "$first_saved") $(content_hash)" "$first_saved $H0 no-tables"
  check "  ... and the platform is still stopped" "$(state "$prefix-platform" | cut -d' ' -f1)" exited
  run_block drop-saved
  check "earlier: the drop block refuses while public holds no app tables" "$(yes_if [ "$RC" -ne 0 ])" yes
  check "  ... saying to put it back instead" "$(has "public does not hold the app tables")" yes
  check "  ... and deletes nothing: the set-aside schema still holds the content" \
    "$(saved_schemas) $(saved_hash "$first_saved") $(content_hash)" "$first_saved $H0 no-tables"
  run_block put-back
  check "earlier: the put-back block exits 0" "$RC" 0
  expect_unchanged "earlier, after put-back"
  platform_up "earlier, after put-back: the platform is up"
fi

if want refused; then
  echo "Case refused: a dump from a newer version; the migrations refuse it"
  backup
  scratch_db "$ROOT/$NEW_DUMP" "insert into public.schema_migrations (version, name, checksum) values ('9999', 'from_a_newer_version', repeat('0', 64))"
  docker exec "$DB" pg_dump -U cubebi_admin -Fc "$SCRATCH_DB" >"$WORK/newer.dump"
  drop_scratch
  run_block restore DUMP="$WORK/newer.dump"
  check "refused: the restore block stops with an error" "$(yes_if [ "$RC" -ne 0 ])" yes
  check "  ... because cubebi-migrate refused (exit 1)" "$(state "$prefix-migrate")" "exited 1"
  check "  ... and the procedure did not start the platform" "$(state "$prefix-platform" | cut -d' ' -f1)" exited
  check "  ... and the content is set aside" "$(saved="$(saved_schemas)"; [ -n "$saved" ] && saved_hash "$saved")" "$H0"
  run_block put-back
  check "refused: the put-back block exits 0" "$RC" 0
  expect_unchanged "refused, after put-back"
  check "refused, after put-back: cubebi-migrate exited 0" "$(state "$prefix-migrate")" "exited 0"
  platform_up "refused, after put-back: the platform is up"
fi

if want undo; then
  echo "Case undo: put-back after a restore that completed"
  backup; D="$NEW_DUMP"
  add_test_chart undo; HU="$(content_hash)"
  backup
  run_block restore DUMP="$D"
  check "undo: the restore block exits 0, with the dump's content and the content from before set aside" \
    "$RC $(content_hash) $(saved="$(saved_schemas)"; [ -n "$saved" ] && saved_hash "$saved")" "0 $H0 $HU"
  platform_up "undo: the platform is up after the restore"
  run_block put-back
  check "undo: the put-back block exits 0" "$RC" 0
  check "  ... having printed what it was about to drop (public, with its counts) and what it put back" \
    "$(printf '%s\n' "$OUT" | grep -cE '^(About to drop schema public|and put back schema restore_saved_[0-9_]+), which holds [0-9]+ chart\(s\), [0-9]+ dashboard\(s\) and [0-9]+ tile\(s\)\.$')" 2
  check "undo, after put-back: the content is the one from before the restore" "$(content_hash)" "$HU"
  check "undo, after put-back: schema_migrations is as at the start, no set-aside schema" "$(migrations) $(saved_schemas)" "$M0 "
  check "undo, after put-back: public is as a new database has it, owned by bi_app" "$(owners_ok)" t
  platform_up "undo, after put-back: the platform is up"
  psql_q -c "delete from public.charts where name = 'apitest-restore-undo'" >/dev/null
  expect_unchanged "undo, after the test chart is deleted"
fi

if want older; then
  echo "Case older: a dump with no schema_migrations (taken before versioned migrations)"
  backup
  scratch_db "$ROOT/$NEW_DUMP" "DROP TABLE public.schema_migrations"
  docker exec "$DB" pg_dump -U cubebi_admin -Fc "$SCRATCH_DB" >"$WORK/older.dump"
  drop_scratch
  check "older: the dump has no schema_migrations" \
    "$(docker exec -i "$DB" pg_restore --list <"$WORK/older.dump" | grep -c 'schema_migrations' || true)" 0
  add_test_chart older; HO="$(content_hash)"
  backup
  since="$(date -u +%Y-%m-%dT%H:%M:%S.%NZ)"
  run_block restore DUMP="$WORK/older.dump"
  check "older: the runner found no version in the restored tables, and applied and recorded the baseline" \
    "$(docker logs --since "$since" "$prefix-migrate" 2>&1 | grep -cE 'bi_app is at version \(none\); applying 0001_baseline\.sql|applied 0001_baseline\.sql' || true)" 2
  restore_ok older "$HO"
fi

if want two; then
  echo "Case two: a dump that holds a set-aside schema (a backup from before 2026-12-03, taken mid-restore)"
  backup
  scratch_db "$ROOT/$NEW_DUMP" "ALTER SCHEMA public RENAME TO restore_saved_20000101_000000;
    CREATE SCHEMA public AUTHORIZATION pg_database_owner; GRANT USAGE ON SCHEMA public TO PUBLIC;
    COMMENT ON SCHEMA public IS 'standard public schema'"
  docker exec -i "$DB" pg_restore -U bi_app -d "$SCRATCH_DB" --no-owner --no-privileges --single-transaction <"$ROOT/$NEW_DUMP"
  docker exec "$DB" pg_dump -U cubebi_admin -Fc "$SCRATCH_DB" >"$WORK/two.dump"
  drop_scratch
  OLD_SAVED=restore_saved_20000101_000000
  add_test_chart two; HT="$(content_hash)"
  backup
  run_block restore DUMP="$WORK/two.dump"
  check "two: the restore block exits 0 with the dump's content" "$RC $(content_hash)" "0 $H0"
  platform_up "two: the platform is up"
  read -r s1 s2 s3 <<<"$(saved_schemas)"
  check "two: two set-aside schemas, the dump's and the one the restore made" \
    "$s1 $([[ "${s2:-}" =~ ^restore_saved_[0-9]{8}_[0-9]{6}$ ]] && echo new) ${s3:-none}" "$OLD_SAVED new none"
  NEW_SAVED="${s2:-}"
  check "  ... holding the dump's content and the content from before the restore" \
    "$(saved_hash "$OLD_SAVED") $(saved_hash "$NEW_SAVED")" "$H0 $HT"
  backup; NB="$ROOT/$NEW_DUMP"
  check "two: a backup taken now leaves both set-aside schemas out" \
    "$([ -f "$NB" ] && docker exec -i "$DB" pg_restore --list <"$NB" | grep -c 'restore_saved_' || true)" 0
  run_block counts
  check "two: the counts block lists public and both set-aside schemas" \
    "$RC $(printf '%s\n' "$OUT" | grep -cE '^ (public|restore_saved_[0-9_]+) +\|')" "0 3"
  for b in drop-saved put-back; do
    run_block "$b"
    check "two: the $b block refuses with two set-aside schemas" \
      "$(yes_if [ "$RC" -ne 0 ]) $(has "More than one set-aside schema")" "yes yes"
    check "  ... and changes nothing" "$(saved_schemas) $(content_hash)" "$OLD_SAVED $NEW_SAVED $H0"
  done
  platform_up "two: the platform still runs"
  run_block drop-older
  check "two: drop-older without OLDER refuses" "$(yes_if [ "$RC" -ne 0 ]) $(has "set OLDER to the older")" "yes yes"
  run_block drop-older OLDER="$NEW_SAVED"
  check "two: drop-older refuses the newest set-aside schema" "$(yes_if [ "$RC" -ne 0 ]) $(has "is the newest set-aside schema")" "yes yes"
  run_block drop-older OLDER=public
  check "two: drop-older refuses a name that is not a set-aside schema" "$(yes_if [ "$RC" -ne 0 ]) $(has "is not the name of a set-aside schema")" "yes yes"
  check "  ... and none of them changed anything" "$(saved_schemas) $(content_hash) $(saved_hash "$NEW_SAVED")" "$OLD_SAVED $NEW_SAVED $H0 $HT"
  run_block drop-older OLDER="$OLD_SAVED"
  check "two: drop-older drops the older one" "$RC $(saved_schemas)" "0 $NEW_SAVED"
  check "  ... and leaves public and the newest one as they were" "$(content_hash) $(saved_hash "$NEW_SAVED")" "$H0 $HT"
  run_block put-back
  check "two: put-back now works as usual" "$RC $(content_hash) $(saved_schemas)" "0 $HT "
  platform_up "two, after put-back: the platform is up"
  psql_q -c "delete from public.charts where name = 'apitest-restore-two'" >/dev/null
  expect_unchanged "two, after the test chart is deleted"
fi

check "no apitest- chart or dashboard is left" "$(leftovers)" 0
echo
echo "test-restore-runbook: $pass check(s) passed, $fail failed."
[ "$fail" -eq 0 ] || exit 1
