import { useState } from 'react';
import { api } from '../api.js';
import Button from '../ui/Button.jsx';

export default function AnswerFeedback({ messageId, threadId, feedback }) {
  const [saved, setSaved] = useState(feedback);
  const [vote, setVote] = useState(null);
  const [reason, setReason] = useState(feedback?.reason ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function save(event) {
    event.preventDefault();
    const trimmed = reason.trim();
    if (!vote || !trimmed || busy) return;
    const update = { vote, reason: trimmed };
    setBusy(true);
    setError('');
    try {
      await api.put('/api/threads/' + encodeURIComponent(threadId) + '/messages/' +
        encodeURIComponent(messageId) + '/feedback', update);
      setSaved(update);
      setVote(null);
    } catch (e) {
      setError(e.message || 'Feedback could not be saved.');
    } finally {
      setBusy(false);
    }
  }

  function choose(next) {
    if (!vote) setReason(saved?.reason ?? '');
    setError('');
    setVote(next);
  }

  return <div className="answer-feedback">
    <div className="chat-actions" role="group" aria-label="Answer feedback">
      {['up', 'down'].map(direction => <Button key={direction}
        aria-label={'Thumbs ' + direction} aria-pressed={(vote ?? saved?.vote) === direction}
        disabled={busy} onClick={() => choose(direction)}>
        {direction === 'up' ? '👍 Helpful' : '👎 Not helpful'}
      </Button>)}
      {saved && !vote && <span className="small muted" role="status">Feedback saved</span>}
    </div>
    {vote && <form onSubmit={save}>
      <label>Why was this answer {vote === 'up' ? 'helpful' : 'unhelpful'}?
        <textarea rows={2} maxLength={500} required value={reason} disabled={busy}
          onChange={e => setReason(e.target.value)} />
      </label>
      <div className="chat-actions">
        <Button type="submit" disabled={busy || !reason.trim()}>Save feedback</Button>
        <Button disabled={busy} onClick={() => choose(null)}>Cancel</Button>
      </div>
      {error && <p role="alert">{error}</p>}
    </form>}
  </div>;
}
