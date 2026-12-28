"""Exercise the real Compose inventory without a daemon, images or credentials."""
from contextlib import redirect_stdout
import io
import json
import os
from pathlib import Path
import runpy
import subprocess
import sys
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[2]
SCAN = runpy.run_path(ROOT / 'scripts/scan-images.py')
PIN = 'sha256:' + 'a' * 64


class ImageScanTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        env = {'PATH': os.environ['PATH'], 'DOCKER_HOST': 'unix:///nonexistent/config-only.sock'}
        for line in (ROOT / '.env.example').read_text().splitlines():
            if line and not line.startswith('#') and '=' in line:
                env[line.split('=', 1)[0]] = 'synthetic'
        cls.refs = subprocess.check_output([
            'docker', 'compose', '--env-file', '/dev/null', '-f', 'docker-compose.yml',
            '-f', 'docker-compose.docs.yml', '-f', 'docker-compose.ai.yml', 'config', '--images',
        ], env=env, cwd=ROOT, text=True).splitlines()

    def test_inventory_rejects_incomplete_extra_or_unpinned_images(self):
        missing = set(self.refs) - {'cubebi-egress:local'}
        upstream = {ref for ref in self.refs if not ref.startswith('postgres:')}
        for refs in (missing, self.refs + ['unexpected:latest'], upstream | {'postgres:16'},
                     self.refs + ['postgres:other@' + PIN]):
            with self.assertRaises(ValueError):
                SCAN['inventory'](refs)

    def test_local_only_once_per_image_and_only_counts_reach_logs(self):
        report = {'ArtifactType': 'container_image', 'Results': [
            {'Target': 'private', 'Vulnerabilities': [{'Severity': 'HIGH'}, {'Severity': 'CRITICAL'}]},
            {'Target': 'private', 'Vulnerabilities': [{'Severity': 'HIGH'}]},
            {'Target': 'private'},
        ]}
        completed = subprocess.CompletedProcess([], 0, stdout=json.dumps(report), stderr='private')
        output = io.StringIO()
        with patch('sys.stdin', io.StringIO('\n'.join(self.refs * 2))), redirect_stdout(output), \
                patch('subprocess.run', return_value=completed) as run:
            SCAN['main']()
        self.assertEqual(run.call_count, 11)
        self.assertCountEqual([call.args[0][-1] for call in run.call_args_list], set(self.refs))
        for call in run.call_args_list:
            args = call.args[0]
            self.assertEqual(args[args.index('--image-src') + 1], 'docker')
            self.assertTrue(call.kwargs['capture_output'] and call.kwargs['check'])
        self.assertEqual(len(output.getvalue().splitlines()), 11)
        for line in output.getvalue().splitlines():
            self.assertRegex(line, r'^[a-z-]+ HIGH=2 CRITICAL=1$')

    def test_clean_report(self):
        report = {'ArtifactType': 'container_image', 'Results': [{'Target': 'base'}]}
        self.assertEqual(SCAN['counts'](report), {'HIGH': 0, 'CRITICAL': 0})

    def test_scan_errors_and_invalid_reports_fail_privately(self):
        failure = subprocess.CalledProcessError(1, 'private', stderr='private')
        for response in (failure, 'private', '{}', '{"ArtifactType":"container_image","Results":[]}',
                         '{"ArtifactType":"container_image","Results":[{"Target":"private","Vulnerabilities":{}}]}'):
            result = subprocess.CompletedProcess([], 0, stdout=response)
            with patch('sys.stdin', io.StringIO('\n'.join(self.refs))), \
                    patch('subprocess.run', side_effect=[failure if response is failure else result]), \
                    self.assertRaisesRegex(SystemExit, r'^Image scan failed or returned an invalid report for agent\.$'):
                SCAN['main']()


if __name__ == '__main__':
    unittest.main()
