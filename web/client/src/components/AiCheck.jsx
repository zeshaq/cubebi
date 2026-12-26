import { useEffect, useState } from 'react';
import { api } from '../api.js';
import { aiProviderName } from './aiProvider.js';
import Button from '../ui/Button.jsx';

export default function AiCheck() {
  const [aiProvider, setAiProvider] = useState(null);
  const [busy, setBusy] = useState(false);
  const [answer, setAnswer] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    const controller = new AbortController();
    api.get('/api/admin/ai', { signal: controller.signal }).then(data => {
      if (!controller.signal.aborted && data?.enabled === true) setAiProvider(data.aiProvider ?? 'anthropic');
    }).catch(() => {});
    return () => controller.abort();
  }, []);

  async function check() {
    if (busy) return;
    setBusy(true);
    setAnswer('');
    setError('');
    try {
      const result = await api.post('/api/admin/ai/check', {}, { aiProvider });
      setAnswer(result.answer);
    } catch (error) {
      setError([409, 429].includes(error.status) ? error.message : 'AI check failed. Check the configuration and provider usage before retrying. A request may already have been billed.');
    } finally {
      setBusy(false);
    }
  }

  if (!aiProvider) return null;
  return (
    <section aria-label="AI connection" style={{ overflowWrap: 'anywhere' }}>
      <p id="ai-disclosure">Ask {aiProviderName(aiProvider)} for a sample question. This sends names, types, descriptions and AI context
        for your entire visible model, including masked measure names. No data rows are sent. API charges may apply.</p>
      <Button onClick={check} disabled={busy} aria-describedby="ai-disclosure">{busy ? 'Checking…' : 'Check AI'}</Button>
      <p role="status">{answer}</p>
      {error && <p role="alert">{error}</p>}
    </section>
  );
}
