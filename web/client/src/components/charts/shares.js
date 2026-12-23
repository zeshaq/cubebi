// Percent shares of the total of all series, per category. Pure, no React.
import { unitOf } from './shape.js';

const strings = {
  missing: 'Shares are not shown: some values are missing.',
  negative: 'Shares are not shown: a value is negative.',
  units: 'Shares are not shown: the measures use different units.',
  adds: 'Shares are not shown: this measure does not add up.',
};

export function shares(series) {
  if (!Array.isArray(series) || series.some((s) => !Array.isArray(s?.data))) return { reason: strings.missing };
  const length = series[0]?.data.length ?? 0;
  if (series.some((s) => s.data.length !== length)) return { reason: strings.missing };
  if (series.some((s) => s.meta?.adds === false)) return { reason: strings.adds };
  if (new Set(series.map((s) => unitOf(s.meta))).size > 1) return { reason: strings.units };
  for (const s of series) {
    for (const value of s.data) {
      if (typeof value !== 'number' || !Number.isFinite(value)) return { reason: strings.missing };
      if (value < 0) return { reason: strings.negative };
    }
  }
  const totals = Array.from({ length }, (_, i) => series.reduce((sum, s) => sum + s.data[i], 0));
  if (!totals.every(Number.isFinite)) return { reason: 'A total is too large to display as shares.' };
  return {
    series: series.map((s) => ({
      ...s,
      data: s.data.map((value, i) => (totals[i] === 0 ? null : (value / totals[i]) * 100)),
    })),
  };
}
