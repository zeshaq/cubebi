#!/usr/bin/env bash
# Runs the backup and restore runbook (docs/runbooks/backup-restore.md) against a running stack, block by block,
# exactly as written, and checks what every step leaves behind. The procedure removes and restores the app's saved
# content, so it runs against a throwaway stack only:
#
#   (in a copy's folder) ./scripts/test-restore-runbook.sh          # the rehearsal runs it so, against cubebi-rb-…
#   CUBEBI_TESTS_ALLOW_LIVE=1 ./scripts/test-restore-runbook.sh      # the stack on 18450: CI's own stack, or on the
#                                                                    # owner's word only
#   ./scripts/test-restore-runbook.sh --self-test                    # the allow-list and the block guards, with a
#                                                                    # stub docker; no container is touched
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
#     may only use `docker exec [-i] <prefix>-db`, `docker compose stop platform` and `docker compose up -d --wait`.
#
# The blocks are the fenced sh blocks whose first line is "# runbook-block: <name>" (backup, counts, restore,
# drop-saved, put-back). Each runs as `bash -c <block>` in the folder with a clean environment (HOME, PATH, TMPDIR,
# LANG, Docker's own client variables if set, DUMP when the case names one; for a copy also the five variables that
# point verify.sh at it). Nothing is added to a block: no `set -e`, no wrapper, no function.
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
#   refused     a dump from a newer version (a schema_migrations row no file has): the migrations refuse, `up`
#               fails, the platform is not started; put it back: everything is as before.
# Each case checks the content hash (charts, dashboards, dashboard_items; only the hash is printed) and the rows of
# schema_migrations afterwards. Test content is a chart named apitest-restore-…; it ends in the set-aside schema
# and is dropped with it. The dumps and env copies the blocks write into the folder's backups/ are removed at the
# end (only files that did not exist at the start); a scratch database cubebi_rrtest_future is made for the
# "refused" case and dropped again.
#
# Exit status: 0 every check passed; 1 a check failed (or a set-aside schema is left: run the put-back block);
# 2 refused or unusable. Needs: bash, docker with compose, python3, sha256sum. Takes a few minutes.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd -P)"
SELF="$ROOT/scripts/$(basename "$0")"
RUNBOOK="$ROOT/docs/runbooks/backup-restore.md"
BLOCK_NAMES="backup counts restore drop-saved put-back"
ALL_CASES="success,second,unset,unreadable,damaged,refused"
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

# adapt_blocks <prefix>: reads the JSON of extract_blocks on stdin, applies the one mechanical change for a copy
# (cubebi-<name> -> cubebi-rb-<name>), checks every docker command, and prints the JSON again. Prints the reason
# and returns 1 if a block could reach anything but the chosen stack.
adapt_blocks() {
  python3 -c '
import json, re, sys
prefix = sys.argv[1]
blocks = json.load(sys.stdin)
bad = []
for name, text in blocks.items():
    if prefix == "cubebi-rb":
        text = re.sub(r"\bcubebi-(?!rb-)(?=[a-z])", "cubebi-rb-", text)
    for tok in re.findall(r"cubebi-[a-z0-9-]*", text):
        if not tok.startswith(prefix + "-") or (prefix == "cubebi" and tok.startswith("cubebi-rb")):
            bad.append("%s: the name %s is not a container of the chosen stack" % (name, tok))
    if re.search(r"docker-compose|COMPOSE_|DOCKER_|--project|--file|--context|--host", text):
        bad.append("%s: a Compose or Docker option or variable that could choose another stack" % name)
    for m in re.finditer(r"\bdocker\b(.*)", text):
        rest = m.group(1)
        if re.match(r" exec (-i )?" + re.escape(prefix) + r"-db ", rest):
            continue
        if re.match(r" compose (stop platform|up -d --wait)(\s|$)", rest):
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
  json="$(extract_blocks "$RUNBOOK")" && rc=0 || rc=1; expect "this tree's runbook has the five marked blocks" 0 "$rc"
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
    CUBEBI_ENV_FILE="$ROOT/.env")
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

# run_block <name> [DUMP value]: the block, exactly as written (after the container rename for a copy), in the
# folder with the clean environment. Sets RC and OUT (also printed, indented).
run_block() {
  local name="$1" extra=()
  [ $# -lt 2 ] || extra=(DUMP="$2")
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
  run_block restore "$D0"
  restore_ok success "$H1"
fi

if want second; then
  echo "Case second: a second backup-and-restore cycle after the first"
  backup; D2="$NEW_DUMP"
  add_test_chart second; H2="$(content_hash)"
  backup
  run_block restore "$D2"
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
  run_block restore "$WORK/unreadable.dump"
  check "unreadable: the restore block stops with an error" "$(yes_if [ "$RC" -ne 0 ])" yes
  expect_unchanged "unreadable"
  platform_up "unreadable: the platform still runs"
  run_block put-back
  check "unreadable: the put-back block exits 0" "$RC" 0
  expect_unchanged "unreadable, after put-back"
  platform_up "unreadable, after put-back: the platform is up"
fi

if want damaged; then
  echo "Case damaged: the table of contents reads, the data is cut short"
  backup; src="$ROOT/$NEW_DUMP"
  # The shortest cut at the end of a fresh dump that --list still reads and a restore to a script fails on.
  size="$(stat -c %s "$src")"; cut_ok=""
  for cut in 8 16 32 64 128 256; do
    head -c $((size - cut)) "$src" >"$WORK/damaged.dump"
    if docker exec -i "$DB" pg_restore --list <"$WORK/damaged.dump" >/dev/null 2>&1 &&
      ! docker exec -i "$DB" pg_restore -f /dev/null <"$WORK/damaged.dump" >/dev/null 2>&1; then cut_ok="$cut"; break; fi
  done
  check "a damaged dump was made (its table of contents reads, its data does not)" "$(yes_if [ -n "$cut_ok" ])" yes
  run_block restore "$WORK/damaged.dump"
  check "damaged: the restore block stops with an error" "$(yes_if [ "$RC" -ne 0 ])" yes
  check "  ... after the content was set aside, which still holds it" "$(saved="$(saved_schemas)"; [ -n "$saved" ] && saved_hash "$saved")" "$H0"
  check "  ... and public is empty (the restore was one transaction)" "$(content_hash)" no-tables
  check "  ... and the platform is stopped" "$(state "$prefix-platform" | cut -d' ' -f1)" exited
  run_block put-back
  check "damaged: the put-back block exits 0" "$RC" 0
  expect_unchanged "damaged, after put-back"
  check "damaged, after put-back: public is the original schema, as a new database has it" "$(owners_ok)" t
  platform_up "damaged, after put-back: the platform is up"
fi

if want refused; then
  echo "Case refused: a dump from a newer version; the migrations refuse it"
  backup; src="$ROOT/$NEW_DUMP"
  docker exec "$DB" psql -X -q -v ON_ERROR_STOP=1 -U cubebi_admin -d postgres -c "CREATE DATABASE $SCRATCH_DB OWNER bi_app" >/dev/null
  docker exec -i "$DB" pg_restore -U bi_app -d "$SCRATCH_DB" --no-owner --no-privileges --single-transaction <"$src"
  docker exec "$DB" psql -X -q -v ON_ERROR_STOP=1 -U cubebi_admin -d "$SCRATCH_DB" \
    -c "insert into public.schema_migrations (version, name, checksum) values ('9999', 'from_a_newer_version', repeat('0', 64))"
  docker exec "$DB" pg_dump -U cubebi_admin -Fc "$SCRATCH_DB" >"$WORK/newer.dump"
  docker exec "$DB" psql -X -q -U cubebi_admin -d postgres -c "DROP DATABASE $SCRATCH_DB" >/dev/null
  run_block restore "$WORK/newer.dump"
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

check "no apitest- chart or dashboard is left" "$(leftovers)" 0
echo
echo "test-restore-runbook: $pass check(s) passed, $fail failed."
[ "$fail" -eq 0 ] || exit 1
