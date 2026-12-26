import assert from 'node:assert/strict';
import { regional, tabbed } from './fixture.mjs';

const tile = '.tile[data-tile="8"]';

// Start with the regional headline. Replace the country control with a measure
// switcher so a single tile has both a field choice and a time grain.
const controls = structuredClone(regional);
controls.layout.widgets[0] = {
  id: 'metric', type: 'field-switcher', label: 'Measure', members: ['sales.revenue', 'sales.count'],
  default: null, exclude: ['tile-9'], position: controls.layout.widgets[0].position,
};

export async function releaseDashboard(page, api, loads) {
  api.set('/api/dashboards/2', controls);
  await page.goto('#/dashboards/2');
  assert.equal(await page.count(tile + ' time'), 1);
  const start = loads.length;
  // Hold the first two successful responses independently, even after cancellation.
  await page.eval(() => {
    const fetch = window.fetch;
    window.held = [];
    window.restoreLoads = () => { window.fetch = fetch; delete window.restoreLoads; };
    window.fetch = async (url, init) => {
      if (!String(url).startsWith('/cubejs-api/v1/load') || window.held.length >= 2) return fetch(url, init);
      const response = await fetch(url, { ...init, signal: undefined });
      return new Promise(resolve => window.held.push(() => resolve(response)));
    };
  });
  const loading = async n => {
    await page.waitFor(count => window.held.length === count, 'held response', { args: [n] });
    assert.equal(await page.count(tile + '[aria-busy=true] [role=status]'), 1);
    assert.equal(await page.count(tile + ' :is(.kpi, time, .tile-toggle, .tile-row button, tbody)'), 0);
  };
  try {
    await page.choose('.canvas-field-switcher select', 'Count');
    await loading(1);
    await page.click('.canvas-time-grain [role=radio]', 'Quarter');
    await loading(2);
    assert.deepEqual(loads.slice(start).map(q => [q.measures[0], q.timeDimensions[0].granularity]),
      [['sales.count', 'month'], ['sales.count', 'quarter']]);
    await page.eval(() => window.held[1]());
    await page.settled();
    const current = await page.text(tile);
    assert.match(current, /Showing Count/);
    assert.match(current, /Grouped by quarter/);
    assert.equal(await page.count(tile + ' time'), 1);
    const data = await page.texts(tile + ' .kpi');
    assert.ok(data.length);
    const fresh = () => page.eval(selector => document.querySelector(selector + ' time').dateTime, tile);
    const timestamp = await fresh();
    await page.eval(() => window.held[0]());
    await page.settled();
    assert.deepEqual(await page.texts(tile + ' .kpi'), data);
    assert.equal(await fresh(), timestamp);
    assert.match(await page.text(tile), /Grouped by quarter/);
    await page.click('button', 'Reset filters');
    await page.settled();
    assert.doesNotMatch(await page.text(tile), /Showing Count|Grouped by quarter/);
    assert.equal(loads.at(-1).measures[0], 'sales.revenue');
    assert.equal(loads.at(-1).timeDimensions[0].granularity, 'month');
  } finally {
    api.set('/api/dashboards/2', regional);
    await page.eval(() => { window.restoreLoads?.(); });
  }

  api.set('/api/dashboards/3', tabbed);
  await page.goto('#/dashboards/3');
  await page.click('.canvas-tabs button', 'Category');
  await page.settled();
  await page.click('a', 'Print view');
  await page.settled();
  await page.send('Emulation.setEmulatedMedia', { media: 'print' });
  try {
    assert.equal(await page.eval(() => matchMedia('print').matches), true);
    assert.deepEqual(await page.texts('.paper .tile-title'), ['Revenue by category']);
    assert.equal(await page.eval(() => document.querySelector('.paper .tile-title').checkVisibility()), true);
  } finally {
    await page.send('Emulation.setEmulatedMedia', { media: 'screen' });
    api.delete('/api/dashboards/3');
  }
}
