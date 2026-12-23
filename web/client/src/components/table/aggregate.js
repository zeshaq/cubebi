import { totalQuery } from './totals.js';
import { keyOf } from './model.js';

function dimensionFilter(filter, dimensions) {
  if (!filter || typeof filter !== 'object') return false;
  const children = filter.and ?? filter.or;
  if (children !== undefined) {
    return Object.keys(filter).length === 1 && Array.isArray(children)
      && children.every(child => dimensionFilter(child, dimensions));
  }
  return typeof filter.operator === 'string' && filter.operator !== 'measureFilter'
    && dimensions.has(filter.member ?? filter.dimension);
}

// Only the sent report determines the scope. The server's answer supplies dates and
// masking information, never its policy filters or any extra members.
export function requests(model, query, answer, meta) {
  const dimensions = new Set(meta.flatMap(view => view.dimensions || []).map(d => d.name));
  const measures = new Map(meta.flatMap(view => view.measures || []).map(m => [m.name, m]));
  if ((query.filters || []).some(f => !dimensionFilter(f, dimensions))) {
    return { error: 'Totals are unavailable for measure filters or unknown filters.' };
  }
  const allowed = model.measures.map(m => m.key).filter(key => measures.has(key)
    && !measures.get(key).cumulative && !answer?.maskedMembers?.includes(key)
    && model.raw.some(row => row[key] != null));
  if (!allowed.length) return { error: 'No visible measures are available for totals.' };
  const plans = model.totals.map(grain => {
    const scope = totalQuery({ ...query, measures: allowed }, answer?.timeDimensions || [], grain.fields.map(f => f.key));
    return { ...grain, ...scope };
  });
  const refused = plans.find(plan => plan.error);
  return refused || { plans };
}

export function indexTotals(plan, rows) {
  const index = new Map();
  for (const row of rows) {
    const key = keyOf(plan.fields, row);
    if (index.has(key)) throw new Error('Ambiguous total');
    index.set(key, row);
  }
  if (!plan.fields.length && rows.length !== 1) throw new Error('Missing grand total');
  return { ...plan, index };
}

export function totalAt(answers, level, source, field) {
  const grain = answers?.find(g => g.level === level && Boolean(g.column) === Boolean(field.heading?.total));
  if (!grain || !grain.query.measures.includes(field.key)) return null;
  const key = keyOf(grain.fields, { ...source, ...field.heading?.match });
  return grain.index.get(key)?.[field.key] ?? null;
}
