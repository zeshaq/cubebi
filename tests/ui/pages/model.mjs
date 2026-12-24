// The data model page (#/model), as a Developer, the lowest role that has it.
import { escapeFromAccountMenu, fits, showsTheme, tabOrder } from '../shell.mjs';

const USER = 'demo-developer';

export default async function model(t) {
  await t.check('the views, the Tab order, the theme and the width', async () => {
    const page = await t.page(USER);
    await page.goto('#/model');
    t.equal(await page.text('h1'), 'Data model', 'the title');
    t.equal((await page.texts('.model-view h2')).sort(), ['Orders orders_overview', 'Sales sales'], 'the views');
    t.ok(await page.count('.model-view tbody tr') > 10, 'the views list fewer than ten members');
    const links = await page.eval(() => [...document.querySelectorAll('.model-view summary')].map(s => s.getAttribute('aria-label')));
    const catalogue = await page.count('main a[rel="noopener noreferrer"]') ? ['DataMesh catalogue'] : [];
    await tabOrder(t, page, USER, [...catalogue, 'Refresh', 'Search views and members', 'Member type', 'Used in reports', ...links]);
    await showsTheme(t, page);
    await fits(t, page);
    await t.shot(page, 'views');
  });

  await t.check('the active element after Escape in the account menu', async () => {
    const page = await t.page(USER);
    await page.goto('#/model');
    await escapeFromAccountMenu(t, page, USER);
  });
}
