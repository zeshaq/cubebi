import { useCallback, useEffect, useRef, useState } from 'react';
import { analyze } from './result/analyze.js';
import { cancelQuery, cubeApi, loadMeta, shown } from '../api.js';
import { queryReady } from './dashboardChanges.js';
import { sqlReady, sqlResultSet } from './reportQuery.js';

// How each kind of query is loaded (plan 1.6 package 1): whether it can be (one test for the hook and for the dashboard's
// tile, which shows an empty state, not a Skeleton, for a report with no fields), and the call of the Cube client.
const KINDS = {
  json: { ready: queryReady, load: (query, options) => cubeApi.load(query, options) },
  sql: { ready: sqlReady, load: (query, options) => cubeApi.cubeSql(query.sql, { ...options, params: query.params, timezone: query.timezone }).then(sqlResultSet) },
};

/**
 * The caller's id for one Cube call (plan 2.0 package 1, rule R5): 32 hex characters from the browser's random source,
 * passed to the Cube client as baseRequestId and sent as x-request-id. The platform keeps a caller's id that matches
 * CALLER_REQUEST_ID (platform/src/cubeProxy.ts) as the suffix of the id it mints, so a failed call's ErrorState can show
 * this id as its reference across the polls of this call (none when the call never reached Cube
 * or its log batch was dropped). getRandomValues, not randomUUID: it needs no secure context.
 */
export function newRequestId() {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

const idle = { loading: false, slow: false, stopped: false, error: null, reference: null, resultSet: null, query: null, loadedAt: null };

/** Whether an error is an aborted request (ours: Stop waiting, a changed query, an unmounted page). Never shown. */
const isAbort = (e) => e?.name === 'AbortError';

/**
 * Loads a report's query, `kind` 'json' (a Cube query) or 'sql' ({ sql }, Semantic SQL); re-runs when the query's JSON
 * changes, or when `retry` is called. On a failure, `error` is the text
 * to show and `reference` the caller's id of the failed call.
 *
 * Every load gets an AbortSignal (plan 2.0 package 3). The Cube client asks again for as long as Cube answers "Continue
 * wait", so a load nobody waits for any more is aborted, which ends the browser's requests: on a changed query, on
 * unmount, and on `stop`. An abort is never an error: nothing is shown and nothing reaches the console. The hook also
 * keeps its own flag (`live`) and ignores whatever arrives after it is cleared, because an abort that lands while the
 * answer's body is read comes back from the Cube client as an empty result, not as an error.
 *
 * With `slowAfter` (milliseconds; the dashboard's tiles and, since plan 2.0 package 4, Explore's result), `slow` turns
 * true when no answer has come by then, and `stop` (Stop waiting) aborts the load and sets `stopped`; `retry` loads
 * again. After a stop the earlier result stays in the state: the caller shows the stopped state in its place. The report
 * page also shows the notice after 30 seconds. A load that waits for the sign-in service when it is aborted
 * stays counted in the banner until its next retry (api.js keeps it; plan 2.0 package 3, step 6).
 *
 * Server cancellation (plan 2.7, D-2.7-h, packages 3 and 4): every `run` call mints its own caller id and keeps it in
 * `inFlight` until that load settles, so all sub-queries of a `viz` result (ranking, main, Other, earlier) and a SQL
 * load are covered; the Cube client's polls of one load reuse its id. `stop` cancels every id still in flight, and
 * cleanup (leaving or changing the query) does so only once the `slowAfter` notice has fired. Ordinary changes before
 * the notice only abort locally, so typing sends no cancel requests. `cancelQuery` is best-effort and fire-and-forget.
 */
export default function useCubeQuery(query, { slowAfter, kind = 'json', viz } = {}) {
  const key = JSON.stringify([kind, query, viz?.result, viz?.type === 'kpi']);
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState(idle);
  const stopRef = useRef(() => {});
  useEffect(() => {
    const { ready, load } = KINDS[kind];
    if (!ready(query)) { setState(idle); return undefined; }
    let live = true;
    const controller = new AbortController();
    let slowTimer = null;
    let noticed = false;
    const inFlight = new Set();
    setState((s) => ({ ...s, loading: true, slow: false, stopped: false, error: null, reference: null }));
    if (slowAfter) slowTimer = setTimeout(() => {
      if (!live) return;
      noticed = true;
      setState((s) => ({ ...s, slow: true }));
    }, slowAfter);
    const t = setTimeout(() => {
      let requestId = null;
      const run = async q => {
        controller.signal.throwIfAborted();
        const id = newRequestId();
        requestId = id;
        inFlight.add(id);
        try {
          return await load(q, { baseRequestId: id, signal: controller.signal });
        } finally {
          inFlight.delete(id);
        }
      };
      const task = viz && kind === 'json' ? analyze(query, viz, run, loadMeta) : run(query);
      task
        .then((rs) => {
          if (!live) return;
          live = false;
          clearTimeout(slowTimer);
          setState({ loading: false, slow: false, stopped: false, error: null, reference: null, resultSet: rs, query, loadedAt: Date.now() });
        })
        .catch((e) => {
          if (!live || isAbort(e) || controller.signal.aborted) return;
          live = false;
          clearTimeout(slowTimer);
          setState({ ...idle, error: shown(e.response?.error || e.message), reference: requestId });
        });
    }, 150);
    const end = (cancelServer) => {
      live = false;
      clearTimeout(t);
      clearTimeout(slowTimer);
      if (cancelServer) inFlight.forEach(id => cancelQuery(id));
      inFlight.clear();
      controller.abort();
    };
    stopRef.current = () => {
      if (!live) return;
      end(true);
      setState((s) => ({ ...s, loading: false, slow: false, stopped: true }));
    };
    return () => {
      end(noticed);
      stopRef.current = () => {};
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, attempt]);
  const retry = useCallback(() => setAttempt((n) => n + 1), []);
  const stop = useCallback(() => stopRef.current(), []);
  return { ...state, retry, stop };
}

/** The answer's lastRefreshTime (the first result's, for a multi query), or null. */
export function lastRefreshTime(rs) {
  const lr = rs?.loadResponse;
  return lr?.results?.[0]?.lastRefreshTime ?? lr?.lastRefreshTime ?? null;
}

export function usedPreAggregations(rs) {
  const lr = rs?.loadResponse;
  const u = lr?.results?.[0]?.usedPreAggregations ?? lr?.usedPreAggregations ?? {};
  return Object.keys(u).map((k) => k.split('.').pop());
}
