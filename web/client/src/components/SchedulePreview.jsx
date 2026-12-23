import { useEffect, useRef, useState } from 'react';
import { api } from '../api.js';
import { formToSchedule } from './schedule.js';
import Button from '../ui/Button.jsx';
import Field from '../ui/Field.jsx';
import SidePanel from '../ui/SidePanel.jsx';

const strings = {
  title: 'Preview schedule', every: 'Frequency', zone: 'Time zone', minute: 'Minute of the hour',
  day: 'Day of the month', time: 'Local time', weekdays: 'Days of the week',
  frequencies: { hour: 'Hourly', day: 'Daily', week: 'Weekly', month: 'Monthly' },
  days: ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'],
  intro: 'Check the next five runs before setting up a job. Previewing does not save or send anything.',
  shorter: 'In shorter months the last day is used.', preview: 'Show next five runs', busy: 'Calculating…',
  next: 'Next five runs', missingZone: 'Enter a time zone such as UTC or Asia/Dhaka.', choose: 'Select at least one day.', error: 'Could not preview this schedule.',
  notes: { moved: 'Clock change moved the run forward', 'first-of-two': 'First occurrence before the clock change',
    'short-month': 'Last day of the month' },
};

export default function SchedulePreview({ onClose }) {
  const [every, setEvery] = useState('day');
  const [runs, setRuns] = useState([]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const active = useRef();
  useEffect(() => () => active.current?.abort(), []);
  function clear() {
    active.current?.abort();
    setRuns([]);
    setError('');
    setBusy(false);
  }
  async function preview(event) {
    event.preventDefault();
    if (busy) return;
    clear();
    const data = new FormData(event.currentTarget);
    const days = data.getAll('days');
    if (every === 'week' && !days.length) return setError(strings.choose);
    if (!data.get('zone').trim()) return setError(strings.missingZone);
    const form = formToSchedule({ ...Object.fromEntries(data), every, timeZone: data.get('zone'), days });
    const request = new AbortController();
    active.current = request;
    setBusy(true);
    try {
      const result = await api.post('/api/schedules/preview', form, { signal: request.signal });
      if (!request.signal.aborted) setRuns(result);
    } catch (err) {
      if (!request.signal.aborted) setError(err.status === 400 ? err.message : strings.error);
    } finally {
      if (!request.signal.aborted) setBusy(false);
    }
  }
  return (
    <SidePanel open title={strings.title} onClose={onClose}>
      <p className="muted">{strings.intro}</p>
      <form className="schedule-preview" onSubmit={preview} onChange={clear}>
        <Field label={strings.every}>
          <select value={every} onChange={e => setEvery(e.target.value)}>
            {Object.entries(strings.frequencies).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
          </select>
        </Field>
        {every === 'week' && <fieldset>
          <legend>{strings.weekdays}</legend>
          {strings.days.map((day, i) => <Field inline label={day} key={day}>
            <input type="checkbox" name="days" value={i + 1} defaultChecked={i < 5} />
          </Field>)}
        </fieldset>}
        {every === 'month' && <Field label={strings.day}>
          <input type="number" name="day" defaultValue="1" required min="1" max="31" />
          <small>{strings.shorter}</small>
        </Field>}
        {every === 'hour'
          ? <Field key="hour" label={strings.minute}><input type="number" name="minute" required defaultValue="0" min="0" max="59" /></Field>
          : <Field key="time" label={strings.time}><input type="time" required name="time" defaultValue="09:00" /></Field>}
        <Field label={strings.zone}>
          <input name="zone" list="schedule-zones" required maxLength={64} defaultValue={Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'} />
          <datalist id="schedule-zones">
            {['UTC', ...(Intl.supportedValuesOf?.('timeZone') || [])].map(zone => <option key={zone} value={zone} />)}
          </datalist>
        </Field>
        <Button type="submit" variant="primary" aria-disabled={busy}>{busy ? strings.busy : strings.preview}</Button>
      </form>
      {error && <p role="alert">{error}</p>}
      <section aria-live="polite">
        {runs.length > 0 && <><h3>{strings.next}</h3>
          <ol>{runs.map(run => <li key={run.at}><time dateTime={run.at}>{run.local.replace('T', ' ')}</time>
            {run.note && <div className="muted">{strings.notes[run.note]}</div>}</li>)}</ol></>}
      </section>
    </SidePanel>
  );
}
