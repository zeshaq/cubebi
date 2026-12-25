// Deliberately small, closed query language for the synthetic dataset. Never interpret SQL.
const measures = ['orders.count', 'orders.value'];
const dimensions = ['orders.region', 'orders.kind'];
const object = (value, keys) => value !== null && typeof value === 'object' && !Array.isArray(value)
  && Object.keys(value).every(key => keys.includes(key));
const memberList = (names, allowed) => Array.isArray(names) && new Set(names).size === names.length
  && names.every(name => allowed.includes(name));
const date = s => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s))
  && new Date(s).toISOString().startsWith(s);

export function validateQuery(q) {
  if (!object(q, ['measures', 'dimensions', 'filters', 'timeDimensions', 'order', 'limit'])) return false;
  if (!memberList(q.measures, measures) || !q.measures.length) return false;
  const { dimensions: by = [], filters = [], timeDimensions = [], order = {}, limit = 100 } = q;
  if (!memberList(by, dimensions) || !Number.isSafeInteger(limit) || limit < 1 || limit > 100) return false;
  if (!object(order, [...q.measures, ...by]) || !Object.values(order).every(d => d === 'asc' || d === 'desc')) return false;
  if (!Array.isArray(filters) || !filters.every(f => object(f, ['member', 'operator', 'values'])
    && dimensions.includes(f.member) && f.operator === 'equals' && Array.isArray(f.values)
    && f.values.length > 0 && f.values.every(v => typeof v === 'string' && v.trim()))) return false;
  return Array.isArray(timeDimensions) && timeDimensions.length <= 1
    && timeDimensions.every(t => object(t, ['dimension', 'granularity', 'dateRange'])
      && t.dimension === 'orders.day' && ['day', 'month'].includes(t.granularity)
      && Array.isArray(t.dateRange) && t.dateRange.length === 2 && t.dateRange.every(date)
      && t.dateRange[0] <= t.dateRange[1]);
}
