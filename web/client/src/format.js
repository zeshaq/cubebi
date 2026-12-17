const usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });
const usdCents = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 2 });
const usdCompact = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', notation: 'compact', maximumFractionDigits: 1 });
const num = new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 });
const numCompact = new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 1 });

/** Format a measure/number value. meta: { format, type } from Cube annotation. */
export function formatNumber(value, meta = {}, { compact = false } = {}) {
  if (value === null || value === undefined || value === '') return '–';
  const n = Number(value);
  if (!Number.isFinite(n)) return String(value);
  const big = Math.abs(n) >= 10000;
  if (meta.format === 'percent') return `${n.toFixed(1)}%`;
  if (meta.format === 'currency') return compact && big ? usdCompact.format(n) : Math.abs(n) < 100 ? usdCents.format(n) : usd.format(n);
  return compact && big ? numCompact.format(n) : num.format(n);
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/** Cube returns local timestamps like 2026-07-01T00:00:00.000 */
export function formatTime(value, granularity) {
  if (!value) return '–';
  const m = String(value).match(/^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2}))?/);
  if (!m) return String(value);
  const [, y, mo, d, h, mi] = m;
  const mon = MONTHS[Number(mo) - 1];
  switch (granularity) {
    case 'year': return y;
    case 'quarter': return `Q${Math.floor((Number(mo) - 1) / 3) + 1} ${y}`;
    case 'month': return `${mon} ${y}`;
    case 'week': return `Wk of ${mon} ${Number(d)}, ${y}`;
    case 'hour': case 'minute': return `${mon} ${Number(d)}, ${y} ${h ?? '00'}:${mi ?? '00'}`;
    default: return `${mon} ${Number(d)}, ${y}`;
  }
}

export const GRANULARITIES = ['day', 'week', 'month', 'quarter', 'year'];
export const DATE_RANGES = [
  'last 7 days', 'last 30 days', 'last 90 days', 'last 12 months',
  'this month', 'this quarter', 'this year', 'last month', 'last quarter', 'last year',
];

/** A moment as "Dec 17, 14:05", in the browser's time zone (24-hour clock). */
export function formatClock(date) {
  const d = date instanceof Date ? date : new Date(date);
  if (Number.isNaN(d.getTime())) return '–';
  const two = (n) => String(n).padStart(2, '0');
  return `${MONTHS[d.getMonth()]} ${d.getDate()}, ${two(d.getHours())}:${two(d.getMinutes())}`;
}

/**
 * A tile's freshness (plan 2.0 package 3): "Data refreshed <time>" from the answer's lastRefreshTime, otherwise "Loaded
 * <time>" from when the answer arrived. Cube's lastRefreshTime is the oldest of the rollup build times and the cached
 * answer's time: when Cube last read the data, not when the source changed. Answers { text, iso }: the text to show and
 * the moment it names (for a <time> element); null when neither moment is known.
 */
export function freshness(lastRefreshTime, loadedAt, strings = { refreshed: 'Data refreshed', loaded: 'Loaded' }) {
  const refreshed = lastRefreshTime ? new Date(lastRefreshTime) : null;
  if (refreshed && !Number.isNaN(refreshed.getTime())) {
    return { text: `${strings.refreshed} ${formatClock(refreshed)}`, iso: refreshed.toISOString() };
  }
  const loaded = loadedAt ? new Date(loadedAt) : null;
  if (loaded && !Number.isNaN(loaded.getTime())) return { text: `${strings.loaded} ${formatClock(loaded)}`, iso: loaded.toISOString() };
  return null;
}
