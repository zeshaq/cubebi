// The shape of a result: what stands on the category axis, what makes the series, and the rows a chart draws. Pure, no
// package: tests/web/charts-rows.test.mjs loads it as it is.
import { formatTime } from '../../format.js';

/** Work out the pivot shape and labels for a query + result set. */
export function describe(resultSet, query) {
  const ann = resultSet.annotation();
  const td = (query.timeDimensions || []).find((t) => t.granularity);
  const dims = query.dimensions || [];
  const measures = query.measures || [];
  // Every grouped time: with more than one, the client puts the others on the category axis too.
  const grouped = (query.timeDimensions || []).filter((t) => t.granularity).map((t) => `${t.dimension}.${t.granularity}`);
  const xKey = td ? `${td.dimension}.${td.granularity}` : dims[0];
  const pivotConfig = td
    ? { x: [xKey], y: [...dims, 'measures'] }
    : { x: dims.length ? [dims[0]] : [], y: [...dims.slice(1), 'measures'] };
  const measureMeta = (k) => ann.measures[k] || {};
  const xLabel = (v) => (td ? formatTime(v, td.granularity) : v ?? '∅');
  return { ann, td, grouped, dims, measures, xKey, pivotConfig, measureMeta, xLabel };
}

/** The currency of an amount whose measure names none (D-2.6-d). Exported, so that there is one: package 3's formats take it from here. */
export const DEFAULT_CURRENCY = 'USD';

/**
 * The unit of a measure, from its annotation. Two measures belong on one scale only when their units are equal:
 *   'currency:' and the code   an amount, `currency` or a specifier with "$"
 *   'percent'                  `percent`: stored as 0 to 100 (D-2.6-c)
 *   'fraction'                 `percent_1` and other specifiers with "%": stored as 0 to 1, so not on one scale with 'percent'
 *   'number'                   everything else
 * Cube sends every format but the plain `percent`, `currency` and `number` as { value: '<d3 specifier>' }.
 */
export function unitOf(meta) {
  const format = meta?.format;
  const specifier = typeof format?.value === 'string' ? format.value : '';
  if (format === 'percent') return 'percent';
  if (/[%p]$/.test(specifier)) return 'fraction';
  if (format === 'currency' || specifier.includes('$')) return `currency:${String(meta.currency || DEFAULT_CURRENCY).toUpperCase()}`;
  return 'number';
}

/**
 * The series in the order in which they take their colours, each with its name and its measure's annotation. `list` holds the
 * client's series ({ yValues, … }): the values of the dimensions, then the measure's name.
 */
export function nameSeries(list, shape) {
  // Sort by name so a given entity keeps the same colour slot regardless of row order.
  return list.map((s) => ({ s, sortKey: s.yValues.map((v) => v ?? '').join('\u0000') }))
    .sort((a, b) => a.sortKey.localeCompare(b.sortKey, undefined, { numeric: true }))
    .map(({ s }) => {
      const measure = s.yValues[s.yValues.length - 1];
      const dimParts = s.yValues.slice(0, -1).map((v) => v ?? '∅');
      const meta = shape.measureMeta(measure);
      const title = meta.shortTitle || measure;
      const name = dimParts.length ? (shape.measures.length > 1 ? `${dimParts.join(', ')} · ${title}` : dimParts.join(', ')) : title;
      return { ...s, measure, name, meta };
    });
}

/** A value as Cube sends it (a number, or a number as a text) as a number; null for everything else. */
export function toNumber(v) {
  if (v === null || v === undefined || v === '' || typeof v === 'boolean') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

/** A category's text before it is formatted, as the client's chartPivot writes it. */
const categoryText = (values) => values.map((v) => (v === null || v === undefined ? '∅' : v === '' ? '[Empty string]' : v)).join(',');

/**
 * The rows a chart draws, without a made-up zero (rule 9 of plan 2.6, S3; ADR 0053). Answers
 *   categories  [{ values, label }] in the result's order; on a time axis also the periods without a row
 *   series      [{ yValues, measure, name, meta, data }], all of them, in the order of their colours; data holds one number
 *               or null per category
 *   sent(category, series)  by their places: whether Cube's answer holds this value, be it null. Where data is null, true
 *               is a null that Cube sent and false a row (or a measure's key in its row) that is absent.
 * A null that Cube sent stays null. An absent value is null too, except on a grouped time axis for a measure whose annotation
 * says `adds: true`: there nothing happened in that period, so it is 0.
 *
 * The client's pivot puts 0 where a value is missing; here it is asked for NaN, and the raw rows say which NaN was sent.
 */
export function pivotRows(resultSet, shape) {
  const grid = resultSet.pivot({ ...shape.pivotConfig, fillWithValue: NaN });
  const categories = grid.map(({ xValues }) => ({ values: xValues, label: shape.xLabel(categoryText(xValues)) }));
  const listed = (grid[0]?.yValuesArray ?? []).map(([yValues], place) => ({ yValues, place }));

  // The raw rows by their values on the two axes. The client may hold further members on the category axis (a second grouped
  // time), so a row is looked up by the members that are there: the axis' own first, then those the client added.
  const own = [...shape.pivotConfig.x, ...shape.pivotConfig.y];
  const x = [...shape.pivotConfig.x, ...shape.grouped.filter((m) => !own.includes(m))];
  const y = shape.pivotConfig.y.filter((m) => m !== 'measures');
  const read = (row, member) => row[member] ?? row[member.split('.').slice(0, 2).join('.')] ?? null;
  const keyOf = (values) => JSON.stringify(values.map((v) => v ?? null));
  const rows = new Map(resultSet.rawData().map((row) => [keyOf([...x, ...y].map((m) => read(row, m))), row]));

  const holds = (category, series) => {
    const row = rows.get(keyOf([...categories[category].values, ...series.yValues.slice(0, -1)]));
    return row !== undefined && Object.hasOwn(row, series.measure);
  };
  const series = nameSeries(listed, shape).map(({ place, ...s }) => {
    const absent = shape.td && s.meta.adds === true ? 0 : null;
    const data = grid.map(({ yValuesArray }, category) => toNumber(yValuesArray[place][1]) ?? (holds(category, s) ? null : absent));
    return { ...s, data };
  });
  return { categories, series, sent: (category, place) => holds(category, series[place]) };
}
