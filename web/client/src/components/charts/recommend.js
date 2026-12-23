import { toNumber, unitOf } from './shape.js';

// Only recommend from a loaded, untruncated result. A later rule may still fit
// when a chart is absent from this build.
export function recommend({ query, shape, rows, limit = query?.limit, has } = {}) {
  if (typeof has !== 'function' || !query || typeof query !== 'object' || Array.isArray(query) || !Array.isArray(rows)
      || !rows.length || (limit > 0 && rows.length >= limit)) return null;
  const { measures, dims, grouped, measureMeta } = shape ?? {};
  if (![measures, dims, grouped].every(Array.isArray) || !measures.length && !dims.length && !grouped.length) return null;
  if (measures.length && typeof measureMeta !== 'function') return null;
  const candidates = [];
  const add = (type, reason) => candidates.push({ type, reason });
  const distinct = key => [...new Set(rows.map(row => row?.[key]))];
  const units = measures.map(m => unitOf(measureMeta(m)));
  const same = new Set(units).size === 1;

  if (!measures.length) add('table', 'there are no measures to plot');
  else if (!dims.length && !grouped.length && measures.length <= 4) {
    add('kpi', 'each measure has a single value');
  } else if (!dims.length && grouped.length === 1) {
    if (same) add('line', 'the values form a time series');
    else if (measures.length <= 4) add('kpi', 'the measures use different units');
  } else if (dims.length === 1 && grouped.length === 1 && measures.length === 1) {
    const count = distinct(dims[0]).length;
    if (count <= 8) add('line', 'there are few series to follow over time');
    if (count <= 40) add('heatmap', 'you can compare categories across time');
  } else if (dims.length === 1 && !grouped.length) {
    if (measures.length === 2 && !same && rows.length >= 10) {
      add('scatter', 'the two measures use different units');
    } else if (same) {
      const values = distinct(dims[0]);
      const length = values.reduce((total, v) => total + [...String(v ?? '∅')].length, 0);
      if (values.length <= 12 && length <= values.length * 16) add('bar', 'the category labels are short');
      if (values.length <= 30) add('hbar', 'category names fit alongside the bars');
    }
  } else if (dims.length === 2 && !grouped.length && measures.length === 1) {
    const [x, y] = dims.map(key => distinct(key).length);
    if (x <= 12 && y <= 8 && !['percent', 'fraction'].includes(units[0])
        && !rows.some(row => toNumber(row?.[measures[0]]) < 0)) {
      add('stacked', 'each category can be split into a few groups');
    }
    if (x <= 60 && y <= 40) add('heatmap', 'the categories form a grid');
  }
  add('table', 'a table shows all the selected fields');
  return candidates.find(candidate => has(candidate.type)) ?? null;
}
