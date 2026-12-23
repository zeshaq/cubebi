import Field from '../../../ui/Field.jsx';

const COMPARE = [
  ['previous', 'Previous period'],
  ['year', 'The same period a year before'],
  ['none', 'No comparison'],
];
const PERIOD = [
  ['last', 'Last period'],
  ['complete', 'Last complete period'],
];
const BETTER = [
  ['up', 'Up is better'],
  ['down', 'Down is better'],
];

const isObject = (value) => value !== null && typeof value === 'object';
const pick = (value, choices) => (choices.some(([choice]) => choice === value) ? value : choices[0][0]);

export default function KpiSettings({ shape, options, onChange }) {
  if (!shape?.td || shape?.dims?.length) return null;
  const kpi = isObject(options?.kpi) ? options.kpi : {};
  const compare = pick(kpi.compare, COMPARE);
  const period = pick(kpi.period, PERIOD);
  const better = pick(kpi.better, BETTER);
  const update = (key, value) => {
    if (typeof onChange !== 'function') return;
    onChange({ ...(isObject(options) ? options : {}), kpi: { ...kpi, [key]: value } });
  };
  const select = (label, key, value, choices) => (
    <Field label={label}>
      <select value={value} onChange={(event) => update(key, event.target.value)}>
        {choices.map(([choice, text]) => <option key={choice} value={choice}>{text}</option>)}
      </select>
    </Field>
  );
  return (
    <div>
      {select('Compare', 'compare', compare, COMPARE)}
      {compare === 'year' && <p className="muted small">The report&rsquo;s date range has to reach back that far.</p>}
      {select('Period', 'period', period, PERIOD)}
      {select('Better', 'better', better, BETTER)}
    </div>
  );
}
