#!/usr/bin/env python3
"""Read-only loopback monitor for the CubeBI development pool."""
import argparse
from collections import deque
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import os
from pathlib import Path
import re
import runpy
import secrets
from statistics import median
import subprocess
import threading
import time

from pool_metrics import Metrics

HERE = Path(__file__).resolve().parent
pool = runpy.run_path(str(HERE / 'builder-pool.py'))
ROOT = pool['main_tree'](HERE.parent)
DATA = ROOT / '.git' / 'cubebi-pool'


def events(path):
    rows = []
    if path.exists():
        with path.open() as stream:
            for line in stream:
                try:
                    row = json.loads(line)
                except ValueError:  # ignore incomplete final writes
                    continue
                if row['event'] == 'batch' or (rows and rows[-1]['event'] == 'end'):
                    rows.clear()
                rows.append(row)
    return rows


def summarize(rows, now):
    jobs, pending, tasks = {}, {}, set()
    reviews, wait, durations = [], [], {'builder': [], 'test': []}
    durations['reviewer'] = []
    failed = dict(builder=0, test=0, reviewer=0)
    rework = 0
    for row in rows:
        action, stamp = row['event'], row['time']
        slot = row.get('slot')
        if action == 'queue':
            jobs[row['job']] = dict(kind=row['kind'], queued=stamp, pid=row.get('pid'))
        elif action == 'review':
            if slot in pending:
                reviews.append(stamp - pending.pop(slot))
                rework += row['result'] != 'accepted'
        elif action == 'merged':
            tasks.update(row['tasks'])
        elif action == 'end':
            now = stamp
        elif row.get('job') in jobs:
            job = jobs[row['job']]
            kind = job['kind']
            if action == 'start':
                job.update(start=stamp, slot=slot)
                if kind == 'test':
                    wait.append(stamp - job['queued'])
            elif action in ('finish', 'failure'):
                jobs.pop(row['job'])
                if action == 'failure':
                    failed[kind] += 1
                elif 'start' in job:
                    durations[kind].append(stamp - job['start'])
                    if kind == 'builder':
                        pending[slot] = stamp
    for key, job in list(jobs.items()):
        if job['pid'] and not Path(f"/proc/{job['pid']}").exists():
            failed[job['kind']] += 1
            del jobs[key]
    queued = [j['queued'] for j in jobs.values() if j['kind'] == 'test' and 'start' not in j]
    def middle(values):
        return round(median(values), 2) if values else None
    active = sum(j['kind'] == 'reviewer' and 'start' in j for j in jobs.values())
    stats = dict(ended=bool(rows and rows[-1]['event'] == 'end'), built=len(durations['builder']), failed=failed['builder'], review=len(pending),
                 reviewers=active, advised=len(durations['reviewer']), adviceMedian=middle(durations['reviewer']),
                 adviceFailed=failed['reviewer'], reviewed=len(reviews),
                 tested=len(durations['test']), testFailed=failed['test'], queued=len(queued),
                 queueAge=now-min(queued, default=now), reviewAge=now-min(pending.values(), default=now),
                 reviewMedian=middle(reviews), buildMedian=middle(durations['builder']),
                 testMedian=middle(durations['test']), queueMedian=middle(wait), rework=rework,
                 merged=len(tasks), hours=max(0, now-rows[0]['time'])/3600 if rows else 0)
    usage = list(pool['usage_report'](rows).values())
    stats['limit'] = pool['DEFAULT_LIMIT']
    stats['tokens'] = {k: sum(u[k] for u in usage) for k in (*pool['TOKEN_FIELDS'], 'missing', 'attempts')}
    return stats, pending


def roadmap(folder):
    todo, done = {}, set()
    for path in folder.glob('phase-*.md'):
        for line in path.read_text().splitlines():
            if not re.match(r'^\| \d+\.\d+\.\d+ \|', line):
                continue
            fields = [s.strip() for s in line.split('|')]
            if '☐' in line:
                todo[fields[1]] = fields[-3]
            elif '✅' in line or 'PR #' in line or 'initial commit' in line:
                done.add(fields[1])
    # Only explicit, fully satisfied prerequisites. This does not detect file conflicts.
    ready = sum(not deps or all(d.strip() in done for d in deps.split(',')) for deps in todo.values())
    return dict(open=len(todo), ready=ready)


def ci():
    try:
        data = subprocess.check_output(['gh', 'run', 'list', '--limit', '20', '--json',
            'workflowName,status,conclusion,createdAt'], cwd=ROOT, timeout=8, stderr=subprocess.DEVNULL)
        runs = [r for r in json.loads(data) if r['workflowName'].startswith('CI ')]
        from datetime import datetime
        pending = [datetime.fromisoformat(r['createdAt'].replace('Z', '+00:00')).timestamp()
                   for r in runs if r['status'] != 'completed']
        return dict(pending=len(pending), failed=sum(r['conclusion'] in ('failure','timed_out') for r in runs),
                    passed=sum(r['conclusion']=='success' for r in runs),
                    age=max(0, time.time()-min(pending)) if pending else 0)
    except (OSError, ValueError, KeyError, subprocess.SubprocessError):
        return None


def locked():
    # Observing /proc avoids acquiring a slot ahead of a real job.
    with open('/proc/locks') as stream:
        return {line.split()[5] for line in stream if ' FLOCK ' in line and '->' not in line}


def busy(path, locks):
    try:
        stat = path.stat()
        return f'{os.major(stat.st_dev):02x}:{os.minor(stat.st_dev):02x}:{stat.st_ino}' in locks
    except FileNotFoundError:
        return False


def slots(rows, now, pending):
    locks = locked()
    result = []
    for kind, numbers in [('builder', pool['BUILDERS']), ('test', pool['WORKERS'])]:
        group = []
        for n in numbers:
            last = next((r for r in reversed(rows) if r.get('kind') == kind and r.get('slot') == n), {})
            age = None
            path = DATA / f'{kind}-{n}'
            if busy(path, locks):
                state = 'running'
                if last.get('event') == 'start':
                    age = now-last['time']
            elif last.get('event') in ('failure', 'start'):
                state = 'failed'
            elif kind == 'builder' and n in pending:
                state, age = 'review', now-pending[n]
            else:
                state = 'idle'
                if kind == 'builder':
                    tree = ROOT.with_name(f'{ROOT.name}-builder{n:02d}')
                    if tree.is_symlink() or not (tree / '.git').is_file():
                        state = 'unavailable'
                    elif pool['git'](tree, 'status', '--porcelain', '--ignored'):
                        state = 'review'
                elif not pool['worker_ready'](ROOT, n):
                    state = 'unavailable'
            entry = dict(id=n, state=state, age=age)
            if kind == 'builder':
                entry['route'] = last.get('model', pool['MODELS']['low']) if state != 'idle' else pool['MODELS']['low']
            group.append(entry)
        result.append(group)
    return result


def collect(server):
    metrics = Metrics()
    history = deque(maxlen=120)
    last_ci = 0
    checks = None
    while True:
        begin = time.monotonic()
        try:
            if begin-last_ci >= 60:
                checks = ci()
                last_ci = begin
            host = metrics.sample()
            now = time.time()
            rows = events(DATA / 'events.jsonl')
            stats, pending = summarize(rows, now)
            builders, workers = slots(rows, now, pending)
            stats.update(roadmap(ROOT / 'docs/roadmap'), ci=checks)
            history.append(dict(time=now, cpu=host['cpu'], running=sum(b['state']=='running' for b in builders),
                                queued=stats['queued'], built=stats['built']))
            info = dict(time=now, batch=rows[0].get('name') if rows else None, builders=builders, workers=workers,
                        pipeline=stats, host=host, history=list(history))
            server.snapshot = json.dumps(info, allow_nan=False).encode()
        except (ValueError, RuntimeError, KeyError, OSError, subprocess.SubprocessError) as error:
            print('Sample unavailable:', type(error).__name__, flush=True)
            server.snapshot = None
        time.sleep(max(.5, 5-(time.monotonic()-begin)))


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def do_GET(self):
        if self.headers.get('Host') not in ('127.0.0.1:%s' % self.server.server_port,
                                            'localhost:%s' % self.server.server_port):
            return self.send_error(403)
        nonce = secrets.token_hex(16)
        if self.path == '/':
            data = (HERE / 'pool-dashboard.html').read_bytes().replace(b'__NONCE__', nonce.encode())
            kind = 'text/html'
        elif self.path == '/api/status':
            data = self.server.snapshot
            if data is None:
                return self.send_error(503)
            kind = 'application/json'
        else:
            return self.send_error(404)
        self.send_response(200)
        self.send_header('Content-Type', kind+'; charset=utf-8')
        self.send_header('Content-Length', str(len(data)))
        self.send_header('Cache-Control', 'no-store')
        self.send_header('X-Content-Type-Options', 'nosniff')
        self.send_header('Content-Security-Policy', "default-src 'none'; frame-ancestors 'none'; base-uri 'none'; "
                         f"style-src 'unsafe-inline'; script-src 'nonce-{nonce}'; connect-src 'self'; img-src data:")
        self.end_headers()
        self.wfile.write(data)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--port', type=int, default=18732)
    server = ThreadingHTTPServer(('127.0.0.1', parser.parse_args().port), Handler)
    server.snapshot = None
    threading.Thread(target=collect, args=(server,), daemon=True).start()
    server.serve_forever()
