import { test } from 'node:test';
import assert from 'node:assert/strict';
import { notice } from '../../web/client/src/components/inbox/notices.js';
import { unreadRefresh } from '../../web/client/src/components/inbox/unreadRefresh.js';

const failed = (detail, extra = {}) => ({
  id: 9, count: 1, kind: 'job_failed', updatedAt: '2026-12-24T00:00:00Z', readAt: null,
  object: null, detail, ...extra,
});

test('job_failed notices have no link and use the job kind and reason labels', () => {
  for (const kind of ['report.run', 'alert', 'delivery']) {
    const result = notice(failed({ runId: 42, reason: 'provider', kind }));
    assert.equal(result.href, undefined);
    assert.match(result.title, /failed$/i);
    assert.notEqual(result.title, 'Notification');
    assert.equal(typeof result.caption, 'string');
    assert.match(result.caption, /42/);
  }
});

test('malformed job_failed notices fall back without leaking detail or object names', () => {
  const cases = [
    failed(null),
    failed(undefined),
    failed([]),
    failed({ runId: 0, reason: 'provider', kind: 'alert' }),
    failed({ runId: '42', reason: 'provider', kind: 'alert' }),
    failed({ runId: 1.5, reason: 'provider', kind: 'alert' }),
    failed({ runId: 42, reason: '', kind: 'alert' }),
    failed({ runId: 42, reason: 42, kind: 'alert' }),
    failed({ runId: 42, reason: 'provider', kind: 'report' }),
    failed({ runId: 42, reason: 'provider', kind: 'constructor' }),
  ];
  for (const item of cases) {
    const result = notice(item);
    assert.deepEqual(result, { title: 'Notification' });
  }
  const withObject = notice(failed({ runId: 42, reason: 'provider', kind: 'alert' },
    { object: { kind: 'report', id: 999, name: 'Secret' } }));
  assert.equal(withObject.href, undefined);
  assert.doesNotMatch(JSON.stringify(withObject), /Secret|999/);
});

test('direct shares keep their link semantics', () => {
  const shared = notice({ kind: 'shared', count: 2, object: { kind: 'report', id: 7, name: 'Q3' } });
  assert.equal(shared.href, '#/reports/7');
  assert.match(shared.caption, /2 times/);
  assert.equal(notice({ kind: 'shared', count: 1, object: null }).href, undefined);
});


function refreshes(t) {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 0 });
  t.mock.getter(globalThis, 'performance', () => ({ now: Date.now }));
  const calls = [];
  return { ...unreadRefresh(() => calls.push(Date.now())), calls, tick: ms => t.mock.timers.tick(ms) };
}

test('quick dashboard visits share the next count, with no polling or moving deadline', t => {
  const { navigate, calls, tick } = refreshes(t);
  navigate('#/dashboards');
  tick(30);
  navigate('#/dashboards/7?view=one');
  tick(9969);
  navigate('#/dashboards');
  assert.deepEqual(calls, [0]);
  tick(1);
  assert.deepEqual(calls, [0, 10000]);
  tick(11000);
  assert.deepEqual(calls, [0, 10000]);
  navigate('#/dashboards/8');
  assert.deepEqual(calls, [0, 10000, 21000]);
});

test('inbox navigation, tab focus or an inbox change refresh immediately and cancel the pending count', t => {
  const { now, navigate, cancel, calls, tick } = refreshes(t);
  now();
  navigate('#/dashboards');
  tick(10);
  navigate('#/inbox');
  navigate('#/dashboards/1');
  tick(20);
  now();
  tick(11000);
  assert.deepEqual(calls, [0, 10, 30]);
  now();
  navigate('#/dashboards');
  cancel();
  tick(11000);
  assert.deepEqual(calls, [0, 10, 30, 11030]);
});
