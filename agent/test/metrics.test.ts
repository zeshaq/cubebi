import { once } from 'node:events';
import { createServer, get, type Server } from 'node:http';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { listenForMetrics } from '../src/metrics.js';

function origin(server: Server) {
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Expected a TCP listener');
  assert.equal(address.address, '127.0.0.1');
  return `http://127.0.0.1:${address.port}`;
}

function close(server: Server) {
  return new Promise<void>((resolve) => {
    server.close(() => resolve());
    server.closeAllConnections();
  });
}

test('exports aggregate agent metrics on a separate loopback listener', async () => {
  const secret = 'synthetic-private-value';
  const agent = createServer((req, res) => {
    if (req.url === '/hold') return;
    if (req.method === 'GET') {
      res.writeHead(404).end();
      return;
    }
    req.resume();
    req.once('end', () => {
      res.writeHead(Number(req.headers['x-test-status']), { Connection: 'close' }).end(secret);
    });
  });
  const metrics = listenForMetrics(agent, 0);
  try {
    await Promise.all([
      once(metrics, 'listening'),
      once(agent.listen(0, '127.0.0.1'), 'listening'),
    ]);
    const agentUrl = origin(agent);
    const metricsUrl = origin(metrics);
    assert.equal((await fetch(`${agentUrl}/metrics`)).status, 404);
    for (const status of [200, 403, 503, 302]) {
      const reply = await fetch(`${agentUrl}/${secret}?query=private-query`, {
        method: 'POST',
        headers: { authorization: 'Bearer private-token', 'x-test-status': String(status) },
        body: 'private-body',
      });
      assert.equal(reply.status, status);
      await reply.text();
    }

    const pending = once(agent, 'request');
    const request = fetch(`${agentUrl}/hold`).catch(() => undefined);
    const [, response] = await pending;
    const scrape = await fetch(`${metricsUrl}/metrics`);
    assert.equal(scrape.status, 200);
    assert.equal(scrape.headers.get('cache-control'), 'no-store');
    assert.equal(scrape.headers.get('content-type'), 'text/plain; version=0.0.4; charset=utf-8');
    const body = await scrape.text();
    assert.ok(body.includes('cubebi_agent_requests_completed_total{status_class="2xx"} 1\n'));
    assert.ok(body.includes('cubebi_agent_requests_completed_total{status_class="4xx"} 2\n'));
    assert.ok(body.includes('cubebi_agent_requests_completed_total{status_class="5xx"} 1\n'));
    assert.ok(body.includes('cubebi_agent_requests_completed_total{status_class="other"} 1\n'));
    assert.ok(body.includes('cubebi_agent_requests_in_flight 1\n'));
    assert.ok(body.includes('cubebi_agent_requests_aborted_total 0\n'));
    assert.match(body, /^cubebi_agent_process_uptime_seconds \d+(?:\.\d+)?$/m);
    for (const value of [secret, 'private-query', 'private-token', 'private-body', '/hold']) {
      assert.ok(!body.includes(value));
    }

    const closed = once(response, 'close');
    response.destroy();
    await closed;
    await request;
    const after = await (await fetch(`${metricsUrl}/metrics`)).text();
    const withoutUptime = (sample: string) => sample.replace(/^cubebi_agent_process_uptime_seconds .+\n/m, '');
    assert.equal(withoutUptime(after), withoutUptime(body)
      .replace('cubebi_agent_requests_in_flight 1', 'cubebi_agent_requests_in_flight 0')
      .replace('cubebi_agent_requests_aborted_total 0', 'cubebi_agent_requests_aborted_total 1'));

    const emptyQuery = await new Promise<number | undefined>((resolve, reject) => {
      get({ host: '127.0.0.1', port: new URL(metricsUrl).port, path: '/metrics?' }, (reply) => {
        reply.resume();
        resolve(reply.statusCode);
      }).once('error', reject);
    });
    assert.equal(emptyQuery, 404);

    for (const [path, method, status] of [
      ['/metrics?query=private-query', 'GET', 404],
      ['/other', 'GET', 404],
      ['/metrics', 'HEAD', 405],
      ['/metrics', 'POST', 405],
    ] as const) {
      const refused = await fetch(`${metricsUrl}${path}`, { method });
      assert.equal(refused.status, status);
      assert.equal(refused.headers.get('cache-control'), 'no-store');
      if (status === 405) assert.equal(refused.headers.get('allow'), 'GET');
      assert.equal(await refused.text(), '');
    }
  } finally {
    await Promise.all([close(agent), close(metrics)]);
  }
});

test('an occupied metrics port leaves the agent available', async (t) => {
  const agent = createServer((_req, res) => res.end('ready'));
  try {
    await once(agent.listen(0, '127.0.0.1'), 'listening');
    const url = origin(agent);
    const warn = t.mock.method(console, 'warn', () => {});
    const metrics = listenForMetrics(agent, Number(new URL(url).port));
    await once(metrics, 'error');
    assert.deepEqual(warn.mock.calls[0]?.arguments, ['Metrics listener unavailable for agent']);
    assert.equal(metrics.listening, false);
    assert.equal(await (await fetch(url)).text(), 'ready');
  } finally {
    await close(agent);
  }
});
