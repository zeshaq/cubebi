// A Viewer sees formatted totals and a masked gross margin in both the KPI and the table.
export default async function formats(t) {
  await t.check('the sample annotations drive amounts, counts and rates in the dashboard', async () => {
    const page = await t.page('demo-viewer');
    await page.goto('#/dashboards');
    await page.eval(() => {
      const real = window.fetch;
      window.revenueFormat = null;
      window.fetch = async (url, init) => {
        const response = await real(url, init);
        if (String(url).startsWith('/cubejs-api/v1/load') && response.ok) {
          const body = await response.clone().json();
          const revenue = (body.results?.[0] ?? body).annotation?.measures?.['sales.revenue'];
          if (revenue) window.revenueFormat = revenue.format;
        }
        return response;
      };
    });
    await page.click('.link-card', 'Sales overview Demo dashboard on the seeded retail data. 7 tiles');
    await page.waitFor(() => document.querySelector('h1')?.innerText === 'Sales overview', 'the demo dashboard');
    await page.settled();
    const shown = await page.eval(() => {
      const tile = name => [...document.querySelectorAll('.tile')].find(e => e.querySelector('.tile-title').innerText === name);
      const kpi = name => [...tile('Monthly headline').querySelectorAll('.kpi')]
        .find(e => e.querySelector('.kpi-label').textContent.startsWith(name))?.querySelector('.kpi-value').textContent;
      const table = tile('Top products').querySelector('table');
      const columns = [...table.querySelectorAll('th')].map(th => th.textContent);
      const cell = name => table.tBodies[0].rows[0].cells[columns.findIndex(c => c.startsWith(name))]?.textContent;
      const rates = [...tile('Return rate by country').querySelectorAll('svg text')].some(e => /^\d+\.\d%$/.test(e.textContent));
      return { margin: kpi('Gross margin'), tableMargin: cell('Gross margin'), format: window.revenueFormat, amount: kpi('Revenue'), units: kpi('Units'), revenue: cell('Revenue'), count: cell('Units'), rates };
    });
    t.equal([shown.margin, shown.tableMargin], ['–', '–'], 'masked margins are missing in both views');
    t.equal(shown.format, 'currency', 'the annotation on sales.revenue');
    t.ok(/^\$[\d,.]+[KMB]?$/.test(shown.amount), 'the KPI amount');
    t.ok(/^[\d,.]+[KMB]?$/.test(shown.units), 'the KPI count');
    t.ok(/^\$[\d,.]+$/.test(shown.revenue), 'the table amount');
    t.ok(/^[\d,]+$/.test(shown.count), 'the table count');
    t.ok(shown.rates, 'a percentage on the value axis');
  });
}
