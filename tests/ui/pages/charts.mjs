// The saved charts (#/charts) and the read-only chart view (#/chart/<id>), as an Explorer and as a Viewer.
import { escapeFromAccountMenu, fits, showsTheme, tabOrder } from '../shell.mjs';

// Newest first, as the list shows them; each link's name goes on with the kind, the view and the time of the last change.
const CHARTS = ['Top products', 'Return rate by country', 'Quarterly revenue by segment', 'Orders by channel', 'Revenue by category', 'Revenue by channel', 'Monthly headline'];
const link = (name) => new RegExp(`^${name} (Table|Number|Line|Stacked|Bar|Donut) · (sales|orders_overview) · updated `);

async function openChart(page, name) {
  await page.goto('#/charts');
  const at = (await page.texts('.list-main strong')).indexOf(name);
  // The link's name holds a time, so it is found by its place in the list.
  await page.click(`.list-row:nth-child(${at + 1}) .list-main`);
  await page.waitFor((n) => document.querySelector('h1')?.innerText === n, 'the chart', { args: [name] });
  await page.settled();
}

export default async function charts(t) {
  await t.check('an Explorer: the Tab order, the theme and the width', async () => {
    const page = await t.page('demo-explorer');
    await page.goto('#/charts');
    t.equal(await page.texts('.list-main strong'), CHARTS, 'the charts');
    await tabOrder(t, page, 'demo-explorer', ['New chart', ...CHARTS.flatMap((c) => [link(c), 'Delete'])]);
    await showsTheme(t, page);
    await fits(t, page);
    await t.shot(page, 'list');
  });

  await t.check('an Explorer: a delete that is not confirmed deletes nothing, and the active element after Escape', async () => {
    const page = await t.page('demo-explorer');
    await page.goto('#/charts');
    page.onDialog = 'dismiss';
    await page.click('.list-row button', 'Delete');
    t.equal(page.dialogs, [`Delete “${CHARTS[0]}”? It will also be removed from dashboards.`], 'the question');
    await page.settled();
    t.equal(page.requests.filter((r) => r.method === 'DELETE').length, 0, 'the number of requests that delete');
    t.equal(await page.texts('.list-main strong'), CHARTS, 'the charts afterwards');
    await escapeFromAccountMenu(t, page, 'demo-explorer');
  });

  await t.check('a Viewer: the list is read-only', async () => {
    const page = await t.page('demo-viewer');
    await page.goto('#/charts');
    await tabOrder(t, page, 'demo-viewer', CHARTS.map(link));
    await fits(t, page);
  });

  await t.check('a Viewer: the chart view, its table, and the width', async () => {
    const page = await t.page('demo-viewer');
    await openChart(page, 'Revenue by category');
    t.equal(await page.count('.result svg'), 1, 'the number of drawings');
    await tabOrder(t, page, 'demo-viewer', ['Charts', 'Show table']);
    await showsTheme(t, page);
    await fits(t, page);
    await t.shot(page, 'view');
    await page.click('.page-actions button', 'Show table');
    await page.waitFor(() => document.querySelector('.result table.data-table tbody tr'), 'the table');
    await fits(t, page);
    await escapeFromAccountMenu(t, page, 'demo-viewer');
  });
}
