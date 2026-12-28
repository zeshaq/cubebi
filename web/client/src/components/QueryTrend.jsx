import { useRef, useState } from 'react';

const when = (at) => new Date(at).toISOString().slice(5, 19).replace('T', ' ');

// Rolling buckets start at the snapshot's minute and second offset, even for a day.
export default function QueryTrend({ series, hours }) {
  const refs = useRef([]);
  const peak = Math.max(...series.map(p => p.total));
  const busiest = series.findIndex(p => p.total === peak);
  const [selected, select] = useState(null);
  if (!(peak > 0)) return null;
  const index = series.findIndex(p => p.at === selected);
  const active = index < 0 ? busiest : index;
  const point = series[active];
  const step = hours === 1 ? 'minute' : hours === 24 ? 'hour' : 'day';
  const move = (event, i) => {
    const target = { ArrowLeft: i - 1, ArrowRight: i + 1, Home: 0, End: series.length - 1 }[event.key];
    if (target === undefined) return;
    event.preventDefault();
    refs.current[Math.max(0, Math.min(series.length - 1, target))].focus();
  };
  const describe = p => `${when(p.at)} UTC · Queries ${p.total} · Errors ${p.errors}`;
  return (
    <div className="query-trend">
      <div className="trend-key small">
        <span>Per {step}</span><span>Successful</span><span>Errors</span>
      </div>
      <div className="trend-bars" role="group" aria-label="Select an interval with the left and right arrow keys">
        {series.map((p, i) => (
          <button type="button" key={p.at} ref={el => { refs.current[i] = el; }}
            aria-label={describe(p)} aria-pressed={i === active} tabIndex={i === active ? 0 : -1}
            onKeyDown={e => move(e, i)} onFocus={() => select(p.at)} onClick={() => select(p.at)}
            onMouseEnter={() => select(p.at)}>
            <span style={{ height: (p.total - p.errors) / peak * 100 + '%' }} />
            <span style={{ height: p.errors / peak * 100 + '%' }} />
          </button>
        ))}
      </div>
      <div className="trend-axis small muted">
        {[...new Set([0, Math.floor(series.length / 2), series.length - 1])].map(i =>
          <span key={i}>{hours === 168 ? when(series[i].at).slice(0, 5) : when(series[i].at).slice(6, 11)}</span>)}
      </div>
      <p className="small" role="status">{active === busiest ? 'Peak' : 'Selected'} · {describe(point)}</p>
    </div>
  );
}
