import { periodBefore, periodRange, todayIn } from '../result/periods.js';
import { formatTime } from '../../format.js';
import { toNumber, unitOf } from './shape.js';

// Only the returned query resolves relative filters in Cube's time zone.
function dateBounds(dates) {
  if (!dates) return {};
  if (!Array.isArray(dates) || dates.length !== 2 ||
      !/^\d{4}-\d\d-\d\d(T00:00:00\.000)?$/.test(dates[0]) ||
      !/^\d{4}-\d\d-\d\d(T23:59:59\.999)?$/.test(dates[1])) return null;
  const [from, to] = dates.map(d => d.slice(0, 10));
  return from <= to && periodRange(from, 'day') && periodRange(to, 'day') ? { from, to } : null;
}

function coverage(range, bounds, today) {
  if (!range || !bounds || !today) return {};
  const from = bounds.from > range.from ? bounds.from : range.from;
  const to = bounds.to < range.to ? bounds.to : range.to;
  if (from > to) return { outside: true };
  if (from > today) return {};
  const end = to < today ? to : today;
  const label = formatTime(from, 'day') + (end === from ? '' : ' – ' + formatTime(end, 'day'));
  return { label, ongoing: end === today, complete: from === range.from && to === range.to && to < today };
}

export function numberTiles(rows, shape, settings, timezone, now = new Date(), answer = {}) {
  const { td, grouped, dims, xKey, measures, measureMeta } = shape;
  const grain = td?.granularity;
  const timed = grain && !dims.length && grouped.length === 1;
  const today = todayIn(answer.timezone || timezone, now);
  const resolved = answer.timeDimensions?.find(t => t.dimension === td?.dimension && t.granularity === grain);
  const bounds = dateBounds(resolved?.dateRange ?? td?.dateRange);
  const masked = new Set(answer.maskedMembers?.map(item => item?.member ?? item));
  const byDate = new Map();
  let latest;
  if (timed) {
    for (const row of rows) {
      const key = row[xKey];
      if (typeof key !== 'string') continue;
      const range = periodRange(key, grain);
      const date = range?.from ?? key;
      if (settings?.period === 'complete' && !coverage(range, bounds, today).complete) continue;
      byDate.set(date, row);
      if (!latest || date > latest) latest = date;
    }
  }
  const current = timed ? byDate.get(latest) : rows[0];
  const range = periodRange(latest, grain);
  const covered = coverage(range, bounds, today);
  const compare = settings?.compare === 'year' ? 'year' : 'previous';
  const previous = periodBefore(latest, grain, compare);
  const baseline = coverage(periodRange(previous, grain), bounds, today);
  // Walk calendar buckets, leaving holes where no observation was returned.
  const trend = [];
  for (let date = latest; date && trend.length < 12; date = periodBefore(date, grain, 'previous')) {
    // Partial points can suggest a decline even when the delta is hidden.
    trend.unshift(coverage(periodRange(date, grain), bounds, today).complete ? byDate.get(date) : null);
  }
  return measures.slice(0, 4).map(m => {
    const meta = measureMeta(m);
    const value = masked.has(m) ? null : toNumber(current?.[m]);
    const tile = { m, meta, value };
    if (value === null) tile.note = masked.has(m) ? 'Restricted by your access.' : 'Unavailable in this view.';
    if (!timed) return tile;
    if (!latest) return { ...tile, note: 'No eligible period in this result.' };
    tile.period = !covered.complete && covered.label
      ? covered.label + (covered.ongoing ? ' so far' : '') : formatTime(latest, grain);
    if (value === null) return tile;
    tile.series = trend.map(row => toNumber(row?.[m]));
    if (settings?.compare === 'none') return tile;
    const prior = toNumber(byDate.get(previous)?.[m]);
    const unit = unitOf(meta);
    tile.points = unit === 'percent' || unit === 'fraction';
    tile.prevPeriod = previous ? formatTime(previous, grain) : 'that period';
    if (baseline.outside) return { ...tile, note: tile.prevPeriod + ' is outside the selected range. Widen the date range to compare.' };
    if (!covered.label || !baseline.label) return { ...tile, note: 'Comparison dates unavailable.' };
    if (prior === null) return { ...tile, note: 'No value available for ' + tile.prevPeriod + ' in this result.' };
    if (!covered.complete || !baseline.complete) {
      return { ...tile, note: 'Partial period. No comparison with ' + baseline.label + '.' };
    }
    if (!tile.points && prior === 0) return { ...tile, note: tile.prevPeriod + ' was zero. Percentage change is undefined.' };
    const delta = tile.points ? (value - prior) * (unit === 'fraction' ? 100 : 1)
      : (value - prior) / Math.abs(prior) * 100;
    return Number.isFinite(delta) ? { ...tile, delta } : { ...tile, note: 'Change unavailable.' };
  });
}
