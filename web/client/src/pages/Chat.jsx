import { memo, useEffect, useRef, useState } from 'react';
import { api } from '../api.js';
import ChatSchedule from '../components/ChatSchedule.jsx';
import { aiProviderName } from '../components/aiProvider.js';
import Button from '../ui/Button.jsx';
import Dialog from '../ui/Dialog.jsx';
import ContextMeter from '../components/ContextMeter.jsx';
import AnswerFeedback from '../components/AnswerFeedback.jsx';
import ChatInsights from '../components/ChatInsights.jsx';
import DashboardProposal from '../components/DashboardProposal.jsx';
import ChatSkills from '../components/ChatSkills.jsx';
import { chatSlash } from '../components/chatSlash.js';
import ChatResult from '../components/ChatResult.jsx';
import { historyCards } from '../components/chatHistory.js';
import { readStream } from '../components/chatStream.js';
import './chat.css';

const limits = {
  user_day: 'Daily AI spending limit reached. Try again at 00:00 UTC.',
  global_month: 'Monthly AI spending limit reached. Try again next month (UTC).',
  max_tools: 'Too many tool requests. Try a narrower question.',
  max_calls: 'Reached the call limit. Try a narrower question.',
  max_time: 'Time limit reached. Try a narrower question.',
};

const Card = memo(function Card({ card, threadId }) {
  if (card.kind === 'result') return <ChatResult {...card} />;
  if (card.kind === 'failure') return <div role="alert">{card.text}</div>;
  if (card.kind === 'tool') return <div className="small muted">Tool · {card.name}</div>;
  return <article className={'chat-' + card.kind}>
    <strong>{card.kind === 'user' ? 'You' : 'CubeBI'}</strong>
    <div>{card.text}</div>
    {card.kind === 'assistant' && card.messageId && <AnswerFeedback
      key={card.messageId} messageId={card.messageId} threadId={threadId} feedback={card.feedback} />}
  </article>;
});

export default function Chat({ compact, canScheduleQuestion, aiProvider, retentionDays, dashboard, rowLimit = 100, revision, onApply }) {
  const [threads, setThreads] = useState([]);
  const [next, setNext] = useState(null);
  const [id, setId] = useState('');
  const [context, setContext] = useState(null);
  const [cards, setCards] = useState([]);
  const [draft, setDraft] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');
  const [confirm, setConfirm] = useState('');
  const [menu, setMenu] = useState({ skills: [], suggestions: [] });
  const [proposals, setProposals] = useState([]);
  const [shareDashboard, setShareDashboard] = useState(false);
  const slash = chatSlash(draft.trimStart(), menu.skills);
  useEffect(() => {
    const request = new AbortController();
    api.get('/api/chat/menu', { signal: request.signal, cancelOnAbort: true }).then(data => {
      if (!request.signal.aborted && Array.isArray(data?.skills) && Array.isArray(data?.suggestions)) setMenu(data);
    }).catch(() => {}); // Chat still works without discovery.
    return () => request.abort();
  }, []);
  const active = useRef(null);
  const log = useRef(null);

  async function perform(label, operation) {
    if (active.current) return;
    const request = new AbortController();
    active.current = request;
    setError('');
    setBusy(label);
    try {
      await operation(request.signal);
    } catch (e) {
      if (active.current === request) setError(request.signal.aborted ? 'Stopped.' : e.message);
    } finally {
      if (active.current === request) {
        active.current = null;
        setBusy('');
      }
    }
  }

  function list(offset = 0) {
    perform('Loading chats…', async signal => {
      const page = await api.get('/api/threads?offset=' + offset, { signal, cancelOnAbort: true });
      signal.throwIfAborted();
      setThreads(previous => [...new Map([...(offset ? previous : []), ...page.items].map(t => [t.id, t])).values()]);
      setNext(page.next);
    });
  }
  useEffect(() => {
    list();
    return () => { active.current?.abort(); active.current = null; };
  }, []);
  useEffect(() => {
    if (log.current) log.current.scrollTop = log.current.scrollHeight;
  }, [cards]);

  function reset() {
    setId('');
    setProposals([]);
    setShareDashboard(false);
    setCards([]);
    setContext(null);
    setDraft('');
    setError('');
  }

  function open(value) {
    if (!value) return reset();
    perform('Loading messages…', async signal => {
      const messages = [];
      let after = '0';
      do {
        const page = await api.get('/api/threads/' + value + '?after=' + after, { signal, cancelOnAbort: true });
        signal.throwIfAborted();
        messages.push(...page.messages);
        after = page.next;
        if (!after) setContext(page.context ?? null);
      } while (after);
      setId(value);
      setProposals([]);
      setShareDashboard(false);
      setDraft('');
      setCards(historyCards(messages));
    });
  }

  function send(event) {
    event.preventDefault();
    const text = draft.trim();
    if (!text) return;
    if (slash && !slash.selected) {
      setError('Choose an available skill or remove the initial slash.');
      return;
    }
    perform('Thinking…', async signal => {
      let thread = id;
      if (!thread) {
        const created = await api.post('/api/threads', { title: Array.from(text).slice(0, 80).join('') }, { signal, cancelOnAbort: true });
        signal.throwIfAborted();
        thread = String(created.id);
        setThreads(previous => [created, ...previous]);
        setId(thread);
      }
      setProposals([]);
      const pending = [];
      const payload = { text };
      if (slash) payload.skill = slash.selected;
      if (dashboard && shareDashboard) payload.dashboard = dashboard;
      const body = await api.post('/api/threads/' + thread + '/run', payload, { signal, stream: true, aiProvider });
      signal.throwIfAborted();
      setDraft('');
      const prefix = [...cards, { kind: 'user', text }];
      const turn = [];
      let partial = '';
      let completed = prefix;
      setCards(prefix);
      await readStream(body, e => {
        signal.throwIfAborted();
        if (e.t === 'delta') {
          partial += e.text;
          setBusy('Answering…');
        } else if (e.t === 'message') {
          if (e.hasTools) return;
          partial = e.content;
        }
        else if (e.t === 'discard') partial = '';
        else if (e.t === 'tool') {
          if (partial) turn.push({ kind: 'assistant', payload: { text: partial } });
          partial = '';
          turn.push({ kind: 'tool_call', payload: { name: e.name, callId: e.id } });
          setBusy('Running ' + e.name + '…');
        } else if (e.t === 'result') {
          if (payload.dashboard && e.name === 'propose_dashboard_change' && e.result?.proposal && !e.isError) {
            pending.push({ proposal: e.result.proposal, revision });
          }
          turn.push({ kind: 'tool_result', payload: { callId: e.id, input: e.input, result: e.result, isError: e.isError } });
          setBusy('Thinking…');
        } else if (e.t === 'end') {
          if (e.outcome === 'done') setProposals(pending);
          setContext(e.context ?? null);
          if (e.outcome === 'done' && partial && e.messageId) {
            setCards([...completed, { kind: 'assistant', text: partial, messageId: e.messageId }]);
          }
          if (e.outcome !== 'done') setError(limits[e.code] || 'The answer could not be completed.');
          return;
        } else {
          if (e.t === 'queued') setBusy('Waiting for capacity…');
          return;
        }
        if (e.t === 'tool' || e.t === 'result') completed = [...prefix, ...historyCards(turn)];
        setCards([...completed, ...(partial ? [{ kind: 'assistant', text: partial }] : [])]);
      });
    });
  }

  function remove() {
    perform('Deleting…', async () => {
      if (confirm === 'all') {
        await api.deleteThreads();
        setThreads([]);
        setNext(null);
      } else {
        await api.del('/api/threads/' + id);
        setThreads(threads.filter(t => String(t.id) !== id));
        setNext(n => n == null ? null : Math.max(0, n - 1));
      }
      setConfirm('');
      reset();
    });
  }

  return <section className={compact ? 'chat' : 'chat page'}>
    {!compact && <h1>Chat</h1>}
    <div className="chat-actions">
      <select aria-label="Conversation" value={id} disabled={!!busy} onChange={e => open(e.target.value)}>
        <option value="">New chat</option>
        {threads.map(t => <option key={t.id} value={t.id}>{t.title}</option>)}
      </select>
      {!compact && canScheduleQuestion && <ChatSchedule />}
      {next != null && <Button disabled={!!busy} onClick={() => list(next)}>Load older</Button>}
      {id && <Button disabled={!!busy} onClick={reset}>New chat</Button>}
      {id && <Button disabled={!!busy} onClick={() => { setError(''); setConfirm('one'); }}>Delete chat</Button>}
      {!!threads.length && <Button variant="link-danger" disabled={!!busy} onClick={() => { setError(''); setConfirm('all'); }}>Delete all chats</Button>}
    </div>
    <div ref={log} className="chat-log" role="log" aria-label="Messages">
      {!cards.length && !busy && <strong>Ask a question about your data</strong>}
      {!cards.length && !busy && !draft && menu.suggestions?.map(group =>
        <section className="chat-suggestions" key={group.view}>
          <strong className="small muted">{group.view}</strong>
          {group.questions.map((question, i) => <Button key={i} variant="link"
            onClick={() => setDraft(question)}>{question}</Button>)}
        </section>)}
      {cards.map((card, i) => <Card key={id + "-" + i} card={card} threadId={id} />)}
    </div>
    <div className="small muted">{aiProviderName(aiProvider)} receives your prompts, recent chat history and up to {rowLimit} {rowLimit === 1 ? 'row' : 'rows'} per query. Up to 4 model calls per turn.{' '}
      {retentionDays == null ? 'Chats stay until deleted.' : 'Chats are kept for ' + retentionDays + (retentionDays === 1 ? ' day.' : ' days.')}</div>
    {dashboard && shareDashboard && !busy && proposals.map(({ proposal, revision: before }, index) =>
      <DashboardProposal key={index} proposal={proposal} onApply={p => before === revision && onApply?.(p)} />)}
    <ContextMeter context={context} />
    <form onSubmit={send}>
      {dashboard && <div className="small">
        <label><input type="checkbox" checked={shareDashboard} disabled={!!busy}
          onChange={e => { setProposals([]); setShareDashboard(e.target.checked); }} /> Share titles, visible fields and current controls with {aiProviderName(aiProvider)}</label>
        <details>
          <summary>{dashboard.title} · {dashboard.tiles.length} tiles · {dashboard.controls.length} controls</summary>
          {dashboard.tiles.map((tile,i) => <div key={i}>{tile}
            {!!dashboard.fields?.[i]?.length && ' · ' + dashboard.fields[i].join(', ')}</div>)}
          {dashboard.controls.map(({ label, value }, index) => <div key={index}>{label} · {value}</div>)}
          <small>Up to 40 tiles and 20 controls. Long labels and values are shortened.</small>
        </details>
        {shareDashboard && <ChatInsights dashboard={dashboard} onChoose={setDraft} disabled={!!busy} />}
      </div>}
      <ChatSkills skills={slash && !slash.selected && slash.matches.length ? slash.matches : menu.skills}
        selected={slash?.selected} disabled={!!busy}
        onChange={name => setDraft((name ? '/' + name + ' ' : '') + (slash ? slash.rest : draft))} />
      <textarea aria-label="Question" placeholder="Ask about your data…" rows={3} maxLength={16384}
        value={draft} disabled={!!busy} onChange={e => setDraft(e.target.value)} />
      <div className="chat-actions">
        <Button variant="primary" type="submit" disabled={!!busy || !draft.trim()}>Send</Button>
        {busy && <span role="status">{busy}</span>}
        {busy && !confirm && <Button onClick={() => active.current?.abort()}>Stop</Button>}
      </div>
    </form>
    {error && !confirm && <div role="alert">{error}</div>}
    <Dialog open={!!confirm} title={confirm === 'all' ? 'Delete all your chats?' : 'Delete this chat?'}
      danger confirmLabel={confirm === 'all' ? 'Delete all' : 'Delete'} error={error}
      busy={!!busy} onConfirm={remove} onCancel={() => { setConfirm(''); setError(''); }}>
      This removes the conversation history permanently. This cannot be undone.
    </Dialog>
  </section>;
}
