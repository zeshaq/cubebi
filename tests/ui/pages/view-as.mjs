// "View as" for admins (plan 1.4 package 9, ADR 0036): the entry and its panel, the banner and its stop, and what the other
// tabs of the browser do. As demo-admin, whose kept session other checks may use: every check stops the context it started,
// the runner stops one that a failed check left (run.mjs), and test-ui.sh counts what is left on the copy.
//
// Two tabs share the session and the BroadcastChannel. A start or stop made in the page (startIn, stopIn) sends the client's
// message; one made with a plain request (startQuietly, stopQuietly) sends none, as a context that ends by itself.
import { PEOPLE, escapeFromAccountMenu, fits, openNavigation, shellNames, showsTheme, tabOrder, touchMenuItem } from '../shell.mjs';

const USER = 'demo-admin';
const PATH = '/api/admin/view-as';
const BANNER = '.view-as-banner';
const NOTICE = '.view-changed-notice';
const PANEL = '.side-panel';
const REFUSAL = `${PANEL} .view-as-foot .error`;
const DIALOG = 'dialog.dialog[open]';
const DEMO = 'Sales overview';
const GERMANY = { role: 'viewer', groups: [], country: 'Germany' };
const GERMANY_TEXT = 'Viewing as: Viewer · no groups · country: Germany';
const CHANGED = 'Your view has changed. What this page shows may be from before.';
const UNSAVED = 'It holds changes that are not saved; they are lost when it loads again.';
const NO_ACCESS = 'Not available Your role does not allow this';

/** The banner's sentence when a person can see it: the middle of its text is drawn there and nothing covers it. Else why not. */
const seen = (page, box) => page.eval((s) => {
  const el = document.querySelector(s);
  if (!el) return 'not on the page';
  const r = el.getBoundingClientRect();
  const x = r.left + r.width / 2;
  const y = r.top + r.height / 2;
  const top = document.elementFromPoint(x, y);
  if (!top || !(el === top || el.contains(top))) return `covered or outside the window at ${Math.round(x)}, ${Math.round(y)}`;
  return el.innerText.replace(/\s+/g, ' ').trim();
}, box);
const bannerText = (page) => seen(page, `${BANNER} .context-line`);

// The sign of a context in what does not scroll away: the open rail's line, the collapsed rail's icon, the narrow bar's line.
const SIGNS = ['.rail-context', '.rail-sign', '.bar-context'];
const signText = (t, page) => seen(page, t.narrow ? '.bar-context' : '.rail-context');
const signs = async (page) => (await Promise.all(SIGNS.map((s) => page.count(s)))).reduce((a, b) => a + b, 0);

/** What Chromium tells assistive technology about an element: "role: name", "(text)" for plain text, or "(hidden)" (aria-hidden, inert). */
async function told(page, selector) {
  const { result } = await page.send('Runtime.evaluate', { expression: `document.querySelector(${JSON.stringify(selector)})` });
  if (!result.objectId) return 'not on the page';
  const { nodes } = await page.send('Accessibility.getPartialAXTree', { objectId: result.objectId, fetchRelatives: false });
  const { ignored, ignoredReasons = [], role, name } = nodes[0];
  if (ignored) return ignoredReasons.some((r) => /hidden|inert/i.test(r.name)) ? '(hidden)' : '(text)';
  return name?.value ? `${role.value}: ${name.value}` : '(text)';
}

/** The page at its end, where the banner is out of view; without that a check of the sign proves nothing. */
async function toTheEnd(t, page, text) {
  await page.eval(() => window.scrollTo(0, document.documentElement.scrollHeight));
  await page.waitFor(() => window.scrollY > 0 && window.scrollY + window.innerHeight >= document.documentElement.scrollHeight - 1, 'the page to be at its end');
  t.ok(await bannerText(page) !== text, 'the banner is still in view at the end of the page, so this check proves nothing');
}

const railItems = (page) => page.eval(() => [...document.querySelectorAll('.rail-items a')].map((a) => a.textContent.trim()));
const toTheTop = (page) => page.eval(() => window.scrollTo(0, 0));

/** A mark that is gone once the page has loaded again. */
const mark = (page) => page.eval(() => { window.cubebiUiPage = true; });
const loadedAgain = (page, what, limit) => page.waitFor(
  () => !window.cubebiUiPage && document.readyState === 'complete' && document.querySelector('.app'),
  what,
  limit ? { limit } : {},
);
const same = (page) => page.eval(() => window.cubebiUiPage === true);

/** A plain request of the page, with the session's token: no message to the other tabs. Returns the status. */
const ask = (page, method, body) => page.eval(async (path, m, b) => {
  const me = JSON.parse(await (await fetch('/api/me')).text());
  const answer = await fetch(path, {
    method: m,
    headers: { 'X-CSRF-Token': me.csrfToken, ...(b ? { 'Content-Type': 'application/json' } : {}) },
    body: b ? JSON.stringify(b) : undefined,
  });
  await answer.text();
  return answer.status;
}, PATH, method, body || null);
const startQuietly = async (t, page, context) => t.equal(await ask(page, 'POST', context), 201, 'the plain start');
const stopQuietly = async (t, page) => t.equal(await ask(page, 'DELETE'), 204, 'the plain stop');
const active = (page) => page.eval(async () => JSON.parse(await (await fetch('/api/me', { cache: 'no-store' })).text()).viewAs);

async function openMenu(t, page) {
  await openNavigation(t, page);
  await page.focus('.user-menu > button');
  await page.press('Enter');
  await page.waitFor(() => document.activeElement?.getAttribute('role') === 'menuitem', 'focus on the first menu item');
}

async function openPanel(t, page) {
  await openMenu(t, page);
  t.equal(await page.active(), 'View as…', 'the first item of the account menu');
  await page.press('Enter');
  await page.waitFor((s) => document.activeElement?.closest(s), 'the panel to take focus', { args: [PANEL] });
}

async function fillPanel(page, { role, groups, country }) {
  await page.click(`${PANEL} [role=radio]`, `${role[0].toUpperCase()}${role.slice(1)}`);
  await page.fill(`${PANEL} textarea`, groups.join('\n'));
  await page.fill(`${PANEL} input`, country || '');
}

/** A start as a person makes it, in the panel. The page loads again at the same address, with the banner. */
async function startIn(t, page, context) {
  await openPanel(t, page);
  await fillPanel(page, context);
  await mark(page);
  await page.click(`${PANEL} button`, 'Start viewing as');
  await loadedAgain(page, 'the page to load again after the start');
  await page.waitFor((s) => document.querySelector(s), 'the banner', { args: [BANNER] });
}

/** A stop as a person makes it, in the banner. */
async function stopIn(t, page) {
  await mark(page);
  await page.click(`${BANNER} button`, 'Stop viewing as');
  await loadedAgain(page, 'the page to load again after the stop');
  await page.settled();
  t.equal([await page.count(BANNER), await railItems(page)], [0, PEOPLE[USER].items], 'the banner and the navigation after the stop');
}

/** What the demo dashboard shows of the data: its numbers, and the rows of its table. */
async function numbers(page) {
  await page.goto('#/dashboards');
  await page.click('.link-card', `${DEMO} Demo dashboard on the seeded retail data. 7 tiles`);
  await page.waitFor((n) => document.querySelector('h1')?.innerText === n, 'the dashboard', { args: [DEMO] });
  await page.settled();
  return { total: await page.texts('.kpi-value'), table: await page.texts('.tile table.data-table tbody tr') };
}

/** Explore with a new report that holds one field. */
async function newReport(page) {
  await page.goto('#/explore');
  await page.choose('.explore-fields select', 'Sales');
  await page.click('.member', 'Units sold (number)');
  await page.settled();
}
const chosen = (page) => page.eval(() => [...document.querySelectorAll('.member input:checked')].map((e) => e.closest('.member').dataset.member));

export default async function viewAs(t) {
  for (const user of ['demo-viewer', 'demo-explorer', 'demo-developer']) {
    await t.check(`${user}: no entry, no banner, and the page asks for nothing again`, async () => {
      const page = await t.page(user);
      await page.goto('#/reports');
      const before = page.requests.filter((r) => r.path === '/api/me').length;
      await page.follow('#/dashboards');
      await page.eval(() => window.dispatchEvent(new Event('focus')));
      await page.settled();
      t.equal(page.requests.filter((r) => r.path === '/api/me').length - before, 0, 'the number of times GET /api/me was asked again');
      await openMenu(t, page);
      t.equal(await page.texts('.user-menu [role=menuitem]'), ['Sign out', 'Sign out everywhere'], 'the items of the account menu');
      t.equal([await page.count(BANNER), await page.count(NOTICE)], [0, 0], 'the banner and the notice');
    });
  }

  await t.check('the panel: by touch from the account menu, its Tab order, Escape, and where focus returns', async () => {
    const page = await t.page(USER);
    await page.goto('#/reports');
    const back = t.narrow ? 'Open navigation' : PEOPLE[USER].shown;
    await openNavigation(t, page);
    await page.click('.user-menu > button');
    await touchMenuItem(t, page, '.user-menu', ['View as…', 'Sign out', 'Sign out everywhere'], 'View as…');
    await page.waitFor((s) => document.activeElement?.closest(s), 'the panel to take focus', { args: [PANEL] });
    t.equal([await page.text(`${PANEL} h2`), await page.active()], ['View as…', 'Close panel'], 'the title and the active element');
    if (t.narrow) t.equal(await page.count('.app[data-overlay]'), 0, 'the open navigation beside the panel');
    t.equal((await page.tabOrder({ from: 'here' })).slice(0, 5), ['Viewer', 'Groups', 'Country', 'Cancel', 'Start viewing as'], 'the Tab order in the panel');
    await page.focus(`${PANEL} [role=radio][aria-checked=true]`);
    await page.press('ArrowRight');
    t.equal(await page.active(), 'Explorer', 'the role after an arrow key');
    t.ok((await page.text(PANEL)).includes('You see CubeBI as a person with this role, these groups and this country would. CubeBI writes down that you did.'), 'the sentence on what it does');
    await showsTheme(t, page);
    await fits(t, page);
    await t.shot(page, 'panel');
    await page.press('Escape');
    await page.waitFor((s) => !document.querySelector(s), 'the panel to close', { args: [PANEL] });
    t.equal(await page.active(), back, 'the active element after Escape');
    await openPanel(t, page);
    await page.click(`${PANEL} button`, 'Cancel');
    await page.waitFor((s) => !document.querySelector(s), 'the panel to close', { args: [PANEL] });
    t.equal(await page.active(), back, 'the active element after Cancel');
    t.equal(page.requests.filter((r) => r.method === 'POST' && r.path === PATH).length, 0, 'the number of starts sent');
    await escapeFromAccountMenu(t, page, USER, 'View as…');
  });

  await t.check('a start as a Viewer in Germany: the banner, a Viewer\'s pages, the numbers of demo-de; and the stop', async () => {
    const page = await t.page(USER);
    const own = await numbers(page);
    const germany = await numbers(await t.page('demo-de'));
    t.ok(germany.total.length > 0 && germany.table.length > 0, 'demo-de sees no numbers to compare with');
    await page.goto('#/reports');
    await startIn(t, page, GERMANY);
    await page.settled();
    t.equal([await page.hash(), await bannerText(page)], ['#/reports', GERMANY_TEXT], 'the address and the banner after the start');
    t.equal(await page.count(NOTICE), 0, 'the number of notices');
    t.equal(await railItems(page), PEOPLE['demo-viewer'].items, 'the items of the navigation');
    const viewed = await numbers(page);
    t.equal(await bannerText(page), GERMANY_TEXT, 'the banner on the dashboard');
    t.equal(viewed, germany, 'the numbers under the context against demo-de\'s');
    t.ok(JSON.stringify(viewed.total) !== JSON.stringify(own.total) && JSON.stringify(viewed.table) !== JSON.stringify(own.table), 'the numbers under the context are the admin\'s own');
    await showsTheme(t, page);
    await fits(t, page);
    await t.shot(page, 'dashboard');
    await page.follow('#/explore');
    t.equal([await page.text('.no-access'), await bannerText(page)], [NO_ACCESS, GERMANY_TEXT], 'Explore under the context, and the banner');
    t.names(await page.tabOrder(), [
      ...(t.narrow ? shellNames(t, USER) : ['CubeBI', ...PEOPLE['demo-viewer'].items, 'Theme', PEOPLE[USER].shown, 'Collapse navigation']), 'Stop viewing as',
    ], 'the Tab order');
    await toTheTop(page);
    await openMenu(t, page);
    t.equal(await page.texts('.user-menu [role=menuitem]'), ['Sign out', 'Sign out everywhere'], 'the items of the account menu under a context');
    await page.press('Escape');
    if (t.narrow) await page.press('Escape');
    await stopIn(t, page);
    t.equal([await page.hash(), await page.count('.no-access')], ['#/explore', 0], 'the address after the stop, and the refusals on it');
    t.equal(await numbers(page), own, 'the admin\'s own numbers after the stop');
  });

  await t.check('a start as a Developer in finance: the page loads again at its address, with the banner; and the stop', async () => {
    const page = await t.page(USER);
    await page.goto('#/model');
    await startIn(t, page, { role: 'developer', groups: ['finance'], country: null });
    await page.settled();
    t.equal([await page.hash(), await bannerText(page), await railItems(page), await page.count('.no-access')],
      ['#/model', 'Viewing as: Developer · groups: finance · no country', PEOPLE['demo-developer'].items, 0], 'the address, the banner, the navigation and the refusals');
    await stopIn(t, page);
  });

  await t.check('a long page at its end: a sign of the context is in view, with the rail open, collapsed, and in the narrow bar; gone after the stop', async () => {
    const page = await t.page(USER);
    await page.goto('#/reports');
    t.equal(await signs(page), 0, 'the number of signs without a context');
    await startIn(t, page, GERMANY);
    await numbers(page);
    await toTheEnd(t, page, GERMANY_TEXT);
    t.equal([await signText(t, page), await signs(page)], [GERMANY_TEXT, 1], 'the sign at the end of the page, and the number of signs');
    if (t.narrow) {
      t.equal(await told(page, '.bar-context'), `image: ${GERMANY_TEXT}`, 'what the bar\'s sign is read as');
      t.equal(await page.eval(() => {
        const bar = document.querySelector('.shell-bar').getBoundingClientRect();
        const sign = document.querySelector('.bar-context');
        const r = sign.getBoundingClientRect();
        const line = parseFloat(getComputedStyle(sign).fontSize) * 2;
        return [bar.top, bar.height, r.right <= window.innerWidth, r.height < line + 8];
      }), [0, 52, true, true], 'the bar\'s top and height, and whether the sign ends inside the window and has one line');
    } else {
      t.equal(await told(page, '.rail-context'), '(hidden)', 'what the open rail\'s line is read as: the banner says it');
      await page.click('.rail-toggle', 'Collapse navigation');
      try {
        await page.waitFor(() => document.querySelector('.app').dataset.rail === 'collapsed', 'the rail to collapse');
        await toTheEnd(t, page, GERMANY_TEXT);
        t.equal([await seen(page, '.rail-sign'), await signs(page)], ['', 1], 'what covers the icon at the end of the page (nothing), and the number of signs');
        t.equal(await told(page, '.rail-sign'), `image: ${GERMANY_TEXT}`, 'what the icon is read as');
        t.equal(await page.count('.rail-sign[aria-describedby]'), 0, 'the number of descriptions that repeat its name');
        await page.focus('.rail-sign');
        t.equal(await page.text('.rail-sign + .tooltip:not([hidden])'), GERMANY_TEXT, 'the tooltip when the icon has focus');
        await page.press('Escape');
        t.equal(await page.count('.rail-sign + .tooltip:not([hidden])'), 0, 'the tooltip after Escape');
        await page.hover('.rail-sign');
        await page.waitFor(() => document.querySelector('.rail-sign + .tooltip:not([hidden])'), 'the tooltip under the mouse');
        await page.mouseAway();
        t.equal((await page.tabOrder()).slice(0, 2 + PEOPLE['demo-viewer'].items.length), ['CubeBI', GERMANY_TEXT, ...PEOPLE['demo-viewer'].items], 'the first names of the Tab order');
        await t.shot(page, 'collapsed');
        await stopIn(t, page);
        t.equal(await signs(page), 0, 'the number of signs after the stop, the rail collapsed');
      } finally {
        // The choice is kept in the browser, which later checks use too.
        await page.eval(() => localStorage.removeItem('cubebi-rail'));
      }
      await startQuietly(t, page, GERMANY);
      await page.goto('#/reports');
      t.equal(await signText(t, page), GERMANY_TEXT, 'the sign with the rail open again');
    }
    await stopIn(t, page);
    t.equal(await signs(page), 0, 'the number of signs after the stop');
  });

  await t.check('a start and a stop whose answer is lost: the tab asks again, and shows what holds', async () => {
    const page = await t.page(USER);
    await page.goto('#/reports');
    // The platform gets the request and acts on it; the page gets a network error in place of the answer, once: the
    // runner's own stop, after a failure, has to get through. No time of an earlier load is kept, so that the page is not held back.
    const loseAnswer = () => page.eval((path) => {
      sessionStorage.removeItem('cubebi-loaded-again');
      const real = window.fetch;
      window.fetch = (url, init) => {
        if (url !== path) return real(url, init);
        window.fetch = real;
        return real(url, init).then((r) => r.text()).then(() => { throw new TypeError('Failed to fetch'); });
      };
    }, PATH);
    await openPanel(t, page);
    await fillPanel(page, GERMANY);
    await mark(page);
    await loseAnswer();
    await page.click(`${PANEL} button`, 'Start viewing as');
    await loadedAgain(page, 'the page to load again after a start whose answer was lost');
    await page.settled();
    t.equal([await bannerText(page), await railItems(page)], [GERMANY_TEXT, PEOPLE['demo-viewer'].items], 'the banner and the navigation after the lost start');
    await mark(page);
    await loseAnswer();
    await page.click(`${BANNER} button`, 'Stop viewing as');
    await loadedAgain(page, 'the page to load again after a stop whose answer was lost');
    await page.settled();
    t.equal([await page.count(BANNER), await railItems(page), await active(page)], [0, PEOPLE[USER].items, null], 'the banner, the navigation and the context after the lost stop');
    t.equal(page.requests.filter((r) => r.path === PATH).map((r) => r.method), ['POST', 'DELETE'], 'the requests sent');
  });

  await t.check('a session that has ended, noticed on the return to the tab: asked once, then the sign-in, with no other view between', async () => {
    const page = await t.page(USER);
    await page.goto('#/reports');
    await mark(page);
    // The session does live, so the sign-in comes back by itself. The 401 is given in the page, a moment later, and more occasions to
    // ask arrive before and just after it. What happened is kept in sessionStorage, which outlives the document.
    await page.eval(() => {
      const note = (what) => sessionStorage.setItem('cubebi-ui-noted', `${sessionStorage.getItem('cubebi-ui-noted') || ''}${what} `);
      const look = () => {
        document.dispatchEvent(new Event('visibilitychange'));
        window.dispatchEvent(new Event('focus'));
      };
      sessionStorage.removeItem('cubebi-ui-noted');
      const real = window.fetch;
      window.fetch = (url, init) => {
        if (url !== '/api/me') return real(url, init);
        note('asked');
        return new Promise((resolve) => {
          setTimeout(() => {
            resolve(new Response('{"error":"Not signed in"}', { status: 401, headers: { 'Content-Type': 'application/json' } }));
            setTimeout(look, 0);
          }, 200);
        });
      };
      window.addEventListener('cubebi-sign-in-unsupported', () => note('unsupported'));
      look();
    });
    await loadedAgain(page, 'the page to be back from the sign-in');
    await page.settled();
    t.equal(page.requests.filter((r) => r.path === '/api/auth/login').length, 1, 'the number of times the browser was sent to the sign-in');
    t.equal(await page.eval(() => {
      const noted = sessionStorage.getItem('cubebi-ui-noted');
      sessionStorage.removeItem('cubebi-ui-noted');
      return noted;
    }), 'asked ', 'what the page did before it left');
    t.equal([await page.hash(), await railItems(page)], ['#/reports', PEOPLE[USER].items], 'the address and the navigation after the sign-in');
  });

  await t.check('a name the server refuses: its sentence, the fields kept, nothing started', async () => {
    const page = await t.page(USER);
    await page.goto('#/reports');
    await openPanel(t, page);
    await fillPanel(page, { role: 'explorer', groups: ['finance', '<b>'], country: 'Germany' });
    page.allowStatus(PATH, 400);
    await mark(page);
    await page.click(`${PANEL} button`, 'Start viewing as');
    await page.waitFor((s) => document.querySelector(s), 'the refusal', { args: [REFUSAL] });
    t.equal(await page.text(REFUSAL), 'The context could not be started: Not a view-as context: role, groups and country of the fixed form', 'the refusal');
    t.equal(await page.eval((s) => [
      document.querySelector(`${s} [role=radio][aria-checked=true]`).innerText, document.querySelector(`${s} textarea`).value, document.querySelector(`${s} input`).value,
    ], PANEL), ['Explorer', 'finance\n<b>', 'Germany'], 'the fields after the refusal');
    t.equal([await active(page), await same(page), await page.count(BANNER)], [null, true, 0], 'the context of the session, whether the page stayed, and the banner');
    await fits(t, page);
    await t.shot(page, 'refused');
    // Over the platform's limit for a body: another status, shown the same way.
    page.allowStatus(PATH, 413);
    await page.eval((s) => {
      const el = document.querySelector(`${s} textarea`);
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(el, 'x'.repeat(1_100_000));
      el.dispatchEvent(new Event('input', { bubbles: true }));
    }, PANEL);
    await page.click(`${PANEL} button`, 'Start viewing as');
    await page.waitFor((s) => document.querySelector(s)?.innerText.includes('too large'), 'the refusal of a body that is too large', { args: [REFUSAL] });
    t.equal(await active(page), null, 'the context of the session');
  });

  await t.check('answers a copy cannot be made to give: 500, 403 and the sign-in service\'s 503, at the start and at the stop', async () => {
    const page = await t.page(USER);
    await page.goto('#/reports');
    // The page's own fetch answers in place of the server, once per entry of the list, for this one address.
    const plant = (list) => page.eval((path, answers) => {
      window.cubebiUiFetch ??= window.fetch;
      window.cubebiUiSent = 0;
      const left = [...answers];
      window.fetch = (url, init) => {
        if (url !== path) return window.cubebiUiFetch(url, init);
        window.cubebiUiSent += 1;
        const next = left.shift();
        if (!next) return window.cubebiUiFetch(url, init);
        return Promise.resolve(new Response(JSON.stringify({ error: next[1] }), { status: next[0], headers: { 'Content-Type': 'application/json' } }));
      };
    }, PATH, list);
    const sent = () => page.eval(() => window.cubebiUiSent);
    const waitsFor = (s, text) => page.waitFor((a, b) => document.querySelector(a)?.innerText.includes(b), `"${text}"`, { args: [s, text] });
    const DOWN = [503, 'Sign-in service unavailable'];

    await openPanel(t, page);
    await fillPanel(page, GERMANY);
    await mark(page);
    await plant([[500, 'Internal server error'], [403, 'Request refused'], DOWN, DOWN]);
    for (const text of ['Internal server error', 'Request refused']) {
      await page.click(`${PANEL} button`, 'Start viewing as');
      await waitsFor(REFUSAL, `The context could not be started: ${text}`);
    }
    await page.click(`${PANEL} button`, 'Start viewing as');
    await waitsFor(REFUSAL, 'nothing has been started yet');
    t.equal(await page.texts(`${PANEL} .view-as-foot button`), ['Cancel', 'Try again'], 'the buttons while the request waits');
    await page.click(`${PANEL} button`, 'Try again');
    await waitsFor(REFUSAL, 'nothing has been started yet. Try again, or cancel.');
    await page.press('Escape');
    await page.waitFor((s) => !document.querySelector(s), 'the panel to close', { args: [PANEL] });
    t.equal([await sent(), await page.count('.session-service'), await active(page), await same(page)], [4, 0, null, true], 'the requests sent, the requests that wait, the context, and whether the page stayed');

    await startQuietly(t, page, GERMANY);
    await page.goto('#/reports');
    await mark(page);
    await plant([[500, 'Internal server error'], DOWN]);
    await page.click(`${BANNER} button`, 'Stop viewing as');
    await waitsFor(`${BANNER} .error`, 'The context could not be stopped: Internal server error');
    t.equal([await bannerText(page), await same(page)], [GERMANY_TEXT, true], 'the banner after a 500, and whether the page stayed');
    await page.click(`${BANNER} button`, 'Stop viewing as');
    await page.waitFor(() => document.querySelector('.session-service button'), 'the sign-in service\'s banner');
    t.equal([await bannerText(page), await page.text(`${BANNER} button`)], [GERMANY_TEXT, 'Stopping…'], 'the banner while the stop waits');
    await page.click('.session-service button', 'Try again');
    await loadedAgain(page, 'the page to load again once the stop was answered');
    await page.settled();
    t.equal([await page.count(BANNER), await active(page)], [0, null], 'the banner and the context after the stop');
  });

  await t.check('a second tab\'s start and stop: the first tab follows at once, holds back the second load, and then loads by itself', async () => {
    const first = await t.page(USER);
    const second = await first.tab();
    await first.goto('#/reports');
    await second.goto('#/reports');
    await first.waitFor(() => !(Date.now() - Number(sessionStorage.getItem('cubebi-loaded-again') || 0) < 10_000), 'the first tab\'s last load to be 10 seconds old', { limit: 15_000 });
    await mark(first);
    await startIn(t, second, GERMANY);
    await loadedAgain(first, 'the first tab to load again after the second one\'s start');
    await first.waitFor((s) => document.querySelector(s), 'the banner in the first tab', { args: [BANNER] });
    t.equal([await bannerText(first), await first.count(NOTICE), await railItems(first)], [GERMANY_TEXT, 0, PEOPLE['demo-viewer'].items], 'the first tab\'s banner, notices and navigation');
    await mark(first);
    await mark(second);
    await second.click(`${BANNER} button`, 'Stop viewing as');
    await first.waitFor((s) => document.querySelector(s), 'the notice in the first tab, whose last load is less than 10 seconds old', { limit: 10_000, args: [NOTICE] });
    t.equal([await first.text(NOTICE), await first.count(BANNER), await railItems(first), await same(first)], [`${CHANGED} Load again`, 0, PEOPLE['demo-viewer'].items, true],
      'the first tab\'s notice, banners, navigation (as it was drawn) and whether it stayed');
    await fits(t, first);
    await t.shot(first, 'held');
    await loadedAgain(first, 'the first tab to load by itself once the time is over', 15_000);
    await first.settled();
    t.equal([await first.count(NOTICE), await first.count(BANNER), await railItems(first)], [0, 0, PEOPLE[USER].items], 'the first tab\'s notices, banners and navigation after its load');
    await loadedAgain(second, 'the second tab to load again after its stop');
    await second.settled();
  });

  await t.check('a second tab with a new report that is not saved is not loaded away; "Load again" does it', async () => {
    const page = await t.page(USER);
    await page.goto('#/reports');
    const tab = await page.tab();
    await newReport(tab);
    const fields = await chosen(tab);
    t.equal(fields.length, 1, 'the number of chosen fields');
    await mark(tab);
    await startIn(t, page, GERMANY);
    await tab.waitFor((s) => document.querySelector(s), 'the notice in the tab with the report', { args: [NOTICE] });
    t.equal([await tab.text(NOTICE), await bannerText(tab), await signText(t, tab)], [`${CHANGED} ${UNSAVED} Load again`, GERMANY_TEXT, GERMANY_TEXT], 'the notice, the banner and the sign');
    t.equal([await same(tab), await chosen(tab), await tab.count('.no-access')], [true, fields, 0], 'whether the tab stayed, its fields and its refusals');
    await fits(t, tab);
    await t.shot(tab, 'unsaved');
    await stopIn(t, page);
    await tab.waitFor((a, b) => !document.querySelector(a) && !document.querySelector(b), 'the notice and the banner to go once the context is over', { args: [NOTICE, BANNER] });
    t.equal([await same(tab), await chosen(tab), await signs(tab)], [true, fields, 0], 'whether the tab stayed, its fields and the signs');
    await startIn(t, page, GERMANY);
    await tab.waitFor((s) => document.querySelector(s), 'the notice again', { args: [NOTICE] });
    await tab.click(`${NOTICE} button`, 'Load again');
    await loadedAgain(tab, 'the tab to load again');
    await tab.settled();
    t.equal([await tab.text('.no-access'), await bannerText(tab), await tab.count(NOTICE)], [NO_ACCESS, GERMANY_TEXT, 0], 'the tab after "Load again"');
    await stopIn(t, page);
  });

  await t.check('a second tab with a saved report that differs is not loaded away, and its stop asks first', async () => {
    const page = await t.page(USER);
    await page.goto('#/reports');
    const tab = await page.tab();
    await tab.goto('#/reports');
    const at = (await tab.texts('.list-main strong')).indexOf('Revenue by category');
    await tab.click(`.list-row:nth-child(${at + 1}) .list-main`);
    await tab.waitFor(() => document.querySelector('.title-input')?.value === 'Revenue by category', 'the report');
    await tab.settled();
    await tab.click('.explore-design [role=tab]', 'Style');
    await tab.click('.explore-design [role=radio]', 'Donut');
    await tab.settled();
    const type = () => tab.text('.explore-design [role=radio][aria-checked=true]');
    await mark(tab);
    await startIn(t, page, GERMANY);
    await tab.waitFor((s) => document.querySelector(s), 'the notice in the tab with the report', { args: [NOTICE] });
    await toTheTop(tab); // at 390 px the chart types are far down the page, and the banner stands at its top
    t.equal([await bannerText(tab), await same(tab), await type(), await tab.text('[data-unsaved] .badge')], [GERMANY_TEXT, true, 'Donut', 'Unsaved changes'], 'the banner, whether the tab stayed, the chart type and its mark');
    await tab.click(`${BANNER} button`, 'Stop viewing as');
    await tab.waitFor((s) => document.querySelector(s), 'the question', { args: [DIALOG] });
    t.equal([await tab.text(`${DIALOG} .dialog-body`), await tab.active()], ['This page loads again when you stop. The changes on it that are not saved are lost.', 'Cancel'], 'the question and the active element');
    await t.shot(tab, 'stop-question');
    await tab.press('Escape');
    await tab.waitFor((s) => !document.querySelector(s), 'the question to close', { args: [DIALOG] });
    t.equal([await tab.active(), await type(), await active(tab)], ['Stop viewing as', 'Donut', GERMANY], 'the active element after Escape, the chart type and the context');
    t.equal(tab.requests.filter((r) => r.method === 'DELETE').length, 0, 'the number of stops sent');
    await tab.click(`${BANNER} button`, 'Stop viewing as');
    await tab.click(`${DIALOG} button`, 'Stop viewing as');
    await loadedAgain(tab, 'the tab to load again after its stop');
    await tab.settled();
    t.equal([await tab.count(BANNER), await tab.count('[data-unsaved]'), await active(tab)], [0, 0, null], 'the banner, the mark and the context after the stop');
    t.equal(tab.requests.filter((r) => r.method === 'PUT').length, 0, 'the number of requests that save');
  });

  await t.check('a second tab whose dashboard change failed to save is not loaded away', async () => {
    const page = await t.page(USER);
    const name = t.name('dashboard');
    await page.goto('#/reports');
    const tab = await page.tab();
    await tab.goto('#/dashboards');
    await tab.fill('form input', name);
    await tab.press('Enter');
    await tab.waitFor((n) => document.querySelector('h1')?.innerText === n, 'the new dashboard', { args: [name] });
    await tab.settled();
    await tab.click('.page-actions button', 'Edit');
    await tab.waitFor(() => document.querySelector(".draft-bar"), "dashboard edit mode");
    // The save of the description is answered in the page, in place of the server, so nothing of it is stored.
    await tab.eval(() => {
      const real = window.fetch;
      window.fetch = (url, init) => (init?.method === 'PUT'
        ? Promise.resolve(new Response('{"error":"Internal server error"}', { status: 500, headers: { 'Content-Type': 'application/json' } }))
        : real(url, init));
    });
    await tab.fill('.toolbar input', 'typed and not stored');
    await tab.press('Tab');
    await tab.waitFor(() => document.querySelector('.save-errors .error-state'), 'the failed save');
    await mark(tab);
    await startIn(t, page, GERMANY);
    await tab.waitFor((s) => document.querySelector(s), 'the notice in the tab with the failed save', { args: [NOTICE] });
    t.equal([await bannerText(tab), await same(tab), await tab.count('.save-errors .error-state')], [GERMANY_TEXT, true, 1], 'the banner, whether the tab stayed, and its failed save');
    await stopIn(t, page);
    await tab.waitFor((s) => !document.querySelector(s), 'the notice to go once the context is over', { args: [NOTICE] });
    t.equal(await same(tab), true, 'whether the tab stayed');
    // Deleted by its route: the menu that holds "Delete dashboard" is dashboard.mjs's to check.
    t.equal(await tab.eval(async () => {
      const me = JSON.parse(await (await fetch('/api/me')).text());
      const answer = await fetch(`/api/dashboards/${window.location.hash.split('/')[2]}`, { method: 'DELETE', headers: { 'X-CSRF-Token': me.csrfToken } });
      await answer.text();
      return answer.ok;
    }), true, 'whether the dashboard was deleted');
  });

  await t.check('a context that starts or ends without a message: noticed at a refusal by role, and at the next change of address', async () => {
    const page = await t.page(USER);
    await page.goto('#/dashboards');
    const other = await page.tab();
    await other.goto('#/reports');
    await startQuietly(t, other, GERMANY);
    t.equal(await page.count(BANNER), 0, 'the banner before the page asked again');
    page.allowStatus('/api/dashboards', 403);
    await page.fill('form input', t.name('refused'));
    await page.press('Enter');
    await page.waitFor((s) => document.querySelector(s), 'the banner after the refusal by role', { args: [BANNER] });
    t.equal(await bannerText(page), GERMANY_TEXT, 'the banner');
    await page.waitFor((s, n) => !document.querySelector(s) && document.querySelectorAll('.rail-items a').length === n, 'the page to be a Viewer\'s', { limit: 15_000, args: [NOTICE, PEOPLE['demo-viewer'].items.length] });
    await page.settled();
    await stopQuietly(t, other);
    t.equal(await bannerText(page), GERMANY_TEXT, 'the banner just before the address changes');
    await page.eval(() => { window.location.hash = '#/reports'; });
    await page.waitFor((s) => !document.querySelector(s), 'the banner to go after the change of address', { args: [BANNER] });
    await page.waitFor((n) => document.querySelectorAll('.rail-items a').length === n, 'the page to be the admin\'s own', { limit: 15_000, args: [PEOPLE[USER].items.length] });
    await page.settled();
    t.equal([await page.count(NOTICE), await railItems(page)], [0, PEOPLE[USER].items], 'the notice and the navigation');
  });

  await t.check('a start and a stop another tab was faster with (409): the page says so or loads again, with what holds now', async () => {
    const page = await t.page(USER);
    await page.goto('#/reports');
    const other = await page.tab();
    await other.goto('#/reports');
    page.allowStatus(PATH, 409);
    await openPanel(t, page);
    await fillPanel(page, { role: 'explorer', groups: [], country: 'France' });
    await startQuietly(t, other, GERMANY);
    await mark(page);
    await page.click(`${PANEL} button`, 'Start viewing as');
    await loadedAgain(page, 'the page to load again after the 409');
    await page.waitFor((s) => document.querySelector(s), 'the banner', { args: [BANNER] });
    t.equal(await bannerText(page), GERMANY_TEXT, 'the banner: the other tab\'s context');
    await page.settled();
    await stopQuietly(t, other);
    await stopIn(t, page);
    t.equal(page.requests.filter((r) => r.path === PATH).map((r) => [r.method, r.status]), [['POST', 409], ['DELETE', 409]], 'the two requests and their answers');
  });

  await t.check('a context whose role is Admin shows the banner too, also in the open navigation of a narrow screen', async () => {
    const page = await t.page(USER);
    const text = 'Viewing as: Admin · groups: finance, sales · country: France';
    await page.goto('#/model');
    await startIn(t, page, { role: 'admin', groups: ['sales', 'finance'], country: 'France' });
    await page.settled();
    t.equal([await bannerText(page), await signText(t, page), await railItems(page)], [text, text, PEOPLE[USER].items], 'the banner, the sign and the navigation');
    await fits(t, page);
    if (t.narrow) {
      await openNavigation(t, page);
      t.equal(await seen(page, '.rail .rail-context'), text, 'the line in the open navigation');
      t.equal([await told(page, '.rail .rail-context'), await told(page, '.bar-context')], ['(text)', '(hidden)'], 'what the line is read as, and the bar\'s sign behind the open navigation');
      t.ok(await bannerText(page) !== text, 'the open navigation does not cover the banner, so this check proves nothing');
      await t.shot(page, 'navigation');
      await page.press('Escape');
      await page.waitFor(() => !document.querySelector('.app').dataset.overlay, 'the navigation to close');
      t.equal([await page.active(), await bannerText(page)], ['Open navigation', text], 'the active element after one Escape, and the banner');
    }
    await stopIn(t, page);
  });

  await t.check('20 names of 64 characters: they wrap and scroll, and the page and the navigation stay in reach', async () => {
    const page = await t.page(USER);
    const names = Array.from({ length: 20 }, (_, i) => `made-up-group-${String(i + 1).padStart(2, '0')}-${'x'.repeat(47)}`);
    t.equal([...new Set(names.map((n) => n.length))], [64], 'the length of the names');
    await page.goto('#/reports');
    await startQuietly(t, page, { role: 'viewer', groups: names, country: null });
    await page.goto('#/reports');
    t.ok(await page.count('.saved-report-row') > 0, 'the report list is visible during View as');
    t.equal(await page.count('.list-row button[aria-label^="Schedule "]'), 0, 'personal scheduling is hidden during View as');
    const line = `${BANNER} .context-line`;
    t.ok((await page.text(line)).includes(`groups: ${names[0]},`) && (await page.text(line)).endsWith(`${names[19]} · no country`), 'the banner names the first and the last group');
    await fits(t, page);
    const reach = (s) => page.eval((box) => {
      const el = document.querySelector(box);
      return { high: el.getBoundingClientRect().height, scrolls: el.scrollHeight > el.clientHeight, wide: el.scrollWidth > el.clientWidth, tab: el.tabIndex };
    }, s);
    const banner = await reach(line);
    t.ok(banner.high < 120 && banner.scrolls && !banner.wide && banner.tab === 0, `the banner's text: ${JSON.stringify(banner)}`);
    t.equal(await seen(page, 'h1'), 'Saved reports', 'the page below the banner');
    await page.focus(line);
    t.equal(await page.active(), 'The context you view as', 'the name of the scrolling text');
    await page.press('End');
    await page.waitFor((s) => document.querySelector(s).scrollTop > 0, 'the text to scroll by keyboard', { args: [line] });
    await t.shot(page, 'long');
    const whole = await page.text(line);
    if (!t.narrow) {
      const rail = await reach('.rail .rail-context');
      t.ok(rail.high < 80 && rail.scrolls && !rail.wide && rail.tab === 0, `the rail's line: ${JSON.stringify(rail)}`);
      t.equal([await told(page, '.rail .rail-context'), await seen(page, '.rail-items a')], ['group: The context you view as', 'Inbox'], 'what the line is read as while it scrolls, and the first item of the rail');
      await page.click('.rail-toggle', 'Collapse navigation');
      try {
        await page.focus('.rail-sign');
        t.equal(await page.text('.rail-sign + .tooltip:not([hidden])'), whole, 'the tooltip of the collapsed rail\'s icon');
        t.equal(await page.eval(() => {
          const r = document.querySelector('.rail-sign + .tooltip').getBoundingClientRect();
          return [r.left >= 0, r.top >= 0, r.right <= window.innerWidth, r.bottom <= window.innerHeight];
        }), [true, true, true, true], 'whether the tooltip is inside the window: left, top, right, bottom');
        await fits(t, page);
        await t.shot(page, 'long-collapsed');
      } finally {
        await page.eval(() => localStorage.removeItem('cubebi-rail'));
      }
    }
    if (t.narrow) {
      const bar = await page.eval(() => {
        const r = document.querySelector('.bar-context').getBoundingClientRect();
        return { left: r.left, right: r.right, bar: document.querySelector('.shell-bar').getBoundingClientRect().height };
      });
      t.ok(bar.bar === 52 && bar.left > 80 && bar.right <= 390, `the bar's sign: ${JSON.stringify(bar)}`);
      t.equal([await seen(page, '.bar-context'), await told(page, '.bar-context')], [whole, `image: ${whole}`], 'the bar\'s sign, and what it is read as');
      await openNavigation(t, page);
      const rail = await reach('.rail .rail-context');
      t.ok(rail.high < 80 && rail.scrolls && !rail.wide, `the navigation's line: ${JSON.stringify(rail)}`);
      t.equal(await seen(page, '.rail-items a'), 'Inbox', 'the first item of the navigation');
      await fits(t, page);
      await t.shot(page, 'long-navigation');
      await page.press('Escape');
      await page.waitFor(() => !document.querySelector('.app').dataset.overlay, 'the navigation to close');
    }
    await stopIn(t, page);
    await tabOrder(t, page, USER, ['Preview schedule', 'New report', ...(await page.texts('.list-main strong')).flatMap((c) => [new RegExp(`^${c} `), `Schedule ${c}`, 'View report', 'Duplicate', 'Delete'])]);
  });
}
