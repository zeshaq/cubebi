"""Offline dashboard, advisor and automatic handoff tests."""
import json
from pathlib import Path
import runpy
import sys
import tempfile
import unittest
from unittest.mock import patch

SCRIPTS = Path(__file__).resolve().parents[1] / 'scripts'
sys.path.insert(0, str(SCRIPTS))
import pool_review
dashboard = runpy.run_path(str(SCRIPTS / 'pool-dashboard.py'))


class Dashboard(unittest.TestCase):
    def test_builder_slots_use_codex(self):
        slots = dashboard['slots']
        with patch.dict(slots.__globals__, locked=lambda: set(), busy=lambda *_: True):
            builders, workers = slots([], 10, {})
        self.assertEqual([b['route'] for b in builders], ['gpt-6.2-sol'] * 32)
        self.assertTrue(all('route' not in worker for worker in workers))

    def test_batch(self):
        rows = [dict(event='batch', time=0)]
        for i, kind in enumerate(['builder', 'test', 'reviewer']):
            for event, stamp in [('queue', 1), ('start', 3), ('finish', 9)]:
                rows.append(dict(event=event, time=stamp, job=i, slot=1, kind=kind))
        rows.extend([dict(event='review', slot=1, result='reworked', time=15),
                     dict(event='merged', tasks=['1.2.3', '1.2.3'], time=16),
                     dict(event='end', time=3600)])
        stats, pending = dashboard['summarize'](rows, 5000)
        self.assertFalse(pending)
        self.assertEqual([stats[k] for k in ('hours', 'rework', 'queueMedian', 'reviewMedian',
                                           'buildMedian', 'advised', 'tested', 'merged')],
                         [1, 1, 2, 6, 6, 1, 1, 1])

    def test_queue(self):
        rows = [dict(event='queue', job=1, kind='test', time=1, pid=999999999),
                dict(event='queue', job=2, kind='test', time=4)]
        stats, _ = dashboard['summarize'](rows, 10)
        self.assertEqual((stats['queued'], stats['queueAge'], stats['testFailed']), (1, 6, 1))

    def test_events(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / 'events'
            path.write_text('{"event":"batch"}\n{"event":"end"}\n{"event":"batch","name":"next"}\n{')
            self.assertEqual(dashboard['events'](path), [dict(event='batch', name='next')])

    def test_prerequisites(self):
        with tempfile.TemporaryDirectory() as tmp:
            (Path(tmp) / 'phase-1.md').write_text(
                '| 1.1.1 | ✅ | | |\n| 1.1.2 | ☐ | 1.1.1 | |\n| 1.1.3 | ☐ | 1.1.2 | |\n')
            self.assertEqual(dashboard['roadmap'](Path(tmp)), dict(open=2, ready=1))

    def test_handoff(self):
        main = dashboard['pool']['main']
        root = main.__globals__['ROOT']
        with patch.object(sys, 'argv', ['pool', 'review', 'accepted', '1', '--ref', 'branch']), \
             patch.dict(main.__globals__, main_tree=lambda r: r, record=lambda *a, **kw: None,
                        commit=lambda r, ref: 'pinned', test_commit=self.handoff):
            self.root = root
            main()
        self.assertEqual(self.called, (root, 'pinned', False, 5400))

    def handoff(self, *args):
        self.called = args

    def test_advisory_command(self):
        main = dashboard['pool']['main']
        root = main.__globals__['ROOT']
        with patch.object(sys, 'argv', ['pool', 'advise', 'base', 'head']), \
             patch.dict(main.__globals__, main_tree=lambda r: r, commit=lambda r, ref: ref), \
             patch.object(pool_review.subprocess, 'run') as check, patch.object(pool_review, 'advise') as advise:
            main()
        self.assertEqual(check.call_args.args[0], ['scripts/check-secrets.sh', '--range', 'base..head'])
        advise.assert_called_once_with(root, 'base', 'head', main.__globals__['tracked'])

    def test_partial_review_reports_success_and_fails_batch(self):
        from contextlib import nullcontext
        def review(diff, fd):
            if diff == b'bad':
                raise RuntimeError('missing')
            return 'CLEAN'
        with patch.object(pool_review, 'patches', return_value=[b'bad', b'good']), \
             patch.object(pool_review, 'review', review), patch('builtins.print') as output:
            with self.assertRaisesRegex(RuntimeError, 'group 1'):
                pool_review.advise('.', 'a', 'b', lambda *args: nullcontext((1, 7)))
        output.assert_any_call('Group 2, reviewer 1', '"CLEAN"', flush=True)

    def test_local_reviewer(self):
        reply = dict(is_error=False, subtype='success', result='CLEAN', modelUsage={'claude-opus-5-6': {}})
        with patch.object(pool_review.subprocess, 'check_output', return_value=json.dumps(reply)) as run:
            self.assertEqual(pool_review.review(b'private patch', 7), 'CLEAN')
        args = run.call_args.args[0]
        self.assertEqual(args[0], 'claude')
        for flag, value in [('--model', 'claude-opus-5-6'), ('--effort', 'high'), ('--tools', '')]:
            self.assertEqual(args[args.index(flag) + 1], value)
        for flag in ['--safe-mode', '--strict-mcp-config', '--no-session-persistence']:
            self.assertIn(flag, args)
        self.assertNotIn('private patch', ' '.join(args))
        self.assertEqual(run.call_args.kwargs['input'], b'private patch')
        self.assertEqual(run.call_args.kwargs['pass_fds'], (7,))

    def test_no_fallback_or_empty_review(self):
        reply = dict(is_error=False, subtype='success', result='CLEAN', modelUsage={pool_review.MODEL: {}})
        for fields in [dict(is_error=True), dict(result=' '), dict(modelUsage={}),
                       dict(modelUsage={'different-model': {}}), dict(subtype='error')]:
            with patch.object(pool_review.subprocess, 'check_output', return_value=json.dumps(reply | fields)):
                with self.assertRaises(RuntimeError):
                    pool_review.review(b'patch', 7)
        with patch.object(pool_review.subprocess, 'check_output', side_effect=FileNotFoundError):
            with self.assertRaisesRegex(RuntimeError, 'Claude CLI'):
                pool_review.review(b'patch', 7)

    def test_groups(self):
        small = b'diff --git a/file b/file\n+diff --git unchanged\n'
        large = small + b'+' + b'x' * 47000 + b'\n'
        for diff, expected in [(small * 32, [small * 32]), (large * 2, [large, large])]:
            with patch.object(pool_review.subprocess, 'check_output', return_value=diff):
                self.assertEqual(list(pool_review.patches('.', 'base', 'head')), expected)
        for diff in [b'', large * 9, large + b'x' * 1000, b'Binary files a and b differ']:
            with patch.object(pool_review.subprocess, 'check_output', return_value=diff), self.assertRaises(RuntimeError):
                list(pool_review.patches('.', 'base', 'head'))

    def test_builder_route_and_batch_tokens(self):
        slots = dashboard['slots']
        row = dict(event='start', task='1.2.3', slot=1, time=1, job='x',
                   kind='builder', model='gpt-6.3-astra')
        with patch.dict(slots.__globals__, locked=lambda: set(), busy=lambda *_: True):
            builders, _ = slots([row], 10, {})
        self.assertEqual(builders[0]['route'], 'gpt-6.3-astra')
        stats, _ = dashboard['summarize']([row, dict(row, event='finish', time=5,
                         usage=dict(input_tokens=12, cached_input_tokens=5, output_tokens=4))], 6)
        self.assertEqual(stats['tokens'], dict(attempts=1, missing=0, input_tokens=12,
                                             cached_input_tokens=5, output_tokens=4))


if __name__ == '__main__':
    unittest.main()
