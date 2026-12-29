// The HTTPS proxy replaces X-CubeBI-Client-IP with the address of its direct peer.
// This is a traffic budget only. No identity or permission is derived from the header.
import type { RequestHandler } from 'express';
import { isIP } from 'node:net';
import ipaddr from 'ipaddr.js';

// Count a network with IPv6 privacy addresses as a single client. Treat an
// IPv4 address identically whether the socket represents it as IPv4 or IPv6.
function clientKey(address: string): string {
  if (isIP(address) !== 6) return address;
  // Normalize embedded dotted IPv4 tails before parsing the network prefix.
  const host = new URL('http://[' + address.split('%')[0] + ']').hostname;
  const ip = ipaddr.process(host.slice(1, -1));
  return ip instanceof ipaddr.IPv6 ? ip.parts.slice(0, 4).join(':') : ip.toString();
}

interface Budget {
  at: number;
  remaining: number;
}

// Most addresses make only a few requests. Track at most 4096 per class, in order
// of last use. When full, new addresses share a budget until an old one expires.
function limiter(burst: number, perSecond: number) {
  const clients = new Map<string, Budget>();
  const overflow: Budget = { at: 0, remaining: burst };
  const period = 1000 / perSecond;
  return (address: string, now: number) => {
    for (const [key, budget] of clients) {
      if (now - budget.at < burst * period) break;
      clients.delete(key);
    }
    let budget = clients.get(address);
    if (budget) clients.delete(address);
    if (clients.size < 4096) {
      budget ??= { at: now, remaining: burst };
      clients.set(address, budget);
    } else {
      budget = overflow;
    }
    budget.remaining = Math.min(burst, budget.remaining + (now - budget.at) / period);
    budget.at = now;
    if (budget.remaining < 1) return { wait: Math.ceil(((1 - budget.remaining) * period) / 1000), busy: true };
    budget.remaining--;
    // Leave headroom for subsequent tile reads. This advisory does not change admission.
    return { wait: 0, busy: budget.remaining < (burst * 2) / 3 };
  };
}

/** Install on the private platform behind the HTTPS proxy, before the session lookup. */
export function requestLimits(now = () => performance.now(), suggestPacing = false): RequestHandler {
  const login = limiter(30, 0.5);
  const api = limiter(300, 20);
  return (req, res, next) => {
    if (req.path === '/internal/query-log') return next();
    const ip = req.get('X-CubeBI-Client-IP');
    const address = ip && isIP(ip) ? ip : (req.socket.remoteAddress ?? 'unknown');
    const take = req.path === '/api/auth/login' || req.path === '/api/auth/callback' ? login : api;
    const { wait, busy } = take(clientKey(address), now());
    if (!wait) {
      if (suggestPacing && take === api && busy && req.method === 'GET') res.locals.dashboardPressure = true;
      return next();
    }
    res
      .set('Cache-Control', 'no-store')
      .set('Retry-After', String(wait))
      .status(429)
      .json({ error: 'Too many requests' });
  };
}
