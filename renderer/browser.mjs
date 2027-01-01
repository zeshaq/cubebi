import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { chromium } from 'playwright-core';
import { routeFor } from './routes.mjs';
import { capture } from './capture.mjs';
import { ticketSocket } from './job.mjs';

process.stdin.setEncoding('utf8');
let raw = '';
for await (const chunk of process.stdin) raw += chunk;
const job = JSON.parse(raw);
const socketPath = ticketSocket(job, process.env.CUBEBI_DELIVERY_FILES);
const { kind, id, format, ticket, tile, tiles, search } = job;
const origin = 'https://render.invalid';

function read(request, path) {
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        socketPath,
        method: 'POST',
        path: '/read',
        headers: { 'Content-Type': 'application/json', 'X-Cubebi-Render': ticket },
      },
      (res) => {
        const data = [];
        res.on('data', (chunk) => data.push(chunk));
        res.on('error', reject);
        res.on('end', () =>
          resolve({ status: res.statusCode, body: Buffer.concat(data), contentType: 'application/json' }),
        );
      },
    );
    req.on('error', reject);
    req.end(JSON.stringify({ path, method: request.method(), body: request.postData() }));
  });
}

const browser = await chromium.launch({
  args: ['--disable-background-networking', '--disable-dev-shm-usage', '--disable-extensions'],
});
try {
  const context = await browser.newContext({
    serviceWorkers: 'block',
    acceptDownloads: false,
    viewport: { width: 1120, height: 900 },
    reducedMotion: 'reduce',
    colorScheme: 'light',
  });
  const page = await context.newPage();
  let blocked = false;
  const csp =
    "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; font-src 'self'; img-src 'self' data:; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";
  await context.routeWebSocket('**/*', (ws) => {
    blocked = true;
    void ws.close();
  });
  context.on('page', () => {
    blocked = true;
  });
  page.on('pageerror', () => {
    blocked = true;
  });
  page.on('download', () => {
    blocked = true;
  });
  await context.route('**/*', async (route) => {
    try {
      const request = route.request();
      const u = new URL(request.url());
      const path = u.pathname;
      const action = routeFor(request.url(), request.method(), kind, id);
      if (action === 'api') {
        const reply = await read(request, path + u.search);
        if (reply.status >= 400) blocked = true;
        return await route.fulfill(reply);
      }
      if (action !== 'asset' || !/^\/(?:theme-init\.js|assets\/[\w.-]+)?$/.test(path)) throw Error();
      const file = path === '/' ? '/index.html' : path;
      const contentType = {
        html: 'text/html', js: 'application/javascript', mjs: 'application/javascript', css: 'text/css',
        svg: 'image/svg+xml', png: 'image/png', webp: 'image/webp', woff: 'font/woff', woff2: 'font/woff2',
      }[file.split('.').pop()] || 'application/octet-stream';
      await route.fulfill({
        body: await readFile('./static' + file),
        contentType,
        headers: { 'Content-Security-Policy': csp },
      });
    } catch {
      blocked = true;
      await route.abort().catch(() => {});
    }
  });
  await page.emulateMedia({ media: 'print' });
  await page.goto(origin + '/#/print/' + kind + 's/' + id + (search ? '?' + search : ''));
  await page.locator('.paper h1').waitFor({ timeout: 18000 });
  await page.waitForLoadState('networkidle');
  const file = await capture(page, format, tile ? '[data-widget="tile-' + tile + '"]' : '.paper', tiles);
  if (blocked) throw Error();
  process.stdout.write(file);
} finally {
  await browser.close();
}
