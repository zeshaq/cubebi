import { currentMe } from '../api.js';
import Field from '../ui/Field.jsx';
import { scheduleWords } from './schedule.js';

const weekdays = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];

export default function DeliveryTime({ value, onChange, form, disabled }) {
  const { every, time, timeZone, days, day } = value;
  const zones = new Set(currentMe()?.timeZones ?? []);
  zones.add(timeZone);
  const change = patch => onChange({ ...value, ...patch });
  return (
    <>
      <div className="report-delivery-time">
        <Field label="Repeat">
          <select name="frequency" value={every} disabled={disabled} onChange={e => change({ every: e.target.value })}>
            <option value="day">Daily</option>
            <option value="week">Weekly</option>
            <option value="month">Monthly</option>
          </select>
        </Field>
        <Field label="Local time">
          <input type="time" required value={time} disabled={disabled} onChange={e => change({ time: e.target.value })} />
        </Field>
        <Field label="Time zone">
          <select value={timeZone} disabled={disabled} onChange={e => change({ timeZone: e.target.value })}>
            {[...zones].map(z => <option key={z} value={z}>{z}</option>)}
          </select>
        </Field>
      </div>
      {every === 'week' && (
        <fieldset disabled={disabled} className="report-delivery-days">
          <legend>Days of the week</legend>
          {weekdays.map((name, i) => (
            <Field key={name} inline label={name}>
              <input type="checkbox" checked={days.includes(i + 1)} onChange={e => change({
                days: e.target.checked ? [...days, i + 1] : days.filter(d => d !== i + 1),
              })} />
            </Field>
          ))}
        </fieldset>
      )}
      {every === 'month' && (
        <Field label="Day of the month">
          <select name="month-day" value={day} disabled={disabled} onChange={e => change({ day: e.target.value })}>
            {Array.from({ length: 31 }, (_, i) => <option key={i + 1}>{i + 1}</option>)}
          </select>
        </Field>
      )}
      <div role="status" className="small">{form ? scheduleWords(form)
        : !time ? 'Choose a local time.' : 'Select at least one day.'}</div>
    </>
  );
}
