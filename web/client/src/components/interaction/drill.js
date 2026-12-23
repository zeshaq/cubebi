// The queries behind a clicked figure (plan 2.4, C4 and C5): its rows, and its period split into shorter ones. It imports
// only its neighbours, so that Node's test runner loads it as it is (tests/web/interaction-drill.test.mjs). The shared cases
// in tests/api/fixtures/drill-cases.json hold what these functions make; the API tests send the same queries to Cube.
//
// Both take the query that was SENT and, of the answer, only its time dimensions (`answered`), where Cube has turned "last
// 12 months" into dates. The answer's query also holds the person's own access filter, which must never come into a query
// of ours, so these functions do not take it. `meta` is the person's own model, as loadMeta() gives it: a list of views.
//
// They answer { query, leftOut } or { reason }. `leftOut` names the members of filters that could not be kept. A reason is
// a fixed key; the page has the sentence:
//   not-a-value, time-not-grouped, unknown-grain, bad-period   as for a pick (filters.js)
//   no-measure            no figure was clicked, but a dimension or a period
//   unknown-measure       the person's model does not hold the measure
//   no-drill-members      the model names no rows behind this measure
//   drill-members-hidden  it does, but this person may see none of those fields
//   compares-periods      the query has `compareDateRange`
//   range-unknown         the answer does not say which dates the report covers
//   outside-range         nothing is left of the clicked period inside the report's dates
//   no-period             (split) the figure has no period, or stands for the rows without a date
//   not-finer             (split) the clicked period cannot be split into `grain`

import { isPart, partProblem, periodOf, splitByKind } from './filters.js';
import { finerGrains, intersect, isAbsoluteRange } from './timeBuckets.js';

/** One more than the panel shows, so that it can say "there are more". */
export const DETAIL_LIMIT = 501;

/** The person's model as two maps, member to entry. */
function indexOf(meta) {
  const entries = (kind) => new Map((meta || []).flatMap((view) => (view[kind] || []).map((m) => [m.name, m])));
  return { measures: entries('measures'), dimensions: entries('dimensions') };
}

/** The report's own date range of each of its time fields: { ranges: Map member -> range or null } or { reason }. */
function rangesOf(query, answered) {
  const ranges = new Map();
  for (const td of query.timeDimensions || []) {
    if (td.compareDateRange) return { reason: 'compares-periods' };
    let range = ranges.get(td.dimension) || null;
    if (td.dateRange) {
      const answers = (answered || []).filter((a) => a.dimension === td.dimension
        && (a.granularity || null) === (td.granularity || null) && isAbsoluteRange(a.dateRange));
      if (answers.length === 0) return { reason: 'range-unknown' };
      for (const { dateRange } of answers) {
        // The first one against itself, so that whole days are written as dates.
        range = intersect(range || dateRange, dateRange);
        if (!range) return { reason: 'outside-range' };
      }
    }
    ranges.set(td.dimension, range);
  }
  return { ranges };
}

/** What the rows and a split have in common: { times: Map member -> range, filters, leftOut, rest } or { reason }. */
function scopeOf({ query, answered, mark, index }) {
  const { ranges, reason } = rangesOf(query, answered);
  if (reason) return { reason };
  // A clicked field is one of the query's own; should it not be, its period still counts.
  for (const p of mark.parts) if (p.grain && !ranges.has(p.member)) ranges.set(p.member, null);

  const times = new Map();
  const added = [];
  for (const [member, range] of ranges) {
    const period = periodOf(mark, member, range);
    if (period?.reason) return { reason: period.reason };
    if (period?.noDate) added.push(isPart({ member, grain: null, value: null }));
    // Every range stays, clicked or not: a bar "Web" of the last 12 months stands for those 12 months.
    else if (period?.range || range) times.set(member, period?.range || range);
  }
  for (const part of mark.parts) {
    if (part.grain) continue;
    const field = index.dimensions.get(part.member);
    const problem = field ? partProblem(part, field.type === 'time') : partProblem(part);
    if (problem) return { reason: problem };
    added.push(isPart(part));
  }

  const isMeasure = (name) => index.measures.has(name) || (query.measures || []).includes(name);
  const { kept, leftOut } = splitByKind(query.filters, isMeasure);
  const rest = {};
  if (query.segments?.length) rest.segments = [...query.segments];
  if (query.timezone) rest.timezone = query.timezone;
  return { times, filters: [...kept, ...added], leftOut, rest };
}

/** The measure's entry in the person's model, or why there is none: { measure } or { reason }. */
function measureOf(mark, index) {
  if (!mark || mark.copyOnly) return { reason: 'not-a-value' };
  if (!mark.measure) return { reason: 'no-measure' };
  const measure = index.measures.get(mark.measure);
  return measure ? { measure } : { reason: 'unknown-measure' };
}

/** The query for the rows behind a clicked figure. */
export function detailQuery({ query, answered, mark, meta }) {
  const index = indexOf(meta);
  const { measure, reason } = measureOf(mark, index);
  if (reason) return { reason };
  const named = measure.drillMembersGrouped || {};
  const measures = (named.measures || []).filter((m) => index.measures.has(m));
  const dimensions = (named.dimensions || []).filter((m) => index.dimensions.has(m));
  if (measures.length + dimensions.length === 0) {
    const some = (named.measures || []).length + (named.dimensions || []).length > 0;
    return { reason: some ? 'drill-members-hidden' : 'no-drill-members' };
  }
  const scope = scopeOf({ query, answered, mark, index });
  if (scope.reason) return { reason: scope.reason };
  return {
    query: {
      measures,
      dimensions,
      timeDimensions: [...scope.times].map(([dimension, dateRange]) => ({ dimension, dateRange })),
      // The measure's own condition, so that the rows behind "Completed orders" are completed orders.
      filters: [...scope.filters, { member: mark.measure, operator: 'measureFilter' }],
      ...scope.rest,
      limit: DETAIL_LIMIT,
    },
    leftOut: scope.leftOut,
  };
}

/**
 * The query that shows the clicked figure per `grain` inside its period. A mark with periods of several time fields (a
 * table) is split along the first one that has such parts; the others stay as they are.
 */
export function timeQuery({ query, answered, mark, meta, grain }) {
  const index = indexOf(meta);
  const { reason } = measureOf(mark, index);
  if (reason) return { reason };
  const periods = mark.parts.filter((p) => p.grain && p.value !== null && p.value !== undefined);
  if (periods.length === 0) return { reason: 'no-period' };
  const scope = scopeOf({ query, answered, mark, index });
  if (scope.reason) return { reason: scope.reason };
  const split = periods.find((p) => finerGrains(p.grain).includes(grain));
  if (!split) return { reason: 'not-finer' };
  return {
    query: {
      measures: [mark.measure],
      dimensions: [],
      timeDimensions: [...scope.times].map(([dimension, dateRange]) => (
        dimension === split.member ? { dimension, granularity: grain, dateRange } : { dimension, dateRange })),
      filters: scope.filters,
      ...scope.rest,
    },
    leftOut: scope.leftOut,
  };
}
