import { useMemo } from 'react';
import { PALETTE, useMode } from '../theme.js';
import EmptyState from '../ui/EmptyState.jsx';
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
export default function Chart({ resultSet, query, type = 'table', height = 360, options, onPick, onMark, registry = chartTypes }) {
  const pal = PALETTE[useMode()];
  const given = options ?? NO_OPTIONS;
  const shown = useMemo(
    () => whatToDraw({ type: registry.typeOf(type), resultSet, query, shape: describe(resultSet, query), options: given, pal, height }),
    [registry, type, resultSet, query, given, pal, height],
  );

  if (shown.text) return <EmptyState message={shown.text} />;
  if (shown.view) {
    const View = registry.viewOf(shown.view);
    return onMark && shown.view === 'Table' ? <View {...shown.props} onMark={onMark} /> : <View {...shown.props} />;
  }
  return (
    <div>
      <EChart option={shown.option} name={shown.name} height={height} points={shown.points} onPick={onPick} onMark={onMark} />
      {shown.notes.map((note) => <p key={note} className="muted small">{note}</p>)}
    </div>
  );
}
