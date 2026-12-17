// The dashboard's pure parts (plan 2.0 package 3): "nothing changed", one change applied again to the dashboard as it now
// is, where focus goes after a removal, the Viewer's mark, the empty tile's sentence and the tile's freshness text. Node's
// built-in test runner, no dependency: node --test 'tests/web/*.test.mjs'

import { test } from 'node:test';
import assert from 'node:assert/strict';

const root = new URL('../../', import.meta.url);
const changes = await import(new URL('web/client/src/components/dashboardChanges.js', root).href);
const format = await import(new URL('web/client/src/format.js', root).href);
const {
  metaUnchanged, requestFor, addLanded, addWidth, focusAfterRemove, viewChanged, emptyMessage, sameThing,
} = changes;
const { freshness, formatClock } = format;

// Made-up objects only: the ids are arbitrary numbers of this file, never rows of a database.
const dash = (over = {}) => ({
  id: 7,
  name: 'Sales',
  description: 'Monthly',
  date_range: 'last 30 days',
  items: [
    { id: 11, width: 1, chart: { id: 101 } },
    { id: 12, width: 2, chart: { id: 102 } },
    { id: 13, width: 1, chart: { id: 103 } },
  ],
  ...over,
});

test('leaving a field as it was changes nothing, and sends nothing', () => {
  const d = dash();
  assert.equal(metaUnchanged(d, 'name', 'Sales'), true);
  assert.equal(metaUnchanged(d, 'name', '  Sales  '), true, 'the name is saved trimmed');
  assert.equal(metaUnchanged(d, 'name', ''), true, 'an emptied name is never sent');
  assert.equal(metaUnchanged(d, 'name', '   '), true);
  assert.equal(metaUnchanged(d, 'description', 'Monthly'), true);
  assert.equal(metaUnchanged(d, 'date_range', 'last 30 days'), true);
  assert.equal(metaUnchanged(dash({ date_range: null }), 'date_range', ''), true, 'no range and the empty choice are the same');
  assert.equal(metaUnchanged(dash({ description: null }), 'description', ''), true);
  assert.equal(metaUnchanged(dash({ name: ' Padded ' }), 'name', ' Padded '), true, 'a stored name with spaces, left as it is');
  for (const [field, value] of [['name', 'Sales 2'], ['description', 'Monthly '], ['description', ''], ['date_range', 'last 7 days'], ['date_range', '']]) {
    assert.equal(metaUnchanged(d, field, value), false, `${field} = ${JSON.stringify(value)}`);
  }
  for (const [field, value] of [['name', 'Sales'], ['description', 'Monthly'], ['date_range', 'last 30 days']]) {
    assert.equal(requestFor(d, { kind: 'meta', field, value }), null, `${field} unchanged builds no request`);
  }
});

test('a field change carries the other two fields as the dashboard holds them now', () => {
  // The date range failed while the description was then saved: "Try again" applies the date range to the dashboard
  // as it now is, so the newer description is kept, never undone by an old body.
  const now = dash({ description: 'Saved later' });
  assert.deepEqual(requestFor(now, { kind: 'meta', field: 'date_range', value: 'last 7 days' }), {
    method: 'PUT', path: '/api/dashboards/7', body: { name: 'Sales', description: 'Saved later', date_range: 'last 7 days' },
  });
  assert.deepEqual(requestFor(now, { kind: 'meta', field: 'date_range', value: '' }).body.date_range, null);
  assert.deepEqual(requestFor(now, { kind: 'meta', field: 'name', value: '  New name ' }).body,
    { name: 'New name', description: 'Saved later', date_range: 'last 30 days' });
  assert.deepEqual(requestFor(dash({ date_range: undefined, description: undefined }), { kind: 'meta', field: 'name', value: 'X' }).body,
    { name: 'X', description: '', date_range: null });
});

test('a move is applied to the order as it is now, and changes nothing at an end', () => {
  const d = dash();
  assert.deepEqual(requestFor(d, { kind: 'move', itemId: 12, dir: -1 }),
    { method: 'PUT', path: '/api/dashboards/7/order', body: { itemIds: [12, 11, 13] } });
  assert.deepEqual(requestFor(d, { kind: 'move', itemId: 12, dir: 1 }).body.itemIds, [11, 13, 12]);
  assert.equal(requestFor(d, { kind: 'move', itemId: 11, dir: -1 }), null, 'the first tile cannot move earlier');
  assert.equal(requestFor(d, { kind: 'move', itemId: 13, dir: 1 }), null, 'the last tile cannot move later');
  // A move of 13 earlier fails; then a move of 11 later is saved, so the order is now [12, 11, 13]. "Try again" moves 13
  // one place earlier in that order, [12, 13, 11], and keeps the saved move (an old body, [11, 13, 12], would undo it).
  const after = dash({ items: [d.items[1], d.items[0], d.items[2]] });
  assert.deepEqual(requestFor(after, { kind: 'move', itemId: 13, dir: -1 }).body.itemIds, [12, 13, 11]);
  assert.throws(() => requestFor(d, { kind: 'move', itemId: 12, dir: 2 }), TypeError);
});

test('width, remove and add', () => {
  const d = dash();
  assert.deepEqual(requestFor(d, { kind: 'width', itemId: 11, width: 2 }),
    { method: 'PUT', path: '/api/dashboards/7/items/11', body: { width: 2 } });
  assert.equal(requestFor(d, { kind: 'width', itemId: 12, width: 2 }), null, 'already that width');
  assert.deepEqual(requestFor(d, { kind: 'remove', itemId: 13 }), { method: 'DELETE', path: '/api/dashboards/7/items/13' });
  assert.equal(requestFor(d, { kind: 'remove', itemId: 99 }), null, 'a tile that is gone is not removed again');
  assert.equal(requestFor(d, { kind: 'width', itemId: 99, width: 2 }), null);
  assert.equal(requestFor(d, { kind: 'move', itemId: 99, dir: 1 }), null);
  assert.deepEqual(requestFor(d, { kind: 'add', chartId: 104, width: 2 }),
    { method: 'POST', path: '/api/dashboards/7/items', body: { chart_id: 104, width: 2 } });
  assert.equal(requestFor(d, { kind: 'add', chartId: 104, width: 5 }).body.width, 1);
  assert.equal(addWidth({ viz: { type: 'kpi' } }), 2);
  assert.equal(addWidth({ viz: { type: 'table' } }), 2);
  assert.equal(addWidth({ viz: { type: 'line' } }), 1);
  assert.equal(addWidth({}), 1);
});

test('requestFor fails closed on what it does not know', () => {
  assert.throws(() => requestFor(dash(), { kind: 'rename' }), TypeError);
  assert.throws(() => requestFor(dash(), { kind: 'meta', field: 'owner', value: 'x' }), TypeError);
  assert.throws(() => requestFor(dash(), null), TypeError);
  assert.throws(() => requestFor({ id: 7 }, { kind: 'remove', itemId: 11 }), TypeError);
});

test('an add stored although its answer was lost shows in the re-read', () => {
  const before = dash();
  const after = dash({ items: [...before.items, { id: 14, width: 1, chart: { id: 101 } }] });
  assert.equal(addLanded(before, after, 101), true);
  assert.equal(addLanded(before, before, 101), false);
  assert.equal(addLanded(before, after, 102), false);
});

test('an error clears only on a later success of the same thing', () => {
  const meta = (field) => ({ kind: 'meta', field, value: 'x' });
  assert.equal(sameThing(meta('date_range'), meta('date_range')), true);
  assert.equal(sameThing(meta('date_range'), meta('description')), false, 'a saved description leaves the date range error');
  assert.equal(sameThing({ kind: 'width', itemId: 11, width: 2 }, { kind: 'width', itemId: 11, width: 1 }), true);
  assert.equal(sameThing({ kind: 'width', itemId: 11, width: 2 }, { kind: 'width', itemId: 12, width: 2 }), false);
  assert.equal(sameThing({ kind: 'move', itemId: 12, dir: 1 }, { kind: 'move', itemId: 12, dir: 1 }), true);
  assert.equal(sameThing({ kind: 'move', itemId: 12, dir: 1 }, { kind: 'move', itemId: 12, dir: -1 }), false,
    'a saved move the other way leaves the failed move and its Try again');
  assert.equal(sameThing({ kind: 'move', itemId: 12, dir: 1 }, { kind: 'width', itemId: 12, width: 2 }), false);
  assert.equal(sameThing({ kind: 'remove', itemId: 12 }, { kind: 'remove', itemId: 12 }), true);
  assert.equal(sameThing({ kind: 'add', chartId: 101, width: 1 }, { kind: 'add', chartId: 101, width: 1 }), true);
  assert.equal(sameThing({ kind: 'add', chartId: 101, width: 1 }, { kind: 'add', chartId: 102, width: 1 }), false);
  assert.equal(sameThing(undefined, meta('name')), false);
});

test('a failed move, a saved move of that tile the other way, then Try again: both kept', () => {
  // [11, 12, 13]: "12 later" fails (its body would have been [11, 13, 12]); "12 earlier" is saved: [12, 11, 13]. Try again
  // applies "12 later" to that order: [11, 12, 13], both moves in effect. The old body would give [11, 13, 12].
  const now = dash({ items: [{ id: 12, width: 1 }, { id: 11, width: 1 }, { id: 13, width: 1 }] });
  assert.deepEqual(requestFor(now, { kind: 'move', itemId: 12, dir: 1 }).body.itemIds, [11, 12, 13]);
});

test('focus after a removal: the next tile, else the previous, else none', () => {
  assert.equal(focusAfterRemove([11, 12, 13], 12), 13, 'middle');
  assert.equal(focusAfterRemove([11, 12, 13], 13), 12, 'last');
  assert.equal(focusAfterRemove([11], 11), null, 'only');
  assert.equal(focusAfterRemove([11, 12, 13], 11), 12, 'first');
});

test("the Viewer's changed view is marked until it equals the saved range", () => {
  assert.equal(viewChanged(undefined, 'last 30 days'), false);
  assert.equal(viewChanged('last 7 days', 'last 30 days'), true);
  assert.equal(viewChanged('last 30 days', 'last 30 days'), false);
  assert.equal(viewChanged(null, null), false);
  assert.equal(viewChanged('', null), false);
  assert.equal(viewChanged(null, 'last 30 days'), true, '"As saved per chart" differs from a saved range');
});

test("an empty tile names the date range only when the query sent carried one", () => {
  const s = { empty: 'No data', emptyRange: 'No data for this date range' };
  assert.equal(emptyMessage({ measures: ['a.b'] }, s), 'No data');
  assert.equal(emptyMessage({ timeDimensions: [{ dimension: 'a.t', granularity: 'month' }] }, s), 'No data');
  assert.equal(emptyMessage({ timeDimensions: [{ dimension: 'a.t', dateRange: 'last 7 days' }] }, s), 'No data for this date range');
  assert.equal(emptyMessage({ timeDimensions: [{ dimension: 'a.t', dateRange: ['2026-01-01', '2026-01-31'] }] }, s), 'No data for this date range');
});

test('freshness: "Data refreshed" from lastRefreshTime, else "Loaded", in the local time zone', () => {
  // The runner's time zone is whatever the process has; the expected text is computed with the same local getters.
  const t = '2026-12-17T08:05:09.000Z';
  const local = new Date(t);
  const two = (n) => String(n).padStart(2, '0');
  const mon = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][local.getMonth()];
  const text = `${mon} ${local.getDate()}, ${two(local.getHours())}:${two(local.getMinutes())}`;
  assert.equal(formatClock(local), text);
  assert.deepEqual(freshness(t, Date.parse('2026-12-17T09:00:00Z')), { text: `Data refreshed ${text}`, iso: t });
  const loaded = Date.parse('2026-12-17T09:00:00Z');
  assert.deepEqual(freshness(null, loaded), { text: `Loaded ${formatClock(new Date(loaded))}`, iso: '2026-12-17T09:00:00.000Z' });
  assert.deepEqual(freshness('not a time', loaded).text.startsWith('Loaded '), true);
  assert.equal(freshness(null, null), null);
});

test('formatClock uses the browser time zone: a fixed zone gives a fixed text', () => {
  // A child process with TZ set proves the text follows the time zone, not UTC.
  return import('node:child_process').then(({ execFileSync }) => {
    const code = `import(${JSON.stringify(new URL('web/client/src/format.js', root).href)}).then((f) => process.stdout.write(f.formatClock(new Date('2026-12-17T08:05:09Z'))))`;
    const run = (tz) => execFileSync(process.execPath, ['--input-type=module', '-e', code], { env: { ...process.env, TZ: tz } }).toString();
    assert.equal(run('UTC'), 'Dec 17, 08:05');
    assert.equal(run('Asia/Dhaka'), 'Dec 17, 14:05');
    assert.equal(run('America/New_York'), 'Dec 17, 03:05');
  });
});
