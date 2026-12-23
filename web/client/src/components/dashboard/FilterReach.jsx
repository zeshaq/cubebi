import { useState, useId } from 'react';

export default function FilterReach({ warnings }) {
  const listId = useId();
  const [expanded, setExpanded] = useState(false);
  const items = Array.isArray(warnings)
    ? warnings.filter(warning => warning && typeof warning.label === 'string' && warning.label.trim())
    : [];
  if (items.length === 0) return null;
  const count = items.length;
  return (
    <div className="filter-reach" style={{ fontSize: '0.8125rem', lineHeight: 1.4 }}>
      <button
        type="button"
        aria-expanded={expanded}
        aria-controls={listId}
        onClick={() => setExpanded(current => !current)}
        style={{ padding: '0.125rem 0.25rem', cursor: 'pointer' }}
      >
        {expanded ? '▾' : '▸'} {count} control{count === 1 ? '' : 's'} not applied to this tile
      </button>
      {expanded && (
        <ul id={listId} aria-label="Controls not applied to this tile" style={{ margin: '0.25rem 0 0.25rem 1rem', padding: 0 }}>
          {items.map((warning, index) => (
            <li key={`${warning.label}:${warning.reason ?? ''}:${index}`}>
              <strong>{warning.label}</strong>
              {typeof warning.reason === 'string' && warning.reason.trim() ? <> — {warning.reason}</> : null}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
