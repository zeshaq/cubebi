import { test } from 'node:test';
import assert from 'node:assert/strict';
import { filterQuery } from '../../web/client/src/components/dashboardQuery.js';
import { formatView, parseView, viewModel } from '../../web/client/src/components/dashboard/viewState.js';

const source = { query: { dimensions: ['sales.country', 'sales.channel', 'sales.name'], timeDimensions: [] } };
const controls = [
  { type: 'filter', id: 'f-name', member: 'sales.name', operator: 'contains', values: [] },
  { type: 'filter', id: 'f-amount', member: 'sales.amount', operator: 'gte', values: [] },
  { type: 'filter', id: 'f-amount-text', member: 'sales.amount', operator: 'contains', values: [] },
  { type: 'filter', id: 'f-name-num', member: 'sales.name', operator: 'gte', values: [] },
  { type: 'filter', id: 'f-present', member: 'sales.channel', operator: 'notSet', values: [] },
  { type: 'filter', id: 'country', member: 'sales.country', operator: 'equals', values: ['Germany'] },
];
const dashboard = {
  items: [{ id: 1, report: source }, { id: 2, report: source }],
  layout: { widgets: [...controls, { type: 'chart', id: 'tile-1' }, { type: 'chart', id: 'tile-2', crossFilter: false }], crossFilter: true },
};
const meta = [{ dimensions: [
  { name: 'sales.country', type: 'string' },
  { name: 'sales.channel', type: 'string' },
  { name: 'sales.name', type: 'string' },
  { name: 'sales.amount', type: 'number' },
] }];
const model = viewModel(dashboard, meta);
const read = text => parseView(text, model);
const encode = view => formatView(view, model);
const query = () => ({ measures: ['sales.revenue'], dimensions: ['sales.country', 'sales.channel', 'sales.name'] });
const pick = (member, value) => ({ not: false, parts: [{ member, grain: null, value }] });

test('string contains round-trips in the URL and applies as a filter', () => {
  const state = read('f.f-name=contains~Ger');
  assert.deepEqual(state.reasons, []);
  assert.deepEqual(state.values.get('f-name'), ['Ger']);
  assert.equal(encode(state), 'f.f-name=contains~Ger');
  assert.deepEqual(filterQuery(query(), 'tile-1',
    [{ id: 'f-name', member: 'sales.name', operator: 'contains', values: ['Ger'] }], undefined, undefined).filters,
    [{ member: 'sales.name', operator: 'contains', values: ['Ger'] }]);
  const wrongType = read('f.f-amount-text=contains~10');
  assert.ok(wrongType.reasons.length);
  assert.equal(wrongType.values.size, 0);
  assert.equal(encode(wrongType), '');
});

test('numeric gte round-trips in the URL and applies as a filter', () => {
  const state = read('f.f-amount=gte~10');
  assert.deepEqual(state.reasons, []);
  assert.deepEqual(state.values.get('f-amount'), ['10']);
  assert.equal(encode(state), 'f.f-amount=gte~10');
  assert.deepEqual(filterQuery(query(), 'tile-1',
    [{ id: 'f-amount', member: 'sales.amount', operator: 'gte', values: ['10'] }], undefined, undefined).filters,
    [{ member: 'sales.amount', operator: 'gte', values: ['10'] }]);
  assert.ok(read('f.f-name-num=gte~10').reasons.length);
  assert.ok(read('f.f-amount=gte~abc').reasons.length);
});

test('unary clearing: an empty value clears the URL state and disables the filter', () => {
  const state = read('f.f-present=');
  assert.deepEqual(state.reasons, []);
  assert.deepEqual(state.values.get('f-present'), []);
  assert.equal(encode(state), 'f.f-present=');
  const control = { id: 'f-present', member: 'sales.channel', operator: 'notSet', values: [] };
  assert.deepEqual(filterQuery(query(), 'tile-1', [control], undefined, undefined).filters,
    [{ member: 'sales.channel', operator: 'notSet' }]);
  assert.equal(filterQuery(query(), 'tile-1', [control], new Map([['f-present', []]]), undefined).filters, undefined);
});

test('an explicit country override is kept, but a default country value is not persisted in the URL', () => {
  assert.equal(read('f.country=equals~Germany').values.size, 0);
  assert.equal(encode(read('f.country=equals~Germany')), '');
  assert.equal(encode({ range: undefined, values: new Map([['country', ['Germany']]]), cross: new Map() }), '');
  const override = read('f.country=equals~France');
  assert.deepEqual(override.values.get('country'), ['France']);
  assert.equal(encode(override), 'f.country=equals~France');
  const control = { id: 'country', member: 'sales.country', operator: 'equals', values: ['Germany'] };
  assert.deepEqual(filterQuery(query(), 'tile-1', [control], undefined, undefined).filters,
    [{ member: 'sales.country', operator: 'equals', values: ['Germany'] }]);
  assert.deepEqual(filterQuery(query(), 'tile-1', [control], new Map([['country', ['France']]]), undefined).filters,
    [{ member: 'sales.country', operator: 'equals', values: ['France'] }]);
});

test('cross-filter exclusion: own picks, disabled sources and excluded widgets do not apply', () => {
  const cross = new Map([['tile-1', [pick('sales.channel', 'Web')]], ['tile-2', [pick('sales.country', 'France')]]]);
  assert.deepEqual(filterQuery(query(), 'tile-1', [], undefined, cross).filters,
    [{ member: 'sales.country', operator: 'equals', values: ['France'] }]);
  assert.equal(read('x.tile-1=is~sales.channel~~Web').cross.size, 1);
  const disabled = read('x.tile-2=is~sales.channel~~Web');
  assert.equal(disabled.cross.size, 0);
  assert.ok(disabled.reasons.length);
  const excluded = { id: 'country', member: 'sales.country', operator: 'equals', values: ['Germany'], exclude: ['tile-1'] };
  assert.equal(filterQuery(query(), 'tile-1', [excluded], undefined, undefined).filters, undefined);
  assert.deepEqual(filterQuery(query(), 'tile-2', [excluded], undefined, undefined).filters,
    [{ member: 'sales.country', operator: 'equals', values: ['Germany'] }]);
});
