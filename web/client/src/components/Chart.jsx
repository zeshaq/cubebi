import { useMemo } from 'react';
import { PALETTE, useMode } from '../theme.js';
import EmptyState from '../ui/EmptyState.jsx';
import { highlightDrawing } from './charts/highlight.js';
import { highlightPie } from './charts/highlightPie.js';
import EChart from './charts/EChart.jsx';
import chartTypes from './charts/registry.js';
import { whatToDraw } from './charts/registryRules.js';
import { describe } from './charts/shape.js';

export { default as DataTable } from './DataTable.jsx';
export { describe };

/** The chart types in the order of the picker. Each is a file of charts/types/. */
export const VIZ_TYPES = chartTypes.types.map(({ id, label }) => ({ id, label }));

// One object for every chart without options: a new one per render would set the drawing again each time.
const NO_OPTIONS = Object.freeze({});

/**
 * A result as the chart type says: a table, numbers, a drawing, or a sentence that says why there is none. `options` is the
 * stored viz.options (ADR 0053). `registry` is for tests/web/render.check.mjs, which brings made-up types in.
 */
export default function Chart({ resultSet, query, type = 'table', height = 360, options, onPick, onMark, baseline, paper, registry = chartTypes }) {
  query = resultSet?.analysis?.query || query;
  // Composite categories and earlier-period measures do not refer to a
  // single drill target or filterable raw value in the current query.
  if (resultSet?.analysis?.other || resultSet?.analysis?.earlier) onPick = onMark = undefined;
  const pal = PALETTE[useMode()];
  const given = options ?? NO_OPTIONS;
  const selected = useMemo(
    () => whatToDraw({ type: registry.typeOf(type), resultSet, query, shape: describe(resultSet, query), options: given, pal, height }),
    [registry, type, resultSet, query, given, pal, height],
  );

  const overlay = useMemo(() => {
    if (!baseline) return null;
    const full = whatToDraw({ type: registry.typeOf(type), resultSet: baseline, query,
      shape: describe(baseline, query), options: given, pal, height });
    if (!full.points || !full.option) return null;
    if (!selected.points && resultSet.rawData().length) return null;
    if (!resultSet.rawData().length) {
      const series = full.option.series.map(s => ({ ...s, itemStyle: { ...s.itemStyle, opacity: 0.28 } }));
      return { ...full, option: { ...full.option, series } };
    }
    return type === 'pie' ? highlightPie(full, selected) : highlightDrawing(full, selected);
  }, [baseline, selected, resultSet, query, type, given, registry, pal, height]);
  const shown = overlay || selected;
  if (shown.text) return <EmptyState message={shown.text} />;
  if (shown.view) {
    const View = registry.viewOf(shown.view);
    return shown.view === 'Table' ? <View {...shown.props} paper={paper} onMark={onMark} /> : <View {...shown.props} />;
  }
  return (
    <div>
      {overlay && <span className="muted small">{resultSet.rawData().length ? 'Selected within total' : 'No matches · showing totals'}</span>}
      <EChart option={shown.option} name={shown.name} height={height} points={shown.points} onPick={onPick} onMark={overlay && onMark ? mark => onMark(mark, baseline) : onMark} />
      {shown.notes.map((note) => <p key={note} className="muted small">{note}</p>)}
    </div>
  );
}
