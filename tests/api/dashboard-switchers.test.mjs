import { test } from 'node:test';
import assert from 'node:assert/strict';
import { api, objects, useSession } from './lib.mjs';

useSession();

test('dashboard switchers persist valid choices and reject incompatible or unknown fields atomically', async t => {
  const { id } = await objects(t).dashboard();
  const path = '/api/dashboards/' + id;
  const layout = members => ({ crossFilter: false, widgets: [
    { type: 'field-switcher', id: 'field', position: { x: 0, y: 0, w: 6, h: 3 }, members, default: null },
    { type: 'time-grain', id: 'grain', position: { x: 6, y: 0, w: 6, h: 3 }, grains: ['week', 'month'], default: 'week' },
  ] });
  const good = layout(['sales.units', 'sales.revenue']);
  assert.equal((await api('PUT', path, { layout: good })).status, 200);
  for (const bad of ['sales.channel', 'sales.ordered_at', 'sales.missing', 'orders_overview.count']) {
    assert.equal((await api('PUT', path, { layout: layout(['sales.units', bad]) })).status, 400);
  }
  assert.deepEqual((await api('GET', path)).body.layout, good);
});
