import { formatNumber } from '../../../format.js';
import { baseOption, drawingName, tooltipBox } from '../base.js';
import { esc } from '../html.js';
import { pivotRows } from '../shape.js';

const strings = {
  label: 'Heatmap',
  problem: 'Choose one measure and either two dimensions or one grouped time field and one dimension.',
  missing: 'No values to show. Try a different measure or a wider filter.',
  gap: '– no value',
  limit: (x, y, w, h) => `Showing the first ${x} of ${w} columns and ${y} of ${h} rows. Use the table for all.`,
};

// Interpolate between the same two sRGB tokens as the continuous scale. Choose the more legible text colour.
function textColour(colours, fraction) {
  const position = fraction * (colours.length - 1);
  const i = Math.floor(position);
  const a = colours[i], b = colours[i + 1] ?? a;
  const channels = [1, 3, 5].map((start) => {
    const channel = (hex) => parseInt(hex.slice(start, start + 2), 16);
    const v = (channel(a) + (position - i) * (channel(b) - channel(a))) / 255;
    return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  });
  const luminance = 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2];
  return luminance > 0.2 ? '#0b0b0b' : '#ffffff';
}

export default {
  id: 'heatmap', label: strings.label, order: 100, uses: [],
  problem({ measures, dims, grouped }) {
    return measures.length === 1 && dims.length + grouped.length === 2 && grouped.length <= 1 ? null : strings.problem;
  },
  build({ resultSet, shape, pal }) {
    const { categories, series } = pivotRows(resultSet, shape);
    const member = shape.dims.at(-1);
    const order = new Map([...new Set(resultSet.rawData().map((r) => r[member] ?? null))].map((v, i) => [v, i]));
    const rows = series.sort((a, b) => order.get(a.yValues[0]) - order.get(b.yValues[0])).slice(0, 40);
    const cols = categories.map((c, index) => ({ ...c, index }));
    if (shape.td) cols.sort((a, b) => String(a.values[0]).localeCompare(String(b.values[0])));
    const x = cols.slice(0, 60).map((c) => c.label);
    const y = rows.map((s) => s.name);
    const notes = [];
    if (x.length < cols.length || y.length < series.length) notes.push(strings.limit(x.length, y.length, cols.length, series.length));
    const data = [], gaps = [];
    rows.forEach((s, j) => x.forEach((_, i) => {
      const v = s.data[cols[i].index];
      if (v === null) gaps.push([i, j]);
      else data.push([i, j, v]);
    }));
    if (!data.length) return { problem: strings.missing };
    const meta = shape.measureMeta(shape.measures[0]);
    const format = (v) => formatNumber(v, meta, { compact: true });
    const values = data.map((d) => d[2]);
    let min = Math.min(...values), max = Math.max(...values);
    const diverging = min < 0 && max > 0;
    if (diverging) { max = Math.max(-min, max); min = -max; }
    const equal = min === max;
    const middle = pal.ramp[Math.floor(pal.ramp.length / 2)];
    const colours = equal ? [middle, middle] : diverging ? pal.diverging : pal.ramp;
    const labels = x.length <= 12 && y.length <= 12;
    const axis = (ticks) => ({
      type: 'category', data: ticks, splitArea: { show: false }, axisLine: { show: false }, axisTick: { show: false },
      axisLabel: { color: pal.ink2, hideOverlap: true, width: 86, overflow: 'truncate' },
    });
    return {
      name: drawingName(strings.label, shape), notes,
      option: {
        ...baseOption(pal),
        grid: { left: 4, top: 8, right: 12, bottom: gaps.length ? 65 : 42, containLabel: true },
        xAxis: axis(x), yAxis: { ...axis(y), inverse: true },
        visualMap: {
          type: 'continuous', seriesIndex: 0, dimension: 2, min, max: equal ? min + 1 : max,
          orient: 'horizontal', bottom: gaps.length ? 20 : 0, left: 'center', itemHeight: 100, itemWidth: 10,
          text: [equal ? '' : format(max), format(min)], textStyle: { color: pal.ink2 },
          inRange: { color: colours }, calculable: false, hoverLink: false,
        },
        ...(gaps.length ? { graphic: { type: 'text', left: 'center', bottom: 3, style: { text: strings.gap, fill: pal.ink2 } } } : {}),
        tooltip: {
          ...tooltipBox(pal), trigger: 'item',
          formatter: ({ value: [i, j, v] }) => `${esc(x[i])} · ${esc(y[j])}<br/><b>${esc(v == null ? strings.gap : formatNumber(v, meta))}</b>`,
        },
        series: [{
          type: 'heatmap', itemStyle: { borderWidth: 2, borderColor: pal.surface },
          labelLayout: { hideOverlap: true }, label: { show: labels, formatter: (p) => format(p.value[2]) },
          data: labels ? data.map((value) => ({ value, label: { color: textColour(colours, equal ? 0.5 : (value[2] - min) / (max - min)) } })) : data,
        }, ...(gaps.length ? [{ type: 'scatter', symbol: 'rect', symbolSize: [6, 2], itemStyle: { color: pal.ink2 }, data: gaps }] : [])],
      },
    };
  },
};
