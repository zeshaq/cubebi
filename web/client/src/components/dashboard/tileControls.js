import { mapMember } from './mapping.js';
import { validCondition } from './viewState.js';
import { sqlConditions } from './sqlFilters.js';

// Resolve once for both the main query and the comparison query. A control
// contributes exactly one field, even when a saved layout lists several aliases.
export function tileControls(view, widgetId, query, sql) {
  const warnings = [];
  const controls = [];
  for (const control of view.controls) {
    const chosen = view.values.get(control.id) ?? control.values;
    const unary = ['set', 'notSet'].includes(control.operator);
    if (!chosen.length && (!unary || view.values.has(control.id))) continue;
    const label = control.label || control.member;
    if (control.exclude?.includes(widgetId)) {
      warnings.push({ label, reason: 'Excluded in filter settings.' });
      continue;
    }
    if (!validCondition(view.fields.get(control.member), control.operator, chosen)) {
      warnings.push({ label, reason: 'Field or condition unavailable.' });
      continue;
    }
    // SQL text is opaque to the client. Only Cube can decide whether a
    // condition fits its outer SELECT. Do not append filters to SQL by hand.
    if (sql) {
      controls.push({ ...control, also: [] });
      continue;
    }
    const mapped = mapMember(control, query, view.cubes);
    if (!mapped.member) warnings.push({ label, reason: mapped.reason });
    else controls.push({ ...control, member: mapped.member, also: [] });
  }
  const filters = sql ? sqlConditions(controls, view.values, widgetId, view.timeZone) : [];
  if (sql) for (const [member, value] of view.passed || []) {
    filters.push({ member, operator: 'equals', values: [value] });
  }
  return { controls, filters, warnings };
}
