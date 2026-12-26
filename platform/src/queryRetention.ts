import type pg from 'pg';

// One small transaction at a time so an initial backlog doesn't monopolize a
// connection or compete with current inserts. Readers enforce the same cutoff.
export const PURGE_QUERY_LOG = `
  DELETE FROM public.query_log WHERE id IN (
    SELECT id FROM public.query_log
    WHERE at < now() - $1::int * interval '24 hours'
    ORDER BY at, id LIMIT 5000 FOR UPDATE SKIP LOCKED
  )`;

export function startQueryPurge(pool: pg.Pool, days: number): () => void {
  let stopped = false;
  let timer: NodeJS.Timeout | undefined;
  const purge = async () => {
    let delay = 600_000;
    try {
      const result = await pool.query(PURGE_QUERY_LOG, [days]);
      if (result.rowCount === 5000) delay = 1000;
    } catch {
      console.error('Query history cleanup failed');
    }
    if (!stopped) timer = setTimeout(() => void purge(), delay).unref();
  };
  void purge();
  return () => {
    stopped = true;
    clearTimeout(timer);
  };
}
