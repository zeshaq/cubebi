// Synthetic CI profile. The deployment's limits are settings, not a version promise.
export const limits = {
  members: 12, filters: 16, depth: 3, values: 64, text: 96, rows: 100, offset: 500, bytes: 8192,
  perPerson: 3, total: 5,
};
export const measures = ['orders.count', 'orders.value'];
export const dimensions = ['orders.region', 'orders.kind', 'orders.day'];
const operators = new Set([
  'equals', 'notEquals', 'contains', 'notContains', 'startsWith', 'notStartsWith', 'endsWith', 'notEndsWith',
  'in', 'notIn', 'gt', 'gte', 'lt', 'lte', 'set', 'notSet', 'inDateRange', 'notInDateRange', 'onTheDate',
  'beforeDate', 'beforeOrOnDate', 'afterDate', 'afterOrOnDate',
]);
const record = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const object = (value, keys) => record(value) && Object.keys(value).every(key => keys.includes(key));
const within = (n, max) => Number.isSafeInteger(n) && n >= 0 && n <= max;
const plain = (value, max) => typeof value === 'string' && !/[\x00-\x1f\x7f]/.test(value) && [...value].length <= max;

// Validate every reference, including references on a filter or order that is not displayed.
export function validateQuery(q, names = [...measures, ...dimensions], max = limits) {
  if (!object(q, ['measures', 'dimensions', 'filters', 'timeDimensions', 'order', 'limit', 'offset', 'timezone'])) return false;
  const { measures: selected = [], dimensions: by = [], filters = [], timeDimensions: time = [],
    order = {}, limit = max.rows, offset = 0, timezone = 'UTC' } = q;
  if (![selected, by, time].every(Array.isArray) || selected.length + by.length === 0 ||
      selected.length + by.length + time.length > max.members) return false;
  if (!within(limit, max.rows) || !limit || !within(offset, max.offset) || !plain(timezone, 64) ||
      !/^[a-z][a-z0-9_+-]*(\/[a-z0-9_+-]+){0,2}$/i.test(timezone)) return false;
  const known = name => names.includes(name);
  if (!selected.every(name => known(name) && measures.includes(name)) ||
      !by.every(name => known(name) && dimensions.includes(name))) return false;
  const pairs = record(order) ? Object.entries(order) : order;
  if (!Array.isArray(pairs) || pairs.length > max.members || !pairs.every(pair =>
    Array.isArray(pair) && pair.length === 2 && known(pair[0]) && ['asc', 'desc'].includes(pair[1]))) return false;

  const dateText = value => plain(value, max.text) && /^[a-z0-9 :.+-]+$/i.test(value);
  for (const t of time) {
    if (!object(t, ['dimension', 'granularity', 'dateRange']) || t.dimension !== 'orders.day' || !known(t.dimension)) return false;
    if (t.granularity != null && !(plain(t.granularity, max.text) && /^[a-z_]\w{0,63}$/i.test(t.granularity))) return false;
    if ('dateRange' in t) {
      const range = Array.isArray(t.dateRange) ? t.dateRange : [t.dateRange];
      if (range.length < 1 || range.length > 2 || !range.every(dateText)) return false;
    }
  }
  let count = 0;
  function validFilter(f, depth) {
    if (!record(f) || ++count > max.filters) return false;
    if ('and' in f || 'or' in f) {
      const children = 'and' in f ? f.and : f.or;
      return Object.keys(f).length === 1 && depth < max.depth && Array.isArray(children)
        && children.length > 0 && children.every(child => validFilter(child, depth + 1));
    }
    if (!object(f, ['member', 'operator', 'values']) || !known(f.member) || !operators.has(f.operator)) return false;
    const { values = [] } = f;
    if (!Array.isArray(values) || values.length > max.values) return false;
    if (['set', 'notSet'].includes(f.operator)) return values.length === 0;
    return values.length > 0 && values.every(v => (typeof v === 'boolean' || Number.isFinite(v) || typeof v === 'string')
      && plain(String(v), max.text));
  }
  return Array.isArray(filters) && filters.every(f => validFilter(f, 0));
}
