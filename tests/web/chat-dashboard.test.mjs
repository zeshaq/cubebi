import assert from 'node:assert/strict';
import { test } from 'node:test';
import { chatDashboard } from '../../web/client/src/components/chatDashboard.js';
import { chatSlash } from '../../web/client/src/components/chatSlash.js';
import { defaults, viewModel } from '../../web/client/src/components/dashboard/viewState.js';

test('chat receives current display values and only readable tile titles', () => {
  const dashboard = {
    name: 'Sales\nresults',
    description: 'private',
    layout: {
      widgets: [{ type: 'tabs', tabs: [{ widgets: [
        { type: 'chart', id: 'tile-1', title: 'Revenue' },
        { type: 'chart', id: 'tile-2', title: 'private' },
        { type: 'chart', id: 'tile-3', title: 'private' },
        { type: 'filter', id: 'region', label: 'Region', values: ['East'], operator: 'equals' },
        { type: 'time-grain', id: 'time', default: 'day' },
        { type: 'field-switcher', id: 'field', default: 'private' },
      ] }] }],
    },
    items: [{ id: 1, report: { name: 'Sales', query: { sql: 'private' } } }, { id: 2, report: null }],
  };
  const view = { ...viewModel(dashboard, []), ...defaults() };
  assert.deepEqual(chatDashboard(dashboard, view), { title: 'Sales results', tiles: ['Revenue'], controls: [
    { label: 'Region', value: 'equals East' }, { label: 'Group by', value: 'day' },
  ] });
  view.values.set('region', ['South', 'West']);
  view.choices.set('time', 'month');
  view.range = 'Last quarter';
  view.passed.set('sales.product', 'Book');
  view.cross.set('tile-1', [{ not: true, parts: [{ member: 'sales.type', value: 'New' }] }]);
  assert.deepEqual(chatDashboard(dashboard, view).controls.map(c => c.value),
    ['Last quarter', 'equals South, West', 'month', 'Book', 'Exclude sales.type = New']);
  assert.equal(chatDashboard(dashboard, view).controls.at(-1).label, 'Revenue');
  assert.doesNotMatch(JSON.stringify(chatDashboard(dashboard, view)), /private/);
});

test('legacy dashboard tile and control bounds preserve code points', () => {
  const doc = { name: '😀'.repeat(127), items: Array.from({ length: 45 }, () => ({ report: { name: 'Chart' } })) };
  const view = { ...viewModel(doc, []), ...defaults() };
  for (let i = 0; i < 30; i++) view.passed.set('item' + i, i);
  const projected = chatDashboard(doc, view);
  assert.equal(Array.from(projected.title).length, 120);
  assert.equal(projected.tiles.length, 40);
  assert.equal(projected.controls.length, 20);
});

test('slash shortcuts resolve exact visible names and retain the rest of the draft', () => {
  const skills = [{ name: 'compare-periods' }, { name: 'monthly-review' }];
  assert.equal(chatSlash('Compare /monthly-review', skills), null);
  assert.equal(chatSlash('/mon', skills).selected, '');
  assert.deepEqual(chatSlash('/mon', skills).matches, [skills[1]]);
  assert.deepEqual(chatSlash('/.*', skills).matches, []);
  assert.deepEqual(chatSlash('/monthly-review\n Q4', skills), { selected: 'monthly-review', matches: [skills[1]], rest: 'Q4' });
});

test('an active cross-filter survives the legacy dashboard title cap', () => {
  const doc = { name: 'Sales', items: Array.from({ length: 42 }, (_, id) => ({id,report:{name:id ? 'Chart '+id : ' '}})) };
  const view = { ...viewModel(doc, []), ...defaults() };
  view.cross.set('tile-41', [{ parts:[{member:'sales.city',value:'Paris'}] }]);
  const snapshot = chatDashboard(doc,view);
  assert.equal(snapshot.tiles.at(-1),'Chart 40');
  assert.equal(snapshot.controls.at(-1).label,'Chart 41');
});
