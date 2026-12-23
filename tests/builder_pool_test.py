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

    def test_local_builder_routing(self):
        model = POOL["builder_model"]
        with patch.object(Path, "home", return_value=self.root):
            self.assertEqual(model(20), "comptech/comptech-ai")
            config = self.root / ".config/cubebi/builder-models.json"
            config.parent.mkdir(parents=True)
            config.write_text('["primary/muse", "gpu-0/muse"]')
            self.assertEqual([model(n) for n in range(1, 33)], ["primary/muse", "gpu-0/muse"] * 16)
            for bad in ["[]", "{}", "null", "[1]", '["--flag"]', '["host/"]', "{"]:
                config.write_text(bad)
                with self.assertRaises(RuntimeError):
                    model(1)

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
