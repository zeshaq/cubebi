"""Synthetic Docker and curl results for the local status collector."""
import importlib.util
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


if __name__ == "__main__":
    unittest.main()
