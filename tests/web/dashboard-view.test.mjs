import { test } from 'node:test';
import assert from 'node:assert/strict';
import { formatView, parseView, viewModel } from '../../web/client/src/components/dashboard/viewState.js';
import { toKeep, toRestore } from '../../web/client/src/components/returnRoute.js';

const field = 'sales.channel';
const time = 'sales.date';
const source = { query: { dimensions: [field], timeDimensions: [{ dimension: time, granularity: 'month' }] } };
const controls = [
  { type: 'filter', id: '__proto__', member: field, operator: 'equals', values: ['Web'] },
  { type: 'filter', id: 'country', member: 'sales.country', operator: 'equals', values: [], defaultFrom: 'country' },
];
const widgets = [...controls, { type: 'chart', id: 'tile-4' }, { type: 'chart', id: 'tile-5', crossFilter: false }];
const dashboard = { items: [{ id: 4, report: source }, { id: 5, report: source }], layout: { widgets, crossFilter: true } };
const meta = [{ dimensions: [{ name: field, type: 'string' }, { name: 'sales.country', type: 'string' }, { name: time, type: 'time' }] }];
const model = viewModel(dashboard, meta);
const read = text => parseView(text, model);
const encode = view => formatView(view, model);

test('dashboard view round trips explicit choices and canonicalizes keys, escapes, plus, empty text and null', () => {
  const state = read('x.tile-4=is~sales.channel~~!n&f.__proto__=equals~A+B!1C!0!0~&range=this%20year&x.tile-4=not~sales.date~month~2025-01-01');
  assert.deepEqual(state.reasons, []);
  assert.deepEqual(state.values.get('__proto__'), ['A+B~C!!', '']);
  assert.equal(state.cross.get('tile-4')[0].parts[0].value, null);
  assert.equal(encode(state), 'range=this%20year&f.__proto__=equals~A%2BB!1C!0!0~&x.tile-4=is~sales.channel~~!n&x.tile-4=not~sales.date~month~2025-01-01');
  assert.deepEqual(read(encode(state)), state);
  assert.equal(encode(read('f.__proto__=equals~Web')), '');
  assert.equal(encode(read('f.__proto__=')), 'f.__proto__=');
  assert.equal(encode(read('f.country=')), 'f.country=');
  assert.equal(encode(read('')), '');
});

test('a bad part stays out, duplicate singleton values all stay out, no raw text in the notice', () => {
  for (const bad of ['f.__proto__=equals', 'f.__proto__=set', 'f.__proto__=equals~!n', 'f.__proto__=equals~!z',
    'f.__proto__=equals~%00', 'f.__proto__=equals~%xy', 'f.__proto__=equals~' + 'a'.repeat(201),
    'f.__proto__=equals~X&f.__proto__=%xy', 'f.unknown=equals~secret', 'f.__proto__=equals' + '~x'.repeat(101),
    'x.tile-4=is~sales.country~~secret', 'x.tile-4=is~sales.date~month~2025-02-30',
    'x.tile-4=is~sales.channel~day~!n', 'x.tile-4=is~sales.channel~~secret' + '~sales.channel~~A'.repeat(6),
    'x.tile-5=is~sales.channel~~secret', 'x.tile-4=bad~sales.channel~~secret', 'x.tile-4=is~sales.channel~~secret&'.repeat(21).slice(0, -1)]) {
    const state = read('range=last%207%20days&' + bad);
    assert.ok(state.reasons.length, bad);
    assert.equal(encode(state), 'range=last%207%20days', bad);
    assert.ok(!state.reasons.join('').includes('secret'));
  }
});

test('refuse oversized addresses and unsupported versions in full', () => {
  for (const bad of ['v=2', 'v=1&v=1', 'v=%AA', 'k'.repeat(8000), 'k=&'.repeat(100)]) {
    const state = read('range=last%207%20days&' + bad);
    assert.equal(encode(state), '');
    assert.ok(state.reasons.length);
  }
  assert.equal(encode({ ...read(''), values: new Map([['country', ['x'.repeat(8000)]]]) }), null);
});

test('no pick from a missing, unshared, SQL, disabled or inaccessible source', () => {
  const search = 'x.tile-4=is~sales.channel~~Web';
  for (const altered of [
    viewModel({ ...dashboard, items: [] }, meta),
    viewModel({ ...dashboard, items: [{ id: 4, report: null }] }, meta),
    viewModel({ ...dashboard, items: [{ id: 4, report: { ...source, query_kind: 'sql' } }] }, meta),
    viewModel({ ...dashboard, layout: { widgets, crossFilter: false } }, meta),
    viewModel(dashboard, []),
  ]) assert.equal(parseView(search, altered).cross.size, 0);
});

test('sign-in sends a bare path and can restore only a matching dashboard in this tab within ten minutes', () => {
  const route = '#/dashboards/12?f.a=equals~secret';
  const { path, kept } = toKeep(route, 100);
  assert.equal(path, '#/dashboards/12');
  assert.equal(toRestore(path, kept, 101), route);
  for (const target of [path + '?own', '#/dashboards/11', '#/home', 'https://example.org']) assert.equal(toRestore(target, kept, 101), null);
  for (const invalid of [null, [], { ...kept, query: 'other' }, { ...kept, at: 120 }, { ...kept, search: 4 }]) {
    assert.equal(toRestore(path, invalid, 101), null);
  }
  assert.equal(toRestore(path, kept, 600100), null);
  assert.equal(toKeep(path + '?' + 'x'.repeat(8001), 1).kept, null);
  assert.equal(toKeep('#/reports/4?secret', 1).kept, null);
});

test('saved range is the implicit default and only a different explicit range is kept', () => {
  const saved = viewModel({ ...dashboard, date_range: 'last 7 days' }, meta);
  assert.equal(formatView(parseView('range=last%207%20days', saved), saved), '');
  assert.deepEqual(parseView('range=last%207%20days', saved).reasons, []);
  assert.equal(formatView(parseView('range=this%20year', saved), saved), 'range=this%20year');
  assert.equal(formatView({ range: 'last 7 days', values: new Map(), cross: new Map() }, saved), '');
});

test('a print range stays local during sign-in and restores only on the matching print page', () => {
  const path = '#/print/dashboards/42';
  const route = path + '?range=last%207%20days';
  const { path: sent, kept } = toKeep(route, 10);
  assert.equal(sent, path);
  assert.equal(toRestore(path, kept, 20), route);
  assert.equal(toRestore('#/dashboards/42', kept, 20), null);
  assert.equal(toRestore('#/print/dashboards/43', kept, 20), null);
});

test('a reader default never enters the shared layout or the encoded preset', () => {
  const current = viewModel(dashboard, meta, 'Personal marker');
  const control = current.controls.find(c => c.defaultFrom);
  assert.deepEqual(control.values, ['Personal marker']);
  assert.deepEqual(controls[1].values, []);
  const base = parseView('', current);
  assert.equal(formatView(base, current), '');
  base.values.set(control.id, []);
  assert.equal(formatView(base, current), 'f.country=');
  assert.deepEqual(parseView('f.country=', current).values.get(control.id), []);
  assert.deepEqual(viewModel(dashboard, meta, null).controls[1].values, []);
});

test('only known calendar ranges round trip for a time range control', () => {
  const widget = { type: 'filter', id: 'date', member: time, operator: 'inDateRange', values: [] };
  const fields = viewModel({ layout: { widgets: [widget] } }, meta);
  const view = parseView('', fields);
  view.values.set('date', ['last 30 days']);
  assert.deepEqual(parseView(formatView(view, fields), fields).values.get('date'), ['last 30 days']);
  view.values.set('date', ['unknown period']);
  assert.equal(parseView(formatView(view, fields), fields).reasons.length, 1);
});

test('cross-filter links check the switched grouping even when the mark appears first', () => {
  const switches = [
    { id: 'grain', type: 'time-grain', grains: ['month', 'day'], default: null },
    { id: 'field', type: 'field-switcher', members: [field, 'sales.country'], default: null },
  ];
  const mixed = viewModel({ ...dashboard, layout: { ...dashboard.layout, widgets: [...widgets, ...switches] } },
    [{ ...meta[0], name: 'sales' }]);
  const query = 'x.tile-4=is~sales.country~~France~sales.date~day~2025-01-01&g.grain=day&s.field=sales.country';
  const first = parseView(query, mixed);
  assert.deepEqual(first.reasons, []);
  assert.equal(first.cross.get('tile-4')[0].parts.length, 2);
  assert.deepEqual(parseView(formatView(first, mixed), mixed), first);
  assert.equal(parseView('x.tile-4=is~sales.channel~~Web&s.field=sales.country', mixed).cross.size, 0);
});
