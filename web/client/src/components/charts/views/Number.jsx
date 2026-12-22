import { formatNumber, formatTime } from '../../../format.js';

function Sparkline({ values, pal }) {
  if (values.length < 2) return null;
  const w = 120, h = 32, nums = values.map(Number);
  const min = Math.min(...nums), max = Math.max(...nums), span = max - min || 1;
  const pts = nums.map((v, i) => [(i / (nums.length - 1)) * (w - 8) + 4, h - 4 - ((v - min) / span) * (h - 8)]);
  const last = pts[pts.length - 1];
  return (
    <svg width={w} height={h} aria-hidden="true">
      <polyline points={pts.map((p) => p.join(',')).join(' ')} fill="none" stroke={pal.spark} strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" />
      <circle cx={last[0]} cy={last[1]} r="4" fill={pal.series[0]} stroke={pal.surface} strokeWidth="2" />
    </svg>
  );
}

/** Stat tiles: one per measure. With a time granularity: latest period, delta vs previous, sparkline. */
export default function NumberView({ resultSet, shape: d, pal }) {
  const rows = resultSet.tablePivot();
  const tiles = d.measures.slice(0, 4).map((m) => {
    const meta = d.measureMeta(m);
    if (!d.td) return { m, meta, value: rows[0]?.[m] };
    const series = rows.map((r) => r[m]);
    const last = rows[rows.length - 1];
    const prev = rows[rows.length - 2];
    const delta = prev && Number(prev[m]) ? (Number(last[m]) - Number(prev[m])) / Math.abs(Number(prev[m])) : null;
    return { m, meta, value: last?.[m], period: last && formatTime(last[d.xKey], d.td.granularity), prevPeriod: prev && formatTime(prev[d.xKey], d.td.granularity), delta, series: series.slice(-12) };
  });
  return (
    <div className="kpi-row">
      {d.dims.length > 0 && <p className="muted small">Number view ignores dimensions; showing the first row.</p>}
      {tiles.map((t) => (
        <div key={t.m} className="kpi">
          <div className="kpi-label">{t.meta.shortTitle || t.m}{t.period ? ` · ${t.period}` : ''}</div>
          <div className="kpi-value">{formatNumber(t.value, t.meta, { compact: true })}</div>
          {t.delta !== null && t.delta !== undefined && (
            <div className="kpi-delta" style={{ color: t.delta >= 0 ? pal.up : pal.down }}>
              {t.delta >= 0 ? '▲' : '▼'} {Math.abs(t.delta * 100).toFixed(1)}% <span className="muted">vs {t.prevPeriod}</span>
            </div>
          )}
          {t.series && <Sparkline values={t.series} pal={pal} />}
        </div>
      ))}
    </div>
  );
}
