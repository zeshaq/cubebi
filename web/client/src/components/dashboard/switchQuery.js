import { compileFormula } from '../result/formula.js';
import { resultOptions } from '../result/options.js';

// Check the saved expressions with the same grammar used to display them.
// A replacement must leave every formula valid without rewriting its meaning.
function supportsMeasures(calculated, measures) {
  if (!Array.isArray(calculated)) return true;
  try {
    for (const field of calculated) compileFormula(field.formula, measures);
    return true;
  } catch {
    return false;
  }
}

// Preserve saved query filters and bind a replacement only when one grouping
// or measure matches. The effective metadata must still allow both members.
function renameOrder(order, from, to) {
  const rename = key => key === from ? to : key;
  if (Array.isArray(order)) return order.map(row => Array.isArray(row)
    ? [rename(row[0]), row[1]] : row.member ? { ...row, member: rename(row.member) } : { ...row, id: rename(row.id) });
  return Object.fromEntries(Object.entries(order).map(([key, dir]) => [rename(key), dir]));
}

// The same visible set drives control options, links and query rewriting.
export function switchFields(cubes) {
  const fields = new Map();
  for (const cube of cubes) {
    if (cube.public === false) continue;
    for (const role of ['measures', 'dimensions']) for (const field of cube[role] || []) {
      if (field.public === false || field.isVisible === false || field.synthetic || field.type === 'time') continue;
      fields.set(field.name, { ...field, role });
    }
  }
  return fields;
}

export function applySwitchers(query, widgetId, switchers, choices = new Map(), cubes = [], fields = switchers.length ? switchFields(cubes) : null, viz) {
  const labels = [];
  const warnings = [];
  const renamed = new Map();
  const claimed = new Set();
  let grain;
  const original = query;
  for (const widget of switchers) {
    const selected = choices.has(widget.id) ? choices.get(widget.id) : widget.default;
    if (!selected || widget.exclude?.includes(widgetId)) continue;
    const isGrain = widget.type === 'time-grain';
    const label = widget.label || (isGrain ? 'Group by' : 'Field');
    const warn = reason => warnings.push({ label, reason });
    if (query.sql) { warn('Semantic SQL reports keep their own grouping and fields.'); continue; }
    if (isGrain) {
      if (!widget.grains.includes(selected)) { warn(selected + ' is not offered by this switcher.'); continue; }
      if (grain) { warn('A grouping is already applied.'); continue; }
      if (!query.timeDimensions?.some(d => d.granularity)) { warn('This tile has no grouped time field.'); continue; }
      let order = query.order;
      const timeDimensions = query.timeDimensions.map(d => {
        if (!d.granularity || d.granularity === selected) return d;
        if (order) order = renameOrder(order, d.dimension + '.' + d.granularity, d.dimension + '.' + selected);
        return { ...d, granularity: selected };
      });
      if (timeDimensions.some((d, i) => d !== query.timeDimensions[i])) {
        query = { ...query, timeDimensions, ...(order && { order }) };
      }
      grain = selected;
      labels.push('Grouped by ' + selected);
      continue;
    }
    const matches = [...(original.measures || []), ...(original.dimensions || [])].filter(m => widget.members.includes(m));
    if (matches.length !== 1) { warn(matches.length ? 'This tile has more than one matching field.' : 'No matching field.'); continue; }
    const from = matches[0];
    const to = fields.get(selected);
    if (!to || !widget.members.includes(selected) || fields.get(from)?.role !== to.role ||
        !original[to.role]?.includes(from) || from.split('.')[0] !== selected.split('.')[0]) {
      warn('Selected field is not available.'); continue;
    }
    if (claimed.has(from) || (selected !== from && query[to.role].includes(selected))) {
      warn('Overlapping field choices.'); continue;
    }
    claimed.add(from);
    const members = query[to.role].map(m => m === from ? selected : m);
    if (from !== selected && to.role === 'measures' && !supportsMeasures(resultOptions(viz).calculated, members)) {
      warn('A calculated field needs the original measure. This tile keeps it.');
      continue;
    }
    labels.push('Showing ' + (to.shortTitle || to.title || selected));
    if (from === selected) continue;
    renamed.set(from, selected);
    query = { ...query, [to.role]: members,
      ...(query.order && { order: renameOrder(query.order, from, selected) }) };
  }
  return { query, warnings, labels, renamed };
}
