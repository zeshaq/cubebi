// The list of dashboards (#/dashboards), as an Explorer, who can create one, and as a Viewer, who cannot.
import { escapeFromAccountMenu, fits, showsTheme, tabOrder } from '../shell.mjs';

const DEMO = 'Sales overview Demo dashboard on the seeded retail data. 7 tiles';

export default async function dashboards(t) {
  await t.check('an Explorer: the Tab order, the theme and the width', async () => {
    const page = await t.page('demo-explorer');
    await page.goto('#/dashboards');
    t.equal(await page.text('h1'), 'Dashboards', 'the title');
    await tabOrder(t, page, 'demo-explorer', ['New dashboard name', 'Create', DEMO]);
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

  await t.check('a Viewer: the list without the form', async () => {
    const page = await t.page('demo-viewer');
    await page.goto('#/dashboards');
    await tabOrder(t, page, 'demo-viewer', [DEMO]);
    t.equal(await page.count('form'), 0, 'the number of forms');
    await fits(t, page);
  });
}
