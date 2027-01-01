import test from 'node:test';
import assert from 'node:assert/strict';
import { dashboardSummary, summaryForm, summaryState } from '../../web/client/src/components/dashboardSummary.js';

function item(id) {
  return { id, report: {
    id: id + 10, version: 3, name: 'Chart ' + id, chart: { secret: true },
    query: { measures: ['Orders.count', 'Orders.hidden'], filters: [{ member: 'Orders.private' }] },
  } };
}

const doc = { name: 'Sales', items: [item(5), item(2)] };
const view = {
  cubes: [{ name: 'Orders', measures: [{ name: 'Orders.count' }, { name: 'Orders.hidden', isVisible: false }] }],
  savedRange: 'Last 7 days', timeZone: 'UTC',
  controls: [{ id: 'city', label: 'City', values: ['London'] }],
  switchers: [], choices: new Map(), visible: new Set(), values: new Map(), passed: [], cross: [],
};

test('summary keeps chart order and relative dates, with sorted sources outside the shared data', () => {
  assert.deepEqual(dashboardSummary(doc, view), {
    dashboard: {
      title: 'Sales', tiles: ['Chart 5', 'Chart 2'], fields: [['Orders.count'], ['Orders.count']],
      controls: [
        { label: 'Date range', value: 'Last 7 days' }, { label: 'Time zone', value: 'UTC' },
        { label: 'City', value: 'equals London' },
      ],
    },
    sources: [{ itemId: 2, reportId: 12, version: 3 }, { itemId: 5, reportId: 15, version: 3 }],
  });
});

test('every item needs a distinct chart, available versioned JSON report and visible fields', () => {
  const many = Array.from({ length: 40 }, (_, index) => item(index + 1));
  assert.equal(dashboardSummary({ ...doc, items: many }, view).dashboard.tiles.length, 40);
  const invalid = [[], [...many, item(41)], [item(0)], [item(1), item(1)], [{ id: 1, report: null }]];
  for (const patch of [{ id: -1 }, { version: 0 }, { version: '3' }, { query: null },
    { query_kind: 'sql' }, { query: { sql: 'private', measures: ['Orders.count'] } },
    { query: { measures: ['Orders.count'], dimensions: {} } },
    { query: { measures: ['Orders.hidden'] } }]) {
    invalid.push([item(2), { id: 1, report: { ...item(1).report, ...patch } }]);
  }
  for (const items of invalid) assert.equal(dashboardSummary({ ...doc, items }, view), null);
  for (const ids of [[5], [5, 5], [2, 5, 7]]) {
    const widgets = ids.map(id => ({ type: 'chart', id: 'tile-' + id }));
    assert.equal(dashboardSummary({ ...doc, layout: { widgets } }, view), null);
  }
});

const data = { aiEnabled: true, aiProvider: 'anthropic', rowLimit: 10, delivery: {} };
const saved = { ...data, delivery: { summaryId: 17, aiProvider: data.aiProvider } };
const projection = { dashboard: {}, sources: [] };

test('link-only stays the default and an unsaved opt-in cannot run', () => {
  const draft = summaryForm(data);
  const off = summaryState(data, draft, projection);
  assert.deepEqual(off.put, {});
  assert.deepEqual(off.now, {});
  assert.equal(off.provider, undefined);
  const on = summaryState(data, { ...draft, checked: true, approvedProvider: data.aiProvider }, projection);
  assert.deepEqual(on.put, { summary: projection });
  assert.equal(on.provider, data.aiProvider);
  assert.equal(on.now, null);
});

test('saved opt-in pins both operations and requires approval after a provider change', () => {
  const draft = summaryForm(saved);
  const on = summaryState(saved, draft, projection);
  assert.deepEqual(on.put, { summaryId: 17, summary: projection });
  assert.deepEqual(on.now, { summaryId: 17 });
  assert.equal(on.provider, data.aiProvider);
  const changed = { ...saved, aiProvider: 'openai' };
  for (const [result, preview] of [[changed, projection], [{ ...saved, aiEnabled: false }, projection], [saved, null]]) {
    const blocked = summaryState(result, draft, preview);
    assert.equal(blocked.put, null);
    assert.equal(blocked.now, null);
    const removal = summaryState(result, { ...draft, checked: false }, preview);
    assert.deepEqual(removal.put, { summaryId: 17, summary: null });
    assert.equal(removal.provider, undefined);
    assert.equal(removal.now, null);
  }
  const approved = summaryState(changed, { ...draft, approvedProvider: 'openai' }, projection);
  assert.deepEqual(approved.put, on.put);
  assert.equal(approved.provider, 'openai');
  assert.equal(approved.now, null);
});

test('refresh cannot rebind a draft to added, removed or replaced consent', () => {
  const replaced = { ...saved, delivery: { ...saved.delivery, summaryId: 18 } };
  for (const [before, after] of [[data, saved], [saved, data], [saved, replaced]]) {
    const state = summaryState(after, { ...summaryForm(before), checked: false }, projection);
    assert.equal(state.stale, true);
    assert.equal(state.put, null);
    assert.equal(state.now, null);
  }
});
