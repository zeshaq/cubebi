import { formatNumber } from '../../../format.js';
import { MAX_SERIES, baseOption, drawingName, legendText, needsCategory, tooltipBox } from '../base.js';
import { esc } from '../html.js';
import { nameSeries } from '../shape.js';

const strings = {
  label: 'Donut',
  kind: 'Donut chart',
  other: 'Other',
  noData: 'No data for this chart.',
  slices: (n) => (n === 1 ? '1 slice' : `${n} slices`),
  firstOf: (n) => `the first of ${n} series`,
};

/** The slices, the largest first; from the ninth category on the smallest become one, "Other". */
function slicesOf(rows, key, xLabel, pal) {
  const value = (row) => Number(row[key]) || 0;
  const sorted = [...rows].sort((a, b) => value(b) - value(a));
  // Keep the same raw rows as the individual slices. The lump has no row at its index.
  const individual = sorted.length > MAX_SERIES ? sorted.slice(0, MAX_SERIES - 1) : sorted;
  const data = individual.map((row) => ({ name: xLabel(row.x), value: value(row) }));
  if (sorted.length > MAX_SERIES) {
    const rest = sorted.slice(MAX_SERIES - 1).reduce((t, row) => t + value(row), 0);
    data.push({ name: strings.other, value: rest });
  }
  // A slice's colour follows its name, not its size.
  const alpha = data.map((x) => x.name).filter((n) => n !== strings.other).sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  return {
    rows: individual,
    data: data.map((x) => ({ ...x, itemStyle: { color: x.name === strings.other ? pal.axis : pal.series[alpha.indexOf(x.name)] } })),
  };
}

export default {
  id: 'pie',
  label: strings.label,
  order: 80,
  uses: [],
  problem: needsCategory,
  build({ resultSet, shape, pal }) {
    const all = nameSeries(resultSet.seriesNames(shape.pivotConfig), shape);
    if (!all.length) return { problem: strings.noData };
    const [s] = all; // a ring shows one series
    const { data, rows } = slicesOf(resultSet.chartPivot(shape.pivotConfig), s.key, shape.xLabel, pal);
    const base = baseOption(pal, { legend: all.length > 1 });
    const total = data.reduce((t, x) => t + x.value, 0) || 1;
    return {
      points: { rows, series: [s] },
      option: {
        ...base,
        // With one series base.legend holds nothing but show: false: the text colour is given here too.
        legend: { ...base.legend, ...legendText(pal), show: true, type: 'scroll', orient: 'vertical', right: 0, top: 'middle' },
        tooltip: {
          ...tooltipBox(pal), trigger: 'item',
          formatter: (p) => `${p.marker}${esc(p.name)}<br/><b>${esc(formatNumber(p.value, s.meta))}</b> · ${((p.value / total) * 100).toFixed(1)}%`,
        },
        series: [{
          type: 'pie', radius: ['52%', '78%'], center: ['38%', '52%'], data,
          itemStyle: { borderColor: pal.surface, borderWidth: 2 },
          label: { show: false },
          emphasis: { scale: true, scaleSize: 4 },
        }],
      },
      notes: [],
      name: drawingName(strings.kind, shape, {
        measures: [s.measure],
        counts: [strings.slices(data.length), ...(all.length > 1 ? [strings.firstOf(all.length)] : [])],
      }),
    };
  },
};
