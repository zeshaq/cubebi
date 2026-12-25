// The list of dashboards (#/dashboards), as an Explorer, who can create one, and as a Viewer, who cannot.
import { escapeFromAccountMenu, fits, showsTheme, tabOrder } from '../shell.mjs';

const DEMO = 'Sales overview Demo dashboard on the seeded retail data. 7 tiles';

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

export default async function dashboards(t) {
  await t.check('an Explorer: the Tab order, the theme and the width', async () => {
    const page = await t.page('demo-explorer');
    await page.goto('#/dashboards');
    t.equal(await page.text('h1'), 'Dashboards', 'the title');
    await tabOrder(t, page, 'demo-explorer', ['New dashboard name', 'Only me', 'Create', 'Import dashboard', DEMO]);
    await showsTheme(t, page);
    await fits(t, page);
    await t.shot(page, 'explorer');
  });

  await t.check('an Explorer: the active element after Escape in the account menu', async () => {
    const page = await t.page('demo-explorer');
    await page.goto('#/dashboards');
    await escapeFromAccountMenu(t, page, 'demo-explorer');
  });

  await t.check('an empty name creates nothing', async () => {
    const page = await t.page('demo-explorer');
    await page.goto('#/dashboards');
    const before = await page.count('.link-card');
    await page.click('form button', 'Create');
    await page.settled();
    t.equal([await page.hash(), await page.count('.link-card')], ['#/dashboards', before], 'the address and the number of dashboards');
    t.equal(page.requests.filter((r) => r.method === 'POST').length, 0, 'the number of requests that create');
  });

  await t.check('a new dashboard is private unless Everyone can view is chosen', async () => {
    const page = await t.page('demo-explorer');
    const name = t.name('open');
    await page.goto('#/dashboards');
    await watchCreates(page);
    t.equal(await page.eval(() => document.querySelector('form input[type="radio"]:checked').value), 'private', 'the default');
    await page.click('form input[value="view"]');
    await page.fill('form input', name);
    await page.click('form button', 'Create');
    await page.waitFor((n) => document.querySelector('h1')?.innerText === n, 'the new dashboard', { args: [name] });
    await page.settled();
    const sent = await creates(page);
    const address = await page.hash();
    await page.click('.page-actions button', 'Edit');
    await page.click('.draft-bar button', 'Publish');
    await page.click('.draft-bar button', 'Confirm publish');
    await page.waitFor(() => document.querySelector('.draft-state')?.textContent.includes('Published version 1'), 'first publication');
    const stale = await page.tab();
    await stale.goto(address);
    await stale.click('.page-actions button', 'Edit');
    await stale.waitFor(() => document.querySelector('.draft-bar'), 'second editor');
    await page.fill('.toolbar input', 'Second edition');
    await page.press('Tab');
    await page.waitFor(() => document.querySelector('.draft-state')?.textContent.includes('Unpublished changes'), 'saved draft');
    stale.allowStatus('/api/dashboards/' + address.split('/')[2] + '/draft', 409);
    await stale.fill('.toolbar input', 'Outdated');
    await stale.press('Tab');
    await stale.waitFor(() => document.querySelector('.save-errors') && document.querySelector('.toolbar input')?.value === 'Second edition', 'stale edit refused and latest draft shown');
    await stale.click('.save-errors button', 'Discard edit');
    await page.click('.draft-bar button', 'Publish');
    await page.click('.draft-bar button', 'Confirm publish');
    await page.waitFor(() => document.querySelector('.draft-state')?.textContent.includes('Published version 2'), 'second publication');
    await page.click('.draft-bar button', 'History');
    await page.click('.history-list button', 'Restore version 1');
    await page.click('.history-confirm button', 'Restore version 1');
    await page.waitFor(() => document.querySelector('.toolbar input')?.value === '', 'first version restored as draft');
    await page.click('.draft-bar button', 'Discard changes');
    await page.click('.draft-bar button', 'Confirm discard');
    await page.waitFor(() => document.querySelector('.toolbar input')?.value === 'Second edition', 'current publication restored');
    for (const user of ['demo-developer', 'demo-viewer']) {
      const reader = await t.page(user);
      await reader.goto(address);
      await reader.waitFor((n) => document.querySelector('h1')?.innerText === n, 'the shared dashboard', { args: [name] });
      await reader.settled();
    }
    const gone = await page.eval(async () => {
      const me = JSON.parse(await (await fetch('/api/me')).text());
      return (await fetch(`/api/dashboards/${window.location.hash.split('/')[2]}`, { method: 'DELETE', headers: { 'X-CSRF-Token': me.csrfToken } })).status;
    });
    t.equal([sent, gone], [[['/api/dashboards', { name, draft: true, everyone: 'view' }]], 204], 'the create sent, and the answer to the removal');
  });

  await t.check('a Viewer: the list without the form', async () => {
    const page = await t.page('demo-viewer');
    await page.goto('#/dashboards');
    await tabOrder(t, page, 'demo-viewer', [DEMO]);
    t.equal(await page.count('form'), 0, 'the number of forms');
    await fits(t, page);
  });
}
