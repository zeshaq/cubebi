import { test } from 'node:test';
import assert from 'node:assert/strict';
import { notice } from '../../web/client/src/components/inbox/notices.js';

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
