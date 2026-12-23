import { fits } from '../shell.mjs';

export default async function directory(t) {
  for (const area of ['people', 'groups']) {
    await t.check('an Admin can open ' + area + ' and inspect a record', async () => {
      const page = await t.page('demo-admin');
      await page.goto('#/' + area);
      const links = await page.eval((key) =>
        [...document.querySelectorAll('tbody a')].map(a => a.getAttribute('href')).filter(h => h.startsWith('#/' + key + '/')), area);
      t.ok(links.length > 0, 'no directory entries');
      await fits(t, page);
      await page.goto(links[0]);
      const change = await page.eval(() => document.querySelector('a[target="_blank"]')?.getAttribute('href'));
      t.ok(change?.includes('/admin/master/console/#/cubebi/' + (area === 'people' ? 'users' : 'groups') + '/'), 'missing console link');
      await fits(t, page);
    });
    await t.check('a Viewer cannot open ' + area, async () => {
      const page = await t.page('demo-viewer');
      await page.goto('#/' + area);
      t.equal(await page.text('.no-access'), 'Not available Your role does not allow this', 'refusal');
      t.ok(!page.requests.some(r => r.path.startsWith('/api/admin/' + area)), 'attempted directory read');
    });
  }
}
