import { useCallback, useEffect, useState } from 'react';
import { cubeApi, shown } from '../api.js';

const ready = (q) => q && ((q.measures?.length || 0) + (q.dimensions?.length || 0) + (q.timeDimensions?.filter((t) => t.granularity).length || 0)) > 0;

/**
 * The caller's id for one Cube call (plan 2.0 package 1, rule R5): 32 hex characters from the browser's random source,
 * passed to the Cube client as baseRequestId and sent as x-request-id. The platform keeps a caller's id that matches
 * CALLER_REQUEST_ID (platform/src/cubeProxy.ts) as the suffix of the id it mints, so a failed call's ErrorState can show
 * this id as its reference and it is the end of at most one query_log.request_id (none when the call never reached Cube
 * or its log batch was dropped). getRandomValues, not randomUUID: it needs no secure context.
 */
export function newRequestId() {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

const idle = { loading: false, error: null, reference: null, resultSet: null, query: null };

/**
 * Loads a Cube query; re-runs when the query's JSON changes, or when `retry` is called. On a failure, `error` is the text
 * to show and `reference` the caller's id of the failed call.
 */
export default function useCubeQuery(query) {
  const key = JSON.stringify(query);
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState(idle);
  useEffect(() => {
    if (!ready(query)) { setState(idle); return; }
    let live = true;
    setState((s) => ({ ...s, loading: true, error: null, reference: null }));
    const t = setTimeout(() => {
      const requestId = newRequestId();
      cubeApi.load(query, { baseRequestId: requestId })
        .then((rs) => live && setState({ loading: false, error: null, reference: null, resultSet: rs, query }))
        .catch((e) => live && setState({ loading: false, error: shown(e.response?.error || e.message), reference: requestId, resultSet: null, query: null }));
    }, 150);
    return () => { live = false; clearTimeout(t); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, attempt]);
  const retry = useCallback(() => setAttempt((n) => n + 1), []);
  return { ...state, retry };
}

export function usedPreAggregations(rs) {
  const lr = rs?.loadResponse;
  const u = lr?.results?.[0]?.usedPreAggregations ?? lr?.usedPreAggregations ?? {};
  return Object.keys(u).map((k) => k.split('.').pop());
}
