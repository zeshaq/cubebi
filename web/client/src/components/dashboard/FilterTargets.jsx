import { walk } from './layoutChanges.js';
import { mapMember } from './mapping.js';
import { isSqlReport } from '../reportQuery.js';

export default function FilterTargets({ widget, widgets, items, cubes, onChange }) {
  const excluded = new Set(widget.exclude);
  const charts = [...walk(widgets)].filter(entry => entry.widget.type === 'chart');
  const reports = new Map(items.map(item => ['tile-' + item.id, item.report]));
  const toggle = (id, checked) => {
    const next = new Set(excluded);
    if (checked) next.delete(id);
    else next.add(id);
    onChange({ exclude: [...next] });
  };
  return (
    <fieldset>
      <legend>Apply to</legend>
      {!charts.length && <p className="muted small">No charts yet.</p>}
      {charts.map(({ widget: chart }) => {
        const report = reports.get(chart.id);
        const sql = isSqlReport(report);
        const result = !report?.query ? { reason: 'Report unavailable' }
          : widget.type !== 'filter' ? null
          : sql ? { member: 'Checked by Cube when applied' } : mapMember(widget, report.query, cubes);
        return (
          <label key={chart.id}>
            <input type="checkbox" checked={!excluded.has(chart.id)} disabled={!report?.query}
              onChange={event => toggle(chart.id, event.target.checked)} />
            {chart.title || report?.name || chart.id}
            {result && <small className="muted"> · {result.member || result.reason}</small>}
          </label>
        );
      })}
    </fieldset>
  );
}
