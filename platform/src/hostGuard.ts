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

export function hostGuard(allowed: ReadonlySet<string>): RequestHandler {
  return (req, res, next) => {
    if (!isHostAllowed(req.headers.host, allowed)) {
      res.status(403).json({ error: 'Host not allowed' });
      return;
    }
    next();
  };
}
