// A dashboard's view stays in this tab. Only the path may leave the browser for sign-in.
const DASHBOARD = /^#\/(?:print\/)?dashboards\/\d{1,20}$/;
const TEN_MINUTES = 600_000;
export const RETURN_KEY = 'cubebi-return';
export const MAX_SEARCH = 8000;

export function toKeep(route, now) {
  const split = route.indexOf('?');
  const path = split < 0 ? route : route.slice(0, split);
  const search = split < 0 ? '' : route.slice(split + 1);
  const kept = DASHBOARD.test(path) && search && search.length <= MAX_SEARCH ? { path, search, at: now } : null;
  return { path, kept };
}

export function toRestore(hash, stored, now) {
  if (!stored || typeof stored !== 'object' || Object.keys(stored).length !== 3 ||
    !DASHBOARD.test(hash) || stored.path !== hash || typeof stored.search !== 'string' ||
    !stored.search || stored.search.length > MAX_SEARCH || !Number.isFinite(stored.at) ||
    stored.at > now || now - stored.at >= TEN_MINUTES) return null;
  return hash + '?' + stored.search;
}
