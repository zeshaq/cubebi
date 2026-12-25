"""Offline checks for the local builder dashboard's telemetry."""
import importlib.util
import os
from pathlib import Path
import unittest
from unittest.mock import patch

spec = importlib.util.spec_from_file_location(
    'pool_metrics', Path(__file__).resolve().parents[1] / 'scripts/pool_metrics.py')
metrics = importlib.util.module_from_spec(spec)
spec.loader.exec_module(metrics)


class TelemetryTests(unittest.TestCase):
    @patch.dict(os.environ, {'CUBEBI_GPU_HOSTS': 'old-host.example'})
    @patch('subprocess.Popen', side_effect=AssertionError("remote polling"))
    def test_only_local_metrics_even_with_legacy_environment(self, launch):
        host = metrics.Metrics().sample()
        self.assertGreaterEqual(host['cores'], 1)
        launch.assert_not_called()

    def test_host_utilization_from_deltas(self):
        mem = 'MemTotal: 1024 kB\nMemAvailable: 256 kB\nSwapTotal: 0 kB\nSwapFree: 0 kB'
        with patch.object(Path, 'read_text', return_value=mem):
            host = metrics._host((100, 50, 0), (200, 80, 15))
        self.assertEqual((host['cpu'], host['ioWait'], host['ram'], host['swap']), (55, 15, 75, 0))


if __name__ == "__main__":
    unittest.main()
