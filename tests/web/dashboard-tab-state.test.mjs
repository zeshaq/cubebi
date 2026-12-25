import { test } from 'node:test';
import assert from 'node:assert/strict';
import { defaults, formatView, parseView, viewModel } from '../../web/client/src/components/dashboard/viewState.js';

const tab = (id, widgets = []) => ({ id, title: 'Private label', widgets });
const nested = { id: '__proto__', type: 'tabs', tabs: [tab('map'), tab('table')] };
const parent = { id: 'breakdown', type: 'tabs', tabs: [tab('channel'), tab('category', [nested])] };
const model = viewModel({ layout: { widgets: [parent] } }, []);

test('tab selections round trip alongside filters and use stable ids, including nested tabs', () => {
  const encoded = 'range=last%207%20days&t.__proto__=table&t.breakdown=category';
  const current = parseView(encoded, model);
  assert.deepEqual(current.reasons, []);
  assert.deepEqual([...current.activeTabs], [['__proto__', 'table'], ['breakdown', 'category']]);
  assert.equal(formatView(current, model), encoded);
  assert.equal(formatView(parseView('t.breakdown=channel&t.__proto__=map', model), model), '');
  current.activeTabs.set('breakdown', 'channel');
  assert.equal(formatView(current, model), 'range=last%207%20days&t.__proto__=table');
  assert.equal(formatView({ ...defaults(), activeTabs: new Map([['breakdown', 'table']]) }, model), null);
});

test('unavailable, malformed and duplicate tabs fall back to the default without reflecting input', () => {
  const range = 'range=last%2090%20days';
  for (const bad of ['t.missing=secret', 't.breakdown=table', 't.breakdown=category&t.breakdown=not-available',
    't.breakdown=%00', 't.breakdown=', 't.breakdown=%88', 't.breakdown=secret']) {
    const state = parseView(range + '&' + bad, model);
    assert.equal(state.activeTabs.size, 0);
    assert.equal(formatView(state, model), range);
    assert.deepEqual(state.reasons, ['A setting is invalid or unavailable.']);
  }
});
