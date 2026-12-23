import { safeLink } from '../interaction/safeLink.js';

// Reuse the value menu's HTTPS parser. Compare the full normalized host,
// including nonstandard ports. An absent list grants no access.
export function readOutsideLink(value, hosts) {
  if (!Array.isArray(hosts) || !hosts.length) return null;
  const href = safeLink(value);
  if (!href || href.length > 2048) return null;
  const host = href.split('/')[2];
  return hosts.includes(host) ? href : null;
}
