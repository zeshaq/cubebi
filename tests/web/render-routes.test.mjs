// routeFor (renderer/routes.mjs): the renderer's allow-list. Node's built-in test runner, no dependency:
// node --test 'tests/web/*.test.mjs'

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ticketSocket } from '../../renderer/job.mjs';
import { routeFor } from '../../renderer/routes.mjs';

const renderJob = { kind: 'dashboard', id: 9, format: 'pdf', ticket: 'ab'.repeat(32) };

test('interactive jobs always read from the platform and enabled worker dashboards only from the worker', () => {
  for (const flag of [undefined, 'false', 'true']) {
    for (const job of [renderJob, { ...renderJob, kind: 'report' }, { ...renderJob, tile: 3, search: 'x=1' }])
      assert.equal(ticketSocket(job, flag), '/run/cubebi-tickets/read.sock');
  }
  for (const format of ['pdf', 'png']) {
    const job = { ...renderJob, format, caller: 'worker', search: 'x=1' };
    assert.equal(ticketSocket(job, 'true'), '/run/cubebi-job-tickets/read.sock');
    for (const flag of [undefined, 'false', '1', 'TRUE', true]) assert.throws(() => ticketSocket(job, flag));
    for (const extra of [{ kind: 'report' }, { tile: 1 }, { tile: null }])
      assert.throws(() => ticketSocket({ ...job, ...extra }, 'true'));
  }
});

test('render jobs reject caller overrides, extra fields and malformed input', () => {
  for (const caller of ['platform', 'Worker', '', null, false, ['worker']])
    assert.throws(() => ticketSocket({ ...renderJob, caller }, 'true'));
  for (const invalid of [null, [], 1, 'dashboard', {}]) assert.throws(() => ticketSocket(invalid, 'true'));
  for (const job of [renderJob, { ...renderJob, caller: 'worker' }]) {
    for (const extra of [
      { recipient: 'someone' },
      { socketPath: '/tmp/read.sock' },
      { socket: '/run/cubebi-tickets/read.sock' },
      { path: '/api/me' },
      { other: true },
      { format: 'csv' },
      { kind: 'tile' },
      { ticket: [renderJob.ticket] },
      { ticket: 'a'.repeat(63) },
      { ticket: 'g'.repeat(64) },
      { id: 0 },
      { id: '9' },
      { id: 1.5 },
      { id: Number.MAX_SAFE_INTEGER + 1 },
      { tile: -1 },
      { search: '#' },
      { search: 'a b' },
      { search: {} },
    ])
      assert.throws(() => ticketSocket({ ...job, ...extra }, 'true'), /Invalid render job/);
  }
});

const BASE = 'https://render.invalid';
const ok = (url, method = 'GET', kind, id) =>
  assert.equal(
    routeFor(url, method, kind, id),
    url.startsWith(`${BASE}/assets/`) || url === BASE || url === `${BASE}/` || url === `${BASE}/theme-init.js`
      ? 'asset'
      : 'api',
    url,
  );
const blocked = (url, method = 'GET', kind, id) =>
  assert.equal(routeFor(url, method, kind, id), null, `${method} ${url}`);

test('the index and Vite assets are served as assets', () => {
  for (const path of [
    '/',
    '/theme-init.js',
    '/assets/index-Ab12_cd.js',
    '/assets/index-Ab12.css',
    '/assets/logo.svg',
    '/assets/font.woff2',
    '/assets/chart-1.map',
  ])
    ok(`${BASE}${path}`);
  ok(BASE);
});

test('only the bound dashboard or report, and /api/me, are API calls', () => {
  ok(`${BASE}/api/me`);
  ok(`${BASE}/api/dashboards/42`, 'GET', 'dashboard', 42);
  ok(`${BASE}/api/dashboards/42`, 'GET', 'dashboard', '42');
  ok(`${BASE}/api/reports/7`, 'GET', 'report', 7);
  ok(`${BASE}/api/reports/9007199254740991`, 'GET', 'report', '9007199254740991');
});

test('exact meta, and load, cubesql and sql-filters, allow a query string', () => {
  ok(`${BASE}/cubejs-api/v1/meta`);
  for (const path of ['/cubejs-api/v1/load', '/cubejs-api/v1/cubesql', '/cubejs-api/v1/sql-filters']) {
    ok(`${BASE}${path}`);
    ok(`${BASE}${path}?query=%7B%7D`);
    ok(`${BASE}${path}`, 'POST');
    ok(`${BASE}${path}?query=%7B%7D`, 'POST');
  }
});

test('other origins, schemes and spellings are refused', () => {
  for (const url of [
    'http://render.invalid/',
    'https://render.invalid:8443/',
    'https://evil.invalid/',
    'https://render.invalid.evil.com/',
    'https://user:pass@render.invalid/',
    '//render.invalid/',
    '/api/me',
    'file:///etc/passwd',
    'javascript:alert(1)',
    '',
    `${BASE}/api/me#x`,
    `${BASE}//api/me`,
    `${BASE}/%2e%2e/api/me`,
    `${BASE}/assets/%2e%2e/api/me`,
  ])
    blocked(url);
  for (const url of [null, undefined, 123, true, {}, new URL(`${BASE}/`)])
    assert.equal(routeFor(url, 'GET'), null, String(url));
});

test('asset paths outside the index and /assets/ are refused, as are non-GET methods', () => {
  for (const path of [
    '/print.html',
    '/src/main.jsx',
    '/favicon.ico',
    '/assets/x',
    '/assets/sub/x.js',
    '/assets/.hidden.js',
    '/assets/x.JS',
    '/assets/x.js/',
    '/assets/../api/me',
    '/index.html/',
    '/API/me',
  ])
    blocked(`${BASE}${path}`);
  blocked(`${BASE}/`, 'POST');
  blocked(`${BASE}/`, 'HEAD');
  blocked(`${BASE}/assets/x.js`, 'POST');
  blocked(`${BASE}/`, 'get');
  blocked(`${BASE}/index.html?x=1`);
  blocked(`${BASE}/assets/x.js?v=1`);
});

test('API writes, lists, sub-paths, mismatched kinds and ids are refused', () => {
  blocked(`${BASE}/api/me`, 'POST');
  blocked(`${BASE}/api/me?x=1`);
  for (const path of [
    '/api/reports',
    '/api/dashboards',
    '/api/dashboards/42/',
    '/api/dashboards/42/items',
    '/api/reports/7/grants',
    '/api/health',
  ])
    blocked(`${BASE}${path}`, 'GET', 'dashboard', 42);
  blocked(`${BASE}/api/dashboards/42`, 'GET', 'report', 42);
  blocked(`${BASE}/api/reports/42`, 'GET', 'dashboard', 42);
  blocked(`${BASE}/api/dashboards/43`, 'GET', 'dashboard', 42);
  blocked(`${BASE}/api/dashboards/42?x=1`, 'GET', 'dashboard', 42);
  for (const method of ['POST', 'PUT', 'PATCH', 'DELETE'])
    blocked(`${BASE}/api/dashboards/42`, method, 'dashboard', 42);
  for (const id of [undefined, null, 0, -1, 1.5, NaN, '0', '042', '42 ', '9007199254740993', {}, [42]])
    blocked(`${BASE}/api/dashboards/42`, 'GET', 'dashboard', id);
  blocked(`${BASE}/api/dashboards/42`, 'GET', undefined, 42);
  blocked(`${BASE}/api/dashboards/42`, 'GET', 'dashboards', 42);
});

test('other Cube paths and methods are refused', () => {
  blocked(`${BASE}/cubejs-api/v1/meta`, 'POST');
  blocked(`${BASE}/cubejs-api/v1/meta?extended`);
  blocked(`${BASE}/cubejs-api/v1/meta?`);
  for (const path of [
    '/cubejs-api/v1/sql',
    '/cubejs-api/v1/dry-run',
    '/cubejs-api/v1/running-query/x',
    '/cubejs-api/v1/load/',
    '/cubejs-api/v1/load/extra',
    '/cubejs-api/v1/meta/',
  ])
    blocked(`${BASE}${path}`);
  for (const method of ['PUT', 'PATCH', 'DELETE', 'get']) {
    blocked(`${BASE}/cubejs-api/v1/load`, method);
    blocked(`${BASE}/cubejs-api/v1/sql-filters`, method);
  }
  assert.equal(routeFor(`${BASE}/cubejs-api/v1/load`, null), null);
});
