import { useEffect, useMemo, useRef } from 'react';
import * as echarts from 'echarts';
import { PALETTE, MAX_SERIES, useMode } from '../theme.js';
import { formatNumber, formatTime } from '../format.js';
import EmptyState from '../ui/EmptyState.jsx';

export const VIZ_TYPES = [
  { id: 'table', label: 'Table' },
  { id: 'kpi', label: 'Number' },
  { id: 'line', label: 'Line' },
  { id: 'area', label: 'Area' },
  { id: 'bar', label: 'Column' },
  { id: 'stacked', label: 'Stacked' },
  { id: 'hbar', label: 'Bar' },
  { id: 'pie', label: 'Donut' },
];

const FONT = 'system-ui, -apple-system, "Segoe UI", sans-serif';
// Tooltip formatters return HTML strings, so every value that comes from data must be escaped.
const esc = (v) => echarts.format.encodeHTML(String(v ?? ''));

/** Work out the pivot shape and labels for a query + result set. */
export function describe(resultSet, query) {
  const ann = resultSet.annotation();
  const td = (query.timeDimensions || []).find((t) => t.granularity);
  const dims = query.dimensions || [];
  const measures = query.measures || [];
  const xKey = td ? `${td.dimension}.${td.granularity}` : dims[0];
  const pivotConfig = td
    ? { x: [xKey], y: [...dims, 'measures'] }
    : { x: dims.length ? [dims[0]] : [], y: [...dims.slice(1), 'measures'] };
  const measureMeta = (k) => ann.measures[k] || {};
  const xLabel = (v) => (td ? formatTime(v, td.granularity) : v ?? '∅');
  return { ann, td, dims, measures, xKey, pivotConfig, measureMeta, xLabel };
}

function seriesFrom(resultSet, d) {
  const all = resultSet.seriesNames(d.pivotConfig);
  // Sort by name so a given entity keeps the same colour slot regardless of row order.
  const named = all.map((s) => ({ s, sortKey: s.yValues.map((v) => v ?? '').join('\u0000') }))
    .sort((a, b) => a.sortKey.localeCompare(b.sortKey, undefined, { numeric: true }))
    .map((x) => x.s);
  return {
    truncated: named.length > MAX_SERIES ? named.length : 0,
    series: named.slice(0, MAX_SERIES).map((s) => {
      const mKey = s.yValues[s.yValues.length - 1];
      const dimParts = s.yValues.slice(0, -1).map((v) => v ?? '∅');
      const mTitle = d.measureMeta(mKey).shortTitle || mKey;
      const name = dimParts.length ? (d.measures.length > 1 ? `${dimParts.join(', ')} · ${mTitle}` : dimParts.join(', ')) : mTitle;
      return { key: s.key, name, meta: d.measureMeta(mKey) };
    }),
  };
}

function buildOption(resultSet, query, type, pal) {
  const d = describe(resultSet, query);
  const rows = resultSet.chartPivot(d.pivotConfig);
  const { series, truncated } = seriesFrom(resultSet, d);
  const multi = series.length > 1;
  const surface = pal.surface;
  const unitMeta = series[0]?.meta || {};
  const fmtAxis = (v) => formatNumber(v, unitMeta, { compact: true });
  const tooltipBase = {
    backgroundColor: surface,
    borderColor: pal.grid,
    textStyle: { color: pal.ink, fontFamily: FONT, fontSize: 12 },
    extraCssText: 'box-shadow: 0 2px 8px rgba(0,0,0,.12); border-radius: 6px;',
  };
  const legendText = { textStyle: { color: pal.ink2 }, pageTextStyle: { color: pal.ink2 } };
  const base = {
    color: pal.series,
    backgroundColor: 'transparent',
    textStyle: { fontFamily: FONT, color: pal.ink2 },
    animationDuration: 250,
    legend: multi
      ? { top: 0, left: 0, type: 'scroll', icon: 'roundRect', itemWidth: 10, itemHeight: 10, ...legendText }
      : { show: false },
  };

  if (type === 'pie') {
    const s = series[0];
    const sorted = rows.map((r) => ({ name: d.xLabel(r.x), value: Number(r[s.key]) || 0 })).sort((a, b) => b.value - a.value);
    let data = sorted;
    if (sorted.length > MAX_SERIES) {
      const rest = sorted.slice(MAX_SERIES - 1).reduce((t, x) => t + x.value, 0);
      data = [...sorted.slice(0, MAX_SERIES - 1), { name: 'Other', value: rest }];
    }
    const alpha = data.map((x) => x.name).filter((n) => n !== 'Other').sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
    data = data.map((x) => ({ ...x, itemStyle: { color: x.name === 'Other' ? pal.axis : pal.series[alpha.indexOf(x.name)] } }));
    const total = data.reduce((t, x) => t + x.value, 0) || 1;
    return {
      ...base,
      // A donut has one series, so base.legend holds nothing but show: false: the text colour is given here too.
      legend: { ...base.legend, ...legendText, show: true, type: 'scroll', orient: 'vertical', right: 0, top: 'middle' },
      tooltip: {
        ...tooltipBase, trigger: 'item',
        formatter: (p) => `${p.marker}${esc(p.name)}<br/><b>${esc(formatNumber(p.value, s.meta))}</b> · ${((p.value / total) * 100).toFixed(1)}%`,
      },
      series: [{
        type: 'pie', radius: ['52%', '78%'], center: ['38%', '52%'], data,
        itemStyle: { borderColor: surface, borderWidth: 2 },
        label: { show: false },
        emphasis: { scale: true, scaleSize: 4 },
      }],
    };
  }

  const horizontal = type === 'hbar';
  const isBar = ['bar', 'stacked', 'hbar'].includes(type);
  const cats = rows.map((r) => d.xLabel(r.x));
  const catAxis = {
    type: 'category', data: cats,
    axisLine: { lineStyle: { color: pal.axis } }, axisTick: { show: false },
    axisLabel: { color: pal.ink2, hideOverlap: true },
    ...(horizontal ? { inverse: true } : {}),
  };
  const valAxis = {
    type: 'value',
    splitLine: { lineStyle: { color: pal.grid, type: 'solid', width: 1 } },
    axisLabel: { color: pal.ink2, formatter: fmtAxis, hideOverlap: true },
  };
  const labelSingle = !multi && rows.length <= 12;

  const out = series.map((s, i) => {
    const data = rows.map((r) => (r[s.key] === null || r[s.key] === undefined ? null : Number(r[s.key])));
    const common = { name: s.name, data, emphasis: { focus: 'series' } };
    if (isBar) {
      const top = type !== 'stacked' || i === series.length - 1;
      const radius = horizontal ? [0, 4, 4, 0] : [4, 4, 0, 0];
      return {
        ...common, type: 'bar', barMaxWidth: 24,
        ...(type === 'stacked' ? { stack: 'total' } : {}),
        itemStyle: {
          borderRadius: top ? radius : 0,
          ...(type === 'stacked' ? { borderColor: surface, borderWidth: 1 } : {}),
        },
        label: labelSingle
          ? { show: true, position: horizontal ? 'right' : 'top', color: pal.ink2, fontSize: 11, formatter: (p) => formatNumber(p.value, s.meta, { compact: true }) }
          : { show: false },
      };
    }
    return {
      ...common, type: 'line', showSymbol: false, symbolSize: 8, connectNulls: false,
      lineStyle: { width: 2, cap: 'round', join: 'round' },
      itemStyle: { borderColor: surface, borderWidth: 2 },
      ...(type === 'area' ? { areaStyle: { opacity: 0.1 } } : {}),
      endLabel: !multi ? { show: true, color: pal.ink, fontSize: 11, formatter: (p) => formatNumber(p.value, s.meta, { compact: true }) } : undefined,
    };
  });

  return {
    ...base,
    grid: { left: 4, right: horizontal ? 56 : multi || isBar ? 16 : 56, top: multi ? 36 : 16, bottom: 4, containLabel: true },
    tooltip: {
      ...tooltipBase,
      trigger: 'axis',
      axisPointer: isBar ? { type: 'shadow', shadowStyle: { color: 'rgba(127,127,127,0.08)' } } : { type: 'line', lineStyle: { color: pal.axis } },
      formatter: (ps) => {
        const list = Array.isArray(ps) ? ps : [ps];
        const head = `<div style="margin-bottom:4px;color:${pal.ink2}">${esc(list[0]?.axisValueLabel)}</div>`;
        return head + list.map((p) => {
          const s = series[p.seriesIndex];
          return `<div style="display:flex;gap:12px;justify-content:space-between"><span>${p.marker}${esc(p.seriesName)}</span><b>${esc(formatNumber(p.value, s?.meta))}</b></div>`;
        }).join('');
      },
    },
    xAxis: horizontal ? valAxis : catAxis,
    yAxis: horizontal ? catAxis : valAxis,
    series: out,
    _truncated: truncated,
  };
}

function EChart({ option, height }) {
  const el = useRef(null);
  const inst = useRef(null);
  useEffect(() => {
    inst.current = echarts.init(el.current, null, { renderer: 'svg' });
    const ro = new ResizeObserver(() => inst.current?.resize());
    ro.observe(el.current);
    return () => { ro.disconnect(); inst.current?.dispose(); inst.current = null; };
  }, []);
  useEffect(() => {
    const { _truncated, ...opt } = option;
    inst.current?.setOption(opt, true);
  }, [option]);
  return <div ref={el} style={{ width: '100%', height }} />;
}

export function DataTable({ resultSet, query, maxRows = 1000 }) {
  const d = describe(resultSet, query);
  const cols = resultSet.tableColumns();
  const rows = resultSet.tablePivot();
  const cell = (c, v) => {
    if (c.type === 'time') return formatTime(v, c.key.split('.').pop());
    if (c.type === 'number') return formatNumber(v, d.ann.measures[c.key] || d.ann.dimensions[c.key] || {});
    return v ?? '∅';
  };
  return (
    <div className="table-wrap">
      <table className="data-table">
        <thead>
          <tr>{cols.map((c) => <th key={c.key} className={c.type === 'number' ? 'num' : ''}>{c.shortTitle || c.title}</th>)}</tr>
        </thead>
        <tbody>
          {rows.slice(0, maxRows).map((r, i) => (
            <tr key={i}>{cols.map((c) => <td key={c.key} className={c.type === 'number' ? 'num' : ''}>{cell(c, r[c.dataIndex])}</td>)}</tr>
          ))}
        </tbody>
      </table>
      {rows.length > maxRows && <p className="muted small">Showing {maxRows} of {rows.length} rows.</p>}
    </div>
  );
}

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
function Kpi({ resultSet, query, pal }) {
  const d = describe(resultSet, query);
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

export default function Chart({ resultSet, query, type = 'table', height = 360 }) {
  const mode = useMode();
  const pal = PALETTE[mode];
  const hasMeasure = (query.measures || []).length > 0;
  const needsX = !['table', 'kpi'].includes(type);
  const hasX = (query.dimensions || []).length > 0 || (query.timeDimensions || []).some((t) => t.granularity);
  const option = useMemo(
    () => (needsX && hasMeasure && hasX ? buildOption(resultSet, query, type, pal) : null),
    [resultSet, query, type, pal, needsX, hasMeasure, hasX],
  );

  if (type === 'table') return <DataTable resultSet={resultSet} query={query} />;
  if (!hasMeasure) return <EmptyState message="Pick at least one measure to chart." />;
  if (type === 'kpi') return <Kpi resultSet={resultSet} query={query} pal={pal} />;
  if (!hasX) return <EmptyState message="Add a dimension or a time granularity for this chart type." />;
  return (
    <div>
      <EChart option={option} height={height} />
      {option._truncated > 0 && (
        <p className="muted small">Showing the first {MAX_SERIES} of {option._truncated} series. Filter, or use the table view for all.</p>
      )}
    </div>
  );
}
