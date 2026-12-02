#!/usr/bin/env bash
# Secret check: run before every commit and push.
#
#   ./scripts/check-secrets.sh                      # scan the staged changes (git diff --cached)
#   ./scripts/check-secrets.sh pr-body.md review.md # also scan whole files (pull-request text, review records)
#   ./scripts/check-secrets.sh --self-test          # prove the check on a throwaway repository
#
# Options: --repo <path> (default: this repository), --env-file <path> (default: <repo>/.env).
#
# It looks for two things in the added lines of the staged diff and in every line of the named files:
#   - the values of the secret keys in the env file: names ending in PASSWORD, SECRET, TOKEN or KEY whose
#     values are at least 16 characters long;
#   - common token shapes: a three-part JWT starting eyJ, Anthropic keys (sk-ant-), GitHub tokens (ghp_ and
#     friends, github_pat_), and PEM private-key headers.
# A staged .env file (other than .env.example) is a hit too.
#
# On a hit it prints the file, the line number and the key or pattern name, never the value.
# Exit codes: 0 nothing found, 1 at least one hit, 2 usage or runtime error. Needs: bash, git, python3.
set -euo pipefail

usage() { sed -n '2,18p' "$0" | sed 's/^# \{0,1\}//'; exit 2; }

repo="$(cd "$(dirname "$0")/.." && pwd)"
env_file=""
self_test=0
files=()
while [ $# -gt 0 ]; do
  case "$1" in
    --repo) [ $# -ge 2 ] || usage; repo="$2"; shift 2 ;;
    --env-file) [ $# -ge 2 ] || usage; env_file="$2"; shift 2 ;;
    --self-test) self_test=1; shift ;;
    -h | --help) usage ;;
    --) shift; files+=("$@"); break ;;
    -*) echo "check-secrets: unknown option $1" >&2; usage ;;
    *) files+=("$1"); shift ;;
  esac
done
[ -n "$env_file" ] || env_file="$repo/.env"

# The scanner. Secret values are read from the env file inside this process only; they are never passed on a
# command line, written anywhere or printed.
read -r -d '' SCANNER <<'PY' || true
import os, re, subprocess, sys

repo, env_file, files = sys.argv[1], sys.argv[2], sys.argv[3:]
SUFFIXES = ("PASSWORD", "SECRET", "TOKEN", "KEY")
MIN_LEN = 16
LINE = re.compile(r"^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)=(.*)$")
SHAPES = [
    ("JWT", re.compile(r"eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}")),
    ("Anthropic API key", re.compile(r"sk-ant-[A-Za-z0-9_-]{20,}")),
    ("GitHub token", re.compile(r"\bgh[pousr]_[A-Za-z0-9]{30,}")),
    ("GitHub fine-grained token", re.compile(r"\bgithub_pat_[A-Za-z0-9_]{20,}")),
    ("PEM private key", re.compile(r"-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY-----")),
]

secrets = []  # (key name, value)
if os.path.isfile(env_file):
    with open(env_file, encoding="utf-8", errors="replace") as fh:
        for raw in fh:
            m = LINE.match(raw.rstrip("\r\n"))
            if not m or not m.group(1).upper().endswith(SUFFIXES):
                continue
            value = m.group(2).strip()
            if len(value) >= 2 and value[0] == value[-1] and value[0] in "'\"":
                value = value[1:-1]
            if len(value) >= MIN_LEN:
                secrets.append((m.group(1), value))
    print(f"check-secrets: {len(secrets)} secret values loaded from the env file (key names only are shown)")
else:
    print("check-secrets: no env file found; checking token shapes only")

hits = []
def scan(path, lineno, text):
    for name, value in secrets:
        if value in text:
            hits.append((path, lineno, f"value of {name}"))
    for name, rx in SHAPES:
        if rx.search(text):
            hits.append((path, lineno, name))

scanned = 0
# The staged changes are always scanned.
git = ["git", "-C", repo]
names = subprocess.run(git + ["diff", "--cached", "--name-only", "--diff-filter=ACMR", "-z"],
                       check=True, capture_output=True).stdout.decode("utf-8", "replace").split("\0")
for n in filter(None, names):
    base = os.path.basename(n)
    if base == ".env" or (base.startswith(".env.") and base != ".env.example"):
        hits.append((n, 0, "env file is staged"))
diff = subprocess.run(git + ["diff", "--cached", "--no-color", "--no-ext-diff", "--no-textconv", "--text", "-U0"],
                      check=True, capture_output=True).stdout.decode("utf-8", "replace")
path, lineno, in_header = None, 0, False
for line in diff.split("\n"):
    if line.startswith("diff --git "):
        path, in_header = None, True
    elif in_header and line.startswith("+++ "):
        path = line[6:] if line.startswith("+++ b/") else line[4:]
    elif line.startswith("@@"):
        in_header = False
        m = re.match(r"@@ -\S+ \+(\d+)", line)
        lineno = int(m.group(1)) if m else 0
    elif not in_header and line.startswith("+") and path is not None:
        scan(path, lineno, line[1:])
        lineno += 1
        scanned += 1
print(f"check-secrets: scanned {scanned} added lines in the staged changes")
for f in files:
    with open(f, encoding="utf-8", errors="replace") as fh:
        n = 0
        for n, text in enumerate(fh, 1):
            scan(f, n, text)
    print(f"check-secrets: scanned {n} lines in {f}")

for path, lineno, what in hits:
    print(f"HIT  {path}:{lineno}  {what}" if lineno else f"HIT  {path}  {what}")
if hits:
    print(f"check-secrets: {len(hits)} hit(s). Remove the secret before committing or publishing.")
    sys.exit(1)
print("check-secrets: no secrets found")
PY

scan() { python3 -c "$SCANNER" "$@"; }

run_self_test() {
  local rc out value ghp
  tmp="$(mktemp -d "${TMPDIR:-/tmp}/cubebi-secrets-selftest.XXXXXX")"
  trap 'rm -rf "$tmp"' EXIT
  local failures=0
  expect() { # expect <description> <wanted exit> <actual exit>
    if [ "$2" = "$3" ]; then printf '  PASS  %s (exit %s)\n' "$1" "$3"
    else printf '  FAIL  %s (wanted exit %s, got %s)\n' "$1" "$2" "$3"; failures=$((failures + 1)); fi
  }
  g() { GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1 git -C "$tmp/repo" "$@"; }

  # A fake secret, generated now so that this script never contains one.
  value="$(python3 -c 'import secrets; print(secrets.token_urlsafe(24))')"
  ghp="ghp_$(python3 -c 'import secrets, string; print("".join(secrets.choice(string.ascii_letters + string.digits) for _ in range(36)))')"
  printf 'FAKE_API_TOKEN=%s\nSHORT_PASSWORD=abc123\nPUBLIC_BASE_URL=http://127.0.0.1:18450/some/long/path\n' \
    "$value" >"$tmp/fake.env"

  mkdir "$tmp/repo"
  g init -q -b main
  printf 'hello\n' >"$tmp/repo/readme.txt"
  g add readme.txt
  g -c user.name=self-test -c user.email=self-test@example.invalid commit -q -m init
  local st=("$0" --repo "$tmp/repo" --env-file "$tmp/fake.env")

  echo "Case 1: clean staged change"
  printf 'line one\nshort password abc123 and http://127.0.0.1:18450/some/long/path are not secrets\n' \
    >"$tmp/repo/clean.txt"
  g add clean.txt
  if out="$("${st[@]}")"; then rc=0; else rc=$?; fi
  printf '%s\n' "$out" | sed 's/^/        /'
  expect "a clean staged file passes; short values and non-secret keys are ignored" 0 "$rc"
  g -c user.name=self-test -c user.email=self-test@example.invalid commit -q -m clean

  echo "Case 2: staged file containing a secret value from the env file"
  printf 'first line\nconfig: url=x token=%s\n' "$value" >"$tmp/repo/leak.txt"
  g add leak.txt
  if out="$("${st[@]}")"; then rc=0; else rc=$?; fi
  printf '%s\n' "$out" | sed 's/^/        /'
  expect "the staged secret value is a hit" 1 "$rc"
  case "$out" in *"HIT  leak.txt:2  value of FAKE_API_TOKEN"*) rc=0 ;; *) rc=1 ;; esac
  expect "the hit names the file, line 2 and the key name" 0 "$rc"
  case "$out" in *"$value"*) rc=1 ;; *) rc=0 ;; esac
  expect "the output does not contain the value" 0 "$rc"
  g rm -q --cached leak.txt && rm "$tmp/repo/leak.txt"

  echo "Case 3: staged file containing a GitHub token shape"
  printf 'GH=%s\n' "$ghp" >"$tmp/repo/shape.txt"
  g add shape.txt
  if out="$("${st[@]}")"; then rc=0; else rc=$?; fi
  printf '%s\n' "$out" | sed 's/^/        /'
  expect "a GitHub token shape is a hit, by pattern name" 1 "$rc"
  case "$out" in *"$ghp"*) rc=1 ;; *) rc=0 ;; esac
  expect "the output does not contain the token" 0 "$rc"
  g rm -q --cached shape.txt && rm "$tmp/repo/shape.txt"

  echo "Case 4: a staged .env file"
  cp "$tmp/fake.env" "$tmp/repo/.env"
  g add -f .env
  if out="$("${st[@]}")"; then rc=0; else rc=$?; fi
  printf '%s\n' "$out" | sed 's/^/        /'
  expect "a staged .env is a hit" 1 "$rc"
  g rm -q --cached .env && rm "$tmp/repo/.env"

  echo "Case 5: an extra file (pull-request text) with a JWT, nothing staged"
  printf 'Review\n\nheader eyJhbGciOiJIUzI1NiJ9.%s.%s\n' "eyJzdWIiOiJzZWxmLXRlc3QifQ" "c2lnbmF0dXJlLW5vdC1yZWFs" \
    >"$tmp/pr-body.md"
  if out="$("${st[@]}" "$tmp/pr-body.md")"; then rc=0; else rc=$?; fi
  printf '%s\n' "$out" | sed 's/^/        /'
  expect "a JWT shape in a named file is a hit" 1 "$rc"
  case "$out" in *"pr-body.md:3  JWT"*) rc=0 ;; *) rc=1 ;; esac
  expect "the hit names line 3 and the pattern" 0 "$rc"

  echo "Case 6: nothing staged, no extra files"
  if out="$("${st[@]}")"; then rc=0; else rc=$?; fi
  printf '%s\n' "$out" | sed 's/^/        /'
  expect "an empty staged diff passes" 0 "$rc"

  if [ "$failures" -eq 0 ]; then echo "Self-test passed."; return 0; fi
  echo "Self-test FAILED: $failures case(s)."; return 1
}

if [ "$self_test" = 1 ]; then
  run_self_test
  exit $?
fi

git -C "$repo" rev-parse --git-dir >/dev/null 2>&1 || { echo "check-secrets: $repo is not a git repository" >&2; exit 2; }
for f in "${files[@]}"; do [ -f "$f" ] || { echo "check-secrets: no such file: $f" >&2; exit 2; }; done
# With extra files, the staged changes are scanned as well.
if scan "$repo" "$env_file" "${files[@]}"; then exit 0; else rc=$?; fi
[ "$rc" = 1 ] && exit 1
echo "check-secrets: the scanner failed (exit $rc)" >&2
exit 2
