import { formatNumber } from '../../../format.js';
import { numberTiles } from '../number.js';

function Sparkline({ values, pal }) {
  // Keep the slots of hidden and empty values, with a break in the stroke at each gap.
  const present = values.filter((v) => v !== null);
  if (present.length < 2) return null;
  const w = 144, h = 36;
  const min = Math.min(...present), max = Math.max(...present);
  const points = values.map((v, i) => v === null ? null : [
    (i / (values.length - 1)) * (w - 10) + 5,
    max === min ? h / 2 : h - 5 - ((v - min) / (max - min)) * (h - 10),
  ]);
  const path = points.map((point, i) => point && `${points[i - 1] ? 'L' : 'M'}${point.join(',')}`).join(' ');
  return (
    <svg className="kpi-trend" width={w} height={h} viewBox={`0 0 ${w} ${h}`} aria-hidden="true">
      <path d={path} fill="none" stroke={pal.spark} strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" />
      {points.map((point, i) => {
        if (!point) return null;
        const latest = i === points.length - 1;
        if (!latest && (points[i - 1] || points[i + 1])) return null;
        return <circle key={i} cx={point[0]} cy={point[1]} r={latest ? 4 : 2} fill={pal.spark} stroke={pal.surface} strokeWidth="1" />;
      })}
    </svg>
  );
}

/** Stat tiles: one per measure. With a time granularity: latest period, delta vs previous, sparkline. */
export default function NumberView({ resultSet, shape: d, query, options, pal }) {
  const rows = resultSet.rawData?.() ?? resultSet.tablePivot();
  const tiles = numberTiles(rows, d, options.kpi, query.timezone, new Date(), resultSet.query?.());
  const direction = options.kpi?.better === 'down' ? -1 : 1;
  return (
    <div className="kpi-row">
      {d.measures.length > 4 && <p className="muted small">Showing the first four measures.</p>}
      {(d.dims.length > 0 || d.grouped.length > 1) && <p className="muted small">Number view ignores dimensions; showing the first row.</p>}
      {tiles.map((t) => (
        <div key={t.m} className="kpi">
          <div className="kpi-label">{t.meta.shortTitle || t.m}{t.period ? ` · ${t.period}` : ''}</div>
          <div className="kpi-value" title={formatNumber(t.value, t.meta)}>{formatNumber(t.value, t.meta, { compact: true })}</div>
          {t.note && <div className="muted small">{t.note}</div>}
          {t.delta !== undefined && (
            <div className="kpi-delta" style={{ color: direction * t.delta > 0 ? pal.up : direction * t.delta < 0 ? pal.down : pal.ink2 }}>
              {t.delta === 0 ? 'No change' : <><span className="visually-hidden">{t.delta > 0 ? 'Up ' : 'Down '}</span><span aria-hidden="true">{t.delta > 0 ? '▲' : '▼'}</span> {Math.abs(t.delta).toFixed(1)}{t.points ? ' pts' : '%'}</>} <span className="muted">vs {t.prevPeriod}</span>
            </div>
          )}
          {t.series && <Sparkline values={t.series} pal={pal} />}
        </div>
      ))}
    </div>
  );
}
