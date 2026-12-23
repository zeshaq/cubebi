// From marks and picks to Cube's filters (plan 2.4, C2 and C8). It imports only its neighbours, so that Node's test runner
// loads it as it is (tests/web/interaction-filters.test.mjs).
//
// A pick is plan 2.3's: { not, parts: [{ member, grain, value }] }, values as text, a period by its first moment
// ('2026-11-01', '2026-11-01T13:00'). Checking a pick from an address against the model is that plan's, not done here.
//
// Why a mark gives no pick, as a fixed key (the page has the sentence):
//   not-a-value       it can only be copied ("Other", a chart that cannot say what it shows)
//   no-part           it names no field, so there is nothing to filter by (a total)
//   too-many          more than 6 parts
//   time-not-grouped  a moment of a time field without a grouping
//   unknown-grain     a period of a grouping defined in the model
//   bad-period        the value is not the start of a period of its grouping
//   too-long          a text over 200 characters

import { bucketOf, intersect, isKnownGrain, isMoment } from './timeBuckets.js';

const MAX_PARTS = 6;
const MAX_TEXT = 200;

const isNull = (value) => value === null || value === undefined;

/** The Cube filter for "is this value", or null for a period that cannot be read. */
export function isPart({ member, grain, value }) {
  if (isNull(value)) return { member, operator: 'notSet' };
  if (!grain) return { member, operator: 'equals', values: [String(value)] };
  const bucket = bucketOf(value, grain);
  return bucket && { member, operator: 'inDateRange', values: bucket };
}

/** The Cube filter for "is not this value", or null for a period that cannot be read. Rows without a value stay. */
export function notPart({ member, grain, value }) {
  if (isNull(value)) return { member, operator: 'set' };
  if (!grain) return { member, operator: 'notEquals', values: [String(value)] }; // Cube keeps rows without a value here
  const bucket = bucketOf(value, grain);
  // … and leaves them out here, so they are asked for.
  return bucket && { or: [{ member, operator: 'notInDateRange', values: bucket }, { member, operator: 'notSet' }] };
}

/** Why a part cannot be filtered by, or null. `isTime` says whether its member is a time field; without it the value's form does. */
export function partProblem({ grain, value }, isTime = isMoment(value)) {
  if (isNull(value)) return null;
  if (!grain) return isTime ? 'time-not-grouped' : null;
  if (!isKnownGrain(grain)) return 'unknown-grain';
  return bucketOf(value, grain) ? null : 'bad-period';
}

/**
 * The clicked period of the time field `member`, cut to `range` (two dates or times, or null for none):
 *   null               the mark holds no period of this field
 *   { range }          its first and last moment. A table may group one field by month and by week: both apply
 *   { noDate: true }   the rows without a date
 *   { reason }         'unknown-grain', 'bad-period', or 'outside-range' when nothing is left of it
 */
export function periodOf(mark, member, range) {
  const periods = mark.parts.filter((p) => p.member === member && p.grain);
  if (periods.length === 0) return null;
  const problem = periods.map((p) => partProblem(p)).find(Boolean);
  if (problem) return { reason: problem };
  const dated = periods.filter((p) => !isNull(p.value));
  if (dated.length === 0) return range ? { reason: 'outside-range' } : { noDate: true };
  if (dated.length < periods.length) return { reason: 'outside-range' };
  let left = range || null;
  for (const p of dated) {
    const bucket = bucketOf(p.value, p.grain);
    left = left ? intersect(left, bucket) : bucket;
    if (!left) return { reason: 'outside-range' };
  }
  return { range: left };
}

/** The members a filter or a group of filters names. */
function membersOf(filter) {
  const group = filter?.and || filter?.or;
  if (Array.isArray(group)) return group.flatMap(membersOf);
  const member = filter?.member ?? filter?.dimension; // `dimension` is Cube's older name for the same key
  return member ? [member] : [];
}

/**
 * What a drill keeps of a report's filters and what it leaves out: a filter on a measure means something else for single
 * rows, and a group that holds one cannot be taken apart. `leftOut` holds the names of all members of what is left out,
 * each once, so that the page can say it.
 */
export function splitByKind(filters, isMeasure) {
  const kept = [];
  const leftOut = new Set();
  for (const filter of filters || []) {
    const members = membersOf(filter);
    if (members.some(isMeasure)) members.forEach((m) => leftOut.add(m));
    else kept.push(filter);
  }
  return { kept, leftOut: [...leftOut] };
}

/** The pick a mark stands for, `not` for "Exclude"; or { reason }, one of the keys above. */
export function pickOf(mark, not = false) {
  if (!mark || mark.copyOnly) return { reason: 'not-a-value' };
  if (mark.parts.length === 0) return { reason: 'no-part' };
  if (mark.parts.length > MAX_PARTS) return { reason: 'too-many' };
  const parts = [];
  for (const part of mark.parts) {
    const { member, value } = part;
    const grain = part.grain || null;
    const reason = partProblem(part);
    if (reason) return { reason };
    if (isNull(value)) parts.push({ member, grain, value: null });
    else if (grain) parts.push({ member, grain, value: bucketOf(value, grain)[0].slice(0, 16) }); // a date has 10 already
    else if (String(value).length > MAX_TEXT) return { reason: 'too-long' };
    else parts.push({ member, grain, value: String(value) });
  }
  return { not: Boolean(not), parts };
}

const flat = (filter) => filter.or || [filter];

/**
 * One tile's picks as Cube filters, which Cube joins by "and": any of the `is` picks, and none of the `not` picks. One `is`
 * pick stays plain at the top level, so that its period can go into the query's time dimensions. `refused` holds the places
 * of picks that cannot be read (an unreadable period, no part): they are not applied, and the caller says so.
 */
export function filtersOfPicks(picks) {
  const refused = [];
  const wanted = []; // per `is` pick: its filters, joined by "and"
  const plain = []; // the same picks as one plain value each, while all of them are that
  const filters = [];
  (picks || []).forEach((pick, place) => {
    const parts = pick?.parts || [];
    const made = parts.map(pick?.not ? notPart : isPart);
    if (made.length === 0 || made.includes(null)) { refused.push(place); return; }
    if (pick.not) {
      // Out go only the rows that have all of its values, so a row stays when one part differs.
      filters.push(made.length === 1 ? made[0] : { or: made.flatMap(flat) });
      return;
    }
    wanted.push(made);
    if (parts.length === 1 && made[0].operator === 'equals') plain.push(made[0]);
  });
  let chosen = [];
  if (wanted.length === 1) [chosen] = wanted;
  else if (wanted.length > 1 && plain.length === wanted.length && new Set(plain.map((f) => f.member)).size === 1) {
    chosen = [{ member: plain[0].member, operator: 'equals', values: [...new Set(plain.flatMap((f) => f.values))] }];
  } else if (wanted.length > 1) chosen = [{ or: wanted.map((made) => (made.length === 1 ? made[0] : { and: made })) }];
  return { filters: [...chosen, ...filters], refused };
}

/**
 * What the other tiles' picks add to the tile `tileId`, for plan 2.3's applyView: one entry per source tile, which it joins
 * by "and". `cross` is the view state's Map of widget id to picks. The tile's own picks are left out. So are picks that cannot
 * be read, and here without a word: `refused` is not handed on, so check picks from an address first (plan 2.3).
 */
export function crossExtra(cross, tileId) {
  const extra = [];
  for (const [id, picks] of cross || []) {
    if (id === tileId) continue;
    const { filters } = filtersOfPicks(picks);
    if (filters.length > 0) extra.push({ key: `x.${id}`, filters });
  }
  return extra;
}
