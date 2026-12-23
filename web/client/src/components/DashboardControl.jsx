import { useEffect, useId, useRef, useState } from 'react';
import Button from '../ui/Button.jsx';

const NO_VALUE = new Set(['set', 'notSet', 'measureFilter']);
const DATE_RANGE = new Set(['inDateRange', 'notInDateRange']);
const DATE = new Set(['beforeDate', 'beforeOrOnDate', 'afterDate', 'afterOrOnDate']);
const MULTI = new Set(['equals', 'notEquals']);

const initialValues = (values, widget) =>
  Array.isArray(values) ? values : Array.isArray(widget?.values) ? widget.values : [];

const parseList = (text) => String(text ?? '').split(',').map((s) => s.trim()).filter(Boolean);

export default function DashboardControl({ widget, values, onChange }) {
  const operator = widget?.operator || 'equals';
  const label = widget?.label || widget?.member?.split('.').pop() || widget?.member || 'Filter';
  const id = useId();
  const applied = initialValues(values, widget);
  const [draft, setDraft] = useState(applied);
  // A refresh returns new arrays even when the applied filter is unchanged.
  // Keep unsent typing, but follow actual changes from Reset or browser history.
  const signature = JSON.stringify([widget?.id, widget?.member, operator, applied]);
  const previous = useRef(signature);
  useEffect(() => {
    if (previous.current === signature) return;
    previous.current = signature;
    setDraft(applied);
  }, [signature, applied]);

  const apply = (event) => {
    event?.preventDefault?.();
    if (typeof onChange !== 'function') return;
    if (NO_VALUE.has(operator)) return onChange(['on']);
    if (DATE_RANGE.has(operator)) return onChange(draft[0] && draft[1] ? [draft[0], draft[1]] : []);
    if (DATE.has(operator) || !MULTI.has(operator)) return onChange(draft[0] ? [draft[0]] : []);
    return onChange(parseList(draft.join(',')));
  };

  const clear = () => {
    setDraft([]);
    if (typeof onChange === 'function') onChange([]);
  };

  const buttons = (
    <>
      <Button type="submit" variant="primary">Apply</Button>
      <Button type="button" onClick={clear}>Clear</Button>
    </>
  );

  if (NO_VALUE.has(operator)) {
    return (
      <form className="row" onSubmit={apply} aria-label={label}>
        <span>{label}</span>
        {buttons}
      </form>
    );
  }

  if (DATE_RANGE.has(operator)) {
    return (
      <form className="row" onSubmit={apply} aria-label={label}>
        <span>{label}</span>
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

  return (
    <form className="row" onSubmit={apply} aria-label={label}>
      <label htmlFor={id}>
        {label}
        <input
          id={id}
          type="text"
          aria-label={label}
          placeholder={MULTI.has(operator) ? 'Separate values with commas' : undefined}
          value={MULTI.has(operator) ? draft.join(',') : draft[0] ?? ''}
          onChange={(e) => setDraft([e.target.value])}
        />
      </label>
      {buttons}
    </form>
  );
}
