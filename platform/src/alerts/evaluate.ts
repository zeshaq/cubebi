// One check of an alert: does its condition hold? (Plan 4.4, package 2; tasks 4.5.2 and 4.5.3.) Pure functions: no
// database, no clock, no network.
//
// With a grouping, only the last complete period counts: the one before the period that contains the local time the check
// was planned for (src/alerts/target.ts). A later or unfinished period in the answer is ignored.
//
// A period without a row is missing, never zero: Cube leaves out a period without rows, and "nothing was sold" and "the
// data did not arrive" look the same. So it is "no data" for every condition, also for "below 100" on the day of an
// outage; the owner then hears of the missing data (src/alerts/state.ts), not of a fall that nobody measured.
//
// An answer of another shape than alertQuery asked for is an error (thrown), not "no data".
import {
  EARLIER_VALUES,
  lastCompletePeriod,
  readLocal,
  shift,
  startOf,
  writeLocal,
  type AlertRule,
  type AlertTarget,
} from './target.js';

export type NoDataReason =
  | 'no-rows' // no row for the last complete period
  | 'not-a-number' // the value is null (also a masked measure), or no number
  | 'no-previous' // "change": no number in the period just before
  | 'previous-zero' // "change": there is no percentage of nothing
  | 'too-few-values'; // "unusual": still learning

/** The numbers behind an answer, as far as they are known. */
export interface Numbers {
  /** The start of the period that was looked at, as local time; null without a grouping. */
  period: string | null;
  value: number | null;
  /** "change": the previous value, and the change in percent of its size (a rise is positive). */
  previous?: number;
  percent?: number;
  /** "unusual": how many earlier values there were, their median and MAD, and the band of what is usual. */
  earlier?: number;
  median?: number;
  mad?: number;
  low?: number;
  high?: number;
}

export type Verdict =
  { answer: 'holds' | 'holds-not'; numbers: Numbers } | { answer: 'no-data'; reason: NoDataReason; numbers: Numbers };

export interface CheckInput {
  target: Pick<AlertTarget, 'time'>;
  measure: string;
  rule: AlertRule;
  /** The rows of Cube's answer to alertQuery, made with the same localNow. */
  rows: readonly Readonly<Record<string, unknown>>[];
  /** The time the check was planned for, as the wall clock of the target's time zone. */
  localNow: string;
  /**
   * Without a grouping: the values (Numbers.value, where it is not null) of the earlier checks, oldest first, since the
   * state last started again. What a check answered does not matter: the value of one that said too-few-values belongs
   * here as well, or "unusual" would never have enough of them. Not read with a grouping, where the answer itself holds
   * the earlier periods.
   */
  earlier: readonly number[];
}

/** "Unusual" needs this many earlier values. */
export const FEWEST_VALUES = 8;
/** The width of the usual band on each side of the median, in MADs (task 4.5.3). */
const MADS = 3;

const NUMBER = /^[+-]?(\d+(\.\d*)?|\.\d+)(e[+-]?\d+)?$/i;

/** A value of Cube's answer as a number: a number, or its text ("1234.50"). Null for everything else, "" included. */
export function toNumber(value: unknown): number | null {
  const n = typeof value === 'number' ? value : typeof value === 'string' && NUMBER.test(value) ? Number(value) : NaN;
  return Number.isFinite(n) ? n : null;
}

/** Equal but for the last bits: sums of the same rows can differ there from one query to the next. */
function same(a: number, b: number): boolean {
  return Math.abs(a - b) <= 1e-9 * Math.max(Math.abs(a), Math.abs(b));
}
const above = (a: number, b: number): boolean => a > b && !same(a, b);

function median(values: readonly number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  const upper = sorted[mid] ?? NaN;
  if (sorted.length % 2) return upper;
  const lower = sorted[mid - 1] ?? NaN;
  const sum = lower + upper;
  return Number.isFinite(sum) ? sum / 2 : lower / 2 + upper / 2;
}

/** The values by the start of their period. Every key must be the start of a period as this module counts them. */
function byPeriod(input: CheckInput, time: NonNullable<AlertTarget['time']>): Map<number, unknown> {
  const key = `${time.member}.${time.grouping}`;
  const out = new Map<number, unknown>();
  for (const row of input.rows) {
    const text = row[key];
    if (typeof text !== 'string') throw new Error('a row of the answer has no period');
    const start = readLocal(text);
    if (startOf(start, time.grouping) !== start) throw new Error('a row of the answer does not start a period');
    if (out.has(start)) throw new Error('the answer has two rows for one period');
    out.set(start, valueOf(row, input.measure));
  }
  return out;
}

function valueOf(row: Readonly<Record<string, unknown>>, measure: string): unknown {
  if (row[measure] === undefined) throw new Error('a row of the answer lacks the measure');
  return row[measure];
}

/** The value to judge, the one just before it, and up to 30 earlier ones; undefined where there is no row. */
function read(input: CheckInput): { period: string | null; value: unknown; previous: unknown; earlier: number[] } {
  const { time } = input.target;
  if (!time) {
    if (input.rows.length > 1) throw new Error('the answer has more than one row');
    const row = input.rows[0];
    return {
      period: null,
      value: row && valueOf(row, input.measure),
      previous: input.earlier.at(-1),
      earlier: input.earlier.slice(-EARLIER_VALUES),
    };
  }
  const values = byPeriod(input, time);
  const last = lastCompletePeriod(input.localNow, time.grouping);
  const earlier: number[] = [];
  for (let back = EARLIER_VALUES; back >= 1; back--) {
    const n = toNumber(values.get(shift(last, time.grouping, -back)));
    if (n !== null) earlier.push(n);
  }
  return {
    period: writeLocal(last),
    value: values.get(last),
    previous: values.get(shift(last, time.grouping, -1)),
    earlier,
  };
}

/** Whether an alert's condition holds at one check, with the numbers behind the answer. */
export function evaluate(input: CheckInput): Verdict {
  const { rule } = input;
  // A line of NaN would never hold and never say so.
  if (rule.kind === 'level' && !Number.isFinite(rule.line)) throw new Error('the line is not a number');
  if (rule.kind === 'change' && !(Number.isFinite(rule.percent) && rule.percent > 0)) {
    throw new Error('the percentage is not a number above zero');
  }
  const { period, value: raw, previous: rawPrevious, earlier } = read(input);
  const value = toNumber(raw);
  const numbers: Numbers = { period, value };
  const noData = (reason: NoDataReason): Verdict => ({ answer: 'no-data', reason, numbers });
  const answer = (holds: boolean): Verdict => ({ answer: holds ? 'holds' : 'holds-not', numbers });

  if (raw === undefined) return noData('no-rows');
  if (value === null) return noData('not-a-number');

  if (rule.kind === 'level') return answer(rule.is === 'above' ? above(value, rule.line) : above(rule.line, value));

  if (rule.kind === 'change') {
    const previous = toNumber(rawPrevious);
    if (previous === null) return noData('no-previous');
    numbers.previous = previous;
    if (previous === 0) return noData('previous-zero');
    // A large swing across zero can overflow the subtraction even for a 200% change.
    const difference = value - previous;
    const ratio = Number.isFinite(difference)
      ? difference / Math.abs(previous)
      : value / Math.abs(previous) - Math.sign(previous);
    const percent = same(value, previous) ? 0 : ratio * 100;
    if (!Number.isFinite(percent)) throw new Error('the percentage change is out of range');
    numbers.percent = percent;
    const size = rule.direction === 'rise' ? percent : rule.direction === 'fall' ? -percent : Math.abs(percent);
    return answer(size > rule.percent || same(size, rule.percent));
  }

  numbers.earlier = earlier.length;
  if (earlier.length < FEWEST_VALUES) return noData('too-few-values');
  const middle = median(earlier);
  const mad = median(earlier.map((v) => Math.abs(v - middle)));
  const low = middle - MADS * mad;
  const high = middle + MADS * mad;
  if (!Number.isFinite(low) || !Number.isFinite(high)) throw new Error('the usual band is out of range');
  Object.assign(numbers, { median: middle, mad, low, high });
  return answer(above(value, high) || above(low, value));
}
