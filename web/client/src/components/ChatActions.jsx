import { useEffect, useRef, useState } from 'react';
import { api, can, currentMe } from '../api.js';
import Button from '../ui/Button.jsx';
import Field from '../ui/Field.jsx';
import Dialog from '../ui/Dialog.jsx';
import { createBody, mayEdit } from './sharing/contentAccess.js';
import { addToDraft } from './workbookActions.js';
import { chatExplore, stageChatDraft } from './chatExplore.js';
import CertifyAnswer from './CertifyAnswer.jsx';
import ChatSql from './ChatSql.jsx';

export default function ChatActions({ sql, query, chartType }) {
  const [mode, setMode] = useState('');
  const [saved, setSaved] = useState(null);
  const [name, setName] = useState('');
  const [target, setTarget] = useState('');
  const [dashboards, setDashboards] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [added, setAdded] = useState(null);
  const writing = useRef(null);
  const draft = chatExplore(sql, query, chartType);
  const adding = mode === 'add';

  useEffect(() => () => writing.current?.abort(), []);
  useEffect(() => {
    if (!adding) return;
    const controller = new AbortController();
    const { signal } = controller;
    api.get('/api/dashboards', { signal, cancelOnAbort: true }).then(list => {
      if (!signal.aborted) setDashboards(list.filter(mayEdit));
    }).catch(e => { if (!signal.aborted) setError(e.message); });
    return () => controller.abort();
  }, [adding]);

  function start(action) {
    setTarget('');
    setError('');
    setDashboards(null);
    setMode(action);
  }
  async function confirm() {
    if (writing.current) return;
    if (!saved && !name.trim()) { setError('Enter a report name.'); return; }
    const dashboard = dashboards?.find(d => String(d.id) === target);
    if (adding && !dashboard) { setError('Choose an editable dashboard.'); return; }
    const controller = new AbortController();
    writing.current = controller;
    const options = { signal: controller.signal, cancelOnAbort: true };
    setBusy(true);
    setError('');
    try {
      let report = saved;
      if (!report) {
        const body = { name: name.trim(), description: '', ...(query
          ? { query_kind: 'json', query, viz: { type: chartType } }
          : { query_kind: 'sql', query: { sql }, viz: { type: 'table' } }) };
        const created = await api.post('/api/reports', createBody(body), options);
        controller.signal.throwIfAborted();
        report = { ...body, id: created.id };
        setSaved(report);
      }
      if (adding) {
        await addToDraft(api, dashboard.id, report, options);
        controller.signal.throwIfAborted();
        setAdded(dashboard);
      }
      setMode('');
    } catch (e) {
      if (!controller.signal.aborted) setError(e.message);
    } finally {
      writing.current = null;
      setBusy(false);
    }
  }
  return <>
    <ChatSql sql={sql} query={query} />
    {query && can('admin') && <CertifyAnswer query={query} />}
    {can('content.write') && draft && <>
      <div className="chat-actions">
        <Button onClick={() => { window.location.hash = stageChatDraft(currentMe(), draft); }}>Open in Explore</Button>
        {!saved && <Button onClick={() => start('save')}>Save as report</Button>}
        <Button onClick={() => start('add')}>Add to dashboard</Button>
      </div>
      {saved && <p role="status">Saved <a href={'#/reports/' + saved.id}>{saved.name}</a>.
        {added && <> Added to the draft of <a href={'#/dashboards/' + added.id}>{added.name}</a>.</>}</p>}
      <Dialog open={!!mode} title={adding ? 'Add to dashboard' : 'Save as report'}
        confirmLabel={adding ? (saved ? 'Add to draft' : 'Save and add to draft') : 'Save private report'}
        busy={busy} error={error} onCancel={() => setMode('')} onConfirm={confirm}>
        {saved ? <p>Use saved report “{saved.name}”.</p> : <>
          <p>Save the {query ? 'converted chart query' : 'Semantic SQL statement'} as a private report.
            The report runs the query again when opened.</p>
          <label className="field"><span>Report name</span>
            <input disabled={busy} value={name} onChange={e => setName(e.target.value)} /></label>
          <details><summary>Review query</summary><pre className="code">{query ? JSON.stringify(query, null, 2) : sql}</pre></details>
        </>}
        {adding && <>
          <Field label="Dashboard">
            <select aria-label="Dashboard" disabled={busy || !dashboards?.length} value={target} onChange={e => setTarget(e.target.value)}>
              <option value="">{!dashboards ? 'Loading dashboards…' : dashboards.length ? 'Choose a dashboard' : 'No editable dashboards'}</option>
              {dashboards?.map(d => <option key={d.id} value={d.id}>{d.name} (#{d.id})</option>)}
            </select></Field>
          <p>Only the draft changes. Report access stays the same.</p>
        </>}
      </Dialog>
    </>}
  </>;
}
