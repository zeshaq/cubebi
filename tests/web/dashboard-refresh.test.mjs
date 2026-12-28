import { test } from 'node:test';
import assert from 'node:assert/strict';
import { scheduleRefresh } from '../../web/client/src/components/dashboard/refresh.js';
import { layoutAfter } from '../../web/client/src/components/dashboard/layoutChanges.js';
import { dashboardFile, readDashboardFile } from '../../web/client/src/components/dashboardFile.js';

function setup(seconds, read, random = () => 0) {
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
    stop: scheduleRefresh(seconds, read, page, clock, random),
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

test('each view staggers its first read by 0 to 5000 ms and then uses the full interval', async () => {
  const calls = [];
  const samples = [0, 0.5, 1 - Number.EPSILON];
  const views = samples.map((_, i) => setup(60, () => calls.push(i), () => samples[i]));
  async function advance(ms) {
    await Promise.all(views.map(view => view.advance(ms)));
  }
  await advance(59999);
  assert.deepEqual(calls, []);
  await advance(1);
  await advance(2499);
  assert.deepEqual(calls, [0]);
  await advance(1);
  await advance(2499);
  assert.deepEqual(calls, [0, 1]);
  await advance(1);
  assert.deepEqual(calls, [0, 1, 2]);
  await advance(54999);
  assert.deepEqual(calls, [0, 1, 2]);
  await advance(1);
  await advance(2500);
  await advance(2500);
  assert.deepEqual(calls, [0, 1, 2, 0, 1, 2]);
  views.forEach(view => view.stop());
});

test('resuming before the first read keeps its deadline and stopping cancels the wait', async () => {
  let count = 0;
  const clock = setup(60, () => count++, () => 0.5);
  await clock.advance(60000);
  clock.visible(false);
  await clock.advance(2000);
  clock.visible(true);
  await clock.advance(499);
  assert.equal(count, 0);
  await clock.advance(1);
  assert.equal(count, 1);
  clock.visible(false);
  await clock.advance(180000);
  clock.visible(true);
  await clock.advance(2499);
  clock.stop();
  assert.equal(clock.pending(), false);
  await clock.advance(1);
  assert.equal(count, 1);
});

test('simultaneously resumed views spread overdue reads and catch up only once', async () => {
  const calls = [];
  const early = setup(60, () => calls.push('early'));
  const late = setup(60, () => calls.push('late'), () => 1 - Number.EPSILON);
  for (const view of [early, late]) {
    view.visible(false);
    await view.advance(360000);
    view.visible(true);
  }
  await early.advance(0);
  await late.advance(4999);
  assert.deepEqual(calls, ['early']);
  await late.advance(1);
  await late.advance(59999);
  assert.deepEqual(calls, ['early', 'late']);
  await late.advance(1);
  assert.deepEqual(calls, ['early', 'late', 'late']);
  early.stop();
  late.stop();
});

test('a quick resume waits for the aborted read to settle before catching up', async () => {
  let finish;
  let count = 0;
  const clock = setup(60, () => {
    if (++count === 1) return new Promise(resolve => { finish = resolve; });
  }, () => 0.5);
  const first = clock.advance(62500);
  clock.visible(false);
  clock.visible(true);
  await clock.advance(3000);
  assert.equal(count, 1);
  finish();
  await first;
  await clock.advance(0);
  assert.equal(count, 2);
  clock.stop();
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
