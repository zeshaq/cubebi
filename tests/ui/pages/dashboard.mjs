// One dashboard: the demo one in view mode (as a Viewer and an Explorer), and the edit mode on a dashboard this file makes
// and deletes again, so nothing saved before is touched.
import { escapeFromAccountMenu, fits, showsTheme, tabOrder } from '../shell.mjs';

const DEMO = 'Sales overview';
const DIALOG = 'dialog.dialog[open]';
// The demo dashboard's tiles in order; a table and a number have no table/chart toggle.
const TILES = [
  ['Monthly headline', false], ['Revenue by channel', true], ['Revenue by category', true], ['Quarterly revenue by segment', true],
  ['Orders by channel', true], ['Return rate by country', true], ['Top products', false],
];
const TILE_NAMES = TILES.flatMap(([name, toggles]) => [name, ...(toggles ? ['Show table'] : [])]);

async function openDemo(page) {
  await page.goto('#/dashboards');
  await page.click('.link-card', `${DEMO} Demo dashboard on the seeded retail data. 7 tiles`);
  await page.waitFor((n) => document.querySelector('h1')?.innerText === n, 'the dashboard', { args: [DEMO] });
  await page.settled();
}

export default async function dashboard(t) {
  await t.check('a Viewer: every tile has its data, the Tab order, the theme and the width', async () => {
    const page = await t.page('demo-viewer');
    await openDemo(page);
    t.equal(await page.texts('.tile-title'), TILES.map(([name]) => name), 'the tiles');
    t.equal([await page.count('.tile .error-state'), await page.count('.tile .empty-state'), await page.count('.tile .no-access')], [0, 0, 0], 'tiles with an error, without data, without access');
    await tabOrder(t, page, 'demo-viewer', ['Dashboards', 'Date range', ...TILE_NAMES]);
    await showsTheme(t, page);
    await fits(t, page);
    await t.shot(page, 'view');
  });

  await t.check('a Viewer: another date range marks the view, and "Reset to saved" takes the mark away', async () => {
    const page = await t.page('demo-viewer');
    await openDemo(page);
    await page.choose('.page-actions select', 'Last 90 days');
    await page.settled();
    t.equal(await page.text('.view-changed .badge'), 'Changed for this view', 'the mark');
    await page.click('.view-changed button', 'Reset to saved');
    await page.settled();
    t.equal(await page.count('.view-changed'), 0, 'the number of marks after the reset');
    t.equal(page.requests.filter((r) => r.method === 'PUT').length, 0, 'the number of requests that save');
  });

  await t.check('the table behind a chart, and the active element after Escape', async () => {
    const page = await t.page('demo-explorer');
    await openDemo(page);
    if (!t.narrow) {
      const shown = () => page.eval(() => getComputedStyle(document.querySelectorAll('.tile-row')[1]).opacity);
      await page.mouseAway();
      await page.settled();
      t.equal(await shown(), '0', 'the opacity of a tile\'s action row without the mouse');
      await page.hover('.tile-title', 'Revenue by channel');
      await page.settled();
      t.equal(await shown(), '1', 'the opacity of a tile\'s action row under the mouse');
    }
    await page.click('.tile-toggle', 'Show table');
    await page.waitFor(() => document.querySelectorAll('.tile')[1].querySelector('table.data-table tbody tr'), 'the table of the first chart');
    t.equal((await page.texts('.tile-toggle'))[0], 'Show chart', 'the toggle\'s text');
    await escapeFromAccountMenu(t, page, 'demo-explorer');
  });

  await t.check('edit mode on a dashboard of its own: create, add, set, and delete', async () => {
    const page = await t.page('demo-explorer');
    const name = t.name('dashboard');
    await page.goto('#/dashboards');
    await page.fill('form input', name);
    await page.press('Enter');
    await page.waitFor((n) => document.querySelector('h1')?.innerText === n, 'the new dashboard', { args: [name] });
    await page.settled();
    t.equal(await page.text('.empty-state'), 'This dashboard is empty. Choose Edit to add saved charts.', 'the empty dashboard');
    await page.click('.page-actions button', 'Edit');
    await page.waitFor(() => document.querySelector('.toolbar select option:nth-child(2)'), 'the saved charts in the toolbar');
    for (const chart of ['Top products', 'Revenue by channel']) {
      const before = await page.count('.tile');
      await page.choose('.toolbar select', chart);
      await page.waitFor((n) => document.querySelectorAll('.tile').length === n, `the tile of ${chart}`, { args: [before + 1] });
      await page.settled();
    }
    // A toast leaves by itself, so it may be in the Tab order or not: it is dismissed first.
    await page.click('.toast button', 'Dismiss');
    await page.waitFor(() => !document.querySelector('.toast'), 'the toast to go');
    await tabOrder(t, page, 'demo-explorer', [
      'Dashboards', 'Dashboard name', 'Date range', 'Done', 'More actions', 'Description', 'Add saved chart', 'New chart',
      'Top products', 'Settings: Top products', 'Revenue by channel', 'Settings: Revenue by channel', 'Show table',
    ]);
    await fits(t, page);

    const settings = 'Settings: Revenue by channel';
    await page.click('.tile-settings', settings);
    await page.waitFor(() => document.querySelector('.side-panel'), 'the panel');
    t.equal([await page.text('.side-panel h2'), await page.active()], [settings, 'Close panel'], 'the panel\'s title and the active element');
    t.equal(await page.tabOrder({ from: 'here' }).then((n) => n.slice(0, 4)), ['Half', 'Move earlier', 'Move later', 'Remove'], 'the Tab order in the panel');
    await t.shot(page, 'edit-panel');
    await fits(t, page);
    await page.click('.side-panel button', 'Move earlier');
    await page.waitFor(() => document.querySelector('.tile-title').innerText === 'Revenue by channel', 'the tile to move');
    await page.settled();
    await page.focus('.side-panel .icon-button');
    await page.press('Escape');
    await page.waitFor(() => !document.querySelector('.side-panel'), 'the panel to close');
    t.equal(await page.active(), settings, 'the active element after Escape in the panel');

    await page.click('.more-menu > button', 'More actions');
    // By keyboard, which works at both widths: at 390 px the open menu lies partly outside the window, on its left (found by
    // this check's first run; the client's to fix), so the mouse cannot reach the item there.
    await page.waitFor(() => document.activeElement?.getAttribute('role') === 'menuitem', 'focus on the first menu item');
    t.equal(await page.active(), 'Delete dashboard', 'the active element in the open menu');
    await page.press('Enter');
    await page.waitFor((s) => document.querySelector(s), 'the dialog', { args: [DIALOG] });
    t.equal([await page.text(`${DIALOG} .dialog-body`), await page.active()], [`Delete “${name}”? Saved charts are kept.`, 'Cancel'], 'the question and the active element');
    await page.click(`${DIALOG} button`, 'Delete dashboard');
    await page.waitFor(() => window.location.hash === '#/dashboards' && document.querySelector('h1')?.innerText === 'Dashboards', 'the list after the delete');
    await page.settled();
    t.ok(!(await page.texts('.link-card strong')).includes(name), 'the deleted dashboard is still in the list');
  });
}
