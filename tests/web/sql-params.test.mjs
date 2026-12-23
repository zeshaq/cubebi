import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bindParams } from '../../web/client/src/components/explore/sqlParams.js';

const params = [
  { name: 'country', label: 'Country', type: 'string', default: 'Germany' },
  { name: 'limit', label: 'Limit', type: 'number', default: 10 },
  { name: 'active', label: 'Active', type: 'boolean', default: true },
  { name: 'since', label: 'Since', type: 'time', default: '2026-01-01' },
];

test('typed values pass through in descriptor order', () => {
  assert.deepEqual(bindParams(params, { since: '2026-02-01', active: false, limit: 5, country: 'France' }), {
    params: [
      { name: 'country', type: 'string', value: 'France' },
      { name: 'limit', type: 'number', value: 5 },
      { name: 'active', type: 'boolean', value: false },
      { name: 'since', type: 'time', value: '2026-02-01' },
    ],
  });
});

test('input strings are coerced to the declared type', () => {
  assert.deepEqual(bindParams(params, { country: 'France', limit: ' 42.5 ', active: 'FALSE', since: '2026-01-02T03:04:05.000Z' }), {
    params: [
      { name: 'country', type: 'string', value: 'France' },
      { name: 'limit', type: 'number', value: 42.5 },
      { name: 'active', type: 'boolean', value: false },
      { name: 'since', type: 'time', value: '2026-01-02T03:04:05.000Z' },
    ],
  });
  assert.equal(bindParams(params, { limit: '1e3' }).params[1].value, 1000);
  assert.equal(bindParams(params, { since: new Date('2026-03-04T05:06:07.000Z') }).params[3].value, '2026-03-04T05:06:07.000Z');
});

test('absent values use the default, including an empty control array', () => {
  assert.deepEqual(bindParams(params, {}), {
    params: [
      { name: 'country', type: 'string', value: 'Germany' },
      { name: 'limit', type: 'number', value: 10 },
      { name: 'active', type: 'boolean', value: true },
      { name: 'since', type: 'time', value: '2026-01-01' },
    ],
  });
  assert.equal(bindParams(params, { country: [], limit: undefined }).params[0].value, 'Germany');
  assert.equal(bindParams(params).params.length, 4);
});

test('a single control value is unwrapped, several are refused', () => {
  assert.equal(bindParams(params, { country: ['France'], limit: ['7'] }).params[1].value, 7);
  assert.ok(bindParams(params, { country: ['France', 'Spain'] }).error);
});

test('a string value is never interpolated or rejected for its contents', () => {
  const value = "' OR 1=1 --";
  assert.equal(bindParams(params, { country: value }).params[0].value, value);
});

test('wrong types and malformed input are refused', () => {
  for (const values of [
    { limit: 'abc' }, { limit: '0x10' }, { limit: NaN }, { limit: true },
    { active: 'yes' }, { active: 1 }, { country: 42 },
    { since: '2026-02-30' }, { since: 'last week' }, { since: 1767225600 },
    { country: null }, { country: {} },
  ]) {
    assert.ok(bindParams(params, values).error, JSON.stringify(values));
  }
});

test('missing values without a default, and unsupported types, are refused', () => {
  assert.ok(bindParams([{ name: 'q', type: 'string' }], {}).error);
  assert.ok(bindParams([{ name: 'q', type: 'expr', default: '1=1' }], {}).error);
  assert.ok(bindParams([{ name: 'q', type: 'date', default: '2026-01-01' }], {}).error);
  assert.ok(bindParams([{ name: 'q', type: 'number', default: 'abc' }], {}).error);
});

test('malformed descriptors and values are refused', () => {
  assert.ok(bindParams('nope', {}).error);
  assert.ok(bindParams(params, []).error);
  assert.ok(bindParams([{ type: 'string' }], {}).error);
  assert.ok(bindParams([{ name: 'q', type: 'string' }, { name: 'q', type: 'string' }], { q: 'x' }).error);
  assert.deepEqual(bindParams([], {}), { params: [] });
});

import { dashboardBindings } from '../../web/client/src/components/dashboard/sqlBindings.js';
import { layoutAfter } from '../../web/client/src/components/dashboard/layoutChanges.js';

test('a bound control is consumed once, other filters remain, missing controls fail closed', () => {
  const widget = { id: 'tile-1', type: 'chart', parameters: { ch: 'channel' } };
  const query = { params: [{ name: 'ch', type: 'string', default: 'Web' }] };
  const field = { id: 'channel', type: 'filter', member: 'sales.channel', operator: 'equals', values: ['Retail'] };
  const other = { id: 'category', type: 'filter' };
  const view = { controls: [field, other], fields: new Map([['sales.channel', 'string']]), values: new Map() };
  const result = dashboardBindings(query, widget, view);
  assert.equal(result.params[0].value, 'Retail');
  assert.deepEqual(result.remaining.controls, [other]);
  assert.equal(dashboardBindings(query, {}, view).params[0].value, 'Web');
  for (const values of [[], ['a', 'b']]) {
    assert.ok(dashboardBindings(query, widget, { ...view, values: new Map([['channel', values]]) }).error);
  }
  assert.ok(dashboardBindings(query, widget, { ...view, controls: [] }).error);
  for (const operator of ['notEquals', 'contains', 'notContains']) {
    assert.ok(dashboardBindings(query, widget, { ...view, controls: [{ ...field, operator }] }).error);
  }
  assert.ok(dashboardBindings(query, widget, { ...view, fields: new Map([['sales.channel', 'number']]) }).error);
  assert.ok(dashboardBindings(query, widget, { ...view, controls: [{ ...field, exclude: ['tile-1'] }] }).error);
  const layout = { widgets: [
    { ...field, position: { x: 0, y: 0, w: 6, h: 2 } },
    { ...widget, position: { x: 0, y: 2, w: 6, h: 4 } },
  ] };
  const next = layoutAfter(layout, { op: 'delete', widgetId: field.id });
  assert.deepEqual(next.widgets[0].parameters, {});
  assert.deepEqual(layout.widgets[1].parameters, { ch: 'channel' });
});

test('numeric input overflow is rejected before forwarding', () => {
  assert.ok(bindParams([{ name: 'n', type: 'number' }], { n: '1e400' }).error);
});
