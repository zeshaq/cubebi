import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { api } from '../api.js';
import Dialog from '../ui/Dialog.jsx';
import Field from '../ui/Field.jsx';
import { createBody, isOpenToEveryone, mayEdit, REPORT_NOT_SHARED } from './sharing/contentAccess.js';
import { addToDraft, reportCopy } from './workbookActions.js';

// One dialog per invocation, shared by report lists and workbook tabs.
export default function WorkbookAction({ action, close, onCreated }) {
  const { kind, source } = action;
  const adding = kind === 'add';
  const workbook = kind === 'workbook';
  const title = adding ? 'Add to dashboard' : 'Duplicate ' + kind;
  const input = useRef(null);
  const [name, setName] = useState('Copy of ' + source.name);
  const [boards, setBoards] = useState(null);
  const [attempt, retry] = useState(0);
  const [target, choose] = useState('');
  const [error, fail] = useState('');
  const [busy, setBusy] = useState(false);
  const [waiting, setWaiting] = useState(null);
  const controller = useRef(null);
  const selected = boards?.find(board => String(board.id) === target);
  const loading = adding && !boards && !error;
  const failed = adding && !boards && error;
  // This dialog unmounts on close. Restore focus once its portal is gone.
  useLayoutEffect(() => {
    const opener = document.activeElement;
    return () => queueMicrotask(() => { if (opener?.isConnected) opener.focus(); });
  }, []);
  useEffect(() => {
    const request = new AbortController();
    controller.current = request;
    if (adding) {
      api.get('/api/dashboards', { signal: request.signal, onWait: run => setWaiting(() => run) })
        .then(rows => { if (!request.signal.aborted) setBoards(rows.filter(mayEdit)); })
        .catch(e => { if (!request.signal.aborted) fail(e.message); });
    }
    return () => request.abort();
  }, [adding, attempt]);

  const submit = async () => {
    if (waiting) return waiting();
    if (busy) return;
    if (failed) {
      fail('');
      retry(n => n + 1);
      return;
    }
    if (loading) return;
    if (adding && !selected) return fail('Choose an editable dashboard.');
    if (!adding && !name.trim()) return fail('Enter a name for the copy.');
    if (workbook && Array.from(name.trim()).length > 200) return fail('Use at most 200 characters.');
    const options = { signal: controller.current.signal, onWait: run => setWaiting(() => run) };
    setBusy(true);
    fail('');
    try {
      if (adding) {
        await addToDraft(api, selected.id, source, options);
        if (!options.signal.aborted) onCreated({ label: 'Added to the draft of ' + selected.name, href: '#/dashboards/' + selected.id });
      } else if (workbook) {
        const copy = await api.post('/api/workbooks/' + source.id + '/duplicate', { name: name.trim() }, options);
        if (!options.signal.aborted) onCreated({ label: 'Workbook created in Home', href: '#/home/' + copy.id });
      } else {
        const latest = await api.get('/api/reports/' + source.id, options);
        if (options.signal.aborted) return;
        const copy = await api.post('/api/reports', createBody(reportCopy(latest, name)), options);
        if (!options.signal.aborted) onCreated({ label: 'Report created in Home', href: '#/reports/' + copy.id });
      }
    } catch (e) {
      if (!options.signal.aborted) {
        fail(e.message);
        setBusy(false);
      }
    }
  };

  return (
    <Dialog open title={title} onCancel={close} onConfirm={submit}
      confirmLabel={waiting || failed ? 'Try again' : adding ? 'Add to draft' : 'Duplicate'}
      initialFocus={input} busy={(busy || loading || (adding && boards?.length === 0)) && !waiting}
      cancelable={!busy} busyLabel={loading ? 'Loading…' : busy ? 'Saving…' : 'Add to draft'}
      error={waiting ? 'Sign-in service unavailable. Try again or cancel.' : error}>
      {adding ? <>
        <p>Add “{source.name}” to a draft. Publish separately. This keeps the report’s sharing settings.</p>
        <Field className="dialog-field" label="Dashboard">
          <select ref={input} value={target} disabled={busy} onChange={e => { choose(e.target.value); fail(''); }}>
            <option value="">{boards === null ? error ? 'Unavailable' : 'Loading…' : boards.length ? 'Choose a dashboard' : 'No editable dashboards'}</option>
            {boards?.map(board => <option key={board.id} value={board.id}>{board.name} (#{board.id})</option>)}
          </select>
        </Field>
        {selected && !isOpenToEveryone(source) &&
          <p className="small" role="status">{isOpenToEveryone(selected) && 'This dashboard is open to everyone. '}
            People without access to the report will see “{REPORT_NOT_SHARED}”</p>}
      </> : <>
        <p>The copy is private in Home. Sharing and alerts stay with the original. Existing dashboards keep their original reports.</p>
        <Field className="dialog-field" label="Name">
          <input ref={input} value={name} disabled={busy} onChange={e => { setName(e.target.value); fail(''); }}
            onKeyDown={e => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) { e.preventDefault(); submit(); } }} />
        </Field>
      </>}
    </Dialog>
  );
}
