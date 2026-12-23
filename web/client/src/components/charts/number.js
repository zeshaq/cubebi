import { periodBefore, periodRange, todayIn } from '../result/periods.js';
import { formatTime } from '../../format.js';
import { toNumber, unitOf } from './shape.js';

export function numberTiles(rows, shape, settings, timezone, now = new Date()) {
  const { td, grouped, dims, xKey, measures, measureMeta } = shape;
  const grain = td?.granularity;
  const timed = grain && !dims.length && grouped.length === 1;
  const today = todayIn(timezone, now);
  const byDate = new Map();
  let latest;
  if (timed) {
    for (const row of rows) {
      const key = row[xKey];
      if (typeof key !== 'string') continue;
      const range = periodRange(key, grain);
      const date = range?.from ?? key;
      if (settings?.period === 'complete' && (!range || !today || range.to >= today)) continue;
      byDate.set(date, row);
      if (!latest || date > latest) latest = date;
    }
  }
  const current = timed ? byDate.get(latest) : rows[0];
  const range = periodRange(latest, grain);
  const soFar = range && range.from <= today && range.to >= today;
  const compare = settings?.compare === 'year' ? 'year' : 'previous';
  const previous = periodBefore(latest, grain, compare);
  // Walk calendar buckets, leaving holes where no observation was returned.
  const trend = [];
  for (let date = latest; date && trend.length < 12; date = periodBefore(date, grain, 'previous')) {
    trend.unshift(byDate.get(date));
  }
  return measures.slice(0, 4).map(m => {
    const meta = measureMeta(m);
    const value = toNumber(current?.[m]);
    const tile = { m, meta, value };
    if (!timed) return tile;
    if (!latest) return { ...tile, note: 'No eligible period in this result.' };
    tile.period = formatTime(latest, grain) + (soFar ? ' so far' : '');
    tile.series = trend.map(row => toNumber(row?.[m]));
    if (settings?.compare === 'none' || value == null) return tile;
    const prior = toNumber(byDate.get(previous)?.[m]);
    const unit = unitOf(meta);
    tile.points = unit === 'percent' || unit === 'fraction';
    tile.prevPeriod = previous ? formatTime(previous, grain) : 'that period';
    if (prior !== null && (tile.points || prior !== 0)) {
      const delta = tile.points ? (value - prior) * (unit === 'fraction' ? 100 : 1)
        : (value - prior) / Math.abs(prior) * 100;
      if (Number.isFinite(delta)) return { ...tile, delta };
    }
    return { ...tile, note: 'No value for ' + tile.prevPeriod + ' to compare with' };
  });
}
