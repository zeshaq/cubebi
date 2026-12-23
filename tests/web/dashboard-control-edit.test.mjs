import { test } from 'node:test';
import assert from 'node:assert/strict';
import { layoutAfter } from '../../web/client/src/components/dashboard/layoutChanges.js';

const position = (x, y, w, h) => ({ x, y, w, h });
const filter = (over = {}) => ({
  id: 'region', type: 'filter', member: 'sales.region', operator: 'equals',
  values: ['North'], also: ['orders.region'], exclude: ['tile-1'],
  position: position(0, 0, 6, 2), ...over,
});
const chart = (id, y) => ({ id, type: 'chart', position: position(0, y, 12, 4) });
const update = (layout, widgetId, patch) => layoutAfter(layout, { op: 'update', widgetId, patch });
const remove = (layout, widgetId) => layoutAfter(layout, { op: 'delete', widgetId });

test('update replaces also, exclude, operator and values together, keeping id, member and position', () => {
  const control = filter();
  const other = filter({ id: 'channel', member: 'sales.channel', position: position(6, 0, 6, 2) });
  const layout = { widgets: [control, other, chart('tile-1', 2)], crossFilter: true };
  const patch = { also: ['orders.region', 'customers.region'], exclude: ['tile-1', 'tile-2'], operator: 'notEquals', values: ['South', 'East'] };
  const updated = update(layout, control.id, patch);
  assert.notEqual(updated, layout);
  assert.deepEqual(updated.widgets[0], { ...control, ...patch });
  assert.equal(updated.widgets[1], other, 'an untouched widget keeps its identity');
  assert.equal(updated.widgets[2].id, 'tile-1');
  assert.equal(updated.crossFilter, true);
  assert.deepEqual(control, filter(), 'the layout given is not changed');
});

test('a partial update keeps the fields it does not name; empty arrays clear instead of merging', () => {
  const layout = { widgets: [filter(), chart('tile-1', 2)] };
  const changed = update(layout, 'region', { operator: 'notEquals', values: ['South'] });
  assert.deepEqual(changed.widgets[0], { ...filter(), operator: 'notEquals', values: ['South'] });
  const cleared = update(changed, 'region', { also: [], exclude: [], values: [] });
  assert.deepEqual(cleared.widgets[0], { ...filter(), operator: 'notEquals', also: [], exclude: [], values: [] });
  const bare = { id: 'bare', type: 'filter', member: 'sales.channel', operator: 'equals', values: ['Web'], position: position(6, 0, 6, 2) };
  const added = update({ widgets: [bare] }, 'bare', { also: ['orders.channel'], exclude: ['tile-1'] });
  assert.deepEqual(added.widgets[0], { ...bare, also: ['orders.channel'], exclude: ['tile-1'] });
  assert.equal(update(layout, 'gone', { operator: 'contains' }), layout, 'an unknown widget changes nothing');
});

test('update reaches a filter inside a grid group and inside a tab, leaving containers and siblings alone', () => {
  const gridControl = filter({ id: 'g-region', position: position(0, 0, 6, 2) });
  const grid = { type: 'grid', id: 'g', widgets: [gridControl], position: position(0, 0, 12, 3) };
  const tabControl = filter({ id: 't-channel', member: 'sales.channel', position: position(0, 0, 6, 2) });
  const tabs = { type: 'tabs', id: 'tabs', tabs: [{ id: 'overview', title: 'Overview', widgets: [tabControl] }], position: position(0, 7, 12, 3) };
  const layout = { widgets: [grid, chart('tile-1', 3), tabs] };
  const patch = { also: ['orders.region'], exclude: ['tile-1'], operator: 'contains', values: ['Nor'] };
  const inGrid = update(layout, 'g-region', patch);
  assert.deepEqual(inGrid.widgets[0].widgets[0], { ...gridControl, ...patch });
  assert.equal(inGrid.widgets[0].position, grid.position, 'the group height is already right');
  assert.equal(inGrid.widgets[1], layout.widgets[1]);
  assert.equal(inGrid.widgets[2], tabs);
  assert.deepEqual(gridControl, filter({ id: 'g-region', position: position(0, 0, 6, 2) }), 'the layout given is not changed');
  const inTab = update(inGrid, 't-channel', { operator: 'notEquals', values: ['Web'], also: [], exclude: [] });
  assert.deepEqual(inTab.widgets[2].tabs[0].widgets[0], { ...tabControl, operator: 'notEquals', values: ['Web'], also: [], exclude: [] });
  assert.equal(inTab.widgets[2].position, tabs.position);
  assert.deepEqual(inTab.widgets[0].widgets[0], { ...gridControl, ...patch }, 'the earlier update survives');
});

test('delete removes a filter and strips its id from every exclude, top-level and nested, keeping other exclusions', () => {
  const doomed = filter({ id: 'doomed', position: position(0, 0, 6, 2) });
  const keep = filter({ id: 'keep', member: 'sales.channel', exclude: ['doomed', 'tile-1'], position: position(6, 0, 6, 2) });
  const nested = filter({ id: 'nested', member: 'sales.amount', exclude: ['doomed'], position: position(0, 0, 6, 2) });
  const grid = { type: 'grid', id: 'g', widgets: [nested], position: position(0, 6, 12, 3) };
  const tabbed = filter({ id: 'tabbed', member: 'sales.name', exclude: ['doomed', 'tile-1'], position: position(0, 0, 6, 2) });
  const tabs = { type: 'tabs', id: 'tabs', tabs: [{ id: 'overview', title: 'Overview', widgets: [tabbed] }], position: position(0, 9, 12, 3) };
  const layout = { widgets: [doomed, keep, chart('tile-1', 2), grid, tabs] };
  const cleaned = remove(layout, 'doomed');
  assert.deepEqual(cleaned.widgets.map((widget) => widget.id), ['keep', 'tile-1', 'g', 'tabs']);
  assert.deepEqual(cleaned.widgets[0], { ...keep, exclude: ['tile-1'] });
  assert.deepEqual(cleaned.widgets[2].widgets[0], { ...nested, exclude: [] });
  assert.deepEqual(cleaned.widgets[2].position, grid.position);
  assert.deepEqual(cleaned.widgets[3].tabs[0].widgets[0], { ...tabbed, exclude: ['tile-1'] });
  assert.deepEqual(cleaned.widgets[3].position, tabs.position);
  assert.equal(layout.widgets.length, 5, 'the layout given is not changed');
  assert.deepEqual(keep.exclude, ['doomed', 'tile-1']);
  assert.deepEqual(nested.exclude, ['doomed']);
  assert.deepEqual(tabbed.exclude, ['doomed', 'tile-1']);
});

test('delete is refused for a chart or a non-empty group, so no exclude is cleaned', () => {
  const group = { type: 'grid', id: 'g', widgets: [filter({ id: 'inside', position: position(0, 0, 6, 2) })], position: position(0, 0, 12, 3) };
  const layout = { widgets: [filter({ exclude: ['tile-1'] }), chart('tile-1', 2), group] };
  assert.equal(remove(layout, 'tile-1'), layout);
  assert.equal(remove(layout, 'g'), layout);
  assert.equal(remove(layout, 'gone'), layout);
  assert.deepEqual(layout.widgets[0].exclude, ['tile-1']);
});
