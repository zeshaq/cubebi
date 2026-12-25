// Axis titles, range and reference lines for a fresh cartesian() option. Mutates and returns it; nothing else is styled.
import { formatNumber } from '../../format.js';

const isFiniteNumber = (v) => typeof v === 'number' && Number.isFinite(v);
const first = (axis) => (Array.isArray(axis) ? axis[0] : axis);
const titleOf = (part) => (typeof part?.title === 'string' && part.title ? part.title : undefined);
const decimalsOf = (value) => (Number.isInteger(value?.decimals) && value.decimals >= 0 && value.decimals <= 4 ? value.decimals : undefined);

export function styleAxes(option, options, pal, meta, percent) {
  if (!option) return option;
  const opts = options || {};
  const valueAxis = first(option.xAxis)?.type === 'value' ? first(option.xAxis) : first(option.yAxis);
  const categoryAxis = valueAxis === first(option.xAxis) ? first(option.yAxis) : first(option.xAxis);
  if (!valueAxis || !categoryAxis) return option;

  // Place titles away from the legend and from the end of the axis, where a
  // dashboard tile would clip them. A negative range must not lift the title into the bars.
  for (const [axis, title] of [[categoryAxis, titleOf(opts.category)], [valueAxis, titleOf(opts.value)]]) {
    if (!title) continue;
    const bottom = axis === first(option.xAxis);
    axis.name = title;
    axis.nameLocation = 'middle';
    axis.nameGap = bottom ? 28 : 16;
    axis.nameTextStyle = { color: pal.ink, fontWeight: 500 };
    axis.nameTruncate = { maxWidth: bottom ? 180 : 120 };
    axis.axisLine = { ...axis.axisLine, onZero: false };
    // Fit the titles as well as the tick labels. Legacy containLabel only
    // reserves space for ticks and cannot follow a changing category width.
    option.grid.containLabel = false;
    option.grid.outerBoundsMode = 'same';
  }

  const value = opts.value || {};
  const decimals = decimalsOf(value);
  const series = Array.isArray(option.series) ? option.series : [];
  const isBarOrStack = series.some((s) => s?.type === 'bar' || s?.stack !== undefined);

  const refs = percent ? [] : (Array.isArray(opts.referenceLines) ? opts.referenceLines : [])
    .filter((r) => r && isFiniteNumber(r.value)).slice(0, 5);

  let min = isFiniteNumber(value.min) ? value.min : undefined;
  let max = isFiniteNumber(value.max) ? value.max : undefined;
  if (min !== undefined && max !== undefined && min >= max) { min = undefined; max = undefined; }
  if (!percent && isBarOrStack) {
    if (min !== undefined && min > 0) min = undefined;
    if (max !== undefined && max < 0) max = undefined;
  }
  if (percent) {
    min = 0; max = 100;
  } else if (refs.length) {
    const low = Math.min(...refs.map(r => r.value));
    const high = Math.max(...refs.map(r => r.value));
    min = min === undefined ? extent => low < extent.min ? Math.min(0, low) : undefined : Math.min(min, low);
    max = max === undefined ? extent => high > extent.max ? Math.max(0, high) : undefined : Math.max(max, high);
  }
  if (min !== undefined) valueAxis.min = min; else delete valueAxis.min;
  if (max !== undefined) valueAxis.max = max; else delete valueAxis.max;

  if (percent) {
    valueAxis.axisLabel = { ...valueAxis.axisLabel, formatter: (v) => `${Number(v).toFixed(decimals ?? 0)}%` };
  } else {
    const fmt = (v) => formatNumber(v, meta, { compact: value.short !== false, ...(decimals !== undefined ? { decimals } : {}) });
    valueAxis.axisLabel = { ...valueAxis.axisLabel, formatter: fmt };
  }

  if (refs.length && series[0]) {
    const key = valueAxis === first(option.xAxis) ? 'xAxis' : 'yAxis';
    valueAxis.show = true;
    const fmt = (v) => formatNumber(v, meta, { compact: value.short !== false, ...(decimals !== undefined ? { decimals } : {}) });
    series[0].markLine = {
      symbol: 'none', silent: true,
      lineStyle: { type: 'dashed', width: 1.5, color: pal?.ink2 },
      label: {
        show: true, color: pal.ink2, position: 'insideEndBottom',
        backgroundColor: pal.surface, padding: [2, 4], overflow: 'truncate', width: 130,
      },
      data: refs.map((r) => {
        const label = typeof r.label === 'string' && r.label ? r.label : undefined;
        return {
          ...(label ? { name: label } : {}),
          [key]: r.value,
          label: {
            show: true, color: pal?.ink2,
            formatter: (p) => (label ? `${label} ` : '') + fmt(isFiniteNumber(p?.value) ? p.value : r.value),
          },
        };
      }),
    };
  }
  return option;
}
