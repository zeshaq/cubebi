import { test } from 'node:test';
import assert from 'node:assert/strict';
import { scheduleRefresh } from '../../web/client/src/components/dashboard/refresh.js';
import { layoutAfter } from '../../web/client/src/components/dashboard/layoutChanges.js';
import { dashboardFile, readDashboardFile } from '../../web/client/src/components/dashboardFile.js';

function setup(seconds, read) {
  const page = new EventTarget();
  let now = 1000;
  let next = null;
  const clock = {
    Date: { now: () => now },
    setTimeout(fn, ms) {
      assert.equal(next, null, 'only one pending read');
      next = { fn, at: now + ms };
      return next;
    },
    clearTimeout(timer) { if (next === timer) next = null; },
  };
  return {
    stop: scheduleRefresh(seconds, read, page, clock),
    visible(value) {
      page.hidden = !value;
      page.dispatchEvent(new Event('visibilitychange'));
    },
    advance(ms) {
      now += ms;
      if (next && next.at <= now) {
        const timer = next;
        next = null;
        return timer.fn();
      }
    },
    pending: () => Boolean(next),
  };
}

test('only dashboard intervals from the schema schedule a read', async () => {
  for (const seconds of [null, 0, 1, 59, 61, '60', 3601, {}, undefined]) {
    assert.equal(setup(seconds, assert.fail).pending(), false);
  }
  for (const seconds of [60, 300, 900, 1800, 3600]) {
    let count = 0;
    const clock = setup(seconds, () => count++);
    await clock.advance(seconds * 1000 - 1);
    assert.equal(count, 0);
    await clock.advance(1);
    assert.equal(count, 1);
    clock.stop();
    assert.equal(clock.pending(), false);
  }
});

test('a hidden document catches up once and does not queue reads while a request is in flight', async () => {
  const calls = [];
  let finish;
  const clock = setup(60, signal => {
    calls.push(signal);
    return new Promise(resolve => { finish = resolve; });
  });
  clock.visible(false);
  await clock.advance(360000);
  assert.equal(calls.length, 0);
  clock.visible(true);
  const first = clock.advance(0);
  await clock.advance(120000);
  assert.equal(calls.length, 1);
  finish();
  await first;
  await clock.advance(59999);
  assert.equal(calls.length, 1);
  const second = clock.advance(1);
  assert.equal(calls.length, 2);
  clock.visible(false);
  assert.equal(calls[1].aborted, true);
  finish();
  await second;
  assert.equal(clock.pending(), false);
  clock.visible(true);
  const third = clock.advance(0);
  clock.stop();
  assert.equal(calls[2].aborted, true);
  finish();
  await third;
  clock.visible(true);
  assert.equal(clock.pending(), false);
});

test('a refresh setting survives unrelated changes and layout file round trips, and can be turned off', () => {
  const base = { crossFilter: true, widgets: [] };
  const saved = layoutAfter(base, { op: 'refresh', value: 900 });
  assert.equal(base.refresh, undefined);
  assert.equal(layoutAfter(saved, { op: 'crossFilter', value: false }).refresh, 900);
  for (const layout of [base, saved, layoutAfter(saved, { op: 'refresh', value: null })]) {
    const file = dashboardFile('Sales', '', layout, []);
    assert.equal(file.settings.refresh, layout.refresh);
    assert.deepEqual(readDashboardFile(JSON.stringify(file), []), { ...layout, timeZone: null });
  }
});

test('changing the refresh interval replaces the previous value without mutating the saved layout', () => {
  const saved = layoutAfter({ widgets: [] }, { op: 'refresh', value: 900 });
  const updated = layoutAfter(saved, { op: 'refresh', value: 300 });
  assert.equal(saved.refresh, 900);
  assert.equal(updated.refresh, 300);
});
