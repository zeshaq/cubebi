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
