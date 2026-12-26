import { once } from 'node:events';
import { createServer, get, type Server } from 'node:http';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { httpMetrics, startMetrics } from '../src/metrics.js';

const servers: Server[] = [];

async function address(server: Server): Promise<string> {
  servers.push(server);
  if (!server.listening) await once(server, 'listening');
  const bound = server.address();
  if (!bound || typeof bound === 'string') throw new Error('Expected a TCP address');
  expect(bound.address).toBe('127.0.0.1');
  expect(bound.family).toBe('IPv4');
  return `http://127.0.0.1:${bound.port}`;
}

afterEach(async () => {
  await Promise.all(
    servers.splice(0).map(
      (server) =>
        new Promise<void>((resolve, reject) => {
          server.close((error) => (error ? reject(error) : resolve()));
        }),
    ),
  );
});

describe('startMetrics', () => {
  it('keeps the application running when the metrics port is occupied', async () => {
    const app = createServer((_req, res) => res.end('ready')).listen(0, '127.0.0.1');
    const url = await address(app);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    try {
      const metrics = startMetrics('worker', () => ({}), Number(new URL(url).port));
      await once(metrics, 'error');
      expect(warn).toHaveBeenCalledWith('Metrics listener unavailable for worker');
      expect(metrics.listening).toBe(false);
      expect(await (await fetch(url)).text()).toBe('ready');
    } finally {
      warn.mockRestore();
    }
  });

  it.each(['platform', 'worker'] as const)('serves fresh %s metrics on IPv4 loopback', async (service) => {
    let jobs = 2;
    const url = await address(startMetrics(service, () => ({ jobs_total: jobs }), 0));

    const response = await fetch(`${url}/metrics`, {
      headers: { authorization: 'Bearer private-header' },
    });
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toBe('text/plain; version=0.0.4; charset=utf-8');
    expect(response.headers.get('cache-control')).toBe('no-store');
    const body = await response.text();
    const prefix = `cubebi_${service}_`;
    const expectedLines = [
      `^${prefix}uptime_seconds [0-9.e+-]+`,
      `${prefix}memory_rss_bytes [1-9][0-9]*`,
      `${prefix}jobs_total 2`,
      '$',
    ];
    expect(body).toMatch(new RegExp(expectedLines.join('\n')));
    expect(body).not.toContain('private-header');

    jobs++;
    expect(await (await fetch(`${url}/metrics`)).text()).toContain(`${prefix}jobs_total 3\n`);
  });

  it('refuses other routes and methods without reading metrics or reflecting request data', async () => {
    const read = vi.fn(() => ({ jobs_total: 1 }));
    const url = await address(startMetrics('worker', read, 0));

    for (const [method, path] of [
      ['GET', '/private-path'],
      ['GET', '/metrics?token=private-query'],
      ['GET', '/metrics/'],
      ['GET', '/%6detrics'],
      ['POST', '/metrics'],
      ['HEAD', '/metrics'],
    ] as const) {
      const response = await fetch(`${url}${path}`, { method });
      expect(response.status).toBe(404);
      expect(response.headers.get('cache-control')).toBe('no-store');
      expect(await response.text()).toBe('');
    }
    expect(read).not.toHaveBeenCalled();
  });

  it('fails the entire scrape for invalid readings or callback errors', async () => {
    const read = vi.fn<() => Record<string, number>>();
    const url = await address(startMetrics('platform', read, 0));
    const invalidReadings: Record<string, number>[] = [
      { 'private\nname': 1 },
      { Upper_case: 1 },
      { uptime_seconds: 1 },
      { invalid_value: NaN },
      { invalid_value: Infinity },
    ];
    for (const readings of invalidReadings) {
      read.mockReturnValueOnce({ valid_total: 1, ...readings });
    }
    read.mockImplementationOnce(() => {
      throw new Error('private callback error');
    });

    for (let index = 0; index <= invalidReadings.length; index++) {
      const response = await fetch(`${url}/metrics`);
      expect(response.status).toBe(500);
      expect(response.headers.get('cache-control')).toBe('no-store');
      expect(await response.text()).toBe('');
    }
  });
});

describe('httpMetrics', () => {
  it('records in-flight requests, completed status classes and aborted responses', async () => {
    const activeCounts: number[] = [];
    const server = createServer((req, res) => {
      activeCounts.push(read().http_requests_in_flight ?? -1);
      if (req.url === '/private-abort') {
        res.once('close', () => server.emit('test-abort-closed'));
        res.destroy();
        return;
      }
      res.writeHead(Number(req.url?.slice(1))).end();
    });
    const read = httpMetrics(server);
    const url = await address(server.listen(0, '127.0.0.1'));

    for (const status of [204, 302, 404, 503]) {
      const response = await fetch(`${url}/${status}`);
      expect(response.status).toBe(status);
      await response.text();
    }
    const closed = once(server, 'test-abort-closed');
    const client = get(`${url}/private-abort`);
    await Promise.all([once(client, 'error'), closed]);

    expect(activeCounts).toEqual([1, 1, 1, 1, 1]);
    const { http_request_duration_seconds_sum: duration, ...counts } = read();
    expect(duration).toBeGreaterThan(0);
    expect(counts).toEqual({
      http_requests_in_flight: 0,
      http_requests_1xx_total: 0,
      http_requests_2xx_total: 1,
      http_requests_3xx_total: 1,
      http_requests_4xx_total: 1,
      http_requests_5xx_total: 1,
      http_requests_aborted_total: 1,
    });
  });
});
