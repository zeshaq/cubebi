import { useRef } from 'react';

// One choice out of a few, shown side by side (plan 2.0 package 1): a radio group. Only the chosen option is in the Tab
// order; the arrow keys, Home and End move to another option and choose it.

export default function SegmentedControl({ label, options, value, onChange }) {
  const refs = useRef([]);
  const index = Math.max(0, options.findIndex((o) => o.id === value));
  const onKeyDown = (event) => {
    let next = null;
    if (event.key === 'ArrowRight' || event.key === 'ArrowDown') next = (index + 1) % options.length;
    else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') next = (index - 1 + options.length) % options.length;
    else if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = options.length - 1;
    if (next === null) return;
    event.preventDefault();
    onChange(options[next].id);
    refs.current[next]?.focus();
  };
  return (
    <div className="segmented" role="radiogroup" aria-label={label} onKeyDown={onKeyDown}>
      {options.map((o, i) => (
        <button
          key={o.id}
          type="button"
          role="radio"
          aria-checked={o.id === value}
          tabIndex={i === index ? 0 : -1}
          className={o.id === value ? 'on' : ''}
          ref={(el) => { refs.current[i] = el; }}
          onClick={() => onChange(o.id)}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}
