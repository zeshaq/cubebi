// Pure route gate for the renderer: 'asset' for the built page, 'api' for the
// one content and Cube calls it may make, null for everything else. No I/O.

const ORIGIN = 'https://render.invalid';
const ASSET =
  /^\/assets\/[A-Za-z0-9][A-Za-z0-9._-]*\.(?:js|mjs|css|svg|png|jpe?g|gif|webp|ico|woff2?|ttf|map)$/;
const CONTENT = /^\/(dashboards|reports)\/([1-9]\d*)$/;
const CUBE_READ = new Set(['/cubejs-api/v1/load', '/cubejs-api/v1/cubesql', '/cubejs-api/v1/sql-filters']);

function idText(id) {
  if (typeof id === 'number') return Number.isSafeInteger(id) && id > 0 ? String(id) : null;
  if (typeof id === 'string' && /^[1-9]\d*$/.test(id)) {
    const value = Number(id);
    return Number.isSafeInteger(value) && String(value) === id ? id : null;
  }
  return null;
}

export function routeFor(url, method, kind, id) {
  if (
    typeof url !== 'string' ||
    typeof method !== 'string' ||
    /[\s\\\u0000-\u001f\u007f]/.test(url) ||
    url.includes('#')
  )
    return null;
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  const rawPath = url.split(/[?#]/, 1)[0];
  if (
    parsed.origin !== ORIGIN ||
    parsed.username ||
    parsed.password ||
    rawPath.includes('%') ||
    rawPath.split('/').some((part) => part === '.' || part === '..')
  )
    return null;
  const { pathname } = parsed;
  if (pathname === '/cubejs-api/v1/meta') return method === 'GET' && !url.includes('?') ? 'api' : null;
  if (CUBE_READ.has(pathname)) return method === 'GET' || method === 'POST' ? 'api' : null;
  if (url.includes('?')) return null;
  if (method !== 'GET') return null;
  if (pathname === '/' || pathname === '/theme-init.js') return 'asset';
  if (ASSET.test(pathname) && !pathname.includes('..')) return 'asset';
  if (pathname === '/api/me') return 'api';
  if (pathname.startsWith('/api/')) {
    const match = CONTENT.exec(pathname.slice(4));
    if (!match) return null;
    const expected = kind === 'dashboard' ? 'dashboards' : kind === 'report' ? 'reports' : null;
    return expected === match[1] && idText(id) === match[2] ? 'api' : null;
  }
  return null;
}
