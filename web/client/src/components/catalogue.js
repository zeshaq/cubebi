// The optional, public build setting is the sole destination. Never add
// search terms, member names or report IDs to an external address.
const FORBIDDEN = /[\u0000-\u0020\u007F-\u009F\s\\]/;
const LABEL = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

export function catalogueUrl(raw) {
  if (typeof raw !== 'string' || FORBIDDEN.test(raw)) return null;
  const authority = /^https:\/\/([^/?#]+)/i.exec(raw)?.[1];
  if (!authority || /[@%]/.test(authority)) return null;
  try {
    const url = new URL(raw);
    const host = url.hostname;
    if (!host.startsWith('[') && (host.length > 253 || host.split('.').some(label => !LABEL.test(label)))) return null;
    return url.href;
  } catch {
    return null;
  }
}
