// The queries of one result with Top N and a comparison (plan 2.7, package 1, step 3). Pure functions with no
// imports, so Node's test runner loads them as they are (tests/web/result-plan.test.mjs). None mutates its input:
// every query is built from a deep copy, and the returned filters, orders and time dimensions are new objects.
// `segments`, `timezone` and the report's filters are kept in each query.

const LIMIT = 5000;

const isRecord = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);

function clone(query) {
  return isRecord(query) ? structuredClone(query) : {};
}

function timeDimensionsWithoutGrouping(timeDimensions) {
  if (!Array.isArray(timeDimensions)) return timeDimensions;
  return timeDimensions.map((entry) => {
    if (!isRecord(entry)) return entry;
    const next = structuredClone(entry);
    delete next.granularity;
    return next;
  });
}

function withFilter(query, filter) {
  const filters = Array.isArray(query.filters) ? query.filters : [];
  query.filters = [...filters, filter];
  return query;
}

/** The ranking query: only `by` and the ranked measure, the date range without a grouping, the measure set. */
export function rankingQuery(query, topN) {
  const out = clone(query);
  out.measures = [topN.measure];
  out.dimensions = [topN.by];
  if (out.timeDimensions !== undefined) out.timeDimensions = timeDimensionsWithoutGrouping(out.timeDimensions);
  withFilter(out, { member: topN.measure, operator: 'set' });
  out.order = [[topN.measure, 'desc'], [topN.by, 'asc']];
  out.limit = topN.n;
  return out;
}

function equalsFilter(member, values) {
  return { member, operator: 'equals', values: [...values] };
}

function notEqualsFilter(member, values) {
  return { member, operator: 'notEquals', values: [...values] };
}

/**
 * The filter that puts a group on the ranked side (`other` false) or off it (`other` true). `equals` and
 * `notEquals` do not say what they do with a NULL group, so the NULL case is written out: a NULL among the
 * ranked values is matched with `notSet` on the ranked side and kept out with `set` on the Other side; a NULL
 * that is not ranked falls to Other with `notSet`. NULL alone gives `notSet` / `set` by themselves.
 * Returns null when nothing restricts the query (Other with no ranked values: every group is Other).
 */
function byFilter(by, values, other) {
  const list = Array.isArray(values) ? values : [];
  const hasNull = list.includes(null);
  const rest = [...new Set(list.filter((value) => value !== null))];
  if (!other) {
    if (hasNull && rest.length) return { or: [equalsFilter(by, rest), { member: by, operator: 'notSet' }] };
    if (hasNull) return { member: by, operator: 'notSet' };
    return equalsFilter(by, rest);
  }
  if (hasNull && rest.length) return { and: [notEqualsFilter(by, rest), { member: by, operator: 'set' }] };
  if (hasNull) return { member: by, operator: 'set' };
  if (rest.length) return { or: [notEqualsFilter(by, rest), { member: by, operator: 'notSet' }] };
  return null;
}

/** Drops every entry of an order that names `member`, in either Cube form (array of pairs, or object). */
function withoutMember(order, member) {
  if (Array.isArray(order)) {
    const kept = order.filter((entry) => !(Array.isArray(entry) && entry[0] === member));
    return kept.length ? kept : undefined;
  }
  if (isRecord(order)) {
    const kept = { ...order };
    delete kept[member];
    return Object.keys(kept).length ? kept : undefined;
  }
  return order;
}

/**
 * The report's query narrowed to the ranked values (main) or to everything else (Other, `other` true), capped
 * at 5000 rows. Other drops any order entry that names `by`, since the lump has no such value to sort by.
 */
export function rankedQuery(query, topN, values, other = false) {
  const out = clone(query);
  const filter = byFilter(topN.by, values, other);
  if (filter) withFilter(out, filter);
  if (other) out.dimensions = (out.dimensions || []).filter(d => d !== topN.by);
  if (other && out.order !== undefined) {
    const kept = withoutMember(out.order, topN.by);
    if (kept === undefined) delete out.order;
    else out.order = kept;
  }
  out.limit = LIMIT;
  return out;
}

/**
 * The same query over an earlier range: every time dimension that carries a date range gets `[from, to]`
 * instead, and the limit is 5000. The range is written as given ('YYYY-MM-DD' or Cube's local text).
 */
export function earlierQuery(query, range) {
  const out = clone(query);
  if (Array.isArray(out.timeDimensions) && isRecord(range) && typeof range.from === 'string' && typeof range.to === 'string') {
    out.timeDimensions = out.timeDimensions.map((entry) => {
      if (!isRecord(entry) || entry.dateRange === undefined || entry.dateRange === null) return entry;
      return { ...entry, dateRange: [range.from, range.to] };
    });
  }
  out.limit = LIMIT;
  return out;
}
