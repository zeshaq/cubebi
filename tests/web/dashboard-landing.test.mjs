import assert from 'node:assert/strict';
import test from 'node:test';
import { dashboardHref } from '../../web/client/src/components/interaction/landing.js';
import { parseView, viewModel } from '../../web/client/src/components/dashboard/viewState.js';

const target = { id: 23, name: 'Details', query: { filters: ['secret'] } };
const meta = [{ name: 'sales', dimensions: [{ name: 'sales.category', type: 'string' },
  { name: 'sales.cost', type: 'number' }, { name: 'sales.date', type: 'time' }] }];

test('only the link parameters arrive, preserving literal special characters', () => {
  const params = [['sales.category', 'a!~%+&#=/'], ['sales.cost', '23']];
  const href = dashboardHref(target, params, meta);
  assert.equal(href, '#/dashboards/23?m.sales.category=a!~%25%2B%26%23%3D%2F&m.sales.cost=23');
  const state = parseView(href.split('?')[1], viewModel(null, meta));
  assert.deepEqual([...state.passed], params);
  assert.equal(dashboardHref(target, [], meta), '#/dashboards/23');
});

test('reject stale fields, malformed links, unsupported conditions and oversized addresses', () => {
  for (const id of ['0', -1, 'a?x', '../1', 1.2]) assert.equal(dashboardHref({ id }, [], meta), null);
  for (const params of [[['sales.cost', 'hello']], [['sales.date', '2026-12-23']], [['missing.hidden', 'x']],
    [['sales.category', 'x'.repeat(201)]], [['sales.category', null]], [['sales.cost', '1'], ['sales.cost', '2']]]) {
    assert.equal(dashboardHref(target, params, meta), null);
  }
  const dimensions = Array.from({length: 10}, (_, i) => ({name: 'sales.v' + i, type: 'string'}));
  assert.equal(dashboardHref(target, dimensions.map(d => [d.name, '茶'.repeat(200)]), [{ dimensions }]), null);
});
