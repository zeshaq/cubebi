import { test } from 'node:test';
import assert from 'node:assert/strict';
import { defaults, formatView, parseView, viewModel } from '../../web/client/src/components/dashboard/viewState.js';

const meta = [{
  measures: [
    { name: 'sales.revenue', aggType: 'sum' },
    { name: 'sales.units', aggType: 'sum' },
    { name: 'sales.profit', aggType: 'sum' },
  ],
  dimensions: [
    { name: 'sales.channel', type: 'string' },
    { name: 'sales.country', type: 'string' },
    { name: 'sales.date', type: 'time' },
  ],
}];

const grain = { type: 'time-grain', id: 'grain', grains: ['day', 'week', 'month'], default: null, label: 'Group by' };
const grainDefault = { type: 'time-grain', id: 'grain-default', grains: ['day', 'week', 'month'], default: 'month', label: 'Period' };
const show = { type: 'field-switcher', id: 'show', members: ['sales.revenue', 'sales.units'], default: null, label: 'Show' };
const showDefault = { type: 'field-switcher', id: 'show-default', members: ['sales.revenue', 'sales.units'], default: 'sales.revenue', label: 'Metric' };
const showHidden = { type: 'field-switcher', id: 'show-hidden', members: ['sales.revenue', 'sales.secret'], default: null, label: 'Hidden' };
const byDimension = { type: 'field-switcher', id: 'by-dimension', members: ['sales.channel', 'sales.country'], default: null, label: 'By' };
const withTime = { type: 'field-switcher', id: 'with-time', members: ['sales.channel', 'sales.date'], default: null, label: 'Mixed' };
const nestedShow = { type: 'field-switcher', id: 'nested-show', members: ['sales.revenue', 'sales.units'], default: null };
const dashboard = { layout: { widgets: [grain, grainDefault, show, showDefault, showHidden, byDimension, withTime,
  { type: 'grid', id: 'group', widgets: [nestedShow] }] } };
const model = viewModel(dashboard, meta);
const read = text => parseView(text, model);
const encode = view => formatView(view, model);
const modelFor = (widgets, cubes = meta) => viewModel({ layout: { widgets } }, cubes);

test('a formula fallback keeps the shared metric choice and validates picks against the switched grouping', () => {
  const report = {
    query: { measures: ['sales.revenue'], dimensions: ['sales.channel'] },
    viz: { type: 'bar', result: {
      calculated: [{ id: 'double', title: 'Double', format: 'number', formula: 'sales.revenue * 2' }],
      topN: { n: 3, by: 'sales.channel', measure: 'sales.revenue', other: false },
    } },
  };
  const saved = structuredClone(report);
  const linked = viewModel({ layout: { crossFilter: true, widgets: [
    show, byDimension, { type: 'chart', id: 'tile-1' },
  ] }, items: [{ id: 1, report }] }, meta);
  const pick = 'x.tile-1=is~sales.country~~CA';
  const selected = parseView(pick + '&s.show=sales.units&s.by-dimension=sales.country', linked);
  assert.deepEqual(selected.reasons, []);
  assert.equal(selected.choices.get('show'), 'sales.units');
  assert.equal(selected.cross.get('tile-1')[0].parts[0].member, 'sales.country');
  assert.deepEqual(parseView(formatView(selected, linked), linked), selected);
  const reset = parseView(pick + '&s.show=&s.by-dimension=', linked);
  assert.equal(reset.choices.size, 0);
  assert.equal(reset.cross.size, 0);
  assert.equal(reset.reasons.length, 1);
  assert.deepEqual(report, saved);
});

test('viewModel includes switchers in document order, nested ones included, filters excluded', () => {
  assert.deepEqual(model.switchers.map(w => w.id),
    ['grain', 'grain-default', 'show', 'show-default', 'show-hidden', 'by-dimension', 'with-time', 'nested-show']);
  assert.deepEqual(model.controls, []);
  assert.deepEqual(defaults().choices, new Map());
});

test('grain and field choices round trip and canonicalize g before s', () => {
  const state = read('s.show=sales.units&g.grain=week');
  assert.deepEqual(state.reasons, []);
  assert.equal(state.choices.get('grain'), 'week');
  assert.equal(state.choices.get('show'), 'sales.units');
  assert.equal(encode(state), 'g.grain=week&s.show=sales.units');
  assert.deepEqual(read(encode(state)), state);
  const dimension = read('s.by-dimension=sales.country');
  assert.equal(dimension.choices.get('by-dimension'), 'sales.country');
  assert.equal(encode(dimension), 's.by-dimension=sales.country');
  assert.equal(read('s.nested-show=sales.units').choices.get('nested-show'), 'sales.units');
});

test('empty means explicit As saved (null), no entry means the author default', () => {
  assert.equal(read('').choices.size, 0);
  assert.equal(encode(read('')), '');
  // When the default is already null, canonical links omit the choice.
  assert.equal(encode(read('g.grain=')), '');
  assert.equal(encode(read('s.show=')), '');
  // A non-empty choice equal to the author default leaves no entry.
  assert.equal(read('g.grain-default=month').choices.size, 0);
  assert.equal(encode(read('g.grain-default=month')), '');
  assert.equal(read('s.show-default=sales.revenue').choices.size, 0);
  assert.equal(encode(read('s.show-default=sales.revenue')), '');
  // Empty overrides a non-null default; a different choice is kept.
  assert.equal(read('g.grain-default=').choices.get('grain-default'), null);
  assert.equal(encode(read('g.grain-default=')), 'g.grain-default=');
  assert.equal(read('s.show-default=').choices.get('show-default'), null);
  assert.equal(read('g.grain-default=week').choices.get('grain-default'), 'week');
  assert.equal(read('s.show-default=sales.units').choices.get('show-default'), 'sales.units');
  // Manually built states: null is written, a default-equal choice is not.
  assert.equal(encode({ ...defaults(), choices: new Map([['grain-default', null], ['show-default', 'sales.units']]) }),
    'g.grain-default=&s.show-default=sales.units');
  assert.equal(encode({ ...defaults(), choices: new Map([['show-default', 'sales.revenue']]) }), '');
});

test('choices keep their place among the other address keys', () => {
  const state = read('s.show=sales.units&range=last%207%20days&g.grain=week');
  assert.equal(encode(state), 'range=last%207%20days&g.grain=week&s.show=sales.units');
  assert.deepEqual(read(encode(state)), state);
});

test('unavailable or unoffered choices are skipped with reasons and the rest still applies', () => {
  for (const bad of [
    'g.grain=year', // a known grain the author did not offer
    'g.grain=fortnight', // not a Cube grain at all
    'g.grain=secret',
    'g.unknown=week',
    'g.show=sales.units', // g. on a field switcher
    's.grain=week', // s. on a time-grain switcher
    's.show=sales.profit', // in meta, not offered
    's.show=sales.date', // a time dimension, not offered
    's.show=sales.secret', // not offered
    's.show-hidden=sales.secret', // offered, but not in this person's meta
    's.with-time=sales.date', // offered, but a time dimension
    's.unknown=sales.units',
    'g.grain=week&g.grain=day', // a repeated singleton invalidates the key wholly
    'g.grain', // no value at all
    'g.a.b=week', // id does not match the format's pattern
    'g.grain=%xy', // bad percent encoding
  ]) {
    const state = read('g.grain-default=week&' + bad);
    assert.ok(state.reasons.length, bad);
    assert.equal(encode(state), 'g.grain-default=week', bad);
    assert.ok(!state.reasons.join('').includes('secret'), bad);
  }
});

test('a field choice needs this person\'s meta, a grain does not', () => {
  const noMeta = modelFor([grain, show], []);
  assert.equal(parseView('g.grain=week', noMeta).choices.get('grain'), 'week');
  const missing = parseView('s.show=sales.units', noMeta);
  assert.equal(missing.choices.size, 0);
  assert.ok(missing.reasons.length);
});

test('formatView refuses unknown ids, unoffered, unavailable and non-string choices', () => {
  for (const choices of [
    new Map([['nope', 'week']]),
    new Map([['grain', 'year']]),
    new Map([['grain', 'fortnight']]),
    new Map([['show', 'sales.profit']]),
    new Map([['show', 'sales.secret']]),
    new Map([['with-time', 'sales.date']]),
    new Map([['grain', 42]]),
    new Map([['grain', undefined]]),
  ]) {
    assert.equal(encode({ ...defaults(), choices }), null, JSON.stringify([...choices]));
  }
});
