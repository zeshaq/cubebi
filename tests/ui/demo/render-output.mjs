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
const bridge = createServer(async (req, res) => {
  assert.equal(req.headers['x-cubebi-render'], ticket);
  assert.equal(req.url, '/read');
  let payload = '';
  for await (const chunk of req) payload += chunk;
  const { path } = JSON.parse(payload);
  const url = new URL(path, 'https://render.invalid');
  const answer = data => res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(data));
  if (path === '/api/me') return answer(me);
  if (path === '/api/dashboards/3') return answer(tabbed);
  if (path === '/cubejs-api/v1/meta') return answer({ cubes });
  assert.equal(url.pathname, '/cubejs-api/v1/load');
  const query = JSON.parse(url.searchParams.get('query'));
  loads.push(query.dimensions);
  answer(result(query, printCategories));
});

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
