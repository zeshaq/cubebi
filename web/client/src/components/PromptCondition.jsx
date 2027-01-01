import Field from '../ui/Field.jsx';
import { conditionChoices } from './promptCondition.js';

export default function PromptCondition({ data, draft, onChange, disabled, email, prompt }) {
  const { conditionMeasures: measures = [], aiEnabled, reportVersion, delivery } = data;
  const available = aiEnabled && measures.length > 0 && Number.isInteger(reportVersion) && reportVersion > 0;
  const stale = delivery?.conditionCurrent === false;
  const { enabled, measure, choice, value } = draft;
  const level = choice === 'above' || choice === 'below';
  const update = patch => onChange({ ...draft, ...patch });
  if (!enabled && delivery?.conditionCurrent == null && !delivery?.condition && !(aiEnabled && measures.length)) return null;

  return (
    <div className="prompt-condition">
      <Field inline label="Only when a condition holds">
        <input type="checkbox" checked={enabled} disabled={disabled}
          onChange={e => update({ enabled: e.target.checked })} />
      </Field>
      {stale && <div role="alert">The saved condition is out of date. Review the saved report and choose a measure
        and condition again, or uncheck the box to save without a condition.</div>}
      {enabled && <>
        <div className="small" role={email || !prompt.trim() ? 'status' : undefined}>
          Enter an AI prompt and leave Email report link unchecked. Answers go to your private Inbox.
        </div>
        {!available ? <div role="status">Conditions are unavailable for this report. Refresh after the report or access changes,
          or uncheck the box to save without a condition.</div> : <>
          <div className="prompt-condition-fields">
            <Field label="Measure">
              <select required disabled={disabled} value={measures.includes(measure) ? measure : ''}
                onChange={e => update({ measure: e.target.value })}>
                <option value="">Choose a measure</option>
                {measures.map(name => <option key={name}>{name}</option>)}
              </select>
            </Field>
            <Field label="Condition">
              <select disabled={disabled} value={choice} onChange={e => update({ choice: e.target.value, value: '' })}>
                {Object.entries(conditionChoices).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
              </select>
            </Field>
            {choice !== 'unusual' && <Field label={level ? 'Threshold' : 'Change (%)'}>
              <input type="number" required step="any" disabled={disabled} value={value}
                onChange={e => update({ value: e.target.value })} />
            </Field>}
          </div>
          <div className="muted small">
            {!level && choice !== 'unusual' && 'Enter a positive percentage. '}
            Each check uses the saved report without temporary filters. Comparisons use this schedule’s own history,
            separate from alerts. Run now checks the same condition. If it doesn’t hold or data is missing,
            the analysis is skipped.
          </div>
        </>}
      </>}
    </div>
  );
}

const outcomes = {
  holds: 'Condition held',
  'holds-not': 'Condition did not hold. Analysis skipped.',
  'no-data': 'Not enough data. Analysis skipped.',
};

export function ConditionResult({ result }) {
  if (!result || !Object.hasOwn(outcomes, result.answer)) return null;
  return <div role="status">Last condition check · <time dateTime={result.checkedAt}>
    {new Date(result.checkedAt).toLocaleString(undefined, { timeZoneName: 'short' })}
  </time> · {outcomes[result.answer]}</div>;
}
