import { bindParams } from '../explore/sqlParams.js';
import { validCondition } from './viewState.js';

// Only a same-type equality control supplies one unambiguous scalar.
export function compatible(param, control, type, tile) {
  return param && control && control.operator === 'equals' && param.type === type && !control.exclude?.includes(tile);
}

// A control used as a placeholder must not also be applied by sql-filters.
// Leave all other controls intact. A refused rewrite must still block the query.
export function dashboardBindings(query, widget, view) {
  const entries = Object.entries(widget?.parameters || {});
  if (!entries.length && !query.params?.length) return {};
  const values = Object.create(null);
  const used = new Set();
  for (const [name, id] of entries) {
    const control = view.controls.find(c => c.id === id);
    const param = query.params?.find(p => p.name === name);
    if (!compatible(param, control, view.fields.get(control?.member), widget.id)) {
      return { error: 'Check the control mapping for :' + name + '.' };
    }
    const selected = view.values.get(id) ?? control.values;
    if (selected.length !== 1 || !validCondition(view.fields.get(control.member), control.operator, selected)) {
      return { error: 'Select a single value for :' + name + '.' };
    }
    values[name] = selected[0];
    used.add(id);
  }
  return { ...bindParams(query.params, values),
    remaining: { ...view, controls: view.controls.filter(c => !used.has(c.id)) } };
}
