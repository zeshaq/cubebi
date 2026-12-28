"""Source-only checks for the standalone runtime Dockerfiles."""

from pathlib import Path
import re
import unittest


ROOT = Path(__file__).resolve().parents[2]


def runtime_stage(service):
    source = (ROOT / service / "Dockerfile").read_text(encoding="utf-8")
    stage = re.split(r"(?m)(?=^FROM )", source)[-1]
    return stage.replace("\\\n", " ")


class RuntimePackagingTests(unittest.TestCase):
    def test_node_runtimes(self):
        services = (
            ("platform", "npm ci --omit=dev", "dist/server.js"),
            ("agent", "COPY --from=build /app/node_modules ./node_modules", "dist/src/main.js"),
            ("egress", None, "/app/relay.mjs"),
        )
        for service, dependencies, entry in services:
            with self.subTest(service=service):
                stage = runtime_stage(service)
                self.assertRegex(stage, r"^FROM node:22-alpine@sha256:[0-9a-f]{64}\n")
                cleanup = re.search(r"(?m)^RUN (?:.*&& )?rm -rf ([^&;\n]+)", stage)
                self.assertIsNotNone(cleanup)
                if dependencies:
                    self.assertLess(stage.index(dependencies), cleanup.start(1))
                paths = cleanup.group(1).split()
                for binary in ("npm", "npx", "corepack", "yarn", "yarnpkg"):
                    self.assertIn(f"/usr/local/bin/{binary}", paths)
                for package in ("npm", "corepack", "yarn"):
                    self.assertIn(f"/usr/local/lib/node_modules/{package}", paths)
                self.assertIn("/opt/yarn-v*", paths)
                self.assertLess(cleanup.end(), stage.index("\nUSER node\n"))
                self.assertTrue(stage.rstrip().endswith(f'CMD ["node", "{entry}"]'))

    def test_db_setup_runs_directly_as_postgres(self):
        stage = runtime_stage("db/setup")
        self.assertRegex(stage, r"^FROM postgres:16-alpine@sha256:[0-9a-f]{64}\n")
        before_user, startup = stage.split("\nUSER postgres\n")
        self.assertIn("apk del --no-network gosu", before_user)
        self.assertIn("rm -f /usr/local/bin/gosu /usr/bin/gosu", before_user)
        self.assertEqual(
            startup.strip(),
            'ENTRYPOINT ["/bin/sh", "/usr/local/share/cubebi/db-setup.sh"]\nCMD []',
        )


if __name__ == "__main__":
    unittest.main()
