"""Offline checks for the local builder dashboard's telemetry."""
import importlib.util
import json
import os
from pathlib import Path
import subprocess
import threading
import unittest
from unittest.mock import patch

spec = importlib.util.spec_from_file_location(
    'pool_metrics', Path(__file__).resolve().parents[1] / 'scripts/pool_metrics.py')
metrics = importlib.util.module_from_spec(spec)
spec.loader.exec_module(metrics)


PROBE = """90, 40427, 46068, 235.25
100, 43383, 46068, 245.00
METRICS
vllm:num_requests_running{engine="0",model_name="comptech-ai"} 16.0
vllm:num_requests_waiting{engine="0",model_name="comptech-ai"} 2.0
vllm:kv_cache_usage_perc{engine="0",model_name="comptech-ai"} 0.05599693691968988
vllm:generation_tokens_total{engine="0",model_name="comptech-ai"} 5.28019e+05
vllm:num_preemptions_total{engine="0",model_name="comptech-ai"} 3.0
"""


class TelemetryTests(unittest.TestCase):
    @patch.dict(os.environ, {'CUBEBI_GPU_HOSTS': ''})
    @patch.object(metrics, '_read')
    def test_no_remote_contact_by_default(self, read):
        host, gpus = metrics.Metrics().sample()
        self.assertEqual(gpus, [])
        read.assert_not_called()
        self.assertGreaterEqual(host['cores'], 1)

    def test_host_utilization_from_deltas(self):
        mem = 'MemTotal: 1024 kB\nMemAvailable: 256 kB\nSwapTotal: 0 kB\nSwapFree: 0 kB'
        with patch.object(Path, 'read_text', return_value=mem):
            host = metrics._host((100, 50, 0), (200, 80, 15))
        self.assertEqual((host['cpu'], host['ioWait'], host['ram'], host['swap']), (55, 15, 75, 0))

    def test_gauges_and_counters(self):
        values, tokens = metrics._parse(PROBE)
        self.assertEqual(tokens, 528019)
        self.assertEqual(values['cards'][1], dict(util=100, used=43383, total=46068, watts=245))
        self.assertEqual(values['cache'], 5.6)
        self.assertEqual((values['running'], values['waiting'], values['preemptions']), (16, 2, 3))

    @patch.dict(os.environ, {'CUBEBI_GPU_HOSTS': 'one.example,two.example'})
    def test_parallel_probes_with_one_timeout(self):
        both_running = threading.Barrier(2, timeout=2)

        def probe(cmd, **options):
            self.assertIn('-oBatchMode=yes', cmd)
            self.assertIn('-oStrictHostKeyChecking=yes', cmd)
            self.assertLessEqual(options['timeout'], 5)
            both_running.wait()
            if 'one.example' in cmd:
                raise subprocess.TimeoutExpired('ssh', 4)
            return PROBE

        with patch.object(subprocess, 'check_output', side_effect=probe):
            _, gpus = metrics.Metrics().sample()
        self.assertEqual([gpu['name'] for gpu in gpus], ['GPU-0', 'GPU-1'])
        self.assertTrue(gpus[0]['error'])
        self.assertIsNone(gpus[0]['waiting'])
        self.assertFalse(gpus[1]['error'])
        self.assertEqual(len(gpus[1]['cards']), 2)
        json.dumps(gpus, allow_nan=False)

    @patch.dict(os.environ, {'CUBEBI_GPU_HOSTS': 'one.example'})
    def test_rate_restarts_after_counter_reset_and_probe_error(self):
        samples = [(({}, 100), 10), (({}, 310), 12), (({}, 5), 15), None, (({}, 500), 17)]
        with patch.object(metrics, '_read', side_effect=samples):
            source = metrics.Metrics()
            rates = [source.sample()[1][0]['tps'] for _ in samples]
        self.assertEqual(rates, [None, 105, None, None, None])

    @patch.object(subprocess, 'check_output')
    def test_invalid_ssh_destination_never_runs(self, run):
        for host in ('-V', '-oProxyCommand=bad', 'one example', 'bad;id', ''):
            self.assertIsNone(metrics._read(host))
        run.assert_not_called()

    @patch.object(subprocess, 'check_output')
    def test_invalid_readings_are_unavailable(self, run):
        for sample in ('', PROBE.split('vllm:num_preemptions_total')[0],
                       PROBE.replace('16.0', 'NaN'), PROBE.replace('245.00', 'Inf'),
                       PROBE.replace('40427', '99999'), PROBE + 'vllm:num_requests_running 3'):
            run.return_value = sample
            self.assertIsNone(metrics._read('one.example'))


if __name__ == '__main__':
    unittest.main()
