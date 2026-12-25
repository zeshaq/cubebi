// Only answer requests addressed to a name we expect. Binding to localhost does not stop a web page from reaching
// this server through the user's browser by pointing its own domain at 127.0.0.1 (DNS rebinding); such a request
// carries the attacker's host name, so it is refused (403) on every path.
import type { RequestHandler } from 'express';

/**
 * Names every install answers to. `platform` is this service's name inside the Compose network (Cube's logger
 * hook posts to http://platform:8080/internal/query-log).
 */
export const BUILT_IN_HOSTS = ['localhost', '127.0.0.1', '[::1]', 'platform'] as const;

export function allowedHosts(extra: readonly string[]): ReadonlySet<string> {
  return new Set<string>([...BUILT_IN_HOSTS, ...extra]);
}

/** The host name of a Host header: lower case, without a trailing :port. A missing header gives ''. */
export function hostName(header: string | undefined): string {
  return String(header || '')
    .toLowerCase()
    .replace(/:\d+$/, '');
}

export function isHostAllowed(header: string | undefined, allowed: ReadonlySet<string>): boolean {
  return allowed.has(hostName(header));
}

export function hostGuard(allowed: ReadonlySet<string>, publicUrl: string, port: number): RequestHandler {
  const front = new URL(publicUrl);
  return (req, res, next) => {
    const host = req.headers.host;
    // The HTTPS front has exactly one public authority. Keep local image health checks and
    // the renderer's ticket-checked loopback requests working without allowing aliases at the front.
    const local =
      host === `127.0.0.1:${port}` &&
      (req.socket.remoteAddress === '127.0.0.1' || req.socket.remoteAddress === '::ffff:127.0.0.1') &&
      ((req.method === 'GET' && req.path === '/api/health') || req.get('X-Cubebi-Render') !== undefined);
    const internal = host === `platform:${port}` && req.method === 'POST' && req.path === '/internal/query-log';
    if (front.protocol === 'https:' ? host !== front.host && !local && !internal : !isHostAllowed(host, allowed)) {
      res.status(403).json({ error: 'Host not allowed' });
      return;
    }
    next();
  };
}
