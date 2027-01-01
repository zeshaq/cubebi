"""Synthetic Docker and curl results for the local status collector."""
import fcntl
import importlib.util
import os
import stat
import tempfile
import json
from pathlib import Path
import subprocess
import unittest
from unittest.mock import patch


script = Path(__file__).resolve().parents[2] / "scripts" / "collect-status.py"
spec = importlib.util.spec_from_file_location("collect_status", script)
status = importlib.util.module_from_spec(spec)
spec.loader.exec_module(status)


class StatusTests(unittest.TestCase):
    def setUp(self):
        self.states = {"demo-" + name: "running 0 healthy" for name in status.BASE}
        for name in status.ONCE:
            self.states["demo-" + name] = "exited 0"
        self.overlays = []
        self.front = ""
        self.curls = []
        self.response = "200"
        self.probes = json.dumps([True] * 9)
        runner = patch.object(subprocess, "run", side_effect=self.run_command)
        runner.start()
        self.addCleanup(runner.stop)

    def run_command(self, args, **options):
        self.assertTrue(options["check"])
        self.assertEqual(options["stderr"], subprocess.DEVNULL)
        if args[:3] == ("docker", "ps", "-a"):
            self.assertIn("com.docker.compose.project.config_files", args[-1])
            files = ",".join("/private-dir/docker-compose." + key + ".yml" for key in self.overlays)
            output = "\n".join(name + "|" + files for name in self.states)
        elif args[:4] == ("docker", "container", "inspect", "-f"):
            output = self.states[args[-1]]
            if args[-1] == "demo-proxy":
                self.assertIn("CUBEBI_PUBLIC_URL", args[-2])
                self.assertIn("CUBEBI_PROXY_TLS", args[-2])
                output += self.front
        elif args[:4] == ("docker", "exec", "demo-platform", "node"):
            self.assertIn("redirect: 'error'", args[5])
            output = self.probes
        elif args[:4] == ("docker", "exec", "demo-db", "psql"):
            output = "1" if args[-1] == "SELECT 1" else "0"
        elif args[0] == "curl":
            self.curls.append(args)
            output = self.response
        else:
            self.fail("unexpected command")
        if isinstance(output, int):
            raise subprocess.CalledProcessError(output, args, stderr="private-error")
        return subprocess.CompletedProcess(args, 0, stdout=output + "\n")

    def collect(self):
        report = status.collect("demo", "18553")
        self.assertNotRegex(json.dumps(report), "private-|example.test|CUBEBI_")
        return {s["name"]: s for s in report["services"]}

    def enable_tls(self, origin="https://bi.example.test:18450"):
        self.overlays = ["standalone-https"]
        self.states["demo-worker"] = "running 0 healthy"
        self.front = "\nCUBEBI_PROXY_TLS=1\nCUBEBI_PUBLIC_URL=" + origin

    def test_plain_http(self):
        services = self.collect()
        self.assertEqual(services["proxy"]["state"], "healthy")
        self.assertEqual(services["worker"]["state"], "off")
        self.assertNotIn("https-entry", services)
        self.assertEqual(self.curls[0][-1], "http://127.0.0.1:18553/api/health")

    def test_https_keeps_public_name_and_pins_local_port(self):
        self.enable_tls()
        self.assertEqual(self.collect()["proxy"]["state"], "healthy")
        args, = self.curls
        self.assertEqual(args[:4], ("curl", "-q", "--noproxy", "*"))
        self.assertEqual(args[-1], "https://bi.example.test:18450/api/health")
        self.assertEqual(args[args.index("--connect-to") + 1], "::127.0.0.1:18553")
        self.assertEqual(args[args.index("--max-redirs") + 1], "0")
        self.assertFalse({"-k", "--insecure", "-L", "--location", "--location-trusted"}.intersection(args))

    def test_certificate_error_or_redirect_never_retries_over_http(self):
        self.enable_tls()
        for self.response in (60, "302"):
            with self.subTest(response=self.response):
                self.curls.clear()
                self.assertEqual(self.collect()["proxy"]["state"], "failed")
                self.assertEqual(len(self.curls), 1)
                self.assertTrue(self.curls[0][-1].startswith("https://"))

    def test_missing_or_invalid_https_origin_fails_closed(self):
        for origin in ("", "http://bi.example.test", "https://private-user@bi.example.test",
                       "https://bi.example.test/?private-query", "https://bi.example.test:99999",
                       "https://bi.example.test/", "https://bi.example.test:443",
                       "https://bi.example.test:0443", "https://bi.example.test:0",
                       "https://BI.example.test", "https://bi.localhost", "https://bi",
                       "https://127.0.0.1", "https://bi.123"):
            self.enable_tls(origin)
            self.assertEqual(self.collect()["proxy"]["state"], "failed")
        self.assertFalse(self.curls)

    def test_enabled_inventory_and_stopped_relay(self):
        self.enable_tls()
        self.overlays.extend(["isolated", "isolated-smtp", "isolated-keycloak-smtp", "ai"])
        for name in ("https-entry", "smtp-egress", "directory-egress", "agent", "egress"):
            self.states["demo-" + name + "-1"] = "running 0 healthy"
        self.states["demo-smtp-egress-1"] = "exited 0"
        self.states["demo-agent-1"] = "running 0"
        services = self.collect()
        for name in ("https-entry", "directory-egress", "egress"):
            self.assertEqual(services[name]["state"], "healthy")
        self.assertEqual(services["smtp-egress"]["state"], "failed")
        self.assertEqual(services["agent"]["state"], "unknown")
        self.assertEqual(len(self.curls), 1)

    def test_overlay_labels_require_missing_services(self):
        self.enable_tls()
        self.overlays.extend(["isolated", "isolated-smtp", "isolated-keycloak-smtp", "ai"])
        services = self.collect()
        for name in ("https-entry", "smtp-egress", "directory-egress", "agent", "egress"):
            self.assertEqual(services[name]["state"], "failed")

    def test_docs_and_capture_are_required_only_with_their_overlays(self):
        self.overlays.extend(["docs", "mailpit"])
        self.states["demo-mailpit-1"] = "running 0 healthy"
        services = self.collect()
        self.assertEqual(services["mailpit"]["state"], "healthy")
        for name in ("docs", "worker"):
            self.assertEqual(services[name]["state"], "failed")

    def test_unavailable_inspection_and_probe_collector(self):
        self.states["demo-egress-1"] = 1
        for self.probes in (1, "private-malformed", "[]"):
            services = self.collect()
            self.assertEqual(services["egress"]["state"], "unknown")
            self.assertEqual(services["agent"]["state"], "failed")
            for name in status.PROBES:
                self.assertEqual(services[name]["state"], "unknown")

    def test_unavailable_inventory_aborts_before_probing(self):
        with patch.object(subprocess, "run", side_effect=OSError("private-error")) as runner:
            with self.assertRaisesRegex(SystemExit, "^Cannot list Docker containers"):
                status.collect("demo", "18553")
            runner.assert_called_once()


class NotificationTests(unittest.TestCase):
    user = "acbca101-3142-4123-8123-123456789abc"
    prefix = "cubebi-rb2"

    def setUp(self):
        root = tempfile.TemporaryDirectory()
        self.addCleanup(root.cleanup)
        self.directory = Path(root.name) / "status"

    def notify(self, states, user=None, prefix=None):
        report = {"services": [{"name": name, "state": state, "detail": "private diagnostics"}
                               for name, state in states.items()]}
        with patch.object(status, "collect", return_value=report):
            return status.notify(prefix or self.prefix, "18570", user or self.user, self.directory)

    def test_only_confirmed_health_changes_are_emailed(self):
        with patch.object(status, "send_changes") as send:
            for state in ("healthy", "starting", "unknown", "off"):
                self.notify({"db": state})
            send.assert_not_called()
            self.notify({"db": "failed", "cube": "failed"})
            send.assert_called_once_with(self.prefix, self.user, ["cube", "db"], [])
            for state in ("unknown", "starting", "failed"):
                self.notify({"db": state, "cube": "failed"})
            self.assertEqual(send.call_count, 1)
            self.notify({"db": "healthy", "cube": "failed", "proxy": "failed"})
            send.assert_called_with(self.prefix, self.user, ["proxy"], ["db"])
            self.notify({"cube": "healthy", "db": "healthy", "proxy": "healthy"})
            send.assert_called_with(self.prefix, self.user, [], ["cube", "proxy"])
            self.notify({"cube": "healthy"})
            self.assertEqual(send.call_count, 3)
            self.notify({"cube": "failed"})
            self.assertEqual(send.call_count, 4)
        path, = self.directory.iterdir()
        self.assertEqual(stat.S_IMODE(path.stat().st_mode), 0o600)
        self.assertEqual(stat.S_IMODE(self.directory.stat().st_mode), 0o700)
        self.assertNotIn(self.user, str(path))
        self.assertEqual(path.read_text(), '["cube"]')

    def test_retiring_optional_services_does_not_announce_recovery(self):
        with patch.object(status, "send_changes") as send:
            self.notify({"docs": "failed", "mailpit": "failed"})
            self.notify({"docs": "off"})
            self.assertEqual(send.call_count, 1)
            self.notify({"docs": "failed"})
            send.assert_called_with(self.prefix, self.user, ["docs"], [])

    def test_separate_accounts_and_installations(self):
        with patch.object(status, "send_changes") as send:
            for user, prefix in ((self.user, "cubebi"), (self.user, self.prefix), ("f" + self.user[1:], self.prefix)):
                self.notify({"db": "failed"}, user, prefix)
                self.notify({"db": "failed"}, user, prefix)
            self.assertEqual(send.call_count, 3)

    def test_manual_retry_after_unconfirmed_send(self):
        with patch.object(status, "send_changes", side_effect=SystemExit("not confirmed")) as send:
            with self.assertRaises(SystemExit):
                self.notify({"db": "failed"})
            send.assert_called_once()
        with patch.object(status, "send_changes") as send:
            self.notify({"db": "failed"})
            send.assert_called_once()
        with patch.object(status, "send_changes", side_effect=SystemExit("lost reply")):
            with self.assertRaises(SystemExit):
                self.notify({"db": "healthy"})
        with patch.object(status, "send_changes") as send:
            self.notify({"db": "healthy"})
            send.assert_called_once_with(self.prefix, self.user, [], ["db"])

    def test_sender_uses_running_worker_id_and_limits_input(self):
        worker = "d" * 64
        identity = worker + "|true|" + self.prefix + "|worker"
        with patch.object(status, "command", return_value=identity) as inspect, \
                patch.object(subprocess, "run", return_value=subprocess.CompletedProcess([], 0, "accepted\n")) as sent:
            self.notify({"db": "failed"})
        self.assertEqual(inspect.call_args.args[-1], self.prefix + "-worker")
        self.assertEqual(sent.call_args.args[0], ["docker", "exec", "-i", worker, "node", "dist/status-mail-main.js"])
        self.assertEqual(json.loads(sent.call_args.kwargs["input"]), {
            "sub": self.user, "copy": True, "failed": ["db"], "recovered": []})
        self.assertIs(sent.call_args.kwargs["stderr"], subprocess.DEVNULL)
        self.assertEqual(sent.call_count, 1)

    def test_unexpected_project_or_worker_is_refused(self):
        for identity in (None, "invalid", "a"*64 + "|true|cubebi|worker", "b"*64 + "|false|cubebi-rb2|worker",
                         "c"*64 + "|true|cubebi-rb2|platform"):
            with self.subTest(identity=identity), patch.object(status, "command", return_value=identity), \
                    patch.object(subprocess, "run") as sent, self.assertRaises(SystemExit):
                self.notify({"db": "failed"})
            sent.assert_not_called()

    def test_nonlocal_inputs_or_unsafe_state_are_refused(self):
        with patch.object(status, "send_changes") as send:
            with self.assertRaises(SystemExit):
                self.notify({"db": "failed"}, "admin@example.test")
            with self.assertRaises(SystemExit):
                self.notify({"db": "failed"}, prefix="other")
            self.directory.mkdir()
            self.directory.chmod(0o755)
            with self.assertRaises(SystemExit):
                self.notify({"db": "failed"})
            self.directory.chmod(0o700)
            self.notify({"db": "healthy"})
            send.assert_not_called()

    def test_concurrent_collector_and_damaged_cache_do_not_send(self):
        with patch.object(status, "send_changes"):
            self.notify({"db": "failed"})
        path, = self.directory.iterdir()
        with patch.object(status, "send_changes") as send:
            lock = os.open(self.directory, os.O_DIRECTORY | os.O_RDONLY)
            try:
                fcntl.flock(lock, fcntl.LOCK_EX)
                with self.assertRaisesRegex(SystemExit, "in progress"):
                    self.notify({"db": "healthy"})
            finally:
                os.close(lock)
            path.write_text('["not a service"]')
            with self.assertRaises(SystemExit):
                self.notify({"db": "healthy"})
            path.unlink()
            path.symlink_to("nonexistent")
            with self.assertRaises(SystemExit):
                self.notify({"db": "healthy"})
            send.assert_not_called()


if __name__ == "__main__":
    unittest.main()
