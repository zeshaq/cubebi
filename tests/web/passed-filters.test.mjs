import assert from 'node:assert/strict';
import test from 'node:test';
import { formatView, parseView, viewModel } from '../../web/client/src/components/dashboard/viewState.js';
import { filterQuery } from '../../web/client/src/components/dashboardQuery.js';

const member = 'sales.category';
const meta = [{ dimensions: [
  { name: member, type: 'string' }, { name: 'sales.date', type: 'time' },
  { name: 'sales.secret', type: 'string', public: false },
  { name: 'sales.url', type: 'string', synthetic: true },
] }];
const control = { id: 'c', type: 'filter', member, operator: 'equals', values: [] };
const model = (...widgets) => viewModel({ layout: { widgets } }, meta);
const query = { measures: ['sales.count'] };

test('model parameters become removable filters when the dashboard has no control', () => {
  const target = model();
  for (const value of ['a+&=/~! #%', '', '東京']) {
    const search = 'm.sales.category=' + encodeURIComponent(value);
    const state = parseView(search, target);
    assert.deepEqual(state.reasons, []);
    assert.equal(formatView(state, target), search);
    const filtered = filterQuery(query, null, [], state.values, state.cross, state.passed);
    assert.deepEqual(filtered.filters, [{ member, operator: 'equals', values: [value] }]);
    const unrelated = { dimensions: ['orders.region'] };
    assert.equal(filterQuery(unrelated, null, [], state.values, state.cross, state.passed), unrelated);
  }
});

test('one matching control takes the selection, including empty text', () => {
  const target = model(control);
  const state = parseView('m.sales.category=', target);
  assert.equal(formatView(state, target), 'f.c=equals~');
  assert.equal(state.passed.size, 0);
  const ambiguous = parseView('m.sales.category=Tea', model(control, { ...control, id: 'second' }));
  assert.equal(ambiguous.passed.get(member), 'Tea');
  const conflict = parseView('m.sales.category=Tea&f.c=equals~Water', target);
  assert.equal(formatView(conflict, target), 'f.c=equals~Water');
  assert.equal(conflict.reasons.length, 1);
});

test('bad, hidden, duplicate, overlong and incompatible parameters are refused', () => {
  for (const search of ['m.sales.date=2026-01-01', 'm.sales.category=%FF', 'm.sales.secret=1',
    'm.sales.url=1', 'm.sales.category=1&m.sales.category=2', 'm.sales.category=' + 'x'.repeat(201),
    'm.sales.category=Tea&' + Array.from({ length: 10 }, (_, i) => 'm.sales.a' + i + '=x').join('&')]) {
    const state = parseView(search, model());
    assert.equal(state.passed.size, 0);
    assert.equal(state.reasons.length, 1);
  }
});
