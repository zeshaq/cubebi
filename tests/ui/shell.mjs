// What every page of the app has around it (docs/design/ui-patterns.md, "The shell"), shared by the check files: the
// names a role meets first in the Tab order, and the account menu and the narrow navigation closed with Escape.

// The names the demo users carry in the account menu, and the items their roles see (D-1.5-a; R6 of plan 2.0).
export const PEOPLE = {
  'demo-viewer': { shown: 'Demo Viewer', items: ['Inbox', 'Home', 'Dashboards', 'Reports'] },
  'demo-explorer': { shown: 'Demo Explorer', items: ['Inbox', 'Home', 'Dashboards', 'Reports', 'Explore'] },
  'demo-developer': { shown: 'Demo Developer', items: ['Inbox', 'Home', 'Dashboards', 'Reports', 'Explore', 'Data model', 'Query history', 'Performance'] },
  'demo-finance': { shown: 'Demo Finance', items: ['Inbox', 'Home', 'Dashboards', 'Reports'] },
  'demo-de': { shown: 'Demo Germany', items: ['Inbox', 'Home', 'Dashboards', 'Reports'] },
  'demo-admin': { shown: 'Demo Admin', items: ['Inbox', 'Home', 'Dashboards', 'Reports', 'Explore', 'Data model', 'Query history', 'Performance', 'Jobs', 'Usage', 'AI usage', 'Audit log', 'People', 'Groups'] },
};

/** The Tab order's first names: the open rail beside the page, or the narrow screen's bar above it. */
export function shellNames(t, user) {
  const { shown, items } = PEOPLE[user];
  return t.narrow ? ['Open navigation', 'CubeBI'] : ['CubeBI', ...items, 'Theme', shown, 'Collapse navigation'];
}

/** The Tab order of the whole page: the shell's names, then the page's own. */
export async function tabOrder(t, page, user, own) {
  t.names(await page.tabOrder(), [...shellNames(t, user), ...own], 'the Tab order');
}

/** On a narrow screen the account menu is in the navigation, which has to be opened first. */
export async function openNavigation(t, page) {
  if (!t.narrow) return;
  await page.click('.shell-bar button', 'Open navigation');
  await page.waitFor(() => document.querySelector('.app')?.dataset.overlay === 'open', 'the navigation to open');
}

/** Opens the account menu by keyboard (an admin's first item is "View as…"), closes it with Escape, and says where focus is: on its button. */
export async function escapeFromAccountMenu(t, page, user, firstItem = 'Sign out') {
  const { shown, items } = PEOPLE[user];
  await openNavigation(t, page);
  if (t.narrow) t.equal(await page.active(), items[0], 'the active element once the navigation is open');
  await page.focus('.user-menu > button');
  await page.press('Enter');
  await page.waitFor(() => document.activeElement?.getAttribute('role') === 'menuitem', 'focus on the first menu item');
  t.equal(await page.active(), firstItem, 'the active element in the open account menu');
  await page.press('Escape');
  await page.waitFor(() => !document.querySelector('.user-menu [role=menu]'), 'the account menu to close');
  t.equal(await page.active(), shown, 'the active element after Escape');
  if (!t.narrow) return;
  await page.press('Escape');
  await page.waitFor(() => !document.querySelector('.app').dataset.overlay, 'the navigation to close');
  t.equal(await page.active(), 'Open navigation', 'the active element after Escape in the navigation');
}

/**
 * The items of the open menu inside `menu` all lie inside the window, as `items` (its whole texts, in order); then a finger
 * touches the one named `touch`. An item whose middle the finger cannot reach fails.
 */
export async function touchMenuItem(t, page, menu, items, touch) {
  await page.waitFor((s) => document.querySelector(`${s} [role=menuitem]`), 'the open menu', { args: [menu] });
  const found = await page.eval((s, wanted) => {
    const room = document.documentElement.clientWidth;
    const all = [...document.querySelectorAll(`${s} [role=menuitem]`)].map((e) => ({ e, r: e.getBoundingClientRect(), name: e.innerText.trim() }));
    const box = document.querySelector(`${s} .menu-popover`).getBoundingClientRect();
    const out = all.filter(({ e, r }) => r.left < 0 || r.right > room || !e.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)));
    const { r } = all.find((x) => x.name === wanted) || all[0];
    return {
      names: all.map((x) => x.name), out: out.map((x) => x.name), box: box.left >= 0 && box.right <= room,
      x: r.left + r.width / 2, y: r.top + r.height / 2,
    };
  }, menu, touch);
  t.equal([found.names, found.out, found.box], [items, [], true], 'the items of the menu, those outside the window or covered, and whether the menu lies inside it');
  await page.send('Emulation.setTouchEmulationEnabled', { enabled: true });
  await page.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: found.x, y: found.y }] });
  await page.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await page.send('Emulation.setTouchEmulationEnabled', { enabled: false });
}

/** No wider than the window: on the narrow screen of rule R2, and on the wide one too. */
export async function fits(t, page) {
  await page.noOverflow();
}

/** The theme the page shows, read from what it draws, not from what was asked for. */
export async function showsTheme(t, page) {
  const dark = await page.eval(() => {
    // The page's own background is on the root element; the body is transparent.
    const [r, g, b, opaque = 1] = getComputedStyle(document.documentElement).backgroundColor.match(/[\d.]+/g).map(Number);
    if (!opaque) throw new Error('the root element has no background to read the theme from');
    return r + g + b < 384;
  });
  t.equal(dark ? 'dark' : 'light', t.theme, 'the theme of the page');
}
