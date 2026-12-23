// What every drawing shares: the fonts, the legend, the tooltip's box, the limit of eight series with its note, and the
// drawing's name. No package and no React, so the web tests load it as it is.
import { CHART } from '../../tokens.js';

const FONT = 'system-ui, -apple-system, "Segoe UI", sans-serif';

/** One series per colour of the palette, never a ninth (rule 8 of plan 2.6, S3). */
export const MAX_SERIES = CHART.light.series.length;

const strings = {
  noMeasure: 'Pick at least one measure to chart.',
  noCategory: 'Add a dimension or a time granularity for this chart type.',
  cut: (drawn, all) => `Showing the first ${drawn} of ${all} series. Filter, or use the table view for all.`,
  and: ' and ',
  by: (titles) => ` by ${titles}`,
  per: (granularity) => ` per ${granularity}`,
  series: (drawn, all) => (all > drawn ? `${drawn} of ${all} series` : `${drawn} series`),
};

/** What a chart with a category axis needs of the query: null, or the sentence that says what is missing. */
export function needsCategory(shape) {
  if (!shape.measures.length) return strings.noMeasure;
  if (!shape.xKey) return strings.noCategory;
  return null;
}

/** What a view of measures alone needs of the query. */
export const needsMeasure = (shape) => (shape.measures.length ? null : strings.noMeasure);

/** The first series that get a colour of their own, and the note when there are more. */
export function firstSeries(all) {
  const series = all.slice(0, MAX_SERIES);
  return { series, notes: all.length > series.length ? [strings.cut(series.length, all.length)] : [] };
}

const list = (titles) => (titles.length > 1 ? `${titles.slice(0, -1).join(', ')}${strings.and}${titles[titles.length - 1]}` : titles.join(''));

/**
 * The accessible name of a drawing: "Line chart: Revenue by Channel per month, 4 series". It holds the titles of the model and
 * counts, never a value of the data, not even a series' name. `kind` is the type's own ("Line chart"), `measures` those that are drawn,
 * and `counts` takes the place of the number of series.
 */
export function drawingName(kind, shape, { measures = shape.measures, drawn = 1, all = drawn, counts = [] } = {}) {
  const what = list(measures.map((m) => shape.measureMeta(m).shortTitle || m));
  const by = shape.dims.map((d) => shape.ann.dimensions?.[d]?.shortTitle || d);
  const parts = drawn > 1 ? [strings.series(drawn, all), ...counts] : counts;
  return [
    `${kind}: ${what}${by.length ? strings.by(list(by)) : ''}${shape.td ? strings.per(shape.td.granularity) : ''}`,
    ...parts,
  ].join(', ');
}

/** The tooltip's box. */
export const tooltipBox = (pal) => ({
  backgroundColor: pal.surface,
  borderColor: pal.grid,
  textStyle: { color: pal.ink, fontFamily: FONT, fontSize: 12 },
  extraCssText: 'box-shadow: 0 2px 8px rgba(0,0,0,.12); border-radius: 6px;',
});

/** The colour of the legend's texts, given wherever a legend is shown. */
export const legendText = (pal) => ({ textStyle: { color: pal.ink2 }, pageTextStyle: { color: pal.ink2 } });

/** The part of an option that every drawing starts from. A legend stands above the drawing from two series on. */
export const baseOption = (pal, { legend = false } = {}) => ({
  color: pal.series,
  backgroundColor: 'transparent',
  textStyle: { fontFamily: FONT, color: pal.ink2 },
  animationDuration: 250,
  legend: legend
    ? { top: 0, left: 0, type: 'scroll', icon: 'roundRect', itemWidth: 10, itemHeight: 10, ...legendText(pal) }
    : { show: false },
});
