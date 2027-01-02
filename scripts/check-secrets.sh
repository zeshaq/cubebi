#!/usr/bin/env bash
# Secret check: run before every commit (default scan) and before every push (--range).
#
#   ./scripts/check-secrets.sh                        # everything the next commit could contain
#   ./scripts/check-secrets.sh pr-body.md review.md   # the same, plus whole files (pull-request text, reports)
#   ./scripts/check-secrets.sh --range origin/main..HEAD   # every commit in the range: added lines and messages
#   ./scripts/check-secrets.sh --self-test            # prove the check on a throwaway repository
#
# Options: --repo <path> (default: this repository), --env-file <path> (default: the main checkout's .env, which is
# <repo>/.env in the main checkout; in a linked worktree, which has none, the .env of the checkout whose .git holds the
# worktree, read and never written: plan 1.1 package 8, step 3),
# --allow-no-env (check token shapes only when the env file is missing or yields no secret value),
# --values-file <path> (additional secret values, one per line.
# Lines shorter than 8 characters are skipped, and a file that cannot be read
# is an error).
#
# What is scanned:
#   default   the added lines of git diff --cached and git diff HEAD (staged and unstaged changes against HEAD),
#             and every untracked file that is not git-ignored, in full.
#   --range   the added lines of every commit in <base>..<head> (each against its first parent) and every
#             commit message. The working tree is not scanned in this mode. A range that selects no commits
#             (base and head swapped, HEAD..HEAD) is an error (exit 2) unless files are named.
#   files     named files are scanned in full in either mode.
# What is looked for:
#   - the values of the keys in the env file, and every line of the --values-file. Every key is secret except the non-secret keys SEED_ANCHOR_DATE
#     and CUBEBI_ALLOWED_HOSTS. Values shorter than 8 characters are skipped (too short to match without false
#     hits). An inline comment (" # ...") after an unquoted value and the quotes around a quoted value are
#     removed first; a quoted value that spans lines is matched line by line (PEM armour lines excepted), and
#     the password inside a URL value (scheme://user:password@host) is matched on its own as well.
#     Skipped key names are printed;
#   - common token shapes: a three-part JWT starting eyJ, Anthropic and OpenAI keys, GitHub tokens (ghp_ and
#     friends, github_pat_), and PEM private-key headers;
#   - an env file (.env, .env.*, other than .env.example) among the changed, untracked or committed paths.
#
# It prints how many secret values were loaded and how much was scanned, and on a hit the file, the line number
# and the key or pattern name, never the value.
# Exit codes: 0 nothing found, 1 at least one hit, 2 usage or runtime error, or no secret value could be loaded
# (missing env file, or no usable value) without --allow-no-env. Needs: bash, git, python3 (always run as python3 -I,
# so nothing in the current folder or the environment is imported).
set -euo pipefail

usage() { sed -n '2,39p' "$0" | sed 's/^# \{0,1\}//'; exit 2; }

repo="$(cd "$(dirname "$0")/.." && pwd)"
env_file=""
values_file=""
range=""
allow_no_env=0
self_test=0
files=()
while [ $# -gt 0 ]; do
  case "$1" in
    --repo) [ $# -ge 2 ] || usage; repo="$2"; shift 2 ;;
    --env-file) [ $# -ge 2 ] || usage; env_file="$2"; shift 2 ;;
    --values-file) [ $# -ge 2 ] || usage; values_file="$2"; shift 2 ;;
    --range) [ $# -ge 2 ] || usage; range="$2"; shift 2 ;;
    --allow-no-env) allow_no_env=1; shift ;;
    --self-test) self_test=1; shift ;;
    -h | --help) usage ;;
    --) shift; files+=("$@"); break ;;
    -*) echo "check-secrets: unknown option $1" >&2; usage ;;
    *) files+=("$1"); shift ;;
  esac
done
# main_env <repo>: the main checkout's .env: the folder holding the repository's common .git (a linked worktree's
# own folder has no .env), or <repo>/.env when git cannot say.
main_env() {
  local common
  common="$(git -C "$1" rev-parse --path-format=absolute --git-common-dir 2>/dev/null || true)"
  if [ -n "$common" ] && [ "$(basename -- "$common")" = .git ]; then printf '%s/.env' "$(dirname -- "$common")"
  else printf '%s/.env' "$1"; fi
}
[ -n "$env_file" ] || env_file="$(main_env "$repo")"

# The scanner. Secret values are read from the env file inside this process only; they are never passed on a
# command line, written anywhere or printed.
read -r -d '' SCANNER <<'PY' || true
import os, re, subprocess, sys

repo, env_file, range_spec, allow_no_env = sys.argv[1], sys.argv[2], sys.argv[3], sys.argv[4] == "1"
values_file = sys.argv[5]
files = sys.argv[6:]
NON_SECRET = ("SEED_ANCHOR_DATE", "CUBEBI_ALLOWED_HOSTS")
MIN_LEN = 8
EMPTY_TREE = "4b825dc642cb6eb9a060e54bf8d69288fbee4904"
KEY_LINE = re.compile(r"^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)[ \t]*=[ \t]*(.*)$")
SHAPES = [
    ("JWT", re.compile(r"eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}")),
    ("Anthropic API key", re.compile(r"sk-ant-[A-Za-z0-9_-]{20,}")),
    ("OpenAI API key", re.compile(r"\bsk-(?!ant-)[A-Za-z0-9_-]{32,}")),
    ("GitHub token", re.compile(r"\bgh[pousr]_[A-Za-z0-9]{30,}")),
    ("GitHub fine-grained token", re.compile(r"\bgithub_pat_[A-Za-z0-9_]{20,}")),
    ("PEM private key", re.compile(r"-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY-----")),
]

class Fatal(Exception):
    pass

def closing_quote(text, q):
    """Index of the closing quote q in text, or -1. In double quotes a backslash escapes the next character."""
    i = 0
    while i < len(text):
        if q == '"' and text[i] == "\\":
            i += 2
            continue
        if text[i] == q:
            return i
        i += 1
    return -1

def parse_env(path):
    """(key, value) pairs. Only KEY=value lines start an entry; a quoted value may span lines."""
    with open(path, encoding="utf-8", errors="surrogateescape") as fh:
        lines = fh.read().split("\n")
    out, i = [], 0
    while i < len(lines):
        line = lines[i].rstrip("\r")
        i += 1
        if not line.strip() or line.lstrip().startswith("#"):
            continue
        m = KEY_LINE.match(line)
        if not m:
            continue
        key, rest = m.group(1), m.group(2)
        if rest[:1] in ("'", '"'):
            q, body, parts = rest[0], rest[1:], []
            while True:
                end = closing_quote(body, q)
                if end >= 0:
                    parts.append(body[:end])
                    break
                parts.append(body)
                if i >= len(lines):
                    break  # unterminated: keep what was read
                body = lines[i].rstrip("\r")
                i += 1
            value = "\n".join(parts)
        else:
            value = re.split(r"\s#", rest, maxsplit=1)[0].strip()
        out.append((key, value))
    return out

def load_values_file():
    """(label, value) pairs from --values-file: one value per line, never shown. Unreadable is an error."""
    if not values_file:
        return []
    try:
        with open(values_file, encoding="utf-8", errors="surrogateescape") as fh:
            lines = fh.read().split("\n")
    except OSError as e:
        raise Fatal(f"the values file {values_file} cannot be read ({e.strerror})")
    out = []
    for n, line in enumerate(lines, 1):
        line = line.rstrip("\r")
        if len(line) >= MIN_LEN:
            out.append((f"value {n} of the values file", line))
    return out

def load_secrets():
    secrets, non_secret, short = [], [], []
    if not os.path.isfile(env_file):
        return None, non_secret, short
    for key, value in parse_env(env_file):
        if key in NON_SECRET:
            non_secret.append(key)
            continue
        forms = []
        lines = [l.strip() for l in value.split("\n")] if "\n" in value else [value.strip()]
        for n, part in enumerate(lines, 1):
            if len(lines) > 1 and re.fullmatch(r"-----[A-Z0-9 ]*-----", part):
                continue  # PEM armour lines are not secret (a private-key header is a token shape anyway)
            label = f"value of {key}" if len(lines) == 1 else f"value of {key} (line {n} of a multi-line value)"
            for form in {part, part.replace('\\"', '"')}:
                if len(form) >= MIN_LEN:
                    forms.append((label, form))
            # The password inside a URL (scheme://user:password@host) is a secret on its own.
            for pw in re.findall(r"://[^:/@\s]*:([^@\s]+)@", part):
                if len(pw) >= MIN_LEN:
                    forms.append((f"password in the {label}", pw))
        if forms:
            secrets.extend(forms)
        else:
            short.append(key)
    # One entry per distinct value.
    seen, unique = set(), []
    for label, value in secrets:
        if value not in seen:
            seen.add(value)
            unique.append((label, value))
    return unique, non_secret, short

def git(*args):
    r = subprocess.run(["git", "-C", repo, *args], capture_output=True)
    if r.returncode != 0:
        raise Fatal(f"git {' '.join(args[:2])} failed: {r.stderr.decode('utf-8', 'replace').strip()}")
    return r.stdout.decode("utf-8", "surrogateescape")

def is_env_name(path):
    base = os.path.basename(path)
    return base == ".env" or (base.startswith(".env.") and base != ".env.example")

hits, scanned_lines, scanned_files = set(), set(), set()

def scan(label, lineno, text):
    for name, value in secrets:
        if value in text:
            hits.add((label, lineno, name))
    for name, rx in SHAPES:
        if rx.search(text):
            hits.add((label, lineno, name))

def scan_diff(diff, prefix=""):
    """Scan the added lines of a -U0 diff. prefix is put before each path (for example a commit id)."""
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
            label = prefix + path
            scan(label, lineno, line[1:])
            scanned_lines.add((label, lineno))
            scanned_files.add(label)
            lineno += 1

def scan_text(label, text):
    n = 0
    lines = text.split("\n")
    if len(lines) > 1 and lines[-1] == "":
        lines.pop()  # the newline at the end of the last line does not start another line
    for n, line in enumerate(lines, 1):
        scan(label, n, line)
        scanned_lines.add((label, n))
    scanned_files.add(label)
    return n

DIFF_OPTS = ["--no-color", "--no-ext-diff", "--no-textconv", "--text", "-U0"]

def main():
    global secrets
    loaded, non_secret, short = load_secrets()
    extra = load_values_file()
    if values_file:
        print(f"check-secrets: {len(extra)} more secret values loaded from the values file (never shown)")
    if loaded is None:
        if not allow_no_env:
            raise Fatal(f"no env file at {env_file}, so no secret value can be compared. Use --env-file, or "
                        "--allow-no-env to check token shapes only.")
        print(f"check-secrets: no env file at {env_file}; checking token shapes only (--allow-no-env)")
        loaded = []
    elif not loaded:
        if not allow_no_env:
            raise Fatal(f"the env file {env_file} yielded no secret value, so nothing can be compared. "
                        "Use --allow-no-env to check token shapes only.")
        print("check-secrets: the env file yielded no secret value; checking token shapes only (--allow-no-env)")
    seen = {v for _, v in loaded}
    secrets = loaded + [(label, v) for label, v in extra if v not in seen]
    if loaded:
        print(f"check-secrets: {len(loaded)} secret values loaded from {env_file} (never shown)")
    if non_secret:
        print(f"check-secrets: skipped as non-secret keys: {', '.join(non_secret)}")
    if short:
        print(f"check-secrets: skipped, value empty or shorter than {MIN_LEN} characters: {', '.join(short)}")

    if range_spec:
        if ".." not in range_spec or "..." in range_spec:
            raise Fatal(f"--range must look like <base>..<head>, got {range_spec}")
        commits = [c for c in git("rev-list", "--reverse", range_spec, "--").split("\n") if c]
        if not commits:
            # A range that selects nothing (base and head swapped, base..base, or a remote branch that already
            # holds head) would otherwise "pass" without comparing anything.
            if not files:
                raise Fatal(f"range {range_spec} selects no commits, so nothing was compared. Check the order "
                            "(<base>..<head>, base first) and that the base does not already contain the head.")
            print(f"check-secrets: range {range_spec} selects no commits; scanning the named files only")
        for c in commits:
            short_id = c[:9]
            parents = git("rev-list", "--parents", "-n", "1", c).split()[1:]
            base = parents[0] if parents else EMPTY_TREE
            names = git("diff", "--name-only", "--diff-filter=ACMR", "-z", base, c, "--").split("\0")
            for n in filter(None, names):
                if is_env_name(n):
                    hits.add((f"{short_id}:{n}", 0, "env file is committed"))
            scan_diff(git("diff", *DIFF_OPTS, base, c, "--"), prefix=f"{short_id}:")
            scan_text(f"commit {short_id} message", git("log", "-n", "1", "--format=%B", c))
        print(f"check-secrets: range {range_spec}: scanned {len(commits)} commits and {len(commits)} commit "
              f"messages")
    else:
        head = subprocess.run(["git", "-C", repo, "rev-parse", "--verify", "-q", "HEAD"], capture_output=True)
        base = head.stdout.decode().strip() if head.returncode == 0 else EMPTY_TREE
        names = set()
        for args in (["diff", "--cached", "--name-only", "--diff-filter=ACMR", "-z", base, "--"],
                     ["diff", "--name-only", "--diff-filter=ACMR", "-z", base, "--"]):
            names.update(filter(None, git(*args).split("\0")))
        # Staged changes (what a plain git commit takes) and the working tree (what git commit -a or git add takes).
        scan_diff(git("diff", "--cached", *DIFF_OPTS, base, "--"))
        scan_diff(git("diff", *DIFF_OPTS, base, "--"))
        untracked = [u for u in git("ls-files", "--others", "--exclude-standard", "-z").split("\0") if u]
        for u in untracked:
            names.add(u)
            full = os.path.join(repo, u)
            if os.path.islink(full):
                scan_text(u, os.readlink(full))
            elif os.path.isfile(full):
                with open(full, "rb") as fh:
                    scan_text(u, fh.read().decode("utf-8", "replace"))
            else:
                print(f"check-secrets: untracked entry {u} is not a regular file; not scanned")
        for n in names:
            if is_env_name(n):
                hits.add((n, 0, "env file in the next commit"))
        print(f"check-secrets: next commit: changes against HEAD (staged and unstaged) and {len(untracked)} "
              f"untracked file(s)")
    for f in files:
        with open(f, "rb") as fh:
            scan_text(f, fh.read().decode("utf-8", "replace"))
    messages = sum(1 for f in scanned_files if f.startswith("commit ") and f.endswith(" message"))
    print(f"check-secrets: scanned {len(scanned_lines)} lines in {len(scanned_files) - messages} files"
          + (f" and {messages} commit messages" if messages else "")
          + (f" (including {len(files)} named)" if files else ""))

    for label, lineno, what in sorted(hits):
        print(f"HIT  {label}:{lineno}  {what}" if lineno else f"HIT  {label}  {what}")
    if hits:
        print(f"check-secrets: {len(hits)} hit(s). Remove the secret before committing or publishing.")
        return 1
    print("check-secrets: no secrets found")
    return 0

secrets = []
try:
    sys.exit(main())
except Fatal as e:
    print(f"check-secrets: {e}", file=sys.stderr)
    sys.exit(2)
except Exception as e:  # anything unexpected is an error, never a pass and never a "hit"
    print(f"check-secrets: the scanner failed: {type(e).__name__}: {e}", file=sys.stderr)
    sys.exit(2)
PY

scan() { python3 -I -c "$SCANNER" "$@"; }

run_self_test() {
  # Never act on another repository: a git hook or a caller may have exported these.
  unset GIT_DIR GIT_INDEX_FILE GIT_WORK_TREE GIT_OBJECT_DIRECTORY GIT_ALTERNATE_OBJECT_DIRECTORIES GIT_COMMON_DIR
  local rc out value value2 value3 value4 value5 pem2 ghp
  tmp="$(mktemp -d "${TMPDIR:-/tmp}/cubebi-secrets-selftest.XXXXXX")"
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
  run() { if out="$("$0" --repo "$tmp/repo" "$@" 2>&1)"; then rc=0; else rc=$?; fi; printf '%s\n' "$out" | sed 's/^/        /'; }

  # Fake secrets, generated now so that this script never contains one.
  rnd() { python3 -I -c 'import secrets; print(secrets.token_hex(16))'; }
  value="$(rnd)"; value2="$(rnd)"; value3="$(rnd)"; value4="$(rnd)"; value5="$(rnd)"; pem2="$(rnd)"
  ghp="ghp_$(python3 -I -c 'import secrets, string; print("".join(secrets.choice(string.ascii_letters + string.digits) for _ in range(36)))')"
  {
    printf '# a comment line\nFAKE_API_TOKEN=%s\nSHORT_PASSWORD=abc123\nEMPTY_PASSWORD=\n' "$value"
    printf 'CUBEBI_ALLOWED_HOSTS=bi.example.internal\nDATABASE_URL=postgres://app:%s@db/app\n' "$value2"
    printf 'FAKE_SIGNING=%s   # rotated yearly\nFAKE_QUOTED="%s" # quoted, with a comment\n' "$value3" "$value4"
    printf 'FAKE_PEM="first-line-%s\nQUJDREVGR0hJSktMTU5PUA=\n-----END-----"\nFAKE_AFTER=%s\n' "$pem2" "$value5"
  } >"$tmp/fake.env"
  local st=(--env-file "$tmp/fake.env")

  mkdir "$tmp/repo"
  g init -q -b main
  printf 'hello\n' >"$tmp/repo/readme.txt"
  printf '.env\nignored/\n' >"$tmp/repo/.gitignore"
  g add readme.txt .gitignore
  g commit -q -m init
  local base_commit
  base_commit="$(g rev-parse HEAD)"

  echo "Case 1: clean staged change; what was loaded and skipped is reported"
  printf 'line one\nshort password abc123 and bi.example.internal are not secrets\n' >"$tmp/repo/clean.txt"
  g add clean.txt
  run "${st[@]}"
  expect "a clean staged file passes; short values and non-secret keys are ignored" 0 "$rc"
  expect "the output says how many secret values were loaded (8)" 0 "$(has '8 secret values loaded')"
  expect "the output names the non-secret key it skipped" 0 "$(has 'non-secret keys: CUBEBI_ALLOWED_HOSTS')"
  expect "the output names the short and empty keys it skipped" 0 "$(has 'characters: SHORT_PASSWORD, EMPTY_PASSWORD')"
  expect "the output says how many lines and files were scanned" 0 "$(has 'scanned 2 lines in 1 files')"
  expect "a continuation line of a multi-line value is not taken for a key" 0 "$(hasnt 'QUJD')"
  g commit -q -m clean

  echo "Case 2: staged file containing a secret value from the env file"
  printf 'first line\nconfig: url=x token=%s\n' "$value" >"$tmp/repo/leak.txt"
  g add leak.txt
  run "${st[@]}"
  expect "the staged secret value is a hit" 1 "$rc"
  expect "the hit names the file, line 2 and the key name" 0 "$(has 'HIT  leak.txt:2  value of FAKE_API_TOKEN')"
  expect "the output does not contain the value" 0 "$(hasnt "$value")"
  g rm -q --cached leak.txt && rm "$tmp/repo/leak.txt"

  echo "Case 3: staged file containing a GitHub token shape"
  printf 'GH=%s\n' "$ghp" >"$tmp/repo/shape.txt"
  g add shape.txt
  run "${st[@]}"
  expect "a GitHub token shape is a hit, by pattern name" 1 "$rc"
  expect "the output does not contain the token" 0 "$(hasnt "$ghp")"
  g rm -q --cached shape.txt && rm "$tmp/repo/shape.txt"

  echo "Case 3b: OpenAI keys held outside the installation env file"
  local sample_key prefix
  for prefix in sk-proj- sk-; do
    sample_key="$prefix$(rnd)$(rnd)"
    printf '%s\n' "$sample_key" >"$tmp/repo/sample-key.txt"
    run "${st[@]}"
    expect "OpenAI key shape is a hit" 1 "$rc"
    expect "the hit names the pattern" 0 "$(has 'sample-key.txt:1  OpenAI API key')"
    expect "the output omits the key" 0 "$(hasnt "$sample_key")"
  done
  rm "$tmp/repo/sample-key.txt"

  echo "Case 4: a staged .env file"
  cp "$tmp/fake.env" "$tmp/repo/.env"
  g add -f .env
  run "${st[@]}"
  expect "a staged .env is a hit" 1 "$rc"
  expect "the hit says an env file is in the next commit" 0 "$(has 'HIT  .env  env file in the next commit')"
  g rm -q --cached .env && rm "$tmp/repo/.env"

  echo "Case 5: an extra file (pull-request text) with a JWT, nothing changed"
  printf 'Review\n\nheader eyJhbGciOiJIUzI1NiJ9.%s.%s\n' "eyJzdWIiOiJzZWxmLXRlc3QifQ" "c2lnbmF0dXJlLW5vdC1yZWFs" \
    >"$tmp/pr-body.md"
  run "${st[@]}" "$tmp/pr-body.md"
  expect "a JWT shape in a named file is a hit" 1 "$rc"
  expect "the hit names line 3 and the pattern" 0 "$(has 'pr-body.md:3  JWT')"

  echo "Case 6: an unstaged edit to a tracked file"
  printf 'appended %s\n' "$value" >>"$tmp/repo/readme.txt"
  run "${st[@]}"
  expect "a secret in an unstaged edit is a hit" 1 "$rc"
  expect "the hit names readme.txt line 2" 0 "$(has 'HIT  readme.txt:2  value of FAKE_API_TOKEN')"
  printf 'hello\n' >"$tmp/repo/readme.txt"

  echo "Case 7: an untracked file, and an ignored one"
  mkdir -p "$tmp/repo/notes" "$tmp/repo/ignored"
  printf 'one\ntwo\nthree %s\n' "$value" >"$tmp/repo/notes/draft.md"
  printf '%s\n' "$value" >"$tmp/repo/ignored/cache.txt"
  run "${st[@]}"
  expect "a secret in an untracked file is a hit" 1 "$rc"
  expect "the hit names the untracked file and line 3" 0 "$(has 'HIT  notes/draft.md:3  value of FAKE_API_TOKEN')"
  expect "a git-ignored file is not scanned" 0 "$(hasnt 'ignored/cache.txt')"
  rm -r "$tmp/repo/notes"

  echo "Case 8: keys that do not end in PASSWORD, SECRET, TOKEN or KEY; comments, quotes, multi-line values"
  printf 'password only %s\nwhole postgres://app:%s@db/app\n' "$value2" "$value2" >"$tmp/repo/a.txt"
  printf 'signing %s\n' "$value3" >"$tmp/repo/b.txt"
  printf 'quoted %s\n' "$value4" >"$tmp/repo/c.txt"
  printf 'pem first-line-%s\n' "$pem2" >"$tmp/repo/d.txt"
  printf 'after %s\n' "$value5" >"$tmp/repo/e.txt"
  run "${st[@]}"
  expect "secrets under any key name are hits" 1 "$rc"
  expect "the password inside DATABASE_URL (no secret suffix) is matched" 0 "$(has 'HIT  a.txt:1  password in the value of DATABASE_URL')"
  expect "the whole DATABASE_URL value is matched" 0 "$(has 'HIT  a.txt:2  value of DATABASE_URL')"
  expect "a value with an inline comment is matched without the comment" 0 "$(has 'HIT  b.txt:1  value of FAKE_SIGNING')"
  expect "a quoted value with a comment is matched without quotes and comment" 0 "$(has 'HIT  c.txt:1  value of FAKE_QUOTED')"
  expect "the first line of a multi-line value is matched" 0 "$(has 'HIT  d.txt:1  value of FAKE_PEM (line 1')"
  expect "the key after a multi-line value is still read" 0 "$(has 'HIT  e.txt:1  value of FAKE_AFTER')"
  rm "$tmp/repo/"[a-e].txt

  echo "Case 9: missing env file, and an env file with no secret value"
  run --env-file "$tmp/no-such.env"
  expect "a missing env file is an error" 2 "$rc"
  expect "the error says so" 0 "$(has 'no env file at')"
  printf 'SEED_ANCHOR_DATE=2026-12-02\nCUBEBI_ALLOWED_HOSTS=\nSHORT_KEY=abc\n' >"$tmp/thin.env"
  run --env-file "$tmp/thin.env"
  expect "an env file that yields no secret value is an error" 2 "$rc"

  echo "Case 10: --allow-no-env"
  run --env-file "$tmp/no-such.env" --allow-no-env
  expect "with --allow-no-env a missing env file checks shapes only and passes a clean tree" 0 "$rc"
  run --env-file "$tmp/no-such.env" --allow-no-env "$tmp/pr-body.md"
  expect "with --allow-no-env token shapes are still hits" 1 "$rc"

  echo "Case 11: --range over commits, including a secret in a commit message"
  printf 'added in a commit\n' >"$tmp/repo/r1.txt"
  g add r1.txt && g commit -q -m "clean commit"
  run "${st[@]}" --range "$base_commit..HEAD"
  expect "a clean range passes" 0 "$rc"
  expect "the output says how many commits and messages were scanned" 0 "$(has 'scanned 2 commits and 2 commit messages')"
  printf 'still clean\n' >>"$tmp/repo/r1.txt"
  g commit -q -am "deploy note: token $value"
  run "${st[@]}" --range "$base_commit..HEAD"
  expect "a secret in a commit message is a hit" 1 "$rc"
  expect "the hit names the commit message" 0 "$(has "HIT  commit $(g rev-parse --short=9 HEAD) message:1  value of FAKE_API_TOKEN")"
  expect "the output does not contain the value" 0 "$(hasnt "$value")"
  printf 'leaked %s\n' "$value3" >"$tmp/repo/r2.txt"
  g add r2.txt && g commit -q -m "another"
  run "${st[@]}" --range "HEAD~1..HEAD"
  expect "a secret in a committed file is a hit" 1 "$rc"
  expect "the hit names the commit and the file" 0 "$(has "HIT  $(g rev-parse --short=9 HEAD):r2.txt:1  value of FAKE_SIGNING")"
  run "${st[@]}" --range "no-such-ref..HEAD"
  expect "a range that cannot be resolved is an error" 2 "$rc"
  run "${st[@]}" --range "HEAD..HEAD"
  expect "an empty range (HEAD..HEAD) is an error, not a pass" 2 "$rc"
  expect "the error says the range selects no commits" 0 "$(has 'selects no commits')"
  run "${st[@]}" --range "HEAD..$base_commit"
  expect "a reversed range (head..base) is an error, not a pass" 2 "$rc"
  expect "the reversed range error says the range selects no commits" 0 "$(has 'selects no commits')"
  run "${st[@]}" --range "HEAD..HEAD" "$tmp/pr-body.md"
  expect "an empty range with a named file still scans the file (JWT hit)" 1 "$rc"

  echo "Case 12: nothing changed"
  run "${st[@]}"
  expect "a clean tree passes" 0 "$rc"

  echo "Case 13: --values-file (additional secrets)"
  local extra
  extra="$(rnd)"
  printf 'short\n%s\n' "$extra" >"$tmp/values"
  printf 'one\ntest text %s\n' "$extra" >"$tmp/stream.txt"
  run "${st[@]}" --values-file "$tmp/values" "$tmp/stream.txt"
  expect "a value from the values file in a named file is a hit" 1 "$rc"
  expect "the hit names line 2 and the values file's line 2" 0 "$(has 'stream.txt:2  value 2 of the values file')"
  expect "the output says how many values it loaded from the file (1; the short line is skipped)" 0 "$(has '1 more secret values loaded from the values file')"
  expect "the output does not contain the value" 0 "$(hasnt "$extra")"
  run "${st[@]}" "$tmp/stream.txt"
  expect "without the values file the same text passes" 0 "$rc"
  run "${st[@]}" --values-file "$tmp/no-such-values" "$tmp/stream.txt"
  expect "a values file that cannot be read is an error, not a pass" 2 "$rc"

  echo "Case 14: Python runs isolated (-I): a re.py in the current folder is not imported"
  mkdir "$tmp/plant"
  printf 'open(%s, "w").write("ran")\nfrom importlib import import_module as _i\n' "'$tmp/marker'" >"$tmp/plant/re.py"
  local self_abs
  self_abs="$(cd "$(dirname "$0")" && pwd)/$(basename "$0")"
  if out="$(cd "$tmp/plant" && "$self_abs" --repo "$tmp/repo" "${st[@]}" 2>&1)"; then rc=0; else rc=$?; fi
  expect "the check still runs from a folder holding re.py" 0 "$rc"
  expect "  ... and the planted re.py did not run (no marker)" no "$([ -e "$tmp/marker" ] && echo yes || echo no)"

  echo "Case 15: a linked worktree reads the main checkout's .env (plan 1.1 package 8, step 3)"
  cp "$tmp/fake.env" "$tmp/repo/.env"
  g worktree add -q --detach "$tmp/repo-slot1" main
  printf 'the value %s in a worktree file\n' "$value" >"$tmp/repo-slot1/leak.txt"
  if out="$("$0" --repo "$tmp/repo-slot1" 2>&1)"; then rc=0; else rc=$?; fi; printf '%s\n' "$out" | sed 's/^/        /'
  expect "without --env-file, a worktree's scan loads the main checkout's .env and finds the value" 1 "$rc"
  expect "  ... saying where it loaded the values from" 0 "$(has "loaded from $tmp/repo/.env")"
  expect "  ... and not printing the value" 0 "$(hasnt "$value")"
  expect "  ... and no .env was written into the worktree" no "$([ -e "$tmp/repo-slot1/.env" ] && echo yes || echo no)"
  rm -f "$tmp/repo-slot1/leak.txt" "$tmp/repo/.env"

  echo "Self-test: $passes assertion(s) passed, $failures failed."
  if [ "$failures" -eq 0 ]; then echo "Self-test passed."; return 0; fi
  echo "Self-test FAILED."; return 1
}

if [ "$self_test" = 1 ]; then
  run_self_test
  exit $?
fi

git -C "$repo" rev-parse --git-dir >/dev/null 2>&1 || { echo "check-secrets: $repo is not a git repository" >&2; exit 2; }
for f in "${files[@]}"; do [ -f "$f" ] || { echo "check-secrets: no such file: $f" >&2; exit 2; }; done
if [ -n "$values_file" ] && [ ! -r "$values_file" ]; then
  echo "check-secrets: the values file $values_file cannot be read" >&2; exit 2
fi
if scan "$repo" "$env_file" "$range" "$allow_no_env" "$values_file" "${files[@]}"; then exit 0; else rc=$?; fi
[ "$rc" = 1 ] && exit 1
exit 2
