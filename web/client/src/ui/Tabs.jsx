import { useId, useRef } from 'react';

// Tabs over one panel (plan 2.0 package 1). Only the chosen tab is in the Tab order; ArrowLeft, ArrowRight, Home and End
// move to another tab and choose it. `extra` is shown after the tabs in the same bar (outside the tab list). The panel
// holds `children`, the chosen tab's content.

export default function Tabs({ label, tabs, value, onChange, extra, children }) {
  const id = useId();
  const refs = useRef([]);
  const index = tabs.findIndex((t) => t.id === value);
  const onKeyDown = (event) => {
    let next = null;
    if (event.key === 'ArrowRight') next = (index + 1) % tabs.length;
    else if (event.key === 'ArrowLeft') next = (index - 1 + tabs.length) % tabs.length;
    else if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = tabs.length - 1;
    if (next === null) return;
    event.preventDefault();
    onChange(tabs[next].id);
    refs.current[next]?.focus();
  };
  return (
    <>
      <div className="tabs">
        <div role="tablist" aria-label={label} className="tab-list" onKeyDown={onKeyDown}>
          {tabs.map((t, i) => (
            <button
              key={t.id}
              type="button"
              role="tab"
              id={`${id}-tab-${t.id}`}
              aria-selected={t.id === value}
              aria-controls={`${id}-panel`}
              tabIndex={t.id === value ? 0 : -1}
              className={t.id === value ? 'on' : ''}
              ref={(el) => { refs.current[i] = el; }}
              onClick={() => onChange(t.id)}
            >
              {t.label}
            </button>
          ))}
        </div>
        {extra}
      </div>
      <div role="tabpanel" id={`${id}-panel`} aria-labelledby={`${id}-tab-${value}`}>
        {children}
      </div>
    </>
  );
}
