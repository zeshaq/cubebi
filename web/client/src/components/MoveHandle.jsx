const ARROWS = {
  ArrowLeft: [-1, 0],
  ArrowRight: [1, 0],
  ArrowUp: [0, -1],
  ArrowDown: [0, 1],
};

export default function MoveHandle({ mode = 'move', name, active = false, onStart, onStep, onEnd }) {
  const sizing = mode === 'size';
  const action = sizing ? 'Resize' : 'Move';
  const verb = sizing ? 'resize' : 'move';
  const ariaLabel = name ? `${action}: ${name}` : action;
  const title = `Arrow keys to ${verb}, Enter to apply, Escape to cancel`;

  const handlePointerDown = (event) => {
    if (event.isPrimary === false) return;
    if (event.button !== undefined && event.button !== 0) return;
    onStart?.(event);
  };

  const handleKeyDown = (event) => {
    const step = ARROWS[event.key];
    const toggle = event.key === 'Enter' || event.key === ' ';
    if (!step && !toggle && !(active && event.key === 'Escape')) return;
    event.preventDefault();
    event.stopPropagation();
    if (toggle && event.repeat) return;
    if (event.key === 'Escape') return onEnd(false);
    if (!active) onStart(null);
    if (step) onStep(...step);
    else if (active) onEnd(true);
  };

  return (
    <button
      type="button"
      className={sizing ? 'size-handle' : 'move-handle'}
      aria-label={ariaLabel}
      aria-pressed={Boolean(active)}
      title={title}
      style={{ touchAction: 'none' }}
      onPointerDown={handlePointerDown}
      onKeyDown={handleKeyDown}
      onBlur={() => onEnd(false)}
    >
      {sizing ? (
        <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
          <path d="M10 2.5h3.5v3.5" />
          <path d="M13.5 2.5 9 7" />
          <path d="M6 13.5H2.5V10" />
          <path d="M2.5 13.5 7 9" />
        </svg>
      ) : (
        <svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true" focusable="false">
          <circle cx="5.5" cy="4" r="1.4" />
          <circle cx="10.5" cy="4" r="1.4" />
          <circle cx="5.5" cy="8" r="1.4" />
          <circle cx="10.5" cy="8" r="1.4" />
          <circle cx="5.5" cy="12" r="1.4" />
          <circle cx="10.5" cy="12" r="1.4" />
        </svg>
      )}
    </button>
  );
}
