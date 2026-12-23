import { useEffect, useId, useRef, useState } from 'react';
import Button from '../ui/Button.jsx';
import ValuePicker from './dashboard/ValuePicker.jsx';
import { DATE_RANGES } from '../format.js';

const NO_VALUE = new Set(['set', 'notSet', 'measureFilter']);
const DATE_RANGE = new Set(['inDateRange', 'notInDateRange']);
const DATE = new Set(['beforeDate', 'beforeOrOnDate', 'afterDate', 'afterOrOnDate']);
const MULTI = new Set(['equals', 'notEquals']);
const NUMBER_OPS = new Set(['gt', 'gte', 'lt', 'lte']);

const initialValues = (values, widget) =>
  Array.isArray(values) ? values : Array.isArray(widget?.values) ? widget.values : [];

const parseList = (text) => String(text ?? '').split(',').map((s) => s.trim()).filter(Boolean);

export default function DashboardControl({ widget, values, onChange, type, onReset }) {
  const operator = widget?.operator || 'equals';
  const label = widget?.label || widget?.member?.split('.').pop() || widget?.member || 'Filter';
  const id = useId();
  const resolvedType = type === 'text' ? 'string'
    : type || (DATE_RANGE.has(operator) || DATE.has(operator) ? 'time' : NUMBER_OPS.has(operator) ? 'number' : 'string');
  const applied = initialValues(values, widget);
  const [draft, setDraft] = useState(applied);
  const [manual, setManual] = useState('');
  // A refresh returns new arrays even when the applied filter is unchanged.
  // Keep unsent typing, but follow actual changes from Reset or browser history.
  const signature = JSON.stringify([widget?.id, widget?.member, operator, applied]);
  const previous = useRef(signature);
  useEffect(() => {
    if (previous.current === signature) return;
    previous.current = signature;
    setManual('');
    setDraft(applied);
  }, [signature, applied]);

  const addManual = () => {
    const next = [...draft];
    for (const value of parseList(manual)) if (!next.includes(value)) next.push(value);
    setDraft(next);
    setManual('');
  };

  const apply = (event) => {
    event?.preventDefault?.();
    if (NO_VALUE.has(operator)) {
      if (typeof onReset === 'function') return onReset();
      if (typeof onChange !== 'function') return;
      return onChange(['on']);
    }
    if (typeof onChange !== 'function') return;
    if (DATE_RANGE.has(operator)) {
      if (draft.length === 1 && DATE_RANGES.includes(draft[0])) return onChange([draft[0]]);
      return onChange(draft[0] && draft[1] ? [draft[0], draft[1]] : []);
    }
    if (DATE.has(operator) || !MULTI.has(operator)) return onChange(draft[0] ? [draft[0]] : []);
    const next = [...draft];
    for (const value of parseList(manual)) if (!next.includes(value)) next.push(value);
    setManual('');
    return onChange(next);
  };

  const clear = () => {
    setDraft([]);
    setManual('');
    if (typeof onChange === 'function') onChange([]);
  };

  const reset = () => {
    const defaults = Array.isArray(widget?.values) ? widget.values : [];
    setDraft(defaults);
    setManual('');
    if (typeof onReset === 'function') onReset();
    else if (typeof onChange === 'function') onChange(defaults);
  };

  const buttons = (
    <>
      <Button type="submit" variant="primary">Apply</Button>
      <Button type="button" onClick={reset}>Reset</Button>
      <Button type="button" onClick={clear}>Clear</Button>
    </>
  );
  const unaryButtons = (
    <>
      <Button type="submit" variant="primary">Apply</Button>
      <Button type="button" onClick={clear}>Clear</Button>
    </>
  );

  if (NO_VALUE.has(operator)) {
    return (
      <form className="row" onSubmit={apply} aria-label={label}>
        <span>{label}</span>
        {unaryButtons}
      </form>
    );
  }

  if (DATE_RANGE.has(operator)) {
    const relative = draft.length === 1 && DATE_RANGES.includes(draft[0]);
    return (
      <form className="row" onSubmit={apply} aria-label={label}>
        <span>{label}</span>
        <label htmlFor={`${id}-period`}>
          Period
          <select
            id={`${id}-period`}
            aria-label={`${label} period`}
            value={relative ? draft[0] : ''}
            onChange={(e) => setDraft(e.target.value ? [e.target.value] : [])}
          >
            <option value="">Custom dates</option>
            {DATE_RANGES.map((period) => <option key={period} value={period}>{period}</option>)}
          </select>
        </label>
        {!relative && (
          <>
            <label htmlFor={`${id}-from`}>
              From
              <input
                id={`${id}-from`}
                type="date"
                aria-label={`${label} from`}
                value={draft[0] ?? ''}
                onChange={(e) => setDraft([e.target.value, draft[1] ?? ''])}
              />
            </label>
            <label htmlFor={`${id}-to`}>
              To
              <input
                id={`${id}-to`}
                type="date"
                aria-label={`${label} to`}
                value={draft[1] ?? ''}
                onChange={(e) => setDraft([draft[0] ?? '', e.target.value])}
              />
            </label>
          </>
        )}
        {buttons}
      </form>
    );
  }

  if (DATE.has(operator)) {
    return (
      <form className="row" onSubmit={apply} aria-label={label}>
        <label htmlFor={id}>
          {label}
          <input
            id={id}
            type="date"
            aria-label={label}
            value={draft[0] ?? ''}
            onChange={(e) => setDraft(e.target.value ? [e.target.value] : [])}
          />
        </label>
        {buttons}
      </form>
    );
  }

  if (NUMBER_OPS.has(operator)) {
    return (
      <form className="row" onSubmit={apply} aria-label={label}>
        <label htmlFor={id}>
          {label}
          <input
            id={id}
            type="number"
            step="any"
            aria-label={label}
            value={draft[0] ?? ''}
            onChange={(e) => setDraft(e.target.value ? [e.target.value] : [])}
          />
        </label>
        {buttons}
      </form>
    );
  }

  if (resolvedType === 'boolean') {
    return (
      <form className="row" onSubmit={apply} aria-label={label}>
        <label htmlFor={id}>
          {label}
          <select
            id={id}
            aria-label={label}
            value={draft[0] ?? ''}
            onChange={(e) => setDraft(e.target.value ? [e.target.value] : [])}
          >
            <option value="">Select</option>
            <option value="true">True</option>
            <option value="false">False</option>
          </select>
        </label>
        {buttons}
      </form>
    );
  }

  if (MULTI.has(operator)) {
    return (
      <form className="row" onSubmit={apply} aria-label={label}>
        <span>{label}</span>
        {resolvedType === 'string' && <ValuePicker member={widget.member} values={draft} onChange={setDraft} />}
        {draft.length > 0 && (
          <span className="chips">
            {draft.map((value, index) => (
              <span key={`${value}-${index}`} className="chip">
                {value}
                <Button type="button" variant="link" aria-label={`Remove ${value}`}
                  onClick={() => setDraft(draft.filter((_, i) => i !== index))}>×</Button>
              </span>
            ))}
          </span>
        )}
        <label htmlFor={id}>
          <input
            id={id}
            type="text"
            aria-label={`${label} manual value`}
            inputMode={resolvedType === 'number' ? 'decimal' : undefined}
            placeholder="Separate values with commas"
            value={manual}
            onChange={(e) => setManual(e.target.value)}
          />
        </label>
        <Button type="button" onClick={addManual}>Add</Button>
        {buttons}
      </form>
    );
  }

  return (
    <form className="row" onSubmit={apply} aria-label={label}>
      <label htmlFor={id}>
        {label}
        <input
          id={id}
          type="text"
          aria-label={label}
          value={draft[0] ?? ''}
          onChange={(e) => setDraft([e.target.value])}
        />
      </label>
      {buttons}
    </form>
  );
}
