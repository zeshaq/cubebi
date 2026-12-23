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
      const analysis = resultSet.analysis;
      const answers = await Promise.all(plans.map(async plan => {
        const result = await cubeApi.load(plan.query, { signal, baseRequestId: newRequestId() });
        if (!analysis?.earlier) return indexTotals(plan, result.rawData());
        const [{ earlierQuery }, { compareRows }, { changeOf }] = await Promise.all([
          import('../result/plan.js'), import('../result/compareRows.js'), import('../result/analyze.js'),
        ]);
        signal.throwIfAborted();
        const past = await cubeApi.load(earlierQuery(plan.query, analysis.earlier), { signal, baseRequestId: newRequestId() });
        const rows = compareRows({ rows: result.rawData(), earlier: past.rawData(), query: plan.query, pairs: analysis.pairs });
        const measures = plan.query.measures.flatMap(m => [m, m + '~previous', m + '~change']);
        for (const row of rows) for (const m of plan.query.measures) {
          row[m + '~change'] = changeOf(row[m], row[m + '~previous'], result.annotation().measures[m]);
        }
        return indexTotals({ ...plan, query: { ...plan.query, measures } }, rows);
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
