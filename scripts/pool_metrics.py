"""Linux utilization for the local builder pool dashboard."""
import os
from pathlib import Path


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


class Metrics:
    def __init__(self):
        self.ticks = _cpu()

    def sample(self):
        ticks = _cpu()
        host = _host(self.ticks, ticks)
        self.ticks = ticks
        return host
