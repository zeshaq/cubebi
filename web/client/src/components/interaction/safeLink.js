const FORBIDDEN = /[\u0000-\u0020\u007F-\u009F\s\\]/;
const HTTPS_PREFIX = /^https:\/\//i;
const LABEL = /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/;
const NUMERIC = /^\d+$/;
const IPV6 = /^[0-9a-fA-F:.]+$/;

function rawAuthority(value) {
  const rest = value.slice('https://'.length);
  const end = rest.search(/[/?#]/);
  return end === -1 ? rest : rest.slice(0, end);
}

function rawHost(authority) {
  if (authority.startsWith('[')) {
    const end = authority.indexOf(']');
    return end === -1 ? authority : authority.slice(0, end + 1);
  }
  const colon = authority.indexOf(':');
  return colon === -1 ? authority : authority.slice(0, colon);
}

function isValidHost(host) {
  if (host.startsWith('[')) {
    return host.endsWith(']') && host.length > 2 && IPV6.test(host.slice(1, -1)) && host.slice(1, -1).includes(':') && !host.includes('%');
  }
  if (host.length === 0 || host.length > 253 || /[^a-z0-9.-]/.test(host)) return false;
  const labels = host.split('.');
  if (labels.some((label) => label.length === 0 || label.length > 63 || !LABEL.test(label))) return false;
  if (labels.every((label) => NUMERIC.test(label))) {
    return labels.length === 4 && labels.every((label) => Number(label) <= 255);
  }
  return true;
}

export function safeLink(value) {
  if (typeof value !== 'string' || value.length === 0 || value.length > 2048) return null;
  if (FORBIDDEN.test(value) || !HTTPS_PREFIX.test(value)) return null;
  let url;
  try {
    url = new URL(value);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' || url.username || url.password) return null;
  const authority = rawAuthority(value);
  if (!authority || authority.includes('@')) return null;
  const host = rawHost(authority);
  if (host.includes('%') || !url.hostname || !isValidHost(url.hostname)) return null;
  return url.href;
}
