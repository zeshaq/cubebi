// One dashboard: the demo one in view mode (as a Viewer and an Explorer), and the edit mode on a dashboard this file makes
// and deletes again, so nothing saved before is touched.
import { demoJourney } from '../demo/journey.mjs';
import { escapeFromAccountMenu, fits, showsTheme, tabOrder, touchMenuItem } from '../shell.mjs';

const DEMO = 'Sales overview';
const DIALOG = 'dialog.dialog[open]';
// The demo dashboard's tiles in order; a table has no table/chart toggle.
const TILES = [
  ['Monthly headline', true], ['Revenue by channel', true], ['Revenue by category', true], ['Quarterly revenue by segment', true],
  ['Orders by channel', true], ['Return rate by country', true], ['Top products', false],
];
const TILE_NAMES = TILES.flatMap(([name, toggles]) => [name, ...(toggles ? ['Show table'] : [])]);

async function openDemo(page) {
  await page.goto('#/dashboards');
  await page.click('.link-card', `${DEMO} Demo dashboard on the seeded retail data. 7 tiles`);
  await page.waitFor((n) => document.querySelector('h1')?.innerText === n, 'the dashboard', { args: [DEMO] });
  await page.settled();
}

// Migrated dashboards start with cross-filtering off (0010). The current seed
// enables it. Read the saved setting independently of the rendered controls.
async function savedCrossFilter(t, page) {
  const enabled = await page.eval(async () => {
    const id = location.hash.match(/^#\/dashboards\/(\d+)(?:\?|$)/)[1];
    const response = await fetch('/api/dashboards/' + id);
    if (!response.ok) throw new Error('Could not read the saved dashboard');
    return (await response.json()).layout?.crossFilter;
  });
  t.equal(typeof enabled, 'boolean', 'the published cross-filter setting');
  return enabled;
}

export default async function dashboard(t) {
  await t.check('the demo by keyboard: choose dates, check the saved filter mode and drill to orders', async () => {
    const page = await t.page('demo-viewer');
    await openDemo(page);
    await demoJourney(page, { crossFilter: await savedCrossFilter(t, page) });
  });

  await t.check('a Viewer: every tile has its data, the Tab order, the theme and the width', async () => {
    const page = await t.page('demo-viewer');
    await openDemo(page);
    t.equal(await page.texts('.tile-title'), TILES.map(([name]) => name), 'the tiles');
    t.equal([await page.count('.tile .error-state'), await page.count('.tile .empty-state'), await page.count('.tile .no-access')], [0, 0, 0], 'tiles with an error, without data, without access');
    t.equal(await page.count('.canvas-handle'), 0, 'no handles in view mode');
    const highlight = await savedCrossFilter(t, page) ? ['Highlight matches'] : [];
    await tabOrder(t, page, 'demo-viewer', [
      'Dashboards', 'Print view', 'Export dashboard', 'Date range', 'Present', 'Saved views', `Schedule ${DEMO}`, ...highlight,
      ...TILE_NAMES, ...await page.texts('.tile .table-action button[tabindex="0"]'),
    ]);
    await showsTheme(t, page);
    await fits(t, page);
    await t.shot(page, 'view');
    const trigger = `button[aria-label="Schedule ${DEMO}"]`;
    await page.focus(trigger);
    await page.press('Enter');
    await page.waitFor(() => document.querySelector('dialog[open] .report-delivery-time'), 'dashboard delivery settings');
    t.equal(await page.count('dialog[open] textarea'), 0, 'a dashboard link has no model prompt');
    await page.press('Escape');
    await page.waitFor(s => !document.querySelector('dialog[open]') && document.activeElement === document.querySelector(s),
      'focus returns to the schedule button', { args: [trigger] });
  });

  await t.check('the donut\'s legend has the theme\'s text colour, and no two labels of a value axis overlap', async () => {
    const page = await t.page('demo-viewer');
    await openDemo(page);
    const drawn = await page.eval((donut, bars, plots) => {
      const tile = (name) => [...document.querySelectorAll('.tile')].find((e) => e.querySelector('.tile-title').innerText === name);
      const texts = (name) => [...tile(name).querySelectorAll('svg text')].filter((e) => e.textContent.trim());
      // The theme's colour for a chart's texts, as the browser computes it.
      const probe = document.body.appendChild(document.createElement('i'));
      probe.style.color = 'var(--ink-2)';
      const ink = getComputedStyle(probe).color;
      probe.remove();
      // The value axis of a bar chart that lies on its side is the lowest row of texts.
      const axis = (name) => {
        const all = texts(name).map((e) => ({ text: e.textContent, r: e.getBoundingClientRect() }));
        const low = Math.max(...all.map((x) => x.r.bottom));
        return all.filter((x) => low - x.r.bottom < 4).sort((a, b) => a.r.left - b.r.left);
      };
      const vertical = plots.map(name => texts(name)
        .filter(e => e.getAttribute('text-anchor') === 'end')
        .map(e => e.getBoundingClientRect()).sort((a, b) => a.top - b.top));
      const headline = tile('Monthly headline');
      const wedges = [...tile(donut).querySelectorAll('svg path[d*="A"]')]
        .map(e => e.getBoundingClientRect()).filter(r => r.height > 32);
      const legendBottom = Math.max(...texts(donut).map(e => e.getBoundingClientRect().bottom));
      return {
        overflow: headline.scrollHeight - headline.clientHeight,
        firstValue: headline.querySelector('.kpi-value').getBoundingClientRect().top / innerHeight,
        tickCounts: vertical.map(axis => axis.length),
        verticalGaps: vertical.flatMap(axis => axis.slice(1).map((label, i) => label.top - axis[i].bottom)),
        legendGap: wedges.length && Math.min(...wedges.map(r => r.top)) - legendBottom,
        ink,
        legend: texts(donut).map((e) => [e.textContent, getComputedStyle(e).fill]),
        labels: bars.map((name) => axis(name).map((x) => x.text)),
        overlaps: bars.flatMap((name) => axis(name).flatMap((x, i, row) => (i && row[i - 1].r.right > x.r.left ? [`${name}: ${row[i - 1].text} and ${x.text}`] : []))),
      };
    }, 'Orders by channel', ['Revenue by category', 'Return rate by country'], ['Revenue by channel', 'Quarterly revenue by segment']);
    t.ok(drawn.tickCounts.every(n => n >= 2), 'both vertical axes have ticks');
    t.ok(drawn.verticalGaps.every(gap => gap >= -1), 'the vertical ticks are separated');
    t.ok(drawn.overflow <= 1, 'the headline fits its tile');
    if (t.narrow) {
      t.ok(drawn.firstValue < 0.55, 'the first headline value appears around the top half of the screen');
      t.ok(drawn.legendGap > 0, 'the narrow legend is above the ring');
    }
    t.ok(drawn.legend.length >= 2, `the legend of the donut has ${drawn.legend.length} name(s)`);
    t.ok(drawn.labels.every((row) => row.length >= 2), `the value axes have the labels ${JSON.stringify(drawn.labels)}`);
    t.equal([drawn.overlaps, drawn.legend.filter(([, fill]) => fill !== drawn.ink)], [[], []], `the labels that overlap, and the names of the legend in another colour than ${drawn.ink}`);
  });

  if (!t.narrow) await t.check('at 200% desktop zoom the dashboard reflows and the data table remains keyboard accessible', async () => {
    const page = await t.page('demo-viewer');
    await openDemo(page);
    try {
      // A 1280 x 900 viewport at 200% has 640 x 450 CSS pixels of available space.
      await page.send('Emulation.setDeviceMetricsOverride', { width: 640, height: 450, deviceScaleFactor: 2, mobile: false });
      await page.waitFor(() => document.querySelector('.dashboard-canvas.is-narrow'), 'the single column layout');
      await page.settled();
      await fits(t, page);
      await page.focus('.tile-toggle');
      await page.press('Enter');
      await page.waitFor(() => document.querySelector('.tile:has(.tile-toggle) table'), 'the table behind a chart');
      await fits(t, page);
    } finally {
      await page.setWidth('desktop');
    }
  });

  // Exercise both refusal states without modifying the seeded dashboard.
  await t.check('a report that is not shared: its place says so, and names and asks nothing; a dashboard that is not shared', async () => {
    for (const [user, edits] of [['demo-viewer', false], ['demo-explorer', true]]) {
      const page = await t.page(user);
      await page.goto('#/dashboards');
      await page.eval((name) => {
        const real = window.fetch;
        window.fetch = async (url, init) => {
          const answer = await real(url, init);
          if (!/^\/api\/dashboards\/\d+(?:\/draft)?$/.test(url) || (init?.method || 'GET') !== 'GET') return answer;
          const body = JSON.parse(await answer.text());
          for (const item of body.items) if (item.report.name === name) item.report = null;
          return new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });
        };
      }, 'Revenue by channel');
      await page.click('.link-card', `${DEMO} Demo dashboard on the seeded retail data. 7 tiles`);
      await page.waitFor((n) => document.querySelector('h1')?.innerText === n, 'the dashboard', { args: [DEMO] });
      await page.settled();
      t.equal([await page.count('.tile'), await page.texts('[data-unshared]'), await page.count('[data-unshared] a, [data-unshared] button')], [7, ['This report has not been shared with you.'], 0], 'the tiles, and what stands in the place of the report');
      t.equal(await page.texts('.tile-title'), TILES.map(([name]) => name).filter((n) => n !== 'Revenue by channel'), 'the reports that are named');
      await fits(t, page);
      await t.shot(page, `unshared-${user}`);
      if (!edits) continue;
      await page.click('.page-actions button', 'Edit');
      await page.settled();
      await page.click('[data-unshared] button', 'Settings: a report not shared with you');
      await page.waitFor(() => document.querySelector('.side-panel'), 'the panel');
      t.equal([await page.text('.side-panel h2'), await page.active()], ['Settings: a report not shared with you', 'Close panel'], 'the panel of that tile');
      await fits(t, page);
      await t.shot(page, 'unshared-edit');
    }
    const page = await t.page('demo-viewer');
    for (const [from, card, path] of [['#/dashboards', '.link-card', 'dashboards'], ['#/reports', '.list-main', 'reports']]) {
      await page.goto(from);
      await page.eval((p) => {
        const real = window.fetch;
        window.fetch = (url, init) => (new RegExp(`^/api/${p}/\\d+$`).test(url)
          ? Promise.resolve(new Response(JSON.stringify({ error: 'Not allowed for this content' }), { status: 403, headers: { 'Content-Type': 'application/json' } }))
          : real(url, init));
      }, path);
      await page.click(card);
      await page.waitFor(() => document.querySelector('[data-content-refused]'), 'the refusal');
      await page.settled();
      t.equal([await page.text('[data-content-refused] h1'), await page.count('.error-state'), await page.count('.no-access'), await page.count('[data-content-refused] a[href="#/home"]')], ['You do not have access to this', 0, 0, 1], `what a page of ${path} says without access`);
      await fits(t, page);
      await t.shot(page, `refused-${path}`);
    }
  });

  await t.check('a Viewer: another date range marks the view, and "Reset to saved" takes the mark away', async () => {
    const page = await t.page('demo-viewer');
    await openDemo(page);
    await page.choose('.page-actions select', 'Last 90 days');
    await page.settled();
    t.equal(await page.text('.view-changed .badge'), 'Changed for this view', 'the mark');
    t.ok(await page.eval(() => location.hash.endsWith('?range=last%2090%20days')), 'the range belongs to the address');
    const before = await page.hash();
    // Verify presentation also works in an embedded browser with fullscreen disabled.
    await page.eval(() => {
      Object.defineProperty(document, 'fullscreenEnabled', { value: false, configurable: true });
    });
    await page.click('.page-actions button', 'Present');
    await page.waitFor(() => document.querySelector('.dashboard-presenting'), 'presentation in this tab');
    t.ok(await page.eval(() => getComputedStyle(document.querySelector('.rail')).display === 'none'), 'navigation hidden');
    await fits(t, page);
    await page.press('Escape');
    await page.waitFor(() => !document.querySelector('.dashboard-presenting'), 'Escape leaves presentation');
    t.equal([await page.hash(), await page.active()], [before, 'Present'], 'the selected range and focus after presentation');
    await page.eval(() => history.back());
    await page.waitFor(() => !document.querySelector('.view-changed'), 'Back restores the saved range');
    await page.eval(() => history.forward());
    await page.waitFor(() => document.querySelector('.view-changed'), 'Forward restores the chosen range');
    await page.click('.view-changed button', 'Reset to saved');
    await page.settled();
    t.equal(await page.count('.view-changed'), 0, 'the number of marks after the reset');
    t.equal(page.requests.filter((r) => r.method === 'PUT').length, 0, 'the number of requests that save');
  });

  await t.check('drill into the current dashboard and print its selected dates', async () => {
    const page = await t.page('demo-viewer');
    await openDemo(page);
    await page.choose('.page-actions select', 'Last 90 days');
    await page.settled();
    const before = await page.hash();
    await page.click('.drill-cell button');
    await page.click('.side-panel button', 'Drill');
    await page.waitFor(() => document.querySelector('.side-panel li button:enabled'), 'drill options');
    await page.click('.side-panel button', 'Detail rows');
    await page.waitFor(() => document.querySelector('.side-panel tbody tr'), 'scoped order lines');
    t.ok((await page.texts('.side-panel th')).includes('Order number'), 'the order number');
    await page.click('.side-panel button', 'Close panel');
    await page.click('.page-actions a', 'Print view');
    await page.waitFor(() => document.querySelector('.paper .tile tbody tr'), 'print view tiles');
    t.equal(await page.hash(), before.replace('#/dashboards/', '#/print/dashboards/'), 'the print range');
    t.equal(await page.count('.paper .drill-cell'), 0, 'no drill buttons on paper');
    await page.click('.paper-toolbar a', 'Back to dashboard');
    await page.waitFor(() => document.querySelector('.view-changed'), 'dashboard returns with the range');
    t.equal(await page.hash(), before, 'same dashboard after printing');
  });

  await t.check('a timed refresh rechecks access before asking for any more tile data', async () => {
    const page = await t.page('demo-viewer');
    await page.goto('#/dashboards');
    await page.eval(() => {
      const fetch = window.fetch;
      let reads = 0;
      window.fetch = async (url, init) => {
        if (!/^\/api\/dashboards\/\d+$/.test(url)) return fetch(url, init);
        const headers = { 'Content-Type': 'application/json' };
        if (++reads > 2) return new Response(JSON.stringify({ error: 'Not allowed for this content' }), { status: 403, headers });
        const body = await (await fetch(url, init)).json();
        body.layout.refresh = 900;
        body.layout.widgets.push({
          id: 'channel-filter', type: 'filter', member: 'sales.channel', operator: 'equals', values: [],
          position: { x: 0, y: 90, w: 12, h: 3 },
        });
        return new Response(JSON.stringify(body), { headers });
      };
      // The first 15-minute read can be staggered by up to five seconds.
      // Consume each timer once so the revoked read needs a freshly scheduled tick.
      const schedule = window.setTimeout;
      window.setTimeout = (fn, delay, ...args) => {
        if (delay >= 899000 && delay <= 905000) {
          window.runRefresh = () => {
            delete window.runRefresh;
            return fn(...args);
          };
          return 0;
        }
        return schedule(fn, delay, ...args);
      };
    });
    await page.click('.link-card', `${DEMO} Demo dashboard on the seeded retail data. 7 tiles`);
    await page.waitFor(() => !!document.querySelector('.tile-fresh'), 'initial tile data');
    await page.waitFor(() => typeof window.runRefresh === 'function', 'staggered first refresh timer');
    await page.settled();
    const loads = () => page.requests.filter(r => r.path.startsWith('/cubejs-api/')).length;
    await page.fill('.canvas-filter input', 'Draft');
    const initial = loads();
    await page.eval(() => window.runRefresh());
    await page.settled();
    t.equal(await page.eval(() => document.querySelector('.canvas-filter input').value), 'Draft', 'refresh keeps unsent input');
    const before = loads();
    t.ok(before > initial, 'a refresh after an access check reloads the tiles');
    await page.waitFor(() => typeof window.runRefresh === 'function', 'next refresh timer');
    await page.eval(() => window.runRefresh());
    await page.waitFor(() => document.querySelector('[data-content-refused]'), 'dashboard access was revoked');
    await page.settled();
    t.equal([await page.count('.tile'), loads()], [0, before], 'tiles removed without any further Cube loads');
  });

  await t.check('the table behind a chart, and the active element after Escape', async () => {
    const page = await t.page('demo-explorer');
    await openDemo(page);
    if (!t.narrow) {
      const shown = () => page.eval(() => getComputedStyle(document.querySelectorAll('.tile-row')[1]).opacity);
      await page.mouseAway();
      await page.settled();
      t.equal(await shown(), '0', 'the opacity of a tile\'s action row without the mouse');
      await page.hover('.tile-title', 'Revenue by channel');
      await page.settled();
      t.equal(await shown(), '1', 'the opacity of a tile\'s action row under the mouse');
    }
    const tile = await page.eval(() => document.querySelectorAll('.tile')[1].dataset.tile);
    await page.click(`.tile[data-tile="${tile}"] .tile-toggle`, 'Show table');
    await page.waitFor(() => document.querySelectorAll('.tile')[1].querySelector('table.data-table tbody tr'), 'the table of the first chart');
    t.equal((await page.texts('.tile-toggle'))[1], 'Show chart', 'the toggle\'s text');
    await escapeFromAccountMenu(t, page, 'demo-explorer');
  });

  await t.check('edit mode on a dashboard of its own: create, add, set, and delete', async () => {
    const page = await t.page('demo-explorer');
    const name = t.name('dashboard');
    await page.goto('#/dashboards');
    await page.fill('form input', name);
    // The browser may publish a PerformanceResourceTiming entry after the picker renders.
    // Count requests as they start, including any duplicates, using the driver's network log.
    const reportReads = () => page.requests.filter(r => r.method === 'GET' && r.path === '/api/reports').length;
    const initialReads = reportReads();
    await page.press('Enter');
    await page.waitFor((n) => document.querySelector('h1')?.innerText === n, 'the new dashboard', { args: [name] });
    await page.settled();
    t.equal(await page.text('.empty-state'), 'This dashboard is empty. Choose Edit to add saved reports.', 'the empty dashboard');
    t.equal(reportReads(), initialReads, 'viewing an owned dashboard skips the report list');
    await page.click('.page-actions button', 'Edit');
    await page.waitFor(() => document.querySelector('.toolbar select option:nth-child(2)'), 'the saved reports in the toolbar');
    t.equal(reportReads(), initialReads + 1, 'opening Edit loads the report list once');
    t.equal(await page.eval(() => document.querySelector('.toolbar select').value), '', 'no report selected by default');
    for (const report of ['Top products', 'Revenue by channel']) {
      const before = await page.count('.tile');
      await page.choose('.toolbar select', report);
      t.equal(await page.count('.tile'), before, 'choosing alone adds no tile');
      await page.click('.toolbar button', 'Add report');
      await page.waitFor((n) => document.querySelectorAll('.tile').length === n, `the tile of ${report}`, { args: [before + 1] });
      await page.settled();
    }
    t.equal(reportReads(), initialReads + 1, 'adding reports reuses the list for this edit session');
    // A toast leaves by itself, so it may be in the Tab order or not: it is dismissed first.
    await page.click('.toast button', 'Dismiss');
    await page.waitFor(() => !document.querySelector('.toast'), 'the toast to go');
    await tabOrder(t, page, 'demo-explorer', [
      'Dashboards', 'Dashboard name', 'Date range', 'Done', 'Share', 'More actions', 'Description', 'Add saved report', 'New report',
      'Add text', 'Add layout', 'Add filter', 'Add switcher', 'Cross-filter charts', 'Auto-refresh', 'Time zone', 'Export layout', 'Import layout', 'Publish', 'History', 'Link name',
      ...(t.narrow ? [] : ['Move: Top products']),
      'Top products', 'Settings: Top products',
      ...(t.narrow ? [] : ['Resize: Top products', 'Move: Revenue by channel']),
      'Revenue by channel', 'Settings: Revenue by channel', 'Show table',
      ...(t.narrow ? [] : ['Resize: Revenue by channel']),
    ]);
    await fits(t, page);

    const settings = 'Settings: Revenue by channel';
    await page.click('.tile-settings', settings);
    await page.waitFor(() => document.querySelector('.side-panel'), 'the panel');
    t.equal([await page.text('.side-panel h2'), await page.active()], [settings, 'Close panel'], 'the panel\'s title and the active element');
    t.equal(await page.tabOrder({ from: 'here' }).then((n) => n.slice(0, 4)), ['Half', 'Move earlier', 'Move later', 'Remove'], 'the Tab order in the panel');
    await t.shot(page, 'edit-panel');
    await fits(t, page);
    await page.click('.side-panel button', 'Move earlier');
    await page.waitFor(() => document.querySelector('.tile-title').innerText === 'Revenue by channel', 'the tile to move');
    await page.settled();
    await page.focus('.side-panel .icon-button');
    await page.press('Escape');
    await page.waitFor(() => !document.querySelector('.side-panel'), 'the panel to close');
    t.equal(await page.active(), settings, 'the active element after Escape in the panel');

    await page.click('.toolbar button', 'Add text');
    await page.waitFor(() => document.querySelector('.canvas-text textarea'), 'the editable note');
    await page.fill('.canvas-text textarea', '## Weekly highlights');
    await page.press('Tab');
    await page.settled();
    if (t.narrow) {
      t.equal(await page.count('.canvas-handle'), 0, 'the narrow canvas has no drag handles');
    } else {
      const puts = () => page.requests.filter((request) => request.method === 'PUT').length;
      const before = puts();
      await page.focus('button[aria-label="Resize: Text"]');
      await page.press('Enter');
      await page.press('ArrowLeft');
      await page.press('Escape');
      await page.settled();
      t.equal(puts(), before, 'cancelling sends no layout change');
      await page.press('Enter');
      await page.press('ArrowLeft');
      await page.press('ArrowLeft');
      await page.press('Enter');
      await page.waitFor(() => document.querySelector('.canvas-text')?.closest('[data-widget]').style.gridColumnEnd === 'span 10', 'the saved width of the note');
      t.equal(puts(), before + 1, 'one save after two steps');
      t.equal(await page.active(), 'Resize: Text', 'focus after a resize');
      const { x, y, step } = await page.eval(() => {
        const handle = document.querySelector('button[aria-label="Move: Text"]');
        handle.scrollIntoView({ block: 'center' });
        const box = handle.getBoundingClientRect();
        return { x: box.left + box.width / 2, y: box.top + box.height / 2, step: (handle.closest('.canvas-grid').clientWidth + 16) / 12 };
      });
      const pointer = (type, left, buttons) => page.send('Input.dispatchMouseEvent', {
        type, x: left, y, button: 'left', buttons, clickCount: 1,
      });
      await pointer('mousePressed', x, 1);
      await pointer('mouseMoved', x + step, 1);
      await pointer('mouseReleased', x + step, 0);
      await page.waitFor(() => document.querySelector('.canvas-text')?.closest('[data-widget]').style.gridColumnStart === '2', 'the note moved one column');
      t.equal(puts(), before + 2, 'one additional save on pointer drop');
    }
    await page.choose('select[aria-label="Add layout"]', 'Tabs');
    await page.waitFor(() => document.querySelector('.canvas-tabs'), 'saved tabs');
    await page.click('.canvas-tabs button', 'Details');
    t.equal(await page.text('.canvas-tabs [aria-pressed="true"]'), 'Details', 'active tab');
    await page.click('.toolbar button', 'Add filter');
    await page.choose('.add-dashboard-filter select', 'sales.channel');
    await page.click('.add-dashboard-filter button', 'Save');
    await page.waitFor(() => document.querySelector('.canvas-filter input'), 'saved dimension control');
    await page.click('.toolbar input[type=checkbox]');
    await page.waitFor(() => document.querySelector('.toolbar input[type=checkbox]').checked, 'saved cross-filter setting');
    await page.choose('select[aria-label="Time zone"]', 'UTC');
    await page.waitFor(() => document.querySelector('select[aria-label="Time zone"]').value === 'UTC', 'saved dashboard time zone');
    await page.choose('select[aria-label="Auto-refresh"]', '1 minute');
    await page.waitFor(() => document.querySelector('select[aria-label="Auto-refresh"]').value === '60', 'saved refresh interval');
    await page.click('.page-actions button', 'Done');
    await page.waitFor(() => document.querySelector('.canvas-text')?.innerText.includes('Weekly highlights'), 'the saved note');
    t.equal(await page.count('.canvas-handle'), 0, 'the handles disappear after Done');
    await page.eval(() => {
      const source = [...document.querySelectorAll('.tile-title')].find(e => e.innerText === 'Revenue by channel');
      location.hash += '?x.' + source.closest('[data-widget]').dataset.widget + '=is~sales.channel~~Web';
    });
    await page.waitFor(() => document.querySelector('.dashboard-picks button')?.innerText.includes('sales.channel = Web'), 'a pick from the link');
    await page.click('.dashboard-picks button');
    await page.waitFor(() => !location.hash.includes('?') && !document.querySelector('.dashboard-picks'), 'removing the pick clears the address');
    // The single-column canvas can move the filter as the preceding charts reload.
    await page.settled();
    await page.fill('.canvas-filter input', 'Web,Store');
    t.equal(await page.eval(() => document.querySelector('.canvas-filter input').value), 'Web,Store', 'draft before Apply');
    await page.click('.canvas-filter button', 'Apply');
    await page.waitFor(() => document.querySelector('.dashboard-picks'), 'an active filter');
    const link = await page.eval(() => location.hash);
    t.ok(/\?f\.[A-Za-z0-9_-]+=equals~Web~Store$/.test(link), 'explicit filter values are in the fragment');
    await page.eval(() => { location.hash += '&f.unknown=equals~untrusted'; });
    await page.waitFor(() => document.querySelector('[data-view-notice]'), 'the invalid part of the link is reported');
    t.ok(!(await page.text('[data-view-notice]')).includes('untrusted'), 'no rejected values displayed');
    t.equal(await page.eval(() => location.hash), link, 'the valid part remains in the address');
    await page.click('.dashboard-picks button', 'Reset filters');
    await page.waitFor(() => !document.querySelector('.dashboard-picks'), 'filters reset');
    t.ok(await page.eval(() => !location.hash.includes('?')), 'reset removes view state');
    await page.eval(() => history.back());
    await page.waitFor(() => document.querySelectorAll('.canvas-filter .chip').length === 2, 'Back restores the filter values');
    await page.eval(() => history.forward());
    await page.waitFor(() => !document.querySelector('.dashboard-picks'), 'Forward removes the filter again');
    await page.click('.page-actions button', 'Edit');
    await page.waitFor(() => document.querySelector('.draft-bar'), 'dashboard edit mode');
    t.equal(await page.eval(() => document.querySelector('select[aria-label="Auto-refresh"]').value), '60', 'refresh interval in edit mode');
    await page.choose('select[aria-label="Auto-refresh"]', 'Off');
    await page.waitFor(() => document.querySelector('select[aria-label="Auto-refresh"]').value === '', 'refresh turned off');
    await page.click('.more-menu > button', 'More actions');
    await page.waitFor(() => document.activeElement?.getAttribute('role') === 'menuitem', 'focus on the first menu item');
    t.equal(await page.active(), 'Delete dashboard', 'the active element in the open menu');
    await touchMenuItem(t, page, '.more-menu', ['Delete dashboard'], 'Delete dashboard');
    await page.waitFor((s) => document.querySelector(s), 'the dialog', { args: [DIALOG] });
    t.equal([await page.text(`${DIALOG} .dialog-body`), await page.active()], [`Delete “${name}”? Saved reports are kept.`, 'Cancel'], 'the question and the active element');
    await page.click(`${DIALOG} button`, 'Delete dashboard');
    await page.waitFor(() => window.location.hash === '#/dashboards' && document.querySelector('h1')?.innerText === 'Dashboards', 'the list after the delete');
    await page.settled();
    t.ok(!(await page.texts('.link-card strong')).includes(name), 'the deleted dashboard is still in the list');
  });
}
