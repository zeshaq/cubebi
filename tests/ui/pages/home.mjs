// Home and its folders (#/home, #/home/<id>, plan 1.6 package 2, task 1.6.2), as an Explorer, who may change them, and as a
// Viewer, who only reads: making, renaming, moving and deleting folders, filing a dashboard and a report and taking them out
// again, what the server refuses in its own words, the four states of the lists, and a request that waits. Every check makes
// its own folders and deletes them again, leaves first.
import { escapeFromAccountMenu, fits, showsTheme, tabOrder, touchMenuItem } from '../shell.mjs';

const USER = 'demo-explorer';
const PANEL = '.side-panel';
const DIALOG = 'dialog.dialog[open]';
const REPORTS = ['Top products', 'Return rate by country', 'Quarterly revenue by segment', 'Orders by channel', 'Revenue by category', 'Revenue by channel', 'Monthly headline'];
const report = (name) => new RegExp(`^${name} (Table|Number|Line|Stacked|Bar|Donut) · (sales|orders_overview) · updated `);
const INTRO = 'Folders pass their access on to the reports, dashboards and folders inside them.';
const TOO_DEEP = 'Folders can be at most 10 levels deep';
const OWN_BRANCH = 'A folder cannot be moved into itself or a folder inside it';
const NOT_EMPTY = 'Folder is not empty (it may hold items you cannot see). Move or delete what is in it first.';

/** A plain request of the page with the session's token: { status, body }. The page's own fetch, also where a check planted one. */
const ask = (page, method, path, body) => page.eval(async (m, p, b) => {
  const send = window.cubebiUiFetch || window.fetch;
  const me = JSON.parse(await (await send('/api/me')).text());
  const answer = await send(p, { method: m, headers: { 'X-CSRF-Token': me.csrfToken, 'Content-Type': 'application/json' }, body: b ? JSON.stringify(b) : undefined });
  const text = await answer.text();
  return { status: answer.status, body: text ? JSON.parse(text) : null };
}, method, path, body || null);

/** What a check makes by request, and its removal: dashboards and reports first, then its folders, leaves first in the tree as it is now. */
function things(t, page) {
  const content = [];
  const folders = [];
  const make = async (path, body) => {
    const r = await ask(page, 'POST', path, body);
    t.equal(r.status, 201, `the answer to POST ${path}`);
    return r.body;
  };
  return {
    folder: async (name, parent = null) => {
      folders.push(name);
      return make('/api/folders', { name, parent_id: parent && parent.id, ...(parent ? {} : { everyone: 'full' }) });
    },
    /** A name the check gives to a folder it makes on the page. */
    named: (name) => {
      folders.push(name);
      return name;
    },
    report: async (name) => {
      const r = await make('/api/reports', { name, everyone: 'full', query: { measures: ['sales.revenue'] } });
      content.push(`/api/reports/${r.id}`);
      return r;
    },
    dashboard: async (name) => {
      const d = await make('/api/dashboards', { name, everyone: 'full' });
      content.push(`/api/dashboards/${d.id}`);
      return d;
    },
    remove: async () => {
      for (const path of content) await ask(page, 'DELETE', path);
      const flat = (list) => list.flatMap((f) => [...flat(f.children), f]);
      for (const { id } of flat((await ask(page, 'GET', '/api/folders')).body).filter((f) => folders.includes(f.name))) await ask(page, 'DELETE', `/api/folders/${id}`);
    },
  };
}
async function withThings(t, fn, user = USER) {
  const page = await t.page(user);
  await page.goto('#/home');
  const made = things(t, page);
  try {
    await fn(page, made);
  } finally {
    await made.remove();
  }
}

const names = (page, list) => page.texts(`[data-list="${list}"] .list-main strong`);
/** The three lists of the page, by name. */
const shown = async (page) => [await names(page, 'folders'), await names(page, 'dashboards'), await names(page, 'reports')];
const crumbs = (page) => page.eval(() => [...document.querySelectorAll('.breadcrumb a')].map((a) => a.innerText));
const waitsFor = (page, selector, text) => page.waitFor((s, x) => document.querySelector(s)?.innerText.includes(x), `"${text}"`, { args: [selector, text] });
const closed = async (page) => {
  await page.waitFor((a, b) => !document.querySelector(a) && !document.querySelector(b), 'the panel or dialog to close', { args: [PANEL, DIALOG] });
  await page.settled();
};
const options = (page) => page.eval((s) => [...document.querySelector(`${s} select`).options].map((o) => o.text), PANEL);
const chosen = (page) => page.eval((s) => document.querySelector(`${s} select`).selectedOptions[0].text, PANEL);
/** What of the picker is the check's own: every other folder of the copy is left out, Home is kept. */
const ownOptions = async (page, list) => (await options(page)).filter((o) => o === 'Home' || list.some((n) => o.includes(n)));

async function openMenu(page, name, item) {
  await page.click('.more-menu > button', name);
  await page.waitFor(() => document.activeElement?.getAttribute('role') === 'menuitem', 'focus on the first menu item');
  await page.click('.more-menu [role=menuitem]', item);
}
/** Those of the boxes that are not there, do not lie inside the window, or hold something wider than themselves. */
const tooWide = (page, boxes) => page.eval((list) => list.filter((s) => {
  const e = document.querySelector(s);
  const r = e?.getBoundingClientRect();
  return !e || r.left < 0 || r.right > document.documentElement.clientWidth || e.scrollWidth > e.clientWidth;
}), boxes);
const press = (page, name) => page.click(`${PANEL} form button`, name);
/** Keeps the page's own fetch and puts another in its place: `answers` are given for `method` and `path`, once each. */
const plant = (page, method, path, answers) => page.eval((m, p, list) => {
  window.cubebiUiFetch ??= window.fetch;
  const left = [...list];
  window.fetch = (url, init) => {
    if (url !== p || (init?.method || 'GET') !== m || !left.length) return window.cubebiUiFetch(url, init);
    const [status, error] = left.shift();
    return Promise.resolve(new Response(JSON.stringify({ error }), { status, headers: { 'Content-Type': 'application/json' } }));
  };
}, method, path, answers);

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

export default async function home(t) {
  await t.check('an Explorer: Home lists what is in no folder; the Tab order, the theme and the width', async () => {
    const page = await t.page(USER);
    await page.goto('#/home');
    t.equal([await page.text('h1'), await page.text('.home > p')], ['Home', INTRO], 'the title and what folders are');
    t.equal(await shown(page), [[], ['Sales overview'], REPORTS], 'the folders, dashboards and reports');
    t.equal(await page.texts('.home h2'), ['Dashboards', 'Reports'], 'the headings: none for a list without a row');
    t.equal(await page.eval(() => document.querySelector('.rail a[aria-current=page]')?.textContent.trim()), 'Home', 'the current page in the rail');
    await tabOrder(t, page, USER, ['New workbook', 'New folder', 'Sales overview 7 tiles Open to everyone', 'Share “Sales overview”', 'Move “Sales overview”', ...REPORTS.flatMap((r) => [report(r), `Share “${r}”`, `Move “${r}”`])]);
    await showsTheme(t, page);
    await fits(t, page);
    await t.shot(page, 'home');
    await escapeFromAccountMenu(t, page, USER);
  });

  await t.check('an Explorer: folders in folders, made, opened by keyboard, renamed, moved and deleted, with the links above them', async () => {
    await withThings(t, async (page, made) => {
      const [a, b, b2] = [t.name('outer'), t.name('inner'), t.name('renamed')].map(made.named);
      await watchCreates(page);
      await page.click('.page-actions button', 'New folder');
      await page.waitFor((s) => document.querySelector(s), 'the panel', { args: [PANEL] });
      t.equal([await page.text(`${PANEL} h2`), await page.active(), await page.text(`${PANEL} form p`)], ['New folder', 'Close panel', 'The folder is made in: Home'], 'the panel, the active element, and where the folder goes');
      t.equal((await page.tabOrder({ from: 'here' })).slice(0, 4), ['Name', 'Only me', 'Cancel', 'Create'], 'the Tab order in the panel');
      await press(page, 'Create');
      await waitsFor(page, `${PANEL} [role=alert]`, 'Give the folder a name.');
      t.equal(page.requests.filter((r) => r.method === 'POST').length, 0, 'the number of requests for a folder without a name');
      await page.click(`${PANEL} input[value="view"]`);
      await page.fill(`${PANEL} input`, a);
      await fits(t, page);
      await page.press('Enter');
      await closed(page);
      t.equal([await names(page, 'folders'), await page.text('.toast'), await page.active()], [[a], 'Folder created', 'New folder'], 'the folders, the note and the active element');

      await page.focus('[data-list="folders"] .list-main');
      await page.press('Enter');
      await page.waitFor((n) => document.querySelector('h1')?.innerText === n, 'the folder to open', { args: [a] });
      await page.settled();
      t.equal([await crumbs(page), await page.text('.empty-state')], [['Home'], 'This folder is empty. Use Move on a report, a dashboard or another folder to put it here.'], 'the links above, and the empty folder');
      const folderAddress = await page.hash();
      for (const user of ['demo-developer', 'demo-viewer']) {
        const reader = await t.page(user);
        await reader.goto(folderAddress);
        await reader.waitFor((n) => document.querySelector('h1')?.innerText === n, 'the shared folder', { args: [a] });
        await reader.settled();
      }
      await fits(t, page);
      await t.shot(page, 'empty-folder');

      await page.click('.page-actions button', 'New folder');
      await page.waitFor((s) => document.querySelector(s), 'the panel', { args: [PANEL] });
      t.equal(await page.text(`${PANEL} form p`), `The folder is made in: Home / ${a}`, 'where the inner folder goes');
      t.equal(await page.count(`${PANEL} input[type="radio"]`), 0, 'a nested folder takes its parent’s access');
      await page.fill(`${PANEL} input`, b);
      await press(page, 'Create');
      await closed(page);
      const sent = await creates(page);
      t.equal(sent, [['/api/folders', { name: a, parent_id: null, everyone: 'view' }], ['/api/folders', { name: b, parent_id: sent[1]?.[1].parent_id }]], 'the bodies sent: open to everyone at the top, nothing about access inside a folder');
      t.ok(Number.isInteger(sent[1][1].parent_id), 'the inner folder is made inside the outer one');
      await openMenu(page, `Actions for “${b}”`, 'Rename');
      await page.waitFor((s, n) => document.querySelector(`${s} input`)?.value === n, 'the name in its field', { args: [PANEL, b] });
      await page.fill(`${PANEL} input`, b2);
      await press(page, 'Save');
      await closed(page);
      t.equal([await names(page, 'folders'), await page.active()], [[b2], `Actions for “${b2}”`], 'the renamed folder, and the active element');

      await page.click('[data-list="folders"] .list-main');
      await page.waitFor((n) => document.querySelector('h1')?.innerText === n, 'the inner folder', { args: [b2] });
      await page.settled();
      t.equal(await crumbs(page), ['Home', a], 'the links above the inner folder');
      const address = await page.hash();
      await page.goto(address);
      t.equal([await page.text('h1'), await crumbs(page)], [b2, ['Home', a]], 'the same after the page is loaded again');
      await tabOrder(t, page, USER, ['Home', a, 'New workbook', 'New folder', 'More actions']);
      await page.click('.breadcrumb a', a);
      await page.waitFor((n) => document.querySelector('h1')?.innerText === n, 'the outer folder', { args: [a] });
      await page.settled();
      t.equal(await names(page, 'folders'), [b2], 'what the outer folder holds');

      // Refused while something is in it: the server's sentence, what to do, and the way back.
      const outer = (await page.hash()).split('/')[2];
      page.allowStatus(`/api/folders/${outer}`, 409);
      await page.click('.more-menu > button', 'More actions');
      await touchMenuItem(t, page, '.more-menu', ['Share', 'Rename', 'Move', 'Delete'], 'Delete');
      await page.waitFor((s) => document.querySelector(s), 'the dialog', { args: [DIALOG] });
      t.equal([await page.text(`${DIALOG} .dialog-body`), await page.active()], [`Delete the folder “${a}”? Only an empty folder can be deleted.`, 'Cancel'], 'the question and the active element');
      await page.click(`${DIALOG} button`, 'Delete folder');
      await waitsFor(page, `${DIALOG} [role=alert]`, NOT_EMPTY);
      await page.settled();
      t.equal(await page.texts(`${DIALOG} button`), ['Cancel', 'Try again'], 'the ways out');
      await showsTheme(t, page);
      await fits(t, page);
      await t.shot(page, 'not-empty');
      await page.click(`${DIALOG} button`, 'Cancel');
      await closed(page);
      t.equal([await names(page, 'folders'), await page.active()], [[b2], 'More actions'], 'the folder afterwards, and the active element');

      // The inner folder goes to Home: its own place first, and neither itself nor anything inside it to choose.
      await openMenu(page, `Actions for “${b2}”`, 'Move');
      await page.waitFor((s) => document.querySelector(`${s} select`), 'the picker', { args: [PANEL] });
      t.equal([await ownOptions(page, [a, b2]), await chosen(page), await page.text(`${PANEL} form p`)], [['Home', a], a, `It is now in: Home / ${a}`], 'the places, the one chosen, and where it is');
      await page.choose(`${PANEL} select`, 'Home');
      await press(page, 'Move');
      await closed(page);
      t.equal([await shown(page), await page.active()], [[[], [], []], 'New folder'], 'the outer folder, empty, and the active element once the row is gone');

      await openMenu(page, 'More actions', 'Delete');
      await page.click(`${DIALOG} button`, 'Delete folder');
      await page.waitFor(() => window.location.hash === '#/home' && document.querySelector('h1')?.innerText === 'Home', 'Home after the open folder is deleted');
      await page.settled();
      t.equal([await names(page, 'folders'), await page.text('.toast'), await page.active()], [[b2], 'Folder deleted', 'New folder'], 'the folders at Home, the note and the active element');
      await openMenu(page, `Actions for “${b2}”`, 'Delete');
      await page.click(`${DIALOG} button`, 'Delete folder');
      await closed(page);
      t.equal([await names(page, 'folders'), await page.active()], [[], 'New folder'], 'no folder is left, and the active element');
    });
  });

  await t.check('an Explorer: a dashboard and a report are filed and taken out again; only the place is sent', async () => {
    await withThings(t, async (page, made) => {
      const a = await made.folder(t.name('outer'));
      const b = await made.folder(t.name('inner'), a);
      const d = await made.dashboard(t.name('dashboard'));
      const r = await made.report(t.name('report'));
      await page.goto('#/home');
      t.equal((await page.text('[data-list="folders"] .list-main')), `${a.name} 1 folder inside Open to everyone`, 'the outer folder in its row');
      await page.eval(() => {
        const real = window.fetch;
        window.cubebiUiBodies = [];
        window.fetch = (url, init) => {
          if (init?.method === 'PUT') window.cubebiUiBodies.push(init.body);
          return real(url, init);
        };
      });
      const inner = `${a.name} / ${b.name}`;
      // The page stays in use beside the panel: another row's Move takes it over, and the focus with it.
      // On a narrow screen the panel covers the page.
      if (!t.narrow) {
        await page.click('.list-row button', `Move “${r.name}”`);
        await page.waitFor((s) => document.querySelector(s), 'the panel', { args: [PANEL] });
        await page.click('.list-row button', `Move “${d.name}”`);
        await page.waitFor((s, n) => document.querySelector(`${s} h2`)?.innerText === n, 'the panel for the other row', { args: [PANEL, `Move “${d.name}”`] });
        t.equal(await page.active(), 'Close panel', 'the active element in the panel');
        await page.press('Escape');
        await closed(page);
        t.equal(await page.active(), `Move “${d.name}”`, 'the active element after Escape');
        // The same button again: what was chosen stays, and the focus goes back into the panel.
        await page.click('.list-row button', `Move “${d.name}”`);
        await page.waitFor((s) => document.querySelector(`${s} select`), 'the picker', { args: [PANEL] });
        await page.choose(`${PANEL} select`, a.name);
        await page.click('.list-row button', `Move “${d.name}”`);
        await page.waitFor(() => document.activeElement?.closest('.side-panel-head'), 'focus in the panel');
        t.equal([await chosen(page), await page.active()], [a.name, 'Close panel'], 'the place chosen before, and the active element');
        await page.press('Escape');
        await closed(page);
      }
      for (const thing of [d, r]) {
        await page.click('.list-row button', `Move “${thing.name}”`);
        await page.waitFor((s) => document.querySelector(`${s} select`), 'the picker', { args: [PANEL] });
        t.equal([await ownOptions(page, [a.name]), await chosen(page), await page.text(`${PANEL} form p`)], [['Home', a.name, inner], 'Home', 'It is now in: Home'], 'the places, the one chosen, and where it is');
        await page.choose(`${PANEL} select`, inner);
        t.equal(await page.texts(`${PANEL} form > p`), ['It is now in: Home', `Chosen: ${inner}`], 'where it is, and the chosen place in whole');
        if (thing === r) {
          await showsTheme(t, page);
          await fits(t, page);
          await t.shot(page, 'picker');
        }
        await press(page, 'Move');
        await closed(page);
      }
      t.equal(await page.eval(() => window.cubebiUiBodies), Array(2).fill(JSON.stringify({ folder_id: b.id })), 'the bodies sent');
      const atHome = await shown(page);
      t.ok(!atHome[1].includes(d.name) && !atHome[2].includes(r.name), 'what was filed is still listed at Home');

      await page.follow(`#/home/${b.id}`);
      t.equal([await page.text('h1'), await crumbs(page), await shown(page)], [b.name, ['Home', a.name], [[], [d.name], [r.name]]], 'the inner folder, the links above it and what it holds');
      await fits(t, page);
      await t.shot(page, 'nested');
      t.equal(await page.eval(() => [...document.querySelectorAll('.home-list .list-main')].map((e) => e.getAttribute('href'))), [`#/dashboards/${d.id}`, `#/explore/${r.id}`], 'where the rows lead');
      await page.goto('#/reports');
      t.ok((await page.texts('.list-main strong')).includes(r.name), 'the list of all reports does not hold the filed one');

      await page.goto(`#/home/${b.id}`);
      for (const thing of [r, d]) {
        await page.click('.list-row button', `Move “${thing.name}”`);
        await page.waitFor((s) => document.querySelector(`${s} select`), 'the picker', { args: [PANEL] });
        t.equal(await chosen(page), inner, 'the place chosen at first');
        await page.choose(`${PANEL} select`, 'Home');
        await press(page, 'Move');
        await closed(page);
      }
      t.equal(await shown(page), [[], [], []], 'the inner folder once both are taken out');
      await page.follow('#/home');
      const back = await shown(page);
      t.ok(back[1].includes(d.name) && back[2].includes(r.name), 'what was taken out is not at Home');
    });
  });

  await t.check('an Explorer: a name of 200 characters without a space fits everywhere; one more is refused before it is sent', async () => {
    await withThings(t, async (page, made) => {
      const start = made.named(t.name('unbroken-'));
      const long = made.named(start + 'm'.repeat(200 - start.length));
      const other = await made.folder(t.name('other'));
      await page.goto('#/home');
      const posts = () => page.requests.filter((r) => r.method === 'POST').length;
      const before = posts(); // the folder made above
      await page.click('.page-actions button', 'New folder');
      await page.waitFor((s) => document.querySelector(s), 'the panel', { args: [PANEL] });
      await page.fill(`${PANEL} input`, `${long}m`);
      await press(page, 'Create');
      await waitsFor(page, `${PANEL} [role=alert]`, 'The name is too long. It can have at most 200 characters.');
      t.equal([posts() - before, await page.active()], [0, 'Create'], 'the requests for a name of 201 characters, and the active element');
      await page.fill(`${PANEL} input`, long);
      // The page stays in use beside the panel on a wide screen; on a narrow one the panel covers it.
      if (!t.narrow) {
        await page.click('.page-actions button', 'New folder');
        await page.waitFor(() => document.activeElement?.closest('.side-panel-head'), 'focus in the panel');
        t.equal([await page.eval((s) => document.querySelector(`${s} input`).value, PANEL), await page.active()], [long, 'Close panel'], 'the typed name after New folder is pressed again, and the active element');
        await openMenu(page, `Actions for “${other.name}”`, 'Delete');
        await page.waitFor((s) => document.querySelector(s), 'the dialog', { args: [DIALOG] });
        await page.click(`${DIALOG} button`, 'Cancel');
        await closed(page);
        t.equal(await page.active(), `Actions for “${other.name}”`, 'the active element after a delete chosen beside the open panel is cancelled');
        await page.click('.page-actions button', 'New folder');
        await page.fill(`${PANEL} input`, long);
      }
      await press(page, 'Create');
      await closed(page);
      t.ok((await names(page, 'folders')).includes(long), 'the folder of 200 characters is not listed');
      await fits(t, page);
      await openMenu(page, `Actions for “${long}”`, 'Move');
      await page.waitFor((s) => document.querySelector(`${s} select`), 'the picker', { args: [PANEL] });
      t.equal([await page.text(`${PANEL} h2`), await tooWide(page, [PANEL, `${PANEL} .side-panel-head`, `${PANEL} .icon-button`, `${PANEL} .side-panel-body`])], [`Move “${long}”`, []], 'the title of the panel, and what of it does not fit');
      await fits(t, page);
      await t.shot(page, 'long-panel');
      await page.press('Escape');
      await closed(page);
      await openMenu(page, `Actions for “${long}”`, 'Delete');
      await page.waitFor((s) => document.querySelector(s), 'the dialog', { args: [DIALOG] });
      t.equal(await tooWide(page, [DIALOG, `${DIALOG} .dialog-body`]), [], 'what of the dialog does not fit');
      await t.shot(page, 'long-dialog');
      await page.click(`${DIALOG} button`, 'Cancel');
      await closed(page);
      const id = await page.eval((n) => [...document.querySelectorAll('[data-list="folders"] a')].find((x) => x.innerText.includes(n)).getAttribute('href').split('/')[2], long);
      const inside = await made.folder(t.name('inside'), { id: Number(id) });
      await page.goto(`#/home/${inside.id}`);
      t.equal([await crumbs(page), await tooWide(page, ['.breadcrumb', '.breadcrumb li:last-child', '.page-title'])], [['Home', long], []], 'the links above the inner folder, and what of them does not fit');
      await fits(t, page);
      await t.shot(page, 'long-breadcrumb');
    });
  });

  await t.check('an Explorer: what the server refuses is said in its own words: too deep, into its own branch; and a place that is gone', async () => {
    await withThings(t, async (page, made) => {
      let deep = null;
      for (let level = 1; level <= 10; level += 1) deep = await made.folder(t.name(`level-${level}`), deep);
      const x = await made.folder(t.name('x'));
      const y = await made.folder(t.name('y'));
      const z = await made.folder(t.name('z'));

      page.allowStatus('/api/folders', 409);
      await page.goto(`#/home/${deep.id}`);
      t.equal((await crumbs(page)).length, 10, 'the links above the tenth level');
      await page.click('.page-actions button', 'New folder');
      await page.waitFor((s) => document.querySelector(s), 'the panel', { args: [PANEL] });
      await page.fill(`${PANEL} input`, made.named(t.name('level-11')));
      await press(page, 'Create');
      await waitsFor(page, `${PANEL} [role=alert]`, TOO_DEEP);
      await page.settled();
      t.equal([await page.text(`${PANEL} [role=alert]`), await names(page, 'folders'), await page.active()], [TOO_DEEP, [], 'Create'], 'the sentence, the folders of the tenth level, and the active element');
      await fits(t, page);
      await t.shot(page, 'too-deep');
      await page.press('Escape');
      await closed(page);

      // Another page moves the chosen folder into the one being moved, after this page read the tree.
      page.allowStatus(`/api/folders/${x.id}`, 409);
      await page.goto('#/home');
      await openMenu(page, `Actions for “${x.name}”`, 'Move');
      await page.waitFor((s) => document.querySelector(`${s} select`), 'the picker', { args: [PANEL] });
      await page.choose(`${PANEL} select`, y.name);
      t.equal((await ask(page, 'PUT', `/api/folders/${y.id}`, { parent_id: x.id })).status, 200, 'the other move');
      await press(page, 'Move');
      await waitsFor(page, `${PANEL} [role=alert]`, OWN_BRANCH);
      await page.settled();
      t.equal([await page.text(`${PANEL} [role=alert]`), await ownOptions(page, [x.name, y.name, z.name]), await chosen(page)], [OWN_BRANCH, ['Home', z.name], 'Home'], 'the sentence, the places read again, and the one chosen');

      // The chosen folder is deleted before the move is sent.
      page.allowStatus(`/api/folders/${x.id}`, 404);
      await page.choose(`${PANEL} select`, z.name);
      t.equal((await ask(page, 'DELETE', `/api/folders/${z.id}`)).status, 204, 'the other delete');
      await press(page, 'Move');
      await waitsFor(page, `${PANEL} [role=alert]`, 'The folder you chose does not exist any more. Choose another place.');
      await page.settled();
      t.equal([await ownOptions(page, [x.name, y.name, z.name]), await chosen(page)], [['Home'], 'Home'], 'the places read again');
      const sent = page.requests.filter((r) => r.method === 'PUT').length;
      await press(page, 'Move');
      await closed(page);
      t.equal(page.requests.filter((r) => r.method === 'PUT').length, sent, 'the requests of a move to where the folder is already');
    });
  });

  await t.check('a request that waits for the sign-in service says so and can be dropped; a list that fails is read again alone', async () => {
    await withThings(t, async (page, made) => {
      const a = await made.folder(t.name('waits'));
      const DOWN = [503, 'Sign-in service unavailable'];
      await page.goto('#/home');
      await plant(page, 'DELETE', `/api/folders/${a.id}`, [DOWN, DOWN]);
      await openMenu(page, `Actions for “${a.name}”`, 'Delete');
      await page.click(`${DIALOG} button`, 'Delete folder');
      await waitsFor(page, `${DIALOG} [role=alert]`, 'nothing has been changed yet. CubeBI will try again by itself in a few seconds.');
      t.equal(await page.texts(`${DIALOG} button`), ['Cancel', 'Try again'], 'the ways out of the wait');
      await page.click(`${DIALOG} button`, 'Try again');
      await waitsFor(page, `${DIALOG} [role=alert]`, 'nothing has been changed yet. Try again, or cancel.');
      await page.press('Escape');
      await closed(page);
      t.equal([await names(page, 'folders'), await page.count('.session-service'), page.requests.filter((r) => r.method === 'DELETE').length], [[a.name], 0, 0], 'the folder, the requests that wait and those the server got');

      // One list fails: the others stay, and only it is read again.
      await page.goto('#/dashboards');
      await plant(page, 'GET', '/api/dashboards', [[500, 'Internal error']]);
      await page.follow('#/home');
      t.equal([await page.text('.home .error-state .error'), await names(page, 'folders'), (await names(page, 'reports')).length], ['The dashboards could not be loaded: Internal error', [a.name], REPORTS.length], 'the error, and the lists that were read');
      await fits(t, page);
      await t.shot(page, 'one-failed');
      const reads = (path) => page.requests.filter((r) => r.method === 'GET' && r.path === path).length;
      const before = [reads('/api/folders'), reads('/api/reports')];
      await page.click('.home .error-state button', 'Try again');
      await page.waitFor(() => document.querySelector('[data-list="dashboards"] .list-row'), 'the dashboards');
      await page.settled();
      t.equal([await page.count('.home .error-state'), await names(page, 'dashboards'), [reads('/api/folders'), reads('/api/reports')]], [0, ['Sales overview'], before], 'the error, the dashboards, and the reads of the other lists');

      // The folders fail: neither a folder's page nor the picker pretends to know them.
      await plant(page, 'GET', '/api/folders', [[500, 'Internal error']]);
      await page.follow(`#/home/${a.id}`);
      t.equal([await page.text('.home .error-state .error'), await page.count('.home .empty-state'), await page.count('.home .list-row')], ['The folders could not be loaded: Internal error', 0, 0], 'the folder\'s page without the folders');
      await page.click('.home .error-state button', 'Try again');
      await page.waitFor((n) => document.querySelector('h1')?.innerText === n, 'the folder', { args: [a.name] });
      await page.settled();
    });
  });

  await t.check('an answer that comes after the page was left changes nothing; a folder that is gone offers the way back', async () => {
    await withThings(t, async (page, made) => {
      const a = await made.folder(t.name('left'));
      const r = await made.report(t.name('left'));
      t.equal((await ask(page, 'PUT', `/api/reports/${r.id}`, { folder_id: a.id })).status, 200, 'the report is filed');
      await page.goto('#/dashboards');
      // The first answer to the reports is held until the next page has its own.
      await page.eval(() => {
        const real = window.fetch;
        let first = true;
        window.fetch = (url, init) => {
          const answer = real(url, init);
          if (url !== '/api/reports' || !first) return answer;
          first = false;
          return answer.then((x) => new Promise((resolve) => { window.cubebiUiRelease = () => resolve(x); }));
        };
      });
      await page.eval((h) => { window.location.hash = h; }, `#/home/${a.id}`);
      await page.waitFor((n) => document.querySelector('h1')?.innerText === n && window.cubebiUiRelease, 'the folder, its reports still loading', { args: [a.name] });
      t.equal(await page.count('.home .empty-state'), 0, 'a folder said to be empty while its reports load');
      await page.follow('#/home');
      const before = await shown(page);
      await page.eval(() => window.cubebiUiRelease());
      await page.settled();
      t.equal([await page.text('h1'), await shown(page)], ['Home', before], 'Home after the late answer');
      t.ok(!before[2].includes(r.name) && before[0].includes(a.name), 'Home lists the filed report, or not its folder');

      const gone = await made.folder(t.name('gone'));
      t.equal((await ask(page, 'DELETE', `/api/folders/${gone.id}`)).status, 204, 'the folder is deleted');
      for (const address of [`#/home/${gone.id}`, '#/home/no-such-folder']) {
        await page.goto(address);
        t.equal([await page.text('.home .empty-state'), await page.count('.error-state')], ['This folder does not exist any more, or it has not been shared with you. Go to Home', 0], 'what a folder that is not there says');
      }
      await tabOrder(t, page, USER, ['Home', 'Go to Home']);
      await fits(t, page);
      await t.shot(page, 'missing');

      // Deleted elsewhere while its page is open with a name typed: the panel stays the same one, focus included.
      const open = await made.folder(t.name('open'));
      page.allowStatus('/api/folders', 404);
      await page.goto(`#/home/${open.id}`);
      await page.click('.page-actions button', 'New folder');
      await page.waitFor((s) => document.querySelector(s), 'the panel', { args: [PANEL] });
      await page.fill(`${PANEL} input`, made.named(t.name('orphan')));
      t.equal((await ask(page, 'DELETE', `/api/folders/${open.id}`)).status, 204, 'the open folder is deleted');
      await press(page, 'Create');
      await page.waitFor(() => document.querySelector('.home .empty-state'), 'the page to say that the folder is gone');
      await page.settled();
      t.equal([await page.text(`${PANEL} [role=alert]`), await page.active()], ['The folder this one would be made in does not exist any more.', 'Create'], 'what the panel says, and the active element');
      await page.press('Escape');
      await closed(page);
      t.equal(await page.active(), 'Go to Home', 'the active element once the panel is closed');
      await page.click('.home .empty-state a', 'Go to Home');
      await page.waitFor(() => document.querySelector('h1')?.innerText === 'Home', 'Home');
      await page.settled();
    });
  });

  await t.check('a Viewer: the folders and what is in them, with nothing to change', async () => {
    await withThings(t, async (writer, made) => {
      const a = await made.folder(t.name('read'));
      const b = await made.folder(t.name('read-inner'), a);
      const r = await made.report(t.name('read'));
      t.equal((await ask(writer, 'PUT', `/api/reports/${r.id}`, { folder_id: a.id })).status, 200, 'the report is filed');
      const page = await t.page('demo-viewer');
      await page.goto('#/home');
      t.equal([await page.text('.home > p'), await names(page, 'folders')], [INTRO, [a.name]], 'what folders are, and the folders');
      await tabOrder(t, page, 'demo-viewer', [`${a.name} 1 folder inside Open to everyone`, 'Sales overview 7 tiles Open to everyone', ...REPORTS.map(report)]);
      await showsTheme(t, page);
      await fits(t, page);
      await t.shot(page, 'viewer');
      await page.follow(`#/home/${a.id}`);
      t.equal([await shown(page), await page.count('.home button')], [[[b.name], [], [r.name]], 0], 'the folder, and the number of buttons');
      t.equal(await page.eval(() => document.querySelector('[data-list="reports"] .list-main').getAttribute('href')), `#/reports/${r.id}`, 'where a Viewer\'s report opens');
      await page.follow(`#/home/${b.id}`);
      t.equal([await page.text('.empty-state'), await page.count('.home button')], ['This folder is empty.', 0], 'an empty folder, which says nothing of Move');
      await fits(t, page);
      await t.shot(page, 'viewer-empty');
    });
  });
}
