// The standalone queue scenario supplies a real PostgreSQL notice and a loopback
// copy of the platform routes. Only the file producer and dashboard JSON are fixtures.
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

export function downloadFixture({ app, pool, issuer, downloads, fetchLocal }) {
  const folder = mkdtempSync(join(tmpdir(), 'inbox-files-'));
  const socket = join(folder, 'render.sock');
  const calls = [];
  let beforeReturn, previousTicket;
  let bridge;
  const fixture = createServer(async (req, res) => {
    try {
      let body = '';
      for await (const chunk of req) body += chunk;
      const job = JSON.parse(body);
      assert.equal(req.url, '/render');
      assert.equal(job.kind, 'dashboard');
      assert.deepEqual(Object.keys(job).sort(), ['format', 'id', 'kind', 'search', 'ticket']);
      assert.match(job.ticket, /^[a-f0-9]{64}$/);
      const path = '/api/dashboards/' + job.id;
      // The previous request must not grant access to a new render.
      if (previousTicket) assert.equal((await read(previousTicket, path)).status, 403);
      previousTicket = job.ticket;
      const dashboard = await read(job.ticket, path);
      assert.equal(dashboard.status, 200);
      assert.deepEqual(await dashboard.json(), { id: job.id, name: 'Regional sales' });
      assert.equal((await read(job.ticket, '/api/inbox')).status, 403);
      calls.push({ format: job.format, search: job.search });
      await beforeReturn?.();
      const png = job.format === 'png';
      res.writeHead(200, { 'content-type': png ? 'image/png' : 'application/pdf' });
      res.end(png ? Buffer.from('89504e470d0a1a0a', 'hex') : '%PDF-fixture');
    } catch {
      console.error('Unexpected renderer fixture request.');
      process.exitCode = 1;
      res.writeHead(500).end();
    }
  });
  function read(ticket, path) {
    return fetchLocal('http://127.0.0.1:' + bridge.address().port + '/read', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'X-Cubebi-Render': ticket },
      body: JSON.stringify({ path, method: 'GET' }),
    });
  }
  app.use(downloads.checkRender);
  app.get('/api/dashboards/:id', (req, res) => {
    if (!req.get('X-Cubebi-Render') || req.headers.cookie !== 'fixture=local') return res.sendStatus(403);
    res.json({ id: Number(req.params.id), name: 'Regional sales' });
  });
  downloads.registerDownloads(app, pool, () => {}, issuer, socket);
  return {
    async verify({ server, dashboard, noticeId, view, revoke, grant }) {
      const port = server.address().port;
      const origin = 'http://127.0.0.1:' + port;
      const route = '/api/dashboards/' + dashboard.id + '/download';
      const input = { format: 'pdf', noticeId };
      const post = (data, headers = {}, path = route) =>
        fetchLocal(origin + path, {
          method: 'POST',
          headers: { 'content-type': 'application/json', cookie: 'fixture=local', ...headers },
          body: JSON.stringify(data),
        });
      const refuse = async (status, data, headers, path) => {
        const response = await post(data, headers, path);
        assert.equal(response.status, status);
        assert.equal(response.headers.has('content-disposition'), false);
        assert.ok(!(await response.text()).includes(view));
      };
      const count = async () =>
        Number(
          (
            await pool.query("SELECT count(*) FROM audit_log WHERE action='dashboard.download' AND object_id=$1", [
              String(dashboard.id),
            ])
          ).rows[0].count,
        );
      const earlier = await count();
      const previous = globalThis.fetch;
      const enabled = process.env.CUBEBI_RENDERER;
      process.env.CUBEBI_RENDERER = '1';
      globalThis.fetch = async (url, init) => {
        assert.equal(url, origin + '/api/dashboards/' + dashboard.id);
        return fetchLocal(url, init);
      };
      try {
        fixture.listen(socket);
        await once(fixture, 'listening');
        bridge = downloads.renderBridgeApp(port, origin).listen(0, '127.0.0.1');
        await once(bridge, 'listening');
        for (const invalid of [
          { tile: 1 },
          { search: '' },
          { view },
          { format: 'html' },
          { noticeId: null },
          { noticeId: String(noticeId) },
          { noticeId: -1 },
          { noticeId: 1.5 },
          { noticeId: 2147483648 },
        ])
          await refuse(400, { ...input, ...invalid });
        await refuse(400, input, {}, '/api/reports/1/download');
        await refuse(403, input, { role: 'viewer' });
        await refuse(404, input, { simulate: 'yes' });
        await refuse(404, input, { person: 'other' });
        await refuse(404, input, { country: 'France' });
        await refuse(404, input, { group: 'finance' });
        await refuse(404, { ...input, noticeId: 2147483647 });
        const other = (
          await pool.query(
            "INSERT INTO dashboards(name,owner_sub) SELECT 'Another dashboard',person_sub FROM notices WHERE id=$1 RETURNING id",
            [noticeId],
          )
        ).rows[0];
        try {
          await refuse(404, input, {}, '/api/dashboards/' + other.id + '/download');
        } finally {
          await pool.query('DELETE FROM dashboards WHERE id=$1', [other.id]);
        }
        assert.equal(calls.length, 0);
        for (const format of ['pdf', 'png']) {
          const response = await post({ format, noticeId });
          assert.equal(response.status, 200);
          assert.equal(response.headers.get('cache-control'), 'no-store');
          assert.ok(response.headers.get('content-disposition').includes('dashboard-' + dashboard.id + '.' + format));
          assert.equal((await response.arrayBuffer()).byteLength, format === 'pdf' ? 12 : 8);
        }
        assert.deepEqual(calls, [
          { format: 'pdf', search: view },
          { format: 'png', search: view },
        ]);
        // Ordinary downloads still use the interactive controls.
        assert.equal((await post({ format: 'pdf', search: 'range=year' })).status, 200);
        assert.deepEqual(calls.at(-1), { format: 'pdf', search: 'range=year' });
        assert.equal(await count(), earlier + 3);
        beforeReturn = revoke;
        await refuse(404, input);
        await grant();
        const change = (value) =>
          pool.query('UPDATE report_deliveries SET dashboard_view=$1 WHERE dashboard_id=$2', [value, dashboard.id]);
        beforeReturn = () => change('');
        await refuse(404, input);
        assert.equal(calls.length, 5);
        assert.equal(await count(), earlier + 3);
        beforeReturn = undefined;
        assert.equal((await post(input)).status, 200);
        assert.deepEqual(calls.at(-1), { format: 'pdf', search: '' });
        assert.equal(calls.length, 6);
        assert.equal(await count(), earlier + 4);
        await change(view);
        assert.equal((await read(previousTicket, '/api/dashboards/' + dashboard.id)).status, 403);
        console.log(
          'Private dashboard downloads checked current access and saved controls before and after rendering.',
        );
      } finally {
        globalThis.fetch = previous;
        if (enabled === undefined) delete process.env.CUBEBI_RENDERER;
        else process.env.CUBEBI_RENDERER = enabled;
        bridge?.close();
        fixture.close();
      }
    },
    close() {
      rmSync(folder, { recursive: true, force: true });
    },
  };
}
