import { useEffect, useRef, useState } from 'react';
import { api, currentMe } from '../api.js';
import Button from '../ui/Button.jsx';
import { readerLimit, readerProblem } from './dashboardReaders.js';
import './DashboardReaders.css';

function ReaderLookup({ readers, disabled, onAdd }) {
  const request = useRef(null);
  const input = useRef(null);
  const [username, setUsername] = useState('');
  const [found, setFound] = useState(null);
  const [message, setMessage] = useState('');
  const name = username.trim();

  useEffect(() => {
    if (disabled) {
      setFound(null);
      setMessage('');
    }
    return () => request.current?.abort();
  }, [disabled]);

  function edit(value) {
    request.current?.abort();
    setUsername(value);
    setFound(null);
    setMessage('');
  }

  async function lookup() {
    if (!name || disabled) return;
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    const { signal } = controller;
    setFound(null);
    setMessage('Looking up username…');
    try {
      const rows = await api.get('/api/people?username=' + encodeURIComponent(name), { signal, cancelOnAbort: true });
      if (signal.aborted) return;
      const candidate = Array.isArray(rows) && rows.length === 1 ? rows[0] : null;
      const problem = readerProblem(readers, candidate, name, currentMe()?.sub);
      setMessage(problem);
      if (!problem) setFound({ sub: candidate.sub, username: candidate.username });
    } catch {
      if (!signal.aborted) setMessage('Could not look up this username. Try again.');
    }
  }

  function add() {
    if (disabled || !found) return;
    const problem = readerProblem(readers, found, name, currentMe()?.sub);
    if (problem) {
      setFound(null);
      setMessage(problem);
      return;
    }
    onAdd(found);
    edit('');
    input.current.focus();
  }

  return (
    <>
      <div className="report-delivery-time">
        <label className="field">
          Exact username
          <input type="text" ref={input} autoComplete="off" autoCapitalize="none" spellCheck={false}
            value={username} onChange={event => edit(event.target.value)}
            onKeyDown={event => {
              if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
                event.preventDefault();
                lookup();
              }
            }} />
        </label>
        <Button disabled={!name} onClick={lookup}>Find</Button>
      </div>
      <div className="report-delivery-actions" role="status">
        {message}
        {found && <>
          <bdi>{found.username}</bdi>
          <Button onClick={add}>Add</Button>
        </>}
      </div>
    </>
  );
}

export default function DashboardReaders({ data, draft, state, onChange, disabled }) {
  const { readerId } = draft;
  const { stale, invalid, available, readers } = state;
  if (stale || invalid) return (
    <p role="alert">{stale ? 'The recipient list changed.' : 'Could not verify the recipient list.'}
      {' '}Close and reopen the schedule.</p>
  );
  if (data.readersEnabled !== true && readerId === null && !readers?.length) return null;

  const update = next => onChange({ ...draft, readers: next });
  return (
    <details className="dashboard-reader-options" open={readerId !== null || undefined}>
      <summary>Other Inbox recipients{readers && ` (${readers.length} of ${readerLimit})`}</summary>
      <fieldset aria-label="Other Inbox recipients" className="dashboard-readers" disabled={!!disabled}>
        <div>
          Each person gets only a link in their CubeBI Inbox. It opens the published default view
          with their current permissions. Your saved controls and answers stay private. No email is sent to them.
        </div>
        <div>People can leave permanently. You won’t see who has access or who left.</div>
        {readers?.length > 0 && (
          <ul>
            {readers.map(({ sub, username }, index) => (
              <li key={sub}>
                <bdi>{username ?? 'Unknown account'}</bdi>
                <Button variant="link-danger" aria-label={`Remove ${username ?? 'unknown account ' + (index + 1)}`}
                  onClick={() => update(readers.filter(reader => reader.sub !== sub))}>Remove</Button>
              </li>
            ))}
          </ul>
        )}
        {(!readers || (!available && readers.length > 0)) && (
          <div role="alert">Recipients are unavailable. Remove everyone to save this schedule.</div>
        )}
        {available && readers?.some(reader => reader.username === null) && (
          <div role="alert">Remove unknown accounts before saving.</div>
        )}
        {(!readers || readers.length > 1) && (
          <div><Button onClick={() => update([])}>Remove all</Button></div>
        )}
        {available && readers && readers.length < readerLimit && (
          <ReaderLookup key={readerId} readers={readers} disabled={!!disabled}
            onAdd={reader => update([...readers, reader])} />
        )}
      </fieldset>
    </details>
  );
}
