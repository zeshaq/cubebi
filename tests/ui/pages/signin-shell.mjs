// Sign-in, the shell around every page, and the two ways out (plan 1.3; docs/design/ui-patterns.md, "The shell"). It has a
// demo user of its own, demo-finance, because "Sign out everywhere" ends every session of its user.
import { escapeFromAccountMenu, fits, openNavigation, showsTheme, shellNames, PEOPLE } from '../shell.mjs';

const USER = 'demo-finance';
const DIALOG = 'dialog.dialog[open]';

export default async function signInAndShell(t) {
  let page = null;
  const signedIn = async () => {
    if (!page) {
      page = await t.fresh();
      await t.signIn(page, USER);
    }
    return page;
  };
  const meStatus = () => page.eval(() => fetch('/api/me', { cache: 'no-store' }).then((r) => r.status));

  await t.check('a link opened without a session is kept through the sign-in', async () => {
    const first = await t.fresh();
    await t.signIn(first, USER, '#/reports');
    t.equal(await first.hash(), '#/reports', 'the address after the sign-in');
    t.equal(await first.text('h1'), 'Saved reports', 'the page after the sign-in');
    await showsTheme(t, first);
    page = first;
  });

  await t.check('the shell: the Tab order of the rail, or of the bar and the open navigation', async () => {
    await signedIn();
    await page.goto('#/dashboards');
    const names = await page.tabOrder();
    t.names(names.slice(0, shellNames(t, USER).length), shellNames(t, USER), 'the Tab order');
    if (t.narrow) {
      await openNavigation(t, page);
      const { items, shown } = PEOPLE[USER];
      // Focus is held in the open navigation: the walk starts after its first item and comes back to it.
      t.names(await page.tabOrder({ from: 'here' }), [...items.slice(1), 'Theme', shown, 'CubeBI', 'Close navigation', items[0]], 'the Tab order in the navigation');
      await page.press('Escape');
      await page.waitFor(() => !document.querySelector('.app').dataset.overlay, 'the navigation to close');
    }
    t.equal(await page.text('.rail a[aria-current=page]') || 'Dashboards', 'Dashboards', 'the current page in the rail');
    await fits(t, page);
  });

  await t.check('the account menu closes with Escape and gives focus back', async () => {
    await signedIn();
    await page.goto('#/dashboards');
    await escapeFromAccountMenu(t, page, USER);
  });

  if (!t.narrow) {
    await t.check('the collapsed rail keeps every name', async () => {
      await signedIn();
      await page.goto('#/dashboards');
      await page.click('.rail-toggle', 'Collapse navigation');
      await page.waitFor(() => document.querySelector('.app').dataset.rail === 'collapsed', 'the rail to collapse');
      const { items } = PEOPLE[USER];
      t.equal((await page.tabOrder()).slice(0, items.length + 4), ['CubeBI', ...items, `Theme: ${t.theme}`, 'Account', 'Expand navigation'], 'the names');
      await t.shot(page, 'collapsed');
      await page.click('.rail-toggle', 'Expand navigation');
      await page.waitFor(() => document.querySelector('.app').dataset.rail === 'open', 'the rail to open again');
    });
  }

  await t.check('"Sign out everywhere" asks first: opens on Cancel, holds Tab, and Escape changes nothing', async () => {
    await signedIn();
    await page.goto('#/dashboards');
    await openNavigation(t, page);
    await page.click('.user-menu > button');
    await page.click('.user-menu [role=menuitem]', 'Sign out everywhere');
    await page.waitFor((s) => document.querySelector(s), 'the dialog', { args: [DIALOG] });
    t.equal(await page.text(`${DIALOG} h2`), 'Sign out everywhere', 'the title of the dialog');
    t.equal(await page.active(), 'Cancel', 'the active element in the dialog');
    await page.press('Tab');
    t.equal(await page.active(), 'Yes, sign out everywhere', 'the next control');
    await t.shot(page, 'sign-out-everywhere');
    await fits(t, page);
    await page.press('Escape');
    await page.waitFor((s) => !document.querySelector(s), 'the dialog to close', { args: [DIALOG] });
    t.equal(await page.active(), PEOPLE[USER].shown, 'the active element after Escape');
    t.equal(await meStatus(), 200, 'the session after Escape (GET /api/me)');
  });

  await t.check('"Sign out everywhere", confirmed, ends the session and says so', async () => {
    await signedIn();
    await page.goto('#/dashboards');
    await openNavigation(t, page);
    await page.click('.user-menu > button');
    await page.click('.user-menu [role=menuitem]', 'Sign out everywhere');
    await page.click(`${DIALOG} button`, 'Yes, sign out everywhere');
    await page.waitFor(() => document.querySelector('.auth-page h1'), 'the signed-out view');
    t.equal(await page.text('h1'), 'You are signed out everywhere', 'the signed-out view');
    t.equal(await page.tabOrder(), ['Sign in'], 'the Tab order of the signed-out view');
    await showsTheme(t, page);
    await fits(t, page);
    await t.shot(page, 'signed-out');
    page.allowStatus('/api/me', 401);
    t.equal(await meStatus(), 401, 'the session afterwards (GET /api/me)');
  });

  // The next check starts from a page without a session; the signed-out one is closed first.
  await t.check('the sign-in form can be used by keyboard and fits the window', async () => {
    if (page) await t.close(page);
    page = await t.fresh();
    await page.setTheme(t.theme, { system: 'same' });
    page.allowStatus('/api/me', 401);
    await page.navigate('');
    await page.waitFor(() => window.location.pathname.startsWith('/auth/') && document.querySelector('#password'), 'the sign-in form');
    await page.waitFor(() => document.readyState === 'complete', 'the sign-in form to load');
    await t.shot(page, 'form');
    const names = await page.tabOrder();
    t.ok(names.some((n) => /user ?name/i.test(n)) && names.includes('Password') && names.includes('Sign In'), `the Tab order of the form holds its fields and its button: ${names.join(', ')}`);
    await fits(t, page);
    await t.close(page);
    page = null;
  });
}
