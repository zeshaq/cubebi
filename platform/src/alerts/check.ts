import type { SessionRow } from '../sessionStore.js';
import { identityFor } from '../viewAs.js';
import { HttpError } from '../errors.js';
import { alertQuery, EARLIER_VALUES, type AlertTarget, type AlertRule } from './target.js';
import { evaluate } from './evaluate.js';
import { begin, step, identityHash, queryHash, startsAgain, type AlertState, type Basis } from './state.js';
import { localNow } from './local.js';

export type AlertLoad = (session: SessionRow, query: Record<string, unknown>) => Promise<Record<string, unknown>[]>;

export interface StoredCheck {
  measure: string;
  rule: AlertRule;
  generation: number;
  basis: Basis | null;
  check_state: AlertState | null;
  earlier: number[];
}

// Run without a database connection. The caller checks freshness and
// permission again before storing or revealing any part of the answer.
export async function checkAlert(
  session: SessionRow,
  reportId: number,
  target: AlertTarget,
  saved: StoredCheck,
  load: AlertLoad,
  began = new Date(),
) {
  const { measure, rule } = saved;
  const identity = identityFor(session);
  const basis: Basis = {
    reportId,
    measure,
    rule,
    queryHash: queryHash(target.query),
    identityHash: queryHash([identity.role, identityHash(identity)]),
  };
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
  return {
    basis,
    // Manual checks only expose the firing edge. Bound the auxiliary list
    // of starts retained by step even during rapid repeated crossings.
    state: { ...updated, starts: updated.starts.slice(-EARLIER_VALUES) },
    history,
    result: {
      checkedAt: began.toISOString(),
      timeZone: target.timeZone,
      ...verdict,
      fired: event?.kind === 'fired',
    },
  };
}
