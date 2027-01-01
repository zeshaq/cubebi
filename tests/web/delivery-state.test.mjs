import assert from 'node:assert/strict';
import test from 'node:test';
import { deliveryCalendar, deliveryState, manualState, pollDelay } from '../../web/client/src/components/deliveryState.js';

test('a saved delivery keeps its calendar and a broken calendar can be removed', () => {
  const day = { every: 'day', time: '09:00', timeZone: 'Asia/Dhaka' };
  for (const form of [day, { ...day, every: 'week', days: [1, 5] }, { ...day, every: 'month', day: 31 }]) {
    assert.deepEqual(deliveryCalendar(form), form);
  }
  for (const form of [null, {}, { ...day, every: 'hour' }, { ...day, every: 'week', days: 1 },
    { ...day, every: 'week', days: [] }, { ...day, every: 'week', days: [2, 1] },
    { ...day, every: 'month', day: 32 }, { ...day, time: '25:00' }, { ...day, timeZone: ' ' }]) {
    assert.equal(deliveryCalendar(form), null);
  }
});

const active = {
  state: 'active', nextRunAt: '2026-12-29T09:00:00Z', reason: null,
  busy: false, recent: false, manual: null,
};

test('a shared dashboard explains the longer wait for another manual run', () => {
  const recent = { ...active, recent: true };
  assert.match(deliveryState(recent).reason, /after a minute/);
  const shared = deliveryState({ ...recent, readerId: 21 });
  assert.equal(shared.canRun, false);
  assert.match(shared.reason, /five minutes/);
});

test('only the accepted manual request can supply its result', () => {
  const saved = { ...active, lastStatus: 'ok' };
  assert.deepEqual(manualState(saved, 'mine'), { status: null, pending: true });
  saved.manual = { requestId: 'other', status: 'failed' };
  assert.deepEqual(manualState(saved, 'mine'), { status: null, pending: true });
  for (const status of ['ok', 'failed', 'refused', 'missed']) {
    saved.manual = { requestId: 'mine', status };
    assert.deepEqual(manualState(saved, 'mine'), { status, pending: false });
  }
});

test('a missed schedule is separate from an overlapping manual run', () => {
  for (const status of ['queued', 'running', 'waiting', 'held', 'ok']) {
    const saved = { ...active, lastStatus: 'missed', manual: { requestId: 'mine', status } };
    assert.equal(deliveryState(saved).missedSchedule, true);
    assert.deepEqual(manualState(saved, 'mine'), { status, pending: status !== 'ok' });
    if (status !== 'ok') assert.equal(deliveryState(saved).canRun, false);
  }
  assert.equal(deliveryState({ ...active, lastStatus: 'missed', manual: { status: 'missed' } }).missedSchedule, false);
});

test('paused and stopped schedules hide the next run and explain why runs are blocked', () => {
  for (const [state, reason, message] of [
    ['paused', 'admin', /admin paused/i],
    ['paused', null, /no reason/i],
    ['stopped', 'failures', /repeated failures/i],
  ]) {
    const view = deliveryState({ ...active, state, reason, recent: true });
    assert.equal(view.nextRunAt, null);
    assert.equal(view.canRun, false);
    assert.match(view.reason, message);
  }
  assert.equal(deliveryState(null).canRun, false);
});

test('refresh can clear busy and recent restrictions without changing the next run', () => {
  for (const flag of ['busy', 'recent']) {
    const view = deliveryState({ ...active, [flag]: true });
    assert.equal(view.canRun, false);
    assert.match(view.reason, /refresh/i);
    assert.equal(view.nextRunAt, active.nextRunAt);
  }
  assert.equal(deliveryState(active).canRun, true);
});

test('closing the dialog interrupts the delay and skips further waits', async () => {
  const controller = new AbortController();
  const waiting = pollDelay(controller.signal, 30_000);
  controller.abort();
  await waiting;
  await pollDelay(controller.signal, 30_000);
});
