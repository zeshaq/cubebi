import assert from 'node:assert/strict';
import test from 'node:test';
import {
  conditionChanged, conditionFields, conditionForm, refreshCondition,
} from '../../web/client/src/components/promptCondition.js';

const data = { aiEnabled: true, reportVersion: 3, conditionMeasures: ['Sales.total', 'Sales.count'] };
const draft = { ...conditionForm(data), enabled: true, value: '0' };
const fields = (edit, source = data) => conditionFields(source, { ...draft, ...edit }, false, 'Explain');

test('unchecked schedules omit both fields even without AI or supported measures', () => {
  for (const source of [data, {}, { aiEnabled: false, conditionMeasures: [] }]) {
    const payload = conditionFields(source, conditionForm(source), true, '');
    assert.deepEqual(payload, {});
    assert.equal(conditionChanged({}, payload), false);
  }
});

test('saved rules round trip independently of key order and numeric formatting', () => {
  for (const rule of [
    { line: 0, is: 'above', kind: 'level' },
    { line: -2.25, is: 'below', kind: 'level' },
    ...['rise', 'fall', 'either'].map(direction => ({ percent: 0.25, direction, kind: 'change' })),
    { kind: 'unusual' },
  ]) {
    const condition = { rule, measure: 'Sales.count' };
    const delivery = { conditionCurrent: true, condition };
    const source = { ...data, delivery };
    const form = conditionForm(source);
    const payload = fields(form, source);
    assert.deepEqual(payload, { reportVersion: 3, condition });
    assert.equal(conditionChanged(delivery, payload), false);
    assert.equal(conditionChanged(delivery, fields({ ...form, measure: 'Sales.total' })), true);
    assert.equal(conditionChanged(delivery, {}), true);
    if (rule.line === 0) {
      assert.equal(conditionChanged(delivery, fields({ ...form, value: '0.00' })), false);
      assert.equal(conditionChanged(delivery, fields({ ...form, choice: 'below' })), true);
      assert.equal(conditionChanged(delivery, fields({ ...form, value: '1' })), true);
    }
  }
});

test('invalid drafts block saving and running without changing channels', () => {
  for (const value of ['', ' ', 'NaN', 'Infinity', '1e999']) {
    assert.equal(fields({ value }), null);
    assert.equal(fields({ choice: 'either', value }), null);
  }
  for (const value of ['0', '-0.5']) assert.equal(fields({ choice: 'rise', value }), null);
  for (const reportVersion of [undefined, 0, -1, 1.5, '3']) {
    assert.equal(fields({ reportVersion }, { ...data, reportVersion }), null);
  }
  assert.equal(fields({ choice: 'unknown' }), null);
  assert.equal(fields({ measure: 'Other' }), null);
  assert.equal(fields({}, { ...data, conditionMeasures: [] }), null);
  assert.equal(fields({}, { ...data, aiEnabled: false }), null);
  assert.equal(conditionFields(data, draft, true, 'Explain'), null);
  assert.equal(conditionFields(data, draft, false, '   '), null);
  assert.equal(conditionChanged({}, null), true);
});

test('stale and damaged conditions require review or explicit removal', () => {
  for (const delivery of [{ conditionCurrent: false }, { conditionCurrent: true },
    { conditionCurrent: true, condition: { measure: 'Sales.total', rule: { kind: 'level', is: 'above', line: null } } }]) {
    const source = { ...data, delivery };
    const form = conditionForm(source);
    assert.equal(form.enabled, true);
    assert.equal(form.measure, '');
    assert.equal(fields(form, source), null);
    const reviewed = fields({ ...form, measure: 'Sales.total', choice: 'unusual' }, source);
    assert.deepEqual(reviewed.condition.rule, { kind: 'unusual' });
    assert.equal(conditionChanged(delivery, reviewed), true);
    assert.deepEqual(fields({ ...form, enabled: false }, source), {});
    assert.equal(conditionChanged(delivery, {}), true);
  }
});

test('refresh preserves edits on the same report but guards a newly stale condition', () => {
  const stale = { ...data, delivery: { conditionCurrent: false } };
  const refreshed = refreshCondition(conditionForm(data), stale);
  assert.equal(refreshed.enabled, true);
  assert.equal(fields(refreshed, stale), null);
  const reviewed = { ...refreshed, measure: 'Sales.count', value: '-1' };
  assert.deepEqual(refreshCondition(reviewed, stale), reviewed);
  const newer = { ...stale, reportVersion: 4 };
  assert.equal(fields(reviewed, newer), null);
  assert.equal(fields(refreshCondition(reviewed, newer), newer), null);
  const current = { ...data, delivery: { conditionCurrent: true, condition: fields({}).condition } };
  const revised = { ...current, reportVersion: 4 };
  assert.equal(fields(refreshCondition(conditionForm(current), revised), revised), null);
  const unsupported = refreshCondition(draft, {});
  assert.equal(unsupported.enabled, true);
  assert.equal(fields(unsupported, {}), null);
});
