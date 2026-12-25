import assert from 'node:assert/strict';

// Use the same dashboard at phone width with a category and a series name
// wider than the entire tile. Full values must still be available by keyboard.
export async function chartFit(page) {
  const label = 'Accessories for international distributors and wholesale partners';
  await page.send('Emulation.setDeviceMetricsOverride', { width: 320, height: 800, deviceScaleFactor: 1, mobile: false });
  try {
    await page.goto('#/dashboards');
    await page.eval(long => {
      const read = window.fetch;
      window.restoreChartFetch = () => { window.fetch = read; delete window.restoreChartFetch; };
      window.fetch = async (url, init) => {
        const answer = await read(url, init);
        if (answer.status !== 200 || !String(url).startsWith('/cubejs-api/v1/load')) return answer;
        const body = await answer.json();
        for (const result of body.results) {
          for (const row of result.data) {
            if (row['sales.category'] === 'Accessories') row['sales.category'] = long;
            if (row['sales.channel'] === 'Web') row['sales.channel'] = long;
          }
        }
        return new Response(JSON.stringify(body), { headers: { 'Content-Type': 'application/json' } });
      };
    }, label);
    await page.follow('#/dashboards/1');
    await page.noOverflow();
    const { labels, bars, headline } = await page.eval(() => {
      const tile = id => document.querySelector('[data-tile="' + id + '"]');
      return {
        labels: [2, 3].map(id => [...tile(id).querySelectorAll('svg text')].map(e => e.textContent)),
        bars: [...tile(3).querySelectorAll('svg path')].map(e => e.getBoundingClientRect())
          .filter(r => r.width > 30 && r.height > 4 && r.height < 30 && r.left >= 0 && r.right <= innerWidth).length,
        headline: [...tile(1).querySelectorAll('.kpi')].map(e => e.scrollWidth - e.clientWidth),
      };
    });
    assert.ok(labels.every(series => series.some(text => text.startsWith('Acc') && text.endsWith('...'))),
      'long category and legend text are shortened');
    assert.equal(bars, 3, 'the categories have room for their bars');
    assert.deepEqual(headline, [0, 0, 0], 'each KPI fits its column');
    await page.focus('[data-tile="3"] .tile-toggle');
    await page.press('Enter');
    await page.waitFor(text => document.querySelector('[data-tile="3"] table')?.textContent.includes(text),
      'the full category name in the table', { args: [label] });
  } finally {
    await page.eval(() => { window.restoreChartFetch?.(); });
    await page.setWidth('narrow');
  }
}
