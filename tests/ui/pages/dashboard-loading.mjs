// Hold Cube loads in the browser, so the assertions exercise the interval between
// changing the dashboard controls and receiving the results without relying on a timer.
const DEMO = 'Sales overview Demo dashboard on the seeded retail data. 7 tiles';

export default async function dashboardLoading(t) {
  await t.check('date changes clear the old results and recover from a failed tile', async () => {
    const page = await t.page('demo-viewer');
    await page.goto('#/dashboards');
    await page.click('.link-card', DEMO);
    await page.waitFor(() => document.querySelector('.tile tbody tr'), 'initial table data');
    await page.settled();
    const tiles = await page.count('.tile');
    t.equal(await page.count('.tile time'), tiles, 'each tile has a refresh time');

    await page.eval(() => {
      const real = window.fetch;
      let first = true;
      const hold = new Promise(resolve => { window.resumeLoads = resolve; });
      window.waiting = false;
      window.fetch = async (url, init) => {
        if (String(url).startsWith('/cubejs-api/v1/load')) {
          window.waiting = true;
          await hold;
          if (first) {
            first = false;
            return new Response(JSON.stringify({ error: 'Temporary failure' }),
              { status: 500, headers: { 'Content-Type': 'application/json' } });
          }
        }
        return real(url, init);
      };
    });
    try {
      await page.choose('.page-actions select', 'Last 90 days');
      await page.waitFor(() => window.waiting, 'first request for the new range');
      t.equal(await page.count('.tile[aria-busy="true"] [role="status"]'), tiles, 'every tile announces loading');
      t.equal(await page.count('.tile :is([role="img"], tbody, .kpi, time, .tile-toggle, .tile-row button)'),
        0, 'no old figures, freshness or actions under the new dates');
    } finally {
      await page.eval(() => window.resumeLoads());
    }
    await page.settled();
    t.equal(await page.count('.tile .error-state'), 1, 'one tile failed');
    t.equal(await page.count('.tile time'), tiles - 1, 'only successful tiles show freshness');
    await page.click('.tile .error-state button', 'Try again');
    await page.settled();
    t.equal(await page.count('.tile[aria-busy="true"], .tile .error-state'), 0, 'all tiles finished');
    t.equal(await page.count('.tile time'), tiles, 'all tiles have data after retry');
    t.ok(await page.count('.tile tbody tr') > 0, 'the table shows the new results');
  });

  await t.check('a late failure cannot replace results after Reset to saved', async () => {
    const page = await t.page('demo-viewer');
    await page.goto('#/dashboards');
    await page.click('.link-card', DEMO);
    await page.waitFor(() => document.querySelector('.tile tbody tr'), 'initial table data');
    await page.settled();
    const original = await page.text('.tile tbody');
    await page.eval(() => {
      const real = window.fetch;
      window.fetch = async (url, init) => {
        if (!String(url).startsWith('/cubejs-api/v1/load')) return real(url, init);
        // Only the superseded request ignores its abort signal. New loads go to the copy.
        window.fetch = real;
        await new Promise(resolve => { window.finishOldLoad = resolve; });
        return new Response(JSON.stringify({ error: 'Outdated answer' }),
          { status: 500, headers: { 'Content-Type': 'application/json' } });
      };
    });
    await page.choose('.page-actions select', 'Last 90 days');
    await page.waitFor(() => Boolean(window.finishOldLoad), 'a held query');
    try {
      await page.click('.view-changed button', 'Reset to saved');
      await page.settled();
    } finally {
      await page.eval(() => window.finishOldLoad());
    }
    await page.settled();
    t.equal(await page.count('.tile .error-state'), 0, 'delayed failure ignored');
    t.equal(await page.text('.tile tbody'), original, 'the saved view stays on screen');
  });
}
