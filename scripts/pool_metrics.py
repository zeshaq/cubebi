"""Linux utilization and optional, read-only vLLM telemetry for the local pool."""
from concurrent.futures import ThreadPoolExecutor
import math
import os
from pathlib import Path
import re
import subprocess
import time


# Each server runs one tensor-parallel engine. Keep labels, model text and
# unneeded metrics off the dashboard. Only this fixed command runs remotely.
_PROBE = """nvidia-smi --query-gpu=utilization.gpu,memory.used,memory.total,power.draw --format=csv,noheader,nounits &&
echo METRICS &&
curl --noproxy '*' -fsS --max-time 2 http://127.0.0.1:18731/metrics |
grep -E '^vllm:(num_requests_running|num_requests_waiting|kv_cache_usage_perc|generation_tokens_total|num_preemptions_total)[{ ]'"""


def _percent(n, total):
    return round(max(0, min(100, n * 100 / total)), 2) if total else 0


def _cpu():
    # user, nice, system, idle, iowait, irq, softirq, steal.
    # Guest counters already contribute to user and nice.
    with open('/proc/stat') as stream:
        ticks = list(map(int, stream.readline().split()[1:9]))
    return sum(ticks), ticks[3], ticks[4]


def _host(before, after):
    total, idle, wait = [b - a for a, b in zip(before, after)]
    mem = {}
    for line in Path('/proc/meminfo').read_text().splitlines():
        key, value = line.split(':', 1)
        mem[key] = int(value.split()[0])
    return dict(cpu=_percent(total - idle - max(0, wait), total), ioWait=_percent(wait, total),
                ram=_percent(mem['MemTotal'] - mem['MemAvailable'], mem['MemTotal']),
                swap=_percent(mem['SwapTotal'] - mem['SwapFree'], mem['SwapTotal']),
                cores=os.cpu_count() or 1, load=os.getloadavg()[0])


def _number(value):
    n = float(value)
    if not math.isfinite(n) or n < 0:
        raise ValueError('invalid metric')
    return n


def _parse(text):
    rows, metrics = text.split('METRICS\n', 1)
    cards = []
    for line in rows.splitlines():
        util, used, total, watts = map(_number, line.split(','))
        if not total or used > total or util > 100:
            raise ValueError('invalid device reading')
        cards.append(dict(util=util, used=used, total=total, watts=watts))
    data = {}
    for line in metrics.splitlines():
        metric, value = line.rsplit(None, 1)
        key = metric.split('{', 1)[0].removeprefix('vllm:')
        if key in data:
            raise ValueError('expected one engine per server')
        data[key] = _number(value)
    if not cards or data['kv_cache_usage_perc'] > 1:
        raise ValueError('incomplete telemetry')
    return dict(cards=cards, cache=round(data['kv_cache_usage_perc'] * 100, 3),
                running=int(data['num_requests_running']), waiting=int(data['num_requests_waiting']),
                preemptions=int(data['num_preemptions_total'])), data['generation_tokens_total']


def _read(host):
    if not re.fullmatch(r'[A-Za-z0-9][A-Za-z0-9._-]{0,252}', host):
        return None
    try:
        text = subprocess.check_output(
            ['ssh', '-T', '-oBatchMode=yes', '-oConnectTimeout=2', '-oStrictHostKeyChecking=yes',
             '-oClearAllForwardings=yes', '-oForwardAgent=no', host, _PROBE],
            stdin=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=4, text=True)
        return _parse(text), time.monotonic()
    except (OSError, subprocess.SubprocessError, ValueError, KeyError):
        return None


class Metrics:
    """Sample serially. Only hosts listed in CUBEBI_GPU_HOSTS receive probes."""

    def __init__(self):
        hosts = os.getenv('CUBEBI_GPU_HOSTS', '').split(',')
        self.hosts = [host.strip() for host in hosts if host.strip()]
        self.previous = {}
        self.ticks = _cpu()

    def sample(self):
        gpus = []
        if self.hosts:
            with ThreadPoolExecutor(max_workers=8) as pool:
                for i, result in enumerate(pool.map(_read, self.hosts)):
                    name = f'GPU-{i}'
                    if result is None:
                        self.previous.pop(i, None)
                        gpus.append(dict(name=name, cards=[], error=True, tps=None, cache=None,
                                         running=None, waiting=None, preemptions=None))
                        continue
                    (values, tokens), now = result
                    count, start = self.previous.get(i, (tokens, now))
                    self.previous[i] = tokens, now
                    rate = None
                    if now > start and tokens >= count:
                        rate = round((tokens - count) / (now - start), 1)
                    gpus.append(dict(name=name, error=False, tps=rate, **values))
        ticks = _cpu()
        host = _host(self.ticks, ticks)
        self.ticks = ticks
        return host, gpus
