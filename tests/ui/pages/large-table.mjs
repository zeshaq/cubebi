// Drive the real client with a synthetic Cube response. A deterministic long page
// exercises scrolling even when the demo data has only a handful of categories.
export default async function largeTable(t) {
  await t.check('large tables window the screen, preserve keyboard navigation and print every row', async () => {
    const page = await t.page('demo-viewer');
    await page.goto('#/reports');
    const href = await page.eval(() => {
      const link = document.querySelector('a.list-main[href^="#/reports/"]').getAttribute('href');
      const id = link.split('/')[2];
      const query = { measures: ['sales.total'], dimensions: ['sales.country'], timeDimensions: [] };
      const viz = { type: 'table', options: { table: { v: 1, pageSize: 200 } } };
      const annotation = {
        measures: { 'sales.total': { type: 'number', shortTitle: 'Total' } },
        dimensions: { 'sales.country': { type: 'string', shortTitle: 'Country' } },
        timeDimensions: {}, segments: {},
      };
      const data = Array.from({ length: 350 }, (_, i) => ({ 'sales.country': 'Place ' + (i + 1), 'sales.total': i + 1 }));
      const fetch = window.fetch;
      window.fetch = async (url, init) => {
        if (url === '/api/reports/' + id) return Response.json({ id: Number(id), name: 'Places', query_kind: 'json', query, viz });
        if (String(url).startsWith('/cubejs-api/v1/load')) {
          return Response.json({
            queryType: 'regularQuery', pivotQuery: { ...query, queryType: 'regularQuery' },
            results: [{ query, annotation, data }],
          });
        }
        return fetch(url, init);
      };
      return link;
    });
    await page.follow(href);
    await page.waitFor(() => document.querySelector('tbody button'), 'first cell');
    t.ok(await page.count('.data-table tbody tr') < 100, 'a 200-row page should render only nearby rows');
    await page.focus('tbody button');
    for (let i = 0; i < 60; i++) await page.press('ArrowDown');
    t.equal(await page.active(), 'Place 61', 'focus after scrolling through the window');
    await page.eval(() => {
      const box = document.querySelector('.table-wrap');
      box.scrollTop = box.scrollHeight;
    });
    await page.waitFor(() => document.querySelector('tbody').innerText.includes('Place 200'), 'end of the first page');
    await page.click('.result-table nav button', 'Next page');
    await page.waitFor(() => document.querySelector('tbody').innerText.includes('Place 201'), 'start of the next page');
    await page.follow(href.replace('#/reports/', '#/print/reports/'));
    await page.waitFor(() => document.querySelectorAll('.paper tbody tr').length === 350, 'all the printed rows');
  });
}
