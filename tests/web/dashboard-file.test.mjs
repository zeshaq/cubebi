import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dashboardFile, readDashboardFile } from '../../web/client/src/components/dashboardFile.js';

const UID_REVENUE = '7d0f4c1e-5b0a-4a55-9c6e-3f1c1c0f9a01';
const UID_ORDERS = '7d0f4c1e-5b0a-4a55-9c6e-3f1c1c0f9a02';
const UID_UNKNOWN = '7d0f4c1e-5b0a-4a55-9c6e-3f1c1c0f9a99';

const makeItem = (id, uid, extra = {}) => ({
  id,
  report: {
    uid,
    id: 9100 + id,
    name: `Secret report ${uid}`,
    owner: 'secret-owner@example.test',
    query: { measures: ['sales.revenue'], filters: [{ value: 'SECRET-FILTER' }], sql: 'SELECT SECRET_SQL' },
    viz: { type: 'line' },
    created_at: '2026-01-01T00:00:00.000Z',
    ...extra,
  },
});

const items = () => [makeItem(11, UID_REVENUE), makeItem(12, UID_ORDERS)];

const layout = (crossFilter = false) => ({
  widgets: [
    { id: 'tile-11', type: 'chart', position: { x: 0, y: 0, w: 6, h: 4 } },
    { id: 'tile-12', type: 'chart', position: { x: 6, y: 0, w: 6, h: 4 } },
  ],
  crossFilter,
});

const validDoc = () => ({
  formatVersion: 1,
  title: 'Sales',
  description: 'Monthly',
  settings: { dateRange: null, timeZone: null, crossFilter: false },
  widgets: [
    { id: 'tile-11', type: 'chart', position: { x: 0, y: 0, w: 6, h: 4 }, report: UID_REVENUE },
    { id: 'tile-12', type: 'chart', position: { x: 6, y: 0, w: 6, h: 4 }, report: UID_ORDERS },
  ],
});

const keysOf = (value, found = new Set()) => {
  if (Array.isArray(value)) value.forEach((entry) => keysOf(entry, found));
  else if (value && typeof value === 'object') {
    for (const [key, entry] of Object.entries(value)) {
      found.add(key);
      keysOf(entry, found);
    }
  }
  return found;
};

test('dashboardFile exports a format v1 object referencing report uids only', () => {
  const exported = dashboardFile('Sales', 'Monthly', layout(), items());
  assert.deepEqual(exported, {
    formatVersion: 1,
    title: 'Sales',
    description: 'Monthly',
    settings: { dateRange: null, timeZone: null, crossFilter: false },
    widgets: [
      { id: 'tile-11', type: 'chart', position: { x: 0, y: 0, w: 6, h: 4 }, report: UID_REVENUE },
      { id: 'tile-12', type: 'chart', position: { x: 6, y: 0, w: 6, h: 4 }, report: UID_ORDERS },
    ],
  });
  assert.deepEqual(dashboardFile('Sales', 'Monthly', layout(true), items()).settings, { dateRange: null, timeZone: null, crossFilter: true });
  assert.deepEqual(dashboardFile('Sales', '', layout(), items()).description, '');
});

test('dashboardFile follows the layout order, not the items order, and ignores unmatched items', () => {
  const exported = dashboardFile('Sales', 'Monthly', layout(), [...items()].reverse());
  assert.deepEqual(exported.widgets.map((widget) => widget.report), [UID_REVENUE, UID_ORDERS]);
  const withExtra = dashboardFile('Sales', 'Monthly', layout(), [...items(), makeItem(13, UID_UNKNOWN)]);
  assert.deepEqual(withExtra.widgets.map((widget) => widget.report), [UID_REVENUE, UID_ORDERS]);
});

test('dashboardFile leaks no query, owner or other report data', () => {
  const exported = dashboardFile('Sales', 'Monthly', layout(), items());
  const text = JSON.stringify(exported);
  for (const leaked of ['SECRET-FILTER', 'SECRET_SQL', 'secret-owner@example.test', 'Secret report', '9100', '9101', '9102', '2026-01-01']) {
    assert.equal(text.includes(leaked), false, `export must not contain ${leaked}`);
  }
  for (const key of keysOf(exported)) {
    assert.equal(['query', 'owner', 'sql', 'viz', 'created_at'].includes(key), false, `export must not hold ${key}`);
  }
  for (const widget of exported.widgets) assert.equal(typeof widget.report, 'string', 'report is a uid string, not a report object');
});

test('dashboardFile rejects a chart with no matching item and a matching item with no uid', () => {
  const withOrphan = {
    widgets: [...layout().widgets, { id: 'tile-99', type: 'chart', position: { x: 0, y: 4, w: 6, h: 4 } }],
    crossFilter: false,
  };
  assert.throws(() => dashboardFile('Sales', 'Monthly', withOrphan, items()), /no matching report/);
  assert.throws(() => dashboardFile('Sales', 'Monthly', layout(), [{ id: 11, report: {} }, makeItem(12, UID_ORDERS)]), Error);
  assert.throws(() => dashboardFile('Sales', 'Monthly', layout(), [{ id: 11, report: { uid: 42 } }, makeItem(12, UID_ORDERS)]), Error);
});

test('roundtrip: readDashboardFile of an exported file returns the layout, with the same items', () => {
  for (const crossFilter of [false, true]) {
    const original = layout(crossFilter);
    const exported = dashboardFile('Sales', 'Monthly', original, items());
    assert.deepEqual(readDashboardFile(JSON.stringify(exported), items()), { ...original, timeZone: null });
  }
  assert.deepEqual(readDashboardFile(JSON.stringify(dashboardFile('Sales', '', { widgets: [], crossFilter: false }, [])), []),
    { widgets: [], crossFilter: false, timeZone: null });
});

test('readDashboardFile remaps widget ids to the new item ids, matching by report uid', () => {
  const exported = dashboardFile('Sales', 'Monthly', layout(true), items());
  const remapped = readDashboardFile(JSON.stringify(exported), [makeItem(22, UID_ORDERS), makeItem(21, UID_REVENUE)]);
  assert.deepEqual(remapped, {
    widgets: [
      { id: 'tile-21', type: 'chart', position: { x: 0, y: 0, w: 6, h: 4 } },
      { id: 'tile-22', type: 'chart', position: { x: 6, y: 0, w: 6, h: 4 } },
    ],
    crossFilter: true,
    timeZone: null,
  });
  const handWritten = JSON.stringify({
    ...validDoc(),
    settings: { dateRange: null, timeZone: null, crossFilter: true },
    widgets: [
      { id: 'tile-99', type: 'chart', position: { x: 0, y: 0, w: 12, h: 7 }, report: UID_ORDERS },
      { id: 'tile-98', type: 'chart', position: { x: 0, y: 7, w: 12, h: 7 }, report: UID_REVENUE },
    ],
  });
  assert.deepEqual(readDashboardFile(handWritten, [makeItem(31, UID_REVENUE), makeItem(32, UID_ORDERS)]), {
    widgets: [
      { id: 'tile-32', type: 'chart', position: { x: 0, y: 0, w: 12, h: 7 } },
      { id: 'tile-31', type: 'chart', position: { x: 0, y: 7, w: 12, h: 7 } },
    ],
    crossFilter: true,
    timeZone: null,
  });
});

test('missing, private or extra reports block import instead of silently losing charts', () => {
  for (const target of [[], [items()[0]], [...items(), makeItem(13, UID_UNKNOWN)], [items()[0], {id: 2, report: null}]]) {
    assert.throws(() => readDashboardFile(JSON.stringify(validDoc()), target), /report/);
  }
});

test('remaps filter exclusions across tabs with repeated reports', () => {
  const doc = validDoc();
  doc.widgets[1].report = UID_REVENUE;
  doc.widgets = [{ type: 'tabs', id: 'tabs', position: doc.widgets[0].position,
    tabs: [{ id: 'one', title: 'One', widgets: doc.widgets }] },
    { type: 'filter', id: 'control', position: { x: 0, y: 4, w: 6, h: 3 }, member: 'sales.name',
      operator: 'equals', values: [], exclude: ['tile-12'] }];
  const result = readDashboardFile(JSON.stringify(doc), [makeItem(31, UID_REVENUE), makeItem(40, UID_REVENUE)]);
  assert.deepEqual(result.widgets[1].exclude, ['tile-40']);
});

test('readDashboardFile rejects invalid data', () => {
  for (const text of ['', '{', 'not json', 'null', '[]', '"Sales"', '42']) {
    assert.throws(() => readDashboardFile(text, items()), Error, text);
  }
  for (const text of [null, undefined, 42, {}]) {
    assert.throws(() => readDashboardFile(text, items()), Error, String(text));
  }
  const mutations = [
    (doc) => { delete doc.formatVersion; },
    (doc) => { doc.formatVersion = 2; },
    (doc) => { doc.formatVersion = '1'; },
    (doc) => { delete doc.title; },
    (doc) => { doc.title = 42; },
    (doc) => { delete doc.description; },
    (doc) => { doc.description = null; },
    (doc) => { delete doc.settings; },
    (doc) => { doc.settings = {}; },
    (doc) => { doc.settings.crossFilter = 'false'; },
    (doc) => { doc.settings.crossFilter = 1; },
    (doc) => { delete doc.widgets; },
    (doc) => { doc.widgets = {}; },
    (doc) => { doc.widgets = [null]; },
    (doc) => { delete doc.widgets[0].id; },
    (doc) => { doc.widgets[0].type = 'text'; },
    (doc) => { delete doc.widgets[0].position; },
    (doc) => { doc.widgets[0].position = null; },
    (doc) => { delete doc.widgets[0].position.h; },
    (doc) => { delete doc.widgets[0].report; },
    (doc) => { doc.widgets[0].report = 42; },
  ];
  for (const mutate of mutations) {
    const doc = validDoc();
    mutate(doc);
    assert.throws(() => readDashboardFile(JSON.stringify(doc), items()), Error, JSON.stringify(doc));
  }
  assert.throws(() => readDashboardFile(JSON.stringify(validDoc()), null), Error);
  assert.throws(() => readDashboardFile(JSON.stringify(validDoc()), {}), Error);
});

test('dashboardFile rejects invalid inputs', () => {
  for (const [title, description] of [['', 'Monthly'], [42, 'Monthly'], [null, 'Monthly'], ['Sales', 42], ['Sales', null], ['Sales', undefined]]) {
    assert.throws(() => dashboardFile(title, description, layout(), items()), Error, `${title} / ${description}`);
  }
  for (const badLayout of [null, undefined, {}, { widgets: {}, crossFilter: false }, { widgets: [], crossFilter: 'false' }, { widgets: [], crossFilter: 1 }, { widgets: [] }]) {
    assert.throws(() => dashboardFile('Sales', 'Monthly', badLayout, items()), Error, JSON.stringify(badLayout));
  }
  for (const badItems of [null, undefined, {}]) {
    assert.throws(() => dashboardFile('Sales', 'Monthly', layout(), badItems), Error, String(badItems));
  }
  const textWidget = { widgets: [{ id: 'tile-11', type: 'text', position: { x: 0, y: 0, w: 6, h: 4 } }], crossFilter: false };
  assert.throws(() => dashboardFile('Sales', 'Monthly', textWidget, items()), Error);
  const noPosition = { widgets: [{ id: 'tile-11', type: 'chart' }], crossFilter: false };
  assert.throws(() => dashboardFile('Sales', 'Monthly', noPosition, items()), Error);
  const noId = { widgets: [{ type: 'chart', position: { x: 0, y: 0, w: 6, h: 4 } }], crossFilter: false };
  assert.throws(() => dashboardFile('Sales', 'Monthly', noId, items()), Error);
});

test('neither function mutates its inputs', () => {
  const frozenItems = Object.freeze(items().map((entry) => Object.freeze({ ...entry, report: Object.freeze({ ...entry.report }) })));
  const frozenLayout = Object.freeze({
    widgets: Object.freeze(layout().widgets.map((widget) => Object.freeze({ ...widget, position: Object.freeze({ ...widget.position }) }))),
    crossFilter: false,
  });
  const exported = dashboardFile('Sales', 'Monthly', frozenLayout, frozenItems);
  assert.deepEqual(readDashboardFile(JSON.stringify(exported), frozenItems), { ...layout(), timeZone: null });
  const before = JSON.stringify({ items: items(), layout: layout() });
  dashboardFile('Sales', 'Monthly', layout(), items());
  assert.equal(JSON.stringify({ items: items(), layout: layout() }), before);
});

test('roundtrip preserves an auto-refresh interval', () => {
  const original = { ...layout(), refresh: 300 };
  const exported = dashboardFile('Sales', 'Monthly', original, items());
  assert.equal(exported.settings.refresh, 300);
  assert.deepEqual(readDashboardFile(JSON.stringify(exported), items()), { ...original, timeZone: null });
});

test('dashboardFile preserves a non-null timeZone and defaults absent or null to null', () => {
  for (const timeZone of ['UTC', 'Europe/Berlin', 'Asia/Tokyo', 'America/New_York']) {
    assert.equal(dashboardFile('Sales', 'Monthly', { ...layout(), timeZone }, items()).settings.timeZone, timeZone);
  }
  assert.equal(dashboardFile('Sales', 'Monthly', { ...layout(), timeZone: null }, items()).settings.timeZone, null);
  assert.equal(dashboardFile('Sales', 'Monthly', layout(), items()).settings.timeZone, null);
});

test('dashboardFile rejects a malformed or unsupported timeZone, including numeric offsets', () => {
  for (const timeZone of ['', 42, true, {}, [], 'Not/AZone', 'Europe/', '+02:00', '-05:00', '+02', '02:00', ' Europe/Berlin']) {
    assert.throws(() => dashboardFile('Sales', 'Monthly', { ...layout(), timeZone }, items()), /timeZone/, String(timeZone));
  }
});

test('readDashboardFile preserves a non-null timeZone and an explicit null resets the zone', () => {
  for (const timeZone of ['UTC', 'Europe/Berlin', 'Asia/Tokyo', 'America/New_York']) {
    const doc = validDoc();
    doc.settings.timeZone = timeZone;
    assert.equal(readDashboardFile(JSON.stringify(doc), items()).timeZone, timeZone);
  }
  const imported = readDashboardFile(JSON.stringify(validDoc()), items());
  assert.equal(Object.prototype.hasOwnProperty.call(imported, 'timeZone'), true);
  assert.equal(imported.timeZone, null);
});

test('readDashboardFile rejects a malformed or unsupported timeZone, including numeric offsets', () => {
  for (const timeZone of ['', 42, true, {}, [], 'Not/AZone', 'Europe/', '+02:00', '-05:00', '+02', '02:00', ' Europe/Berlin']) {
    const doc = validDoc();
    doc.settings.timeZone = timeZone;
    assert.throws(() => readDashboardFile(JSON.stringify(doc), items()), /timeZone/, String(timeZone));
  }
});

test('readDashboardFile tolerates a document without a timeZone key', () => {
  const doc = validDoc();
  delete doc.settings.timeZone;
  const imported = readDashboardFile(JSON.stringify(doc), items());
  assert.equal(Object.prototype.hasOwnProperty.call(imported, 'timeZone'), false);
  assert.deepEqual(imported, { widgets: doc.widgets.map(({ report: _report, ...rest }) => rest), crossFilter: false });
});

test('roundtrip preserves a non-null timeZone, alone and with a refresh interval', () => {
  const original = { ...layout(), timeZone: 'Europe/Berlin' };
  const exported = dashboardFile('Sales', 'Monthly', original, items());
  assert.equal(exported.settings.timeZone, 'Europe/Berlin');
  assert.deepEqual(readDashboardFile(JSON.stringify(exported), items()), original);
  const withRefresh = { ...original, refresh: 300 };
  assert.deepEqual(readDashboardFile(JSON.stringify(dashboardFile('Sales', 'Monthly', withRefresh, items())), items()), withRefresh);
});
