// What a Viewer is refused: the two pages their role does not have, opened by their address, show NoAccess (rule R5 of
// docs/design/ui-patterns.md), not a broken page, and the rail has no item for them.
import { escapeFromAccountMenu, fits, showsTheme, tabOrder } from '../shell.mjs';

const USER = 'demo-viewer';

export default async function noAccess(t) {
  for (const [hash, name] of [['#/explore', 'Explore'], ['#/model', 'the data model']]) {
    await t.check(`a Viewer is refused ${name}`, async () => {
      const page = await t.page(USER);
      await page.goto(hash);
      t.equal(await page.text('.no-access'), 'Not available Your role does not allow this', 'the refusal');
      t.equal(page.requests.filter((r) => r.path.startsWith('/cubejs-api/')).length, 0, 'the number of requests to Cube');
      t.equal(await page.eval(() => [...document.querySelectorAll('.rail-items a')].map((a) => a.innerText.trim() || a.textContent.trim())), ['Inbox', 'Home', 'Dashboards', 'Reports'], 'the items of the rail');
      await tabOrder(t, page, USER, []);
      await showsTheme(t, page);
      await fits(t, page);
      if (hash === '#/explore') await t.shot(page, 'explore');
      await escapeFromAccountMenu(t, page, USER);
    });
  }
}
