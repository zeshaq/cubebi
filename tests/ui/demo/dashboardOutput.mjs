import assert from 'node:assert/strict';
import { tabbed, printCategories } from './fixture.mjs';

// Run once alongside the offline journey. Only the download transfer is simulated.
export async function dashboardOutput(page, api) {
  const me = api.get('/api/me');
  api.set('/api/me', { ...me, downloads: true, permissions: [...me.permissions, 'content.download'] });
  api.set('/api/dashboards/3', tabbed);
  await page.goto('#/dashboards/3');
  await page.click('.canvas-tabs button', 'Category');
  await page.settled();
  const search = 't.breakdown=category';
  assert.equal(await page.hash(), '#/dashboards/3?' + search);
  assert.deepEqual(await page.texts('.tile-title'), ['Revenue by category']);

  await page.eval(() => {
    const fetch = window.fetch;
    const timeout = window.setTimeout;
    window.saves = 0;
    HTMLAnchorElement.prototype.click = () => { window.saves++; };
    // Manually fire the timeout after each transfer has reached the desired stage.
    window.setTimeout = (fn, ms, ...args) => {
      if (ms === 75000) window.abortDownload = fn;
      return timeout(fn, ms, ...args);
    };
    window.attempts = [];
    window.fetch = async (url, init) => {
      if (!String(url).endsWith('/download')) return fetch(url, init);
      const { signal } = init;
      window.attempts.push(JSON.parse(init.body));
      window.lastSignal = signal;
      if (window.attempts.length === 1) {
        return new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason)));
      }
      if (window.attempts.length === 2) {
        return new Response(new ReadableStream({
          start(stream) { signal.addEventListener('abort', () => stream.error(signal.reason)); },
        }));
      }
      return new Promise(resolve => { window.finishLate = () => resolve(new Response('late file')); });
    };
  });
  for (const [selector, format] of [['.page-actions', 'PDF'], ['.tile', 'PNG']]) {
    await page.click(selector + ' button', format);
    await page.waitFor(() => window.lastSignal && !window.lastSignal.aborted, 'download received abort signal', { limit: 3000 });
    await page.eval(() => window.abortDownload());
    await page.waitFor(s => window.lastSignal.aborted && document.querySelector(s + ' [role=alert]') &&
      document.querySelector(s + ' [aria-label^="Download"] button:enabled'), 'timeout permits retry', { args: [selector], limit: 3000 });
  }
  assert.deepEqual(await page.eval(() => window.attempts), [{ format: 'pdf', search }, { format: 'png', tile: 3, search }]);

  await page.click('.page-actions button', 'PNG');
  await page.waitFor(() => !!window.finishLate, 'pending download');
  const start = page.requests.length;
  await page.click('a', 'Print view');
  await page.settled();
  assert.equal(await page.eval(() => window.lastSignal.aborted), true);
  await page.eval(() => window.finishLate());
  await page.settled();
  assert.equal(await page.eval(() => window.saves), 0);
  assert.equal(await page.hash(), '#/print/dashboards/3?' + search);
  assert.deepEqual(await page.texts('.paper .tile-title'), ['Revenue by category']);
  assert.equal(await page.eval(() => document.querySelector('.paper .canvas-group h3').textContent), 'Category');
  assert.ok(!page.requests.slice(start).some(r => r.path === '/api/chat/status'));
  await page.send('Emulation.setEmulatedMedia', { media: 'print' });
  try {
    await page.settled();
    const { right, labels } = await page.eval(() => {
      const chart = document.querySelector('.paper .chart-drawing svg');
      return { right: chart.getBoundingClientRect().right,
        labels: [...chart.querySelectorAll('text')].map(t => t.textContent) };
    });
    // Chrome paginates after ECharts draws. Leave both 12 mm margins on landscape A4.
    assert.ok(right <= (297 - 24) * 96 / 25.4 + 1, 'chart exceeds the printable width');
    for (const name of printCategories) assert.ok(labels.includes(name), 'missing printed category ' + name);
  } finally {
    await page.send('Emulation.setEmulatedMedia', { media: 'screen' });
  }
  await page.click('a', 'Back to dashboard');
  await page.settled();
  assert.deepEqual(await page.texts('.tile-title'), ['Revenue by category']);
  assert.ok(page.requests.slice(start).some(r => r.path === '/api/chat/status'));
  api.set('/api/me', me);
  api.delete('/api/dashboards/3');
}
