// The saved reports (#/reports) and a report's own page (#/reports/<id>), as an Explorer and as a Viewer; and a report
// written in Semantic SQL (plan 1.6 package 1): its table for a Developer, the no-access state for the roles below, on its page
// and on a dashboard's tile, and the Developer SQL editor in Explore.
import { escapeFromAccountMenu, fits, showsTheme, tabOrder } from '../shell.mjs';

// Newest first, as the list shows them; each link's name goes on with the kind, the view and the time of the last change.
const REPORTS = ['Top products', 'Return rate by country', 'Quarterly revenue by segment', 'Orders by channel', 'Revenue by category', 'Revenue by channel', 'Monthly headline'];
const link = (name) => new RegExp(`^${name} (Table|Number|Line|Stacked|Bar|Donut) · (sales|orders_overview) · updated `);

const SQL = 'SELECT channel, MEASURE(revenue) AS revenue FROM sales GROUP BY 1 ORDER BY 1';
const EMPTY_SQL = "SELECT channel, MEASURE(revenue) AS revenue FROM sales WHERE channel = 'apitest-none' GROUP BY 1";
const REFUSED = 'Your role does not allow this';

/** A plain request of the page with the session's token: { status, body }. */
const ask = (page, method, path, body) => page.eval(async (m, p, b) => {
  const me = JSON.parse(await (await fetch('/api/me')).text());
  const answer = await fetch(p, { method: m, headers: { 'X-CSRF-Token': me.csrfToken, 'Content-Type': 'application/json' }, body: b ? JSON.stringify(b) : undefined });
  const text = await answer.text();
  return { status: answer.status, body: text ? JSON.parse(text) : null };
}, method, path, body || null);
const cubeRequests = (page) => page.requests.filter((r) => r.path.startsWith('/cubejs-api/')).length;

/** As the Developer: a dashboard with a tile of an sql report, then `fn` with what was made; all of it is deleted again. */
async function withSqlReport(t, fn) {
  const page = await t.page('demo-developer');
  await page.goto('#/reports');
  const made = [];
  const make = async (path, body) => {
    const r = await ask(page, 'POST', path, body);
    t.equal(r.status, 201, `the answer to POST ${path.split('/').slice(0, 3).join('/')}`);
    return r.body;
  };
  try {
    const report = await make('/api/reports', { name: t.name('sql'), everyone: 'full', query_kind: 'sql', query: { sql: SQL }, viz: { type: 'bar' } });
    made.push(`/api/reports/${report.id}`);
    const empty = await make('/api/reports', { name: t.name('sql-empty'), everyone: 'full', query_kind: 'sql', query: { sql: EMPTY_SQL } });
    made.push(`/api/reports/${empty.id}`);
    const dashboard = await make('/api/dashboards', { name: t.name('sql'), everyone: 'full' });
    made.push(`/api/dashboards/${dashboard.id}`);
    for (const r of [report, empty]) await make(`/api/dashboards/${dashboard.id}/items`, { report_id: r.id });
    await fn({ page, report, empty, dashboard });
  } finally {
    for (const path of made.reverse()) await ask(page, 'DELETE', path);
  }
}

async function openReport(page, name) {
  await page.goto('#/reports');
  const at = (await page.texts('.list-main strong')).indexOf(name);
  // The link's name holds a time, so it is found by its place in the list.
  await page.click(`.list-row:nth-child(${at + 1}) .list-main`);
  await page.waitFor((n) => document.querySelector('h1')?.innerText === n, 'the report', { args: [name] });
  await page.settled();
}

export default async function reports(t) {
  await t.check('an Explorer: the Tab order, the theme and the width', async () => {
    const page = await t.page('demo-explorer');
    await page.goto('#/reports');
    t.equal(await page.texts('.list-main strong'), REPORTS, 'the reports');
    await tabOrder(t, page, 'demo-explorer', ['Preview schedule', 'New report', ...REPORTS.flatMap((c) => [link(c), `Schedule ${c}`, 'View report', 'Duplicate', 'Delete'])]);
    await showsTheme(t, page);
    await fits(t, page);
    await t.shot(page, 'list');
    await page.click('.page-header button', 'Preview schedule');
    for (const frequency of ['Daily', 'Hourly', 'Weekly', 'Monthly']) {
      await page.choose('.schedule-preview select', frequency);
      t.equal(await page.count('.side-panel time'), 0, 'previous preview cleared');
      await page.click('.schedule-preview button', 'Show next five runs');
      await page.waitFor(() => document.querySelectorAll('.side-panel time').length === 5, 'five schedule times');
      await fits(t, page);
    }
    await page.press('Escape');
    await page.waitFor(() => !document.querySelector('.schedule-preview'), 'preview closed');
  });

  await t.check('an Explorer: a delete that is not confirmed deletes nothing, and the active element after Escape', async () => {
    const page = await t.page('demo-explorer');
    await page.goto('#/reports');
    page.onDialog = 'dismiss';
    await page.click('.list-row button', 'Delete');
    t.equal(page.dialogs, [`Delete “${REPORTS[0]}”? It will also be removed from dashboards.`], 'the question');
    await page.settled();
    t.equal(page.requests.filter((r) => r.method === 'DELETE').length, 0, 'the number of requests that delete');
    t.equal(await page.texts('.list-main strong'), REPORTS, 'the reports afterwards');
    await escapeFromAccountMenu(t, page, 'demo-explorer');
  });

  await t.check('a Viewer: personal scheduling without report editing', async () => {
    const page = await t.page('demo-viewer');
    await page.goto('#/reports');
    await tabOrder(t, page, 'demo-viewer', REPORTS.flatMap((c) => [link(c), `Schedule ${c}`]));
    await page.focus('.list-row button[aria-haspopup="dialog"]');
    await page.press('Enter');
    await page.waitFor(() => !!document.querySelector('.report-delivery textarea'), 'the personal schedule to load');
    t.equal(await page.text('.report-delivery strong'), REPORTS[0], 'the selected report');
    t.equal(await page.count('.report-delivery textarea:disabled'), 1, 'a Viewer cannot schedule AI');
    await page.press('Escape');
    await page.waitFor(() => !document.querySelector('.report-delivery'), 'schedule closed');
    t.equal(await page.active(), `Schedule ${REPORTS[0]}`, 'focus returns to the same report');
    await fits(t, page);
  });

  await t.check('a Viewer: the report view, its table, and the width', async () => {
    const page = await t.page('demo-viewer');
    await openReport(page, 'Revenue by category');
    t.equal(await page.count('.result svg'), 1, 'the number of drawings');
    await tabOrder(t, page, 'demo-viewer', ['Reports', 'Show table', 'Print view', 'Download CSV', 'Alerts']);
    await showsTheme(t, page);
    await fits(t, page);
    await t.shot(page, 'view');
    await page.click('.page-actions button', 'Show table');
    await page.waitFor(() => document.querySelector('.result table.data-table tbody tr'), 'the table');
    t.equal(await page.count('.result tbody button[tabindex="0"]'), 1, 'one Tab stop for table cells');
    await fits(t, page);
    await escapeFromAccountMenu(t, page, 'demo-viewer');
  });

  await t.check('an Explorer: controls follow view and edit grants', async () => {
    const owner = await t.page('demo-developer');
    const reader = await t.page('demo-explorer');
    const name = t.name('limited-report');
    const boardName = t.name('limited-dashboard');
    const made = await ask(owner, 'POST', '/api/reports', { name, query: { measures: ['sales.revenue'] } });
    const board = await ask(owner, 'POST', '/api/dashboards', { name: boardName });
    t.equal([made.status, board.status], [201, 201], 'private fixtures');
    try {
      for (const level of ['view', 'edit']) {
        for (const path of [`/api/reports/${made.body.id}`, `/api/dashboards/${board.body.id}`]) {
          const grant = await ask(owner, 'PUT', path + '/grants', { principal_type: 'everyone', principal: null, level });
          t.equal(grant.status, 200, 'grant the access');
        }
        await reader.goto('#/reports');
        await reader.settled();
        const at = (await reader.texts('.list-main strong')).indexOf(name);
        t.ok(at >= 0, 'the shared report is visible');
        t.equal(await reader.texts(`.list-row:nth-child(${at + 1}) button`), ['Schedule', 'Duplicate'], 'personal scheduling and copying are available without delete access');
        await reader.click(`.list-row:nth-child(${at + 1}) .list-main`);
        await reader.waitFor((n) => document.querySelector('.title-input')?.value === n || document.querySelector('.page-title h1')?.innerText === n, 'the report in Explore', { args: [name] });
        t.equal(await reader.count('.title-input'), level === 'edit' ? 1 : 0, 'renaming requires edit access');
        await reader.settled();
        const actions = await reader.texts('.page-actions button');
        t.ok(!actions.includes('Share'), 'report sharing requires full access');
        t.equal(actions.includes('Save report') || actions.includes('Save'), level === 'edit', 'saving requires edit access');
        await reader.click('.more-menu > button', 'More actions');
        const menu = await reader.texts('.more-menu [role=menuitem]');
        t.ok(menu.includes('Save as new'), 'saving a copy remains');
        t.equal(await reader.count('.add-to-dashboard'), level === 'edit' ? 1 : 0, 'adding the report requires edit access');
        await reader.press('Escape');
        await fits(t, reader);
        await t.shot(reader, `report-${level}`);

        await reader.goto(`#/dashboards/${board.body.id}`);
        await reader.waitFor((n) => document.querySelector('h1')?.innerText === n, 'the shared dashboard', { args: [boardName] });
        await reader.settled();
        t.ok(!(await reader.texts('.page-actions button')).includes('Share'), 'dashboard sharing requires full access');
        t.equal((await reader.texts('.page-actions button')).includes('Edit'), level === 'edit', 'dashboard editing requires edit access');
        await fits(t, reader);
        await t.shot(reader, `dashboard-${level}`);
      }
    } finally {
      if (board.status === 201) await ask(owner, 'DELETE', `/api/dashboards/${board.body.id}`);
      if (made.status === 201) await ask(owner, 'DELETE', `/api/reports/${made.body.id}`);
    }
  });

  await t.check('a Developer: a Semantic SQL report is a table on its page and on a tile, and Explore opens its SQL editor', async () => {
    await withSqlReport(t, async ({ page, report, empty, dashboard }) => {
      await page.goto('#/reports');
      await page.settled();
      const at = (await page.texts('.list-main strong')).indexOf(report.name);
      t.ok((await page.texts('.list-main'))[at].includes('Table · Semantic SQL'), 'the list does not say that the report is Semantic SQL');
      t.equal(await page.count(`.list-row:nth-child(${at + 1}) button[aria-label^="Schedule "]`), 0, 'Semantic SQL reports have no scheduling action');
      await page.click(`.list-row:nth-child(${at + 1}) .list-main`);
      await page.waitFor((n) => document.querySelector('h1')?.innerText === n, 'the report', { args: [report.name] });
      await page.settled();
      t.equal(await page.hash(), `#/reports/${report.id}`, 'the address of the report');
      t.equal(await page.texts('.result table.data-table th'), ['channel', 'revenue'], 'the columns');
      t.equal(await page.count('.result table.data-table tbody tr'), 4, 'the number of rows, one for each channel');
      t.ok((await page.texts('.result table.data-table tbody td:nth-child(2)')).every((v) => /^\$[\d,]+$/.test(v)), 'the revenue is not shown as an amount');
      t.equal(await page.count('.result tbody button'), 0, 'no cell actions for Semantic SQL');
      await tabOrder(t, page, 'demo-developer', ['Reports', 'Edit SQL', 'Print view', 'Share', 'Download CSV', 'Alerts']);
      await showsTheme(t, page);
      await fits(t, page);
      await t.shot(page, 'sql');

      await page.goto(`#/reports/${empty.id}`);
      await page.settled();
      t.equal([await page.count('.result .error-state'), await page.count('.result table.data-table tbody tr')], [0, 0], 'errors and rows of a report without rows');

      await page.goto(`#/dashboards/${dashboard.id}`);
      await page.settled();
      t.equal(await page.count(`.tile:has(.tile-title[href="#/reports/${report.id}"]) table.data-table tbody tr`), 4, 'the rows of the tile');
      t.equal(await page.text(`.tile:has(.tile-title[href="#/reports/${empty.id}"]) .empty-state`), 'No data', 'the tile without rows');

      await page.goto(`#/explore/${report.id}`);
      await page.settled();
      t.equal(await page.eval(() => document.querySelector('#sql-editor').value), SQL, 'the stored statement');
      await page.click('button', 'Run');
      await page.waitFor(() => document.querySelector('.result table.data-table tbody tr'), 'SQL result');
      t.equal(await page.count('.result table.data-table tbody tr'), 4, 'one row per channel');
      await fits(t, page);
    });
  });

  for (const user of ['demo-explorer', 'demo-viewer']) {
    await t.check(`${user === 'demo-viewer' ? 'a Viewer' : 'an Explorer'}: a Semantic SQL report is not for this role, on its page and on a tile`, async () => {
      await withSqlReport(t, async ({ report, dashboard }) => {
        const page = await t.page(user);
        await page.goto(`#/reports/${report.id}`);
        await page.settled();
        t.equal([await page.text('h1'), await page.text('.result .no-access'), await page.count('.error-state')], [report.name, REFUSED, 0], 'the title, the refusal and the errors');
        t.equal(cubeRequests(page), 0, 'the number of requests to Cube');
        await showsTheme(t, page);
        await fits(t, page);
        await t.shot(page, `sql-refused-${user}`);
        await page.goto(`#/dashboards/${dashboard.id}`);
        await page.settled();
        t.equal(await page.texts('.tile .no-access'), [REFUSED, REFUSED], 'the tiles');
        t.equal([await page.count('.tile .error-state'), cubeRequests(page)], [0, 0], 'errors on the tiles and requests to Cube');
        t.equal(await page.eval(() => document.querySelector('.tile-title').getAttribute('href')), `#/reports/${report.id}`, 'where the tile\'s title leads');
        await fits(t, page);
        await t.shot(page, `sql-tile-refused-${user}`);
        if (user !== 'demo-viewer') return;
        await page.goto(`#/explore/${report.id}`);
        t.equal(await page.text('.no-access'), `Not available ${REFUSED}`, 'Explore, opened by its address');
      });
    });
  }
}
