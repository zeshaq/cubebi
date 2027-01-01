// Exercise the actual renderer, offline. Run in a freshly built renderer image,
// with a private tmpfs at /run/cubebi-tickets and synthetic answers only.
// docker run --rm --network none --read-only --cap-drop ALL --security-opt no-new-privileges \
//   --tmpfs /tmp:rw,nosuid,nodev,mode=1777 --tmpfs /run/cubebi-tickets:rw,uid=1000,gid=1000,mode=0700 \
//   -v "$PWD/tests/ui:/ui:ro" -v "$PWD/scripts/seed-demo.sh:/seed-demo.sh:ro" IMAGE node /ui/demo/render-output.mjs
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import assert from 'node:assert/strict';
import { tabbed, result, cubes, printCategories } from './fixture.mjs';

const me = {
  username: 'demo', displayName: 'Demo', role: 'explorer', sub: 'demo', groups: [],
  permissions: ['content.read', 'content.write', 'content.download', 'cube.meta', 'cube.query'],
};
const loads = [];
const ticket = 'a'.repeat(64);
function bridgeFor(worker) {
  return createServer(async (req, res) => {
    assert.equal(req.headers['x-cubebi-render'], ticket);
    assert.equal(req.url, '/read');
    let payload = '';
    for await (const chunk of req) payload += chunk;
    const { path } = JSON.parse(payload);
    const url = new URL(path, 'https://render.invalid');
    const answer = data => res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(data));
    if (path === '/api/me') return answer(worker ? { ...me, sub: undefined, scheduledCsv: true } : me);
    if (path === '/api/dashboards/3') return answer(tabbed);
    if (path === '/cubejs-api/v1/meta') return answer({ cubes });
    assert.equal(url.pathname, '/cubejs-api/v1/load');
    const query = JSON.parse(url.searchParams.get('query'));
    loads.push(query.dimensions);
    answer(result(query, worker ? [...printCategories, '=1+2'] : printCategories));
  });
}

const bridge = bridgeFor(false);
bridge.listen('/run/cubebi-tickets/read.sock');
await once(bridge, 'listening');
try {
  for (const format of ['png', 'pdf']) {
    for (const tile of [undefined, 3]) {
      loads.length = 0;
      const child = spawn(process.execPath, ['browser.mjs'], { stdio: ['pipe', 'pipe', 'inherit'], timeout: 45000 });
      const file = [];
      child.stdout.on('data', chunk => file.push(chunk));
      child.stdin.end(JSON.stringify({ kind: 'dashboard', id: 3, ticket, format, tile, search: 't.breakdown=category' }));
      const [code] = await once(child, 'close');
      assert.equal(code, 0);
      assert.deepEqual(loads, [['sales.category']], 'only the selected tab was queried');
      const bytes = Buffer.concat(file);
      assert.ok(bytes.length > 1000);
      assert.equal(bytes.toString('hex', 0, 4), format === 'png' ? '89504e47' : '25504446');
      console.log(format, tile ? 'tile' : 'dashboard', 'passed');
    }
  }
} finally {
  bridge.close();
}

if (process.env.CUBEBI_DELIVERY_FILES === 'true') {
  const worker = bridgeFor(true);
  worker.listen('/run/cubebi-job-tickets/read.sock');
  await once(worker, 'listening');
  try {
    for (const approved of [3, 2]) {
      loads.length = 0;
      const child = spawn(process.execPath, ['browser.mjs'], { stdio: ['pipe', 'pipe', 'ignore'], timeout: 45000 });
      const file = [];
      child.stdout.on('data', chunk => file.push(chunk));
      child.stdin.end(JSON.stringify({ kind: 'dashboard', id: 3, caller: 'worker', ticket, format: 'csv',
        tiles: [approved], search: 't.breakdown=category' }));
      const [code] = await once(child, 'close');
      assert.deepEqual(loads, [['sales.category']], 'a hidden tab must never be queried for CSV');
      if (approved === 2) {
        assert.notEqual(code, 0);
        assert.equal(file.length, 0);
        continue;
      }
      assert.equal(code, 0);
      const files = JSON.parse(Buffer.concat(file).toString('utf8'));
      assert.deepEqual(files.map(f => f.itemId), [3]);
      assert.ok(files[0].csv.includes('"\'=1+2"'), 'the sheet must treat formula-like text as data');
      assert.ok(files[0].csv.includes('"Apparel"'));
    }
    console.log('CSV selected tab, spreadsheet guard and mismatched approval passed');
  } finally {
    worker.close();
  }
}
