// Bound local validation and forwarding costs. The service applies its own profile and member visibility.
const ceilings = {
  members: 128,
  filters: 256,
  depth: 8,
  values: 4096,
  text: 2048,
  rows: 100_000,
  offset: 10_000_000,
  bytes: 256 * 1024,
};
const queryKeys = ['measures', 'dimensions', 'filters', 'timeDimensions', 'order', 'limit', 'offset', 'timezone'];
const operators = new Set([
  'equals',
  'notEquals',
  'contains',
  'notContains',
  'startsWith',
  'notStartsWith',
  'endsWith',
  'notEndsWith',
  'in',
  'notIn',
  'gt',
  'gte',
  'lt',
  'lte',
  'set',
  'notSet',
  'inDateRange',
  'notInDateRange',
  'onTheDate',
  'beforeDate',
  'beforeOrOnDate',
  'afterDate',
  'afterOrOnDate',
]);

function record(value: unknown, allowed?: readonly string[]): value is Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
  const prototype: unknown = Object.getPrototypeOf(value);
  return (
    (prototype === Object.prototype || prototype === null) &&
    (!allowed || Object.keys(value).every((key) => allowed.includes(key)))
  );
}

function list(value: unknown, max: number): value is unknown[] {
  if (!Array.isArray(value) || value.length > max) return false;
  const keys = Object.keys(value);
  return keys.length === value.length && keys.every((key, index) => key === String(index));
}

function member(value: unknown): boolean {
  return (
    typeof value === 'string' &&
    /^[a-z_]\w{0,127}\.[a-z_]\w{0,127}$/i.test(value) &&
    !value.split('.').some((part) => part === '__proto__' || part === 'constructor' || part === 'prototype')
  );
}

function within(value: unknown, max: number): boolean {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 && value <= max;
}

function plain(value: unknown, max: number): value is string {
  if (typeof value !== 'string' || value.length > max) return false;
  for (const char of value) {
    const code = char.charCodeAt(0);
    if (code < 32 || code === 127) return false;
  }
  return true;
}

function validTimeDimension(value: unknown): boolean {
  if (!record(value, ['dimension', 'granularity', 'dateRange']) || !member(value.dimension)) return false;
  const { granularity, dateRange } = value;
  if (granularity != null && !(plain(granularity, 64) && /^[a-z_]\w{0,63}$/i.test(granularity))) return false;
  if (!('dateRange' in value)) return true;
  const range: unknown = Array.isArray(dateRange) ? dateRange : [dateRange];
  return (
    list(range, 2) &&
    range.length > 0 &&
    range.every((date) => plain(date, ceilings.text) && /^[a-z0-9 :.+-]+$/i.test(date))
  );
}

function validOrder(order: unknown): boolean {
  const pairs: unknown = record(order) ? Object.entries(order) : order;
  return (
    list(pairs, ceilings.members) &&
    pairs.every(
      (pair) => list(pair, 2) && pair.length === 2 && member(pair[0]) && (pair[1] === 'asc' || pair[1] === 'desc'),
    )
  );
}

function validFilters(filters: unknown): boolean {
  // Share both budgets across all branches of the filter tree.
  let remainingFilters = ceilings.filters;
  let remainingValues = ceilings.values;
  function validFilter(filter: unknown, depth: number): boolean {
    if (!record(filter) || --remainingFilters < 0) return false;
    if ('and' in filter || 'or' in filter) {
      const children = 'and' in filter ? filter.and : filter.or;
      return (
        Object.keys(filter).length === 1 &&
        depth < ceilings.depth &&
        list(children, remainingFilters) &&
        children.length > 0 &&
        children.every((child) => validFilter(child, depth + 1))
      );
    }
    if (!record(filter, ['member', 'operator', 'values']) || !member(filter.member)) return false;
    const { operator, values = [] } = filter;
    if (typeof operator !== 'string' || !operators.has(operator) || !list(values, remainingValues)) return false;
    remainingValues -= values.length;
    if (operator === 'set' || operator === 'notSet') return values.length === 0;
    return (
      values.length > 0 &&
      values.every((value) => typeof value === 'boolean' || Number.isFinite(value) || plain(value, ceilings.text))
    );
  }
  return list(filters, remainingFilters) && filters.every((filter) => validFilter(filter, 0));
}

// In valid JSON each colon outside a string introduces one property. Duplicate names (even escaped
// spellings) reduce this count when JSON.parse keeps only the last value. Already parsed bodies
// need duplicate detection at the HTTP decoder, before the original text is lost.
function propertyCount(json: string): number {
  let count = 0;
  let quoted = false;
  for (let i = 0; i < json.length; i++) {
    if (json[i] === '\\') i++;
    else if (json[i] === '"') quoted = !quoted;
    else if (!quoted && json[i] === ':') count++;
  }
  return count;
}

export function decodeGovernedBody(text: string): unknown {
  const body: unknown = JSON.parse(text);
  if (!record(body) || propertyCount(text) !== propertyCount(JSON.stringify(body))) {
    throw new Error('Invalid governed request body');
  }
  return body;
}

function validate(query: unknown, source?: string): boolean {
  if (!record(query, queryKeys)) return false;
  const {
    measures = [],
    dimensions = [],
    timeDimensions = [],
    filters = [],
    order = {},
    limit = ceilings.rows,
    offset = 0,
    timezone = 'UTC',
  } = query;
  if (
    !list(measures, ceilings.members) ||
    !list(dimensions, ceilings.members) ||
    !list(timeDimensions, ceilings.members)
  )
    return false;
  const selected = measures.length + dimensions.length;
  if (!selected || selected + timeDimensions.length > ceilings.members) return false;
  if (
    !within(limit, ceilings.rows) ||
    !limit ||
    !within(offset, ceilings.offset) ||
    !plain(timezone, 64) ||
    !/^[a-z][a-z0-9_+-]*(\/[a-z0-9_+-]+){0,2}$/i.test(timezone)
  )
    return false;
  if (
    !measures.every(member) ||
    !dimensions.every(member) ||
    !timeDimensions.every(validTimeDimension) ||
    !validOrder(order) ||
    !validFilters(filters)
  )
    return false;
  const json = JSON.stringify(query);
  return (
    Buffer.byteLength(json) <= ceilings.bytes && (source === undefined || propertyCount(source) === propertyCount(json))
  );
}

export function validGovernedQuery(query: unknown): boolean {
  return validate(query);
}

export function parseGovernedLoad(method: string, search: string, body: unknown): unknown {
  const invalid = new Error('Invalid governed query');
  let wrapper: unknown;
  if (method === 'GET') {
    if (body != null || search.length > ceilings.bytes * 3 + 64) throw invalid;
    const params = new URLSearchParams(search);
    if (params.size > 2) throw invalid;
    const fields = Object.fromEntries(params);
    if (Object.keys(fields).length !== params.size) throw invalid;
    wrapper = fields;
  } else if (method === 'POST' && search === '') {
    wrapper = body;
  } else {
    throw invalid;
  }
  if (
    !record(wrapper, ['query', 'queryType']) ||
    !Object.hasOwn(wrapper, 'query') ||
    ('queryType' in wrapper && wrapper.queryType !== 'multi')
  )
    throw invalid;
  let { query } = wrapper;
  let source: string | undefined;
  if (typeof query === 'string') {
    if (Buffer.byteLength(query) > ceilings.bytes) throw invalid;
    source = query;
    try {
      query = JSON.parse(source) as unknown;
    } catch {
      throw invalid;
    }
  }
  if (!validate(query, source)) throw invalid;
  return query;
}
