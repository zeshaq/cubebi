// Highlighting a filtered result over its baseline: pure, no package and no React. Takes two drawings of
// whatToDraw (registryRules.js) for the same cartesian chart, baseline first and filtered second, and answers
// a new drawing {...base, option} in which the baseline series are dimmed and the filtered series that match
// a baseline series are overlaid at full opacity. Matching is by the raw values, never by place: a row by
// its points.rows xValues and a series by its points.series yValues, with null kept apart from '' and from
// a missing value. Answers null for anything that is not such a pair. Neither drawing is changed.
const DIM = 0.25;

const isObject = (v) => Boolean(v) && typeof v === 'object' && !Array.isArray(v);
const keyOf = (values) => JSON.stringify(values.map((v) => (v === undefined ? null : v)));

function categoryAxisOf(option) {
  const axes = [['xAxis', option?.xAxis], ['yAxis', option?.yAxis]];
  if (axes.some(([, axis]) => axis !== undefined && !isObject(axis))) return null;
  const category = axes.find(([, axis]) => axis?.type === 'category');
  const value = axes.find(([, axis]) => axis?.type === 'value');
  if (!category || !value || category === value) return null;
  if (!Array.isArray(category[1].data)) return null;
  return { name: category[0], data: category[1].data };
}

function checked(drawing) {
  if (!isObject(drawing) || !isObject(drawing.option) || !isObject(drawing.points)) return null;
  const { option, points } = drawing;
  if (!Array.isArray(option.series) || !option.series.length) return null;
  if (!Array.isArray(points.rows) || !Array.isArray(points.series)) return null;
  if (points.series.length !== option.series.length) return null;
  if (option.series.some((s) => !isObject(s) || (s.type !== 'bar' && s.type !== 'line') || !Array.isArray(s.data))) return null;
  if (option.series.some((s) => s.data.length !== points.rows.length)) return null;
  const axis = categoryAxisOf(option);
  if (!axis || axis.data.length !== points.rows.length) return null;
  if (points.rows.some((row) => !isObject(row) || !Array.isArray(row.xValues))) return null;
  if (points.series.some((s) => !isObject(s) || !Array.isArray(s.yValues))) return null;
  if (new Set(points.rows.map((row) => keyOf(row.xValues))).size !== points.rows.length) return null;
  if (new Set(points.series.map((s) => keyOf(s.yValues))).size !== points.series.length) return null;
  return { option, points, axis };
}

function dimmed(series) {
  return {
    ...series,
    data: [...series.data],
    opacity: DIM,
    itemStyle: { ...(isObject(series.itemStyle) ? series.itemStyle : {}), opacity: DIM },
    ...(isObject(series.lineStyle) ? { lineStyle: { ...series.lineStyle, opacity: DIM } } : {}),
    ...(isObject(series.label) ? { label: { ...series.label, show: false } } : {}),
    ...(isObject(series.endLabel) ? { endLabel: { ...series.endLabel, show: false } } : {}),
  };
}

function overlay(template, data, colour) {
  const out = {
    ...template,
    data,
    opacity: 1,
    silent: true,
    z: 10,
    emphasis: { disabled: true },
    tooltip: { show: false },
    itemStyle: { ...(isObject(template.itemStyle) ? template.itemStyle : {}), opacity: 1 },
    ...(isObject(template.lineStyle) ? { lineStyle: { ...template.lineStyle, opacity: 1 } } : {}),
    ...(isObject(template.areaStyle) ? { areaStyle: { ...template.areaStyle } } : {}),
    ...(isObject(template.label) ? { label: { ...template.label } } : {}),
    ...(isObject(template.endLabel) ? { endLabel: { ...template.endLabel } } : {}),
  };
  if (typeof colour === 'string') {
    out.itemStyle = { ...out.itemStyle, color: colour };
    if (isObject(out.lineStyle)) out.lineStyle = { ...out.lineStyle, color: colour };
  }
  if (template.type === 'bar') {
    if (typeof template.stack === 'string' && template.stack) out.stack = `${template.stack}-highlight`;
    else out.barGap = '-100%';
  }
  return out;
}

function valueOf(row, series) {
  if (Array.isArray(row.yValuesArray)) {
    const hit = row.yValuesArray.find(([yValues]) => Array.isArray(yValues) && keyOf(yValues) === keyOf(series.yValues));
    if (hit) {
      const v = Array.isArray(hit) ? hit[1] : undefined;
      if (v === null || v === undefined) return null;
      const n = Number(v);
      return Number.isFinite(n) ? n : null;
    }
    return null;
  }
  const keys = typeof series.key === 'string' && series.key
    ? [series.key]
    : [...new Set([
        series.yValues.join(','),
        series.yValues.map((v) => (v ?? '∅')).join(','),
        series.yValues.map((v) => (v ?? '')).join(','),
      ])];
  for (const k of keys) {
    if (Object.hasOwn(row, k)) {
      const v = row[k];
      if (v === null || v === undefined) return null;
      const n = Number(v);
      return Number.isFinite(n) ? n : null;
    }
  }
  return null;
}

export function highlightDrawing(base, subset) {
  const b = checked(base);
  const s = checked(subset);
  if (!b || !s || b.axis.name !== s.axis.name) return null;
  // The subset must be the same kind of chart: a matched series keeps its bar/line type.
  if (s.points.series.length !== s.option.series.length && s.option.series.some((series) => !isObject(series) || (series.type !== 'bar' && series.type !== 'line'))) return null;

  const subsetRows = new Map(s.points.rows.map((row) => [keyOf(row.xValues), row]));
  const subsetSeries = new Map(s.points.series.map((series) => [keyOf(series.yValues), series]));

  const overlays = [];
  b.option.series.forEach((template, i) => {
    const match = subsetSeries.get(keyOf(b.points.series[i].yValues));
    if (!match) return;
    const subsetIndex = s.points.series.indexOf(match);
    if (subsetIndex >= 0 && subsetIndex < s.option.series.length && s.option.series[subsetIndex].type !== template.type) return;
    const data = b.points.rows.map((row) => {
      const subRow = subsetRows.get(keyOf(row.xValues));
      return subRow ? valueOf(subRow, match) : null;
    });
    overlays.push(overlay(template, data, Array.isArray(b.option.color) ? b.option.color[i] : undefined));
  });
  if (!overlays.length) return null;

  const option = { ...b.option, series: [...b.option.series.map(dimmed), ...overlays] };
  if (isObject(b.option.tooltip) && typeof b.option.tooltip.formatter === 'function') {
    const format = b.option.tooltip.formatter;
    const count = b.option.series.length;
    option.tooltip = {
      ...b.option.tooltip,
      formatter: (params, ticket) => {
        const list = Array.isArray(params) ? params : [params];
        const baseOnly = list.filter((p) => p && Number.isInteger(p.seriesIndex) && p.seriesIndex < count);
        if (!baseOnly.length) return '';
        return format(Array.isArray(params) ? baseOnly : baseOnly[0], ticket);
      },
    };
  }
  return { ...base, option };
}
