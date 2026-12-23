import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { extname } from 'node:path';
import assert from 'node:assert/strict';
import { assertAccessible } from '../accessibility.mjs';
import { demoJourney } from './journey.mjs';
import { visual } from './visual.mjs';
import { checkContrast } from './contrast.mjs';
import { Browser } from '../driver.mjs';
import { cubes, dashboard, result } from './fixture.mjs';

const loads = [];
const read = [];
const me = { username: 'demo-viewer', displayName: 'Demo Viewer', role: 'viewer', sub: 'test',
  permissions: ['content.read', 'cube.meta', 'cube.query'], groups: [] };
const api = new Map([
  ['/api/inbox/unread', { count: 0, viewAs: false }], ['/api/inbox', { items: [], viewAs: false }],
  ['/api/folders', []], ['/api/me', me], ['/api/dashboards', [dashboard]], ['/api/dashboards/1', dashboard],
  ['/api/dashboards/1/presets', []], ['/api/reports', dashboard.items.map(t => t.report)],
  ['/cubejs-api/v1/meta', { cubes }],
]);

for (const { report } of dashboard.items) api.set('/api/reports/' + report.id, report);
const server = createServer((req, res) => {
  const url = new URL(req.url, 'http://localhost');
  const path = url.pathname;
  if (path === '/api/inbox/read' && req.method === 'POST') {
    let data = '';
    req.on('data', chunk => { data += chunk; });
    return req.on('end', () => {
      read.push(JSON.parse(data));
      api.get('/api/inbox/unread').count = 0;
      res.writeHead(204).end();
    });
  }
  if (path === '/favicon.ico') return res.writeHead(204).end();
  if (api.has(path) || path === '/cubejs-api/v1/load') {
    let body = api.get(path);
    if (!body) {
      const query = JSON.parse(url.searchParams.get('query'));
      loads.push(query);
      body = result(query);
    }
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify(body));
  }
  const file = path === '/' ? '/index.html' : path;
  if (/^\/(assets\/)?[\w.-]+\.(html|js|css|ico|svg|woff2)$/.test(file)) {
    const types = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.svg': 'image/svg+xml' };
    res.writeHead(200, { 'Content-Type': types[extname(file)] || 'application/octet-stream' });
    return res.end(readFileSync('/client' + file));
  }
  throw new Error('Unexpected request to ' + path);
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const browser = new Browser({ base: 'http://127.0.0.1:' + server.address().port, home: '/tmp/ui' });
let page;
try {
  console.log(await browser.start());
  page = await browser.newPage({ theme: 'light', width: 'desktop' });
  const heading = name => ['heading', name];
  for (const [theme, width] of [['light', 'desktop'], ['dark', 'narrow']]) {
    await page.setWidth(width);
    await page.setTheme(theme);
    await page.goto('#/dashboards/1');
    await checkContrast(page, 'Dashboard');
    await assertAccessible(page, [heading('Sales overview'), ['combobox', 'Date range'], ['button', 'Present'],
      ['checkbox', 'Highlight matches'], ['link', 'Top products']]);
    assert.deepEqual(await page.texts('.tile-title'), dashboard.items.map(t => t.report.name));
    assert.equal(await page.count('.tile .error-state, .tile .empty-state, .tile .no-access'), 0);
    assert.equal(await page.eval(() => [...document.querySelectorAll('.tile [role="img"]')].filter(el => el.querySelector('svg path')).length), 5);
    if (width === 'desktop') await visual(page);
    const before = loads.length;
    await demoJourney(page);
    const selected = loads.slice(before).filter(q => q.filters?.some(f => f.member === 'sales.product' && f.values[0] === 'Travel case'));
    assert.ok(selected.some(q => q.dimensions?.includes('sales.category') && q.timeDimensions?.[0].dateRange === 'last 90 days'));
    assert.ok(selected.some(q => q.dimensions?.includes('sales.order_id') &&
      q.filters.some(f => f.member === 'sales.revenue' && f.operator === 'measureFilter')));
    for (const [route, title] of [['home', 'Home'], ['dashboards', 'Dashboards'], ['reports', 'Saved reports'], ['reports/7', 'Top products']]) {
      if (width === 'desktop' && !route.includes('/')) {
        await page.focus('.rail a[href="#/' + route + '"]');
        await page.press('Enter');
        await page.waitFor(() => document.activeElement.matches('main'), 'focus moves to main');
        await page.settled();
      } else {
        await page.goto('#/' + route);
      }
      await assertAccessible(page, [heading(title)]);
      assert.ok(!await page.eval(() => document.body.innerText.includes('Invalid Date')), 'valid timestamps');
      await checkContrast(page, title);
      assert.ok((await page.tabOrder()).length > 0);
    }
    const shared = { id: 2, kind: 'shared', count: 1, updatedAt: '2025-01-01T12:00:00Z', readAt: null };
    api.get('/api/inbox').items = [
      { ...shared, object: { kind: 'dashboard', name: dashboard.name, id: 1 } },
      { ...shared, id: 1, object: null },
    ];
    api.get('/api/inbox/unread').count = 2;
    await page.goto('#/inbox');
    await assertAccessible(page, [heading('Inbox'), ['button', 'Mark all as read'], ['link', 'Inbox, 2 unread items']]);
    await checkContrast(page, 'Inbox');
    assert.deepEqual(await page.eval(() => [...document.querySelectorAll('main .list a')].map(a => a.hash)), ['#/dashboards/1']);
    await page.click('main button', 'Mark all as read');
    await page.waitFor(() => !document.querySelector('.inbox-count'), 'inbox count cleared');
    assert.deepEqual(read.at(-1), { through: 2 });
    me.permissions.push('content.write');
    me.role = 'explorer';
    await page.goto('#/explore');
    await assertAccessible(page, [['tab', 'Style']]);
    await checkContrast(page, 'Explore');
    assert.ok((await page.tabOrder()).includes('Fields'));
    await page.focus('.explore-design [role=tab][aria-selected=true]');
    await page.press('ArrowRight');
    assert.equal(await page.active(), 'Style');
    me.permissions.pop();
    me.role = 'viewer';
    console.log(theme, width, 'passed');
  }
  assert.deepEqual(page.problems, []);
} catch (e) {
  if (page) console.error(page.problems);
  throw e;
} finally {
  await browser.stop();
  server.close();
}
