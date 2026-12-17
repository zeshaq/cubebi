import { useEffect, useId, useRef } from 'react';
import IconButton from './IconButton.jsx';

// The panel for settings while the page stays in view (pattern 3 of plan 2.0: editing opens a side panel, never a
// modal). It is not modal: the page beside it keeps working. When it opens it takes focus (its close button); Escape
// inside it, or its close button, calls onClose, and when it closes focus returns to the control that opened it.

const strings = {
  close: 'Close panel',
};

export default function SidePanel({ open, title, onClose, children, footer }) {
  const panel = useRef(null);
  const closeButton = useRef(null);
  const opener = useRef(null);
  const id = useId();

  useEffect(() => {
    if (!open) return undefined;
    opener.current = document.activeElement;
    closeButton.current?.focus();
    return () => {
      const back = opener.current;
      opener.current = null;
      if (back && back.isConnected) back.focus();
    };
  }, [open]);

  if (!open) return null;
  const onKeyDown = (event) => {
    if (event.key === 'Escape') {
      event.stopPropagation();
      onClose();
    }
  };
  return (
    <aside className="side-panel" role="dialog" aria-modal="false" aria-labelledby={`${id}-title`} ref={panel} onKeyDown={onKeyDown}>
      <div className="side-panel-head">
        <h2 id={`${id}-title`}>{title}</h2>
        <IconButton icon="close" label={strings.close} onClick={onClose} ref={closeButton} />
      </div>
      <div className="side-panel-body">{children}</div>
      {footer && <div className="side-panel-foot">{footer}</div>}
    </aside>
  );
}
