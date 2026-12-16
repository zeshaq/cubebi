import Icon from './icons.jsx';

// The empty state (pattern 5 of plan 2.0): says there is nothing yet and what to do next. `message` is the caller's
// sentence; `action` is an optional control (a Button) for that next step.

export default function EmptyState({ message, action }) {
  return (
    <div className="empty-state">
      <p className="empty">
        <span className="empty-icon"><Icon name="empty" size={20} /></span>
        {message}
      </p>
      {action && <div className="empty-action">{action}</div>}
    </div>
  );
}
