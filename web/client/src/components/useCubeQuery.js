import { useEffect, useState } from 'react';
import { cubeApi, shown } from '../api.js';

const ready = (q) => q && ((q.measures?.length || 0) + (q.dimensions?.length || 0) + (q.timeDimensions?.filter((t) => t.granularity).length || 0)) > 0;

/** Loads a Cube query; re-runs when the query's JSON changes. */
export default function useCubeQuery(query) {
  const key = JSON.stringify(query);
  const [state, setState] = useState({ loading: false, error: null, resultSet: null, query: null });
  useEffect(() => {
    if (!ready(query)) { setState({ loading: false, error: null, resultSet: null, query: null }); return; }
    let live = true;
    setState((s) => ({ ...s, loading: true, error: null }));
    const t = setTimeout(() => {
      cubeApi.load(query)
        .then((rs) => live && setState({ loading: false, error: null, resultSet: rs, query }))
        .catch((e) => live && setState({ loading: false, error: shown(e.response?.error || e.message), resultSet: null, query: null }));
    }, 150);
    return () => { live = false; clearTimeout(t); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return state;
}

export function usedPreAggregations(rs) {
  const lr = rs?.loadResponse;
  const u = lr?.results?.[0]?.usedPreAggregations ?? lr?.usedPreAggregations ?? {};
  return Object.keys(u).map((k) => k.split('.').pop());
}
