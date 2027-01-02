// Private HTTP CONNECT endpoint. The agent negotiates and verifies TLS end-to-end.
// Neither the request target nor any header ever selects the outbound host.
import http from 'node:http';
import net from 'node:net';
import { pathToFileURL } from 'node:url';

const hosts = {
  anthropic: 'api.anthropic.com',
  deepseek: 'api.deepseek.com',
  openai: 'api.openai.com',
};
const port = 443;
const reject = socket => socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\nContent-Length: 0\r\n\r\n');

export function createRelay({ provider = 'anthropic', connect = net.createConnection, maxConnections = 32, idleTimeout = 300_000 } = {}) {
  if (!Object.hasOwn(hosts, provider)) throw new Error('Invalid CUBEBI_AI_PROVIDER');
  const host = hosts[provider];
  const clients = new Set();
  const server = http.createServer({ maxHeaderSize: 4096 }, (_, res) => {
    res.writeHead(403, { Connection: 'close' }).end();
  });
  server.maxConnections = maxConnections;
  server.on('connection', client => {
    clients.add(client);
    client.on('error', () => client.destroy());
    client.once('close', () => clients.delete(client));
    client.setTimeout(10_000, () => client.destroy());
  });
  server.on('connect', (req, client, head) => {
    if (req.url !== host + ':' + port || ![host, host + ':' + port].includes(req.headers.host)) {
      reject(client);
      return;
    }
    const upstream = connect({ host, port });
    client.once('close', () => upstream.destroy());
    upstream.once('error', () => client.destroy());
    upstream.once('close', () => {
      // pipe() ends the client after flushing a clean EOF. Abort only on premature close.
      if (!upstream.readableEnded) client.destroy();
    });
    upstream.setTimeout(10_000, () => upstream.destroy());
    upstream.once('connect', () => {
      if (client.destroyed) return upstream.destroy();
      client.setTimeout(idleTimeout);
      upstream.setTimeout(idleTimeout);
      client.write('HTTP/1.1 200 Connection Established\r\n\r\n');
      if (head.length) upstream.write(head);
      client.pipe(upstream);
      upstream.pipe(client);
    });
  });
  let closing;
  return {
    server,
    close() {
      closing ??= new Promise(resolve => {
        server.close(resolve);
        for (const client of clients) client.destroy();
      });
      return closing;
    },
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const relay = createRelay({ provider: process.env.CUBEBI_AI_PROVIDER });
  process.once('SIGINT', () => relay.close());
  process.once('SIGTERM', () => relay.close());
  relay.server.listen(8080, '0.0.0.0');
}
