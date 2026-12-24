import { useEffect, useRef, useState } from 'react';
import { api, can, currentMe } from '../api.js';
import Button from '../ui/Button.jsx';
import Dialog from '../ui/Dialog.jsx';
import { certifyAnswer } from './certifyAnswer.js';

// A candidate is a local file. Only the operator's reviewed Git configuration
// supplies live examples. Never include chat history or result rows in it.
export default function CertifyAnswer({ query }) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  const [question, setQuestion] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const pending = useRef(null);
  useEffect(() => () => pending.current?.abort(), []);

  async function save() {
    if (pending.current) return;
    const session = currentMe();
    if (!session || session.viewAs || !can('admin')) return setError('Administrator access required.');
    let markdown;
    try {
      markdown = certifyAnswer(name, question, query);
    } catch {
      return setError('Use a short lowercase name, a single-line question and a query that fits in 16 KiB.');
    }
    const request = new AbortController();
    pending.current = request;
    setBusy(true);
    setError('');
    try {
      const response = await api.post('/cubejs-api/v1/dry-run', { query },
        { signal: request.signal, cancelOnAbort: true });
      if (request.signal.aborted) return;
      if (!Array.isArray(response.normalizedQueries) || !response.normalizedQueries.length ||
          currentMe() !== session || !can('admin')) throw new Error();
      const link = document.createElement('a');
      link.download = name + '.md';
      link.href = URL.createObjectURL(new Blob([markdown], { type: 'text/markdown;charset=utf-8' }));
      try { link.click(); } finally { setTimeout(() => URL.revokeObjectURL(link.href), 1000); }
      setOpen(false);
    } catch {
      if (!request.signal.aborted) setError('Could not verify or download this query. Check your access and try again.');
    } finally {
      pending.current = null;
      setBusy(false);
    }
  }
  return <>
    <div className="chat-certify"><Button onClick={() => { setOpen(true); setError(''); }}>Certify this answer</Button></div>
    <Dialog open={open} title="Certify this answer" confirmLabel="Check and download" busy={busy}
      error={error} onCancel={() => setOpen(false)} onConfirm={save}>
      <p>Review the converted query and its filters. Use a reusable question without private values.
        Only the question, name and query go into the Markdown file.</p>
      <label className="field"><span>Example name</span>
        <input disabled={busy} maxLength={80} placeholder="sales-by-region" value={name}
          onChange={e => setName(e.target.value)} /></label>
      <label className="field"><span>Example question</span>
        <input disabled={busy} maxLength={500} value={question} onChange={e => setQuestion(e.target.value)} /></label>
      <pre className="code">{JSON.stringify(query, null, 2)}</pre>
      <p>Submit the file under <code>agents/certified_queries/</code> for Git review.
        Downloading leaves the running agent unchanged.</p>
    </Dialog>
  </>;
}
