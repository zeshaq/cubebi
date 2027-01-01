import assert from 'node:assert/strict';

export async function filteredTileCsv(page, { dashboard, dashboardStamp, deliveryView, api, me, loads }) {
  const target = dashboard.items.find(item => item.report.name === 'Top products');
  const query = { ...target.report.query, filters: [{ member: 'sales.product', operator: 'equals', values: ['Travel case'] }] };
  const items = dashboard.items.map(item => ({ ...item, report: {
    ...item.report, version: 3, ...(item === target && { query }),
  } }));
  const path = '/api/dashboards/1';
  const address = '#/dashboards/1?' + deliveryView;
  api.set(path, { ...dashboard, updated_at: dashboardStamp, items });
  const csv = '.tile-row button[title^="Download all loaded rows"]';
  const button = '[data-tile="' + target.id + '"] ' + csv;
  const explorer = { ...me, role: 'explorer', permissions: [...me.permissions, 'content.download'] };
  try {
    await page.goto(address);
    assert.equal(await page.count(csv), 0);
    api.set('/api/me', explorer);
    const start = loads.length;
    await page.goto(address);
    assert.ok(loads.slice(start).some(q => q.filters?.[0]?.values?.[0] === 'Travel case' &&
      q.timeDimensions?.[0]?.dateRange === 'last 90 days'));
    assert.equal(await page.count(csv), items.length);
    assert.equal(await page.count('[aria-label="Download tile"]'), 0, 'no renderer');
    await page.eval(() => {
      const original = window.fetch;
      window.exportChecks = [];
      window.savedCsv = [];
      HTMLAnchorElement.prototype.click = async function () {
        const data = await (await original(this.href)).text();
        window.savedCsv.push({ name: this.download, data });
      };
      window.fetch = async (url, init) => {
        if (!String(url).endsWith('/download')) return original(url, init);
        window.exportChecks.push([new URL(url, location.href).pathname, JSON.parse(init.body)]);
        if (window.exportChecks.length === 1) return Response.json({ error: 'Not allowed' }, { status: 403 });
        if (window.exportChecks.length === 2) return Response.json({});
        if (window.exportChecks.length === 4) {
          // Simulate a slow reply that ignores cancellation after a new filter.
          await new Promise(resolve => { window.finishCsv = resolve; });
        }
        return Response.json({ ready: true });
      };
    });
    const loaded = loads.length;
    await page.focus(button);
    await page.press('Enter');
    await page.waitFor(() => document.querySelector('.tile-csv-status'), 'refused tile');
    await page.noOverflow();
    await page.click(button);
    await page.waitFor(() => window.exportChecks.length === 2 && document.querySelector('.tile-csv-status'), 'missing approval');
    assert.deepEqual(await page.eval(() => window.savedCsv), []);
    await page.click(button);
    await page.waitFor(() => window.savedCsv.length === 1, 'filtered tile CSV');
    const [file] = await page.eval(() => window.savedCsv);
    assert.match(file.name, /^Top products \d{4}-\d{2}-\d{2}\.csv$/);
    assert.match(file.data, /Travel case/);
    assert.doesNotMatch(file.data, /Laptop|Headphones/);
    assert.equal(file.data.trim().split(/\r?\n/).length, 2);
    assert.equal(loads.length, loaded, 'CSV must reuse the rows on screen');
    assert.deepEqual(await page.eval(() => window.exportChecks[2]), [path + '/download', {
      format: 'csv', tile: target.id, reportId: target.report.id, reportVersion: 3, updatedAt: dashboardStamp,
    }]);
    await page.click(button);
    await page.waitFor(() => !!window.finishCsv, 'pending approval');
    assert.ok(await page.eval(s => document.querySelector(s).disabled, button));
    await page.focus('.page-actions select');
    await page.press('ArrowUp');
    await page.waitFor(() => location.hash.includes('range=last%2030%20days'), 'new range');
    await page.settled();
    await page.eval(() => window.finishCsv());
    await page.settled();
    assert.equal(await page.eval(() => window.savedCsv.length), 1);
    assert.equal(await page.count('.tile-csv-status'), 0);
    await page.noOverflow();
  } finally {
    api.set('/api/me', me);
    api.set(path, dashboard);
  }
}
