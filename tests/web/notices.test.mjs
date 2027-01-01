import { test } from 'node:test';
import assert from 'node:assert/strict';
import { notice } from '../../web/client/src/components/inbox/notices.js';

test('inbox links use only known object kinds with positive numeric IDs', () => {
  const item = { kind: 'shared', count: 3 };
  for (const [kind, route] of [['report','reports'], ['dashboard','dashboards'], ['folder','home']]) {
    const result = notice({ ...item, object: { kind, id: 7, name: 'Q3' } });
    assert.equal(result.href, '#/' + route + '/7');
    assert.match(result.caption, /3 times/);
  }
  for (const object of [null, { kind: 'folder', id: 0 }, { kind: 'report', id: '1/2' }, { kind: 'constructor', id: 1 }]) {
    assert.equal(notice({ ...item, object }).href, undefined);
  }
  assert.equal(notice({ kind: 'future', object: { kind: 'report', id: 2 } }).href, undefined);
});

const answer = {
  kind: 'report_answer', id: 43,
  object: { kind: 'report', id: 12, name: 'Orders' },
};

test('report answers link to the report and use the notice ID for reading', () => {
  for (const item of [answer, { ...answer, detail: null }]) {
    assert.deepEqual(notice(item), {
      title: 'Report answer · Orders', href: '#/reports/12', answerId: 43,
    });
  }
});

test('unavailable report answers omit the name, link and read action', () => {
  const hidden = { title: 'This answer is no longer available.' };
  const { object } = answer;
  for (const id of [undefined, null, '12', 0, -1, 1.5, Number.MAX_SAFE_INTEGER + 1]) {
    assert.deepEqual(notice({ ...answer, id }), hidden);
    assert.deepEqual(notice({ ...answer, object: { ...object, id } }), hidden);
  }
  for (const invalid of [null, undefined, { ...object, expired: true }, { ...object, kind: 'dashboard' },
    { ...object, name: '' }, { ...object, name: ' ' }, { ...object, name: null }]) {
    assert.deepEqual(notice({ ...answer, object: invalid }), hidden);
  }
  assert.deepEqual(notice({ ...answer, expired: true }), hidden);
  assert.deepEqual(notice({ ...answer, detail: { answer: 'private' } }), hidden);
});

const ready = {
  kind: 'dashboard_ready',
  object: { kind: 'dashboard', id: 12, name: 'Orders' },
  detail: { view: 'range=last%207%20days&region=East' },
};

test('dashboard links preserve the encoded view and omit an empty query', () => {
  for (const view of ['', ready.detail.view, "x=._~!*'()%-", 'a'.repeat(8000)]) {
    assert.deepEqual(notice({ ...ready, detail: { view } }), {
      title: 'Dashboard ready · Orders',
      href: '#/dashboards/12' + (view ? '?' + view : ''),
    });
  }
});

test('unavailable or malformed dashboard deliveries hide the name and view', () => {
  const hidden = { title: 'This dashboard is no longer available.' };
  const { object, detail } = ready;
  assert.deepEqual(notice({ ...ready, expired: true }), hidden);
  for (const invalid of [null, undefined, { ...object, expired: true }, { ...object, kind: 'report' },
    { ...object, id: '12' }, { ...object, id: 0 }, { ...object, id: 1.5 },
    { ...object, id: Number.MAX_SAFE_INTEGER + 1 }, { ...object, name: ' ' }, { ...object, name: null }]) {
    assert.deepEqual(notice({ ...ready, object: invalid }), hidden);
  }
  for (const invalid of [null, undefined, {}, { ...detail, expired: true }, { view: null }, { view: [] },
    { view: 'a'.repeat(8001) }, { view: 'a#b' }, { view: '?a' }, { view: 'a/b' }, { view: 'a b' }]) {
    assert.deepEqual(notice({ ...ready, detail: invalid }), hidden);
  }
});

const fired = {
  kind: 'alert_fired',
  object: { kind: 'report', id: 8, name: 'Quarterly sales' },
  detail: { measure: 'Revenue', rule: { kind: 'level', is: 'above', line: 10 }, numbers: { value: 12 } },
};

test('daily alerts link to the report and describe the size and direction of the match', () => {
  const change = { kind: 'change', direction: 'either', percent: 10 };
  const unusual = { kind: 'unusual' };
  for (const [rule, numbers, text] of [
    [fired.detail.rule, { value: 12 }, '2 above the threshold'],
    [{ kind: 'level', is: 'below', line: 10 }, { value: 7 }, '3 below the threshold'],
    [change, { value: 112, percent: 12 }, '12% rise · 2 percentage points above the required change'],
    [{ ...change, direction: 'fall' }, { value: 89, percent: -11 }, '11% fall · 1 percentage point above the required change'],
    [change, { value: 90, percent: -10 }, '10% fall · Met the required change exactly'],
    [unusual, { value: 15, low: 5, high: 12 }, '3 above the usual range'],
    [unusual, { value: 4, low: 5, high: 12 }, '1 below the usual range'],
  ]) {
    assert.deepEqual(notice({ ...fired, detail: { measure: 'Revenue', rule, numbers, raw: 'private' } }), {
      title: 'Alert · Quarterly sales', caption: 'Revenue · ' + text, href: '#/reports/8',
    });
  }
});

test('inaccessible, expired or malformed alerts reveal neither report nor details', () => {
  const hidden = { title: 'This alert is no longer available.' };
  const { object, detail } = fired;
  for (const invalid of [null, undefined, { ...object, kind: 'dashboard' }, { ...object, id: '8' },
    { ...object, id: 0 }, { ...object, id: 1.5 }, { ...object, name: ' ' }, { ...object, name: null }]) {
    assert.deepEqual(notice({ ...fired, object: invalid }), hidden);
  }
  assert.deepEqual(notice({ ...fired, expired: true }), hidden);
  assert.deepEqual(notice({ ...fired, kind: 'unknown' }), { title: 'Notification' });
  for (const invalid of [null, undefined, [], {}, { ...detail, expired: true }, { ...detail, measure: ' ' },
    { ...detail, measure: {} }, { ...detail, rule: null }, { ...detail, rule: { kind: 'future' } },
    { ...detail, rule: { ...detail.rule, is: 'below' } }, { ...detail, numbers: null },
    { ...detail, numbers: { value: '12' } }, { ...detail, numbers: { value: Infinity } },
    { ...detail, numbers: { value: 10 } },
    { ...detail, rule: { kind: 'unusual' }, numbers: { value: 12, low: 8 } },
    { ...detail, rule: { kind: 'unusual' }, numbers: { value: 12, low: 8, high: 7 } },
    { ...detail, rule: { kind: 'unusual' }, numbers: { value: 12, low: 8, high: 15 } },
  ]) {
    assert.deepEqual(notice({ ...fired, detail: invalid }), hidden);
  }
  const rule = { kind: 'change', direction: 'rise', percent: 10 };
  for (const numbers of [{ value: 12 }, { percent: 12 }, { value: 12, percent: -12 },
    { value: 12, percent: 9 }, { value: 12, percent: '12' }]) {
    assert.deepEqual(notice({ ...fired, detail: { ...detail, rule, numbers } }), hidden);
  }
});

test('a private question has no object or prompt on the Inbox list', () => {
  const item = { kind: 'chat_answer', available: true, id: 12, object: null };
  assert.deepEqual(notice(item), { title: 'Scheduled question answered', answerId: 12 });
  for (const edit of [{ id: '12' }, { available: false }, { available: 1 }, { expired: true },
    { object: { kind:'report', name:'Private' } }, { detail: { prompt:'Private' } }]) {
    assert.deepEqual(notice({ ...item, ...edit }), { title: 'This answer is no longer available.' });
  }
});

test('only an explicitly available summary on a current dashboard can be opened', () => {
  const row = { ...ready, id: 7, summaryAvailable: true };
  assert.deepEqual(notice(row), { ...notice(ready), answerId: 7 });
  for (const invalid of [{ id: 0 }, { id: '7' }, { id: 1.5 }, { summaryAvailable: 'true' },
    { summaryAvailable: false }, { expired: true }, { object: null }, { detail: { view: '#' } }]) {
    assert.equal(notice({ ...row, ...invalid }).answerId, undefined);
  }
});
