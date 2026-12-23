import { formatNumber, formatTime } from '../../../format.js';
import { baseOption, drawingName, tooltipBox } from '../base.js';
import { esc } from '../html.js';
import { toNumber } from '../shape.js';

const MAX_POINTS = 2000;
const MAX_COLOURS = 3;

const strings = {
  label: 'Scatter',
  kind: 'Scatter chart',
  noData: 'No row has both values. Try different measures or a wider filter.',
  twoMeasures: 'Pick exactly two measures for a scatter chart: one across and one up.',
  noDimension: 'Add a dimension or a time granularity for this chart type.',
  points: (n) => (n === 1 ? '1 point' : `${n} points`),
  missing: (n) => `${n} ${n === 1 ? 'row' : 'rows'} with a missing value ${n === 1 ? 'was' : 'were'} left out.`,
  tooManyColours: (title, n) => `Colour by ${title} is not shown: it has ${n} values, more than the three a scatter chart colours by.`,
  truncated: (drawn, all) => `Showing the first ${drawn} of ${all} points.`,
};

function problem(shape) {
  if ((shape?.measures?.length ?? 0) !== 2) return strings.twoMeasures;
  if (!shape?.dims?.length && !shape?.grouped?.length && !shape?.td) return strings.noDimension;
  return null;
}

const compact = (meta) => (v) => formatNumber(v, meta, { compact: true });

export default {
  id: 'scatter',
  label: strings.label,
  order: 90,
  uses: [],
  problem,
  build({ resultSet, shape, pal }) {
    const rows = resultSet.rawData();

    const [xMeasure, yMeasure] = shape.measures;
    const xMeta = shape.measureMeta(xMeasure) || {};
    const yMeta = shape.measureMeta(yMeasure) || {};
    const xTitle = xMeta.shortTitle || xMeta.title || xMeasure;
    const yTitle = yMeta.shortTitle || yMeta.title || yMeasure;

    const members = [...new Set([...(shape.grouped || []), ...(shape.dims || [])])];
    const memberInfos = members.map((member) => {
      const granularity = (shape.grouped || []).includes(member) ? member.split('.').pop() : null;
      const base = member.split('.').slice(0, 2).join('.');
      const meta = shape.ann?.timeDimensions?.[member] || shape.ann?.timeDimensions?.[base] || shape.ann?.dimensions?.[member] || {};
      return { member, granularity, base, title: meta.shortTitle || meta.title || member };
    });
    const read = (row, info) => row[info.member] ?? (info.granularity ? row[info.base] : undefined);
    const display = (row, info) => {
      const value = read(row, info);
      if (value === null || value === undefined) return '∅';
      if (info.granularity) return formatTime(value, info.granularity);
      return value === '' ? '[Empty string]' : String(value);
    };

    let missing = 0;
    const points = [];
    for (const row of rows) {
      const x = toNumber(row[xMeasure]);
      const y = toNumber(row[yMeasure]);
      if (x === null || y === null) {
        missing += 1;
        continue;
      }
      points.push({ x, y, dims: memberInfos.map((info) => display(row, info)) });
    }
    if (!points.length) return { problem: strings.noData };

    const drawn = points.slice(0, MAX_POINTS);
    const notes = [];
    if (missing) notes.push(strings.missing(missing));

    const colourInfo = shape.dims?.length >= 2 ? memberInfos.find((info) => info.member === shape.dims[shape.dims.length - 1]) : null;
    const colourIndex = colourInfo ? memberInfos.indexOf(colourInfo) : -1;
    let groups;
    if (colourIndex >= 0) {
      const values = [...new Set(points.map((p) => p.dims[colourIndex]))].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
      if (values.length <= MAX_COLOURS) {
        groups = values.map((value) => ({ name: value, points: drawn.filter((p) => p.dims[colourIndex] === value) })).filter((g) => g.points.length);
      } else {
        notes.push(strings.tooManyColours(colourInfo.title, values.length));
        groups = [{ name: `${xTitle} vs ${yTitle}`, points: drawn }];
      }
    } else {
      groups = [{ name: `${xTitle} vs ${yTitle}`, points: drawn }];
    }
    if (points.length > drawn.length) notes.push(strings.truncated(drawn.length, points.length));

    const coloured = groups.length > 1;
    const base = baseOption(pal, { legend: coloured });
    const valueAxis = (meta, name) => ({
      type: 'value', scale: true, name, nameLocation: 'middle', nameGap: 32,
      nameTextStyle: { color: pal.ink2 },
      axisLine: { lineStyle: { color: pal.axis } }, axisTick: { show: false },
      splitLine: { lineStyle: { color: pal.grid, type: 'solid', width: 1 } },
      axisLabel: { color: pal.ink2, formatter: compact(meta), hideOverlap: true },
    });

    return {
      option: {
        ...base,
        grid: { left: 32, right: 20, top: coloured ? 42 : 16, bottom: 35, containLabel: true },
        tooltip: {
          ...tooltipBox(pal), trigger: 'item',
          formatter: (param) => {
            const p = Array.isArray(param) ? param[0] : param;
            const datum = p?.data ?? {};
            const dims = Array.isArray(datum.dims) ? datum.dims
              : Array.isArray(p?.dims) ? p.dims
              : groups[p?.seriesIndex]?.points[p?.dataIndex]?.dims;
            const coords = Array.isArray(p?.value) ? p.value : Array.isArray(datum.value) ? datum.value : [];
            const [x, y] = coords;
            return (dims ?? []).map((v, i) => `<div>${esc(memberInfos[i]?.title ?? '')}: <b>${esc(v)}</b></div>`).join('')
              + `<div>${esc(xTitle)}: <b>${esc(formatNumber(x, xMeta))}</b></div>`
              + `<div>${esc(yTitle)}: <b>${esc(formatNumber(y, yMeta))}</b></div>`;
          },
        },
        xAxis: valueAxis(xMeta, xTitle),
        yAxis: { ...valueAxis(yMeta, yTitle), nameGap: 60 },
        series: groups.map((group, i) => ({
          name: group.name, type: 'scatter', symbolSize: 9,
          itemStyle: { color: pal.series[i], borderColor: pal.surface, borderWidth: 2 },
          data: group.points.map((p) => ({ value: [p.x, p.y], name: p.dims.join(', '), dims: p.dims })),
        })),
      },
      notes,
      name: drawingName(strings.kind, shape, { measures: [xMeasure, yMeasure], counts: [strings.points(drawn.length)] }),
    };
  },
};
