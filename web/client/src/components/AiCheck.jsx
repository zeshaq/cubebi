import { useEffect, useState } from 'react';
import { api } from '../api.js';
import Button from '../ui/Button.jsx';

export default function AiCheck() {
  const [enabled, setEnabled] = useState(false);
  const [busy, setBusy] = useState(false);
  const [answer, setAnswer] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    const controller = new AbortController();
    api.get('/api/admin/ai', { signal: controller.signal }).then(data => {
      if (!controller.signal.aborted) setEnabled(data?.enabled === true);
    }).catch(() => {});
    return () => controller.abort();
  }, []);

  async function check() {
    if (busy) return;
    setBusy(true);
    setAnswer('');
    setError('');
    try {
      const result = await api.post('/api/admin/ai/check', {});
      setAnswer(result.answer);
    } catch (error) {
      setError(error.status === 429 ? error.message : 'AI check failed. Check the configuration and provider usage before retrying. A request may already have been billed.');
    } finally {
      setBusy(false);
    }
  }

  if (!enabled) return null;
  return (
    <section aria-label="AI connection" style={{ overflowWrap: 'anywhere' }}>
      <p id="ai-disclosure">Ask Anthropic for a sample question. This sends names, types, descriptions and AI context
        for your entire visible model, including masked measure names. No data rows are sent. API charges may apply.</p>
      <Button onClick={check} disabled={busy} aria-describedby="ai-disclosure">{busy ? 'Checking…' : 'Check AI'}</Button>
      <p role="status">{answer}</p>
      {error && <p role="alert">{error}</p>}
    </section>
  );
}
