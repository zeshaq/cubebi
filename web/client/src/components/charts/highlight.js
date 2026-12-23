// Colour the selected fraction inside each original bar. Preserving a single
// series per measure keeps grouped bars, stacks and click targets aligned.
const key = tuple => JSON.stringify(tuple.map(value => value === undefined ? [] : [value]));

function index(drawing) {
  const { rows, series } = drawing?.points || {};
  const bars = drawing?.option?.series;
  if (!rows?.length || !series?.length || bars?.length !== series.length ||
      bars.some(s => s.type !== 'bar' || s.data?.length !== rows.length) ||
      rows.some(r => !Array.isArray(r.xValues)) || series.some(s => !Array.isArray(s.yValues))) return null;
  const x = new Map(rows.map((r, i) => [key(r.xValues), i]));
  const y = new Map(series.map((s, i) => [key(s.yValues), i]));
  return x.size === rows.length && y.size === series.length ? { x, y, bars } : null;
}

function fill(color, fraction, horizontal) {
  if (fraction === 0) return { color, opacity: 0.25 };
  if (fraction === 1) return { color };
  const rgb = [1, 3, 5].map(i => parseInt(color.slice(i, i + 2), 16));
  const dim = 'rgba(' + rgb.join(',') + ',0.25)';
  return { color: {
    type: 'linear', x: 0, y: horizontal ? 0 : 1, x2: horizontal ? 1 : 0, y2: 0,
    colorStops: [{ offset: 0, color }, { offset: fraction, color },
      { offset: fraction, color: dim }, { offset: 1, color: dim }],
  } };
}

export function highlightDrawing(base, subset) {
  const all = index(base);
  const part = index(subset);
  if (!all || !part || [...part.x.keys()].some(k => !all.x.has(k)) ||
      [...part.y.keys()].some(k => !all.y.has(k))) return null;
  const { option } = base;
  const horizontal = option.yAxis.type === 'category';
  const series = [];
  for (const [id, i] of all.y) {
    const template = all.bars[i];
    const chosen = part.bars[part.y.get(id)];
    const color = option.color?.[i % option.color.length];
    if (!/^#[0-9a-f]{6}$/i.test(color)) return null;
    const data = [];
    for (const [row, j] of all.x) {
      const value = template.data[j];
      const selected = chosen?.data[part.x.get(row)] ?? 0;
      if (!Number.isFinite(selected) || selected < 0 || selected > value ||
          (value != null && (!Number.isFinite(value) || value < 0))) return null;
      data.push({ value, selected, itemStyle: fill(color, value ? selected / value : 0, horizontal) });
    }
    series.push({ ...template, data });
  }
  const tooltip = { ...option.tooltip, formatter(params) {
    const points = Array.isArray(params) ? params : [params];
    const format = option.tooltip.formatter;
    return 'Selected' + format(points.map(p => ({ ...p, value: p.data.selected }))) + 'Total' + format(points);
  } };
  return { ...base, option: { ...option, series, tooltip } };
}
