import { formatNumber } from '../../../format.js';
import { baseOption, drawingName, tooltipBox } from '../base.js';
import { esc } from '../html.js';
import { toNumber, unitOf } from '../shape.js';

const MAX_STAGES = 20;

const strings = {
  label: 'Funnel',
  kind: 'Funnel chart',
  shape: 'Choose one measure by one dimension, or two to eight measures without a grouping.',
  units: 'Choose measures with the same unit for all stages.',
  negative: 'Stage sizes cannot be negative. Choose a non-negative measure.',
  missing: 'No stage has a value. Try another measure or a wider filter.',
  limit: (n) => `Showing the first 20 of ${n} stages. Use the table for all.`,
  first: 'of the first stage', previous: 'of the previous stage',
  stages: (n) => `${n} ${n === 1 ? 'stage' : 'stages'}`,
};

function share(value, divisor) {
  if (value === null || !divisor) return '';
  const percentage = value / divisor * 100;
  return Number.isFinite(percentage) ? `${percentage.toFixed(1)}%` : '';
}

export default {
  id: 'funnel', label: strings.label, order: 120, uses: [],
  problem({ measures, dims, grouped, measureMeta }) {
    if (grouped.length) return strings.shape;
    if (dims.length === 1 && measures.length === 1) return null;
    if (dims.length || measures.length < 2 || measures.length > 8) return strings.shape;
    return new Set(measures.map((m) => unitOf(measureMeta(m)))).size === 1 ? null : strings.units;
  },
  build({ shape, resultSet, pal }) {
    const rows = resultSet.rawData();
    if (!rows.length) return { problem: strings.missing };
    const { dims, measures, measureMeta } = shape;
    const all = dims.length
      ? rows.map((r) => ({ name: r[dims[0]] === '' ? '[Empty string]' : String(r[dims[0]] ?? '∅'), value: toNumber(r[measures[0]]), meta: measureMeta(measures[0]) }))
      : measures.map((m) => ({ name: measureMeta(m).shortTitle || m, value: toNumber(rows[0][m]), meta: measureMeta(m) }));
    if (all.some((s) => s.value < 0)) return { problem: strings.negative };
    const stages = all.slice(0, MAX_STAGES);
    if (stages.every((s) => s.value === null)) return { problem: strings.missing };
    const max = Math.max(0, ...stages.map((s) => s.value ?? 0));
    const axis = {
      type: 'category', inverse: true, axisTick: { show: false }, axisLine: { show: false },
      axisLabel: { color: pal.ink2, interval: 0, width: 90, overflow: 'truncate' },
    };
    return {
      notes: all.length > MAX_STAGES ? [strings.limit(all.length)] : [],
      name: drawingName(strings.kind, shape, { counts: [strings.stages(stages.length)] }),
      option: {
        ...baseOption(pal),
        grid: { left: 4, right: 4, top: 8, bottom: 8, containLabel: true },
        xAxis: { type: 'value', min: 0, max: max || 1, show: false },
        yAxis: [
          { ...axis, data: stages.map((s) => s.name) },
          { ...axis, position: 'right', axisLabel: { color: pal.ink, interval: 0 },
            data: stages.map((s) => [formatNumber(s.value, s.meta, { compact: true }), share(s.value, stages[0].value)].filter(Boolean).join(' · ')) },
        ],
        tooltip: {
          ...tooltipBox(pal), trigger: 'item',
          formatter: ({ dataIndex: i }) => {
            const { name, value, meta } = stages[i];
            const first = share(value, stages[0].value), previous = share(value, stages[i - 1]?.value);
            return [`${esc(name)}: <b>${esc(formatNumber(value, meta))}</b>`, first && `${first} ${strings.first}`,
              previous && `${previous} ${strings.previous}`].filter(Boolean).join('<br/>');
          },
        },
        series: [
          { type: 'bar', stack: 'funnel', silent: true, itemStyle: { color: 'transparent' }, barMaxWidth: 24,
            data: stages.map((s) => s.value === null ? 0 : (max - s.value) / 2) },
          { type: 'bar', stack: 'funnel', barMaxWidth: 24, itemStyle: { borderRadius: 4 },
            data: stages.map((s, i) => ({ value: s.value, itemStyle: { color: stages.length <= 5 ? pal.steps[i] : pal.series[0] } })) },
        ],
      },
    };
  },
};
