import { useEffect, useId, useRef } from 'react';
import IconButton from './IconButton.jsx';

// The panel for settings while the page stays in view (pattern 3 of plan 2.0: editing opens a side panel, never a
// modal). It is not modal: the page beside it keeps working. When it opens it takes focus (its close button); Escape
// inside it, or its close button, calls onClose, and when it closes focus returns to the control that opened it.
//
// `focusKey` names what the panel is showing (the dashboard: the tile whose settings it holds). When it changes while the
// panel is open, the panel has been opened again for something else: focus moves into it (its close button) once more,
// and the control focused at that moment (the other tile's Settings button) becomes the one focus returns to.

const strings = {
  close: 'Close panel',
};

export default function SidePanel({ open, title, onClose, children, footer, focusKey }) {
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

  // Opened again for something else (focusKey changed while open): the opener is the control focused now.
  const shownKey = useRef(focusKey);
  useEffect(() => {
    if (!open) {
      shownKey.current = focusKey;
      return;
    }
    if (shownKey.current === focusKey) return;
    shownKey.current = focusKey;
    const now = document.activeElement;
    if (now && !panel.current?.contains(now)) opener.current = now;
    closeButton.current?.focus();
  }, [open, focusKey]);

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
