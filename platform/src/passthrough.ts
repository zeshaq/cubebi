import { createServer, isIPv4, Socket } from 'node:net';

type Destination = { host: string; port: number };
type Environment = Readonly<Record<string, string | undefined>>;

export function isRelayHost(host: string): boolean {
  if (host.length > 253) return false;
  const labels = host.split('.');
  // An alphabetic start to the last label also excludes abbreviated and hex IPv4.
  return (
    labels.length >= 2 &&
    /^[a-z]/i.test(labels.at(-1) ?? '') &&
    labels.every((label) => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(label))
  );
}

function configuration(args: readonly string[], env: Environment) {
  if (args.length === 1 && args[0] === 'https') {
    return { listenPort: 8443, target: { host: 'proxy', port: 8443 } };
  }
  if (args.length === 1 && (args[0] === 'smtp' || args[0] === 'directory-smtp')) {
    const { CUBEBI_SMTP_HOST: host, CUBEBI_SMTP_PORT: port, CUBEBI_SMTP_PEER: peer } = env;
    if (peer && isIPv4(peer) && host && isRelayHost(host) && (port === '465' || port === '587')) {
      // Keycloak retains its realm SMTP host and port for TLS verification.
      const listenPort = args[0] === 'directory-smtp' ? Number(port) : 2525;
      return { listenPort, peer, target: { host, port: Number(port) } };
    }
  }
  throw new Error('Invalid passthrough configuration');
}

interface Options {
  connect?: (socket: Socket, target: Destination) => void;
  connectMs?: number;
  idleMs?: number;
  drainMs?: number;
  maxClients?: number;
}

export function createPassthrough(
  args: readonly string[],
  env: Environment,
  {
    connect = (socket, target) => socket.connect(target),
    connectMs = 10_000,
    idleMs = 300_000,
    drainMs = 5_000,
    maxClients = 128,
  }: Options = {},
) {
  const { listenPort, target, peer } = configuration(args, env);
  const sockets = new Set<Socket>();
  let drained: (() => void) | undefined;

  const server = createServer({ allowHalfOpen: true }, (client) => {
    // The host can reach bridge addresses even without a published port.
    if (peer && client.remoteAddress !== peer) {
      client.destroy();
      return;
    }
    const upstream = new Socket({ allowHalfOpen: true });
    function abort() {
      clearTimeout(deadline);
      client.destroy();
      upstream.destroy();
    }
    const deadline = setTimeout(abort, connectMs);
    for (const socket of [client, upstream]) {
      sockets.add(socket);
      socket.on('error', abort);
      socket.once('close', () => {
        sockets.delete(socket);
        // A clean FIN leaves the other direction free to flush its remaining bytes.
        if (!socket.readableEnded || !socket.writableFinished) abort();
        if (!sockets.size) drained?.();
      });
    }
    upstream.once('connect', () => {
      clearTimeout(deadline);
      if (client.destroyed) return abort();
      client.setTimeout(idleMs, abort);
      upstream.setTimeout(idleMs, abort);
      client.pipe(upstream);
      upstream.pipe(client);
    });
    try {
      connect(upstream, target);
    } catch {
      abort();
    }
  });
  server.maxConnections = maxClients;

  let closing: Promise<void> | undefined;
  function close() {
    return (closing ??= new Promise<void>((resolve) => {
      const timer = setTimeout(() => {
        for (const socket of sockets) socket.destroy();
      }, drainMs);
      server.close(() => {
        drained = () => {
          clearTimeout(timer);
          resolve();
        };
        if (!sockets.size) drained();
      });
    }));
  }
  return { server, listenPort, close };
}
