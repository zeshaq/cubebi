import { createServer, type Server } from 'node:http';
import { performance } from 'node:perf_hooks';

const metricName = /^[a-z][a-z0-9]*(?:_[a-z0-9]+)*$/;

export function startMetrics(service: 'platform' | 'worker', read: () => Record<string, number>, port = 9090): Server {
  const prefix = `cubebi_${service}_`;
  const metrics = createServer((req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    if (req.method !== 'GET' || req.url !== '/metrics') {
      res.writeHead(404).end();
      return;
    }

    let body: string;
    try {
      const readings = read();
      if (readings === null || typeof readings !== 'object' || Array.isArray(readings)) {
        throw new Error('Invalid metrics');
      }
      const builtIns = {
        uptime_seconds: process.uptime(),
        memory_rss_bytes: process.memoryUsage.rss(),
      };
      const lines = Object.entries(builtIns).map(([name, value]) => `${prefix}${name} ${value}`);
      for (const [name, value] of Object.entries(readings)) {
        if (!metricName.test(name) || Object.hasOwn(builtIns, name) || !Number.isFinite(value)) {
          throw new Error('Invalid metric');
        }
        lines.push(`${prefix}${name} ${value}`);
      }
      body = `${lines.join('\n')}\n`;
    } catch {
      res.writeHead(500).end();
      return;
    }

    res.writeHead(200, { 'Content-Type': 'text/plain; version=0.0.4; charset=utf-8' }).end(body);
  });
  // Losing optional monitoring must not stop request or delivery processing.
  metrics.on('error', () => console.warn(`Metrics listener unavailable for ${service}`));
  return metrics.listen(port, '127.0.0.1');
}

export function httpMetrics(server: Server): () => Record<string, number> {
  const metrics = {
    http_requests_in_flight: 0,
    http_requests_1xx_total: 0,
    http_requests_2xx_total: 0,
    http_requests_3xx_total: 0,
    http_requests_4xx_total: 0,
    http_requests_5xx_total: 0,
    http_requests_aborted_total: 0,
    http_request_duration_seconds_sum: 0,
  };
  const statusCounters = [
    undefined,
    'http_requests_1xx_total',
    'http_requests_2xx_total',
    'http_requests_3xx_total',
    'http_requests_4xx_total',
    'http_requests_5xx_total',
  ] as const;

  server.prependListener('request', (_req, res) => {
    const started = performance.now();
    metrics.http_requests_in_flight++;

    res.once('finish', () => {
      res.removeListener('close', onClose);
      const counter = statusCounters[Math.floor(res.statusCode / 100)];
      if (counter) metrics[counter]++;
      recordEnd();
    });
    res.once('close', onClose);

    function onClose(): void {
      metrics.http_requests_aborted_total++;
      recordEnd();
    }

    function recordEnd(): void {
      metrics.http_requests_in_flight--;
      metrics.http_request_duration_seconds_sum += (performance.now() - started) / 1000;
    }
  });

  return () => ({ ...metrics });
}
