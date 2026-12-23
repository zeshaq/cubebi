// A totals query from the query as sent: the same measures, filters, segments and time zone at a coarser grouping.
import { isAbsoluteRange } from "../interaction/timeBuckets.js";
//
// totalQuery(query, answered, keep, knownDimensions):
//   query    the ORIGINAL Cube JSON query that was sent (never the answer's query, which holds the reader's own
//            access filter, so no such filter can come into the new query)
//   answered the answer's timeDimensions array only: Cube's absolute range for each relative date range
//   keep     grouped keys to keep, e.g. ['sales.ordered_at.month', 'sales.channel']; [] for a grand total
// Returns { query } or { error } with a readable message. A grouped time field outside `keep` keeps its date
// range without its granularity; one with no date range goes. Relative date ranges are anchored to the
// answered absolute range for the same dimension and granularity. No order or offset, minimum limit 10000.

const LIMIT = 10000;

const isRecord = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const isName = (value) => typeof value === 'string' && value !== '';

/** Why a filter cannot be carried into a totals query, or null. Followed through `and` and `or`. */
function filterProblem(filter, measures, knownDimensions) {
  if (!isRecord(filter)) return 'Unsupported filter in the query.';
  for (const key of ['and', 'or']) {
    if (filter[key] === undefined || filter[key] === null) continue;
    if (Object.keys(filter).length !== 1 || !Array.isArray(filter[key]) || filter[key].length === 0) return 'Unsupported filter group in the query.';
    for (const child of filter[key]) {
      const problem = filterProblem(child, measures, knownDimensions);
      if (problem) return problem;
    }
  }
  if (filter.and !== undefined && filter.and !== null || filter.or !== undefined && filter.or !== null) return null;
  const member = filter.member ?? filter.dimension; // `dimension` is Cube's older key for the same name
  if (!isName(member) || typeof filter.operator !== 'string') return 'Unsupported filter in the query.';
  if (filter.operator === 'measureFilter' || measures.has(member) || !knownDimensions?.has(member)) {
    return `Totals are not available when a filter is on a measure or unknown member ${member}.`;
  }
  return null;
}

export function totalQuery(query, answered, keep, knownDimensions) {
  if (!isRecord(query)) return { error: 'Totals are not available without a Cube JSON query.' };
  if (query.sql !== undefined && query.sql !== null) {
    if (typeof query.sql !== 'string' || query.sql.trim() !== '') {
      return { error: 'Totals are not available for an SQL query.' };
    }
  }
  if (query.offset !== undefined && query.offset !== null) {
    return { error: 'Totals are not available for a query with an offset.' };
  }
  if (query.ungrouped) return { error: 'Totals are not available for an ungrouped query.' };

  if (!Array.isArray(query.measures) || query.measures.length === 0 || !query.measures.every(isName)) {
    return { error: 'Totals need at least one measure.' };
  }
  const measures = new Set(query.measures);

  if (keep !== undefined && keep !== null && !Array.isArray(keep)) {
    return { error: 'Unsupported grouping to keep for totals.' };
  }
  const keepList = keep ?? [];
  if (!keepList.every(isName)) return { error: 'Unsupported grouping to keep for totals.' };
  const keepSet = new Set(keepList);

  const rawDimensions = query.dimensions ?? [];
  if (!Array.isArray(rawDimensions) || !rawDimensions.every(isName)) {
    return { error: 'Unsupported dimensions in the query.' };
  }
  const dimensions = rawDimensions.filter((dimension) => keepSet.has(dimension));

  const rawTimeDimensions = query.timeDimensions ?? [];
  if (!Array.isArray(rawTimeDimensions)) return { error: 'Unsupported timeDimensions in the query.' };

  const timeDimensions = [];
  const seen = new Set();
  for (const td of rawTimeDimensions) {
    if (!isRecord(td) || !isName(td.dimension)) return { error: 'Unsupported time dimension in the query.' };
    if (td.compareDateRange !== undefined && td.compareDateRange !== null) {
      return { error: 'Totals are not available when a date range is compared with another period.' };
    }
    if (td.granularity !== undefined && td.granularity !== null && !isName(td.granularity)) {
      return { error: 'Unsupported granularity in the query.' };
    }
    const granularity = td.granularity || null;

    let dateRange;
    if (td.dateRange !== undefined && td.dateRange !== null) {
      if (typeof td.dateRange === 'string') {
        if (td.dateRange.trim() === '') return { error: 'Unsupported date range in the query.' };
        if (!Array.isArray(answered)) {
          return { error: `Missing answered dates for the relative date range ${td.dateRange} on ${td.dimension}.` };
        }
        const match = answered.find((entry) => isRecord(entry) && entry.dimension === td.dimension
          && (entry.granularity || null) === granularity && isAbsoluteRange(entry.dateRange));
        if (!match) {
          return { error: `Missing answered dates for the relative date range ${td.dateRange} on ${td.dimension}.` };
        }
        dateRange = [...match.dateRange];
      } else if (Array.isArray(td.dateRange)) {
        if (!isAbsoluteRange(td.dateRange)) return { error: 'Unsupported date range in the query.' };
        dateRange = [...td.dateRange];
      } else {
        return { error: 'Unsupported date range in the query.' };
      }
    }

    const kept = Boolean(granularity && keepSet.has(`${td.dimension}.${granularity}`));
    let entry = null;
    if (kept) entry = { dimension: td.dimension, granularity };
    else if (dateRange) entry = { dimension: td.dimension, dateRange };
    else continue; // a grouping with no date range leaves nothing behind
    if (dateRange && kept) entry.dateRange = dateRange;
    const key = JSON.stringify(entry);
    if (!seen.has(key)) {
      seen.add(key);
      timeDimensions.push(entry);
    }
  }

  const rawFilters = query.filters ?? [];
  if (!Array.isArray(rawFilters)) return { error: 'Unsupported filters in the query.' };
  for (const filter of rawFilters) {
    const problem = filterProblem(filter, measures, knownDimensions);
    if (problem) return { error: problem };
  }

  if (query.segments !== undefined && query.segments !== null
    && (!Array.isArray(query.segments) || !query.segments.every(isName))) {
    return { error: 'Unsupported segments in the query.' };
  }
  if (query.timezone !== undefined && query.timezone !== null && typeof query.timezone !== 'string') {
    return { error: 'Unsupported time zone in the query.' };
  }

  const out = { measures: [...query.measures], dimensions, timeDimensions };
  if (rawFilters.length) out.filters = structuredClone(rawFilters);
  if (query.segments?.length) out.segments = [...query.segments];
  if (typeof query.timezone === 'string' && query.timezone !== '') out.timezone = query.timezone;
  out.limit = Math.max(LIMIT, Number(query.limit) || 0);
  return { query: out };
}
