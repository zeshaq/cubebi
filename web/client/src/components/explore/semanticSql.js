const IDENT = /^[A-Za-z_][A-Za-z0-9_]*$/;
const KEYS = new Set(['measures', 'dimensions', 'timeDimensions', 'filters', 'order', 'limit']);
const GRANULARITIES = new Set(['day', 'week', 'month', 'quarter', 'year', 'hour', 'minute', 'second']);
const OPERATORS = new Set(['equals', 'notEquals', 'contains', 'notContains', 'gt', 'gte', 'lt', 'lte', 'set', 'notSet']);
const DATE = /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?)?$/;
const NUMERIC = /^-?\d+(\.\d+)?([eE][+-]?\d+)?$/;

const isObj = (v) => Boolean(v) && typeof v === 'object' && !Array.isArray(v);
const hasOnly = (v, keys) => Object.keys(v).every((k) => keys.has(k));

function memberOf(name) {
  if (typeof name !== 'string') return null;
  const parts = name.split('.');
  if (parts.length !== 2 || parts.some((p) => !IDENT.test(p) || p.startsWith('__'))) return null;
  return { view: parts[0], member: parts[1] };
}

function validDate(value) {
  if (typeof value !== 'string') return false;
  const m = DATE.exec(value);
  if (!m) return false;
  const [, y, mo, d, h, mi, s] = m;
  const year = Number(y), month = Number(mo), day = Number(d);
  if (month < 1 || month > 12 || day < 1) return false;
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  if (day > [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1]) return false;
  if (h !== undefined && (Number(h) > 23 || Number(mi) > 59 || (s !== undefined && Number(s) > 59))) return false;
  return true;
}

function literal(value) {
  if (typeof value === 'string') {
    if (/[\u0000-\u001f\u007f]/.test(value)) return null;
    return `'${value.replaceAll("'", "''")}'`;
  }
  if (typeof value === 'number') return Number.isFinite(value) ? String(value) : null;
  if (typeof value === 'boolean') return value ? 'TRUE' : 'FALSE';
  return null;
}

function numeric(value) {
  if (typeof value === 'number') return Number.isFinite(value) ? String(value) : null;
  if (typeof value === 'string' && NUMERIC.test(value)) return value;
  return null;
}

function parseFilters(raw, view, filterable) {
  if (raw === undefined) return [];
  if (!Array.isArray(raw)) return null;
  const out = [];
  for (const f of raw) {
    if (!isObj(f) || !hasOnly(f, new Set(['member', 'operator', 'values']))) return null;
    const parsed = memberOf(f.member);
    if (!parsed || parsed.view !== view || !filterable.has(parsed.member) || !OPERATORS.has(f.operator)) return null;
    if (f.operator === 'set' || f.operator === 'notSet') {
      if (f.values !== undefined && (!Array.isArray(f.values) || f.values.length)) return null;
      out.push({ member: f.member, operator: f.operator });
      continue;
    }
    if (!Array.isArray(f.values) || !f.values.length) return null;
    if (f.operator === 'contains' || f.operator === 'notContains') {
      if (f.values.length !== 1 || typeof f.values[0] !== 'string' || /[\u0000-\u001f\u007f]/.test(f.values[0])) return null;
      out.push({ member: f.member, operator: f.operator, values: [...f.values] });
      continue;
    }
    if (f.operator === 'gt' || f.operator === 'gte' || f.operator === 'lt' || f.operator === 'lte') {
      if (f.values.length !== 1 || numeric(f.values[0]) === null) return null;
      out.push({ member: f.member, operator: f.operator, values: [...f.values] });
      continue;
    }
    if (new Set(f.values.map((v) => typeof v)).size !== 1 || f.values.some((v) => literal(v) === null)) return null;
    out.push({ member: f.member, operator: f.operator, values: [...f.values] });
  }
  return out;
}

function parseOrder(raw, selected) {
  if (raw === undefined) return [];
  const entries = Array.isArray(raw) ? raw.map((e) => (Array.isArray(e) && e.length === 2 ? e : null))
    : isObj(raw) ? Object.entries(raw) : null;
  if (!entries) return null;
  const seen = new Set();
  const out = [];
  for (const entry of entries) {
    if (!entry || typeof entry[0] !== 'string' || !selected.has(entry[0]) || (entry[1] !== 'asc' && entry[1] !== 'desc') || seen.has(entry[0])) return null;
    seen.add(entry[0]);
    out.push([entry[0], entry[1]]);
  }
  return out;
}

function parse(query) {
  if (!isObj(query) || !hasOnly(query, KEYS)) return null;
  const view = { value: null };
  const collect = (names, key) => {
    const list = query[key] === undefined ? [] : query[key];
    if (!Array.isArray(list) || list.some((n) => memberOf(n) === null)) return null;
    const seen = new Set();
    for (const name of list) {
      if (seen.has(name)) return null;
      seen.add(name);
      const { view: v } = memberOf(name);
      if (view.value === null) view.value = v;
      else if (view.value !== v) return null;
    }
    return list;
  };
  const measures = collect(null, 'measures');
  const dimensions = collect(null, 'dimensions');
  if (measures === null || dimensions === null || (measures.length + dimensions.length) === 0 && !Array.isArray(query.timeDimensions)) {
    if (measures === null || dimensions === null) return null;
  }
  const rawTime = query.timeDimensions === undefined ? [] : query.timeDimensions;
  if (!Array.isArray(rawTime) || rawTime.length > 1) return null;
  const timeDimensions = [];
  for (const td of rawTime) {
    if (!isObj(td) || !hasOnly(td, new Set(['dimension', 'granularity', 'dateRange'])) || !GRANULARITIES.has(td.granularity)) return null;
    const parsed = memberOf(td.dimension);
    if (!parsed || (view.value !== null && parsed.view !== view.value)) return null;
    if (view.value === null) view.value = parsed.view;
    if (td.dateRange !== undefined && (!Array.isArray(td.dateRange) || td.dateRange.length !== 2 || !td.dateRange.every(validDate))) return null;
    timeDimensions.push({ dimension: td.dimension, granularity: td.granularity, ...(td.dateRange ? { dateRange: [...td.dateRange] } : {}) });
  }
  if (view.value === null || !measures.length && !dimensions.length && !timeDimensions.length) return null;
  const filterable = new Set([...dimensions, ...timeDimensions.map((t) => t.dimension)].map((n) => memberOf(n).member));
  const filters = parseFilters(query.filters, view.value, filterable);
  if (filters === null) return null;
  const selected = new Set([...measures, ...dimensions, ...timeDimensions.map((t) => t.dimension)]);
  const order = parseOrder(query.order, selected);
  if (order === null) return null;
  if (query.limit !== undefined && (!Number.isInteger(query.limit) || query.limit < 1 || query.limit > 50000)) return null;
  return { view: view.value, measures, dimensions, timeDimensions, filters, order, ...(query.limit !== undefined ? { limit: query.limit } : {}) };
}

export function asSql(query) {
  const q = parse(query);
  if (!q) return null;
  const select = [
    ...q.dimensions.map((name) => memberOf(name).member),
    ...q.timeDimensions.map((t) => `DATE_TRUNC('${t.granularity}', ${memberOf(t.dimension).member}) AS ${memberOf(t.dimension).member}_${t.granularity}`),
    ...q.measures.map((name) => `MEASURE(${memberOf(name).member}) AS ${memberOf(name).member}`),
  ];
  const names = [...q.dimensions, ...q.timeDimensions.map((t) => t.dimension), ...q.measures];
  const where = [];
  const td = q.timeDimensions[0];
  if (td?.dateRange) {
    const [start, end] = td.dateRange;
    const member = memberOf(td.dimension).member;
    let upper = `<= '${end}'`;
    if (end.length === 10) {
      if (end === '9999-12-31') return null;
      const next = new Date(Date.parse(end) + 86400000).toISOString().slice(0, 10);
      upper = `< '${next}'`;
    }
    where.push(`${member} >= '${start}' AND ${member} ${upper}`);
  }
  for (const f of q.filters) {
    const m = memberOf(f.member).member;
    if (f.operator === 'set') where.push(`${m} IS NOT NULL`);
    else if (f.operator === 'notSet') where.push(`${m} IS NULL`);
    else if (f.operator === 'contains' || f.operator === 'notContains') {
      const pattern = f.values[0].replaceAll('\\', '\\\\').replaceAll('%', '\\%').replaceAll('_', '\\_').replaceAll("'", "''");
      const like = `ILIKE '%${pattern}%' ESCAPE '\\'`;
      where.push(f.operator === 'contains' ? `${m} ${like}` : `(${m} NOT ${like} OR ${m} IS NULL)`);
    } else if (f.operator === 'gt' || f.operator === 'gte' || f.operator === 'lt' || f.operator === 'lte') {
      where.push(`${m} ${{ gt: '>', gte: '>=', lt: '<', lte: '<=' }[f.operator]} ${numeric(f.values[0])}`);
    } else if (f.operator === 'equals' || f.operator === 'notEquals') {
      const lits = f.values.map(literal).join(', ');
      const one = f.values.length === 1;
      if (f.operator === 'equals') where.push(one ? `${m} = ${lits}` : `${m} IN (${lits})`);
      else where.push(`(${m} ${one ? '<> ' + lits : 'NOT IN (' + lits + ')'} OR ${m} IS NULL)`);
    }
  }
  let sql = `SELECT ${select.join(', ')} FROM ${q.view}`;
  if (where.length) sql += ` WHERE ${where.join(' AND ')}`;
  const grouped = q.dimensions.length + q.timeDimensions.length;
  if (grouped) sql += ` GROUP BY ${Array.from({ length: grouped }, (_, i) => i + 1).join(', ')}`;
  if (q.order.length) sql += ` ORDER BY ${q.order.map(([name, dir]) => `${names.indexOf(name) + 1} ${dir.toUpperCase()}`).join(', ')}`;
  if (q.limit !== undefined) sql += ` LIMIT ${q.limit}`;
  return sql;
}

function canonical(q) {
  return {
    view: q.view, measures: q.measures, dimensions: q.dimensions,
    timeDimensions: q.timeDimensions.map((t) => ({ dimension: t.dimension, granularity: t.granularity, ...(t.dateRange ? { dateRange: t.dateRange } : {}) })),
    filters: q.filters.map((f) => (f.operator === 'equals' || f.operator === 'notEquals'
      ? { member: f.member, operator: f.operator, values: [...new Set(f.values)].sort((a, b) => String(a).localeCompare(String(b)) || (typeof a).localeCompare(typeof b)) }
      : { member: f.member, operator: f.operator, ...(f.values ? { values: f.values } : {}) })),
    order: q.order, ...(q.limit !== undefined ? { limit: q.limit } : {}),
  };
}

export function equivalent(a, b) {
  const pa = parse(a), pb = parse(b);
  if (!pa || !pb) return false;
  return JSON.stringify(canonical(pa)) === JSON.stringify(canonical(pb));
}
