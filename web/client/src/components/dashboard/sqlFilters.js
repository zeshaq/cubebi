// Cube filters for a Semantic SQL tile, as the `add` array of POST /cubejs-api/v1/sql-filters
// (tests/api/cube-sql-routes.test.mjs): { member, operator, values? }, with no `values` for unary operators.
// Pure: no Cube call and no SQL text is read or edited here; Cube rewrites the SQL and refuses members the
// query does not have, so unlike dashboardQuery.js there is no cube check against a query.
//
// `sqlConditions(controls, values, widgetId, timeZone)`:
//   controls  the dashboard's filter widgets: { id, member, operator, values, also?, exclude? }
//   values    a Map of control id to the reader's chosen values; an entry replaces the widget's own `values`,
//             and an empty entry disables the control
// A control applies to every member it names (its own, then each of `also`), unless its `exclude` names the tile.

import { relativeDates } from './filterChoices.js';

export function sqlConditions(controls, values, widgetId, timeZone) {
  const added = [];
  for (const control of Array.isArray(controls) ? controls : []) {
    if (!control || typeof control !== 'object') continue;
    if (control.exclude?.includes(widgetId)) continue;
    const { operator } = control;
    const chosen = values?.get(control.id) ?? control.values;
    if (!Array.isArray(chosen)) continue;
    const relative = (operator === 'inDateRange' || operator === 'notInDateRange') && chosen.length === 1
      ? relativeDates(chosen[0], undefined, timeZone) : null;
    const unary = ['set', 'notSet', 'measureFilter'].includes(operator);
    if (!chosen.length && (!unary || values?.has(control.id))) continue;
    for (const member of [control.member, ...(Array.isArray(control.also) ? control.also : [])]) {
      if (typeof member !== 'string' || member === '') continue;
      added.push(unary ? { member, operator } : { member, operator, values: relative || [...chosen] });
    }
  }
  return added;
}
