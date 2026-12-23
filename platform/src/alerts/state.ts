// What a series of an alert's checks means, and what its owner is told (plan 4.4, package 2; tasks 4.5.2 and 4.5.5). Pure
// functions: no database, no clock, no network. The state is plain JSON (the column alerts.state of package 4).
//
// The state has two halves that do not disturb each other:
// - the condition: unknown, quiet or firing. Only a check with an answer changes it, so a gap never fires and never
//   resolves: firing, error, firing is one firing;
// - the trouble: none, no data or an error. Every check changes it, and an answer ends it.
//
//   | From             | A check says | Then                          | Event                                          |
//   |------------------|--------------|-------------------------------|------------------------------------------------|
//   | unknown or quiet | holds        | firing                        | fired                                          |
//   | unknown or quiet | holds not    | quiet                         | -                                              |
//   | firing           | holds        | stays                         | - (fired, when a snooze kept it from the owner) |
//   | firing           | holds not    | quiet                         | resolved, when the owner knew                  |
//   | any              | no data      | condition as it was           | no-data, once, from the third in a row         |
//   | any              | an error     | condition as it was           | failed, once                                   |
//   | with trouble     | any answer   | no trouble, and the row above | recovered, when the owner knew                 |
//
// - "Once" is once for each kind of trouble until a check gives an answer again, also when the kinds take turns. A change
//   of kind starts the count again.
// - Every reason for no data counts, too-few-values as well: an "unusual" alert on a report without a time field says once,
//   at its third check, that it is still collecting values. The event gives the reason of the check that told.
// - There is at most one event. When an answer ends a trouble and the condition has an event of its own, that one is
//   given; it says as well that there is an answer again.
// - A snooze silences and does not blind: checks change the state, and what the owner would have been told is told at the
//   first check after the snooze that still says so.
import { createHash } from 'node:crypto';
import { HttpError } from '../errors.js';
import type { NoDataReason } from './evaluate.js';
import type { AlertRule } from './target.js';

export type TroubleKind = 'no-data' | 'error';

/** Moments are ISO texts in UTC, so that a state is the same after it was written to JSON and read again. */
export interface AlertState {
  condition: {
    is: 'unknown' | 'quiet' | 'firing';
    /** When the first check that said so began; null while unknown. */
    since: string | null;
    /** Firing: whether the owner knows of this firing. False otherwise. */
    known: boolean;
  };
  trouble: {
    kind: TroubleKind;
    /** How many checks in a row were of this kind, and when the first of them began. */
    count: number;
    since: string;
    /** The kinds the owner was told of since a check last gave an answer. */
    known: TroubleKind[];
  } | null;
  /**
   * The starts of the condition in the seven days up to the newest one, that one included: also a start that nobody was
   * told of (a snooze), and the firing that was shown while the alert was created. Empty until there is one.
   */
  starts: string[];
  /** When the last check that counted began. */
  last: string | null;
}

/** What one check gave: evaluate's answer, or an error. began is when it asked Cube, not when it ended. */
export type Check = { began: Date } & (
  { answer: 'holds' | 'holds-not' } | { answer: 'no-data'; reason: NoDataReason } | { answer: 'error' }
);

/** tell: a message to the owner. Without it the event is only shown, in the list and on the inbox item. */
export type AlertEvent =
  /** number: which start this is within seven days ("the third time this week"). */
  | { kind: 'fired'; tell: true; since: string; number: number }
  | { kind: 'resolved'; tell: false; since: string }
  | { kind: 'no-data'; tell: true; since: string; reason: NoDataReason }
  | { kind: 'failed'; tell: true; since: string }
  /** kinds: the troubles the owner was told of, which are over. */
  | { kind: 'recovered'; tell: false; kinds: TroubleKind[] };

const DAY = 24 * 60 * 60 * 1000;
const NUMBER_WINDOW = 7 * DAY;
/** The check without data, counted in a row, from which the owner is told. */
export const NO_DATA_TOLD_AT = 3;
export const LONGEST_SNOOZE_DAYS = 30;

/**
 * The state of a new alert, or of one that starts again.
 * - With the check shown while the alert was created: a condition that already holds counts as known, since the person has
 *   just read it, and as a start, so that the next one is the second. A look without an answer leaves the condition
 *   unknown and is no trouble yet.
 * - With null (after a reset, a pause, or without a look) nothing is known, and a condition that holds at the next check
 *   is told.
 */
export function begin(look: Check | null): AlertState {
  const state: AlertState = {
    condition: { is: 'unknown', since: null, known: false },
    trouble: null,
    starts: [],
    last: null,
  };
  if (!look) return state;
  const began = look.began.toISOString();
  state.last = began;
  if (look.answer === 'holds') {
    state.condition = { is: 'firing', since: began, known: true };
    state.starts = [began];
  }
  if (look.answer === 'holds-not') state.condition = { is: 'quiet', since: began, known: false };
  return state;
}

/**
 * The state after one check, and what to tell. now is when the check ended: a snooze is over once now has reached its
 * end, whenever the check began. The given state is not changed.
 *
 * A check that did not begin after the last one that counted changes nothing: it is a slow one that a newer check has
 * overtaken, or the same one again.
 */
export function step(
  state: AlertState,
  check: Check,
  now: Date,
  snoozedUntil: Date | null,
): { state: AlertState; event: AlertEvent | null } {
  const began = check.began.toISOString();
  if (state.last !== null && check.began.getTime() <= Date.parse(state.last)) return { state, event: null };
  const silent = snoozedUntil !== null && now.getTime() < snoozedUntil.getTime();
  return check.answer === 'no-data' || check.answer === 'error'
    ? withoutAnswer(state, check, began, silent)
    : withAnswer(state, check.answer === 'holds', began, silent);
}

function withoutAnswer(
  state: AlertState,
  check: Extract<Check, { answer: 'no-data' | 'error' }>,
  began: string,
  silent: boolean,
): { state: AlertState; event: AlertEvent | null } {
  const before = state.trouble;
  const kind = check.answer;
  const trouble =
    before?.kind === kind
      ? { ...before, count: before.count + 1 }
      : { kind, count: 1, since: began, known: before?.known ?? [] };
  let event: AlertEvent | null = null;
  if (!silent && !trouble.known.includes(kind)) {
    if (check.answer === 'error') event = { kind: 'failed', tell: true, since: trouble.since };
    else if (trouble.count >= NO_DATA_TOLD_AT) {
      event = { kind: 'no-data', tell: true, since: trouble.since, reason: check.reason };
    }
  }
  if (event) trouble.known = [...trouble.known, kind];
  return { state: { ...state, trouble, last: began }, event };
}

function withAnswer(
  state: AlertState,
  holds: boolean,
  began: string,
  silent: boolean,
): { state: AlertState; event: AlertEvent | null } {
  const { condition, trouble } = state;
  const next: AlertState = { ...state, trouble: null, last: began };
  let event: AlertEvent | null = null;
  if (holds) {
    if (condition.is !== 'firing') {
      const oldest = Date.parse(began) - NUMBER_WINDOW;
      next.starts = [...state.starts.filter((s) => Date.parse(s) > oldest), began];
      next.condition = { is: 'firing', since: began, known: false };
    }
    if (!next.condition.known && !silent) {
      // starts ends with this firing's own start, however long ago that was: number is the one it had then.
      event = { kind: 'fired', tell: true, since: next.condition.since ?? began, number: next.starts.length };
      next.condition = { ...next.condition, known: true };
    }
  } else if (condition.is !== 'quiet') {
    next.condition = { is: 'quiet', since: began, known: false };
    if (condition.known) event = { kind: 'resolved', tell: false, since: condition.since ?? began };
  }
  if (!event && trouble && trouble.known.length > 0) event = { kind: 'recovered', tell: false, kinds: trouble.known };
  return { state: next, event };
}

/** Refuses the end of a snooze that is not ahead, or lies more than 30 days ahead. */
export function requireSnooze(until: Date, now: Date): void {
  const ahead = until.getTime() - now.getTime();
  if (!(ahead > 0)) throw new HttpError(400, 'the snooze must end in the future');
  if (ahead > LONGEST_SNOOZE_DAYS * DAY) {
    throw new HttpError(400, `a snooze lasts at most ${LONGEST_SNOOZE_DAYS} days`);
  }
}

// ---- What makes the state start again ----------------------------------------------------------------------------------

/** What a state was made with, or what holds now. */
export interface Basis {
  reportId: number | null;
  measure: string;
  rule: AlertRule;
  /** queryHash of the report's query, not the report's version, which also counts moves. */
  queryHash: string;
  /** identityHash of the owner's groups and country, which decide the rows they see. */
  identityHash: string;
}

/** JSON with every object's keys in order: Postgres does not keep the order of a jsonb value's keys. */
function canonical(value: unknown): string {
  return JSON.stringify(value, (_key, v: unknown) =>
    typeof v === 'object' && v !== null && !Array.isArray(v)
      ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1)))
      : v,
  );
}
const hash = (value: unknown): string => createHash('sha256').update(canonical(value)).digest('hex');

export function queryHash(query: unknown): string {
  return hash(query);
}

/** The groups count as a set. */
export function identityHash(identity: { groups: readonly string[]; country: string | null }): string {
  return hash([[...new Set(identity.groups)].sort(), identity.country]);
}

/**
 * Whether the state starts again (begin(null)) and the numbers kept from earlier checks are deleted: another report,
 * measure, rule or query; other groups or another country of the owner, whose old numbers are of rows they may no longer
 * see; or a pause or stop since the state was made, after which the past is not "previous". The alert's name, its
 * schedule and the schedule's time zone are not asked for: they change nothing.
 */
export function startsAgain(made: Basis, now: Basis, pausedSince: boolean): boolean {
  return (
    pausedSince ||
    made.reportId !== now.reportId ||
    made.measure !== now.measure ||
    canonical(made.rule) !== canonical(now.rule) ||
    made.queryHash !== now.queryHash ||
    made.identityHash !== now.identityHash
  );
}
