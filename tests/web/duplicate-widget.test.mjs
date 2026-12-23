// Duplicating a leaf filter or text widget (web/client/src/components/dashboard/duplicateWidget.js).
// Node's built-in test runner, no dependency: node --test 'tests/web/*.test.mjs'

import { test } from 'node:test';
import assert from 'node:assert/strict';

const root = new URL('../../', import.meta.url);
const { duplicateWidget } = await import(new URL('web/client/src/components/dashboard/duplicateWidget.js', root).href);

const filter = () => ({
  id: 'filter-1', type: 'filter', label: 'Channel', member: 'orders.channel', operator: 'equals',
  values: ['online'], position: { x: 6, y: 4, w: 6, h: 3 },
});
const text = () => ({
  id: 'text-1', type: 'text', markdown: '## Notes', position: { x: 0, y: 0, w: 12, h: 2 },
});

test('a filter clone keeps its properties, gets a new id and sits below the old', () => {
  const widget = filter();
  const before = structuredClone(widget);
  const copy = duplicateWidget(widget, () => 'filter-2');
  assert.deepEqual(copy, { ...before, id: 'filter-2', position: { x: 6, y: 7, w: 6, h: 3 } });
  assert.deepEqual(widget, before, 'the original is not changed');
  copy.values.push('retail');
  copy.position.y = 99;
  assert.deepEqual(widget, before, 'changing the clone does not change the original');
});

test('a text clone keeps its markdown and sits below the old', () => {
  const copy = duplicateWidget(text(), () => 'text-2');
  assert.equal(copy.id, 'text-2');
  assert.equal(copy.type, 'text');
  assert.equal(copy.markdown, '## Notes');
  assert.deepEqual(copy.position, { x: 0, y: 2, w: 12, h: 2 });
});

test('uid is called once for a valid widget and never for an invalid one', () => {
  let calls = 0;
  const uid = () => { calls += 1; return 'new'; };
  assert.ok(duplicateWidget(filter(), uid));
  assert.equal(calls, 1);
  calls = 0;
  assert.equal(duplicateWidget({ ...filter(), type: 'chart' }, uid), null);
  assert.equal(calls, 0);
});

test('invalid widgets produce no duplicate', () => {
  const uid = () => 'new';
  for (const widget of [
    null, undefined, 'filter', [],
    { ...filter(), type: 'chart' }, { ...filter(), type: 'grid' }, { ...filter(), type: 'stack' },
    { ...filter(), type: 'tabs' }, { ...filter(), type: 'field-switcher' }, { ...filter(), type: undefined },
    { ...filter(), widgets: [{ id: 'child' }] }, { ...filter(), tabs: [{ id: 'tab', widgets: [] }] },
    { ...filter(), id: '' }, { ...filter(), id: undefined },
    { ...filter(), position: undefined }, { ...filter(), position: null },
    { ...filter(), position: { x: 0, y: 0, w: 6 } },
    { ...filter(), position: { x: -1, y: 0, w: 6, h: 3 } },
    { ...filter(), position: { x: 0, y: 0, w: 0, h: 3 } },
    { ...filter(), position: { x: 7, y: 0, w: 6, h: 3 } },
    { ...filter(), position: { x: 0, y: 1.5, w: 6, h: 3 } },
  ]) {
    assert.equal(duplicateWidget(widget, uid), null, JSON.stringify(widget));
  }
  assert.equal(duplicateWidget(filter()), null, 'no uid');
  assert.equal(duplicateWidget(filter(), 'new'), null, 'uid is not a function');
  assert.equal(duplicateWidget(filter(), () => 'filter-1'), null, 'uid returns the old id');
  assert.equal(duplicateWidget(filter(), () => ''), null, 'uid returns an empty id');
  assert.equal(duplicateWidget(filter(), () => null), null, 'uid returns no id');
});
