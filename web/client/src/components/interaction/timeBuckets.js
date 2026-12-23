// The periods a grouping makes, and the parts of a period (plan 2.4, C5). Plain JavaScript with no imports, so that Node's
// test runner loads it as it is (tests/web/interaction-time.test.mjs).
//
// Cube answers local time without a zone ('2026-11-01T00:00:00.000'). All arithmetic here is done in UTC on that text, so
// no result depends on the zone of the machine and no day has 23 or 25 hours.

const MINUTE = 60_000;
const DAY = 86_400_000;

// Which shorter groupings add up to a longer one. Week is offered from nothing longer, because weeks cross its edges.
const FINER = {
  year: ['quarter', 'month', 'day'],
  quarter: ['month', 'day'],
  month: ['day'],
  week: ['day'],
  day: ['hour'],
  hour: ['minute'],
  minute: [],
};

// The forms read: the answer's ('…T00:00:00.000'), a pick's ('2026-11-01', '2026-11-01T13:00') and those of a date range.
const FORM = /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2})(?::(\d{2})\.(\d{3}))?)?$/;
const ANSWER_FORM = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}$/;

const text = (ms) => new Date(ms).toISOString().slice(0, 23);
const day = (ms) => text(ms).slice(0, 10);

/** The moment of a text as { ms, dateOnly }, or null when it is none (a wrong form, 30 February, 25:00). */
function read(value) {
  const m = typeof value === 'string' ? FORM.exec(value) : null;
  if (!m) return null;
  const [year, month, date, hour, minute, second, milli] = m.slice(1).map((part) => Number(part ?? 0));
  const ms = Date.UTC(year, month - 1, date, hour, minute, second, milli);
  // A date that does not exist rolls over, so it no longer reads as it was written.
  const full = value.length === 10 ? `${value}T00:00:00.000` : value.length === 16 ? `${value}:00.000` : value;
  return Number.isFinite(ms) && text(ms) === full ? { ms, dateOnly: value.length === 10 } : null;
}

/** The first moment after the period of `grain` that begins at `ms`, or null when no such period begins there. */
function nextStart(ms, grain) {
  const d = new Date(ms);
  if (grain === 'minute') return ms % MINUTE === 0 ? ms + MINUTE : null;
  if (grain === 'hour') return ms % (60 * MINUTE) === 0 ? ms + 60 * MINUTE : null;
  if (ms % DAY !== 0) return null;
  if (grain === 'day') return ms + DAY;
  if (grain === 'week') return d.getUTCDay() === 1 ? ms + 7 * DAY : null; // Monday
  if (d.getUTCDate() !== 1) return null;
  const months = { month: 1, quarter: 3, year: 12 }[grain];
  if (d.getUTCMonth() % months !== 0) return null;
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + months, 1);
}

/** Whether CubeBI knows the grouping: one of Cube's own from year to minute, not one that the model defines. */
export function isKnownGrain(grain) {
  return typeof grain === 'string' && Object.hasOwn(FINER, grain);
}

/** The groupings a period of `grain` can be split into, longest first; [] for one that cannot be split or is unknown. */
export function finerGrains(grain) {
  return isKnownGrain(grain) ? [...FINER[grain]] : [];
}

/** Whether a value has the form in which Cube answers a moment. A pick or a drill does not filter by one without a grouping. */
export function isMoment(value) {
  return typeof value === 'string' && ANSWER_FORM.test(value) && read(value) !== null;
}

/**
 * The first and last moment of the period of `grain` that begins at `value` (the answer's form or a pick's): two dates for
 * a day and longer, two texts with milliseconds for an hour and a minute. Null for a grouping that is not known and for a
 * value that is not the start of such a period; an hour or a minute needs a value with a time.
 */
export function bucketOf(value, grain) {
  const at = isKnownGrain(grain) ? read(value) : null;
  const short = grain === 'hour' || grain === 'minute';
  if (!at || (short && at.dateOnly)) return null;
  const next = nextStart(at.ms, grain);
  if (next === null) return null;
  return short ? [text(at.ms), text(next - 1)] : [day(at.ms), day(next - 1)];
}

/** A date range as [first ms, last ms]; a date as its end means the whole day. Null when it is not two readable ends. */
function readRange(range) {
  if (!Array.isArray(range) || range.length !== 2) return null;
  const from = read(range[0]);
  const to = read(range[1]);
  return from && to ? [from.ms, to.dateOnly ? to.ms + DAY - 1 : to.ms] : null;
}

/** Whether a value is a range of two dates or times. A relative one ("last 12 months") is not: only Cube can read it. */
export function isAbsoluteRange(range) {
  return readRange(range) !== null;
}

/**
 * What two ranges have in common, or null when they do not meet. Each may hold dates or times. The answer is two dates when
 * both ends are whole days, else two texts with milliseconds. A range that cannot be read is the caller's mistake (ask
 * isAbsoluteRange first): "they do not meet" would be a wrong answer.
 */
export function intersect(range, bucket) {
  const a = readRange(range);
  const b = readRange(bucket);
  if (!a || !b) throw new TypeError('intersect needs two ranges of two dates or times');
  const from = Math.max(a[0], b[0]);
  const to = Math.min(a[1], b[1]);
  if (from > to) return null;
  const wholeDays = from % DAY === 0 && (to + 1) % DAY === 0;
  return wholeDays ? [day(from), day(to)] : [text(from), text(to)];
}
