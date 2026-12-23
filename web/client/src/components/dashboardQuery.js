// A chart's query with the dashboard's controls and cross-filters applied (plan 2.3, C4 and plan 2.4, C8). Plain JavaScript
// with no imports but its neighbour, so that Node's test runner loads it as it is.
//
// `filterQuery(query, widgetId, controls, values, cross, passed, timeZone)`:
//   controls  the dashboard's filter widgets: { id, member, operator, values, also?, exclude? }
//   values    a Map of control id to the reader's chosen values; an entry replaces the widget's own `values`, and an empty
//             entry disables the control
//   cross     a Map of chart id to picks, as in interaction/filters.js: the picks of every other chart, never the chart's own
// A control reaches the chart only when one of its members (its own, or one of `also`) names a cube the query already uses,
// by a measure, a dimension or a time dimension. The filters are appended to the query's own, which is never changed, and
// the query itself is returned when nothing applies. An SQL report (`{ sql }`) takes no Cube filters.

import { relativeDates } from './dashboard/filterChoices.js';
import { crossExtra } from './interaction/filters.js';

const prefixOf = (name) => (typeof name === 'string' && name !== '' ? name.split('.')[0] : null);

/** The cubes a query uses, by a measure, a dimension or a time dimension. */
function cubesOf(query) {
  const cubes = new Set();
  for (const name of [...(Array.isArray(query.measures) ? query.measures : []), ...(Array.isArray(query.dimensions) ? query.dimensions : [])]) {
    const prefix = prefixOf(name);
    if (prefix) cubes.add(prefix);
  }
  for (const entry of Array.isArray(query.timeDimensions) ? query.timeDimensions : []) {
    const prefix = prefixOf(typeof entry === 'string' ? entry : entry?.dimension);
    if (prefix) cubes.add(prefix);
  }
  return cubes;
}

function fits(filter, cubes) {
  const group = filter.or || filter.and;
  return group ? group.every(child => fits(child, cubes)) : cubes.has(prefixOf(filter.member));
}

/**
 * The query with the applicable control filters and the other charts' cross-filters appended. The original query is
 * returned, unchanged, when nothing applies.
 */
export function filterQuery(query, widgetId, controls, values, cross, passed, timeZone) {
  if (!query || typeof query !== 'object' || typeof query.sql === 'string') return query;
  const cubes = cubesOf(query);
  const added = [];
  for (const control of Array.isArray(controls) ? controls : []) {
    if (control.exclude?.includes(widgetId)) continue;
    const { operator } = control;
    const chosen = values?.get(control.id) ?? control.values;
    const relative = (operator === 'inDateRange' || operator === 'notInDateRange') && chosen.length === 1
      ? relativeDates(chosen[0], undefined, timeZone || query.timezone) : null;
    const unary = ['set', 'notSet', 'measureFilter'].includes(operator);
    if (!chosen.length && (!unary || values?.has(control.id))) continue;
    for (const member of [control.member, ...(control.also || [])]) {
      if (!cubes.has(prefixOf(member))) continue;
      added.push(unary ? { member, operator } : { member, operator, values: relative || [...chosen] });
    }
  }
  for (const [member, value] of passed || []) {
    if (cubes.has(prefixOf(member))) added.push({ member, operator: 'equals', values: [value] });
  }
  for (const { filters } of crossExtra(cross, widgetId)) {
    if (filters.every(filter => fits(filter, cubes))) added.push(...filters);
  }
  if (added.length === 0) return query;
  return { ...query, filters: [...(Array.isArray(query.filters) ? query.filters : []), ...added] };
}
