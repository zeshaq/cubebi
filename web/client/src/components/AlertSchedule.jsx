import { useState } from 'react';
import { currentMe } from '../api.js';
import Button from '../ui/Button.jsx';
import Field from '../ui/Field.jsx';
import { CheckHistory } from './AlertResult.jsx';
import { jobReason, jobStatus } from './jobReasons.js';

function DailyEditor({ form, condition, busy, onSave }) {
  const [time, setTime] = useState(form?.time || '09:00');
  const [zone, setZone] = useState(form?.timeZone || 'UTC');
  const zones = new Set(currentMe()?.timeZones ?? []);
  zones.add(form?.timeZone || 'UTC');
  return (
    <form className="audit-filters" aria-label={`Daily schedule for ${condition}`} onSubmit={e => {
      e.preventDefault();
      if (time && zone && !busy) onSave({ every: 'day', time, timeZone: zone });
    }}>
      <Field label="Daily at">
        <input type="time" required disabled={busy} value={time} onChange={e => setTime(e.target.value)} />
      </Field>
      <Field label="Time zone">
        <select required disabled={busy} value={zone} onChange={e => setZone(e.target.value)}>
          {[...zones].map(z => <option key={z} value={z}>{z}</option>)}
        </select>
      </Field>
      <Button variant="primary" type="submit" disabled={busy || !time || !zone}>Save schedule</Button>
    </form>
  );
}

export default function AlertSchedule({ schedule, condition, enabled, busy, onSave }) {
  const { form, state, reason, nextRunAt, checks } = schedule ?? {};
  const editable = enabled && (!schedule || state === 'active' || state === 'stopped');
  const summary = form ? `Daily check · ${form.time} ${form.timeZone}` : 'Daily check';
  return (
    <details className="small">
      <summary style={{ cursor: 'pointer' }} aria-label={`${summary} for ${condition}`}>{summary}</summary>
      <div role="status">
        {schedule ? jobStatus(state) : 'No daily check scheduled.'}
        {enabled && state === 'active' && nextRunAt && <> Next check <time dateTime={nextRunAt}>
          {new Date(nextRunAt).toLocaleString(undefined, { timeZoneName: 'short' })}
        </time></>}
        {state !== 'active' && reason && <> {jobReason(reason)}</>}
      </div>
      <CheckHistory daily checks={checks} condition={condition} />
      <p className="muted">Only a new daily match sends a notification to your private Inbox. No email is sent.
        Daily checks keep a separate history from manual checks.</p>
      {!enabled && <p>Daily scheduling is unavailable for this alert.</p>}
      {editable && state === 'stopped' && <p>Saving this stopped schedule again restarts its baseline.</p>}
      {editable && <DailyEditor key={form ? summary : 'new'} form={form} condition={condition}
        busy={busy} onSave={onSave} />}
      {schedule && <Button variant="link-danger" disabled={busy} aria-label={`Remove schedule for ${condition}`}
        onClick={() => onSave(null)}>Remove schedule</Button>}
    </details>
  );
}
