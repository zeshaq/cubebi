import type { SessionRow } from '../sessionStore.js';
import { identityFor } from '../viewAs.js';
import { HttpError } from '../errors.js';
import { alertQuery, EARLIER_VALUES, type AlertTarget, type AlertRule } from './target.js';
import { evaluate, type Verdict } from './evaluate.js';
import { begin, step, identityHash, queryHash, startsAgain, type AlertState, type Basis } from './state.js';
import { localNow } from './local.js';

export type AlertOwner = Pick<SessionRow, 'userSub' | 'claims' | 'viewAs'>;
export type AlertLoad = (session: AlertOwner, query: Record<string, unknown>) => Promise<Record<string, unknown>[]>;

// The visible log includes gaps. Keep it separate from earlier, the numeric
// observations used for comparisons, which deliberately omit gaps.
const HISTORY_LIMIT = 30;

interface CheckSummary {
  checkedAt: string;
  answer: Verdict['answer'];
  fired: boolean;
}

export interface StoredCheck {
  measure: string;
  rule: AlertRule;
  generation: number;
  basis: Basis | null;
  check_state: (AlertState & { checks?: CheckSummary[] }) | null;
  earlier: number[];
}

type ListedCheck = Pick<StoredCheck, 'measure' | 'rule' | 'basis' | 'check_state'>;

export function basisFor(
  session: AlertOwner,
  reportId: number,
  target: AlertTarget,
  { measure, rule }: ListedCheck,
): Basis {
  const identity = identityFor(session);
  return {
    reportId,
    measure,
    rule,
    queryHash: queryHash(target.query),
    identityHash: queryHash([identity.role, identityHash(identity)]),
  };
}

// Project only outcome and time from stored JSON. Old states have no log.
// Never infer a past verdict from the numeric baseline or current condition.
function summaries(state: StoredCheck['check_state']): CheckSummary[] {
  const entries = state?.checks;
  if (!Array.isArray(entries) || entries[0]?.checkedAt !== state?.last) return [];
  const history: CheckSummary[] = [];
  for (const item of entries.slice(0, HISTORY_LIMIT)) {
    if (!item) return [];
    const { checkedAt, answer, fired } = item;
    if (
      typeof checkedAt !== 'string' ||
      !Number.isFinite(Date.parse(checkedAt)) ||
      new Date(checkedAt).toISOString() !== checkedAt ||
      (history.length && checkedAt >= history[history.length - 1]!.checkedAt) ||
      !['holds', 'holds-not', 'no-data'].includes(answer) ||
      typeof fired !== 'boolean' ||
      (fired && answer !== 'holds')
    )
      return [];
    history.push({ checkedAt, answer, fired });
  }
  return history;
}

export function visibleChecks(session: AlertOwner, reportId: number, target: AlertTarget, saved: ListedCheck) {
  if (
    !saved.basis ||
    !target.measures.includes(saved.measure) ||
    startsAgain(saved.basis, basisFor(session, reportId, target, saved), false)
  )
    return [];
  return summaries(saved.check_state);
}

// Run without a database connection. The caller checks freshness and
// permission again before storing or revealing any part of the answer.
export async function checkAlert(
  session: AlertOwner,
  reportId: number,
  target: AlertTarget,
  saved: StoredCheck,
  load: AlertLoad,
  began = new Date(),
) {
  const { measure, rule } = saved;
  const basis = basisFor(session, reportId, target, saved);
  const reset = !saved.basis || !saved.check_state || startsAgain(saved.basis, basis, false);
  const state = reset ? begin(null) : saved.check_state!;
  const earlier = reset ? [] : saved.earlier;
  if (state.last && +began <= Date.parse(state.last)) throw new HttpError(409, 'Wait before checking this alert again');
  let local;
  try {
    local = localNow(began, target.timeZone);
  } catch {
    throw new HttpError(409, 'The report has an invalid time zone');
  }
  const query = alertQuery(target, measure, rule, local);
  const rows = await load(session, query);
  let verdict;
  try {
    verdict = evaluate({ target, measure, rule, localNow: local, rows, earlier });
  } catch {
    throw new HttpError(502, 'Unexpected alert query result');
  }
  const { state: updated, event } = step(state, { ...verdict, began }, began, null);
  const { value } = verdict.numbers;
  // A valid observation may still be warming up the median. Gaps must
  // neither insert a zero nor evict one of the last 30 valid observations.
  const history = target.time ? [] : value === null ? earlier : [...earlier, value].slice(-EARLIER_VALUES);
  const latest = { checkedAt: began.toISOString(), answer: verdict.answer, fired: event?.kind === 'fired' };
  const checks = [latest, ...summaries(state)].slice(0, HISTORY_LIMIT);
  return {
    basis,
    // Checks only expose the firing edge. Bound the auxiliary list
    // of starts retained by step even during rapid repeated crossings.
    state: { ...updated, checks, starts: updated.starts.slice(-EARLIER_VALUES) },
    history,
    result: {
      checkedAt: latest.checkedAt,
      timeZone: target.timeZone,
      ...verdict,
      fired: latest.fired,
      checks,
    },
  };
}
