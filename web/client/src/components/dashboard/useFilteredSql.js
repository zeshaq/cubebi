import { useCallback, useEffect, useState } from 'react';
import { api } from '../../api.js';

const idle = { key: null, sql: null, loading: false, error: null };

const isAbort = (e) => e?.name === 'AbortError';

/**
 * Rewrites Semantic SQL with Cube filters via POST /cubejs-api/v1/sql-filters
 * ({ query, add }), returning Cube's rewritten SQL. With no SQL or no filters
 * there is nothing to rewrite and the input SQL is returned as-is. While a
 * rewrite is pending or after it is refused, `sql` is null (fail closed):
 * unfiltered SQL is never exposed as if the filters had been applied.
 */
export default function useFilteredSql({ sql, filters } = {}) {
  const hasFilters = Array.isArray(filters) && filters.length > 0;
  const needsRewrite = typeof sql === 'string' && sql !== '' && hasFilters;
  const filtersKey = hasFilters ? JSON.stringify(filters) : '';
  const key = needsRewrite ? JSON.stringify([sql, filtersKey]) : null;
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState(idle);

  useEffect(() => {
    if (!needsRewrite) {
      setState(idle);
      return undefined;
    }
    let live = true;
    const controller = new AbortController();
    setState({ key, sql: null, loading: true, error: null });
    api.post('/cubejs-api/v1/sql-filters', { query: sql, add: filters }, { signal: controller.signal })
      .then((res) => {
        if (!live) return;
        live = false;
        if (res?.status !== 'ok' || typeof res.sql !== 'string' || !res.sql.trim() || !Array.isArray(res.filters) || !res.filters.length) {
          setState({ key, sql: null, loading: false, error: 'The filtered SQL could not be rewritten.' });
          return;
        }
        setState({ key, sql: res.sql, loading: false, error: null });
      })
      .catch((e) => {
        if (!live || isAbort(e) || controller.signal.aborted) return;
        live = false;
        setState({ key, sql: null, loading: false, error: e?.message || 'The filtered SQL could not be rewritten.' });
      });
    return () => {
      live = false;
      controller.abort();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sql, filtersKey, attempt, needsRewrite]);

  const retry = useCallback(() => setAttempt((n) => n + 1), []);

  if (!needsRewrite) return { sql: sql ?? null, loading: false, error: null, retry };
  if (state.key !== key) return { sql: null, loading: true, error: null, retry };
  return { sql: state.sql, loading: state.loading, error: state.error, retry };
}
