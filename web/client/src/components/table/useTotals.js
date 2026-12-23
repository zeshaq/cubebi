import { useEffect, useState } from 'react';
import { requests, indexTotals } from './aggregate.js';

export default function useTotals(model, query, resultSet) {
  const [state, setState] = useState(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!model.totals.length) {
      setState(null);
      return undefined;
    }
    const controller = new AbortController();
    const { signal } = controller;
    function fail() {
      if (signal.aborted) return;
      controller.abort();
      setState({ model, attempt, error: 'Could not load totals.', retry: () => setAttempt(n => n + 1) });
    }
    const timeout = setTimeout(fail, 30000);
    async function load() {
      const [{ cubeApi, loadMeta }, { newRequestId }] = await Promise.all([
        import("../../api.js"), import("../useCubeQuery.js"),
      ]);
      if (signal.aborted) return;
      const meta = await loadMeta();
      if (signal.aborted) return;
      const { plans, error } = requests(model, query, resultSet.query(), meta);
      if (error) {
        setState({ model, attempt, error });
        return;
      }
      const answers = await Promise.all(plans.map(async plan => {
        const result = await cubeApi.load(plan.query, { signal, baseRequestId: newRequestId() });
        return indexTotals(plan, result.rawData());
      }));
      if (!signal.aborted) setState({ model, attempt, answers });
    }
    load().catch(fail).finally(() => clearTimeout(timeout));
    return () => {
      clearTimeout(timeout);
      controller.abort();
    };
  }, [model, query, resultSet, attempt]);
  if (!model.totals.length) return {};
  return state?.model === model && state.attempt === attempt ? state : { loading: true };
}
