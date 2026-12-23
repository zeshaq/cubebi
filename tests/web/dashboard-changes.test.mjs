// The dashboard's pure parts (plan 2.0 package 3): "nothing changed", one change applied again to the dashboard as it now
// is, where focus goes after a removal, the Viewer's mark, the empty tile's sentence and the tile's freshness text; and
// (its fix round 1) the rules for errors, retries, the text fields, a report with no fields and the delete dialog's Cancel;
// (its fix round 2) when a queued retry is dropped.
// Node's built-in test runner, no dependency: node --test 'tests/web/*.test.mjs'

import { test } from 'node:test';
import assert from 'node:assert/strict';

const root = new URL('../../', import.meta.url);
const changes = await import(new URL('web/client/src/components/dashboardChanges.js', root).href);
const format = await import(new URL('web/client/src/format.js', root).href);
const {
  metaUnchanged, requestFor, addLanded, addWidth, focusAfterRemove, viewChanged, emptyMessage, sameThing, errorKey,
  withError, withoutError, clearDone, clearReloads, startRetry, retryEnded, retryWanted, errorHome, errorPlace, errorWhat,
  pendingKey, pendingValue, fieldLeft, queryReady, deleteCancel,
} = changes;
const { freshness, formatClock } = format;

// Made-up objects only: the ids are arbitrary numbers of this file, never rows of a database.
const dash = (over = {}) => ({
  id: 7,
  name: 'Sales',
  description: 'Monthly',
  date_range: 'last 30 days',
  items: [
    { id: 11, width: 1, report: { id: 101 } },
    { id: 12, width: 2, report: { id: 102 } },
    { id: 13, width: 1, report: { id: 103 } },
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
  assert.deepEqual(requestFor(d, { kind: 'add', reportId: 104, width: 2 }),
    { method: 'POST', path: '/api/dashboards/7/items', body: { report_id: 104, width: 2 } });
  assert.equal(requestFor(d, { kind: 'add', reportId: 104, width: 5 }).body.width, 1);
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
  const after = dash({ items: [...before.items, { id: 14, width: 1, report: { id: 101 } }] });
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
  assert.equal(sameThing({ kind: 'add', reportId: 101, width: 1 }, { kind: 'add', reportId: 101, width: 1 }), true);
  assert.equal(sameThing({ kind: 'add', reportId: 101, width: 1 }, { kind: 'add', reportId: 102, width: 1 }), false);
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
  assert.equal(viewChanged(null, 'last 30 days'), true, '"As saved per report" differs from a saved range');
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

// ---- Fix round 1 (G1 pass 1: B1, S1 to S5, notes 1 to 3) ----------------------------------------------------------------

const width = (itemId, w = 2) => ({ kind: 'width', itemId, width: w });
const move = (itemId, dir) => ({ kind: 'move', itemId, dir });
const fail = (change, extra = {}) => ({ change, label: `report of ${change.itemId ?? change.reportId ?? change.field}`, message: 'x', reread: true, ...extra });

test('errorKey: two changes share a key exactly when they are the same thing (sameThing)', () => {
  const all = [
    { kind: 'meta', field: 'name', value: 'a' }, { kind: 'meta', field: 'name', value: 'b' },
    { kind: 'meta', field: 'description', value: 'a' }, { kind: 'meta', field: 'date_range', value: null },
    width(11, 1), width(11, 2), width(12, 2), move(11, 1), move(11, -1), move(12, 1),
    { kind: 'remove', itemId: 11 }, { kind: 'remove', itemId: 12 },
    { kind: 'add', reportId: 101, width: 1 }, { kind: 'add', reportId: 101, width: 2 }, { kind: 'add', reportId: 102, width: 1 },
  ];
  for (const a of all) {
    for (const b of all) {
      assert.equal(errorKey(a) === errorKey(b), sameThing(a, b), `${JSON.stringify(a)} / ${JSON.stringify(b)}`);
    }
  }
  assert.throws(() => errorKey({ kind: 'rename' }), TypeError);
  assert.throws(() => errorKey(null), TypeError);
});

test('B1: two failures of different things both stay; a failure of the same thing replaces the older one', () => {
  let e = {};
  e = withError(e, fail(width(11)));
  e = withError(e, fail(move(11, 1)));
  assert.deepEqual(Object.keys(e), ['width:11', 'move:11:1'], '"Full" and "Move later" both failing: both errors stay');
  e = withError(e, fail(width(12)));
  e = withError(e, fail({ kind: 'meta', field: 'name', value: 'x' }));
  assert.equal(Object.keys(e).length, 4);
  const newer = fail(width(11, 1), { message: 'newer' });
  e = withError(e, newer);
  assert.equal(Object.keys(e).length, 4);
  assert.equal(e['width:11'], newer);
});

test('B1: an error clears only on a later success of the same thing, or when dismissed', () => {
  let e = withError(withError({}, fail(width(11))), fail(move(11, 1)));
  assert.equal(clearDone(e, move(11, -1)), e, 'a move the other way leaves both');
  assert.equal(clearDone(e, width(12)), e, "another tile's width leaves both");
  e = clearDone(e, width(11, 1));
  assert.deepEqual(Object.keys(e), ['move:11:1'], 'a later width of the same tile clears its width error only');
  assert.deepEqual(withoutError(e, 'move:11:1'), {}, 'dismissed');
  assert.equal(withoutError(e, 'width:99'), e, 'dismissing what is not there changes nothing');
});

test('B1: where an error is shown: its own place while that is on screen, otherwise under the header', () => {
  const w = fail(width(11));
  const add = fail({ kind: 'add', reportId: 101, width: 1 });
  const name = fail({ kind: 'meta', field: 'name', value: 'x' });
  assert.equal(errorPlace(w, { editing: true, panelItemId: 11 }), 'panel');
  assert.equal(errorPlace(w, { editing: true, panelItemId: null }), 'header', 'the panel closed (Escape)');
  assert.equal(errorPlace(w, { editing: true, panelItemId: 12 }), 'header', 'the panel on another tile');
  assert.equal(errorPlace(w, { editing: false, panelItemId: null }), 'header', 'Done');
  assert.equal(errorPlace(w, { editing: false, panelItemId: 11 }), 'header', 'no panel outside edit mode');
  assert.equal(errorPlace(add, { editing: true, panelItemId: null }), 'toolbar');
  assert.equal(errorPlace(add, { editing: false, panelItemId: null }), 'header', 'an add that fails after Done');
  assert.equal(errorPlace(name, { editing: false, panelItemId: null }), 'header');
  assert.equal(errorHome(w.change), 'panel');
  assert.equal(errorHome(add.change), 'toolbar');
  assert.equal(errorHome(name.change), 'header');
});

test('B1: an error shown away from its place names its report', () => {
  const strings = {
    failed: { width: 'The width could not be saved', add: 'The report could not be added', name: 'The name could not be saved' },
    failedFor: { width: (n) => `The width of “${n}” could not be saved`, add: (n) => `The report “${n}” could not be added` },
    reloadFailed: 'Saved, not reloaded',
    reloadFailedFor: (n) => `Saved “${n}”, not reloaded`,
  };
  const w = { change: width(11), label: 'Revenue' };
  assert.equal(errorWhat(w, strings, false), 'The width could not be saved');
  assert.equal(errorWhat(w, strings, true), 'The width of “Revenue” could not be saved');
  assert.equal(errorWhat({ ...w, label: '' }, strings, true), 'The width could not be saved', 'no name known: the plain sentence');
  assert.equal(errorWhat({ ...w, reloadOnly: true }, strings, true), 'Saved “Revenue”, not reloaded');
  assert.equal(errorWhat({ ...w, reloadOnly: true }, strings, false), 'Saved, not reloaded');
  assert.equal(errorWhat({ change: { kind: 'add', reportId: 1 }, label: 'Orders' }, strings, true), 'The report “Orders” could not be added');
  assert.equal(errorWhat({ change: { kind: 'meta', field: 'name' }, label: '' }, strings, true), 'The name could not be saved');
});

test('S1: "Try again" is queued at most once per error, for every kind of change', () => {
  const kinds = [width(11), move(11, 1), { kind: 'remove', itemId: 11 }, { kind: 'add', reportId: 101, width: 1 },
    { kind: 'meta', field: 'description', value: 'x' }];
  for (const change of kinds) {
    const key = errorKey(change);
    const e = withError({}, fail(change));
    const first = startRetry(e, key);
    assert.ok(first, `${key}: the first click starts it`);
    assert.equal(first[key].retrying, true);
    assert.equal(startRetry(first, key), null, `${key}: a second click while it runs starts nothing`);
    // The retry fails: the new error replaces the marked one, and can be retried again.
    const again = withError(first, fail(change, { message: 'again' }));
    assert.ok(startRetry(again, key), `${key}: after its failure the new error can be retried`);
    // The retry succeeds: the error is gone, and a click finds nothing.
    assert.equal(startRetry(clearDone(first, change), key), null);
  }
  const reloadOnly = withError({}, fail(width(11), { reloadOnly: true }));
  const r = startRetry(reloadOnly, 'width:11');
  assert.equal(startRetry(r, 'width:11'), null, 'a reload retry too');
  assert.equal(startRetry({}, 'width:11'), null);
});

test('S1: a retry that ended without an outcome is unmarked; a newer error is left alone', () => {
  const e = startRetry(withError({}, fail(width(11))), 'width:11');
  const marked = e['width:11'];
  const ended = retryEnded(e, 'width:11', marked);
  assert.equal(ended['width:11'].retrying, false);
  assert.ok(startRetry(ended, 'width:11'));
  const replaced = withError(e, fail(width(11), { message: 'newer' }));
  assert.equal(retryEnded(replaced, 'width:11', marked), replaced);
  assert.deepEqual(retryEnded({}, 'width:11', marked), {});
});

test('S6: a queued "Try again" goes ahead only while its error is still the one it was started from', () => {
  // Name X failed and its "Try again" was queued behind the save of the newer text Y (the click's mouse-down left the field).
  const x = { kind: 'meta', field: 'name', value: 'X' };
  const y = { kind: 'meta', field: 'name', value: 'Y' };
  const key = errorKey(x);
  const started = startRetry(withError({}, fail(x)), key);
  const marked = started[key];
  assert.equal(retryWanted(started, key, marked), true, 'nothing happened meanwhile: it goes ahead');
  assert.equal(retryWanted(withError(started, fail(width(11))), key, marked), true, "another thing's failure does not matter");
  assert.equal(retryWanted(clearDone(started, width(11)), key, marked), true, "another thing's success does not matter");
  assert.equal(retryWanted(clearReloads(started), key, marked), true, 'a read clears only reload errors');
  // Y was stored: the error is cleared, so X is never sent over Y.
  assert.equal(retryWanted(clearDone(started, y), key, marked), false, 'a later success of the same thing cancels it');
  // Y failed too: the error is now Y's, and retrying X would clear it and lose Y without a word.
  const newer = withError(started, fail(y));
  assert.equal(retryWanted(newer, key, marked), false, 'a newer failure of the same thing cancels it');
  assert.ok(startRetry(newer, key), "and the newer error's own Try again can start");
  assert.equal(retryWanted(withoutError(started, key), key, marked), false, 'Dismiss cancels it');
  assert.equal(retryWanted(withError(withoutError(started, key), fail(x)), key, marked), false,
    'dismissed, then the same change failed again: still not the error it was started from');
  // The retry ended without an outcome and was unmarked: the unmarked copy is not the one it was started from.
  assert.equal(retryWanted(retryEnded(started, key, marked), key, marked), false);
  // The same for a reload-only retry: a successful read of the dashboard meanwhile settled it.
  const r = startRetry(withError({}, fail(width(11), { reloadOnly: true })), 'width:11');
  assert.equal(retryWanted(r, 'width:11', r['width:11']), true);
  assert.equal(retryWanted(clearReloads(r), 'width:11', r['width:11']), false, 'a successful read cancels a reload retry');
  assert.equal(retryWanted(withoutError(r, 'width:11'), 'width:11', r['width:11']), false);
  // Fails closed: no marked error, no errors.
  assert.equal(retryWanted(started, key, null), false);
  assert.equal(retryWanted(started, key, undefined), false);
  assert.equal(retryWanted(undefined, key, marked), false);
});

test('a successful read clears every "saved, not reloaded" error and nothing else', () => {
  const e = withError(withError({}, fail(width(11), { reloadOnly: true })), fail(move(12, 1)));
  assert.deepEqual(Object.keys(clearReloads(e)), ['move:12:1']);
  const none = withError({}, fail(move(12, 1)));
  assert.equal(clearReloads(none), none);
});

test('S2: leaving a field sends a change only when its text differs from what it held at focus', () => {
  // Someone else renamed it to "Sales 2" while this field showed "Sales"; the person did not type: nothing is sent,
  // although the text differs from the stored value (fieldLeft never reads the stored value).
  assert.equal(fieldLeft('name', 'Sales', 'Sales'), false);
  assert.equal(fieldLeft('name', 'Sales 3', 'Sales'), true);
  assert.equal(fieldLeft('name', '', 'Sales'), false, 'an emptied name is never sent');
  assert.equal(fieldLeft('name', '   ', 'Sales'), false);
  assert.equal(fieldLeft('description', '', 'Monthly'), true, 'an emptied description is a change');
  assert.equal(fieldLeft('description', 'Monthly', 'Monthly'), false);
  assert.equal(fieldLeft('description', 'x', undefined), true);
  assert.throws(() => fieldLeft('date_range', 'last 7 days', ''), TypeError);
  assert.throws(() => fieldLeft('owner', 'x', ''), TypeError);
});

test('S3: a field set back to its old value while its save runs is queued, and requestFor decides at its turn', () => {
  // Description "A"; "B" is left and its PUT is slow (the field shows "B"); the person types "A" again and leaves.
  assert.equal(fieldLeft('description', 'A', 'B'), true, 'queued, although "A" is the stored value now');
  // Its turn comes after "B" was stored: it is sent.
  const afterB = dash({ description: 'B' });
  assert.deepEqual(requestFor(afterB, { kind: 'meta', field: 'description', value: 'A' }).body.description, 'A');
  // Its turn comes after "B" failed: nothing to send.
  assert.equal(requestFor(dash({ description: 'A' }), { kind: 'meta', field: 'description', value: 'A' }), null);
});

test('pending: what a control shows until its change is settled', () => {
  assert.equal(pendingKey({ kind: 'meta', field: 'name', value: 'x' }), 'meta:name');
  assert.equal(pendingKey({ kind: 'meta', field: 'description', value: 'x' }), 'meta:description');
  assert.equal(pendingKey({ kind: 'meta', field: 'date_range', value: null }), 'meta:date_range');
  assert.equal(pendingKey(width(11)), 'width:11');
  assert.equal(pendingKey(move(11, 1)), null);
  assert.equal(pendingKey({ kind: 'add', reportId: 1, width: 1 }), null);
  assert.equal(pendingValue(width(11, 2)), 2);
  assert.equal(pendingValue({ kind: 'meta', field: 'date_range', value: '' }), null);
  assert.equal(pendingValue({ kind: 'meta', field: 'date_range', value: 'last 7 days' }), 'last 7 days');
  assert.equal(pendingValue({ kind: 'meta', field: 'name', value: '  Typed ' }), '  Typed ', 'the text as typed');
  assert.equal(pendingValue({ kind: 'meta', field: 'description', value: undefined }), '');
});

test('S4: a query with no measure, dimension or granularity cannot be loaded', () => {
  for (const q of [null, undefined, 'x', {}, { measures: [] }, { dimensions: [], measures: [] },
    { timeDimensions: [{ dimension: 'sales.ordered_at', dateRange: 'last 7 days' }] }, { timeDimensions: [null] },
    { filters: [{ member: 'sales.channel', operator: 'set' }] }, { measures: 'sales.revenue' }]) {
    assert.equal(queryReady(q), false, JSON.stringify(q));
  }
  for (const q of [{ measures: ['sales.revenue'] }, { dimensions: ['sales.channel'] },
    { timeDimensions: [{ dimension: 'sales.ordered_at', granularity: 'month' }] }]) {
    assert.equal(queryReady(q), true, JSON.stringify(q));
  }
});

test('S5 and note 2: the delete dialog can always be closed, except while its request is being sent', () => {
  assert.equal(deleteCancel('idle', false), 'close');
  assert.equal(deleteCancel('queued', false), 'abort', 'waiting for the saves before it: dropped, never sent');
  assert.equal(deleteCancel('sending', true), 'abort', 'waiting for the sign-in service: dropped');
  assert.equal(deleteCancel('reread', false), 'abort', 'reading again after a failure: closes, the read is dropped if it waits');
  assert.equal(deleteCancel('reread', true), 'abort');
  assert.equal(deleteCancel('sending', false), 'ignore', 'being sent: the server may act on it, the outcome follows');
});

test('S4: a date filter can coexist with a grouped time dimension', () => {
  assert.equal(queryReady({ timeDimensions: [{ dimension: 'sales.ordered_at', granularity: '' }] }), false);
  assert.equal(queryReady({ timeDimensions: [null, { dimension: 'sales.created_at', dateRange: 'last 7 days' }, { dimension: 'sales.ordered_at', granularity: 'day' }] }), true);
});
