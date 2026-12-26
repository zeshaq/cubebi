import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';

function statusClass(status: number) {
  if (status >= 200 && status < 300) return '2xx';
  if (status >= 400 && status < 500) return '4xx';
  if (status >= 500 && status < 600) return '5xx';
  return 'other';
}

export function listenForMetrics(agent: Server, port = 9090) {
  const completed = { '2xx': 0, '4xx': 0, '5xx': 0, other: 0 };
  let inFlight = 0;
  let aborted = 0;
  agent.prependListener('request', (_req: IncomingMessage, res: ServerResponse) => {
    inFlight++;
    const onClose = () => {
      res.removeListener('finish', onFinish);
      inFlight--;
      aborted++;
    };
    const onFinish = () => {
      res.removeListener('close', onClose);
      inFlight--;
      completed[statusClass(res.statusCode)]++;
    };
    res.once('finish', onFinish);
    res.once('close', onClose);
  });

  const metrics = createServer((req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    if (req.url !== '/metrics') {
      res.writeHead(404).end();
      return;
    }
    if (req.method !== 'GET') {
      res.writeHead(405, { Allow: 'GET' }).end();
      return;
    }
    res.writeHead(200, { 'Content-Type': 'text/plain; version=0.0.4; charset=utf-8' });
    res.end([
      '# TYPE cubebi_agent_requests_completed_total counter',
      ...Object.entries(completed).map(([label, count]) =>
        `cubebi_agent_requests_completed_total{status_class="${label}"} ${count}`),
      '# TYPE cubebi_agent_requests_in_flight gauge',
      `cubebi_agent_requests_in_flight ${inFlight}`,
      '# TYPE cubebi_agent_requests_aborted_total counter',
      `cubebi_agent_requests_aborted_total ${aborted}`,
      '# TYPE cubebi_agent_process_uptime_seconds gauge',
      `cubebi_agent_process_uptime_seconds ${process.uptime()}`,
      '',
    ].join('\n'));
  });
  // Losing optional monitoring must not stop request or delivery processing.
  metrics.on('error', () => console.warn('Metrics listener unavailable for agent'));
  return metrics.listen(port, '127.0.0.1');
}
