// /api/dashboards/:id layout: GET derives a layout from the dashboard's tiles, PUT {layout} saves a new one.
// A chart widget is named tile-<item id> and carries no report key: the tile it names says which report it shows.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { api, objects, useSession } from './lib.mjs';

// Signed in for the whole file (plan 1.3 package 3): api() sends the session's cookie, CSRF token and Origin.
useSession();

const getLayout = async (dashboardId) => (await api('GET', `/api/dashboards/${dashboardId}`)).body.layout;
const putLayout = (dashboardId, layout) => api('PUT', `/api/dashboards/${dashboardId}`, { layout });
const below = (layout) => layout.widgets.reduce((bottom, w) => Math.max(bottom, w.position.y + w.position.h), 0);

// A dashboard with two tiles of different widths, and the layout GET first reads back.
async function withTiles(t) {
  const o = objects(t);
  const d = await o.dashboard();
  const c = await o.report();
  const half = await o.tile(d.id, c.id);
  const wide = await o.tile(d.id, c.id, 2);
  return { o, d, c, half, wide };
}

test('an empty dashboard reads back an empty layout', async (t) => {
  const d = await objects(t).dashboard();
  const res = await api('GET', `/api/dashboards/${d.id}`);
  assert.equal(res.status, 200);
  assert.deepEqual(res.body.layout, { widgets: [], crossFilter: false });
  assert.deepEqual(res.body.items, []);
});

test('GET /api/dashboards/:id includes a layout derived from its tiles', async (t) => {
  const { d, half, wide } = await withTiles(t);
  const res = await api('GET', `/api/dashboards/${d.id}`);
  assert.equal(res.status, 200);
  assert.deepEqual(Object.keys(res.body.layout).sort(), ['crossFilter', 'widgets']);
  assert.equal(res.body.layout.crossFilter, false);
  const [first, second] = res.body.layout.widgets;
  assert.deepEqual(res.body.layout.widgets.map((w) => w.id), [`tile-${half.id}`, `tile-${wide.id}`], 'charts are named by their tile, in tile order');
  assert.deepEqual([first.type, second.type], ['chart', 'chart']);
  for (const w of res.body.layout.widgets) {
    assert.ok(!('report' in w), 'a chart widget carries no report key');
    assert.ok(!('report_id' in w));
    assert.deepEqual(Object.keys(w.position).sort(), ['h', 'w', 'x', 'y']);
    assert.ok(Number.isInteger(w.position.x) && Number.isInteger(w.position.y) && w.position.x >= 0 && w.position.y >= 0);
    assert.ok(w.position.w >= 1 && w.position.x + w.position.w <= 12, 'inside the 12 columns');
    assert.ok(w.position.h >= 1);
  }
  assert.deepEqual([first.position.w, second.position.w], [6, 12], 'a half tile takes 6 columns, a wide tile 12');
  const overlap = first.position.x < second.position.x + second.position.w && second.position.x < first.position.x + first.position.w &&
    first.position.y < second.position.y + second.position.h && second.position.y < first.position.y + first.position.h;
  assert.equal(overlap, false, 'the tiles do not overlap');
});

test('PUT /api/dashboards/:id with {layout} moves a widget and GET persists it', async (t) => {
  const { d } = await withTiles(t);
  const before = await api('GET', `/api/dashboards/${d.id}`);
  const layout = structuredClone(before.body.layout);
  const moved = layout.widgets[0];
  moved.position = { ...moved.position, x: 0, y: below(layout) + 1 };
  const res = await putLayout(d.id, layout);
  assert.equal(res.status, 200);
  const after = await api('GET', `/api/dashboards/${d.id}`);
  assert.deepEqual(after.body.layout, layout, 'the moved position is read back');
  assert.deepEqual(after.body.items, before.body.items, 'moving a widget changes no tile');
  assert.equal(after.body.name, before.body.name);
});

test('PUT /api/dashboards/:id with {layout} adds a text widget and GET persists it', async (t) => {
  const { d } = await withTiles(t);
  const layout = await getLayout(d.id);
  const text = { id: 'text-1', type: 'text', markdown: '# A note\n\nHello from the layout test.', position: { x: 0, y: below(layout) + 1, w: 12, h: 3 } };
  const next = { ...structuredClone(layout), widgets: [...structuredClone(layout).widgets, text] };
  assert.equal((await putLayout(d.id, next)).status, 200);
  assert.deepEqual(await getLayout(d.id), next);
});

test('a chart widget with a report key is refused with 400 and changes nothing', async (t) => {
  const { d, c } = await withTiles(t);
  const original = await getLayout(d.id);
  const layout = structuredClone(original);
  layout.widgets[0].report = c.id;
  assert.equal((await putLayout(d.id, layout)).status, 400);
  assert.deepEqual(await getLayout(d.id), original);
});

test('a layout whose charts do not match the tiles is refused with 409 and changes nothing', async (t) => {
  const { d, half } = await withTiles(t);
  const original = await getLayout(d.id);
  const missing = structuredClone(original);
  missing.widgets = missing.widgets.filter((w) => w.id !== `tile-${half.id}`);
  assert.equal((await putLayout(d.id, missing)).status, 409, 'a tile left out of the layout');
  const unknown = structuredClone(original);
  unknown.widgets = [...unknown.widgets, { id: 'tile-999999', type: 'chart', position: { x: 0, y: below(original) + 1, w: 12, h: 3 } }];
  assert.equal((await putLayout(d.id, unknown)).status, 409, 'a chart for a tile the dashboard does not have');
  assert.deepEqual(await getLayout(d.id), original);
});

test('an invalid layout document is refused with 400 and changes nothing', async (t) => {
  const { d } = await withTiles(t);
  const original = await getLayout(d.id);
  const variants = [
    (layout) => { layout.widgets[0].position = { ...layout.widgets[0].position, x: 11, w: 2 }; },
    (layout) => { layout.widgets[0].position = { ...layout.widgets[0].position, x: -1 }; },
    (layout) => { layout.widgets[0].position = { ...layout.widgets[0].position, h: 0 }; },
    (layout) => { layout.widgets[1].position = { ...layout.widgets[0].position }; },
    (layout) => { delete layout.widgets[0].position; },
    (layout) => { layout.widgets[0].type = 'bogus'; },
  ];
  for (const change of variants) {
    const layout = structuredClone(original);
    change(layout);
    assert.equal((await putLayout(d.id, layout)).status, 400, JSON.stringify(layout.widgets[0]));
    assert.deepEqual(await getLayout(d.id), original, 'a refused update leaves the original layout');
  }
});
