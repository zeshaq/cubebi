import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { api, currentMe } from '../api.js';
import { aiProviderName } from './aiProvider.js';
import Button from '../ui/Button.jsx';
import Dialog from '../ui/Dialog.jsx';
import Field from '../ui/Field.jsx';
import './ReportDelivery.css';

export default function ReportDelivery({ report }) {
  const [open, setOpen] = useState(false);
  const trigger = useRef(null);
  useEffect(() => {
    if (!open && trigger.current) {
      trigger.current.focus();
      trigger.current = null;
    }
  }, [open]);
  return (
    <>
      <Button aria-haspopup="dialog" aria-label={`Schedule ${report.name}`}
        onClick={event => {
          trigger.current = event.currentTarget;
          setOpen(true);
        }}>Schedule</Button>
      {open && <DeliveryDialog key={report.id} report={report} onClose={() => setOpen(false)} />}
    </>
  );
}

function DeliveryDialog({ report, onClose }) {
  const path = `/api/reports/${encodeURIComponent(report.id)}/delivery`;
  const description = useId();
  const disclosure = useId();
  const request = useRef(null);
  const [data, setData] = useState(null);
  const [time, setTime] = useState('');
  const [zone, setZone] = useState('');
  const [email, setEmail] = useState(false);
  const [prompt, setPrompt] = useState('');
  const [busy, setBusy] = useState('Loading…');
  const [waiting, setWaiting] = useState(null);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [removing, setRemoving] = useState(false);

  const run = useCallback(async (label, action, success) => {
    if (request.current) return;
    const controller = new AbortController();
    request.current = controller;
    const { signal } = controller;
    const options = {
      signal,
      onWait: (retry, info) => {
        if (!signal.aborted) setWaiting(retry ? { retry, automatic: info.automatic } : null);
      },
    };
    setBusy(label);
    setError('');
    if (action) setNotice('');
    try {
      if (action) {
        await action(options);
        if (signal.aborted) return;
        setNotice(success);
        setRemoving(false);
        setData(null);
        setBusy('Refreshing…');
      }
      const result = await api.get(path, { ...options, cancelOnAbort: true });
      if (signal.aborted) return;
      const saved = result.delivery;
      setTime(saved?.form.time ?? '09:00');
      setZone(saved?.form.timeZone ?? currentMe()?.timeZones?.[0] ?? 'UTC');
      setEmail(result.emailEnabled && (saved?.email ?? true));
      setPrompt(result.aiEnabled ? saved?.prompt ?? '' : '');
      setData(result);
    } catch (e) {
      if (!signal.aborted) setError(e.message || 'Could not access the schedule.');
    } finally {
      if (!signal.aborted) {
        request.current = null;
        setWaiting(null);
        setBusy('');
      }
    }
  }, [path]);

  useEffect(() => {
    run('Loading…');
    return () => {
      request.current?.abort();
      request.current = null;
    };
  }, [run]);

  const saved = data?.delivery;
  const zones = new Set(currentMe()?.timeZones ?? []);
  if (zone) zones.add(zone);
  const valid = time && zone && (email || prompt.trim()) && prompt.length <= 1000;
  const aiProvider = data?.aiProvider ?? 'anthropic';
  const rowLimit = data?.rowLimit ?? 100;
  const providerChanged = saved?.prompt && data.aiEnabled && (saved.aiProvider ?? 'anthropic') !== aiProvider;
  const canRun = saved && !providerChanged && (!saved.email || data.emailEnabled) &&
    (!saved.prompt || data.aiEnabled) && (saved.email || saved.prompt?.trim());
  const changed = saved && (time !== saved.form.time || zone !== saved.form.timeZone ||
    email !== saved.email || prompt !== saved.prompt);

  function confirm() {
    if (busy) return;
    if (!data) return run('Loading…');
    if (removing) return run('Removing…', options => api.del(path, options), 'Schedule removed.');
    if (!valid) return;
    const body = { form: { every: 'day', time, timeZone: zone }, email, prompt: prompt.trim() };
    run('Saving…', options => api.put(path, body, { ...options, aiProvider: body.prompt ? aiProvider : undefined }), 'Daily schedule activated.');
  }

  return (
    <Dialog open title="Schedule report" describedBy={description} error={error}
      confirmLabel={removing ? 'Remove schedule' : !data && !busy ? 'Try again' : 'Save schedule'}
      cancelLabel={removing && !busy ? 'Back' : 'Close'} danger={removing}
      busy={Boolean(busy || (data && !removing && !valid))} busyLabel={busy}
      cancelable={!busy || !data || busy === 'Refreshing…' || Boolean(waiting)} onConfirm={confirm}
      onCancel={() => {
        if (removing && !busy) {
          setRemoving(false);
          setError('');
        } else onClose();
      }}>
      <div className="report-delivery">
        <div id={description}>
          <strong>{report.name}</strong>
          <div>{removing ? 'Remove this schedule and stop future daily runs?' :
            'Schedules are private and run with your current access.'}</div>
        </div>
        {notice && <div role="status">{notice}</div>}
        {waiting ? <div role="status">
          Sign-in service unavailable. {waiting.automatic && 'Retrying automatically in 10 seconds.'}
          {' '}<Button onClick={waiting.retry}>Try again</Button>
        </div> : busy && <div role="status">{busy}</div>}
        {data && !removing && <>
          <div className="report-delivery-time">
            <Field label="Daily at">
              <input type="time" required value={time} disabled={!!busy}
                onChange={e => setTime(e.target.value)} />
            </Field>
            <Field label="Time zone">
              <select value={zone} disabled={!!busy} onChange={e => setZone(e.target.value)}>
                {[...zones].map(z => <option key={z} value={z}>{z}</option>)}
              </select>
            </Field>
          </div>
          <div>
            <Field inline label="Email report link">
              <input type="checkbox" checked={email} disabled={!!busy || !data.emailEnabled}
                onChange={e => setEmail(e.target.checked)} />
            </Field>
            <div className="muted small">Email sends only a secure report link to your verified address.
              {!data.emailEnabled && ' Email is unavailable.'}</div>
          </div>
          <div>
            <Field label="AI prompt (optional)">
              <textarea aria-describedby={disclosure} rows={3} maxLength={1000} value={prompt} disabled={!!busy || !data.aiEnabled}
                onChange={e => setPrompt(e.target.value)} />
            </Field>
            <div id={disclosure} className="muted small">
              {data.aiEnabled ? <>With a prompt, each run sends it and up to {rowLimit} report {rowLimit === 1 ? 'row' : 'rows'} to {aiProviderName(aiProvider)}.
                {' '}The provider can receive model metadata, SQL and up to {rowLimit} {rowLimit === 1 ? 'row' : 'rows'} per follow-up query.
                {' '}Each summary uses AI budget and stays private here.</> : 'AI is unavailable.'}
              {' '}{prompt.length}/1000 characters.
            </div>
            {providerChanged && <div role="alert">This schedule was saved for {aiProviderName(saved.aiProvider)}.
              {' '}Review the prompt and save again to allow {aiProviderName(aiProvider)} to receive the data.</div>}
          </div>
          {!valid && <div role="status">{!data.emailEnabled && !data.aiEnabled
            ? 'Scheduling requires email or AI access.'
            : !time ? 'Choose a daily time.' : 'Select email or enter an AI prompt.'}</div>}
          {saved && <>
            <div>
              <strong>Schedule</strong> · {saved.state}
              {saved.nextRunAt && <div>Next run · <time dateTime={saved.nextRunAt}>
                {new Date(saved.nextRunAt).toLocaleString(undefined, { timeZoneName: 'short' })}
              </time></div>}
              <div>Last run · {saved.lastStatus ?? 'No runs yet'}</div>
            </div>
            <div className="report-delivery-actions">
              <Button disabled={!!busy || !canRun || !!changed} onClick={() =>
                run('Queuing…', options => api.post(`${path}/now`, {}, { ...options, aiProvider: saved.prompt ? aiProvider : undefined }), 'Run queued. Refresh to check its status.')}>
                Run now
              </Button>
              <Button disabled={!!busy || !!changed} onClick={() => {
                setNotice('');
                run('Refreshing…');
              }}>Refresh</Button>
              <Button variant="link-danger" disabled={!!busy} onClick={() => {
                setNotice('');
                setError('');
                setRemoving(true);
              }}>Remove schedule</Button>
            </div>
            {changed && <div className="small">Save changes before running or refreshing.
              Saving drops any unavailable options.</div>}
            {saved.answer && <div>
              <strong>Private summary</strong>
              <div className="report-delivery-answer">{saved.answer}</div>
            </div>}
          </>}
        </>}
      </div>
    </Dialog>
  );
}
