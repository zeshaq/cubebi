import { test } from 'node:test';
import assert from 'node:assert/strict';
import { errorKey, requestFor } from '../../web/client/src/components/dashboardChanges.js';
import { announce, begin, byKey, byPointer, drop } from '../../web/client/src/components/dashboard/gridMove.js';
import { destinations, layoutAfter, walk } from '../../web/client/src/components/dashboard/layoutChanges.js';

const position = (x, y, w, h) => ({ x, y, w, h });
const first = { id: 'tile-1', type: 'chart', position: position(0, 0, 12, 4) };
const second = { id: 'tile-2', type: 'chart', position: position(0, 4, 12, 4) };
const note = { id: 't', type: 'text', markdown: 'First draft', position: position(0, 8, 6, 3) };
const layout = { widgets: [first, second], crossFilter: true };
const dashboard = { id: 42, layout, items: [{ id: 1 }, { id: 2 }] };
const change = (op, options) => ({ kind: 'layout', op, ...options });

test('eight key steps match a single pointer drop and the row field, including seven stationary previews', () => {
  const start = begin(layout.widgets, first, 'move');
  let move = start;
  for (let i = 1; i <= 7; i++) {
    move = byKey(move, 'ArrowDown');
    assert.equal(drop(move), null);
    assert.equal(announce(move), 'Row ' + (i + 1) + ', column 1. The layout stays as it is.');
  }
  move = byKey(move, 'ArrowDown');
  assert.equal(announce(move), 'Row 9, column 1. Lands in row 5; 1 other widget moves.');
  const request = requestFor(dashboard, drop(move));
  assert.deepEqual(request, requestFor(dashboard, drop(byPointer(start, 1200, 0, 448))));
  assert.deepEqual(request, requestFor(dashboard, change('move', { widgetId: first.id, asked: { y: 8 } })));
  assert.deepEqual(request, {
    method: 'PUT', path: '/api/dashboards/42',
    body: { layout: { crossFilter: true, widgets: [{ ...second, position: first.position }, { ...first, position: second.position }] } },
  });
  assert.equal(drop(byKey(move, 'ArrowUp')), null);
  assert.equal(drop(null), null);
});

test('size preview respects chart minima and grid edge, no request on a cancelled resize', () => {
  const start = begin(layout.widgets, first, 'size');
  const size = byPointer(start, 1200, -5000, -5000);
  assert.deepEqual(drop(size).asked, { w: 3, h: 3 });
  assert.equal(drop(byPointer(size, 1200, 100, 0)), null);
  assert.equal(requestFor(dashboard, change('size', { widgetId: first.id, asked: { w: 12 } })), null);
});

test('queued layout changes apply to latest content and a lost add response never duplicates a widget', () => {
  const add = change('insert', { widget: note });
  const updated = layoutAfter(layout, add);
  assert.equal(requestFor({ ...dashboard, layout: updated }, add), null);
  const edit = change('update', { widgetId: note.id, patch: { markdown: 'Changed' } });
  const resize = change('size', { widgetId: note.id, asked: { w: 9 } });
  assert.notEqual(errorKey(edit), errorKey(resize));
  const saved = layoutAfter(layoutAfter(updated, edit), resize);
  assert.deepEqual(saved.widgets[2], { ...note, markdown: 'Changed', position: position(0, 8, 9, 3) });
  assert.equal(requestFor(dashboard, edit), null);
  assert.deepEqual(layoutAfter(saved, change('delete', { widgetId: note.id })), layout);
  assert.equal(layoutAfter(layout, change('delete', { widgetId: first.id })), layout);
  assert.equal(layoutAfter(layout, change('crossFilter', { value: false })).crossFilter, false);
});

test('move into a nested grid updates both container heights, deletion protects contents and clears references', () => {
  const group = { type: 'grid', id: 'g', widgets: [], position: position(0, 0, 12, 3) };
  const tabs = { type: 'tabs', id: 'tabs', tabs: [{ id: 'overview', title: 'Overview', widgets: [group] }], position: position(0, 11, 12, 4) };
  const control = { id: 'c', type: 'filter', member: 'Sales.region', operator: 'equals', values: [], exclude: [note.id], position: position(0, 15, 6, 2) };
  const source = { ...layout, widgets: [first, second, note, tabs, control] };
  const nested = layoutAfter(source, change('transfer', { widgetId: note.id, to: group.id }));
  assert.equal(nested.widgets[2].position.h, 5);
  assert.equal(nested.widgets[2].tabs[0].widgets[0].position.h, 4);
  assert.equal(nested.widgets[3].position.y, 13);
  assert.equal(layoutAfter(nested, change('delete', { widgetId: group.id })), nested);
  assert.equal(layoutAfter(nested, change('delete', { widgetId: tabs.id })), nested);
  const clean = layoutAfter(nested, change('delete', { widgetId: note.id }));
  assert.equal(clean.widgets[2].position.h, 4);
  assert.deepEqual(clean.widgets[3].exclude, []);
  assert.equal(source.widgets[3].position.h, 4);
  assert.deepEqual(source.widgets[4].exclude, [note.id]);
});

test('stack children have no grid position and regain a position on leaving', () => {
  const stack = { type: 'stack', id: 's', widgets: [], direction: 'row', position: position(0, 8, 12, 6) };
  const source = { ...layout, widgets: [first, second, stack] };
  assert.deepEqual(destinations(source.widgets, stack).map(({ id }) => id), ['']);
  const inside = layoutAfter(source, change('transfer', { widgetId: first.id, to: stack.id }));
  assert.deepEqual(inside.widgets[1].widgets, [{ id: first.id, type: 'chart' }]);
  const outside = layoutAfter(inside, change('transfer', { widgetId: first.id, to: '' }));
  assert.deepEqual(outside.widgets.at(-1).position, position(0, 10, 6, 8));
  assert.equal([...walk(outside.widgets)].length, 3);
});

test('pointer without displacement leaves a move preview uncommitted', () => {
  const start = begin(layout.widgets, first, 'move');
  assert.equal(drop(byPointer(start, 1200, 0, 0)), null);
});
