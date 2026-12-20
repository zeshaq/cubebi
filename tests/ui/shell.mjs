// What every page of the app has around it (docs/design/ui-patterns.md, "The shell"), shared by the check files: the
// names a role meets first in the Tab order, and the account menu and the narrow navigation closed with Escape.

// The names the demo users carry in the account menu, and the items their roles see (D-1.5-a; R6 of plan 2.0).
export const PEOPLE = {
  'demo-viewer': { shown: 'Demo Viewer', items: ['Dashboards', 'Charts'] },
  'demo-explorer': { shown: 'Demo Explorer', items: ['Dashboards', 'Charts', 'Explore'] },
  'demo-developer': { shown: 'Demo Developer', items: ['Dashboards', 'Charts', 'Explore', 'Data model'] },
  'demo-finance': { shown: 'Demo Finance', items: ['Dashboards', 'Charts'] },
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

/** Opens the account menu by keyboard, closes it with Escape, and says where focus is: on its button. */
export async function escapeFromAccountMenu(t, page, user) {
  const { shown } = PEOPLE[user];
  await openNavigation(t, page);
  if (t.narrow) t.equal(await page.active(), 'Dashboards', 'the active element once the navigation is open');
  await page.focus('.user-menu > button');
  await page.press('Enter');
  await page.waitFor(() => document.activeElement?.getAttribute('role') === 'menuitem', 'focus on the first menu item');
  t.equal(await page.active(), 'Sign out', 'the active element in the open account menu');
  await page.press('Escape');
  await page.waitFor(() => !document.querySelector('.user-menu [role=menu]'), 'the account menu to close');
  t.equal(await page.active(), shown, 'the active element after Escape');
  if (!t.narrow) return;
  await page.press('Escape');
  await page.waitFor(() => !document.querySelector('.app').dataset.overlay, 'the navigation to close');
  t.equal(await page.active(), 'Open navigation', 'the active element after Escape in the navigation');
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
