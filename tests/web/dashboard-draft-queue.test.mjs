// Regression tests for the dashboard save queue's pure parts: a queued change is an intent
// (dashboardChanges.requestFor / dashboard/layoutChanges.layoutAfter), rebuilt from the dashboard
// as it is when its turn comes — never from a body captured earlier. These tests drain a queue
// the way Dashboard.jsx does: build one request from the current dashboard, take the server's
// reply as the new current dashboard, then build the next request from that reply.
// Node's built-in test runner, no dependency: node --test 'tests/web/*.test.mjs'

import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  requestFor, addWidth, addLanded, tilesOfReport, errorKey, sameThing,
  withError, withoutError, startRetry, clearDone, retryWanted, noteEdit, queuedRequest,
} from '../../web/client/src/components/dashboardChanges.js';
import { layoutAfter } from '../../web/client/src/components/dashboard/layoutChanges.js';

const position = (x, y, w, h) => ({ x, y, w, h });
const layoutChange = (op, options) => ({ kind: 'layout', op, ...options });
const filter = (over = {}) => ({
  id: 'region', type: 'filter', member: 'sales.region', operator: 'equals',
  values: ['North'], also: ['orders.region'], exclude: ['tile-1'],
  position: position(0, 0, 6, 2), ...over,
});
const channel = (over = {}) => filter({
  id: 'channel', member: 'sales.channel', values: ['Web'], also: [], exclude: [],
  position: position(6, 0, 6, 2), ...over,
});
const chart = (id, y) => ({ id, type: 'chart', position: position(0, y, 12, 4) });

const dashboard = (over = {}) => ({
  id: 42,
  name: 'Sales',
  description: 'Monthly',
  date_range: 'last 30 days',
  items: [
    { id: 11, width: 1, report: { id: 101 } },
    { id: 12, width: 2, report: { id: 102 } },
  ],
  layout: { crossFilter: true, widgets: [filter(), channel(), chart('tile-1', 2)] },
  ...over,
});

/** The dashboard as the server would answer it after `request`: the reply becomes the next base. */
function serverReply(current, request) {
  const body = request.body ?? {};
  if (request.method === 'PUT' && request.path.endsWith('/order')) {
    const byId = new Map(current.items.map((item) => [item.id, item]));
    return { ...current, items: body.itemIds.map((id) => byId.get(id)) };
  }
  if (request.method === 'PUT' && request.path.includes('/items/')) {
    const id = Number(request.path.split('/').at(-1));
    return { ...current, items: current.items.map((item) => item.id === id ? { ...item, width: body.width } : item) };
  }
  if (request.method === 'DELETE') {
    const id = Number(request.path.split('/').at(-1));
    return { ...current, items: current.items.filter((item) => item.id !== id) };
  }
  if (request.method === 'POST' && request.path.endsWith('/items')) {
    return { ...current, items: [...current.items, { id: 20 + current.items.length + 1, width: body.width, report: { id: body.report_id } }] };
  }
  if (request.method === 'PUT' && request.path === `/api/dashboards/${current.id}`) {
    return 'layout' in body ? { ...current, layout: body.layout } : { ...current, ...body };
  }
  throw new Error(`test server does not know ${request.method} ${request.path}`);
}

/** Drain a queue in order, each request built from the reply to the previous one. */
function runQueue(initial, changes) {
  let current = initial;
  const requests = [];
  for (const change of changes) {
    const request = requestFor(current, change);
    requests.push(request);
    if (request) current = serverReply(current, request);
  }
  return { requests, current };
}

const deepFreeze = (value) => {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.values(value).forEach(deepFreeze);
    Object.freeze(value);
  }
  return value;
};

test('multiple filtered widgets save sequentially, each request carrying the replies before it', () => {
  const d = dashboard();
  const changes = [
    layoutChange('update', { widgetId: 'region', patch: { operator: 'notEquals', values: ['South', 'East'] } }),
    layoutChange('update', { widgetId: 'channel', patch: { values: ['Retail'], also: ['orders.channel'], exclude: ['tile-1'] } }),
    layoutChange('update', { widgetId: 'region', patch: { also: [], exclude: ['tile-1'] } }),
  ];
  const { requests, current } = runQueue(d, changes);
  assert.equal(requests.length, 3);
  for (const request of requests) {
    assert.deepEqual(Object.keys(request).sort(), ['body', 'method', 'path']);
    assert.equal(request.method, 'PUT');
    assert.equal(request.path, '/api/dashboards/42');
    assert.deepEqual(Object.keys(request.body), ['layout']);
  }
  // The first request changes only the region filter.
  assert.deepEqual(requests[0].body.layout.widgets[0],
    { ...filter(), operator: 'notEquals', values: ['South', 'East'] });
  assert.deepEqual(requests[0].body.layout.widgets[1], channel());
  // The second is built from the first reply: the region patch survives, the channel patch lands.
  assert.deepEqual(requests[1].body.layout.widgets[0],
    { ...filter(), operator: 'notEquals', values: ['South', 'East'] });
  assert.deepEqual(requests[1].body.layout.widgets[1],
    { ...channel(), values: ['Retail'], also: ['orders.channel'], exclude: ['tile-1'] });
  // The third is built from the second reply: a partial patch keeps the earlier fields,
  // and an empty array clears instead of merging.
  assert.deepEqual(requests[2].body.layout.widgets[0],
    { ...filter(), operator: 'notEquals', values: ['South', 'East'], also: [], exclude: ['tile-1'] });
  assert.deepEqual(requests[2].body.layout.widgets[1], requests[1].body.layout.widgets[1]);
  assert.equal(current.layout, requests[2].body.layout);
  assert.equal(current.layout.widgets[2], d.layout.widgets[2], 'an untouched chart keeps its identity');
  // The stale contrast: the second change built from the original dashboard would drop the first patch.
  assert.deepEqual(requestFor(d, changes[1]).body.layout.widgets[0], filter());
  assert.equal(d.layout.widgets[0].operator, 'equals', 'the original layout was not changed');
});

test('metadata saves sequentially, each request carrying the fields saved before it', () => {
  const d = dashboard();
  const changes = [
    { kind: 'meta', field: 'name', value: '  Sales 2 ' },
    { kind: 'meta', field: 'description', value: 'Weekly' },
    { kind: 'meta', field: 'date_range', value: '' },
  ];
  const { requests, current } = runQueue(d, changes);
  assert.deepEqual(requests.map((r) => r.body), [
    { name: 'Sales 2', description: 'Monthly', date_range: 'last 30 days' },
    { name: 'Sales 2', description: 'Weekly', date_range: 'last 30 days' },
    { name: 'Sales 2', description: 'Weekly', date_range: null },
  ]);
  assert.equal(current.name, 'Sales 2');
  assert.equal(current.description, 'Weekly');
  assert.equal(current.date_range, null);
  assert.equal(current.items, d.items, 'a metadata reply leaves the items alone');
  // Built from the original dashboard, the second request would carry the old name back.
  assert.equal(requestFor(d, changes[1]).body.name, 'Sales');
});

test('layout and metadata intents in one queue each keep the other kind\'s saved state', () => {
  const d = dashboard();
  const { requests, current } = runQueue(d, [
    { kind: 'meta', field: 'name', value: 'Renamed' },
    layoutChange('update', { widgetId: 'channel', patch: { values: ['Retail'] } }),
    { kind: 'meta', field: 'date_range', value: 'last 7 days' },
    layoutChange('update', { widgetId: 'region', patch: { values: ['South'] } }),
  ]);
  assert.deepEqual(requests[0].body, { name: 'Renamed', description: 'Monthly', date_range: 'last 30 days' });
  assert.deepEqual(requests[2].body, { name: 'Renamed', description: 'Monthly', date_range: 'last 7 days' });
  assert.deepEqual(requests[1].body.layout.widgets[1], { ...channel(), values: ['Retail'] });
  assert.deepEqual(requests[3].body.layout.widgets[1], { ...channel(), values: ['Retail'] },
    'the second layout request is built from the first layout reply');
  assert.deepEqual(requests[3].body.layout.widgets[0], { ...filter(), values: ['South'] });
  assert.equal(current.name, 'Renamed');
  assert.equal(current.date_range, 'last 7 days');
});

test('add, then width and remove of the added reports, using only ids from server replies', () => {
  const d = dashboard();
  const added = runQueue(d, [
    { kind: 'add', reportId: 103, width: addWidth({ viz: { type: 'kpi' } }) },
    { kind: 'add', reportId: 104, width: addWidth({ viz: { type: 'chart' } }) },
  ]);
  assert.deepEqual(added.requests.map((r) => [r.method, r.path, r.body]), [
    ['POST', '/api/dashboards/42/items', { report_id: 103, width: 2 }],
    ['POST', '/api/dashboards/42/items', { report_id: 104, width: 1 }],
  ]);
  assert.deepEqual(added.current.items.slice(2), [
    { id: 23, width: 2, report: { id: 103 } },
    { id: 24, width: 1, report: { id: 104 } },
  ]);
  assert.equal(addLanded(d, added.current, 103), true, 'a lost add answer is visible in the reply');
  assert.equal(tilesOfReport(added.current, 103), 1);
  // Later intents name the tiles by the ids the replies gave them; a repeated removal sends nothing.
  const removed = runQueue(added.current, [
    { kind: 'width', itemId: 23, width: 1 },
    { kind: 'remove', itemId: 24 },
    { kind: 'remove', itemId: 24 },
    { kind: 'remove', itemId: 999 },
  ]);
  assert.deepEqual(removed.requests.map((r) => r && [r.method, r.path, r.body ?? null]), [
    ['PUT', '/api/dashboards/42/items/23', { width: 1 }],
    ['DELETE', '/api/dashboards/42/items/24', null],
    null,
    null,
  ]);
  assert.deepEqual(removed.current.items, [
    ...d.items,
    { id: 23, width: 1, report: { id: 103 } },
  ]);
});

test('insert, update and delete of a layout widget drain back to the layout that was there', () => {
  const d = dashboard();
  const note = { id: 'note-1', type: 'text', markdown: 'Draft', position: position(0, 6, 6, 3) };
  const { requests, current } = runQueue(d, [
    layoutChange('insert', { widget: note }),
    layoutChange('update', { widgetId: 'note-1', patch: { markdown: 'Changed' } }),
    layoutChange('delete', { widgetId: 'note-1' }),
  ]);
  assert.equal(requests.length, 3);
  assert.deepEqual(requests[0].body.layout.widgets.at(-1), note);
  assert.deepEqual(requests[1].body.layout.widgets.at(-1), { ...note, markdown: 'Changed' },
    'the update is built from the insert reply, not from the layout without the widget');
  assert.deepEqual(current.layout, d.layout);
  // A duplicate insert and a refused delete send nothing, and a missing widget is not resurrected.
  const again = runQueue(d, [
    layoutChange('insert', { widget: note }),
    layoutChange('insert', { widget: note }),
    layoutChange('delete', { widgetId: 'tile-1' }),
    layoutChange('update', { widgetId: 'gone', patch: { values: ['X'] } }),
  ]);
  assert.equal(again.requests[1], null, 'the widget is already there after the first reply');
  assert.equal(again.requests[2], null, 'a chart is removed through the item API, not the layout');
  assert.equal(again.requests[3], null);
});

test('a 409 reread without the note keeps the exact Markdown through retries until discard or save', () => {
  const markdown = '  # Local\n\n**unsaved**  \n';
  const change = layoutChange('update', { widgetId: 'removed', patch: { markdown } });
  const key = errorKey(change);
  const latest = dashboard();
  const original = { id: 'removed', type: 'text', markdown: 'Old', position: position(0, 6, 6, 3) };
  const before = runQueue(latest, [layoutChange('insert', { widget: original })]).current;
  assert.ok(queuedRequest(before, change).request);
  let errors = withError({}, { change, message: 'Conflict', reread: true });
  for (let attempt = 0; attempt < 2; attempt++) {
    errors = startRetry(errors, key);
    const marked = errors[key];
    assert.equal(startRetry(errors, key), null);
    const result = queuedRequest(latest, marked.change);
    assert.ok(result.conflict, 'a missing target must not reach the successful no-op branch');
    assert.equal(result.request, undefined);
    errors = withError(errors, { change: marked.change, message: result.conflict, reread: true });
    assert.equal(retryWanted(errors, key, marked), false);
    assert.equal(noteEdit(latest, errors[key].change).markdown, markdown);
    assert.ok(Object.values(errors).some(error => !error.reloadOnly), 'navigation stays guarded');
  }
  assert.deepEqual(withoutError(errors, key), {});
  const copyId = 'new-note';
  const { request } = queuedRequest(latest, errors[key].change, copyId, true);
  const saved = serverReply(latest, request);
  assert.deepEqual(saved.layout.widgets.map(w => w.id), [...latest.layout.widgets.map(w => w.id), copyId]);
  assert.equal(saved.layout.widgets.at(-1).markdown, markdown);
  assert.equal(saved.layout.widgets.at(-1).type, 'text');
  assert.deepEqual(queuedRequest(saved, change, copyId), { request: null }, 'lost response, copy already saved');
  assert.deepEqual(clearDone(errors, change), {});
  assert.ok(queuedRequest(before, change, copyId, true).conflict, 'original returned while creation waited');
  assert.deepEqual(queuedRequest(runQueue(before, [change]).current, change), { request: null });
});

test('note recovery refuses a reused id or absent layout and preserves an empty edit', () => {
  const change = layoutChange('update', { widgetId: 'region', patch: { markdown: '' } });
  for (const current of [dashboard(), dashboard({ layout: null })]) {
    const note = noteEdit(current, change);
    assert.equal(note.markdown, '');
    assert.equal(note.canCreate, false);
    assert.ok(queuedRequest(current, change).conflict);
    assert.ok(queuedRequest(current, change, 'copy', true).conflict);
  }
  const gone = layoutChange('update', { widgetId: 'gone', patch: { values: [] } });
  assert.deepEqual(queuedRequest(dashboard(), gone), { request: null }, 'other layout no-ops stay settled');
});

test('deleting a filter widget in the queue strips its id from every exclude in the reply layout', () => {
  const d = dashboard({ layout: { widgets: [filter(), channel({ exclude: ['region', 'tile-1'] }), chart('tile-1', 2)] } });
  const { requests, current } = runQueue(d, [layoutChange('delete', { widgetId: 'region' })]);
  assert.equal(requests.length, 1);
  assert.deepEqual(current.layout.widgets.map((w) => w.id), ['channel', 'tile-1']);
  assert.deepEqual(current.layout.widgets[0].exclude, ['tile-1']);
  assert.deepEqual(d.layout.widgets[1].exclude, ['region', 'tile-1'], 'the layout given was not changed');
});

test('a layout intent already in effect after a reply builds no request, and a move uses the new positions', () => {
  const d = dashboard({ layout: { widgets: [chart('tile-1', 0), chart('tile-2', 4)] } });
  const moved = runQueue(d, [layoutChange('move', { widgetId: 'tile-1', asked: { y: 8 } })]);
  assert.deepEqual(moved.current.layout.widgets.map((w) => [w.id, w.position]), [
    ['tile-2', position(0, 0, 12, 4)],
    ['tile-1', position(0, 4, 12, 4)],
  ]);
  assert.equal(requestFor(moved.current, layoutChange('move', { widgetId: 'tile-1', asked: { y: 8 } })), null,
    'the same move, retried against the reply, changes nothing');
  const resized = runQueue(moved.current, [layoutChange('size', { widgetId: 'tile-1', asked: { w: 6 } })]);
  assert.deepEqual(resized.requests[0].body.layout.widgets[1].position, position(0, 4, 6, 4),
    'the size is applied where the reply put the widget');
  assert.deepEqual(resized.requests[0].body.layout.widgets[0].position, position(0, 0, 12, 4));
  // Without a layout, and for a widget the reply no longer holds, a layout intent sends nothing.
  assert.equal(requestFor({ ...d, layout: undefined }, layoutChange('update', { widgetId: 'tile-1', patch: {} })), null);
  assert.equal(requestFor(moved.current, layoutChange('move', { widgetId: 'gone', asked: { y: 0 } })), null);
});

test('queueing never mutates the dashboard, layout or widgets it was given', () => {
  const d = deepFreeze(dashboard());
  const snapshot = JSON.stringify(d);
  const { requests, current } = runQueue(d, [
    { kind: 'meta', field: 'name', value: 'Frozen' },
    layoutChange('update', { widgetId: 'region', patch: { values: ['South'], also: [], exclude: [] } }),
    layoutChange('move', { widgetId: 'tile-1', asked: { y: 8 } }),
    { kind: 'width', itemId: 11, width: 2 },
  ]);
  assert.equal(requests.length, 4);
  assert.equal(JSON.stringify(d), snapshot);
  assert.notEqual(current, d);
  assert.notEqual(requests[1].body.layout, d.layout);
  assert.notEqual(requests[1].body.layout.widgets[0], d.layout.widgets[0]);
  assert.equal(current.layout.widgets[0].values.join(','), 'South');
  assert.equal(current.items[0].width, 2);
  assert.equal(d.items[0].width, 1);
  assert.equal(layoutAfter(d.layout, layoutChange('refresh', { value: 900 })).refresh, 900);
  assert.equal(d.layout.refresh, undefined);
});

test('layout error keys tell the same thing apart for retries, and a cancelled retry sends nothing', () => {
  const regionValues = layoutChange('update', { widgetId: 'region', patch: { values: ['South'] } });
  const regionOtherValues = layoutChange('update', { widgetId: 'region', patch: { values: ['East'] } });
  const channelValues = layoutChange('update', { widgetId: 'channel', patch: { values: ['South'] } });
  const regionOperator = layoutChange('update', { widgetId: 'region', patch: { operator: 'contains' } });
  assert.equal(errorKey(regionValues), errorKey(regionOtherValues), 'same widget and patch fields');
  assert.notEqual(errorKey(regionValues), errorKey(channelValues));
  assert.notEqual(errorKey(regionValues), errorKey(regionOperator), 'a different patch field is a different thing');
  assert.equal(sameThing(regionValues, regionOtherValues), true);
  assert.equal(sameThing(regionValues, channelValues), false);
  const fail = (change) => ({ change, label: 'region', message: 'x' });
  const started = startRetry(withError({}, fail(regionValues)), errorKey(regionValues));
  const marked = started[errorKey(regionValues)];
  assert.equal(retryWanted(started, errorKey(regionValues), marked), true);
  assert.equal(retryWanted(clearDone(started, channelValues), errorKey(regionValues), marked), true,
    "another widget's success leaves the retry");
  assert.equal(retryWanted(clearDone(started, regionOtherValues), errorKey(regionValues), marked), false,
    'a newer save of the same widget and fields cancels the retry');
  assert.equal(retryWanted(withError(started, fail(regionOtherValues)), errorKey(regionValues), marked), false,
    'a newer failure replaces the error the retry was started from');
  // Cancelled: nothing is built. Still wanted, but already in effect after a reply: also nothing.
  const guard = (errors, change) => retryWanted(errors, errorKey(change), marked) ? requestFor(dashboard(), change) : null;
  assert.equal(guard(clearDone(started, regionOtherValues), regionValues), null);
  const saved = runQueue(dashboard(), [regionValues]).current;
  assert.equal(requestFor(saved, regionValues), null);
});
