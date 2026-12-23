#!/usr/bin/env python3
"""Source-only Muse worktrees and a separate pool of existing CubeBI test slots."""
import argparse
import contextlib
import fcntl
import json
import os
import re
from pathlib import Path
import subprocess
import sys
import tempfile
import time
import uuid

ROOT = Path(__file__).resolve().parents[1]
BUILDERS = range(1, 33)
WORKERS = (1, 2, 4, 9)
MODEL = "comptech/comptech-ai"
SCRATCH = Path("/tmp/cubebi-scratch")


def git(tree, *args):
    return subprocess.check_output(["git", "-C", tree, *args], text=True).strip()


def commit(tree, ref):
    return git(tree, "rev-parse", "--verify", "--end-of-options", ref + "^{commit}")


def main_tree(tree):
    common = git(tree, "rev-parse", "--path-format=absolute", "--git-common-dir")
    return Path(common).resolve().parent


@contextlib.contextmanager
def lease(root, kind, numbers, wait=0, available=None):
    """Use a common lock directory across linked worktrees. Children inherit the lease."""
    locks = root / ".git" / "cubebi-pool"
    locks.mkdir(exist_ok=True)
    deadline = time.monotonic() + wait
    while True:
        for number in numbers:
            with (locks / f"{kind}-{number}").open("a") as lock:
                try:
                    fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
                except BlockingIOError:
                    continue
                if available and not available(number):
                    continue
                yield number, lock.fileno()
                return
        if time.monotonic() >= deadline:
            raise RuntimeError(f"no free {kind} slot")
        time.sleep(0.2)


def record(root, event, **fields):
    """Local append-only timing log. Never include prompts, paths or model output."""
    directory = root / ".git" / "cubebi-pool"
    directory.mkdir(exist_ok=True)
    line = json.dumps(dict(time=time.time(), event=event, pid=os.getpid(), **fields))
    with (directory / "events.jsonl").open("a") as log:
        fcntl.flock(log, fcntl.LOCK_EX)
        log.write(line + "\n")


@contextlib.contextmanager
def tracked(root, kind, slots, wait=0, available=None):
    job = uuid.uuid4().hex
    record(root, "queue", kind=kind, job=job)
    started = None
    try:
        with lease(root, kind, slots, wait, available) as (n, fd):
            started = n
            record(root, "start", kind=kind, job=job, slot=n)
            yield n, fd
            record(root, "finish", kind=kind, job=job, slot=n)
    except BaseException:
        record(root, "failure", kind=kind, job=job, slot=started)
        raise


def builder(root, n, sha):
    if n not in BUILDERS:
        raise ValueError("expected a builder from 1 to 32")
    path = root.with_name(f"{root.name}-builder{n:02d}")
    branch = f"builder/{n:02d}"
    if not path.exists():
        subprocess.run(["git", "-C", root, "worktree", "add", "-q", "-b", branch, path, sha], check=True)
    if (path.is_symlink() or not (path / ".git").is_file() or main_tree(path) != root
            or git(path, "branch", "--show-current") != branch):
        raise RuntimeError(f"unexpected worktree at {path}")
    if git(path, "status", "--porcelain", "--ignored"):
        raise RuntimeError(f"review existing files in {path} before reuse")
    entries = git(path, "ls-tree", "-r", sha).splitlines()
    if any(line.startswith(("120000 ", "160000 ")) for line in entries):
        raise RuntimeError("builder snapshot must not contain symlinks or submodules")
    if commit(path, "HEAD") != sha:
        if git(path, "merge-base", "HEAD", sha) != commit(path, "HEAD"):
            raise RuntimeError(f"preserve unmerged commits on {branch}")
        git(path, "merge", "--ff-only", sha)
    if commit(path, "HEAD") != sha or git(path, "status", "--porcelain", "--ignored"):
        raise RuntimeError(f"builder {n} is not clean at {sha}")
    return path


def builder_model(n):
    """Assign builders round-robin to this host's trusted OpenCode aliases."""
    path = Path.home() / ".config/cubebi/builder-models.json"
    try:
        models = json.loads(path.read_text())
    except FileNotFoundError:
        return MODEL
    except json.JSONDecodeError:
        raise RuntimeError("invalid builder-models.json") from None
    if not isinstance(models, list) or not models or not all(
        isinstance(alias, str) and re.fullmatch(r"[a-zA-Z0-9][a-zA-Z0-9_.-]*/[a-zA-Z0-9][a-zA-Z0-9_.-]*", alias)
        for alias in models
    ):
        raise RuntimeError("expected a non-empty list of provider/model names in builder-models.json")
    return models[(n - 1) % len(models)]


def run_builder(root, n, sha, prompt):
    with (tracked if prompt else lease)(root, "builder", [n]) as (_, fd):
        path = builder(root, n, sha)
        if not prompt:
            return path
        model = builder_model(n)
        permissions = dict(edit="allow", bash="deny", webfetch="deny", websearch="deny",
                           task="deny", external_directory="deny", glob="allow", grep="allow",
                           read={"*": "allow", "*.env*": "deny", ".git": "deny"})
        config = path / "opencode.json"
        with config.open("x") as out:
            json.dump({"permission": permissions}, out)
        env = {k: os.environ[k] for k in ("HOME", "PATH", "USER", "LANG", "SHELL", "TERM",
                                         "XDG_CONFIG_HOME") if k in os.environ}
        start = time.monotonic()
        try:
            with tempfile.TemporaryDirectory(prefix=f"builder{n:02d}-") as tmp:
                env["TMPDIR"] = tmp
                cmd = ["opencode", "run", "--pure", "--model", model, "--agent", "build",
                       "--dir", path, "--format", "json",
                       "You are a CubeBI source-only builder. Edit only the files in the brief. "
                       "No git, shell, Docker, config, secrets or delegation. Codex tests and commits. " + prompt]
                with tempfile.TemporaryFile(dir=tmp) as events:
                    subprocess.run(cmd, cwd=path, env=env, stdout=events, check=True,
                                   pass_fds=(fd,), timeout=1800)
                    events.seek(0)
                    finished = False
                    for line in events:
                        event = json.loads(line)
                        if event.get("type") == "error":
                            raise RuntimeError(f"builder {n} returned an OpenCode error")
                        if event.get("type") == "step_finish":
                            finished = event["part"].get("reason") == "stop"
                    if not finished:
                        raise RuntimeError(f"builder {n} did not finish normally")
        finally:
            config.unlink(missing_ok=True)
        changes = git(path, "status", "--porcelain")
        if not changes:
            raise RuntimeError(f"builder {n} returned no edits")
        print(f"builder {n:02d} {model} {time.monotonic()-start:.1f}s {path}", flush=True)
        return path


def worker_ready(root, n):
    if n not in WORKERS:
        return False
    tree = root.with_name(f"{root.name}-slot{n}")
    scratch = SCRATCH / f"slot{n}"
    return (not tree.is_symlink() and (tree / ".git").is_file() and main_tree(tree) == root
            and git(tree, "branch", "--show-current") == f"test-worker/{n}"
            and not git(tree, "status", "--porcelain")
            and scratch.is_dir() and not scratch.is_symlink()
            and not any(scratch.glob(f"cubebi-rehearsal{n}-*")))


def test_commit(root, sha, stack, wait):
    """Test a reviewed immutable commit. A worker is never reset to a builder branch."""
    with tracked(root, "test", WORKERS, wait, lambda i: worker_ready(root, i)) as (n, fd):
        tree = root.with_name(f"{root.name}-slot{n}")
        scratch = SCRATCH / f"slot{n}"
        env = {k: os.environ[k] for k in ("HOME", "PATH", "USER", "LANG", "DOCKER_HOST",
                                         "DOCKER_CONTEXT") if k in os.environ}
        env.update(CUBEBI_SLOT=str(n), TMPDIR=str(scratch))
        print(f"start worker={n} commit={sha} time={time.monotonic():.6f}", flush=True)
        if stack:
            if git(tree, "diff", "--name-only", sha, "HEAD", "--", "scripts/slots.sh",
                   "scripts/rehearse-rebuild.sh"):
                raise RuntimeError("update the test worker's stack scripts before testing this commit")
            occupied = subprocess.check_output(
                ["docker", "ps", "-aq", "--filter", f"label=com.docker.compose.project=cubebi-rb{n}"],
                cwd=tree, env=env)
            if occupied.strip():
                raise RuntimeError("existing stack on worker, refusing replacement")
            subprocess.run(["./scripts/rehearse-rebuild.sh", sha], cwd=tree, env=env,
                           pass_fds=(fd,), check=True)
        else:
            with tempfile.TemporaryDirectory(dir=scratch, prefix="web-") as tmp:
                archive = subprocess.check_output(["git", "-C", root, "archive", sha])
                subprocess.run(["tar", "-xf", "-"], input=archive, cwd=tmp, check=True)
                tests = sorted(Path(tmp, "tests/web").glob("*.test.mjs"))
                if not tests:
                    raise RuntimeError("no web tests found")
                subprocess.run(["node", "--test", *tests], cwd=tmp, env=env,
                               pass_fds=(fd,), check=True)
        print(f"pass worker={n} commit={sha} time={time.monotonic():.6f}", flush=True)


def status(root):
    for kind, numbers in (("builder", BUILDERS), ("test", WORKERS)):
        for n in numbers:
            try:
                with lease(root, kind, [n]):
                    if kind == "test":
                        state = "available" if worker_ready(root, n) else "unavailable"
                    else:
                        tree = root.with_name(f"{root.name}-builder{n:02d}")
                        if not tree.exists():
                            state = "not prepared"
                        elif tree.is_symlink() or not (tree / ".git").is_file() or main_tree(tree) != root:
                            state = "unexpected directory"
                        elif git(tree, "branch", "--show-current") != f"builder/{n:02d}":
                            state = "unexpected branch"
                        else:
                            state = "needs review" if git(tree, "status", "--porcelain", "--ignored") else "clean"
            except RuntimeError:
                state = "busy"
            route = f" {builder_model(n)}" if kind == "builder" else ""
            print(f"{kind} {n:02d} {state}{route}")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    actions = parser.add_subparsers(dest="action", required=True)
    actions.add_parser("status", help="show active leases and worktree availability")
    init = actions.add_parser("init", help="prepare 32 clean source worktrees")
    build = actions.add_parser("build", help="give a numbered builder a local brief")
    for command in (init, build):
        command.add_argument("--base", default="main")
    build.add_argument("number", type=int, choices=BUILDERS)
    build.add_argument("brief", type=Path)
    test = actions.add_parser("test", help="queue the web tests or full isolated stack for a reviewed ref")
    test.add_argument("ref")
    test.add_argument("--stack", action="store_true")
    test.add_argument("--wait", type=int, default=5400)
    batch = actions.add_parser("batch", help="begin a local measurement window")
    batch.add_argument("name", type=str)
    actions.add_parser("end", help="stop the elapsed time for this batch")
    advise_parser = actions.add_parser("advise", help="review a scanned commit range with up to eight Claude Opus 5.6 reviewers (high effort)")
    advise_parser.add_argument("base")
    advise_parser.add_argument("head")
    review = actions.add_parser("review", help="record reviewed slots for the current batch")
    review.add_argument("result", choices=["accepted", "reworked", "discarded"])
    review.add_argument("slots", type=int, nargs="+", choices=BUILDERS)
    review.add_argument("--ref", help="queue web tests immediately for this reviewed commit")
    merged = actions.add_parser("merged", help="record completed roadmap IDs after merge")
    merged.add_argument("tasks", nargs="+")
    args = parser.parse_args()
    root = main_tree(ROOT)
    if ROOT != root:
        raise RuntimeError("run the pool coordinator from the main checkout")
    if args.action == "batch":
        if not re.fullmatch(r"[a-zA-Z0-9 _.-]{1,48}", args.name):
            parser.error("expected a short batch label")
        record(root, "batch", name=args.name)
    elif args.action == "end":
        record(root, "end")
    elif args.action == "advise":
        from pool_review import advise
        base, head = commit(root, args.base), commit(root, args.head)
        subprocess.run(["git", "merge-base", "--is-ancestor", base, head], cwd=root, check=True)
        subprocess.run(["scripts/check-secrets.sh", "--range", base + ".." + head], cwd=root, check=True)
        advise(root, base, head, tracked)
    elif args.action == "review":
        if args.ref and args.result == "discarded":
            parser.error("cannot test a discarded review")
        sha = commit(root, args.ref) if args.ref else None
        for n in args.slots:
            record(root, "review", slot=n, result=args.result)
        if sha:
            test_commit(root, sha, False, 5400)
    elif args.action == "merged":
        if any(not re.fullmatch(r"[0-9]+[.][0-9]+[.][0-9]+", t) for t in args.tasks):
            parser.error("expected roadmap IDs")
        record(root, "merged", tasks=args.tasks)
    elif args.action == "status":
        status(root)
    elif args.action == "test":
        test_commit(root, commit(root, args.ref), args.stack, args.wait)
    elif args.action == "build":
        prompt = args.brief.read_text().strip()
        if not prompt:
            parser.error("empty brief")
        run_builder(root, args.number, commit(root, args.base), prompt)
    else:
        sha = commit(root, args.base)
        for n in BUILDERS:
            print(run_builder(root, n, sha, None))


if __name__ == "__main__":
    try:
        main()
    except (RuntimeError, ValueError, OSError, subprocess.SubprocessError) as error:
        # Never print a failed command containing the brief.
        sys.exit(str(error) if isinstance(error, RuntimeError) else type(error).__name__)
