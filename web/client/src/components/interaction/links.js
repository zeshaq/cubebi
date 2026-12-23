// Dashboard links from the model (plan 2.4, package 2). No imports, so Node's test runner loads it as it is
// (tests/web/dashboard-links.test.mjs).
//
// `readDashboardLink` only reads the address: whether a value's kind takes `equals` (a time field does not) and
// whether a value is over 200 characters are judged by 2.3's `validCondition`, called by package 10, not here.
// `paramsToConditions` only checks that a key names a public dimension in the person's `meta`.

const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const MAX_SLUG = 64;
const MAX_PARAMS = 10;

export function readDashboardLink(text, link) {
  if (typeof text !== 'string' || !link || typeof link !== 'object') return null;
  const slug = link.dashboard;
  if (typeof slug !== 'string' || slug.length === 0 || slug.length > MAX_SLUG || !SLUG.test(slug)) return null;
  const prefix = `/dashboard/${slug}`;
  if (!text.startsWith(prefix)) return null;
  const rest = text.slice(prefix.length);
  if (rest === '') return { slug, params: [] };
  if (!rest.startsWith('?')) return null;
  const query = rest.slice(1);
  if (query === '') return { slug, params: [] };
  const segments = query.split('&');
  if (segments.length > MAX_PARAMS) return null;
  const params = [];
  const seen = new Set();
  for (const segment of segments) {
    const split = segment.indexOf('=');
    if (split === -1) return null;
    let key;
    let value;
    try {
      key = decodeURIComponent(segment.slice(0, split));
      value = decodeURIComponent(segment.slice(split + 1));
    } catch {
      return null;
    }
    if (key === '' || seen.has(key)) return null;
    seen.add(key);
    params.push([key, value]);
  }
  return { slug, params };
}

export function paramsToConditions(params, meta) {
  const publicDimensions = new Set();
  if (Array.isArray(meta)) {
    for (const cube of meta) {
      if (!cube || typeof cube !== 'object' || cube.public === false || !Array.isArray(cube.dimensions)) continue;
      for (const dimension of cube.dimensions) {
        if (!dimension || typeof dimension !== 'object' || typeof dimension.name !== 'string' || !dimension.name) continue;
        if (dimension.synthetic || dimension.public === false || dimension.isVisible === false) continue;
        publicDimensions.add(dimension.name);
      }
    }
  }
  const conditions = [];
  const skipped = [];
  if (!Array.isArray(params)) return { conditions, skipped };
  for (const entry of params) {
    if (!Array.isArray(entry)) continue;
    const [key, value] = entry;
    if (typeof key !== 'string') continue;
    if (publicDimensions.has(key)) {
      conditions.push({ member: key, operator: 'equals', values: [typeof value === 'string' ? value : String(value ?? '')] });
    } else {
      skipped.push(key);
    }
  }
  return { conditions, skipped };
}
