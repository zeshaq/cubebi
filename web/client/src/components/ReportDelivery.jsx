import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { api, currentMe } from '../api.js';
import { aiProviderName } from './aiProvider.js';
import { fileForm, fileFormat, fileState, visibleCharts } from './dashboardAttachment.js';
import { dashboardSummary, summaryForm, summaryState } from './dashboardSummary.js';
import DashboardReaders from './DashboardReaders.jsx';
import { readerForm, readerState } from './dashboardReaders.js';
import DeliveryTime from './DeliveryTime.jsx';
import PromptCondition, { ConditionResult } from './PromptCondition.jsx';
import { conditionChanged, conditionFields, conditionForm, refreshCondition } from './promptCondition.js';
import { defaultScheduleForm, formToSchedule, scheduleToForm } from './schedule.js';
import { deliveryCalendar, deliveryState, manualState, pollDelay } from './deliveryState.js';
import { jobStatus } from './jobReasons.js';
import Button from '../ui/Button.jsx';
import Dialog from '../ui/Dialog.jsx';
import Field from '../ui/Field.jsx';
import './ReportDelivery.css';

function SummarySettings({ state, draft, onChange, data, dashboard, disabled }) {
  const details = useId();
  if (state.stale) return <div role="alert">The saved AI choice changed elsewhere.
    Close and reopen Schedule to review it before saving or running.</div>;
  if (!state.available && draft.summaryId == null && !draft.checked) return null;
  const provider = state.available ? aiProviderName(data.aiProvider) : null;
  function choose(checked) {
    onChange({ ...draft, checked, approvedProvider: checked ? data.aiProvider : undefined });
  }
  return (
    <div className="dashboard-summary">
      {(state.available || draft.summaryId != null) && <Field inline label="Include a private AI summary">
        <input type="checkbox" aria-describedby={details} checked={draft.checked}
          disabled={disabled || (!state.available && !draft.checked)}
          onChange={event => choose(event.target.checked)} />
      </Field>}
      {!state.available ? <div id={details} role="status">
        AI summaries are unavailable for this view.
        {draft.summaryId == null
          ? <Button disabled={disabled} onClick={() => choose(false)}>Discard unsaved AI choice</Button>
          : ' Turn off the summary to save this schedule.'}
      </div> : <>
        <div className="muted small" id={details}>
          {provider} can receive titles, fields, controls, query details and up to {data.rowLimit}
          {' '}{data.rowLimit === 1 ? 'row' : 'rows'} per query. Runs spend AI budget while you’re signed out.
          The latest summary stays in your Inbox for up to 24 hours. Summaries are never emailed.
        </div>
        {state.providerChanged && <div role="alert">
          The AI provider changed from {aiProviderName(draft.approvedProvider)} to {provider}.
          Review what will be shared, then approve the new provider or turn off summaries.
          <Button disabled={disabled} onClick={() => choose(true)}>Allow {provider}</Button>
        </div>}
        <details>
          <summary>Preview dashboard details for {provider}</summary>
          <div className="dashboard-summary-preview">
            <strong>{dashboard.title}</strong>
            <ol>
              {dashboard.tiles.map((title, index) =>
                <li key={index}>{title}<div className="small muted">{dashboard.fields[index].join(', ')}</div></li>)}
            </ol>
            <strong>Controls</strong>
            {dashboard.controls.length ? dashboard.controls.map(({ label, value }, index) =>
              <div key={index}>{label} · {value}</div>) : ' None'}
          </div>
        </details>
      </>}
    </div>
  );
}

function FileChoice({ state, format, disabled, onChange }) {
  const details = useId();
  const unsupported = format != null && !fileFormat(format);
  return (
    <div className="dashboard-file">
      <Field label="Dashboard email">
        <select aria-describedby={details} value={unsupported ? 'invalid' : format ?? ''}
          disabled={disabled || (!state.available && format == null)}
          onChange={event => onChange(event.target.value || null)}>
          <option value="">Reminder only</option>
          <option value="pdf" disabled={!state.available}>PDF</option>
          <option value="png" disabled={!state.available}>PNG</option>
          <option value="csv" disabled={!state.csvAvailable}>CSV per visible tile</option>
          {unsupported && <option value="invalid" disabled>Unsupported attachment</option>}
        </select>
      </Field>
      <div id={details} className="muted small">
        {format == null ? 'Choose a file to include dashboard data for your saved controls.'
          : format === 'csv'
          ? <>We’ll email {currentMe()?.email || 'your verified address'} all loaded rows for each visible chart, including rows beyond the preview. Sent files cannot be recalled.</>
          : <>The file contains dashboard data for your saved controls. It goes to{' '}
            {currentMe()?.email || 'your verified address'}. A sent copy cannot be recalled.</>}
      </div>
      {format === 'csv' && state.csvAvailable && <>
        <details className="dashboard-csv-list small">
          <summary>{state.charts.length} CSV {state.charts.length === 1 ? 'file' : 'files'} in one email</summary>
          <ul>{state.charts.map(({ id, name }) => <li key={id}>{name} · tile-{id}.csv</li>)}</ul>
        </details>
        {state.differentTiles && <div role="status">The visible tiles have changed. Review the list and save to update delivery.</div>}
      </>}
      {state.available && !state.csvAvailable && <div role="status">Open a tab with a chart to schedule CSV files.</div>}
      {(!state.available || unsupported) && <div role="status">
        {unsupported ? 'The saved file format is unsupported.' : 'Attachments are unavailable for this view.'}
        {format != null && ' Choose Reminder only or turn off email to save without an attachment.'}
      </div>}
    </div>
  );
}

export default function ReportDelivery({ report, dashboard, view, dashboardView }) {
  const target = dashboard ?? report;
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
      <Button aria-haspopup="dialog" aria-label={`Schedule ${target.name}`}
        onClick={event => {
          trigger.current = event.currentTarget;
          setOpen(true);
        }}>Schedule</Button>
      {open && <DeliveryDialog key={target.id} target={target} isDashboard={!!dashboard} view={view}
        dashboardView={dashboardView} onClose={() => setOpen(false)} />}
    </>
  );
}

function DeliveryDialog({ target, isDashboard, view, dashboardView, onClose }) {
  const path = `/api/${isDashboard ? 'dashboards' : 'reports'}/${encodeURIComponent(target.id)}/delivery`;
  const description = useId();
  const disclosure = useId();
  const request = useRef(null);
  const [data, setData] = useState(null);
  const [timing, setTiming] = useState(defaultScheduleForm);
  const [email, setEmail] = useState(false);
  const [file, setFile] = useState(null);
  const [recipients, setRecipients] = useState(null);
  const [summary, setSummary] = useState(null);
  const [prompt, setPrompt] = useState('');
  const [condition, setCondition] = useState(() => conditionForm(null));
  const [busy, setBusy] = useState('Loading…');
  const [waiting, setWaiting] = useState(null);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [removing, setRemoving] = useState(false);
  const [acceptedId, setAcceptedId] = useState(null);
  const [needsRefresh, setNeedsRefresh] = useState(false);

  const run = useCallback(async (label, { action, success, manual = false, preserve = false, track = null } = {}) => {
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
    if (!track) setNotice('');
    let deadline;
    try {
      if (action) {
        const response = await action(options);
        if (signal.aborted) return;
        if (manual) {
          track = response.requestId;
          setAcceptedId(track);
          setNeedsRefresh(true);
          setNotice('Run queued.');
          setBusy('Checking run…');
          // Also bound a slow GET or a wait for the sign-in service.
          deadline = setTimeout(() => controller.abort(), 30_000);
        } else {
          setAcceptedId(null);
          setNotice(response?.cancelled ? 'Schedule removed. The queued run was cancelled.' : success);
          setRemoving(false);
          setSummary(null);
          setFile(null);
          setRecipients(null);
          setData(null);
          setBusy('Refreshing…');
        }
      }
      for (let attempt = 0; attempt < 15; attempt++) {
        if (attempt) await pollDelay(signal, 2000);
        if (signal.aborted) return;
        const result = await api.get(path, { ...options, cancelOnAbort: true });
        if (signal.aborted) return;
        const saved = result.delivery;
        if (isDashboard) {
          setSummary(previous => previous ?? summaryForm(result));
          setFile(previous => previous ?? fileForm(result));
          setRecipients(previous => previous ?? readerForm(result));
        } else {
          setCondition(previous => manual || preserve ? refreshCondition(previous, result) : conditionForm(result));
        }
        if (!manual && !preserve) {
          const calendar = deliveryCalendar(saved?.form);
          setTiming(calendar ? scheduleToForm(calendar)
            : { ...defaultScheduleForm(), timeZone: currentMe()?.timeZones?.[0] ?? 'UTC' });
          if (isDashboard) {
            setEmail(saved?.email === true);
          } else {
            setEmail(result.emailEnabled && (saved?.email ?? true));
            setPrompt(result.aiEnabled ? saved?.prompt ?? '' : '');
          }
        }
        setData(result);
        if (!track) {
          setNeedsRefresh(false);
          return;
        }
        const { status, pending } = manualState(saved, track);
        setNeedsRefresh(manual && pending && !!saved);
        setNotice(status ? `Manual run · ${jobStatus(status)}` : 'Manual run status unavailable.');
        if (!pending || !saved || !manual) return;
      }
      setNotice(previous => previous + ' Refresh to check again.');
    } catch (e) {
      if (!signal.aborted) setError(e.message || 'Could not access the schedule.');
    } finally {
      clearTimeout(deadline);
      if (request.current === controller) {
        if (signal.aborted) setNotice(previous => previous + ' Refresh to check again.');
        request.current = null;
        setWaiting(null);
        setBusy('');
      }
    }
  }, [path, isDashboard]);

  useEffect(() => {
    run('Loading…');
    return () => {
      request.current?.abort();
      request.current = null;
    };
  }, [run]);

  const saved = data?.delivery;
  const schedule = deliveryState(saved);
  const editingLocked = !!busy && busy !== 'Checking run…';
  const form = timing.time && timing.timeZone && (timing.every !== 'week' || timing.days.length)
    ? formToSchedule(timing) : null;
  const updatedAt = target.updated_at;
  const savedReminder = isDashboard && saved?.email === true;
  const projection = isDashboard && (data?.aiEnabled || data?.filesEnabled)
    ? dashboardSummary(target, dashboardView) : null;
  const ai = isDashboard && data && summary ? summaryState(data, summary, projection) : null;
  const charts = projection && data.filesEnabled ? visibleCharts(target, dashboardView.activeTabs) : [];
  const attachment = isDashboard && data && file ? fileState(data, file, projection, email, charts) : null;
  const people = isDashboard && data && recipients ? readerState(data, recipients) : null;
  const showReminder = isDashboard && (data?.emailEnabled === true || savedReminder || email);
  const fields = isDashboard ? null : conditionFields(data, condition, email, prompt);
  const valid = form && (isDashboard
    ? ai?.put && attachment?.put && people?.put && data.enabled && (!email || data.emailEnabled) &&
      typeof view === 'string' && typeof updatedAt === 'string'
    : fields && ((email && data?.emailEnabled) || (prompt.trim() && data?.aiEnabled)) && prompt.length <= 1000);
  const aiProvider = data?.aiProvider ?? 'anthropic';
  const rowLimit = data?.rowLimit ?? 100;
  const providerChanged = saved?.prompt && data.aiEnabled && (saved.aiProvider ?? 'anthropic') !== aiProvider;
  const canRun = schedule.canRun && !needsRefresh && (isDashboard
    ? ai?.now && attachment?.now && people?.now && data.enabled && saved.current &&
      typeof saved.view === 'string' && (!savedReminder || data.emailEnabled)
    : valid && !providerChanged && (!saved.email || data.emailEnabled) &&
      (!saved.prompt || data.aiEnabled) && (saved.email || saved.prompt?.trim()));
  const savedCalendar = deliveryCalendar(saved?.form);
  const changed = saved && (!savedCalendar || !form || form.every !== savedCalendar.every ||
    form.time !== savedCalendar.time || form.timeZone !== savedCalendar.timeZone ||
    (form.every === 'month' && form.day !== savedCalendar.day) ||
    (form.every === 'week' && form.days.join(',') !== savedCalendar.days.join(',')) ||
    (isDashboard ? email !== savedReminder || ai?.changed || attachment?.changed || people?.changed
      : email !== saved.email || prompt !== saved.prompt || conditionChanged(saved, fields)));

  function confirm() {
    if (busy) return;
    if (!data) return run('Loading…');
    if (removing) return run('Removing…', {
      action: options => api.del(path, options), success: 'Schedule removed.',
    });
    if (!valid) return;
    const body = isDashboard ? { form, view, updatedAt, ...ai.put, ...attachment.put, ...people.put }
      : { form, email: email && data.emailEnabled, prompt: data.aiEnabled ? prompt.trim() : '', ...fields };
    if (isDashboard && (data.emailEnabled || savedReminder)) body.email = email;
    if (!isDashboard && !fields.condition && saved?.conditionId) body.removeConditionId = saved.conditionId;
    run('Saving…', {
      action: options => api.put(path, body, isDashboard ? dashboardOptions(options)
        : { ...options, aiProvider: body.prompt ? aiProvider : undefined }),
      success: 'Schedule activated.',
    });
  }

  function dashboardOptions(options) {
    return ai.provider ? { ...options, aiProvider: ai.provider } : options;
  }

  return (
    <Dialog open title={isDashboard ? 'Schedule dashboard' : 'Schedule report'} describedBy={description} error={error}
      confirmLabel={removing ? 'Remove schedule' : !data && !busy ? 'Try again' : 'Save schedule'}
      cancelLabel={removing && !busy ? 'Back' : 'Close'} danger={removing}
      busy={Boolean(busy || (data && !removing && !valid))} busyLabel={busy}
      cancelable={!editingLocked || !data || busy === 'Refreshing…' || Boolean(waiting)} onConfirm={confirm}
      onCancel={() => {
        if (removing && !busy) {
          setRemoving(false);
          setError('');
        } else onClose();
      }}>
      <div className="report-delivery">
        <div id={description}>
          <strong>{target.name}</strong>
          <div>{removing ? 'Remove this schedule and cancel any queued run? A run that has started must finish first.' :
            isDashboard ? 'Your Inbox link opens live data with your saved controls and current access.' :
            'Schedules are private and run with your current access.'}</div>
        </div>
        {notice && <div role="status">{notice}</div>}
        {waiting ? <div role="status">
          Sign-in service unavailable. {waiting.automatic && 'Retrying automatically in 10 seconds.'}
          {' '}<Button onClick={waiting.retry}>Try again</Button>
        </div> : busy && <div role="status">{busy}</div>}
        {data && !removing && <>
          {saved && !savedCalendar && <div role="alert">The saved schedule is invalid. Review the new timing or remove the schedule.</div>}
          <DeliveryTime value={timing} onChange={setTiming} form={form} disabled={editingLocked} />
          {isDashboard ? <>
            <div>Saving replaces the scheduled view with your current view.</div>
            {ai && <SummarySettings state={ai} draft={summary} onChange={setSummary}
              data={data} dashboard={projection?.dashboard} disabled={!!busy || !data.enabled} />}
            {showReminder && <div>
              <Field inline label={data.filesEnabled || file?.fileId ? 'Email me' : 'Email an Inbox reminder'}>
                <input type="checkbox" aria-describedby={disclosure} checked={email}
                  disabled={!!busy || !data.enabled || (!data.emailEnabled && !email)}
                  onChange={e => {
                    setNotice('');
                    setEmail(e.target.checked);
                    if (!e.target.checked) setFile({ ...file, format: null });
                  }} />
              </Field>
              <div id={disclosure} className="muted small">
                Reminders send just a sign-in link to your verified address. AI summaries stay in CubeBI.
              </div>
              {email && attachment && !attachment.stale && !attachment.invalid &&
                (data.filesEnabled || file.format != null) &&
                <FileChoice state={attachment} format={file.format} disabled={!!busy || !data.enabled}
                  onChange={format => { setNotice(''); setFile({ ...file, format }); }} />}
              {!data.emailEnabled && <div role="status">Email is unavailable.
                {' '}{email ? (file?.format ? 'Turn off email and save for Inbox only.'
                  : 'Turn off the reminder and save for Inbox only.') : 'Save for Inbox only.'}</div>}
            </div>}
            {people && <DashboardReaders data={data} draft={recipients} state={people}
              disabled={!!busy || !data.enabled} onChange={next => { setNotice(''); setRecipients(next); }} />}
            {attachment?.stale && <div role="alert">The saved attachment changed elsewhere.
              Close and reopen Schedule to review it before saving or running.</div>}
            {attachment?.invalid && <div role="alert">The saved attachment approval is invalid.
              Refresh to check the schedule before saving or running.</div>}
            {!data.enabled && <div role="status">Delivery is disabled. Ask an administrator to enable the delivery worker, then refresh.</div>}
            {typeof view !== 'string' && <div role="status">This view is too long to save. Clear some controls and try again.</div>}
            {saved && (!saved.current || typeof saved.view !== 'string')
              ? <div role="alert">The dashboard or your access changed. Reload the dashboard, review the controls and save again to resume delivery.</div>
              : saved && saved.view !== view && <div role="status">Run now uses the saved view, which differs from your current view.</div>}
            {error && <div>If the dashboard changed, reload it and review the controls before saving again. Refresh to check delivery availability.</div>}
            {!saved && (!data.enabled || error) && <Button disabled={!!busy}
              onClick={() => run('Refreshing…', { preserve: true })}>Refresh</Button>}
          </> : <>
          <div>
            <Field inline label="Email report link">
              <input type="checkbox" checked={email} disabled={editingLocked || !data.emailEnabled}
                onChange={e => setEmail(e.target.checked)} />
            </Field>
            <div className="muted small">Email sends only a secure report link to your verified address.
              {!data.emailEnabled && ' Email is unavailable.'}</div>
          </div>
          <div>
            <Field label="AI prompt (optional)">
              <textarea aria-describedby={disclosure} rows={3} maxLength={1000} value={prompt} disabled={editingLocked || !data.aiEnabled}
                onChange={e => setPrompt(e.target.value)} />
            </Field>
            <div id={disclosure} className="muted small">
              {data.aiEnabled ? <>{condition.enabled
                ? 'Only matching checks send the condition, checked values, prompt and up to'
                : 'With a prompt, each run sends it and up to'} {rowLimit} report {rowLimit === 1 ? 'row' : 'rows'} to {aiProviderName(aiProvider)}.
                {' '}The provider can receive model metadata, SQL and up to {rowLimit} {rowLimit === 1 ? 'row' : 'rows'} per follow-up query.
                {' '}Each summary uses AI budget and stays private here.</> : 'AI is unavailable.'}
              {' '}{prompt.length}/1000 characters.
            </div>
            {providerChanged && <div role="alert">This schedule was saved for {aiProviderName(saved.aiProvider)}.
              {' '}Review the prompt and save again to allow {aiProviderName(aiProvider)} to receive the data.</div>}
          </div>
          <PromptCondition data={data} draft={condition} onChange={setCondition} disabled={editingLocked}
            email={email} prompt={prompt} />
          {form && !valid && !condition.enabled && <div role="status">{!data.emailEnabled && !data.aiEnabled
            ? 'Scheduling requires email or AI access.'
            : 'Select email or enter an AI prompt.'}</div>}
          </>}
          {saved && <>
            <div>
              <strong>Schedule</strong> · {saved.state}
              {schedule.reason && <div role="status">{schedule.reason}</div>}
              {schedule.nextRunAt && <div>Next run · <time dateTime={schedule.nextRunAt}>
                {new Date(schedule.nextRunAt).toLocaleString(undefined, { timeZoneName: 'short' })}
              </time></div>}
              {schedule.missedSchedule
                ? <div role="status">A separate scheduled run was missed.</div>
                : <div>Last run · {saved.lastStatus ?? 'No runs yet'}</div>}
              {!acceptedId && saved.manual && <div>Last manual run · {jobStatus(saved.manual.status)}</div>}
              {!isDashboard && saved.conditionCurrent === true && <ConditionResult result={saved.conditionResult} />}
            </div>
            <div className="report-delivery-actions">
              <Button disabled={!!busy || !canRun || !!changed} onClick={() => run('Queuing…', {
                manual: true,
                action: options => api.post(`${path}/now`, isDashboard ? { ...ai.now, ...attachment.now, ...people.now } : {},
                  isDashboard ? dashboardOptions(options)
                  : { ...options, aiProvider: saved.prompt ? aiProvider : undefined }),
              })}>
                Run now
              </Button>
              <Button disabled={!!busy} onClick={() =>
                run('Refreshing…', { preserve: changed, track: acceptedId })}>Refresh</Button>
              <Button variant="link-danger" disabled={editingLocked} onClick={() => {
                // Stop polling before opening confirmation. Dispatch may still
                // win the claim, in which case DELETE will refuse cancellation.
                if (request.current) {
                  request.current.abort();
                  request.current = null;
                  setBusy('');
                  setWaiting(null);
                }
                if (!acceptedId) setNotice('');
                setError('');
                setRemoving(true);
              }}>Remove schedule</Button>
            </div>
            {changed && <div className="small">Save changes before running.
              {!isDashboard && ' Saving drops any unavailable options.'}</div>}
            {!isDashboard && saved.answer && <div>
              <strong>Private summary</strong>
              <div className="report-delivery-answer">{saved.answer}</div>
            </div>}
          </>}
        </>}
      </div>
    </Dialog>
  );
}
