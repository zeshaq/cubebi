import { useState } from 'react';

const strings = {
  categoryTitle: 'Category title',
  valueTitle: 'Value title',
  minimum: 'Minimum',
  maximum: 'Maximum',
  decimals: 'Decimals',
  short: 'Short numbers',
  referenceLabel: 'Reference line label',
  referenceValue: 'Reference line value',
  addReference: 'Add reference line',
  removeReference: 'Remove reference line',
};

const parseNumber = (raw) => {
  const text = raw.trim();
  if (!/^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/.test(text)) return undefined;
  const number = Number(text);
  return Number.isFinite(number) ? number : undefined;
};

// A partial number (e.g. "-" or "2.") stays in the field while the chart uses
// the last accepted value. Blur restores the saved number on invalid input.
function NumberField({ label, current, save, allow = () => true, optional = false }) {
  const [draft, setDraft] = useState(null);
  const parsed = draft === null ? current : parseNumber(draft);
  const invalid = draft !== null && !(optional && !draft.trim()) && (parsed === undefined || !allow(parsed));
  return (
    <label>{label}
      <input type="text" inputMode="decimal" value={draft ?? current ?? ''} aria-invalid={invalid}
        onBlur={() => setDraft(null)}
        onChange={event => {
          const text = event.target.value;
          setDraft(text);
          const number = parseNumber(text);
          if (optional && !text.trim()) save(undefined);
          else if (number !== undefined && allow(number)) save(number);
        }} />
      {invalid && <span className="small" role="status">Enter a valid value in range.</span>}
    </label>
  );
}

export default function AxisSettings({ options, onChange, percent, bars }) {
  const { category = {}, value = {}, referenceLines: lines = [] } = options;
  const setValue = patch => onChange({ value: { ...value, ...patch } });
  const setLine = (index, patch) => onChange({ referenceLines: lines.map((line, i) => (i === index ? { ...line, ...patch } : line)) });
  return (
    <fieldset className="axis-settings">
      <legend>Axes</legend>
      <label>{strings.categoryTitle}
        <input type="text" maxLength={100} value={category.title ?? ''}
          onChange={event => onChange({ category: { title: event.target.value } })} />
      </label>
      <label>{strings.valueTitle}
        <input type="text" maxLength={100} value={value.title ?? ''}
          onChange={event => setValue({ title: event.target.value })} />
      </label>
      {percent ? <p className="muted small">Shares use a 0–100% scale without reference lines.</p> : (
        <>
          <div className="axis-range">
            <NumberField label={strings.minimum} current={value.min} optional save={min => setValue({ min })}
              allow={min => (!bars || min <= 0) && (value.max === undefined || min < value.max)} />
            <NumberField label={strings.maximum} current={value.max} optional save={max => setValue({ max })}
              allow={max => (!bars || max >= 0) && (value.min === undefined || value.min < max)} />
          </div>
          {bars && <p className="muted small">Bar scales always include zero.</p>}
        </>
      )}
      <label>{strings.decimals}
        <select value={value.decimals ?? ''} onChange={event => setValue({ decimals: event.target.value === '' ? undefined : Number(event.target.value) })}>
          <option value="">Automatic</option>
          {[0, 1, 2, 3, 4].map(n => <option key={n} value={n}>{n}</option>)}
        </select>
      </label>
      {!percent && <label className="short-numbers">
        <input type="checkbox" checked={value.short !== false}
          onChange={event => setValue({ short: event.target.checked ? undefined : false })} />{strings.short}
      </label>}
      {!percent && lines.map((line, index) => (
        <fieldset key={index}>
          <legend>Reference line {index + 1}</legend>
          <label>{strings.referenceLabel}
            <input type="text" maxLength={60} value={line.label ?? ''}
              onChange={event => setLine(index, { label: event.target.value || undefined })} />
          </label>
          <NumberField label={strings.referenceValue} current={line.value} save={number => setLine(index, { value: number })} />
          <button type="button" aria-label={strings.removeReference + ' ' + (index + 1)}
            onClick={() => onChange({ referenceLines: lines.filter((_, i) => i !== index) })}>{strings.removeReference}</button>
        </fieldset>
      ))}
      {!percent && <button type="button" disabled={lines.length >= 5}
        onClick={() => onChange({ referenceLines: [...lines, { value: 0 }] })}>{strings.addReference}</button>}
    </fieldset>
  );
}
