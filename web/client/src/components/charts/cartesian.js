// The drawing with a category axis and one value axis: line, area, column, stacked and bar. Each series says itself whether
// it is drawn as bars or as a line, so a chart of both needs nothing more here. No package, no React.
import { formatNumber } from '../../format.js';
import { baseOption, drawingName, firstSeries, tooltipBox } from './base.js';
import { esc } from './html.js';
import { nameSeries } from './shape.js';

const compact = (meta) => (v) => formatNumber(v, meta, { compact: true });

/**
 * The ECharts option.
 *   categories  the texts of the category axis
 *   series      [{ name, meta, as: 'bar' | 'line', data }], at most as many as there are colours; data holds a number or null
 *               per category, and null is a gap
 *   horizontal  bars lie on their side, the categories from top to bottom
 *   stacked     the bars of a category stand on each other
 *   area        a wash under each line
 *   bars        what the type draws when there is no series to say it (a result without a row): true for bars
 */
export function cartesian({ categories, series, pal, horizontal = false, stacked = false, area = false, bars = false }) {
  const multi = series.length > 1;
  const hasBars = series.length ? series.some((s) => s.as === 'bar') : bars;
  const catAxis = {
    type: 'category', data: categories,
    axisLine: { lineStyle: { color: pal.axis } }, axisTick: { show: false },
    axisLabel: { color: pal.ink2, hideOverlap: true },
    ...(horizontal ? { inverse: true } : {}),
  };
  const valAxis = {
    type: 'value',
    splitLine: { lineStyle: { color: pal.grid, type: 'solid', width: 1 } },
    axisLabel: { color: pal.ink2, formatter: compact(series[0]?.meta || {}), hideOverlap: true },
  };
  const labelSingle = !multi && categories.length <= 12;

  const drawBars = (s, i) => {
    const top = !stacked || i === series.length - 1;
    return {
      type: 'bar', barMaxWidth: 24,
      ...(stacked ? { stack: 'total' } : {}),
      itemStyle: {
        borderRadius: top ? (horizontal ? [0, 4, 4, 0] : [4, 4, 0, 0]) : 0,
        ...(stacked ? { borderColor: pal.surface, borderWidth: 1 } : {}),
      },
      label: labelSingle
        ? { show: true, position: horizontal ? 'right' : 'top', color: pal.ink2, fontSize: 11, formatter: (p) => compact(s.meta)(p.value) }
        : { show: false },
    };
  };
  const drawLine = (s) => ({
    type: 'line', showSymbol: false, symbolSize: 8, connectNulls: false,
    lineStyle: { width: 2, cap: 'round', join: 'round' },
    itemStyle: { borderColor: pal.surface, borderWidth: 2 },
    ...(area ? { areaStyle: { opacity: 0.1 } } : {}),
    endLabel: !multi ? { show: true, color: pal.ink, fontSize: 11, formatter: (p) => compact(s.meta)(p.value) } : undefined,
  });

  return {
    ...baseOption(pal, { legend: multi }),
    grid: { left: 4, right: horizontal ? 56 : multi || hasBars ? 16 : 56, top: multi ? 36 : 16, bottom: 4, containLabel: true },
    tooltip: {
      ...tooltipBox(pal),
      trigger: 'axis',
      axisPointer: hasBars ? { type: 'shadow', shadowStyle: { color: 'rgba(127,127,127,0.08)' } } : { type: 'line', lineStyle: { color: pal.axis } },
      formatter: (ps) => {
        const points = Array.isArray(ps) ? ps : [ps];
        const head = `<div style="margin-bottom:4px;color:${pal.ink2}">${esc(points[0]?.axisValueLabel)}</div>`;
        return head + points.map((p) => `<div style="display:flex;gap:12px;justify-content:space-between"><span>${p.marker}${esc(p.seriesName)}</span>`
          + `<b>${esc(formatNumber(p.value, series[p.seriesIndex]?.meta))}</b></div>`).join('');
      },
    },
    xAxis: horizontal ? valAxis : catAxis,
    yAxis: horizontal ? catAxis : valAxis,
    series: series.map((s, i) => ({
      name: s.name, data: s.data, emphasis: { focus: 'series' }, ...(s.as === 'bar' ? drawBars(s, i) : drawLine(s)),
    })),
  };
}

/**
 * The answer of `build` for the five types that draw every series in the same way: `as` is 'bar' or 'line', `kind` begins the
 * drawing's name, and `look` holds horizontal, stacked and area. The rows come from the client's chartPivot, which draws a
 * missing value as 0; package 8 of plan 2.6 moves them to pivotRows (shape.js), as every new type has it from the start.
 */
export function sameForAll({ resultSet, shape, pal, as, kind, ...look }) {
  const rows = resultSet.chartPivot(shape.pivotConfig);
  const all = nameSeries(resultSet.seriesNames(shape.pivotConfig), shape);
  const { series, notes } = firstSeries(all);
  return {
    points: { rows, series },
    option: cartesian({
      categories: rows.map((r) => shape.xLabel(r.x)),
      series: series.map((s) => ({
        name: s.name, meta: s.meta, as, data: rows.map((r) => (r[s.key] === null || r[s.key] === undefined ? null : Number(r[s.key]))),
      })),
      pal,
      bars: as === 'bar',
      ...look,
    }),
    notes,
    name: drawingName(kind, shape, { drawn: series.length, all: all.length }),
  };
}
