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
