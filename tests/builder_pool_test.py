"""Local scheduler tests. No Docker or model access."""
from contextlib import ExitStack
from pathlib import Path
import runpy
import subprocess
import tempfile
import unittest
from unittest.mock import patch

POOL = runpy.run_path(str(Path(__file__).resolve().parents[1] / "scripts/builder-pool.py"))
lease = POOL["lease"]


class PoolTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name) / "repo"
        self.root.mkdir()
        self.git("init", "-q")
        (self.root / "source").write_text("original")
        self.git("add", "source")
        self.git("commit", "-qm", "initial")
        self.sha = POOL["commit"](self.root, "HEAD")

    def git(self, *args):
        subprocess.run(["git", "-C", self.root, "-c", "user.name=Test", "-c",
                        "user.email=test@example.invalid", *args], check=True)

    def test_queue_finish_and_failure_events(self):
        tracked = POOL["tracked"]
        with tracked(self.root, "builder", [32]):
            pass
        with self.assertRaises(RuntimeError):
            with tracked(self.root, "test", [4]):
                raise RuntimeError("private detail")
        data = (self.root / ".git/cubebi-pool/events.jsonl").read_text()
        self.assertNotIn("private detail", data)
        import json
        rows = [json.loads(line) for line in data.splitlines()]
        self.assertEqual([row["event"] for row in rows],
                         ["queue", "start", "finish", "queue", "start", "failure"])
        self.assertEqual(rows[1]["slot"], 32)
        self.assertEqual(rows[3]["job"], rows[5]["job"])

    def test_codex_build_with_pinned_source_and_no_legacy_routing(self):
        legacy = self.root / ".config/cubebi/builder-models.json"
        legacy.parent.mkdir(parents=True)
        legacy.write_text('["old/alias"]')
        (self.root / "source").write_text("uncommitted private detail")
        original = subprocess.run
        calls = []

        def run(cmd, **options):
            if cmd[0] == "git":
                return original(cmd, **options)
            calls.append((cmd, options))
            (options["cwd"] / "source").write_text("draft")
            options["stdout"].write(b'{"type":"turn.started"}\n{"type":"turn.completed"}\n')
            return subprocess.CompletedProcess(cmd, 0)

        with patch.object(Path, "home", return_value=self.root), patch("subprocess.run", run):
            for n, effort in [(1, "medium"), (32, "high")]:
                args = {} if n == 1 else {"effort": "high"}
                tree = POOL["run_builder"](self.root, n, self.sha, "private brief", ["source"], **args)
                cmd, options = calls[-1]
                self.assertEqual(cmd[:2], ["codex", "exec"])
                for flag, value in [("--model", "gpt-6.3-astra"), ("--effort", effort),
                                    ("--web-search", "disabled"), ("--sandbox", "workspace-write"),
                                    ("--disable", "shell_tool")]:
                    self.assertEqual(cmd[cmd.index(flag) + 1], value)
                for flag in ["--no-subagents", "--ephemeral", "--ignore-user-config", "--no-read-memories"]:
                    self.assertIn(flag, cmd)
                self.assertEqual(cmd[-1], "-")
                self.assertNotIn("private brief", " ".join(cmd))
                self.assertIn(b"private brief", options["input"])
                self.assertIn(b"original", options["input"])
                self.assertNotIn(b"uncommitted private detail", options["input"])
                self.assertNotIn("CUBEBI_SLOT", options["env"])
                self.assertEqual(tree, options["cwd"])
                self.assertEqual((tree / "source").read_text(), "draft")
        self.assertEqual(len(calls), 2)

    def test_context_cannot_read_local_or_private_configuration(self):
        for source in [".env", "dir/.env.local", ".git/config", ".codex/config.toml",
                       "../source", "/tmp/local", "missing"]:
            with self.subTest(source=source), self.assertRaises((RuntimeError, subprocess.CalledProcessError)):
                POOL["builder_prompt"](self.root, self.sha, "brief", [source])

    def test_failed_or_incomplete_codex_never_falls_back(self):
        original = subprocess.run
        for output in [None, b"", b"invalid", b'{"type":"turn.failed"}',
                       b'{"type":"error"}\n{"type":"turn.completed"}', b'{"type":"turn.started"}']:
            calls = []

            def run(cmd, **options):
                if cmd[0] == "git":
                    return original(cmd, **options)
                calls.append(cmd[0])
                if output is None:
                    raise FileNotFoundError()
                options["stdout"].write(output)
                return subprocess.CompletedProcess(cmd, 0)

            with self.subTest(output=output), patch("subprocess.run", run), self.assertRaises(RuntimeError):
                POOL["run_builder"](self.root, 5, self.sha, "brief")
            self.assertEqual(calls, ["codex"])
            with lease(self.root, "builder", [5]):
                pass

    def test_builders_are_separate_from_test_leases(self):
        with ExitStack() as stack:
            for n in range(1, 33):
                stack.enter_context(lease(self.root, "builder", [n]))
            with self.assertRaises(RuntimeError):
                stack.enter_context(lease(self.root, "builder", [10]))
            workers = POOL["WORKERS"]
            got = [stack.enter_context(lease(self.root, "test", workers))[0] for _ in range(4)]
            self.assertEqual(got, [1, 2, 4, 9])
            with self.assertRaises(RuntimeError):
                stack.enter_context(lease(self.root, "test", workers))
        with lease(self.root, "test", workers, available=lambda n: n != 1) as (n, _):
            self.assertEqual(n, 2)

    def test_distinct_source_trees_and_dirty_refusal(self):
        make = POOL["builder"]
        for n in [0, 33]:
            with self.assertRaises(ValueError):
                make(self.root, n, self.sha)
        for n in [1, 10, 20, 32]:
            tree = make(self.root, n, self.sha)
            self.assertEqual(tree.name, f"repo-builder{n:02d}")
            self.assertEqual(make(self.root, n, self.sha), tree)
        (tree / "source").write_text("unreviewed")
        with self.assertRaises(RuntimeError):
            make(self.root, 32, self.sha)
        self.assertEqual((tree / "source").read_text(), "unreviewed")
        self.assertEqual((self.root / "source").read_text(), "original")

    def test_no_slot_collision_or_unreviewed_rewind(self):
        path = POOL["builder"](self.root, 10, self.sha)
        (self.root / "source").write_text("next")
        self.git("commit", "-qam", "next")
        newer = POOL["commit"](self.root, "HEAD")
        POOL["builder"](self.root, 10, newer)
        with self.assertRaises(RuntimeError):
            POOL["builder"](self.root, 10, self.sha)
        self.assertEqual(POOL["commit"](path, "HEAD"), newer)
        self.assertFalse(self.root.with_name("repo-slot1").exists())

    def test_unrelated_directory_is_preserved(self):
        path = self.root.with_name("repo-builder01")
        path.mkdir()
        (path / "notes").write_text("keep")
        with self.assertRaises(RuntimeError):
            POOL["builder"](self.root, 1, self.sha)
        self.assertEqual((path / "notes").read_text(), "keep")

    def test_build_lease_released_on_failure(self):
        with self.assertRaises(ValueError):
            with lease(self.root, "builder", [2]):
                raise ValueError("failed job")
        with lease(self.root, "builder", [2]) as (n, _):
            self.assertEqual(n, 2)

    def test_stack_receives_only_pinned_commit_in_reserved_worker(self):
        scratch = self.root.parent / "scratch"
        (scratch / "slot1").mkdir(parents=True)
        worker = self.root.with_name("repo-slot1")
        self.git("worktree", "add", "-q", "-b", "test-worker/1", str(worker), self.sha)
        function = POOL["test_commit"]
        # Stub only the two external stack commands. Real Git verifies the tree and ref.
        original = subprocess.run
        seen = []
        def run(cmd, **options):
            if cmd[0] == "git":
                return original(cmd, **options)
            seen.append((cmd, options))
            return subprocess.CompletedProcess(cmd, 0, stdout=b"")
        with patch.dict(function.__globals__, SCRATCH=scratch), patch("subprocess.run", run):
            function(self.root, self.sha, True, 0)
            self.assertEqual(seen[-1][0], ["./scripts/rehearse-rebuild.sh", self.sha])
            opts = seen[-1][1]
            self.assertEqual(opts["cwd"], worker)
            self.assertEqual(opts["env"]["CUBEBI_SLOT"], "1")
            self.assertNotIn("KEEP", opts["env"])
            (scratch / "slot1/cubebi-rehearsal1-abcdef").mkdir()
            with self.assertRaises(RuntimeError):
                function(self.root, self.sha, True, 0)
            self.assertEqual(len(seen), 2)

    def test_unassigned_slot_is_unavailable(self):
        self.assertFalse(POOL["worker_ready"](self.root, 1))
        with self.assertRaises(RuntimeError):
            POOL["test_commit"](self.root, self.sha, True, 0)


if __name__ == "__main__":
    unittest.main()
