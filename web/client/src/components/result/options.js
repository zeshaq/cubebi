const TOPN_KEYS = new Set(['n', 'by', 'measure', 'other']);
const RESULT_KEYS = new Set(['topN', 'compare', 'calculated']);

function isRecord(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function validTopN(value) {
  if (!isRecord(value)) return null;
  for (const key of Object.keys(value)) if (!TOPN_KEYS.has(key)) return null;
  if (!Number.isInteger(value.n) || value.n < 1 || value.n > 50) return null;
  if (typeof value.by !== 'string' || value.by === '') return null;
  if (typeof value.measure !== 'string' || value.measure === '') return null;
  if (typeof value.other !== 'boolean') return null;
  return { n: value.n, by: value.by, measure: value.measure, other: value.other };
}

export function resultOptions(viz) {
  try {
    if (!isRecord(viz)) return {};
    if (viz.type === 'kpi') return {};
    const result = viz.result;
    if (!isRecord(result)) return {};
    for (const key of Object.keys(result)) if (!RESULT_KEYS.has(key)) return {};
    const topN = validTopN(result.topN);
    const compare = result.compare === 'previous' || result.compare === 'year' ? result.compare : null;
    if ((result.topN !== undefined && !topN) || (result.compare !== undefined && !compare)) return {};
    return { ...(result.calculated !== undefined ? { calculated: result.calculated } : {}), ...(topN ? {topN} : {}), ...(compare ? {compare} : {}) };
  } catch {
    return {};
  }
}

// ---- availability --------------------------------------------------------------------------

function memberLookup(members) {
  if (members instanceof Map) return (name) => members.get(name);
  if (Array.isArray(members)) {
    const map = new Map();
    for (const m of members) if (m && typeof m.name === 'string' && !map.has(m.name)) map.set(m.name, m);
    return (name) => map.get(name);
  }
  if (isRecord(members)) return (name) => (Object.hasOwn(members, name) ? members[name] : undefined);
  return () => undefined;
}

function collectFilters(filters, into) {
  if (!Array.isArray(filters)) {
    if (filters !== undefined && filters !== null) into.unreadable = true;
    return;
  }
  for (const filter of filters) {
    if (!isRecord(filter)) { into.unreadable = true; continue; }
    if (Array.isArray(filter.and) || Array.isArray(filter.or)) {
      if (Array.isArray(filter.and)) collectFilters(filter.and, into);
      if (Array.isArray(filter.or)) collectFilters(filter.or, into);
      if (!Array.isArray(filter.and) && !Array.isArray(filter.or)) into.unreadable = true;
      continue;
    }
    const member = typeof filter.member === 'string' ? filter.member : typeof filter.dimension === 'string' ? filter.dimension : null;
    if (member === null) { into.unreadable = true; continue; }
    into.members.push(member);
  }
}

function globalBlocker(query, lookup) {
  if (!isRecord(query)) return 'bad-query';
  if (typeof query.sql === 'string') return 'sql';
  const found = { members: [], unreadable: false };
  collectFilters(query.filters, found);
  if (found.unreadable) return 'unreadable-filter';
  const timeDims = Array.isArray(query.timeDimensions) ? query.timeDimensions : [];
  for (const name of found.members) {
    const entry = lookup(name);
    if (!entry) return 'unknown-member';
    if (entry.aggType || entry.kind === "measure" || query.measures?.includes(name)) {
      return "measure-filter";
    }
  }
  if (query.ungrouped) return 'ungrouped';
  if (typeof query.offset === 'number' && query.offset > 0) return 'offset';
  const grouped = timeDims.filter((t) => t && typeof t === 'object' && t.granularity);
  if (grouped.length > 1) return 'two-time-dimensions';
  if (timeDims.some(t => t?.compareDateRange) || query.compareDateRange !== undefined) return 'compare-date-range';
  return null;
}

const GRAINS = new Set(['day', 'week', 'month', 'quarter', 'year']);
const BY_TYPES = new Set(['string', 'number', 'boolean']);

function topNAvailability(query, topN, lookup) {
  if (!topN) return { ok: true };
  const blocker = globalBlocker(query, lookup);
  if (blocker) return { ok: false, reason: blocker };
  if (!Number.isInteger(topN.n) || topN.n < 1 || topN.n > 50 || typeof topN.by !== 'string' || topN.by === ''
    || typeof topN.measure !== 'string' || topN.measure === '' || typeof topN.other !== 'boolean') {
    return { ok: false, reason: 'invalid-top-n' };
  }
  if (!(Array.isArray(query.dimensions) && query.dimensions.includes(topN.by))) return { ok: false, reason: 'by-not-in-query' };
  if (!(Array.isArray(query.measures) && query.measures.includes(topN.measure))) return { ok: false, reason: 'measure-not-in-query' };
  if (!lookup(topN.measure)) return { ok: false, reason: 'measure-not-in-query' };
  const entry = lookup(topN.by);
  if (!entry || entry.aggType || !BY_TYPES.has(entry.type)) return { ok: false, reason: 'by-type' };
  return { ok: true };
}

function validDateParts(value) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return false;
  const date = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
  return date.getUTCFullYear() === Number(match[1]) && date.getUTCMonth() === Number(match[2]) - 1 && date.getUTCDate() === Number(match[3]);
}

function wholeDayRange(range) {
  if (!Array.isArray(range) || range.length !== 2) return null;
  const start = /^(\d{4}-\d{2}-\d{2})(?:T00:00:00\.000)?$/.exec(range[0]);
  const end = /^(\d{4}-\d{2}-\d{2})(?:T23:59:59\.999)?$/.exec(range[1]);
  if (!start || !end || !validDateParts(start[1]) || !validDateParts(end[1]) || start[1] > end[1]) return null;
  return { from: start[1], to: end[1] };
}

function compareAvailability(query, compare, lookup) {
  if (!compare) return { ok: true };
  const blocker = globalBlocker(query, lookup);
  if (blocker) return { ok: false, reason: blocker };
  const ranged = (Array.isArray(query.timeDimensions) ? query.timeDimensions : []).filter((t) => t && typeof t === 'object' && t.dateRange !== undefined && t.dateRange !== null && t.dateRange !== '');
  if (ranged.length === 0) return { ok: false, reason: 'no-date-range' };
  if (ranged.length > 1) return { ok: false, reason: 'two-ranges' };
  const td = ranged[0];
  if (!query.measures?.length) return { ok: false, reason: 'no-measures' };
  if (query.timeDimensions.some(t => t?.granularity && t !== td)) return { ok: false, reason: 'bad-granularity' };
  if (td.granularity && !GRAINS.has(td.granularity)) return { ok: false, reason: 'bad-granularity' };
  if (Array.isArray(td.dateRange)) {
    if (!wholeDayRange(td.dateRange)) return { ok: false, reason: 'bad-range' };
  } else if (typeof td.dateRange !== 'string') {
    return { ok: false, reason: 'bad-range' };
  }
  return { ok: true };
}

export function availability(query, options, members) {
  const lookup = memberLookup(members);
  const topN = isRecord(options) ? options.topN : null;
  const compare = isRecord(options) ? options.compare : null;
  return {
    topN: explain(topNAvailability(query, topN, lookup)),
    compare: explain(compareAvailability(query, compare, lookup)),
  };
}

function explain(status) {
  if (status.ok) return status;
  const reasons = {
    'no-measures': 'Add a measure to compare periods.',
    'no-date-range': 'Choose a date range to compare periods.',
    'bad-range': 'Choose a range of whole days.',
    'two-ranges': 'Use just one date range.',
    'bad-granularity': 'Group the selected date range by day, week, month, quarter or year.',
    'by-not-in-query': 'Choose a group from the query.',
    'measure-not-in-query': 'Choose a measure from the query.',
    'by-type': 'Choose a text, numeric or boolean group.',
    'measure-filter': 'Remove filters on measures first.',
    'unknown-member': 'A filtered field is unavailable.',
    'offset': 'Remove the row offset first.',
    'two-time-dimensions': 'Group by a single date field.',
    'ungrouped': 'This requires a grouped query.',
  };
  return { ok: false, reason: reasons[status.reason] || 'This query does not support that setting.' };
}
