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
#   - CUBEBI_URL, with test-api.sh's allow-list: http://127.0.0.1:1855x (one optional trailing slash) is a copy,
#     container prefix cubebi-rb; http://127.0.0.1:18450 is the stack on 18450, accepted only with
#     CUBEBI_TESTS_ALLOW_LIVE=1, prefix cubebi; any other spelling is refused, localhost included (plan 1.3 package 0).
#     Slots (plan 1.1 package 8; CUBEBI_SLOT and the slot binding of scripts/slots.sh): in slot N the copy is that
#     slot's only (18550+10N to 18559+10N, prefix cubebi-rbN, subnet 10.246.(11+20N).0/24), and the live address is
#     refused in a linked worktree (as in a folder without .env), whatever CUBEBI_TESTS_ALLOW_LIVE says.
#     The default is http://127.0.0.1:18450, refused without CUBEBI_TESTS_ALLOW_LIVE=1. A CUBEBI_PREFIX that
#     disagrees is refused.
#   - The folder the blocks run in is the tree this script belongs to. Its docker-compose.yml must name the same
#     stack: for a copy exactly one "name: cubebi-rb" and no cubebi-… name, subnet or port of the live stack; for
#     the stack on 18450 "name: cubebi" and no cubebi-rb-… name. Then `docker compose config` (read-only), run with
#     the same clean environment as the blocks, must resolve to that project with every container named <prefix>-….
#   - The blocks, after the one mechanical change for a copy (every cubebi-… container name becomes cubebi-rb-…),
#     pass two guards. (1) Every command a block starts, also inside $( ), is on an allow-list: set, umask, mkdir, :,
#     echo, exit, [, cat, date, git rev-parse, `chmod 700 backups` (that exact command), docker and
#     ./scripts/verify.sh, with the keywords if/then/else/elif/fi and case/esac, and assignments to lower-case names.
#     Everything else is refused, among them cd, pushd, popd,
#     eval, source, ".", exec, env and every shell; so is a shell's name or an option that changes folder (-C,
#     --chdir, --directory, --workdir, --work-tree, --git-dir, --project-directory) anywhere in a block, a backquote,
#     an arithmetic or process substitution, a here-document whose delimiter is not quoted, a quote or command
#     inside ${…}, and a block bash -n does not parse. (2) Every docker command is one of `docker exec [-i]
#     <prefix>-db`, `docker compose stop platform`, `docker compose stop keycloak`, `docker compose up -d --wait`,
#     `docker image inspect -f '{{.Id}}' <prefix>-platform|proxy|cube|db-setup|keycloak|realm:local` and
#     `docker container inspect -f '{{.Image}}' <prefix>-migrate|platform|proxy|cube|cube-refresh|db-setup|keycloak|realm`
#     (the last two read-only).
#
# The blocks are the fenced sh blocks whose first line is "# runbook-block: <name>" (backup, counts, restore,
# drop-saved, put-back, drop-older, restore-keycloak, drop-saved-keycloak, put-back-keycloak). Each runs as
# `bash -c <block>` in the folder with a clean environment (HOME, PATH, TMPDIR, LANG, Docker's own client variables if
# set, DUMP, OLDER or KEYCLOAK_DUMP when the case names one; for a copy also the six variables that point verify.sh at
# it). Nothing is added to a block: no `set -e`, no wrapper, no function.
#
# Cases (CUBEBI_RESTORE_CASES, a comma-separated subset, runs only those; default all, in this order; the group names
# app and kc stand for all the app database's cases and all the Keycloak database's, which is how CI names them):
#   success     back up; a backup never overwrites a file; change the content; back up again; restore the first
#               dump: the content and schema_migrations are the dump's, bi_app owns every table and sequence,
#               public is as a new database and cubebi-db-setup leave it, the platform is up, the old content is in the set-aside
#               schema; drop it.
#   second      a second backup-and-restore cycle after the first (public is now a recreated schema).
#   unset       DUMP unset: the restore stops, nothing changed, the platform still runs; put it back (a no-op).
#   unreadable  a file pg_restore --list cannot read: the same.
#   wrong-dump  the keycloak dump of a backup, and a dump of the warehouse database, given to the restore block: each is
#               refused before anything is moved (its table of contents lists migration_model, or not the app's
#               tables), the content is unchanged and the platform was never stopped.
#   damaged     a dump whose table of contents reads but whose data is cut short: the restore fails after the
#               content was set aside; put it back: the content is what it was.
#   earlier     after a restore that failed (damaged dump), the restore is run again with a good dump: it refuses,
#               says to put the earlier one back, and changes nothing; the drop block refuses too, because public
#               holds no app tables, and deletes nothing; put it back: the content is what it was.
#   refused     a dump from a newer version (a schema_migrations row no file has): the migrations refuse, `up`
#               fails, the platform is not started; put it back: everything is as before.
#   undo        (with a report in a nested folder, plan 1.6 package 2) put-back after a restore that completed. First the backup
#               that holds them is restored into the scratch database: the content is all there. After the restore the counts
#               block prints the counts of both schemas; put-back prints what it is about to drop and put back, and the
#               content from before the restore is back, without the session row the test made before the restore
#               (plan 1.3 package 1: put-back empties sessions too).
#   older       a dump with no schema_migrations (taken before versioned migrations, so without the tables sessions,
#               signed_out_everywhere and audit_log, and the audit log's trigger function, either, and with the table
#               charts in place of reports): the restore succeeds, the runner applies and records every current
#               migration, and the content is the dump's.
#   sessions    (plan 1.3 package 1) with made-up session rows in bi_app: the backup's bi_app dump lists the table
#               sessions but no data for it, and restores with no session row; a dump taken another way, which holds
#               the rows, is restored by the block: the table is empty afterwards (rows that would not expire for an
#               hour, so the platform's purge cannot be what removed them), and the block empties it after pg_restore
#               and before `docker compose up` (the order of its lines, also checked by the self-test).
#   pre-sessions  a dump from before migration 0002 (no table sessions, signed_out_everywhere or audit_log, no trigger
#               function audit_log_append_only, the table charts, schema_migrations at 0001): the restore succeeds, the
#               runner applies 0002 to 0040, and the tables are there, empty and owned by bi_app (plan 1.7 package 1:
#               audit_log with its trigger; plan 1.4 package 4: sessions with its issuer; plan 1.4 package 8: with view_as).
#   pre-reports (the group old, in a CI job of its own) a dump from just before migration 0007 (plan 1.6 package 1: the
#               table charts, dashboard_items.chart_id, the audit checks of 0006, schema_migrations at 0006): the counts
#               and drop-saved blocks, run against the scratch database in that shape, see its content; the restore
#               accepts the dump, the runner applies 0007 to 0040 alone, and the content and the audit rows are the dump's
#               (made-up audit rows of that time: the backup's own are left out of this fixture, since 0007 refuses the
#               records of folders). One report of the backup was made private before the fixture went back to 0006, where
#               no grant can be held: after the restore everyone has full access to it (plan 1.6 package 3, ADR 0041).
#   two         a dump taken while a set-aside schema existed (as backups before 2026-12-03 could be): after its
#               restore there are two set-aside schemas; a backup now leaves both out; drop and put-back refuse;
#               drop-older refuses the newest and an unset OLDER, drops the older one; put it back.
# The Keycloak database (package 3 of the 1.2 plan), cases named kc-…; before the first, the test creates a user
# apitest-restore-kc-base in realm cubebi (kcadm.sh inside <prefix>-keycloak, signed in as the administrator with the
# password from the folder's .env, passed by name only; made-up names and attributes, no password):
#   kc-success  the backup writes a keycloak dump with the bi_app dump's stamp and commit, and never overwrites a
#               keycloak dump or env copy either; a user is added; the first backup's keycloak dump, changed into
#               another install's (bi-platform's secret and redirect URI, master's frontendUrl), is restored: the
#               realms and users are the dump's, keycloak owns the database and every table, PUBLIC cannot connect,
#               the per-install values are this install's again (the realm driver), Keycloak is healthy, the old
#               database is set aside whole; a backup taken now dumps keycloak, not the set-aside database; drop it.
#   kc-second   a second cycle after the first.
#   kc-unset    KEYCLOAK_DUMP unset: the restore stops before Keycloak is stopped, nothing changed; put it back (a no-op).
#   kc-unreadable  a file pg_restore --list cannot read: the same, without the put-back.
#   kc-damaged  a dump whose data is cut short: the restore fails with the realms set aside, keycloak empty (no realm
#               table) and Keycloak stopped; the restore run again with a good dump refuses, the drop block refuses;
#               an `up` (the put-back block of bi_app, which only brings the stack up) stops at cubebi-db-setup
#               (exit 3) with this empty keycloak beside the set-aside database, and again once keycloak is dropped
#               (the state a stop between the rename and the new database leaves; the test drops keycloak only when
#               the set-aside database has the restore block's name and the realms from before, by their hash, and
#               keycloak holds none); nothing changes, no realm is created; put-back-keycloak returns the realms.
#   kc-undo     put-back after a restore that completed: it prints what it drops and puts back, with counts, and the
#               realms from before the restore are back.
#   kc-handmade an empty database named like a set-aside one (keycloak_saved_20000101_000000, made by the test) beside
#               keycloak with its realms: put-back-keycloak refuses before Keycloak is stopped, nothing changed; the
#               test drops its database again.
#   kc-newer    a dump whose migration_model records a newer Keycloak, and a bi_app dump given as the keycloak dump:
#               both are refused before Keycloak is stopped (its start time is unchanged), nothing changed.
# Each case checks the content hash (reports, dashboards, dashboard_items, dashboard_presets, folders and the grants of content_grants; only the hash is printed) and the rows of
# schema_migrations afterwards; success, second, undo, sessions and pre-reports also that audit_log holds exactly the restored
# dump's rows after the restore (and undo the rows from before it after the put-back), by their count and the hash of
# the rows ordered by id (only the count and the hash are printed; G1 pass 1 of plan 1.7 package 1, note 5). So that
# these compare rows that differ, also on a stack where no one has signed in (CI), each of the five writes a made-up
# audit row before the dump it restores is taken and another before the restore (actor_sub and actor_name
# apitest-restore-<case>-dump and -before, through psql in <prefix>-db as the role bi_app; G1 pass 2, note 1), and
# checks that the two states differ. audit_log is append-only and the test never removes an audit row itself: a
# made-up row stays in the stack unless a set-aside schema the test drops holds it, or a later restore of a dump
# without it (older, pre-sessions) takes it. Those two cases also leave audit_log without the rows it held before them
# (their dumps have none, and the test deletes its own backups at the end). Each kc-…
# case also the Keycloak hash (the rows of the realms, their attributes, users, credentials, clients without their
# last-modified time, roles, groups, keys and migration records; only the hash is printed), the test users of realm
# cubebi, and that no set-aside Keycloak database is left. Test content is a report and two folders named apitest-restore-…
# and users named apitest-restore-kc-…; they end in a set-aside schema or database and are dropped with it, or are
# deleted by the test (not the made-up audit rows above, which can only be left). The dumps and env copies the blocks
# write into the folder's backups/ are removed at the end (only files that did not exist at the start); a scratch
# database cubebi_rrtest_future is made for the refused, older and two cases, and cubebi_rrtest_kc for kc-success and
# kc-newer, and dropped again.
#
# Exit status: 0 every check passed; 1 a check failed (or a set-aside schema or database is left: run the put-back
# block, or put-back-keycloak); 2 refused or unusable. Needs: bash, docker with compose, python3, sha256sum. Takes
# several minutes (each kc-… case restarts Keycloak at least once).
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd -P)"
SELF="$ROOT/scripts/$(basename "$0")"
# shellcheck source=scripts/slots.sh
. "$ROOT/scripts/slots.sh"
slot_bind "$ROOT" test-restore-runbook.sh || exit 2
RUNBOOK="$ROOT/docs/runbooks/backup-restore.md"
BLOCK_NAMES="backup counts restore drop-saved put-back drop-older restore-keycloak drop-saved-keycloak put-back-keycloak"
APP_CASES="success,second,unset,unreadable,wrong-dump,damaged,earlier,refused,undo,older,sessions,pre-sessions,two"
# The dumps in the shape of an earlier migration that would take the job of app too near its limit (plan 1.6 package 1).
OLD_CASES="pre-reports"
KC_CASES="kc-success,kc-second,kc-unset,kc-unreadable,kc-damaged,kc-undo,kc-handmade,kc-newer"
# A hand-made set-aside database for kc-handmade (the restore block's names are keycloak_saved_<date>_<time>).
HANDMADE_KC="keycloak_saved_20000101_000000"
ALL_CASES="$APP_CASES,$OLD_CASES,$KC_CASES"
SCRATCH_DB="cubebi_rrtest_future"
SCRATCH_KC="cubebi_rrtest_kc"

refuse() { printf 'test-restore-runbook: %s\n' "$*" >&2; exit 2; }

# ---- Guards (functions; the self-test calls them directly) -------------------------------------------------------

# choose_target <url> <allow-live> <prefix or empty>: prints "<prefix> <project> <url>" or the reason, returns 1.
choose_target() {
  local url="${1%/}" prefix
  if [[ "$url" =~ ^http://127\.0\.0\.1:$(slot_port4 "$SLOT")[0-9]$ ]]; then
    prefix="$(slot_copy_project "$SLOT")"
  elif [[ "$url" =~ ^http://127\.0\.0\.1:18450$ ]]; then
    if [ "$SLOT_KIND" = worktree ]; then
      echo "refusing $url in the linked worktree $ROOT: the live stack is never tested from a slot's worktree."
      return 1
    fi
    if [ "$2" != 1 ]; then
      echo "refusing $url: that is the live stack, and the runbook test removes and restores its content; it" \
        "also leaves audit_log without the rows it held (the older and pre-sessions cases restore dumps without" \
        "them, and the test deletes its own backups) and adds made-up apitest-restore- audit rows that can never" \
        "be removed. Run it on a copy (the rehearsal does). Only the owner may ask for CUBEBI_TESTS_ALLOW_LIVE=1" \
        "(CI sets it for its own throwaway stack)."
      return 1
    fi
    prefix="cubebi"
  else
    echo "refusing CUBEBI_URL=$url: in slot $SLOT only http://127.0.0.1:$(slot_port4 "$SLOT")x (its copy) is accepted; never localhost (the one address is 127.0.0.1)."
    return 1
  fi
  if [ -n "$3" ] && [ "$3" != "$prefix" ]; then
    echo "CUBEBI_PREFIX=$3 does not match $url (container prefix $prefix)."; return 1
  fi
  echo "$prefix $prefix $url"
}

# check_compose_text <compose file> <prefix>: the folder's compose file names the chosen stack. Reads the file only.
check_compose_text() {
  local f="$1" p="$2" names leftover n other
  { [ -f "$f" ] && [ ! -L "$f" ]; } || { echo "no compose file at $f"; return 1; }
  names="$(grep -E '^name:' "$f" || true)"
  [ "$names" = "name: $p" ] || { echo "$f does not declare exactly one 'name: $p' (it has: ${names:-none})"; return 1; }
  if [[ "$p" =~ ^cubebi-rb($SLOT_N_RE?)$ ]]; then
    n="${BASH_REMATCH[1]:-0}"
    leftover="$(grep -oE 'cubebi-[a-z0-9-]*' "$f" | grep -vE "^$p(-|\$)" | sort -u | tr '\n' ' ' || true)"
    [ -z "$leftover" ] || { echo "$f still names the live stack or another slot's copy: $leftover"; return 1; }
    if grep -qE '10\.246\.10\.|127\.0\.0\.1:1845' "$f"; then echo "$f has the live subnet or ports"; return 1; fi
    other="$( { grep -oE '10\.246\.[0-9]+\.' "$f" | grep -vx "10\.246\.$(slot_octet "$n" 11)\." || true
      grep -oE '127\.0\.0\.1:18[0-9]{2}' "$f" | grep -vx "127\.0\.0\.1:$(slot_port4 "$n")" || true; } | sort -u | tr '\n' ' ')"
    [ -z "$other" ] || { echo "$f has another slot's subnet or ports: $other"; return 1; }
  else
    if grep -qE 'cubebi-rb' "$f"; then echo "$f names a copy (cubebi-rb-…), not the stack on 18450"; return 1; fi
  fi
  return 0
}

# other_compose_files <folder>: the folder holds no Compose file but docker-compose.yml. Compose would read
# compose.yaml or compose.yml in its place, and merge an override file into it (the blocks run plain
# `docker compose`); the test's own environment pins COMPOSE_FILE as well (plan 1.1 package 7). Reads names only.
other_compose_files() {
  local d="$1" n found=""
  for n in compose.yaml compose.yml docker-compose.yaml compose.override.yaml compose.override.yml \
    docker-compose.override.yaml docker-compose.override.yml; do
    if [ -e "$d/$n" ] || [ -L "$d/$n" ]; then found+=" $n"; fi
  done
  [ -z "$found" ] || { echo "$d holds another Compose file name besides docker-compose.yml:$found; Compose would read it."; return 1; }
  return 0
}

# extract_blocks <runbook>: prints the blocks as JSON {name: text}, or the reason and returns 1.
extract_blocks() {
  python3 -I - "$1" "$BLOCK_NAMES" <<'PY'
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

ALLOWED = {"set", "umask", "mkdir", ":", "echo", "exit", "[", "cat", "date", "git", "chmod", "docker", "./scripts/verify.sh"}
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
        if v == "chmod" and (toks[i:i + 2] != [("w", "700"), ("w", "backups")] or
                             (i + 2 < len(toks) and toks[i + 2][0] != "op")):
            raise Refused("chmod other than chmod 700 backups")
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
  python3 -I -c "$COMMAND_GUARD_PY"'
import json, re, sys
prefix, slot_n = sys.argv[1], sys.argv[2]   # slot_n: the pattern of the slots 1 to 9 (scripts/slots.sh)
blocks = json.load(sys.stdin)
bad = []
for name, text in blocks.items():
    if prefix != "cubebi":
        text = re.sub(r"\bcubebi-(?!rb" + slot_n + r"?-)(?=[a-z])", prefix + "-", text)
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
        if re.match(r" compose (stop platform|stop keycloak|up -d --wait)(\s|$)", rest):
            continue
        if re.match(r" image inspect -f \x27\{\{\.Id\}\}\x27 " + p + r"-(platform|proxy|cube|db-setup|keycloak|realm):local(\s|\)|$)", rest):
            continue
        if re.match(r" container inspect -f \x27\{\{\.Image\}\}\x27 " + p + r"-(migrate|platform|proxy|cube|cube-refresh|db-setup|keycloak|realm)(\s|\)|$)", rest):
            continue
        bad.append("%s: docker command not allowed: docker %s" % (name, rest.strip()[:60]))
    blocks[name] = text
if bad:
    print("; ".join(bad)); sys.exit(1)
print(json.dumps(blocks))
' "$1" "$SLOT_N_RE"
}

# check_resolved <prefix>: the JSON of `docker compose config` on stdin resolves to that project and container names.
check_resolved() {
  python3 -I -c '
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

# expand_cases <list>: the comma-separated case names with the group names app (APP_CASES), old (OLD_CASES) and kc
# (KC_CASES) written out, in the order given (G1 review of package 3, S3: CI names the groups, so a case added to a group runs in CI).
# Prints the reason and returns 1 on a name that is neither a case nor a group, or on an empty list.
expand_cases() {
  local c out=""
  for c in ${1//,/ }; do
    case "$c" in
      app) out="$out,$APP_CASES" ;;
      old) out="$out,$OLD_CASES" ;;
      kc) out="$out,$KC_CASES" ;;
      *) case ",$ALL_CASES," in *",$c,"*) out="$out,$c" ;; *) echo "unknown case '$c' in CUBEBI_RESTORE_CASES (known: app, old, kc, $ALL_CASES)"; return 1 ;; esac ;;
    esac
  done
  [ -n "$out" ] || { echo "CUBEBI_RESTORE_CASES names no case"; return 1; }
  echo "${out#,}"
}

# ---- Self-test ---------------------------------------------------------------------------------------------------
# block_order <block> <regex 1> <regex 2> <regex 3>: "yes" when the block's lines matching the three appear once each,
# in that order.
block_order() {
  printf '%s' "$1" | python3 -I -c '
import re, sys
lines = sys.stdin.read().split("\n")
idx = []
for pat in sys.argv[1:]:
    hits = [i for i, l in enumerate(lines) if re.search(pat, l)]
    if len(hits) != 1:
        print("no"); sys.exit(0)
    idx.append(hits[0])
print("yes" if idx == sorted(idx) and len(set(idx)) == len(idx) else "no")' "$2" "$3" "$4"
}

self_test() {
  local passes=0 failures=0 rc out url
  # This slot's copy address and prefix (plan 1.1 package 8): cubebi-rb on 18550 in slot 0.
  local CP="http://127.0.0.1:$(slot_port "$SLOT" 18550)" PX
  PX="$(slot_copy_project "$SLOT")"
  tmp="$(mktemp -d "${TMPDIR:-/tmp}/$(slot_family "$SLOT" rrtest)-selftest.XXXXXX")"
  trap 'rm -rf -- "$tmp"' EXIT
  expect() { if [ "$2" = "$3" ]; then printf '  PASS  %s\n' "$1"; passes=$((passes + 1));
             else printf '  FAIL  %s (wanted %s, got %s)\n' "$1" "$2" "$3"; failures=$((failures + 1)); fi; }
  # A stub docker that records every call; the refusals must not call it at all.
  mkdir "$tmp/bin"
  printf '#!/bin/sh\necho "$*" >> "%s/docker-calls"\nexit 0\n' "$tmp" >"$tmp/bin/docker"
  chmod +x "$tmp/bin/docker"
  # The stub must be the docker these cases would run (G1 pass 2 of package 8, notes): if it could not be run (a TMPDIR
  # on a noexec mount, a failed chmod), bash would fall through to the real docker. It must resolve by name, and a call
  # through it must land in its record file; otherwise the self-test stops before any case, without calling the real
  # docker.
  local stub_got
  stub_got="$(env PATH="$tmp/bin:$PATH" bash --noprofile --norc -c 'command -v docker' 2>/dev/null || true)"
  rm -f "$tmp/docker-calls"
  [ "$stub_got" != "$tmp/bin/docker" ] || env PATH="$tmp/bin:$PATH" bash --noprofile --norc -c 'docker stub-probe' >/dev/null 2>&1 || true
  if [ "$stub_got" != "$tmp/bin/docker" ] || ! grep -qx 'stub-probe' "$tmp/docker-calls" 2>/dev/null; then
    echo "test-restore-runbook: --self-test stopped: the stub $tmp/bin/docker is not the docker the cases would run; no case was run" >&2
    exit 2
  fi
  rm -f "$tmp/docker-calls"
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
  env -u CUBEBI_TESTS_ALLOW_LIVE PATH="$tmp/bin:$PATH" CUBEBI_URL="$CP" CUBEBI_PREFIX=cubebi \
    bash "$SELF" >/dev/null 2>&1 || rc=$?
  expect "a copy's address with CUBEBI_PREFIX=cubebi is refused" 2 "$rc"
  expect "  ... before any docker command" no "$([ -e "$tmp/docker-calls" ] && echo yes || echo no)"
  rm -f "$tmp/docker-calls"; rc=0
  env -u CUBEBI_TESTS_ALLOW_LIVE PATH="$tmp/bin:$PATH" CUBEBI_URL="$CP" CUBEBI_RESTORE_CASES=nonsense \
    bash "$SELF" >/dev/null 2>&1 || rc=$?
  expect "an unknown case name is refused" 2 "$rc"
  echo "The case groups (G1 review of package 3, S3)"
  expect "app is the app database's cases" "$APP_CASES" "$(expand_cases app)"
  expect "kc is the Keycloak database's cases" "$KC_CASES" "$(expand_cases kc)"
  expect "old is the cases of dumps from an earlier migration" "$OLD_CASES" "$(expand_cases old)"
  expect "app, old and kc together are every case, in order" "$ALL_CASES" "$(expand_cases app,old,kc)"
  expect "a group and single cases mix" "success,$KC_CASES" "$(expand_cases success,kc)"
  rc=0; expand_cases app,nonsense >/dev/null || rc=$?; expect "an unknown name beside a group is refused" 1 "$rc"
  rc=0; expand_cases "" >/dev/null || rc=$?; expect "an empty list is refused" 1 "$rc"
  expect "the three CI jobs' lists (CUBEBI_RESTORE_CASES in .github/workflows/ci.yml) together are every case" "$ALL_CASES" \
    "$(expand_cases "$(grep -oE 'CUBEBI_RESTORE_CASES=[a-z,-]+' "$ROOT/.github/workflows/ci.yml" | cut -d= -f2 | paste -sd, -)" 2>&1)"
  if grep -qx 'name: cubebi' "$ROOT/docker-compose.yml"; then
    # This tree is the repository (not a copy): a copy's address must be refused, because the folder is the live one.
    rm -f "$tmp/docker-calls"; rc=0
    env -u CUBEBI_TESTS_ALLOW_LIVE PATH="$tmp/bin:$PATH" CUBEBI_URL="$CP" bash "$SELF" >/dev/null 2>&1 || rc=$?
    expect "a copy's address run from the repository (compose name cubebi) is refused" 2 "$rc"
    expect "  ... before any docker command" no "$([ -e "$tmp/docker-calls" ] && echo yes || echo no)"
  fi

  echo "The target choice"
  out="$(choose_target "$CP/" 0 "")"; expect "a copy's address with one trailing slash is the copy" "$PX $PX $CP" "$out"
  if [ "$SLOT_KIND" = worktree ]; then
    rc=0; choose_target http://127.0.0.1:18450 1 "" >/dev/null || rc=$?
    expect "the stack on 18450 with CUBEBI_TESTS_ALLOW_LIVE=1, in a linked worktree: refused" 1 "$rc"
  else
    out="$(choose_target http://127.0.0.1:18450 1 "")"; expect "the stack on 18450 with CUBEBI_TESTS_ALLOW_LIVE=1" "cubebi cubebi http://127.0.0.1:18450" "$out"
  fi
  local o
  for o in $SLOT_ALL; do
    [ "$o" != "$SLOT" ] || continue
    rc=0; choose_target "http://127.0.0.1:$(slot_port "$o" 18550)" 0 "" >/dev/null || rc=$?
    expect "slot $o's copy address in slot $SLOT is refused" 1 "$rc"
  done
  rc=0; choose_target http://localhost:18450 1 "" >/dev/null || rc=$?
  expect "localhost:18450 is refused even with CUBEBI_TESTS_ALLOW_LIVE=1 (the one address is 127.0.0.1)" 1 "$rc"
  rc=0; choose_target "${CP/127.0.0.1/localhost}" 0 "" >/dev/null || rc=$?
  expect "a copy's port on localhost (${CP/127.0.0.1/localhost}) is refused" 1 "$rc"
  rc=0; choose_target http://127.0.0.1:18450 0 "" >/dev/null || rc=$?; expect "18450 without the allow is refused" 1 "$rc"
  rc=0; choose_target "$CP//" 0 "" >/dev/null || rc=$?; expect "two trailing slashes are refused" 1 "$rc"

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
  # Slots (plan 1.1 package 8): slot 2's renamed file passes for cubebi-rb2 and is refused for cubebi-rb and cubebi-rb1.
  sed -E 's/^name: cubebi$/name: cubebi-rb2/; s/cubebi-/cubebi-rb2-/g; s/name: cubebi-rb2-rb2/name: cubebi-rb2/; s/10\.246\.10\./10.246.51./g; s/127\.0\.0\.1:1845/127.0.0.1:1857/g' "$tmp/c.yml" >"$tmp/r4.yml"
  rc=0; check_compose_text "$tmp/r4.yml" cubebi-rb2 >/dev/null || rc=$?; expect "slot 2's renamed compose file passes for cubebi-rb2" 0 "$rc"
  rc=0; check_compose_text "$tmp/r4.yml" cubebi-rb1 >/dev/null || rc=$?; expect "  ... and is refused for slot 1's prefix" 1 "$rc"
  sed 's/10\.246\.51\./10.246.31./' "$tmp/r4.yml" >"$tmp/r5.yml"
  rc=0; check_compose_text "$tmp/r5.yml" cubebi-rb2 >/dev/null || rc=$?; expect "  ... a file with slot 1's subnet is refused for cubebi-rb2" 1 "$rc"
  sed 's/127\.0\.0\.1:18570/127.0.0.1:18560/' "$tmp/r4.yml" >"$tmp/r6.yml"
  rc=0; check_compose_text "$tmp/r6.yml" cubebi-rb2 >/dev/null || rc=$?; expect "  ... and one with slot 1's port" 1 "$rc"
  # Slots 4 and 5 (plan 1.1 package 12): a two-figure octet and .111, which begins like slot 0's .11.
  local sk so
  for sk in 4 5; do
    so="$(slot_octet "$sk" 11)"
    sed -E "s/^name: cubebi\$/name: cubebi-rb$sk/; s/cubebi-/cubebi-rb$sk-/g; s/name: cubebi-rb$sk-rb$sk/name: cubebi-rb$sk/; s/10\.246\.10\./10.246.$so./g; s/127\.0\.0\.1:1845/127.0.0.1:$(slot_port4 "$sk")/g" "$tmp/c.yml" >"$tmp/r7.yml"
    rc=0; check_compose_text "$tmp/r7.yml" "cubebi-rb$sk" >/dev/null || rc=$?; expect "slot $sk's renamed compose file passes for cubebi-rb$sk" 0 "$rc"
    rc=0; check_compose_text "$tmp/r7.yml" cubebi-rb >/dev/null || rc=$?; expect "  ... and is refused for slot 0's prefix" 1 "$rc"
    rc=0; check_compose_text "$tmp/r.yml" "cubebi-rb$sk" >/dev/null || rc=$?; expect "  ... slot 0's is refused for cubebi-rb$sk" 1 "$rc"
    sed "s/10\.246\.$so\./10.246.11./" "$tmp/r7.yml" >"$tmp/r8.yml"
    rc=0; check_compose_text "$tmp/r8.yml" "cubebi-rb$sk" >/dev/null || rc=$?; expect "  ... and its own with slot 0's subnet" 1 "$rc"
    sed "s/10\.246\.11\./10.246.$so./" "$tmp/r.yml" >"$tmp/r9.yml"
    rc=0; check_compose_text "$tmp/r9.yml" cubebi-rb >/dev/null || rc=$?; expect "  ... and slot 0's own with slot $sk's subnet, for cubebi-rb" 1 "$rc"
  done
  echo "Another Compose file name in the folder (plan 1.1 package 7)"
  rc=0; other_compose_files "$ROOT" >/dev/null || rc=$?; expect "this tree holds no Compose file but docker-compose.yml" 0 "$rc"
  local n i=0 cf
  # Each made-up copy folder is named as rehearse-rebuild.sh names this slot's (cubebi-rehearsal[N]-XXXXXX, under a folder
  # named slotN in slot N), so the slot binding accepts it; it holds this slot's renamed compose file.
  sed -E "s/^name: cubebi\$/name: $PX/; s/cubebi-/$PX-/g; s/name: $PX-${PX#cubebi-}\$/name: $PX/; s/10\.246\.10\./10.246.$(slot_octet "$SLOT" 11)./g; s/127\.0\.0\.1:1845/127.0.0.1:$(slot_port4 "$SLOT")/g" \
    "$tmp/c.yml" >"$tmp/rs.yml"
  declare -A CF=()
  for n in compose.override.yaml compose.yaml docker-compose.override.yml; do
    i=$((i + 1))
    if [ "$SLOT" = 0 ]; then cf="$tmp/cubebi-rehearsal-Cf000$i"; else cf="$tmp/slot$SLOT/cubebi-rehearsal$SLOT-Cf000$i"; fi
    CF[$n]="$cf"
    mkdir -p "$cf/scripts"
    cp "$tmp/rs.yml" "$cf/docker-compose.yml"
    cp "$SELF" "$cf/scripts/test-restore-runbook.sh"
    cp "$ROOT/scripts/slots.sh" "$cf/scripts/slots.sh"
    printf 'services: {}\n' >"$cf/$n"
    rm -f "$tmp/docker-calls"; rc=0
    out="$(env -u CUBEBI_TESTS_ALLOW_LIVE PATH="$tmp/bin:$PATH" CUBEBI_URL="$CP" \
      bash "$cf/scripts/test-restore-runbook.sh" 2>&1)" || rc=$?
    expect "a copy's folder holding $n is refused" 2 "$rc"
    expect "  ... naming the file" 0 "$(case "$out" in *"Compose file name besides docker-compose.yml: $n"*) echo 0 ;; *) echo 1 ;; esac)"
    expect "  ... before any docker command" no "$([ -e "$tmp/docker-calls" ] && echo yes || echo no)"
  done
  rm -f "${CF[compose.yaml]}/compose.yaml"; rc=0
  out="$(env -u CUBEBI_TESTS_ALLOW_LIVE PATH="$tmp/bin:$PATH" CUBEBI_URL="$CP" \
    bash "${CF[compose.yaml]}/scripts/test-restore-runbook.sh" 2>&1)" || rc=$?
  expect "  ... and the same folder without it gets past that check (to the next refusal: no .env)" 0 \
    "$(case "$out" in *"has no .env"*) echo 0 ;; *) echo 1 ;; esac)"
  rc=0; printf '{"name":"cubebi","services":{"db":{"container_name":"cubebi-db"}}}' | check_resolved cubebi-rb >/dev/null || rc=$?
  expect "a folder Compose resolves to project cubebi is refused for a copy (for example COMPOSE_PROJECT_NAME in .env)" 1 "$rc"
  rc=0; printf '{"name":"cubebi-rb","services":{"db":{"container_name":"cubebi-db"}}}' | check_resolved cubebi-rb >/dev/null || rc=$?
  expect "a resolved live container name is refused for a copy" 1 "$rc"
  rc=0; printf '{"name":"cubebi-rb","services":{"db":{"container_name":"cubebi-rb-db"}}}' | check_resolved cubebi-rb >/dev/null || rc=$?
  expect "the copy's resolved configuration passes" 0 "$rc"

  echo "The runbook's blocks"
  local json
  json="$(extract_blocks "$RUNBOOK")" && rc=0 || rc=1; expect "this tree's runbook has the nine marked blocks" 0 "$rc"
  rc=0; printf '%s' "$json" | adapt_blocks cubebi-rb >"$tmp/a.json" || rc=$?; expect "they pass the guards for a copy" 0 "$rc"
  if grep -q 'cubebi-db' "$tmp/a.json" || ! grep -q 'cubebi-rb-db' "$tmp/a.json"; then rc=1; else rc=0; fi
  expect "  ... with cubebi-db changed to cubebi-rb-db and nothing else named" 0 "$rc"
  rc=0; printf '%s' "$json" | adapt_blocks cubebi >/dev/null || rc=$?; expect "they pass the guards for the stack on 18450, unchanged" 0 "$rc"
  for t in 'docker compose -p cubebi up -d --wait' 'docker compose down -v' 'docker exec -i cubebi-platform true' \
    'docker rm -f cubebi-db' 'COMPOSE_PROJECT_NAME=cubebi docker compose up -d --wait' 'docker exec cubebi-rb-db true' \
    'docker compose up -d --wait --project-name cubebi'; do
    rc=0; python3 -I -c 'import json,sys; print(json.dumps({"x": sys.argv[1]}))' "$t" | adapt_blocks cubebi-rb >/dev/null || rc=$?
    case "$t" in
      'docker exec cubebi-rb-db true') expect "a copy's block 'docker exec cubebi-rb-db true' passes" 0 "$rc" ;;
      *) expect "a block with '$t' is refused" 1 "$rc" ;;
    esac
  done
  rc=0; python3 -I -c 'import json; print(json.dumps({"x": "docker exec cubebi-rb-db true"}))' | adapt_blocks cubebi >/dev/null || rc=$?
  expect "a copy's container name in a block for the stack on 18450 is refused" 1 "$rc"
  printf '# t\n\n```sh\n# runbook-block: backup\necho\n```\n' >"$tmp/rb.md"
  rc=0; extract_blocks "$tmp/rb.md" >/dev/null || rc=$?; expect "a runbook with a block missing is refused" 1 "$rc"

  echo "The allow-list of what a block may start a command with (a block that could leave its folder or stack)"
  # A name that carries a slot already is not renamed again (cubebi-rb4-db, never cubebi-rb4-rb4-db).
  local ab
  for ab in cubebi-rb4 cubebi-rb9; do
    rc=0; out="$(printf '{"x": "docker exec %s-db true\\ndocker exec cubebi-db true"}' "$ab" | adapt_blocks "$ab")" || rc=$?
    expect "a block naming $ab-db beside cubebi-db, for $ab: both are $ab-db" "0 {\"x\": \"docker exec $ab-db true\\ndocker exec $ab-db true\"}" "$rc $out"
  done
  # guard_one <block text>: the exit status of adapt_blocks for a copy; the reason is kept in $tmp/why.
  guard_one() {
    local rc=0
    python3 -I -c 'import json,sys; print(json.dumps({"x": sys.argv[1]}))' "$1" | adapt_blocks cubebi-rb >"$tmp/why" || rc=$?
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

  echo "The chmod and Keycloak commands the blocks may use"
  for t in 'chmod 700 backups' 'docker compose stop keycloak' \
    $'v="$(docker exec -i cubebi-rb-db pg_restore -f - < x |\n  docker exec -i cubebi-rb-db psql -c "\\copy t from pstdin")"' \
    "x=\"\$(docker image inspect -f '{{.Id}}' cubebi-rb-keycloak:local)\"" \
    "x=\"\$(docker container inspect -f '{{.Image}}' cubebi-rb-db-setup)\""; do
    rc=0; guard_one "$t" || rc=$?
    expect "a block with '${t//$'\n'/\\n}' passes" 0 "$rc"
  done
  for t in 'chmod 777 backups' 'chmod -R 700 /' 'chmod 700 backups other' 'docker compose stop db' \
    'docker compose stop' 'docker compose run --rm keycloak true' 'docker exec cubebi-rb-keycloak true' \
    "x=\"\$(docker image inspect -f '{{.Id}}' cubebi-rb-db:local)\""; do
    rc=0; guard_one "$t" || rc=$?
    expect "a block with '$t' is refused ($(head -c 70 "$tmp/why"))" 1 "$rc"
  done

  echo "The restore blocks' image check and the Keycloak restore's version check, with a stand-in docker (no container is touched)"
  # The stand-in answers the read-only calls of the restore blocks from variables (STUB_IMAGE_<name> for an image,
  # STUB_RUNS_<name> for the image a container runs, empty: it does not exist; STUB_VERSIONS for the version check,
  # STUB_HOLDS for what the app's restore block reads from the dump's table of contents),
  # records every call, and fails every other call (exit 99), so a block stops at the first command that would change
  # something.
  mkdir "$tmp/stub" "$tmp/folder"
  cat >"$tmp/stub/docker" <<'STUB'
#!/bin/sh
printf '%s\n' "$*" >>"$STUB_CALLS"
case "$*" in
  "exec -i cubebi-selftest-db pg_restore --list") cat >/dev/null; exit 0 ;;
  "exec -i cubebi-selftest-db pg_restore --data-only --table=migration_model -f -") cat >/dev/null; echo COPY; exit 0 ;;
  "exec -i cubebi-selftest-db psql "*" -d keycloak "*) cat >/dev/null; echo "$STUB_VERSIONS"; exit 0 ;;
  "exec -i cubebi-selftest-db psql "*" -U bi_app -d bi_app "*) cat >/dev/null; echo "$STUB_HOLDS"; exit 0 ;;
  "exec cubebi-selftest-db psql "*) exit 0 ;;
  "image inspect -f {{.Id}} cubebi-selftest-"*":local")
    n="${*##*cubebi-selftest-}"; n="$(printf '%s' "${n%:local}" | tr -c 'a-z' '_')"
    eval "v=\${STUB_IMAGE_$n:-}"; [ -n "$v" ] || exit 1; echo "$v" ;;
  "container inspect -f {{.Image}} cubebi-selftest-"*)
    n="$(printf '%s' "${*##*cubebi-selftest-}" | tr -c 'a-z' '_')"
    eval "v=\${STUB_RUNS_$n:-}"; [ -n "$v" ] || exit 1; echo "$v" ;;
  *) exit 99 ;;
esac
STUB
  chmod +x "$tmp/stub/docker"
  printf 'not read\n' >"$tmp/folder/x.dump"
  # The blocks under test: this tree's restore blocks, unchanged but for the container names (cubebi-selftest-…, which
  # no stack has), so even a call that missed the stand-in would find nothing.
  local restore_text kc_restore_text
  restore_text="$(printf '%s' "$json" | python3 -I -c 'import json,sys; sys.stdout.write(json.load(sys.stdin)["restore"])' |
    sed 's/cubebi-/cubebi-selftest-/g')"
  kc_restore_text="$(printf '%s' "$json" | python3 -I -c 'import json,sys; sys.stdout.write(json.load(sys.stdin)["restore-keycloak"])' |
    sed 's/cubebi-/cubebi-selftest-/g')"
  local resolved_docker
  resolved_docker="$(env -i PATH="$tmp/stub:$PATH" bash --noprofile --norc -c 'command -v docker')"
  expect "the stand-in is the docker the block runs" "$tmp/stub/docker" "$resolved_docker"
  # stub_run <block text> <dump variable> [STUB_…=value…]: runs the block with the stack as it should be (images
  # platform a, proxy p, cube c, db-setup s, keycloak k, realm r; every container on its image; versions equal), changed
  # by the assignments given; sets rc, out, calls.
  stub_run() {
    local text="$1" dumpvar="$2"
    shift 2
    rm -f "$tmp/calls"; rc=0
    if [ "$resolved_docker" != "$tmp/stub/docker" ]; then rc=97; out=""; calls=""; return; fi
    out="$(cd "$tmp/folder" && env -i HOME="$HOME" PATH="$tmp/stub:$PATH" LANG=C.UTF-8 STUB_CALLS="$tmp/calls" \
      STUB_IMAGE_platform=a STUB_IMAGE_proxy=p STUB_IMAGE_cube=c STUB_IMAGE_db_setup=s STUB_IMAGE_keycloak=k \
      STUB_IMAGE_realm=r STUB_RUNS_migrate=a STUB_RUNS_platform=a STUB_RUNS_proxy=p STUB_RUNS_cube=c \
      STUB_RUNS_cube_refresh=c STUB_RUNS_db_setup=s STUB_RUNS_keycloak=k STUB_RUNS_realm=r \
      STUB_VERSIONS="ok 26.8.2 26.8.2" STUB_HOLDS=app "$@" "$dumpvar=x.dump" bash --noprofile --norc -c "$text" 2>&1)" || rc=$?
    calls="$(cat "$tmp/calls" 2>/dev/null || true)"
  }
  local entry label block text dumpvar
  for block in restore restore-keycloak; do
    if [ "$block" = restore ]; then text="$restore_text"; dumpvar=DUMP; else text="$kc_restore_text"; dumpvar=KEYCLOAK_DUMP; fi
    for entry in "the platform image does not exist:STUB_IMAGE_platform=" "the proxy image does not exist:STUB_IMAGE_proxy=" \
      "the Cube image does not exist:STUB_IMAGE_cube=" "the db-setup image does not exist:STUB_IMAGE_db_setup=" \
      "the Keycloak image does not exist:STUB_IMAGE_keycloak=" "the realm image does not exist:STUB_IMAGE_realm=" \
      "cubebi-migrate does not exist:STUB_RUNS_migrate=" "cubebi-migrate runs another image:STUB_RUNS_migrate=b" \
      "cubebi-platform runs another image:STUB_RUNS_platform=b" "cubebi-platform does not exist:STUB_RUNS_platform=" \
      "cubebi-proxy runs another image:STUB_RUNS_proxy=b" "cubebi-proxy does not exist:STUB_RUNS_proxy=" \
      "cubebi-cube runs an image rebuilt since (not deployed):STUB_RUNS_cube=b" \
      "cubebi-cube-refresh runs another image:STUB_RUNS_cube_refresh=b" "cubebi-cube-refresh does not exist:STUB_RUNS_cube_refresh=" \
      "cubebi-cube runs the platform image:STUB_RUNS_cube=a" "cubebi-db-setup runs another image:STUB_RUNS_db_setup=b" \
      "cubebi-db-setup does not exist:STUB_RUNS_db_setup=" "cubebi-keycloak runs an image rebuilt since:STUB_RUNS_keycloak=b" \
      "cubebi-keycloak does not exist:STUB_RUNS_keycloak=" "cubebi-realm runs another image:STUB_RUNS_realm=b" \
      "cubebi-realm does not exist:STUB_RUNS_realm=" "cubebi-keycloak runs the realm image:STUB_RUNS_keycloak=r"; do
      label="${entry%%:*}"
      stub_run "$text" "$dumpvar" "${entry#*:}"
      expect "$block, $label: the block stops (exit 1)" 1 "$rc"
      expect "  ... saying the stack does not run this folder's images" yes \
        "$(case "$out" in *"do not all run the images"*"Nothing was changed."*) echo yes ;; *) echo no ;; esac)"
      expect "  ... before any call that changes something (no compose, no psql with a name to change, no restore)" no \
        "$(printf '%s\n' "$calls" | grep -qE '^compose |-v saved=|pg_restore -U|pg_restore --data-only' && echo yes || echo no)"
    done
  done
  stub_run "$restore_text" DUMP
  expect "restore, the stack runs the images: the check lets it through to 'docker compose stop platform'" yes \
    "$(printf '%s\n' "$calls" | tail -n 1 | grep -qx 'compose stop platform' && echo yes || echo no)"
  expect "  ... after asking about all six images and all eight containers" "6 8" \
    "$(printf '%s\n' "$calls" | grep -c '^image inspect') $(printf '%s\n' "$calls" | grep -c '^container inspect')"
  # The app's restore block reads what the dump holds from its table of contents (G1 review of package 3, S2).
  for entry in "a keycloak dump:keycloak:is a keycloak dump" "a dump without the app's tables:other:does not hold the app's tables" \
    "an empty answer::does not hold the app's tables"; do
    IFS=: read -r label v want <<<"$entry"
    stub_run "$restore_text" DUMP STUB_HOLDS="$v"
    expect "restore, $label: the block stops (exit 1)" 1 "$rc"
    expect "  ... saying why ('$want') and that nothing was changed" yes \
      "$(case "$out" in *"$want"*"Nothing was changed."*) echo yes ;; *) echo no ;; esac)"
    expect "  ... before any call that changes something (no compose, no psql with a name to change, no restore)" no \
      "$(printf '%s\n' "$calls" | grep -qE '^compose |-v saved=|pg_restore -U' && echo yes || echo no)"
  done
  stub_run "$kc_restore_text" KEYCLOAK_DUMP
  expect "restore-keycloak, the stack runs the images and the versions are equal: through to 'docker compose stop keycloak'" yes \
    "$(printf '%s\n' "$calls" | tail -n 1 | grep -qx 'compose stop keycloak' && echo yes || echo no)"
  expect "  ... after asking about all six images and all eight containers, and reading both versions" "6 8 1 1" \
    "$(printf '%s\n' "$calls" | grep -c '^image inspect') $(printf '%s\n' "$calls" | grep -c '^container inspect') $(printf '%s\n' "$calls" | grep -c 'pg_restore --data-only --table=migration_model') $(printf '%s\n' "$calls" | grep -c ' -d keycloak ')"
  stub_run "$kc_restore_text" KEYCLOAK_DUMP STUB_VERSIONS="ok 26.0.0 26.8.2"
  expect "restore-keycloak, a dump from an older Keycloak: through to 'docker compose stop keycloak'" yes \
    "$(printf '%s\n' "$calls" | tail -n 1 | grep -qx 'compose stop keycloak' && echo yes || echo no)"
  for entry in "a dump from a newer Keycloak:newer 99.0.0 26.8.2:a newer Keycloak" \
    "no version in the dump (not a keycloak dump):unknown none 26.8.2:cannot be read" \
    "no version in the running database:unknown 26.8.2 none:cannot be read" "an empty answer::cannot be read"; do
    IFS=: read -r label v want <<<"$entry"
    stub_run "$kc_restore_text" KEYCLOAK_DUMP STUB_VERSIONS="$v"
    expect "restore-keycloak, $label: the block stops (exit 1)" 1 "$rc"
    expect "  ... saying why ('$want') and that nothing was changed" yes \
      "$(case "$out" in *"$want"*"Nothing was changed."*) echo yes ;; *) echo no ;; esac)"
    expect "  ... before Keycloak is stopped (no compose call)" no \
      "$(printf '%s\n' "$calls" | grep -qE '^compose |-v saved=|pg_restore -U' && echo yes || echo no)"
  done

  echo "The blocks and the session store (plan 1.3 package 1): no backup holds a session row, no restore brings one back"
  local backup_text putback_text
  backup_text="$(printf '%s' "$json" | python3 -I -c 'import json,sys; sys.stdout.write(json.load(sys.stdin)["backup"])')"
  putback_text="$(printf '%s' "$json" | python3 -I -c 'import json,sys; sys.stdout.write(json.load(sys.stdin)["put-back"])')"
  expect "the backup block dumps bi_app with --exclude-table-data=public.sessions" yes \
    "$(printf '%s' "$backup_text" | grep -qE '^ +--exclude-table-data=public\.sessions bi_app > "backups/bi_app-' && echo yes || echo no)"
  expect "the restore block empties sessions after pg_restore and before docker compose up" yes \
    "$(block_order "$restore_text" 'pg_restore -U bi_app' '^    DELETE FROM public\.sessions;$' '^  docker compose up -d --wait')"
  expect "  ... only when the table exists (to_regclass), so a dump from before 0002 restores" yes \
    "$(block_order "$restore_text" "IF to_regclass\('public\.sessions'\) IS NOT NULL THEN" '^    DELETE FROM public\.sessions;$' '^  docker compose up -d --wait')"
  expect "the put-back block empties sessions in the transaction that puts the content back, before docker compose up" yes \
    "$(block_order "$putback_text" 'ALTER SCHEMA :"saved" RENAME TO public;' 'DELETE FROM public\.sessions;' '^COMMIT;$')"
  expect "  ... and docker compose up comes after it" yes \
    "$(block_order "$putback_text" 'DELETE FROM public\.sessions;' '^  docker compose up -d --wait$' '^  \./scripts/verify\.sh$')"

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
cases="$(expand_cases "${CUBEBI_RESTORE_CASES:-$ALL_CASES}")" || refuse "$cases"
why="$(check_compose_text "$ROOT/docker-compose.yml" "$prefix")" || refuse "$why"
why="$(other_compose_files "$ROOT")" || refuse "$why"
[ -f "$ROOT/.env" ] || refuse "$ROOT has no .env; the blocks run where the stack's .env is."
json="$(extract_blocks "$RUNBOOK")" || refuse "$json"
json="$(printf '%s' "$json" | adapt_blocks "$prefix")" || refuse "$json"
declare -A BLOCK
for n in $BLOCK_NAMES; do
  BLOCK[$n]="$(printf '%s' "$json" | python3 -I -c 'import json,sys; sys.stdout.write(json.load(sys.stdin)[sys.argv[1]])' "$n")"
done

# The clean environment every block runs in (and the read-only Compose check below).
# COMPOSE_FILE is pinned to the folder's docker-compose.yml, so no other Compose file in the folder is read.
CLEAN=(env -i HOME="$HOME" PATH="$PATH" TMPDIR="${TMPDIR:-/tmp}" LANG=C.UTF-8 COMPOSE_FILE="$ROOT/docker-compose.yml")
for v in DOCKER_HOST DOCKER_CONTEXT DOCKER_CONFIG DOCKER_CERT_PATH DOCKER_TLS_VERIFY; do
  if [ -n "${!v:-}" ]; then CLEAN+=("$v=${!v}"); fi
done
VERIFY_ENV=()
if [ "$prefix" != cubebi ]; then
  VERIFY_ENV=(CUBEBI_SLOT="$SLOT" CUBEBI_PREFIX="$prefix" CUBEBI_URL="$url" CUBE_URL="http://127.0.0.1:$(slot_port "$SLOT" 18551)"
    CUBEBI_SUBNET="$(slot_copy_subnet "$SLOT")" CUBEBI_ADMIN_URL="http://127.0.0.1:$(slot_port "$SLOT" 18556)" CUBEBI_ENV_FILE="$ROOT/.env")
else
  VERIFY_ENV=(CUBEBI_SLOT="$SLOT")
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

psql_q() { docker exec -i "$DB" psql -X -U bi_app -d bi_app -v ON_ERROR_STOP=1 -At "$@"; }
# grants_sql <schema>: the grants as object, principal and level in a fixed order (their ids and times are not content).
grants_sql() {
  printf '%s' "select coalesce(json_agg(g order by g.kind, g.id, g.principal_type, g.principal), '[]') from (select
    case when folder_id is not null then 'folder' when report_id is not null then 'report' else 'dashboard' end as kind,
    coalesce(folder_id, report_id, dashboard_id) as id, principal_type, principal, level from \"$1\".content_grants) g"
}
# content_hash [database] [pre-0010]: SHA-256 of the ordered rows of public.reports, dashboards, dashboard_items, dashboard_presets and folders and of the
# grants (default those of bi_app); "no-tables" if they cannot be read (an empty public).
content_hash() {
  local out report=t dashboard=t presets="select coalesce(json_agg(t order by t.id), '[]') from public.dashboard_presets t"
  if [ "${2:-}" = pre-0010 ]; then
    presets="select '[]'"
    report="to_jsonb(t) - 'uid'"; dashboard="to_jsonb(t) - 'document' - 'slug' - 'draft' - 'revision' - 'published_version'"
  fi
  out="$(psql_q -d "${1:-bi_app}" -c "select coalesce(json_agg($report order by t.id), '[]') from public.reports t" \
    -c "select coalesce(json_agg($dashboard order by t.id), '[]') from public.dashboards t" \
    -c "select coalesce(json_agg(t order by t.id), '[]') from public.dashboard_items t" \
    -c "$presets" \
    -c "select coalesce(json_agg(t order by t.id), '[]') from public.folders t" -c "$(grants_sql public)" 2>/dev/null)" || { echo no-tables; return 0; }
  printf '%s' "$out" | sha256sum | cut -c1-64
}
# saved_hash <schema>: the same over a set-aside schema.
saved_hash() {
  local out
  out="$(psql_q -c "select coalesce(json_agg(t order by t.id), '[]') from \"$1\".reports t" \
    -c "select coalesce(json_agg(t order by t.id), '[]') from \"$1\".dashboards t" \
    -c "select coalesce(json_agg(t order by t.id), '[]') from \"$1\".dashboard_items t" \
    -c "select coalesce(json_agg(t order by t.id), '[]') from \"$1\".dashboard_presets t" \
    -c "select coalesce(json_agg(t order by t.id), '[]') from \"$1\".folders t" -c "$(grants_sql "$1")" 2>/dev/null)" || { echo no-tables; return 0; }
  printf '%s' "$out" | sha256sum | cut -c1-64
}
# audit_state [schema] [database]: "<rows> <SHA-256>" of <schema>.audit_log (default public, of bi_app): its number of rows
# and the hash of its rows ordered by id (G1 pass 1 note 5: the audit rows survive a backup and restore); "no-table" if it
# cannot be read. Only the count and the hash are printed: the rows name people. A later -d wins over psql_q's own.
audit_state() {
  local out
  out="$(psql_q -d "${2:-bi_app}" -c "select count(*) from \"${1:-public}\".audit_log" \
    -c "select coalesce(json_agg(t order by t.id), '[]') from \"${1:-public}\".audit_log t" 2>/dev/null)" || { echo no-table; return 0; }
  printf '%s %s' "$(printf '%s\n' "$out" | head -n 1)" "$(printf '%s' "$out" | sha256sum | cut -c1-64)"
}
migrations() {
  psql_q -c "select coalesce(string_agg(version || ' ' || name || ' ' || checksum, ',' order by version), '-') from public.schema_migrations" 2>/dev/null ||
    echo "(no schema_migrations)"
}
saved_schemas() { psql_q -c "select coalesce(string_agg(nspname, ' ' order by nspname), '') from pg_namespace where nspname like 'restore\_saved\_%'"; }
# owners_ok: every table, sequence and view in public belongs to bi_app (and there are tables), public belongs to
# pg_database_owner with exactly the privileges of a new database and the USAGE cubebi-db-setup gives cubebi_ops (ADR 0038).
owners_ok() {
  psql_q -c "select (select count(*) from pg_class c join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'public' and c.relkind in ('r','S','v','m','p','f') and pg_get_userbyid(c.relowner) <> 'bi_app') = 0
    and (select count(*) from pg_tables where schemaname = 'public') >= 5
    and (select pg_get_userbyid(nspowner) = 'pg_database_owner'
         and nspacl::text = '{pg_database_owner=UC/pg_database_owner,=U/pg_database_owner,cubebi_ops=U/pg_database_owner}'
         from pg_namespace where nspname = 'public')"
}
state() { docker inspect -f '{{.State.Status}} {{.State.ExitCode}}{{if .State.Health}} {{.State.Health.Status}}{{end}}' "$1" 2>/dev/null || echo missing; }
# counts_now: "<reports> <dashboards> <tiles> <folders>" of public.
counts_now() {
  psql_q -F ' ' -c "select (select count(*) from public.reports), (select count(*) from public.dashboards),
    (select count(*) from public.dashboard_items), (select count(*) from public.folders)"
}
# add_test_report <name>: a report at Home that is open to everyone, as the platform makes it (ADR 0041).
add_test_report() {
  psql_q -c "with r as (insert into public.reports (name, query) values ('apitest-restore-$1', '{}') returning id)
    insert into public.content_grants (report_id, principal_type, principal, level) select id, 'everyone', '', 'full' from r" >/dev/null
}
leftovers() {
  psql_q -c "select (select count(*) from public.reports where name like 'apitest-%') + (select count(*) from public.dashboards where name like 'apitest-%')
    + (select count(*) from public.folders where name like 'apitest-%')" 2>/dev/null || echo unreadable
}
# add_test_folders <name>: two folders, apitest-restore-<name>-inner in apitest-restore-<name>-outer; prints the inner one's id.
add_test_folders() {
  psql_q -q -c "insert into public.folders (name, owner_sub) values ('apitest-restore-$1-outer', 'apitest-restore')" >/dev/null &&
    psql_q -q -c "insert into public.folders (name, parent_id, owner_sub)
      select 'apitest-restore-$1-inner', id, 'apitest-restore' from public.folders where name = 'apitest-restore-$1-outer' returning id"
}
# delete_test_content: the test's reports, then its folders, leaves first in the tree they form now (each round deletes those
# that hold nothing).
delete_test_content() {
  psql_q -q -c "delete from public.reports where name like 'apitest-restore-%'" -c "do \$\$ begin loop
      delete from public.folders f where f.name like 'apitest-restore-%' and not exists (select from public.folders c where c.parent_id = f.id)
        and not exists (select from public.reports r where r.folder_id = f.id)
        and not exists (select from public.dashboards d where d.folder_id = f.id);
      exit when not found;
    end loop; end \$\$" >/dev/null
}
# add_test_session <name>: a made-up session row (plan 1.3 package 1) whose user_sub is apitest-restore-<name>; it would
# not expire for an hour, so the platform's purge never removes it. Its sealed value is made up too (version byte 1), and
# so is its issuer (migration 0005, plan 1.4 package 4): the row is never loaded through the platform.
add_test_session() {
  psql_q -c "insert into public.sessions (id_hash, user_sub, username, csrf_token, refresh_enc, auth_time, validated_at,
      next_check_at, expires_at, issuer)
    values (sha256(convert_to('apitest-restore-session-$1', 'UTF8')), 'apitest-restore-$1', 'apitest-restore-$1',
      repeat('c', 43), '\\x01'::bytea || sha256(convert_to('apitest-restore-sealed-$1', 'UTF8')), now(), now(),
      now() + interval '60 seconds', now() + interval '1 hour', 'apitest-restore-issuer')" >/dev/null
}
# add_test_audit <name>: a made-up audit row whose actor_sub and actor_name are apitest-restore-<name> (G1 pass 2 of
# plan 1.7 package 1, note 1), written as the test writes its reports (psql in <prefix>-db as the role bi_app; the trigger
# refuses UPDATE, DELETE and TRUNCATE, not INSERT). One goes in before the backup whose dump is restored and another
# before the restore, so the dump's rows and the rows from before differ, also on a stack with no sign-in yet (CI).
# audit_log is append-only, so the test never removes one: those not dropped with a set-aside schema stay in the stack.
add_test_audit() {
  psql_q -c "insert into public.audit_log (actor_sub, actor_name, action, outcome)
    values ('apitest-restore-$1', 'apitest-restore-$1', 'sign-in', 'ok')" >/dev/null
}
# sessions_rows [schema]: the number of rows in <schema>.sessions (default public), or "no-table".
sessions_rows() { psql_q -c "select count(*) from \"${1:-public}\".sessions" 2>/dev/null || echo no-table; }

# run_block <name> [DUMP=<file>] [OLDER=<schema>] [KEYCLOAK_DUMP=<file>]: the block, exactly as written (after the container rename for a
# copy), in the folder with the clean environment and the variables given. Sets RC and OUT (also printed, indented).
run_block() {
  local name="$1" extra=() v
  shift
  for v in "$@"; do
    case "$v" in DUMP=* | OLDER=* | KEYCLOAK_DUMP=*) extra+=("$v") ;; *) echo "run_block: unexpected $v" >&2; exit 2 ;; esac
  done
  RC=0
  OUT="$(cd "$ROOT" && "${CLEAN[@]}" "${VERIFY_ENV[@]}" "${extra[@]}" bash --noprofile --norc -c "${BLOCK[$name]}" 2>&1)" || RC=$?
  printf '%s\n' "$OUT" | sed 's/^/        | /' | tail -n 25
  printf '        (block %s: exit %s)\n' "$name" "$RC"
}
# backup: runs the backup block; sets NEW_DUMP and NEW_KC_DUMP to the bi_app and keycloak dumps it wrote, which
# must share their stamp and commit with each other and with the env copy. The block's names have a resolution of one
# second, so it first waits for the next second.
backup() {
  sleep 1.1
  local before after new stamp
  before="$(cd "$ROOT/backups" && ls -A | LC_ALL=C sort)"
  run_block backup
  after="$(cd "$ROOT/backups" && ls -A | LC_ALL=C sort)"
  new="$(LC_ALL=C comm -13 <(printf '%s\n' "$before") <(printf '%s\n' "$after"))"
  NEW_DUMP="$(printf '%s\n' "$new" | grep -E '^bi_app-.*\.dump$' || true)"
  stamp="${NEW_DUMP#bi_app-}"; stamp="${stamp%.dump}"
  if [ "$RC" -eq 0 ] && [ "$(printf '%s\n' "$NEW_DUMP" | grep -c .)" = 1 ] &&
    [ "$new" = "$(printf 'bi_app-%s.dump\nenv-%s\nkeycloak-%s.dump' "$stamp" "$stamp" "$stamp")" ]; then
    ok "the backup block exits 0 and writes a bi_app dump, a keycloak dump and an env copy with one stamp ($stamp)"
    NEW_DUMP="backups/$NEW_DUMP"; NEW_KC_DUMP="backups/keycloak-$stamp.dump"
  else
    bad "the backup block exits 0 and writes a bi_app dump, a keycloak dump and an env copy with one stamp" \
      "exit $RC, new files: $(printf '%s' "$new" | paste -sd' ' -)"; NEW_DUMP=""; NEW_KC_DUMP=""
  fi
}
platform_up() { check "$1" "$(state "$prefix-platform")" "running 0 healthy"; }
# expect_unchanged <what>: the content and schema_migrations are as at the start, no set-aside schema exists.
expect_unchanged() {
  check "$1: the content hash is as at the start" "$(content_hash)" "$H0"
  check "$1: schema_migrations is as at the start" "$(migrations)" "$M0"
  check "$1: no set-aside schema exists" "$(saved_schemas)" ""
}

# ---- The Keycloak database -------------------------------------------------------------------------------------
KC_TESTED=""
# psql_db <database> <psql arguments…>: as cubebi_admin, unaligned.
psql_db() { local d="$1"; shift; docker exec -i "$DB" psql -X -U cubebi_admin -d "$d" -v ON_ERROR_STOP=1 -At "$@"; }
saved_dbs() { psql_db postgres -c "select coalesce(string_agg(datname, ' ' order by datname), '') from pg_database where datname like 'keycloak\_saved\_%'"; }
# kc_hash [database]: SHA-256 over the ordered rows of the realms, their attributes, users and their attributes,
# credentials, clients with their attributes and redirect URIs, roles, groups, memberships, role mappings, components
# (the keys among them) with their configuration, and Keycloak's migration records; "no-realm" when they cannot be read
# (an empty or missing database). Only the hash is printed: the rows hold secrets. One column is left out: a client's
# last_modified_timestamp, which Keycloak renews whenever the realm driver changes the client (as it does after a
# restore of another install's dump, seen on a copy); the values it changes are in the hash, and kc_per_install checks them.
KC_TABLES="realm realm_attribute user_entity user_attribute credential client client_attributes redirect_uris keycloak_role keycloak_group user_group_membership user_role_mapping component component_config migration_model"
kc_hash() {
  local out t row args=()
  for t in $KC_TABLES; do
    row="to_jsonb(t)"; [ "$t" != client ] || row="to_jsonb(t) - 'last_modified_timestamp'"
    args+=(-c "select coalesce(json_agg($row order by t::text), '[]') from public.$t t")
  done
  out="$(psql_db "${1:-keycloak}" "${args[@]}" 2>/dev/null)" || { echo no-realm; return 0; }
  printf '%s' "$out" | sha256sum | cut -c1-64
}
# kc_realms [database]: the realm names, or "no-realm".
kc_realms() { psql_db "${1:-keycloak}" -c "select coalesce(string_agg(name, ' ' order by name), '-') from public.realm" 2>/dev/null || echo no-realm; }
# kc_users [database]: the test users of realm cubebi, or "no-realm".
kc_users() {
  psql_db "${1:-keycloak}" -c "select coalesce(string_agg(u.username, ' ' order by u.username), '-') from public.user_entity u
    join public.realm r on r.id = u.realm_id where r.name = 'cubebi' and u.username like 'apitest-restore-%'" 2>/dev/null || echo no-realm
}
# kc_per_install [database]: SHA-256 of the values that differ per install (bi-platform's secret and redirect URIs,
# master's frontendUrl); only the hash is printed.
kc_per_install() {
  local out
  out="$(psql_db "${1:-keycloak}" -c "select c.secret from public.client c join public.realm r on r.id = c.realm_id
      where r.name = 'cubebi' and c.client_id = 'bi-platform'" \
    -c "select coalesce(string_agg(u.value, ' ' order by u.value), '') from public.redirect_uris u join public.client c on c.id = u.client_id
      join public.realm r on r.id = c.realm_id where r.name = 'cubebi' and c.client_id = 'bi-platform'" \
    -c "select a.value from public.realm_attribute a join public.realm r on r.id = a.realm_id where r.name = 'master' and a.name = 'frontendUrl'" 2>/dev/null)" ||
    { echo unreadable; return 0; }
  printf '%s' "$out" | sha256sum | cut -c1-64
}
# kc_owners_ok: database keycloak and every table, sequence and view in it belong to keycloak (and there are tables);
# PUBLIC cannot connect to it.
kc_owners_ok() {
  psql_db keycloak -c "select (select pg_get_userbyid(datdba) from pg_database where datname = 'keycloak') = 'keycloak'
    and not has_database_privilege('public', 'keycloak', 'CONNECT')
    and (select count(*) from pg_class c join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'public' and c.relkind in ('r','S','v','m','p','f') and pg_get_userbyid(c.relowner) <> 'keycloak') = 0
    and (select count(*) from pg_tables where schemaname = 'public') >= 50"
}
kc_started() { docker inspect -f '{{.State.StartedAt}}' "$prefix-keycloak" 2>/dev/null || echo missing; }
keycloak_up() { check "$1" "$(state "$prefix-keycloak")" "running 0 healthy"; }
# kc_admin <kcadm.sh arguments…>: kcadm.sh inside <prefix>-keycloak as the administrator of master, signed in on the
# fly (--no-config: no file); the password, read from the folder's .env, is passed by name only (-e KC_CLI_PASSWORD).
kc_admin() {
  KC_CLI_PASSWORD="$KC_ADMIN_PW" docker exec -i -e KC_CLI_PASSWORD "$prefix-keycloak" /opt/keycloak/bin/kcadm.sh "$@" \
    --no-config --server http://localhost:8080/auth --realm master --user admin </dev/null 2>/dev/null
}
# kc_add_user <suffix>: a user apitest-restore-kc-<suffix> in realm cubebi, with made-up attributes and no password.
kc_add_user() {
  kc_admin create users -r cubebi -s "username=apitest-restore-kc-$1" -s enabled=true \
    -s "email=apitest-restore-kc-$1@example.invalid" -s firstName=Apitest -s lastName=Restore \
    -s 'attributes.country=["Testland"]' >/dev/null
}
# kc_delete_test_users: deletes every apitest-restore-… user of realm cubebi (best effort; Keycloak must be up).
kc_delete_test_users() {
  local id
  for id in $(kc_admin get users -r cubebi -q search=apitest-restore- --fields id --format csv --noquotes); do
    kc_admin delete "users/$id" -r cubebi >/dev/null
  done
}
# expect_kc_unchanged <what> <Keycloak hash> <test users>: the realms, their users and the app's content are as given,
# no set-aside Keycloak database exists.
expect_kc_unchanged() {
  check "$1: the Keycloak hash is as before" "$(kc_hash)" "$2"
  check "$1: the test users of realm cubebi are as before" "$(kc_users)" "$3"
  check "$1: no set-aside Keycloak database exists" "$(saved_dbs)" ""
  check "$1: the app's content hash is as at the start" "$(content_hash)" "$H0"
}
# scratch_kc <dump> <sql>: the scratch database with the keycloak dump restored as the restore block does, then the
# SQL run in it as cubebi_admin; dumped to <out> by the caller, and dropped with drop_scratch_kc.
scratch_kc() {
  psql_db postgres -q -c "CREATE DATABASE $SCRATCH_KC OWNER keycloak" >/dev/null
  docker exec -i "$DB" pg_restore -U keycloak -d "$SCRATCH_KC" --no-owner --no-privileges --single-transaction <"$1"
  psql_db "$SCRATCH_KC" -q -c "$2" >/dev/null
}
drop_scratch_kc() { psql_db postgres -q -c "DROP DATABASE $SCRATCH_KC" >/dev/null; }

cleanup() {
  local rc=$? left now f
  trap - EXIT
  set +e
  delete_test_content 2>/dev/null
  psql_q -c "delete from public.sessions where user_sub like 'apitest-restore-%'" >/dev/null 2>&1
  psql_q -c "select 1" >/dev/null 2>&1 && docker exec "$DB" psql -X -U cubebi_admin -d postgres -q \
    -c "DROP DATABASE IF EXISTS $SCRATCH_DB" -c "DROP DATABASE IF EXISTS $SCRATCH_KC" >/dev/null 2>&1
  # The hand-made set-aside database of kc-handmade, only when it holds no realm (as the test made it).
  if [ "$(kc_realms "$HANDMADE_KC")" = no-realm ]; then
    docker exec "$DB" psql -X -U cubebi_admin -d postgres -q -c "DROP DATABASE IF EXISTS $HANDMADE_KC" >/dev/null 2>&1
  fi
  [ -z "$KC_TESTED" ] || kc_delete_test_users
  now="$(cd "$ROOT/backups" && ls -A | LC_ALL=C sort)"
  while IFS= read -r f; do
    case "$f" in bi_app-*.dump | keycloak-*.dump | env-*) rm -f -- "$ROOT/backups/$f" ;; esac
  done < <(LC_ALL=C comm -13 <(printf '%s\n' "$BACKUPS_BEFORE") <(printf '%s\n' "$now"))
  rm -rf -- "$WORK"
  left="$(saved_schemas 2>/dev/null)"
  if [ -n "$left" ]; then
    echo "test-restore-runbook: a set-aside schema is left ($left): run the put-back block of the runbook." >&2
    [ "$rc" -ne 0 ] || rc=1
  fi
  left="$(saved_dbs 2>/dev/null)"
  if [ -n "$left" ]; then
    echo "test-restore-runbook: a set-aside Keycloak database is left ($left): run the put-back-keycloak block." >&2
    [ "$rc" -ne 0 ] || rc=1
  fi
  exit "$rc"
}
trap cleanup EXIT

# ---- Start state ------------------------------------------------------------------------------------------------
[ "$(saved_schemas)" = "" ] || refuse "a set-aside schema exists already ($(saved_schemas)); put it back or drop it first."
[ "$(leftovers)" = 0 ] || refuse "apitest- reports, dashboards or folders exist on $DB; remove them first."
[ "$(psql_q -c "select count(*) from public.sessions where user_sub like 'apitest-restore-%'" 2>/dev/null)" = 0 ] ||
  refuse "apitest-restore- session rows exist on $DB (or its table sessions cannot be read); remove them first."
[ "$(state "$prefix-platform")" = "running 0 healthy" ] || refuse "$prefix-platform is not running and healthy."
H0="$(content_hash)"; H_LEGACY="$(content_hash bi_app pre-0010)"; M0="$(migrations)"
[ "$H_LEGACY" != no-tables ] || refuse "the legacy fields of $DB cannot be read."
[ "$H0" != no-tables ] || refuse "the saved content of $DB cannot be read."
if [[ ",$cases," == *,kc-* ]]; then
  [ "$(saved_dbs)" = "" ] || refuse "a set-aside Keycloak database exists already ($(saved_dbs)); put it back or drop it first."
  [ "$(state "$prefix-keycloak")" = "running 0 healthy" ] || refuse "$prefix-keycloak is not running and healthy."
  [ "$(kc_users)" = "-" ] || refuse "apitest-restore- users exist in realm cubebi of $DB ($(kc_users)); remove them first."
  KC_ADMIN_PW="$(grep -E '^KEYCLOAK_ADMIN_PASSWORD=' "$ROOT/.env" | head -n 1 | cut -d= -f2-)"
  [ -n "$KC_ADMIN_PW" ] || refuse "$ROOT/.env has no KEYCLOAK_ADMIN_PASSWORD."
  # As H0 for the app (G1 review of package 3, note 5): realms that cannot be read would let every comparison below
  # compare "no-realm" with "no-realm".
  [ "$(kc_hash)" != no-realm ] || refuse "the Keycloak database of $DB cannot be read (no realm)."
  [ "$(kc_realms)" = "cubebi master" ] || refuse "the Keycloak database of $DB does not hold the realms cubebi and master."
fi
echo "Content hash at the start: $H0"
A0="$(audit_state)"
[ "$A0" != no-table ] || refuse "the audit log of $DB cannot be read."
echo "audit_log at the start: ${A0%% *} row(s), hash ${A0#* }"
echo "schema_migrations at the start: $M0"
SHORT="$(cd "$ROOT" && "${CLEAN[@]}" bash -c 'git rev-parse --short HEAD 2>/dev/null || echo nogit')"

want() { case ",$cases," in *",$1,"*) return 0 ;; *) return 1 ;; esac; }

# restore_ok <case> <hash of the set-aside content> [<audit_state of the dump> <audit_state before the restore>]: the
# checks after a restore that succeeded, then the drop block. With the two audit states (a dump the backup block wrote,
# not a crafted one without audit_log), also that audit_log holds exactly the dump's rows and the set-aside schema the
# rows from before the restore (by count and hash).
restore_ok() {
  local c="$1" hs="$2" saved
  check "$c: the restore block exits 0" "$RC" 0
  case "$c" in
    older|pre-sessions|pre-reports)
      # These dumps predate UUIDs. Verify every original field and the new references
      # before using the regenerated UUIDs and documents in subsequent full comparisons.
      check "$c: the legacy content matches the dump" "$(content_hash bi_app pre-0010)" "$H_LEGACY"
      check "$c: every dashboard has its version 1 snapshot of its document, published and with no publisher" \
        "$(psql_q -c "select count(*) = (select count(*) from public.dashboards) and bool_and(v.number = 1 and v.document = d.document and v.published_at is not null and v.published_by_name is null) from public.dashboards d join public.dashboard_versions v on v.dashboard_id = d.id") $(psql_q -c "select count(*) from public.dashboard_versions where number <> 1")" "t 0"
      check "$c: every migrated tile names its report in the original order" \
        "$(psql_q -c "select not exists (select from public.dashboards d where
          d.document->'formatVersion' is distinct from '1'::jsonb or
          (select jsonb_agg(w->>'report' order by n) from jsonb_array_elements(d.document->'widgets') with ordinality a(w,n))
          is distinct from (select jsonb_agg(r.uid order by i.position,i.id) from public.dashboard_items i
            join public.reports r on r.id=i.report_id where i.dashboard_id=d.id))")" t
      H0="$(content_hash)"
      [ "$H0" != no-tables ] || refuse "the migrated content of $DB cannot be read." ;;
    *) check "$c: the content hash is the dump's" "$(content_hash)" "$H0" ;;
  esac
  if [ -n "${3:-}" ]; then
    check "$c: the dump's audit rows and those from before the restore differ (each has a made-up row of its own)" \
      "$(yes_if [ "$3" != "$4" ])" yes
    check "$c: audit_log holds exactly the dump's rows (count and hash of the ordered rows)" "$(audit_state)" "$3"
    check "  ... and the set-aside schema's audit_log the rows from before the restore" \
      "$(saved="$(saved_schemas)"; [[ "$saved" =~ ^restore_saved_[0-9]{8}_[0-9]{6}$ ]] && audit_state "$saved")" "$4"
  fi
  check "$c: schema_migrations is the dump's" "$(migrations)" "$M0"
  check "$c: bi_app owns every table and sequence; public is as a new database and cubebi-db-setup leave it" "$(owners_ok)" t
  platform_up "$c: the platform is up (running, healthy)"
  check "$c: cubebi-migrate ran again and exited 0" "$(state "$prefix-migrate")" "exited 0"
  saved="$(saved_schemas)"
  check "$c: one set-aside schema holds the content from before the restore" \
    "$([[ "$saved" =~ ^restore_saved_[0-9]{8}_[0-9]{6}$ ]] && saved_hash "$saved")" "$hs"
  run_block counts
  check "$c: the counts block exits 0 and lists public and the set-aside schema, each with four counts" \
    "$RC $(printf '%s\n' "$OUT" | grep -cE '^ (public|restore_saved_[0-9_]+) +(\| +[0-9]+ +){3}\| [0-9]+ *$')" "0 2"
  run_block drop-saved
  check "$c: the drop block exits 0" "$RC" 0
  expect_unchanged "$c, after the drop"
}

# ---- Cases ------------------------------------------------------------------------------------------------------
if want success; then
  echo "Case success: back up, change the content, back up, restore the first dump, drop the set-aside schema"
  add_test_audit success-dump; backup; D0="$NEW_DUMP"; AD="$(audit_state)"
  check "the backups folder is readable by its owner only (700), the files too (600)" \
    "$(stat -c %a "$ROOT/backups") $(stat -c %a "$ROOT/$NEW_DUMP" "$ROOT/$NEW_KC_DUMP" | sort -u | paste -sd' ' -)" "700 600"
  # A backup never overwrites a file, as when the block runs twice in the same second: files under every name the next
  # minute could give are there already, for the bi_app dump, then for the keycloak dump, then for the env copy.
  for kind in bi_app keycloak env; do
    now_s="$(date -u +%s)"; made=()
    for ((t = now_s - 1; t <= now_s + 60; t++)); do
      case "$kind" in env) f="$ROOT/backups/env-$(date -u -d "@$t" +%Y%m%dT%H%M%SZ)-$SHORT" ;;
        *) f="$ROOT/backups/$kind-$(date -u -d "@$t" +%Y%m%dT%H%M%SZ)-$SHORT.dump" ;; esac
      if [ ! -e "$f" ]; then printf 'placeholder\n' >"$f"; made+=("$f"); fi
    done
    run_block backup
    check "a backup whose $kind file name exists already stops with an error" "$(yes_if [ "$RC" -ne 0 ])" yes
    check "  ... and the existing file is unchanged" "$(cat "${made[@]}" | sort -u)" placeholder
    rm -f -- "${made[@]}"
  done
  add_test_report success; H1="$(content_hash)"
  check "the content differs from the first dump's before the restore" "$(yes_if [ "$H1" != "$H0" ])" yes
  add_test_audit success-before
  backup                                                     # step 1 of the procedure
  AB="$(audit_state)"
  run_block restore DUMP="$D0"
  restore_ok success "$H1" "$AD" "$AB"
fi

if want second; then
  echo "Case second: a second backup-and-restore cycle after the first"
  add_test_audit second-dump; backup; D2="$NEW_DUMP"; AD="$(audit_state)"
  add_test_report second; H2="$(content_hash)"
  add_test_audit second-before; backup; AB="$(audit_state)"
  run_block restore DUMP="$D2"
  restore_ok second "$H2" "$AD" "$AB"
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
# scratch_db <dump> <sql> [no-audit-rows]: the scratch database with the dump restored as the restore block does, then the
# SQL run in it as cubebi_admin. With no-audit-rows, pg_restore gets the dump's own table of contents without the line of
# audit_log's data (through the environment and a pipe: no file in the container). drop_scratch removes it.
scratch_db() {
  local toc
  docker exec "$DB" psql -X -q -v ON_ERROR_STOP=1 -U cubebi_admin -d postgres -c "CREATE DATABASE $SCRATCH_DB OWNER bi_app" >/dev/null
  if [ "${3:-}" = no-audit-rows ]; then
    toc="$(docker exec -i "$DB" pg_restore --list <"$1" | grep -vE ' TABLE DATA public audit_log ')"
    TOC="$toc" docker exec -i -e TOC "$DB" bash -c 'pg_restore -U bi_app -d "$1" --no-owner --no-privileges --single-transaction \
      -L <(printf "%s\n" "$TOC")' bash "$SCRATCH_DB" <"$1"
  else
    docker exec -i "$DB" pg_restore -U bi_app -d "$SCRATCH_DB" --no-owner --no-privileges --single-transaction <"$1"
  fi
  docker exec "$DB" psql -X -q -v ON_ERROR_STOP=1 -U cubebi_admin -d "$SCRATCH_DB" -c "$2" >/dev/null
}
# Undo 0040 through 0010 only in the scratch database used to manufacture older dumps.
UNDO_0010="DROP TABLE public.report_deliveries, public.model_drafts;
  DROP FUNCTION public.remove_delivery_schedule();
  CREATE TABLE public.query_log_flat (LIKE public.query_log INCLUDING DEFAULTS INCLUDING CONSTRAINTS);
  INSERT INTO public.query_log_flat SELECT * FROM public.query_log;
  ALTER TABLE public.query_log_flat OWNER TO bi_app;
  ALTER SEQUENCE public.query_log_id_seq OWNED BY public.query_log_flat.id;
  DROP TABLE public.query_log;
  ALTER TABLE public.query_log_flat RENAME TO query_log;
  ALTER TABLE public.query_log ADD PRIMARY KEY (id);
  CREATE INDEX query_log_at_idx ON public.query_log (at DESC);
  CREATE INDEX query_log_status_idx ON public.query_log (status, at DESC);
  DROP TABLE public.model_limits, public.model_calls, public.chat_feedback, public.chat_messages, public.chat_threads; DROP TABLE public.report_alerts; DROP FUNCTION public.remove_alert_schedule(); ALTER TABLE public.folders DROP COLUMN workbook_tabs; ALTER TABLE public.query_log DROP COLUMN queue_wait_ms, DROP COLUMN cache_hit; DROP TABLE public.notices, public.job_runs, public.schedules; DROP TRIGGER dashboard_initial_version ON public.dashboards; DROP TRIGGER dashboard_version ON public.dashboards; DROP FUNCTION public.dashboard_version(); DROP TABLE public.dashboard_versions; ALTER TABLE public.dashboards DROP COLUMN draft, DROP COLUMN revision, DROP COLUMN published_version; ALTER TABLE public.dashboards DROP COLUMN slug; DROP TABLE public.dashboard_presets; DROP TRIGGER dashboard_add_tile ON public.dashboard_items;
  DROP TRIGGER dashboard_metadata ON public.dashboards;
  DROP FUNCTION public.dashboard_add_tile(), public.dashboard_metadata(), public.append_dashboard_tile(jsonb, int, uuid, int);
  ALTER TABLE public.dashboards DROP COLUMN document;
  ALTER TABLE public.reports DROP COLUMN uid;"
# The SQL that gives a scratch database the shape it had before migration 0009 (plan 1.6 package 3): no grants, dashboards without an
# owner, and the audit log without the index of sign-ins. It goes before UNDO_0008. A restore of it compares equal only when 0009
# gives everyone full access to all that is in no folder, as the seed and this test do.
UNDO_0009="DROP TABLE public.content_grants; ALTER TABLE public.dashboards DROP COLUMN owner_sub; DROP INDEX public.audit_log_sign_in_name_idx;"
# The SQL that gives a scratch database the shape it had before migration 0008 (plan 1.6 package 2): no folders, and nothing
# in one. It goes before UNDO_0007. The audit checks are each case's own.
UNDO_0008="ALTER TABLE public.reports DROP COLUMN folder_id; ALTER TABLE public.dashboards DROP COLUMN folder_id; DROP TABLE public.folders;"
# The SQL that gives a scratch database the shape it had before migration 0007 (plan 1.6 package 1): the table charts and
# dashboard_items.chart_id, without the columns 0007 added. The content hashes compare only while those columns hold 0007's
# defaults (the seed's reports do). The version rows and the audit log are each case's own.
UNDO_0007="ALTER TABLE public.dashboard_items RENAME CONSTRAINT dashboard_items_report_id_fkey TO dashboard_items_chart_id_fkey;
  ALTER TABLE public.dashboard_items RENAME COLUMN report_id TO chart_id;
  ALTER TABLE public.reports DROP COLUMN query_kind, DROP COLUMN owner_sub, DROP COLUMN version;
  ALTER TABLE public.reports RENAME CONSTRAINT reports_pkey TO charts_pkey;
  ALTER SEQUENCE public.reports_id_seq RENAME TO charts_id_seq;
  ALTER TABLE public.reports RENAME TO charts;"
drop_scratch() { docker exec "$DB" psql -X -q -U cubebi_admin -d postgres -c "DROP DATABASE $SCRATCH_DB" >/dev/null; }
has() { case "$OUT" in *"$1"*) echo yes ;; *) echo no ;; esac; }

if want wrong-dump; then
  echo "Case wrong-dump: the restore block given a keycloak dump, then a dump of another database (G1 review of package 3, S2)"
  PS="$(docker inspect -f '{{.State.StartedAt}}' "$prefix-platform" 2>/dev/null)"
  backup
  run_block restore DUMP="$NEW_KC_DUMP"
  check "wrong-dump: a keycloak dump is refused, naming it and the restore-keycloak block" \
    "$(yes_if [ "$RC" -ne 0 ]) $(has "is a keycloak dump (it holds Keycloak's table migration_model)")" "yes yes"
  expect_unchanged "wrong-dump, the keycloak dump"
  docker exec "$DB" pg_dump -U cubebi_admin -Fc warehouse >"$WORK/warehouse.dump"
  run_block restore DUMP="$WORK/warehouse.dump"
  check "wrong-dump: a dump of another database (warehouse) is refused, naming the app's tables" \
    "$(yes_if [ "$RC" -ne 0 ]) $(has "does not hold the app's tables reports (or charts), dashboards and dashboard_items in schema public (other)")" "yes yes"
  expect_unchanged "wrong-dump, the warehouse dump"
  check "wrong-dump: the platform was never stopped (its start time is unchanged)" \
    "$(docker inspect -f '{{.State.StartedAt}}' "$prefix-platform" 2>/dev/null) $(state "$prefix-platform")" "$PS running 0 healthy"
fi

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
  check "damaged, after put-back: public is the original schema, as a new database and cubebi-db-setup leave it" "$(owners_ok)" t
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
  add_test_audit undo-dump; backup; D="$NEW_DUMP"; AD="$(audit_state)"; undo_counts="$(counts_now)"
  undo_more="$(awk '{ print $1 + 1, $2, $3, $4 + 2 }' <<<"$undo_counts")"   # one report and two folders more
  add_test_report undo; HU1="$(content_hash)"
  inner="$(add_test_folders undo)"; HU2="$(content_hash)"
  psql_q -c "update public.reports set folder_id = $inner where name = 'apitest-restore-undo'" >/dev/null
  HU="$(content_hash)"
  check "undo: the content hash changes with the test's report, with two nested folders, and with the report filed in the inner one" \
    "$(printf '%s\n' "$H0" "$HU1" "$HU2" "$HU" | grep -E '^[0-9a-f]{64}$' | sort -u | grep -c .)" 4
  add_test_session undo
  add_test_audit undo-before; backup; AB="$(audit_state)"
  scratch_db "$ROOT/$NEW_DUMP" "select 1"
  check "undo: a backup taken now restores the nested folders and the filed report too (the content hash of a scratch database)" \
    "$(content_hash "$SCRATCH_DB")" "$HU"
  drop_scratch
  run_block restore DUMP="$D"
  check "undo: the dump's audit rows and those from before the restore differ (each has a made-up row of its own)" \
    "$(yes_if [ "$AD" != "$AB" ])" yes
  check "undo: audit_log holds exactly the dump's rows (count and hash)" "$(audit_state)" "$AD"
  check "undo: the restore block exits 0, with the dump's content and the content from before set aside" \
    "$RC $(content_hash) $(saved="$(saved_schemas)"; [ -n "$saved" ] && saved_hash "$saved")" "0 $H0 $HU"
  platform_up "undo: the platform is up after the restore"
  run_block counts
  check "undo: the counts block prints the counts of public and of the set-aside schema (one report and two folders more)" \
    "$(printf '%s\n' "$OUT" | sed -nE 's/^ (public|restore_saved_[0-9_]+) +\| +([0-9]+) \| +([0-9]+) \| +([0-9]+) \| ([0-9]+) *$/\1 \2 \3 \4 \5/p' | paste -sd'|' -)" \
    "public $undo_counts|$(saved_schemas) $undo_more"
  run_block put-back
  check "undo: the put-back block exits 0" "$RC" 0
  check "  ... having printed what it was about to drop (public, with its counts) and what it put back (one report and two folders more)" \
    "$(printf '%s\n' "$OUT" | sed -nE 's/^(About to drop schema public|and put back schema restore_saved_[0-9_]+), which holds ([0-9]+) report\(s\), ([0-9]+) dashboard\(s\), ([0-9]+) tile\(s\) and ([0-9]+) folder\(s\)\.$/\2 \3 \4 \5/p' | paste -sd'|' -)" \
    "$undo_counts|$undo_more"
  check "undo, after put-back: the content is the one from before the restore, the folders and the report's place included" \
    "$(content_hash) $(psql_q -c "select count(*) from public.reports where name = 'apitest-restore-undo' and folder_id = $inner")" "$HU 1"
  check "undo, after put-back: audit_log holds exactly the rows from before the restore (count and hash)" "$(audit_state)" "$AB"
  check "undo, after put-back: the session row from before the restore did not come back (sessions is empty)" \
    "$(sessions_rows)" 0
  check "undo, after put-back: schema_migrations is as at the start, no set-aside schema" "$(migrations) $(saved_schemas)" "$M0 "
  check "undo, after put-back: public is as a new database and cubebi-db-setup leave it, its tables owned by bi_app" "$(owners_ok)" t
  platform_up "undo, after put-back: the platform is up"
  delete_test_content
  expect_unchanged "undo, after the test's report and folders are deleted"
fi

if want older; then
  echo "Case older: a dump with no schema_migrations (taken before versioned migrations)"
  backup
  # As such a dump is: no schema_migrations, none of the tables later migrations made, and reports still named charts.
  scratch_db "$ROOT/$NEW_DUMP" "$UNDO_0010 $UNDO_0009 $UNDO_0008 $UNDO_0007 DROP TABLE public.schema_migrations; DROP TABLE public.sessions; DROP TABLE public.signed_out_everywhere; DROP TABLE public.audit_log; DROP FUNCTION public.audit_log_append_only()"
  docker exec "$DB" pg_dump -U cubebi_admin -Fc "$SCRATCH_DB" >"$WORK/older.dump"
  drop_scratch
  check "older: the dump has no schema_migrations" \
    "$(docker exec -i "$DB" pg_restore --list <"$WORK/older.dump" | grep -c 'schema_migrations' || true)" 0
  add_test_report older; HO="$(content_hash)"
  backup
  since="$(date -u +%Y-%m-%dT%H:%M:%S.%NZ)"
  run_block restore DUMP="$WORK/older.dump"
  check "older: the runner found no version in the restored tables, and applied and recorded the baseline" \
    "$(docker logs --since "$since" "$prefix-migrate" 2>&1 | grep -cE 'bi_app is at version \(none\); applying 0001_baseline\.sql|applied 0001_baseline\.sql' || true)" 2
  restore_ok older "$HO"
fi

if want sessions; then
  echo "Case sessions: no backup holds a session row, and no restore brings one back (plan 1.3 package 1)"
  add_test_session one; add_test_session two
  check "sessions: two made-up session rows exist before the backup" "$(sessions_rows)" 2
  backup; DS="$NEW_DUMP"
  check "sessions: the backup's bi_app dump has the table sessions, and no data for it" \
    "$(docker exec -i "$DB" pg_restore --list <"$ROOT/$DS" | grep -cE ' TABLE public sessions ' || true) $(docker exec -i "$DB" pg_restore --list <"$ROOT/$DS" | grep -cE ' TABLE DATA public sessions ' || true)" "1 0"
  scratch_db "$ROOT/$DS" "select 1"
  check "  ... and restores with no session row" \
    "$(docker exec "$DB" psql -X -At -U cubebi_admin -d "$SCRATCH_DB" -c "select count(*) from public.sessions")" 0
  drop_scratch
  check "  ... and the backup left the rows in bi_app alone" "$(sessions_rows)" 2
  # A dump taken another way (not the backup block), which holds the rows; and a made-up audit row of this case's own,
  # so the dump's audit rows are not those an earlier case left (older empties the table).
  add_test_audit sessions-dump
  docker exec "$DB" pg_dump -U bi_app -Fc --exclude-schema='restore_saved_*' --exclude-schema=cubebi_jobs bi_app >"$WORK/with-sessions.dump"
  AD="$(audit_state)"
  scratch_db "$WORK/with-sessions.dump" "select 1"
  check "sessions: a dump taken another way holds the two rows" \
    "$(docker exec "$DB" psql -X -At -U cubebi_admin -d "$SCRATCH_DB" -c "select count(*) from public.sessions where user_sub like 'apitest-restore-%' and expires_at > now()")" 2
  drop_scratch
  add_test_audit sessions-before; backup; AB="$(audit_state)"
  run_block restore DUMP="$WORK/with-sessions.dump"
  check "sessions: after the restore of that dump, sessions is empty (its rows would not expire for an hour)" \
    "$RC $(sessions_rows)" "0 0"
  check "  ... the block said so" "$(has "No session was restored: everyone signs in again.")" yes
  check "  ... and the set-aside schema still holds the rows from before the restore" "$(sessions_rows "$(saved_schemas)")" 2
  restore_ok sessions "$H0" "$AD" "$AB"
  check "sessions: after the drop no test session row is left anywhere" \
    "$(sessions_rows) $(psql_q -c "select count(*) from pg_namespace where nspname like 'restore\\_saved\\_%'")" "0 0"
fi

if want pre-sessions; then
  echo "Case pre-sessions: a dump from before migration 0002 (neither later session table, no audit log)"
  backup
  scratch_db "$ROOT/$NEW_DUMP" "$UNDO_0010 $UNDO_0009 $UNDO_0008 $UNDO_0007 DROP TABLE public.sessions; DROP TABLE public.signed_out_everywhere; DROP TABLE public.audit_log; DROP FUNCTION public.audit_log_append_only(); DELETE FROM public.schema_migrations WHERE version IN ('0002', '0003', '0004', '0005', '0006', '0007', '0008', '0009', '0010', '0011', '0012', '0013', '0014', '0015', '0016', '0017', '0018', '0019', '0020', '0021', '0022', '0023', '0024', '0025', '0026', '0027', '0028', '0029', '0030', '0031', '0032', '0033', '0034', '0035', '0036', '0037', '0038', '0039', '0040')"
  docker exec "$DB" pg_dump -U cubebi_admin -Fc "$SCRATCH_DB" >"$WORK/pre-sessions.dump"
  drop_scratch
  check "pre-sessions: the dump has no sessions, signed_out_everywhere or audit_log table, and no audit_log_append_only function" \
    "$(docker exec -i "$DB" pg_restore --list <"$WORK/pre-sessions.dump" | grep -cE ' (sessions|signed_out_everywhere|audit_log|audit_log_append_only)' || true)" 0
  add_test_report pre-sessions; HP="$(content_hash)"
  backup
  since="$(date -u +%Y-%m-%dT%H:%M:%S.%NZ)"
  run_block restore DUMP="$WORK/pre-sessions.dump"
  check "pre-sessions: the runner found the dump at 0001, and applied and recorded 0002 to 0040" \
    "$(docker logs --since "$since" "$prefix-migrate" 2>&1 | grep -cE 'bi_app is at version 0001; applying 0002_sessions\.sql, 0003_sign_out_everywhere\.sql, 0004_audit_log\.sql, 0005_session_issuer\.sql, 0006_view_as\.sql, 0007_reports\.sql, 0008_folders\.sql, 0009_content_permissions\.sql, 0010_dashboard_documents\.sql, 0011_dashboard_presets\.sql, 0012_dashboard_slugs\.sql, 0013_dashboard_versions\.sql, 0014_download_audit\.sql, 0015_job_queue\.sql, 0016_job_runs\.sql, 0017_notices\.sql, 0018_query_metrics\.sql, 0019_job_notices\.sql, 0020_report_alerts\.sql, 0021_workbooks\.sql, 0022_alert_checks\.sql, 0023_ai_check\.sql, 0024_chat_threads\.sql, 0025_model_calls\.sql, 0026_spend\.sql, 0027_chat_controls\.sql, 0028_chat_feedback\.sql, 0029_query_history\.sql, 0030_standalone\.sql, 0031_request_ids\.sql, 0032_delivery_provider\.sql, 0033_manual_delivery\.sql, 0034_alert_schedules\.sql, 0035_dashboard_deliveries\.sql, 0036_report_answers\.sql, 0037_prompt_conditions\.sql, 0038_inbox_reminder\.sql|applied 0002_sessions\.sql|applied 0003_sign_out_everywhere\.sql|applied 0004_audit_log\.sql|applied 0005_session_issuer\.sql|applied 0006_view_as\.sql|applied 0007_reports\.sql|applied 0008_folders\.sql|applied 0009_content_permissions\.sql|applied 0010_dashboard_documents\.sql|applied 0011_dashboard_presets\.sql|applied 0012_dashboard_slugs\.sql|applied 0013_dashboard_versions\.sql|applied 0014_download_audit\.sql|applied 0015_job_queue\.sql|applied 0016_job_runs\.sql|applied 0017_notices\.sql|applied 0018_query_metrics\.sql|applied 0019_job_notices\.sql|applied 0020_report_alerts\.sql|applied 0021_workbooks\.sql|applied 0022_alert_checks\.sql|applied 0023_ai_check\.sql|applied 0024_chat_threads\.sql|applied 0025_model_calls\.sql|applied 0026_spend\.sql|applied 0027_chat_controls\.sql|applied 0028_chat_feedback\.sql|applied 0029_query_history\.sql|applied 0030_standalone\.sql|applied 0031_request_ids\.sql|applied 0032_delivery_provider\.sql|applied 0033_manual_delivery\.sql|applied 0034_alert_schedules\.sql|applied 0035_dashboard_deliveries\.sql|applied 0036_report_answers\.sql|applied 0037_prompt_conditions\.sql|applied 0038_inbox_reminder\.sql|applied 0039_chat_schedule\.sql|applied 0040_dashboard_summary\.sql' || true)" 40
  check "pre-sessions: the three later tables are there, empty and owned by bi_app" \
    "$(sessions_rows) $(psql_q -c "select string_agg(pg_get_userbyid(relowner), ',' order by relname) from pg_class where oid in (to_regclass('public.sessions'), to_regclass('public.signed_out_everywhere'), to_regclass('public.audit_log'))") $(psql_q -c "select count(*) from public.signed_out_everywhere") $(psql_q -c "select count(*) from public.audit_log")" "0 bi_app,bi_app,bi_app 0 0"
  check "pre-sessions: audit_log's trigger is there and enabled" \
    "$(psql_q -c "select tgenabled from pg_trigger where tgrelid = to_regclass('public.audit_log') and tgname = 'audit_log_append_only'")" O
  restore_ok pre-sessions "$HP"
fi

if want pre-reports; then
  echo "Case pre-reports: a dump from just before migration 0007 (the table charts; plan 1.6 package 1)"
  backup
  # The audit rows are left out and rows as 0006 knew them are written instead: an earlier test may have left records
  # (report.create, folder.create, …) that the checks of 0006 and 0007 refuse, and such rows can never be removed. The
  # backup itself stays whole; the records of today are the other cases' to prove.
  # The oldest report is made private first: its grant to everyone goes, and one person gets one.
  private="$(psql_q -c "select min(id) from public.reports where folder_id is null")"
  check "pre-reports: a report of the backup is open to everyone, and is made private in the fixture before it goes back to 0006" \
    "$(psql_q -c "select string_agg(principal_type || ' ' || level, ',') from public.content_grants where report_id = ${private:-0}")" "everyone full"
  scratch_db "$ROOT/$NEW_DUMP" "DELETE FROM public.content_grants WHERE report_id = ${private:-0};
    INSERT INTO public.content_grants (report_id, principal_type, principal, level) VALUES (${private:-0}, 'user', 'apitest-restore-private', 'full');
    $UNDO_0010 $UNDO_0009 $UNDO_0008 $UNDO_0007
    ALTER TABLE public.audit_log DROP CONSTRAINT audit_log_action_check, DROP CONSTRAINT audit_log_object_type_check;
    ALTER TABLE public.audit_log ADD CONSTRAINT audit_log_action_check CHECK (action IN (
      'sign-in', 'sign-in-failed', 'sign-out', 'sign-out-everywhere', 'session-ended', 'chart.create', 'chart.update',
      'chart.delete', 'dashboard.create', 'dashboard.update', 'dashboard.delete', 'dashboard.item.add',
      'dashboard.item.update', 'dashboard.item.remove', 'dashboard.order', 'refused', 'view-as.start', 'view-as.stop')),
      ADD CONSTRAINT audit_log_object_type_check CHECK (object_type IN ('chart', 'dashboard', 'dashboard_item', 'route'));
    INSERT INTO public.audit_log (actor_sub, actor_name, action, outcome, object_type, object_id) VALUES
      ('apitest-restore-pre-reports-dump', 'apitest-restore-pre-reports-dump', 'sign-in', 'ok', NULL, NULL),
      ('apitest-restore-pre-reports-dump', 'apitest-restore-pre-reports-dump', 'chart.create', 'ok', 'chart', 'made-up'),
      ('apitest-restore-pre-reports-dump', 'apitest-restore-pre-reports-dump', 'view-as.start', 'ok', NULL, NULL);
    DELETE FROM public.schema_migrations WHERE version IN ('0007', '0008', '0009', '0010', '0011', '0012', '0013', '0014', '0015', '0016', '0017', '0018', '0019', '0020', '0021', '0022', '0023', '0024', '0025', '0026', '0027', '0028', '0029', '0030', '0031', '0032', '0033', '0034', '0035', '0036', '0037', '0038', '0039', '0040')" no-audit-rows
  AD="$(audit_state public "$SCRATCH_DB")"
  check "pre-reports: the fixture holds the three made-up audit rows of before 0007 and no other" "${AD%% *}" 3
  docker exec "$DB" pg_dump -U cubebi_admin -Fc "$SCRATCH_DB" >"$WORK/pre-reports.dump"
  check "pre-reports: the dump lists the table charts, no table reports, no table folders and no table content_grants" \
    "$(docker exec -i "$DB" pg_restore --list <"$WORK/pre-reports.dump" | grep -cE ' TABLE public charts ' || true) $(docker exec -i "$DB" pg_restore --list <"$WORK/pre-reports.dump" | grep -cE ' TABLE public (reports|folders|content_grants) ' || true)" "1 0"
  # What the look-ups say of such a public (as after a restore whose migrations were refused): the two blocks as written,
  # pointed at the scratch database, which gets an empty set-aside schema for drop-saved to drop.
  want_counts="$(psql_q -F ' ' -c "select (select count(*) from public.reports), (select count(*) from public.dashboards), (select count(*) from public.dashboard_items)")"
  docker exec "$DB" psql -X -q -v ON_ERROR_STOP=1 -U cubebi_admin -d "$SCRATCH_DB" -c "CREATE SCHEMA restore_saved_20000101_000000 AUTHORIZATION bi_app" >/dev/null
  for b in counts drop-saved; do BLOCK[scratch-$b]="${BLOCK[$b]//-d bi_app/-d $SCRATCH_DB}"; done
  run_block scratch-counts
  check "pre-reports: the counts block, on a public with the table charts, prints its counts and says that folders came later" \
    "$RC $(printf '%s\n' "$OUT" | sed -n 's/^ public *| *\([0-9]*\) *| *\([0-9]*\) *| *\([0-9]*\) *| \(.*[^ ]\) *$/\1 \2 \3 \4/p')" "0 $want_counts none (before migration 0008)"
  run_block scratch-drop-saved
  check "  ... and the drop block takes that public as holding the app tables, and drops the set-aside schema" \
    "$RC $(has "Dropped schema restore_saved_20000101_000000.")" "0 yes"
  drop_scratch
  add_test_report pre-reports; HR="$(content_hash)"
  add_test_audit pre-reports-before; backup; AB="$(audit_state)"
  since="$(date -u +%Y-%m-%dT%H:%M:%S.%NZ)"
  run_block restore DUMP="$WORK/pre-reports.dump"
  check "pre-reports: the runner found the dump at 0006, and applied and recorded 0007 through 0040 alone" \
    "$(docker logs --since "$since" "$prefix-migrate" 2>&1 | grep -cE 'bi_app is at version 0006; applying 0007_reports\.sql, 0008_folders\.sql, 0009_content_permissions\.sql, 0010_dashboard_documents\.sql, 0011_dashboard_presets\.sql, 0012_dashboard_slugs\.sql, 0013_dashboard_versions\.sql, 0014_download_audit\.sql, 0015_job_queue\.sql, 0016_job_runs\.sql, 0017_notices\.sql, 0018_query_metrics\.sql, 0019_job_notices\.sql, 0020_report_alerts\.sql, 0021_workbooks\.sql, 0022_alert_checks\.sql, 0023_ai_check\.sql, 0024_chat_threads\.sql, 0025_model_calls\.sql, 0026_spend\.sql, 0027_chat_controls\.sql, 0028_chat_feedback\.sql, 0029_query_history\.sql, 0030_standalone\.sql, 0031_request_ids\.sql, 0032_delivery_provider\.sql, 0033_manual_delivery\.sql, 0034_alert_schedules\.sql, 0035_dashboard_deliveries\.sql, 0036_report_answers\.sql, 0037_prompt_conditions\.sql, 0038_inbox_reminder\.sql\.|applied 0007_reports\.sql|applied 0008_folders\.sql|applied 0009_content_permissions\.sql|applied 0010_dashboard_documents\.sql|applied 0011_dashboard_presets\.sql|applied 0012_dashboard_slugs\.sql|applied 0013_dashboard_versions\.sql|applied 0014_download_audit\.sql|applied 0015_job_queue\.sql|applied 0016_job_runs\.sql|applied 0017_notices\.sql|applied 0018_query_metrics\.sql|applied 0019_job_notices\.sql|applied 0020_report_alerts\.sql|applied 0021_workbooks\.sql|applied 0022_alert_checks\.sql|applied 0023_ai_check\.sql|applied 0024_chat_threads\.sql|applied 0025_model_calls\.sql|applied 0026_spend\.sql|applied 0027_chat_controls\.sql|applied 0028_chat_feedback\.sql|applied 0029_query_history\.sql|applied 0030_standalone\.sql|applied 0031_request_ids\.sql|applied 0032_delivery_provider\.sql|applied 0033_manual_delivery\.sql|applied 0034_alert_schedules\.sql|applied 0035_dashboard_deliveries\.sql|applied 0036_report_answers\.sql|applied 0037_prompt_conditions\.sql|applied 0038_inbox_reminder\.sql|applied 0039_chat_schedule\.sql|applied 0040_dashboard_summary\.sql' || true) $(docker logs --since "$since" "$prefix-migrate" 2>&1 | grep -cE 'applied 000[1-6]_' || true)" "35 0"
  check "pre-reports: the table is reports, and no table charts is left in public" \
    "$(psql_q -c "select to_regclass('public.reports') is not null, to_regclass('public.charts') is null")" "t|t"
  check "pre-reports: everyone has full access to the report that was private when the dump was taken, and nobody else holds a grant" \
    "$(psql_q -c "select string_agg(principal_type || ' ' || level, ',') from public.content_grants where report_id = ${private:-0}") $(psql_q -c "select count(*) from public.content_grants where principal_type <> 'everyone'")" "everyone full 0"
  restore_ok pre-reports "$HR" "$AD" "$AB"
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
  add_test_report two; HT="$(content_hash)"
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
  check "two: the counts block lists public and both set-aside schemas, each with four counts" \
    "$RC $(printf '%s\n' "$OUT" | grep -cE '^ (public|restore_saved_[0-9_]+) +(\| +[0-9]+ +){3}\| [0-9]+ *$')" "0 3"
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
  psql_q -c "delete from public.reports where name = 'apitest-restore-two'" >/dev/null
  expect_unchanged "two, after the test report is deleted"
fi

# ---- The Keycloak database (package 3 of the 1.2 plan) -----------------------------------------------------------
want_kc() { [[ ",$cases," == *,kc-* ]]; }
if want_kc; then
  KC_TESTED=1
  echo "Keycloak: a test user in realm cubebi (made-up values, no password), then the cases"
  kc_add_user base
  check "the test user apitest-restore-kc-base exists in realm cubebi" "$(kc_users)" "apitest-restore-kc-base"
  echo "Keycloak hash at the start: $(kc_hash)"
fi

# kc_restore_ok <case> <Keycloak hash of the dump> <its test users> <hash of the set-aside database> <its users>:
# the checks after a Keycloak restore that succeeded (the drop block is the caller's).
kc_restore_ok() {
  local c="$1" saved
  check "$c: the restore-keycloak block exits 0" "$RC" 0
  check "$c: the Keycloak hash is the dump's" "$(kc_hash)" "$2"
  check "$c: the test users of realm cubebi are the dump's" "$(kc_users)" "$3"
  check "$c: the realms are master and cubebi" "$(kc_realms)" "cubebi master"
  check "$c: keycloak owns the database and every table and sequence; PUBLIC cannot connect" "$(kc_owners_ok)" t
  keycloak_up "$c: Keycloak is up (running, healthy)"
  check "$c: cubebi-db-setup and cubebi-realm ran again and exited 0" \
    "$(state "$prefix-db-setup") / $(state "$prefix-realm")" "exited 0 / exited 0"
  platform_up "$c: the platform is up"
  check "$c: the app's content hash is unchanged" "$(content_hash)" "$H0"
  saved="$(saved_dbs)"
  check "$c: one set-aside Keycloak database holds the realms and users from before the restore" \
    "$([[ "$saved" =~ ^keycloak_saved_[0-9]{8}_[0-9]{6}$ ]] && echo "$(kc_hash "$saved") $(kc_users "$saved")")" "$4 $5"
  KC_SAVED="$saved"
}
kc_drop_ok() {
  run_block drop-saved-keycloak
  check "$1: the drop-saved-keycloak block exits 0" "$RC $(has "Dropped database $KC_SAVED.")" "0 yes"
  check "$1, after the drop: no set-aside Keycloak database" "$(saved_dbs)" ""
}

if want kc-success; then
  echo "Case kc-success: back up, add a user, back up, restore the first keycloak dump (as another install's)"
  KH="$(kc_hash)"; KU="$(kc_users)"
  backup; KD0="$NEW_KC_DUMP"
  check "kc-success: the keycloak dump's table of contents names database keycloak" \
    "$(docker exec -i "$DB" pg_restore --list <"$ROOT/$KD0" | grep -cx ';     dbname: keycloak' || true)" 1
  # The dump as another install would have it: other values for bi-platform's secret and redirect URI and master's
  # frontendUrl (made up); the realm driver must set this install's values again.
  scratch_kc "$ROOT/$KD0" "UPDATE public.client SET secret = 'apitest-made-up-secret-of-another-install-0123456789'
      WHERE client_id = 'bi-platform';
    UPDATE public.redirect_uris SET value = 'http://made-up.invalid:1/api/auth/callback'
      WHERE client_id = (SELECT c.id FROM public.client c JOIN public.realm r ON r.id = c.realm_id
        WHERE r.name = 'cubebi' AND c.client_id = 'bi-platform');
    UPDATE public.realm_attribute SET value = 'http://made-up.invalid:1/auth'
      WHERE name = 'frontendUrl' AND realm_id = (SELECT id FROM public.realm WHERE name = 'master')"
  check "  ... changed into another install's dump (its per-install values differ from this install's)" \
    "$(yes_if [ "$(kc_per_install "$SCRATCH_KC")" != "$(kc_per_install)" ])" yes
  docker exec "$DB" pg_dump -U cubebi_admin -Fc "$SCRATCH_KC" >"$WORK/other-install.dump"
  drop_scratch_kc
  kc_add_user success; KH1="$(kc_hash)"; KU1="$(kc_users)"; PI="$(kc_per_install)"
  check "the realm differs from the first dump's before the restore" "$(yes_if [ "$KH1" != "$KH" ])" yes
  backup                                                     # step 1 of the procedure
  run_block restore-keycloak KEYCLOAK_DUMP="$WORK/other-install.dump"
  kc_restore_ok kc-success "$KH" "$KU" "$KH1" "$KU1"
  check "kc-success: the per-install values are this install's again (the realm driver set them on the up)" \
    "$(kc_per_install)" "$PI"
  backup
  check "kc-success: a backup taken now dumps keycloak (the restored realms), not the set-aside database" \
    "$(docker exec -i "$DB" pg_restore --list <"$ROOT/$NEW_KC_DUMP" | grep -cx ';     dbname: keycloak' || true)" 1
  kc_drop_ok kc-success
  expect_kc_unchanged "kc-success, after the drop" "$KH" "$KU"
fi

if want kc-second; then
  echo "Case kc-second: a second backup-and-restore cycle after the first"
  KH="$(kc_hash)"; KU="$(kc_users)"
  backup; KD2="$NEW_KC_DUMP"
  kc_add_user second; KH2="$(kc_hash)"; KU2="$(kc_users)"
  backup
  run_block restore-keycloak KEYCLOAK_DUMP="$KD2"
  kc_restore_ok kc-second "$KH" "$KU" "$KH2" "$KU2"
  kc_drop_ok kc-second
  expect_kc_unchanged "kc-second, after the drop" "$KH" "$KU"
fi

if want kc-unset; then
  echo "Case kc-unset: KEYCLOAK_DUMP is not set"
  KH="$(kc_hash)"; KU="$(kc_users)"; KS="$(kc_started)"
  backup
  run_block restore-keycloak
  check "kc-unset: the restore-keycloak block stops with an error, naming KEYCLOAK_DUMP" \
    "$(yes_if [ "$RC" -ne 0 ]) $(has "set KEYCLOAK_DUMP to the keycloak dump to restore first")" "yes yes"
  expect_kc_unchanged "kc-unset" "$KH" "$KU"
  check "kc-unset: Keycloak was not stopped (its start time is unchanged)" "$(kc_started)" "$KS"
  run_block put-back-keycloak
  check "kc-unset: the put-back-keycloak block exits 0 and finds nothing to put back" \
    "$RC $(has "nothing to put back")" "0 yes"
  expect_kc_unchanged "kc-unset, after put-back" "$KH" "$KU"
  keycloak_up "kc-unset, after put-back: Keycloak is up"
fi

if want kc-unreadable; then
  echo "Case kc-unreadable: a file pg_restore --list cannot read"
  KH="$(kc_hash)"; KU="$(kc_users)"; KS="$(kc_started)"
  printf 'this is not a dump\n' >"$WORK/unreadable-kc.dump"
  run_block restore-keycloak KEYCLOAK_DUMP="$WORK/unreadable-kc.dump"
  check "kc-unreadable: the restore-keycloak block stops with an error" "$(yes_if [ "$RC" -ne 0 ])" yes
  expect_kc_unchanged "kc-unreadable" "$KH" "$KU"
  check "kc-unreadable: Keycloak was not stopped (its start time is unchanged)" "$(kc_started)" "$KS"
fi

if want kc-damaged; then
  echo "Case kc-damaged: the data is cut short; the setup refuses an up beside the set-aside database; put it back"
  KH="$(kc_hash)"; KU="$(kc_users)"
  backup; good_kc="$NEW_KC_DUMP"; make_damaged "$ROOT/$NEW_KC_DUMP" "$WORK/damaged-kc.dump"
  run_block restore-keycloak KEYCLOAK_DUMP="$WORK/damaged-kc.dump"
  check "kc-damaged: the restore-keycloak block stops with an error" "$(yes_if [ "$RC" -ne 0 ])" yes
  first_saved="$(saved_dbs)"
  check "  ... after the realms were set aside, whole" \
    "$([[ "$first_saved" =~ ^keycloak_saved_[0-9]{8}_[0-9]{6}$ ]] && echo "$(kc_hash "$first_saved") $(kc_users "$first_saved")")" "$KH $KU"
  check "  ... and keycloak is empty (no realm table: the restore was one transaction)" "$(kc_realms)" no-realm
  check "  ... and Keycloak is stopped" "$(state "$prefix-keycloak" | cut -d' ' -f1)" exited
  run_block restore-keycloak KEYCLOAK_DUMP="$good_kc"
  check "kc-damaged: the restore run again, with a good dump, stops with an error" "$(yes_if [ "$RC" -ne 0 ])" yes
  check "  ... saying to put the earlier one back if it failed, and to drop it only after signing in" \
    "$(has "If that restore failed, or you have not signed in to the Keycloak it restored, put it back")" yes
  check "  ... and nothing changed" "$(saved_dbs) $(kc_hash "$first_saved") $(kc_realms)" "$first_saved $KH no-realm"
  run_block drop-saved-keycloak
  check "kc-damaged: the drop block refuses while keycloak holds no realm, saying to put it back" \
    "$(yes_if [ "$RC" -ne 0 ]) $(has "holds no realm")" "yes yes"
  check "  ... and deletes nothing" "$(saved_dbs) $(kc_hash "$first_saved") $(kc_realms)" "$first_saved $KH no-realm"
  # Review pass 2 S5: an up while an empty keycloak stands beside the set-aside database. The put-back block of bi_app
  # finds no set-aside schema and only brings the stack up the deploy way.
  run_block put-back
  check "kc-damaged: an up with an empty keycloak beside the set-aside database fails" "$(yes_if [ "$RC" -ne 0 ])" yes
  check "  ... because cubebi-db-setup refused (exit 3), so Keycloak was not started" \
    "$(state "$prefix-db-setup") / $(state "$prefix-keycloak" | cut -d' ' -f1)" "exited 3 / exited"
  check "  ... saying a set-aside database exists and keycloak holds no realm" \
    "$(docker logs --tail 5 "$prefix-db-setup" 2>&1 | grep -c "REFUSED: a set-aside Keycloak database exists ($first_saved) and database keycloak holds no realm" || true)" 1
  check "  ... and nothing changed: no realm was created, the set-aside database is whole" \
    "$(saved_dbs) $(kc_hash "$first_saved") $(kc_realms)" "$first_saved $KH no-realm"
  # The state a stop between the rename and the new database leaves: no keycloak at all. The test drops keycloak only
  # when the set-aside database is the restore block's, holds exactly the realms from before (their hash) and keycloak
  # holds no realm; otherwise it fails the case and goes straight to the put-back (G1 review of package 3, S1).
  if [[ "$first_saved" =~ ^keycloak_saved_[0-9]{8}_[0-9]{6}$ ]] && [ "$(kc_hash "$first_saved")" = "$KH" ] &&
    [ "$(kc_realms)" = no-realm ]; then
    psql_db postgres -q -c "DROP DATABASE keycloak" >/dev/null
    run_block put-back
    check "kc-damaged: an up with no keycloak beside the set-aside database fails at cubebi-db-setup (exit 3)" \
      "$(yes_if [ "$RC" -ne 0 ]) $(state "$prefix-db-setup") $(state "$prefix-keycloak" | cut -d' ' -f1)" "yes exited 3 exited"
    check "  ... and creates no keycloak" "$(psql_db postgres -c "select count(*) from pg_database where datname = 'keycloak'")" 0
  else
    check "kc-damaged: the set-aside database holds the realms from before and keycloak none, so keycloak may be dropped" \
      "not so (set aside: '$first_saved'; keycloak: $(kc_realms)); keycloak was not dropped" "so"
  fi
  run_block put-back-keycloak
  check "kc-damaged: the put-back-keycloak block exits 0" "$RC" 0
  check "  ... having said that keycloak holds no realm and what it puts back" \
    "$(has "About to drop database keycloak, which holds no realm") $(has "and put back database $first_saved, which holds 2 realm(s) (cubebi, master)")" "yes yes"
  expect_kc_unchanged "kc-damaged, after put-back" "$KH" "$KU"
  keycloak_up "kc-damaged, after put-back: Keycloak is up"
  check "kc-damaged, after put-back: keycloak owns the database and every table; PUBLIC cannot connect" "$(kc_owners_ok)" t
  platform_up "kc-damaged, after put-back: the platform is up"
fi

if want kc-undo; then
  echo "Case kc-undo: put-back after a Keycloak restore that completed"
  KH="$(kc_hash)"; KU="$(kc_users)"
  backup; KD="$NEW_KC_DUMP"
  kc_add_user undo; KHU="$(kc_hash)"; KUU="$(kc_users)"
  backup
  run_block restore-keycloak KEYCLOAK_DUMP="$KD"
  check "kc-undo: the restore exits 0, with the dump's realms and the ones from before set aside" \
    "$RC $(kc_hash) $(saved="$(saved_dbs)"; [ -n "$saved" ] && kc_hash "$saved")" "0 $KH $KHU"
  run_block put-back-keycloak
  check "kc-undo: the put-back-keycloak block exits 0" "$RC" 0
  check "  ... having printed what it was about to drop and put back, with the number of realms and users" \
    "$(printf '%s\n' "$OUT" | grep -cE '^(About to drop database keycloak|and put back database keycloak_saved_[0-9_]+), which holds 2 realm\(s\) \(cubebi, master\) and [0-9]+ user\(s\)\.$')" 2
  check "kc-undo, after put-back: the realms are the ones from before the restore" "$(kc_hash) $(kc_users)" "$KHU $KUU"
  check "kc-undo, after put-back: no set-aside Keycloak database" "$(saved_dbs)" ""
  keycloak_up "kc-undo, after put-back: Keycloak is up"
  check "kc-undo, after put-back: the app's content hash is unchanged" "$(content_hash)" "$H0"
  kc_admin delete "users/$(kc_admin get users -r cubebi -q username=apitest-restore-kc-undo -q exact=true --fields id --format csv --noquotes)" -r cubebi >/dev/null
  expect_kc_unchanged "kc-undo, after the test user is deleted" "$KH" "$KU"
fi

if want kc-handmade; then
  echo "Case kc-handmade: put-back-keycloak with a set-aside database that holds no realm while keycloak does (G1 review of package 3, note 2)"
  KH="$(kc_hash)"; KU="$(kc_users)"; KS="$(kc_started)"
  psql_db postgres -q -c "CREATE DATABASE $HANDMADE_KC OWNER keycloak" >/dev/null
  check "a hand-made, empty $HANDMADE_KC exists beside keycloak" "$(saved_dbs) $(kc_realms "$HANDMADE_KC")" "$HANDMADE_KC no-realm"
  run_block put-back-keycloak
  check "kc-handmade: the put-back-keycloak block refuses, saying the set-aside database holds no realm" \
    "$(yes_if [ "$RC" -ne 0 ]) $(has "$HANDMADE_KC holds no realm, while keycloak holds 2 realm(s) (cubebi, master)")" "yes yes"
  check "  ... before Keycloak was stopped (its start time is unchanged), with keycloak and the hand-made database as they were" \
    "$(kc_started) $(kc_hash) $(saved_dbs)" "$KS $KH $HANDMADE_KC"
  psql_db postgres -q -c "DROP DATABASE $HANDMADE_KC" >/dev/null
  expect_kc_unchanged "kc-handmade, after the test's database is dropped" "$KH" "$KU"
  keycloak_up "kc-handmade: Keycloak still runs"
fi

if want kc-newer; then
  echo "Case kc-newer: a dump from a newer Keycloak, and a bi_app dump given as the keycloak dump"
  KH="$(kc_hash)"; KU="$(kc_users)"; KS="$(kc_started)"
  backup
  scratch_kc "$ROOT/$NEW_KC_DUMP" "INSERT INTO public.migration_model (id, version, update_time)
    SELECT 'apitest', '999.1.0', max(update_time) + 1 FROM public.migration_model"
  docker exec "$DB" pg_dump -U cubebi_admin -Fc "$SCRATCH_KC" >"$WORK/newer-kc.dump"
  drop_scratch_kc
  run_block restore-keycloak KEYCLOAK_DUMP="$WORK/newer-kc.dump"
  check "kc-newer: the restore-keycloak block refuses a dump from Keycloak 999.1.0, naming both versions" \
    "$(yes_if [ "$RC" -ne 0 ]) $(has "a newer Keycloak than the one running here") $(has "newer 999.1.0 ")" "yes yes yes"
  expect_kc_unchanged "kc-newer" "$KH" "$KU"
  check "kc-newer: Keycloak was not stopped (its start time is unchanged)" "$(kc_started)" "$KS"
  run_block restore-keycloak KEYCLOAK_DUMP="$NEW_DUMP"
  check "kc-newer: a bi_app dump given as the keycloak dump is refused (no Keycloak version in it)" \
    "$(yes_if [ "$RC" -ne 0 ]) $(has "cannot be read (unknown none ")" "yes yes"
  expect_kc_unchanged "kc-newer, the bi_app dump" "$KH" "$KU"
  check "kc-newer: Keycloak was not stopped (its start time is unchanged)" "$(kc_started)" "$KS"
fi

if want_kc; then
  kc_delete_test_users
  check "no apitest-restore- user is left in realm cubebi" "$(kc_users)" "-"
fi

check "no apitest- report or dashboard is left" "$(leftovers)" 0
echo
echo "test-restore-runbook: $pass check(s) passed, $fail failed."
[ "$fail" -eq 0 ] || exit 1
