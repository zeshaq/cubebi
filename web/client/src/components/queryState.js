// Identity includes the result transformations used by analyze, not cosmetic chart settings.
export function queryKey(kind, query, viz) {
  return JSON.stringify([kind, query, viz?.result, viz?.type === 'kpi', Boolean(viz)]);
}

export const idle = {
  key: null, loading: false, slow: false, stopped: false, error: null, reference: null,
  resultSet: null, query: null, loadedAt: null,
};

// A render sees new controls before the effect starts their request. Only a refresh of the
// very same request can keep the previous answer visible while it loads.
export function stateForQuery(state, key) {
  if (key === null) return idle;
  return state.key === key ? state : { ...idle, key, loading: true };
}
