// The drawing with a category axis and one value axis: line, area, column, stacked and bar. Each series says itself whether
// it is drawn as bars or as a line, so a chart of both needs nothing more here. No package, no React.
import { formatNumber } from '../../format.js';
import { baseOption, drawingName, firstSeries, MAX_SERIES, tooltipBox } from './base.js';
import { esc } from './html.js';
import { nameSeries, pivotRows, unitOf } from './shape.js';
import { cleanStyle, seriesId } from './options.js';
import { shares } from './shares.js';
import { styleAxes } from './axisStyle.js';

const asPercent = { format: 'percent' };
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
export function cartesian({ categories, series, pal, horizontal = false, stacked = false, area = false, bars = false, percent = false }) {
  const multi = series.length > 1;
  const tip = p => {
    const s = series[p.seriesIndex];
    if (!percent) return formatNumber(p.value, s?.meta);
    return formatNumber(p.value, asPercent) + ' · ' + formatNumber(s?.original[p.dataIndex], s?.meta);
  };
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
          + `<b>${esc(tip(p))}</b></div>`).join('');
      },
    },
    xAxis: horizontal ? valAxis : catAxis,
    yAxis: horizontal ? catAxis : valAxis,
    series: series.map((s, i) => ({
      name: s.name, data: s.data, emphasis: { focus: 'series' }, ...(s.as === 'bar' ? drawBars(s, i) : drawLine(s)),
    })),
  };
}

// An order contains positions only. A renamed series matches its full tuple, never
// its position or its displayed text. Keep raw identities together with the values.
function arrange(series, style) {
  const byId = new Map(style.series?.map(entry => [JSON.stringify(entry.id), entry]));
  const order = style.seriesOrder?.length === series.length ? style.seriesOrder : [...series.keys()];
  const taken = new Set();
  return order.map(i => {
    const s = series[i];
    const entry = byId.get(JSON.stringify(seriesId(s.yValues)));
    const label = entry?.name ?? s.name;
    let name = label;
    // ECharts toggles all series sharing a legend name together.
    for (let n = 2; taken.has(name); n += 1) name = label + ' (' + n + ')';
    taken.add(name);
    return { ...s, name, index: i, slot: entry?.slot };
  });
}

export function styleCartesian({ categories, all, pal, options, stack = 'none', ...look }) {
  const style = cleanStyle(options);
  const { series, notes } = firstSeries(all);
  const ordered = arrange(series, style);
  // Compute totals before the eight-series cut. Never present an incomplete total as 100%.
  const scaled = stack === 'percent' ? shares(all) : null;
  if (scaled?.reason) notes.push(scaled.reason);
  const percent = Boolean(scaled?.series);
  const plotted = percent
    ? ordered.map(s => ({ ...s, original: s.data, data: scaled.series[s.index].data }))
    : ordered;
  const option = cartesian({ categories, series: plotted, pal, stacked: stack !== 'none', percent, ...look });
  if (style.seriesOrder || style.series) {
    // Reserve saved slots first. The remaining series take their usual colors where possible.
    const free = new Set(pal.series.keys());
    for (const s of ordered) if (s.slot && free.delete(s.slot - 1)) s.color = s.slot - 1;
    for (const s of ordered) if (s.color == null && free.delete(s.index)) s.color = s.index;
    const spare = [...free];
    option.color = ordered.map(s => pal.series[s.color ?? spare.shift()]);
  }
  if (stack !== 'none') for (const s of option.series) s.stack = 'total';
  const mixed = new Set(all.map(s => unitOf(s.meta))).size > 1;
  if (style.category || style.value || style.referenceLines || percent) {
    styleAxes(option, style, pal, mixed ? {} : series[0]?.meta || {}, percent);
  }
  option.series.forEach((s, i) => {
    if (style.labels === 'none' || style.labels === 'all' || percent) {
      const show = style.labels === 'all' || (style.labels !== 'none' && s.label?.show);
      s.endLabel = { show: false };
      s.label = show ? {
        show: true, position: look.horizontal ? 'right' : 'top', color: pal.ink, fontSize: 11,
        backgroundColor: pal.surface, padding: [1, 2],
        formatter: p => formatNumber(p.value, percent ? asPercent : ordered[i].meta,
          { compact: style.value?.short ?? true, decimals: style.value?.decimals }),
      } : { show: false };
      if (show) s.labelLayout = { hideOverlap: true };
      if (show && s.type === 'line') s.showSymbol = true;
    }
  });
  const references = percent ? [] : style.referenceLines || [];
  const suffix = references.map(line => ', reference line ' + (line.label || line.value)).join('');
  return { option, notes, suffix, ordered };
}

export function sameForAll({ resultSet, query, shape, pal, options, type, as, kind, stacked, ...look }) {
  const stack = type === 'line' ? 'none' : cleanStyle(options).stack ?? (stacked ? 'normal' : 'none');
  let rows, all, categories;
  if (stack === 'percent' || (shape.td && resultSet.analysis)) {
    // The regular chart pivot substitutes zero even for a missing or masked value.
    const pivot = pivotRows(resultSet, shape);
    categories = pivot.categories.map(c => c.label);
    const cut = query?.limit && resultSet.rawData().length >= query.limit;
    all = pivot.series.map((s, index) => ({
      ...s, as, key: 'series-' + index,
      // Missing rows in a truncated answer might belong to the next page.
      data: resultSet.analysis ? s.data : s.data.map((value, i) => pivot.sent(i, index) ? value : (cut ? null : 0)),
    }));
    rows = pivot.categories.map(({ values }, i) => ({
      xValues: values, ...Object.fromEntries(all.slice(0, MAX_SERIES).map(s => [s.key, s.data[i]])),
    }));
  } else {
    rows = resultSet.chartPivot(shape.pivotConfig);
    categories = rows.map(r => shape.xLabel(r.x));
    // A normal chart only needs values for the series it will draw.
    all = nameSeries(resultSet.seriesNames(shape.pivotConfig), shape).map((s, i) => i >= MAX_SERIES ? s : ({
      ...s, as, data: rows.map(r => r[s.key] == null ? null : Number(r[s.key])),
    }));
  }
  const { ordered, notes, option, suffix } = styleCartesian({ categories, all, pal, options, stack, bars: as === 'bar', ...look });
  return {
    points: { rows, series: ordered },
    option, notes,
    name: drawingName(kind, shape, { drawn: ordered.length, all: all.length }) + suffix,
  };
}
