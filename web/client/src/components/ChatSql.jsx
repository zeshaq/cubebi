import { useEffect, useState } from 'react';
import { can, cubeApi } from '../api.js';
import { newRequestId } from './useCubeQuery.js';
import { asFields } from './explore/SqlWorkspace.jsx';

// Recompile on demand under the browser session. Keep physical SQL out of
// stored messages, requests to the AI provider and links.
export default function ChatSql({ sql, query }) {
  const [open, setOpen] = useState(false);
  const [plan, setPlan] = useState(null);
  const allowed = can('cube.sql');
  useEffect(() => {
    if (!open || !allowed) return;
    const controller = new AbortController();
    const { signal } = controller;
    setPlan(null);
    async function load() {
      try {
        const fields = query || await asFields(sql);
        signal.throwIfAborted();
        const compiled = await cubeApi.sql(fields, { baseRequestId: newRequestId(), signal });
        if (!signal.aborted) setPlan(compiled.sql() || '');
      } catch {
        if (!signal.aborted) setPlan('');
      }
    }
    load();
    return () => controller.abort();
  }, [open, allowed, query, sql]);
  return <details className="chat-sql" onToggle={e => setOpen(e.currentTarget.open)}>
    <summary>Show SQL</summary>
    <h3>Semantic SQL</h3>
    <pre className="code" tabIndex={0} aria-label="Semantic SQL">{sql}</pre>
    {allowed && <>
      <h3>Generated SQL</h3>
      <p className="small muted">Cube compiles the converted query now. The original execution plan may differ.</p>
      {plan ? <pre className="code" tabIndex={0} aria-label="Generated SQL">{plan}</pre> :
        <p role="status">{plan === null ? 'Compiling…' : 'Generated SQL is unavailable for this statement.'}</p>}
    </>}
  </details>;
}
