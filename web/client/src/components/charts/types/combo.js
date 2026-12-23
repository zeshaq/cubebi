import { drawingName } from '../base.js';
import { styleCartesian } from '../cartesian.js';
import { pivotRows, unitOf } from '../shape.js';

const strings = {
  label: 'Columns and line',
  kind: 'Combo chart',
  needTwo: 'This chart needs at least two measures.',
  tooMany: 'This chart can show at most eight measures.',
  category: 'Choose one dimension or one grouped time field for the horizontal axis.',
  units: 'These measures have different units, and this chart has one scale. Choose measures of one unit, or make two reports.',
  missing: 'No values to plot. Try a wider filter or different measures.',
  limit: (shown, total) => `Showing the first ${shown} of ${total} categories. Use the table for all.`,
};

/** Stored measure names can be stale after a query edit. Keep at least one column and one line. */
export function comboLines(measures, options) {
  const selected = options?.combo?.lines;
  const lines = Array.isArray(selected) ? measures.filter((m) => selected.includes(m)) : [];
  return lines.length && lines.length < measures.length ? lines : measures.slice(-1);
}

export default {
  id: 'combo',
  label: strings.label,
  order: 110,
  uses: ['series', 'category', 'value', 'referenceLines', 'labels'],
  problem(shape) {
    const { measures, dims, grouped, measureMeta } = shape;
    if (measures.length < 2) return strings.needTwo;
    if (measures.length > 8) return strings.tooMany;
    if (dims.length + grouped.length !== 1) return strings.category;
    if (new Set(measures.map((m) => unitOf(measureMeta(m)))).size > 1) return strings.units;
    return null;
  },
  build({ resultSet, shape, options, pal }) {
    const { categories, series } = pivotRows(resultSet, shape);
    const lines = comboLines(shape.measures, options);
    const limit = Math.floor(200 / (shape.measures.length - lines.length));
    const drawn = series.map((s) => ({
      ...s, as: lines.includes(s.measure) ? 'line' : 'bar', data: s.data.slice(0, limit),
    }));
    if (!drawn.some((s) => s.data.some((v) => v !== null))) return { problem: strings.missing };
    const { option, suffix } = styleCartesian({
      categories: categories.slice(0, limit).map((c) => c.label), all: drawn, pal, options,
    });
    // Isolated points should remain visible on either side of a gap.
    for (const s of option.series) if (s.type === 'line') s.showSymbol = true;
    return {
      option,
      name: drawingName(strings.kind, shape, { drawn: series.length, all: series.length }) + suffix,
      notes: categories.length > limit ? [strings.limit(limit, categories.length)] : [],
    };
  },
};
