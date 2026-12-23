import { esc } from './html.js';
import { formatNumber } from '../../format.js';

// Keep the baseline geometry and put each selected wedge over its original slice.
// A synthetic "Other" or ambiguous key means we cannot safely align the two results.
export function highlightPie(base, subset) {
  const ring = base.option.series[0];
  const rows = base.points.rows;
  if (ring.data.length !== rows.length || subset.option.series[0].data.length !== subset.points.rows.length) return null;
  const key = row => JSON.stringify(row.xValues);
  const chosen = new Map(subset.points.rows.map((r, i) => [key(r), subset.option.series[0].data[i].value]));
  if (chosen.size !== subset.points.rows.length || new Set(rows.map(key)).size !== rows.length) return null;
  const overlay = [];
  const amounts = [];
  for (const [i, entry] of ring.data.entries()) {
    const id = key(rows[i]);
    const value = chosen.get(id) ?? 0;
    chosen.delete(id);
    if (value < 0 || value > entry.value) return null;
    amounts.push(value);
    overlay.push({ ...entry, value }, { name: entry.name, value: entry.value - value, itemStyle: { opacity: 0 } });
  }
  if (chosen.size) return null;
  const format = value => esc(formatNumber(value, base.points.series[0].meta));
  const tooltip = { ...base.option.tooltip, formatter: p =>
    esc(p.name) + '<br/>Selected ' + format(amounts[p.dataIndex]) + ' / ' + format(p.value) };
  return { ...base, option: { ...base.option, tooltip, series: [
    { ...ring, data: ring.data.map(e => ({ ...e, itemStyle: { ...e.itemStyle, opacity: 0.3 } })) },
    { ...ring, silent: true, label: { show: false }, labelLine: { show: false }, tooltip: { show: false }, data: overlay },
  ] } };
}
