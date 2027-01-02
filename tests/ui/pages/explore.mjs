// Explore (#/explore): a new report from the field list to the saved report, then deleted on the Reports page; and a saved
// chart opened, with the design panel. As an Explorer.
import { escapeFromAccountMenu, fits, shellNames, showsTheme } from '../shell.mjs';

const USER = 'demo-explorer';
const DIALOG = 'dialog.dialog[open]';
const EMPTY = 'Choose measures and dimensions in the field list to start.';

/** Keeps the path and the body of each create that the page itself sends from now on, until the page is loaded again. */
const watchCreates = (page) => page.eval(() => {
  const real = window.fetch;
  window.cubebiUiCreates = [];
  window.fetch = (url, init) => {
    if (init?.method === 'POST' && String(url).startsWith('/api/')) window.cubebiUiCreates.push([url, JSON.parse(init.body)]);
    return real(url, init);
  };
});
const creates = (page) => page.eval(() => window.cubebiUiCreates);

export default async function explore(t) {
  await t.check('a new report: the Tab order, the empty result and the width', async () => {
    const page = await t.page(USER);
    await page.goto('#/explore');
    t.equal([await page.text('h1'), await page.text('.explore-result .empty-state')], ['New report', EMPTY], 'the title and the empty result');
    const names = await page.tabOrder();
    const shell = shellNames(t, USER);
    if (t.narrow) {
      t.names(names.slice(0, shell.length + 9), [...shell, 'Fields', 'Design', 'Preview', 'Reports', 'Save report',
        'Results', 'Hide fields', 'View', 'Search fields'], 'mobile shortcuts and preview precede fields');
      t.ok(await page.eval(() => document.querySelector('.page-actions button').getBoundingClientRect().bottom < innerHeight),
        'save is in the initial viewport');
    } else {
      t.names(names.slice(0, shell.length + 2), [...shell, 'View', 'Search fields'], 'the Tab order up to the search');
      // The fields stand between the search and the page's header; each says its kind.
      const fields = names.slice(shell.length + 2, names.indexOf('Reports', shell.length + 2));
      t.ok(fields.length > 5 && fields.every((n) => /\((number|text|time|yes or no)\)$/.test(n)), `the fields of the Tab order: ${fields.join(', ')}`);
      t.names(names.slice(shell.length + 2 + fields.length), [
        'Reports', 'Save report', 'Results', 'Design', 'Fields', '+ Add filter', 'Sort by', 'Row limit',
      ], 'the Tab order after the fields');
    }
    await showsTheme(t, page);
    await fits(t, page);
    await t.shot(page, 'new');
    await escapeFromAccountMenu(t, page, USER);
  });

  await t.check('a report from the first field to the saved report, and its delete', async () => {
    const page = await t.page(USER);
    const name = t.name('report');
    await page.goto('#/explore');
    await watchCreates(page);
    await page.choose('.explore-fields select', 'Sales');
    await page.click('.member', 'Units sold (number)');
    await page.click('.member', 'Channel (text)');
    await page.settled();
    t.equal(await page.texts('.explore-result table.data-table th'), ['Channel', 'Units sold'], 'the columns of the result');
    await page.click('.explore-result [role=tab]', 'Chart');
    await page.settled();
    t.equal(await page.count('.explore-result [role=tabpanel] svg'), 1, 'the number of drawings');
    await fits(t, page);
    await page.click('.page-actions button', 'Save report');
    await page.waitFor((s) => document.querySelector(s), 'the save dialog', { args: [DIALOG] });
    t.equal(await page.active(), 'Name', 'the active element in the save dialog');
    await page.press('Escape');
    await page.waitFor((s) => !document.querySelector(s), 'the save dialog to close', { args: [DIALOG] });
    t.equal(await page.active(), 'Save report', 'the active element after Escape');
    await page.press('Enter');
    await page.waitFor((s) => document.querySelector(s), 'the save dialog again', { args: [DIALOG] });
    await page.click(`${DIALOG} input[value="view"]`);
    await page.fill(`${DIALOG} input`, name);
    await page.press('Enter');
    await page.waitFor((n) => document.querySelector('.title-input')?.value === n, 'the saved report', { args: [name] });
    await page.settled();
    await t.shot(page, 'saved');

    // The same report again, as a copy: the original is shared for viewing and its copy is private by default.
    const copy = t.name('copy');
    await page.click('.more-menu > button', 'More actions');
    await page.click('.more-menu [role=menuitem]', 'Save as new');
    await page.waitFor((s) => document.querySelector(s), 'the save dialog for the copy', { args: [DIALOG] });
    await page.fill(`${DIALOG} input`, copy);
    await page.press('Enter');
    await page.waitFor((n) => document.querySelector('.title-input')?.value === n, 'the copy', { args: [copy] });
    await page.settled();
    t.equal((await creates(page)).map(([path, body]) => [path, body.name, body.everyone ?? null]), [['/api/reports', name, 'view'], ['/api/reports', copy, null]], 'the creates sent');

    for (const user of ['demo-developer', 'demo-viewer']) {
      const reader = await t.page(user);
      await reader.goto('#/reports');
      const row = (await reader.texts('.list-main strong')).indexOf(name);
      t.ok(!(await reader.texts('.list-main strong')).includes(copy), 'the private copy is hidden');
      t.ok(row >= 0, `${user} sees the saved report`);
      await reader.click(`.list-row:nth-child(${row + 1}) .list-main`);
      await reader.waitFor((n) => (document.querySelector('.title-input')?.value ?? document.querySelector('h1')?.innerText) === n, 'the shared report', { args: [name] });
      await reader.settled();
    }

    await page.goto('#/reports');
    t.equal((await page.texts('.list-main strong')).slice(0, 2), [copy, name], 'the newest reports');
    page.onDialog = 'accept';
    for (const each of [copy, name]) {
      await page.click('.list-row button', 'Delete');
      await page.waitFor((n) => document.querySelector('.list-main strong')?.innerText !== n, 'the report to leave the list', { args: [each] });
      await page.settled();
    }
    t.equal(page.dialogs, [copy, name].map((n) => `Delete “${n}”? It will also be removed from dashboards.`), 'the questions');
  });

  await t.check('a saved report: the mark of a change, the reset, and the chart types by arrow key', async () => {
    const page = await t.page(USER);
    await page.goto('#/reports');
    const at = (await page.texts('.list-main strong')).indexOf('Revenue by category');
    await page.click(`.list-row:nth-child(${at + 1}) .list-main`);
    await page.waitFor(() => document.querySelector('.title-input')?.value === 'Revenue by category', 'the report');
    await page.settled();
    t.equal(await page.count('[data-unsaved]'), 0, 'the mark of an unchanged report');
    await page.click('.explore-design [role=tab]', 'Style');
    await page.waitFor(() => document.querySelector('[data-result-tools] time'), 'freshness for this result');
    const csv = await page.eval(async () => {
      const original = HTMLAnchorElement.prototype.click;
      const create = URL.createObjectURL;
      let file;
      try {
        URL.createObjectURL = blob => { file = blob.text(); return create(blob); };
        HTMLAnchorElement.prototype.click = () => {};
        document.querySelector('[data-result-tools] button').click();
        const text = await file;
        return text?.includes('Revenue') && text.includes('Category') && text.split('\r\n').length > 2;
      } finally {
        HTMLAnchorElement.prototype.click = original;
        URL.createObjectURL = create;
      }
    });
    t.equal(csv, true, 'the CSV contains the returned fields and rows');
    await page.focus('[role=radio][aria-checked=true]');
    t.equal(await page.active(), 'Bar', 'the chart type');
    await page.press('ArrowRight');
    await page.settled();
    t.equal([await page.active(), await page.text('[data-unsaved] .badge')], ['Donut', 'Unsaved changes'], 'the next type and the mark');
    await page.click('[data-unsaved] button', 'Reset to saved');
    await page.settled();
    t.equal(await page.count('[data-unsaved]'), 0, 'the mark after the reset');
    await page.click('[role=radio]', 'Funnel');
    await page.waitFor(() => document.querySelector('[role=img][aria-label*="Funnel" i] svg'), 'the funnel drawing');
    await page.click('[data-unsaved] button', 'Reset to saved');
    await page.settled();
    await fits(t, page);
    t.equal(page.requests.filter((r) => r.method === 'PUT').length, 0, 'the number of requests that save');
  });
}
