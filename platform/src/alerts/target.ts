// Can a report be watched by an alert, and with which Cube query? (Plan 4.4, package 2; tasks 4.5.1 and 4.5.2.) Pure
// functions: no database, no clock, no network. Saved alerts use alertTarget. Manual checks run the planned query in alerts/check.ts.
//
// - alertTarget reads a report and gives what an alert needs to know about it, or the one reason why it cannot be watched
//   (D-4.5-d: at first only one plain Cube query without a splitting dimension).
// - alertQuery writes the query of one check, from the report's own query. Everything of that query is carried over as it
//   is, also a key this module does not know (Cube then refuses the check as it refuses the report), except:
//   - the measures: the one watched;
//   - the report's order, limit, offset and total, and its response format: they shape a table, not a number, and a
//     limit would cut periods off. A grouped query is ordered by its time field, oldest first;
//   - with a grouping, the date range: the last complete periods, whatever range the report shows. It is written as an
//     explicit pair of local times worked out from the time the check was planned for, never as one of Cube's relative
//     phrases, which Cube would read at the moment the query happens to run.
//   Without a grouping the report's own date range is passed on word for word, a relative phrase included: Cube reads it as
//   it does for the report. Filters and segments are never read, only carried.
//
// Times are the wall clock of the query's time zone (AlertTarget.timeZone), given as text without an offset
// ("2026-09-15T07:00"), and all calculation is on that wall clock. An hour that the clocks skip is therefore a period
// without rows, and the two passes of an hour that occurs twice are one period, as in Cube's own answer.

/** The groupings an alert knows. Cube has second and minute too, and a model can define its own. */
export const GROUPINGS = ['hour', 'day', 'week', 'month', 'quarter', 'year'] as const;
export type Grouping = (typeof GROUPINGS)[number];

/** Why a report cannot be watched. */
export type TargetReason =
  | 'sql' // Semantic SQL
  | 'several-queries' // an array of queries
  | 'split' // a dimension
  | 'several-times' // more than one time field
  | 'compare' // compareDateRange
  | 'ungrouped' // raw rows
  | 'grouping' // a grouping (or a time field) this module does not know
  | 'no-measure';

/** The columns of a report that are read. */
export interface WatchedReport {
  query_kind: string;
  query: unknown;
}

export interface AlertTarget {
  /** The measures to choose from. */
  measures: string[];
  /** The time field with its grouping; null when the report gives one value. */
  time: { member: string; grouping: Grouping } | null;
  /** The time zone the query's periods are in. The local time of a check is the wall clock of this zone. */
  timeZone: string;
  /** The report's query as stored. */
  query: Readonly<Record<string, unknown>>;
}

/** What an alert watches for. The caller has checked the numbers; evaluate refuses one that makes no sense. */
export type AlertRule =
  | { kind: 'level'; is: 'above' | 'below'; line: number }
  | { kind: 'change'; direction: 'rise' | 'fall' | 'either'; percent: number }
  | { kind: 'unusual' };

/** How many earlier values "unusual" looks at, at most. */
export const EARLIER_VALUES = 30;

// ---- Local time ------------------------------------------------------------------------------------------------------

const LOCAL_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?$/;

/**
 * A wall-clock time as a number that can be calculated with (the milliseconds the same clock would show in UTC). Text with
 * an offset or a "Z" is refused: it names a moment, not a wall-clock time, and would be read in the wrong zone.
 */
export function readLocal(text: string): number {
  const ms = LOCAL_TIME.test(text) ? Date.parse(`${text}Z`) : NaN;
  // Date.parse turns 30 February into 2 March; a date that does not come back as it was is no date.
  if (Number.isNaN(ms) || !writeLocal(ms).startsWith(text)) throw new Error('not a local time (YYYY-MM-DDTHH:MM)');
  return ms;
}

/** The text of a wall-clock time, as Cube writes it: "2026-09-01T00:00:00.000". */
export function writeLocal(ms: number): string {
  return new Date(ms).toISOString().slice(0, -1);
}

/** The start of the period that contains a time. Weeks start on Monday. */
export function startOf(ms: number, grouping: Grouping): number {
  const d = new Date(ms);
  if (grouping === 'hour') return d.setUTCMinutes(0, 0, 0);
  d.setUTCHours(0, 0, 0, 0);
  if (grouping === 'week') d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
  else if (grouping === 'month') d.setUTCDate(1);
  else if (grouping === 'quarter') d.setUTCMonth(d.getUTCMonth() - (d.getUTCMonth() % 3), 1);
  else if (grouping === 'year') d.setUTCMonth(0, 1);
  return d.getTime();
}

/** The start of a period, moved by whole periods. */
export function shift(start: number, grouping: Grouping, by: number): number {
  const d = new Date(start);
  if (grouping === 'hour') return d.setUTCHours(d.getUTCHours() + by);
  if (grouping === 'day') return d.setUTCDate(d.getUTCDate() + by);
  if (grouping === 'week') return d.setUTCDate(d.getUTCDate() + 7 * by);
  if (grouping === 'month') return d.setUTCMonth(d.getUTCMonth() + by);
  if (grouping === 'quarter') return d.setUTCMonth(d.getUTCMonth() + 3 * by);
  return d.setUTCFullYear(d.getUTCFullYear() + by);
}

/** The start of the last complete period: the one before the period that contains the local time. */
export function lastCompletePeriod(localNow: string, grouping: Grouping): number {
  return shift(startOf(readLocal(localNow), grouping), grouping, -1);
}

/** The dates from the start of one period to the last millisecond of another. */
function pair(first: number, last: number, grouping: Grouping): [string, string] {
  return [writeLocal(first), writeLocal(shift(last, grouping, 1) - 1)];
}

// ---- The report ------------------------------------------------------------------------------------------------------

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
/** A member by name. Cube's member expressions (an object, or its JSON text) are not names. */
const isName = (v: unknown): v is string => typeof v === 'string' && /^\w+(\.\w+)+$/.test(v);
const isEmpty = (v: unknown): boolean => v === undefined || v === null || (Array.isArray(v) && v.length === 0);

/** What an alert can watch in a report, or why it cannot be watched. The first reason in the order of TargetReason. */
export function alertTarget(report: WatchedReport): { target: AlertTarget } | { reason: TargetReason } {
  const { query } = report;
  if (report.query_kind !== 'json' || (isObject(query) && 'sql' in query)) return { reason: 'sql' };
  if (Array.isArray(query)) return { reason: 'several-queries' };
  if (!isObject(query)) return { reason: 'no-measure' };
  if (!isEmpty(query.dimensions)) return { reason: 'split' };

  const times = query.timeDimensions;
  if (Array.isArray(times) && times.length > 1) return { reason: 'several-times' };
  const td: unknown = isEmpty(times) ? null : Array.isArray(times) ? times[0] : times;
  if (isObject(td) && td.compareDateRange !== undefined) return { reason: 'compare' };
  if (!isEmpty(query.ungrouped) && query.ungrouped !== false) return { reason: 'ungrouped' };

  let time: AlertTarget['time'] = null;
  if (!isEmpty(times)) {
    if (!Array.isArray(times) || !isObject(td) || !isName(td.dimension)) return { reason: 'grouping' };
    if (td.granularity !== undefined) {
      const grouping = GROUPINGS.find((g) => g === td.granularity);
      if (!grouping) return { reason: 'grouping' };
      time = { member: td.dimension, grouping };
    }
  }

  const measures = Array.isArray(query.measures) ? [...new Set((query.measures as unknown[]).filter(isName))] : [];
  if (measures.length === 0) return { reason: 'no-measure' };
  // Cube's own default. A zone that is no text stays in the query for Cube, which reads 0, false and null as UTC too and
  // refuses the others.
  const timeZone = typeof query.timezone === 'string' && query.timezone !== '' ? query.timezone : 'UTC';
  return { target: { measures, time, timeZone, query } };
}

// ---- The query of a check --------------------------------------------------------------------------------------------

/** What a check does not take from the report: what is replaced, and what only shapes a table. */
const NOT_CARRIED = new Set(['measures', 'order', 'limit', 'offset', 'total', 'responseFormat', 'timezone']);

/** The periods a rule needs, the last complete one included. */
function periodsFor(rule: AlertRule): number {
  if (rule.kind === 'level') return 1;
  return rule.kind === 'change' ? 2 : EARLIER_VALUES + 1;
}

/**
 * The Cube query of one check. localNow is the time the check was planned for, as the wall clock of target.timeZone; the
 * same text goes to evaluate.
 */
export function alertQuery(
  target: AlertTarget,
  measure: string,
  rule: AlertRule,
  localNow: string,
): Record<string, unknown> {
  if (!target.measures.includes(measure)) throw new Error('the measure is not one of the report');
  const { query, time } = target;
  const out: Record<string, unknown> = {
    ...Object.fromEntries(Object.entries(query).filter(([key]) => !NOT_CARRIED.has(key))),
    measures: [measure],
    timezone: query.timezone === undefined || query.timezone === '' ? 'UTC' : query.timezone,
  };
  if (time) {
    const last = lastCompletePeriod(localNow, time.grouping);
    const first = shift(last, time.grouping, 1 - periodsFor(rule));
    const [td] = query.timeDimensions as [Record<string, unknown>]; // alertTarget has made sure of the one
    out.timeDimensions = [{ ...td, dateRange: pair(first, last, time.grouping) }];
    out.order = { [time.member]: 'asc' };
  }
  return structuredClone(out);
}
