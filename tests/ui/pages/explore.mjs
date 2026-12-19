// Explore (#/explore): a new chart from the field list to the saved chart, then deleted on the Charts page; and a saved
// chart opened, with the design panel. As an Explorer.
import { escapeFromAccountMenu, fits, shellNames, showsTheme } from '../shell.mjs';

const USER = 'demo-explorer';
const DIALOG = 'dialog.dialog[open]';
const EMPTY = 'Choose measures and dimensions in the field list to start.';

export default async function explore(t) {
  await t.check('a new chart: the Tab order, the empty result and the width', async () => {
    const page = await t.page(USER);
    await page.goto('#/explore');
    t.equal([await page.text('h1'), await page.text('.explore-result .empty-state')], ['New chart', EMPTY], 'the title and the empty result');
    const names = await page.tabOrder();
    const shell = shellNames(t, USER);
    t.names(names.slice(0, shell.length + 2), [...shell, 'View', 'Search fields'], 'the Tab order up to the search');
    // The fields stand between the search and the page's header; each says its kind.
    const fields = names.slice(shell.length + 2, names.indexOf('Charts', shell.length + 2));
    t.ok(fields.length > 5 && fields.every((n) => /\((number|text|time|yes or no)\)$/.test(n)), `the fields of the Tab order: ${fields.join(', ')}`);
    t.names(names.slice(shell.length + 2 + fields.length), [
      'Charts', 'Save chart', 'Results', 'Design', 'Fields', '+ Add filter', 'Sort by', 'Row limit',
    ], 'the Tab order after the fields');
    await showsTheme(t, page);
    await fits(t, page);
    await t.shot(page, 'new');
    await escapeFromAccountMenu(t, page, USER);
  });

  await t.check('a chart from the first field to the saved chart, and its delete', async () => {
    const page = await t.page(USER);
    const name = t.name('chart');
    await page.goto('#/explore');
    await page.choose('.explore-fields select', 'Sales');
    await page.click('.member', 'Units sold (number)');
    await page.click('.member', 'Channel (text)');
    await page.settled();
    t.equal(await page.texts('.explore-result table.data-table th'), ['Channel', 'Units sold'], 'the columns of the result');
    await page.click('.explore-result [role=tab]', 'Chart');
    await page.settled();
    t.equal(await page.count('.explore-result [role=tabpanel] svg'), 1, 'the number of drawings');
    await fits(t, page);
    await page.click('.page-actions button', 'Save chart');
    await page.waitFor((s) => document.querySelector(s), 'the save dialog', { args: [DIALOG] });
    t.equal(await page.active(), 'Name', 'the active element in the save dialog');
    await page.press('Escape');
    await page.waitFor((s) => !document.querySelector(s), 'the save dialog to close', { args: [DIALOG] });
    t.equal(await page.active(), 'Save chart', 'the active element after Escape');
    await page.press('Enter');
    await page.waitFor((s) => document.querySelector(s), 'the save dialog again', { args: [DIALOG] });
    await page.fill(`${DIALOG} input`, name);
    await page.press('Enter');
    await page.waitFor((n) => document.querySelector('.title-input')?.value === n, 'the saved chart', { args: [name] });
    await page.settled();
    await t.shot(page, 'saved');

    await page.goto('#/charts');
    t.equal((await page.texts('.list-main strong'))[0], name, 'the newest chart');
    page.onDialog = 'accept';
    await page.click('.list-row button', 'Delete');
    await page.waitFor((n) => document.querySelector('.list-main strong')?.innerText !== n, 'the chart to leave the list', { args: [name] });
    await page.settled();
    t.equal(page.dialogs, [`Delete “${name}”? It will also be removed from dashboards.`], 'the question');
  });

  await t.check('a saved chart: the mark of a change, the reset, and the chart types by arrow key', async () => {
    const page = await t.page(USER);
    await page.goto('#/charts');
    const at = (await page.texts('.list-main strong')).indexOf('Revenue by category');
    await page.click(`.list-row:nth-child(${at + 1}) .list-main`);
    await page.waitFor(() => document.querySelector('.title-input')?.value === 'Revenue by category', 'the chart');
    await page.settled();
    t.equal(await page.count('[data-unsaved]'), 0, 'the mark of an unchanged chart');
    await page.click('.explore-design [role=tab]', 'Style');
    await page.focus('[role=radio][aria-checked=true]');
    t.equal(await page.active(), 'Bar', 'the chart type');
    await page.press('ArrowRight');
    await page.settled();
    t.equal([await page.active(), await page.text('[data-unsaved] .badge')], ['Donut', 'Unsaved changes'], 'the next type and the mark');
    await page.click('[data-unsaved] button', 'Reset to saved');
    await page.settled();
    t.equal(await page.count('[data-unsaved]'), 0, 'the mark after the reset');
    await fits(t, page);
    t.equal(page.requests.filter((r) => r.method === 'PUT').length, 0, 'the number of requests that save');
  });
}
