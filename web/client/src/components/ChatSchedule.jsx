import { useEffect, useId, useRef, useState } from 'react';
import { api, currentMe } from '../api.js';
import Button from '../ui/Button.jsx';
import Dialog from '../ui/Dialog.jsx';
import Field from '../ui/Field.jsx';
import { aiProviderName } from './aiProvider.js';
import DeliveryTime from './DeliveryTime.jsx';
import { deliveryCalendar, deliveryState, manualState, pollDelay } from './deliveryState.js';
import { jobStatus } from './jobReasons.js';
import { defaultScheduleForm, formToSchedule, scheduleToForm } from './schedule.js';
import './ReportDelivery.css';

const path = '/api/chat/schedule';

export default function ChatSchedule({ onOpen, onChange }) {
  const [open, setOpen] = useState(false);
  const trigger = useRef(null);
  useEffect(() => {
    if (!open) {
      trigger.current?.focus();
      trigger.current = null;
    }
  }, [open]);

  // Keep removal reachable even when Chat is unavailable.
  return (
    <>
      <Button type="button" aria-haspopup="dialog" className="question-schedule-button"
        onClick={event => {
          trigger.current = event.currentTarget;
          onOpen?.();
          setOpen(true);
        }}>Schedule question</Button>
      {open && <ScheduleDialog onClose={changed => {
        setOpen(false);
        if (changed) onChange?.();
      }} />}
    </>
  );
}

function ScheduleDialog({ onClose }) {
  const description = useId();
  const disclosure = useId();
  const request = useRef(null);
  const submitted = useRef(false);
  const [data, setData] = useState(null);
  const [timing, setTiming] = useState(defaultScheduleForm);
  const [prompt, setPrompt] = useState('');
  const [busy, setBusy] = useState('Loading…');
  const [waiting, setWaiting] = useState(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [removing, setRemoving] = useState(false);
  const [acceptedId, setAcceptedId] = useState(null);
  const [needsRefresh, setNeedsRefresh] = useState(false);

  function stop() {
    request.current?.abort();
    request.current = null;
  }

  async function load({ action, label = 'Loading…', track = null, preserve = false } = {}) {
    if (request.current) return;
    const controller = new AbortController();
    request.current = controller;
    const { signal } = controller;
    const options = {
      signal, cancelOnAbort: true,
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
        submitted.current = true;
        const response = await action(options);
        if (signal.aborted) return;
        if (response.requestId != null) {
          track = response.requestId;
          setAcceptedId(track);
          setNeedsRefresh(true);
          setNotice('Run queued.');
          setBusy('Checking run…');
          deadline = setTimeout(() => controller.abort(), 30_000);
        } else {
          setAcceptedId(null);
          setRemoving(false);
          setData(null);
          setPrompt('');
          setNotice(response.cancelled ? 'Schedule removed. The queued run was cancelled.'
            : removing ? 'Schedule removed.' : 'Schedule saved.');
          setBusy('Refreshing…');
        }
      }
      for (let attempt = 0; attempt < 15; attempt++) {
        if (attempt) await pollDelay(signal, 2000);
        if (signal.aborted) return;
        const result = await api.get(path, options);
        if (signal.aborted) return;
        const delivery = result.delivery;
        const sameSchedule = delivery?.id === data?.delivery?.id;
        const enabled = result.enabled && result.aiProvider && Number.isInteger(result.rowLimit);
        const available = enabled && (!delivery || delivery.current);
        // Editing is locked during polling. An explicit refresh keeps a draft
        // only while it still belongs to the same accessible schedule.
        if (!preserve || !sameSchedule || !enabled || !data?.enabled ||
            delivery?.current !== data?.delivery?.current) {
          const calendar = deliveryCalendar(delivery?.form);
          setTiming(calendar ? scheduleToForm(calendar)
            : { ...defaultScheduleForm(), timeZone: currentMe()?.timeZones?.[0] ?? 'UTC' });
          setPrompt(available ? delivery?.prompt ?? '' : '');
        }
        setData(result);
        if (!track || !sameSchedule || !delivery) {
          setAcceptedId(null);
          setNeedsRefresh(false);
          if (track) setNotice('Manual run status unavailable.');
          return;
        }
        const { status, pending } = manualState(delivery, track);
        setNeedsRefresh(pending && (!!action || !!status));
        setNotice(status ? `Manual run · ${jobStatus(status)}` : 'Manual run status unavailable.');
        if (!pending || !action || !available) return;
      }
      setNotice(previous => previous + ' Refresh to check again.');
    } catch (e) {
      if (!signal.aborted) {
        setError(e.message || 'Could not access the schedule.');
        if (action) setNeedsRefresh(true);
      }
    } finally {
      clearTimeout(deadline);
      if (request.current === controller) {
        if (signal.aborted) setNotice(previous => previous + ' Refresh to check again.');
        request.current = null;
        setWaiting(null);
        setBusy('');
      }
    }
  }

  useEffect(() => {
    load();
    return stop;
  }, []);

  const saved = data?.delivery;
  const schedule = deliveryState(saved);
  const calendar = deliveryCalendar(saved?.form);
  const provider = data?.aiProvider;
  const enabled = data?.enabled && provider && Number.isInteger(data.rowLimit);
  const providerChanged = enabled && saved && saved.aiProvider !== provider;
  const form = timing.time && timing.timeZone && (timing.every !== 'week' || timing.days.length)
    ? formToSchedule(timing) : null;
  const changed = saved
    ? !calendar || !form || JSON.stringify(deliveryCalendar(form)) !== JSON.stringify(calendar) ||
      prompt !== saved.prompt
    : true;
  const valid = enabled && form && prompt.trim() && prompt.length <= 1000 && !needsRefresh;
  const canSave = valid && (changed || providerChanged || !saved?.current || saved.state !== 'active');
  const canRun = valid && saved?.current && !providerChanged && !changed && schedule.canRun;

  function confirm() {
    if (busy) return;
    if (!data) return load();
    if (removing && saved) return load({
      label: 'Removing…',
      action: options => api.del(`${path}?id=${encodeURIComponent(saved.id)}`, options),
    });
    if (!canSave) return;
    const body = { id: saved?.id ?? null, form, prompt: prompt.trim() };
    load({
      label: 'Saving…',
      action: options => api.put(path, body, { ...options, aiProvider: provider }),
    });
  }

  return (
    <Dialog open title="Schedule question" describedBy={description} error={error}
      confirmLabel={removing ? 'Remove schedule' : !data && !busy ? 'Try again' : 'Save schedule'}
      cancelLabel={removing && !busy ? 'Back' : 'Close'} danger={removing}
      busy={Boolean(busy || (data && !removing && !canSave))} busyLabel={busy}
      cancelable onConfirm={confirm} onCancel={() => {
        if (removing && !busy) {
          setRemoving(false);
          setError('');
        } else {
          stop();
          onClose(submitted.current);
        }
      }}>
      <div className="report-delivery">
        <div id={description}>{removing
          ? 'Remove this schedule and cancel any queued run? A run that has started must finish first.'
          : 'Schedule one private question. Only you can see the latest answer in your Inbox for 24 hours.'}</div>
        {notice && <div role="status">{notice}</div>}
        {waiting ? <div role="status">
          Sign-in service unavailable. {waiting.automatic && 'Retrying automatically in 10 seconds.'}
          {' '}<Button type="button" onClick={waiting.retry}>Try again</Button>
        </div> : busy && <div role="status">{busy}</div>}
        {data && !removing && <>
          {enabled ? <>
            {saved && !saved.current && <div role="alert">
              The saved question is unavailable. Enter a new question and review the timing before saving, or remove the schedule.
            </div>}
            {providerChanged && <div role="alert">
              This schedule was saved for {aiProviderName(saved.aiProvider)}.
              {' '}Review the question and save again to allow {aiProviderName(provider)} to receive your data.
            </div>}
            <div>
              <Field label="Recurring question">
                <textarea rows={3} maxLength={1000} required aria-describedby={disclosure}
                  autoComplete="off" value={prompt} disabled={!!busy} onChange={e => setPrompt(e.target.value)} />
              </Field>
              <div id={disclosure} className="muted small question-disclosure">
                Each run sends this question to {aiProviderName(provider)}, which can receive model metadata,
                SQL and up to {data.rowLimit} {data.rowLimit === 1 ? 'row' : 'rows'} per query.
                {' '}No chat history is shared. Runs use your current access and spending limits, even when signed out.
                {' '}{prompt.length}/1000 characters.
              </div>
            </div>
            {saved && !calendar && <div role="alert">The saved timing is invalid. Review the new timing or remove the schedule.</div>}
            <DeliveryTime value={timing} onChange={setTiming} form={form} disabled={!!busy} />
          </> : <div role="status">Question scheduling is disabled.{saved && ' You can still remove your schedule.'}</div>}
          {saved && <div>
            <strong>Schedule</strong> · {saved.state}
            {schedule.reason && <div role="status">{schedule.reason}</div>}
            {schedule.nextRunAt && <div>Next run · <time dateTime={schedule.nextRunAt}>
              {new Date(schedule.nextRunAt).toLocaleString(undefined, { timeZoneName: 'short' })}
            </time></div>}
            {schedule.missedSchedule
              ? <div role="status">A separate scheduled run was missed.</div>
              : <div>Last run · {saved.lastStatus ?? 'No runs yet'}</div>}
            {!acceptedId && saved.manual && <div>Last manual run · {jobStatus(saved.manual.status)}</div>}
          </div>}
          {(saved || needsRefresh || !enabled) && <div className="report-delivery-actions">
            {saved && enabled && <Button type="button" disabled={!!busy || !canRun} onClick={() => load({
              label: 'Queuing…',
              action: options => api.post(`${path}/now`, { id: saved.id }, { ...options, aiProvider: provider }),
            })}>Run now</Button>}
            <Button type="button" disabled={!!busy} onClick={() =>
              load({ label: 'Refreshing…', preserve: changed, track: acceptedId })}>Refresh</Button>
            {saved && <Button type="button" variant="link-danger" disabled={!!busy && busy !== 'Checking run…'}
              onClick={() => {
                stop();
                setBusy('');
                setWaiting(null);
                setError('');
                setRemoving(true);
              }}>Remove schedule</Button>}
          </div>}
          {needsRefresh && !busy && <div role="status">Refresh to check the schedule before saving or running again.</div>}
          {saved && enabled && changed && <div className="small">Save changes before running.</div>}
        </>}
      </div>
    </Dialog>
  );
}
