import assert from 'node:assert/strict';
import { dashboard } from './fixture.mjs';

const metaPath = '/cubejs-api/v1/meta';
const loadPath = '/cubejs-api/v1/load';
const errors = {
  400: 'Error: No pre-aggregation partitions were built yet',
  403: 'Access refused',
  429: 'Too many requests',
  502: 'Gateway unavailable',
};

// Follow one tile by query. Sibling tiles always get the usual fixture response.
function replies(page, path, failures) {
  const seen = [];
  for (const status of failures) page.allowStatus(path, status);
  return {
    serve(res) {
      const status = failures[seen.length] ?? 200;
      seen.push({ status, at: performance.now() });
      if (status === 200) return false;
      if (status === 429) res.setHeader('Retry-After', '1');
      res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify({ error: errors[status] }));
      return true;
    },
    verify() {
      const expected = failures.at(-1) === 403 ? failures : [...failures, 200];
      assert.deepEqual(seen.map(x => x.status), expected, path);
      for (let i = 1; i < seen.length; i++) {
        // Allow for timer precision and the local HTTP round trip.
        if (seen[i - 1].status === 429) assert.ok(seen[i].at - seen[i - 1].at >= 980, 'Retry-After respected');
      }
    },
  };
}

export async function startupChecks(page, loads, intercept) {
  for (const [label, metadata, tile] of [
    ['limited before restart', [429, 502], [400, 429, 502]],
    ['restart before limit', [502, 429], [429, 400, 429]],
    ['refused after limit', [], [429, 403]],
  ]) {
    const meta = replies(page, metaPath, metadata);
    const load = replies(page, loadPath, tile);
    let first;
    intercept((url, res) => {
      if (url.pathname === metaPath) return meta.serve(res);
      if (url.pathname !== loadPath) return false;
      const query = url.searchParams.get('query');
      first ??= query;
      return query === first && load.serve(res);
    });

    const before = loads.length;
    const refused = tile.at(-1) === 403;
    const expected = dashboard.items.length - Number(refused);
    await page.navigate('#/dashboards/1');
    await page.waitFor((total, complete) => {
      const tiles = [...document.querySelectorAll('.tile')];
      const ready = tiles.filter(t => t.querySelector('.tile-fresh') && t.querySelector('table,svg')
        && !t.querySelector('.error-state,.empty-state,.no-access'));
      return tiles.length === total && ready.length === complete;
    }, label, { limit: 41000, args: [dashboard.items.length, expected] });
    if (refused) {
      await page.waitFor(() => document.querySelectorAll('.tile :is(.error-state,.no-access)').length === 1,
        'one refused tile');
    }
    assert.equal(loads.length - before, expected);
    assert.equal(await page.count('.tile .empty-state'), 0);
    assert.deepEqual(await page.texts('.tile-title'), dashboard.items.map(t => t.report.name));
    meta.verify();
    load.verify();
    assert.deepEqual(page.problems, []);
    console.log(label, 'dashboard startup checks passed');
  }
}

// A user can leave an error page during a manual retry. The scheduled retry
// must belong to that page, even if the next page is another dashboard.
export async function navigationChecks(page, intercept, me) {
  const list = '/api/dashboards';
  const detail = list + '/1';
  const requests = new Map([[list, 0], [detail, 0]]);
  intercept((url, res) => {
    if (!requests.has(url.pathname)) return false;
    const n = requests.get(url.pathname) + 1;
    requests.set(url.pathname, n);
    if (n > 2) return false;
    const status = n === 1 ? 503 : 429;
    if (status === 429) res.setHeader('Retry-After', '1');
    res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify({ error: 'Please try later' }));
    return true;
  });
  for (const path of requests.keys()) {
    page.allowStatus(path, 503);
    page.allowStatus(path, 429);
  }
  await page.goto('#/dashboards');
  for (const [path, next] of [[list, '#/dashboards/1'], [detail, '#/inbox']]) {
    await page.waitFor(() => document.querySelector('.error-state button'), 'manual retry available');
    await page.click('.error-state button', 'Try again');
    const seen = () => page.requests.some(r => r.path === path && r.status === 429);
    for (let i = 0; !seen() && i < 120; i++) await new Promise(done => setTimeout(done, 25));
    assert.ok(seen(), path + ' manual retry received a traffic limit');
    await page.follow(next);
  }
  // One second plus the maximum five-second spread on a busy tab.
  await new Promise(done => setTimeout(done, 6200));
  assert.deepEqual([...requests.values()], [2, 2]);
  console.log('dashboard list and detail retry cancellation passed');

  const reports = '/api/reports';
  const editable = { ...dashboard, access: 'edit', items: [], item_count: 0, layout: null, revision: 1, published_version: 1 };
  let reads = 0;
  intercept((url, res) => {
    if (url.pathname === reports) {
      reads++;
      if (reads !== 2) return false;
      res.writeHead(429, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'Retry-After': '1' });
      res.end(JSON.stringify({ error: errors[429] }));
      return true;
    }
    if (![detail, detail + '/draft'].includes(url.pathname)) return false;
    res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify(editable));
    return true;
  });
  me.permissions.push('content.write');
  try {
    page.allowStatus(reports, 429);
    await page.goto('#/dashboards/1');
    assert.equal(reads, 0);
    await page.click('.page-actions button', 'Edit');
    await page.waitFor(() => document.querySelector('.toolbar select option:nth-child(2)'), 'report picker initially ready');
    await page.click('.page-actions button', 'Done');
    await page.waitFor(() => !document.querySelector('.toolbar select'), 'report picker closed');
    await page.click('.page-actions button', 'Edit');
    await page.waitFor(() => document.querySelector('.toolbar .error-state button'), 'failed picker offers a retry');
    assert.equal(await page.count('.toolbar select option:nth-child(2)'), 0);
    await page.click('.toolbar .error-state button', 'Try again');
    await page.waitFor(() => document.querySelector('.toolbar select option:nth-child(2)'), 'second edit recovered');
    assert.equal(reads, 3);
    assert.equal(await page.count('.toolbar .error-state'), 0);
    assert.deepEqual(page.problems, []);
    console.log('dashboard saved report picker retry passed');
  } finally {
    me.permissions.pop();
    intercept(undefined);
  }
}
