import { useEffect, useId, useRef } from 'react';
import useNarrow from './useNarrow.js';
import IconButton from './IconButton.jsx';

// The page beside the panel keeps working. Share opts into a native modal when it covers
// the entire screen. When it opens it takes focus (its close button). Escape
// inside it, or its close button, calls onClose, and when it closes focus returns to the control that opened it, unless the
// person is at another control by then (a menu beside it, whose item closed it): there it stays.
//
// `focusKey` names what the panel is showing (the dashboard: the tile whose settings it holds). When it changes while the
// panel is open, the panel has been opened again for something else: focus moves into it (its close button) once more,
// and the control focused at that moment (the other tile's Settings button) becomes the one focus returns to.

const strings = {
  close: 'Close panel',
};

export default function SidePanel({ open, title, onClose, children, footer, focusKey, modalOnPhone = false }) {
  const narrow = useNarrow();
  const modal = modalOnPhone && narrow;
  const Panel = modal ? 'dialog' : 'aside';
  const panel = useRef(null);
  const closeButton = useRef(null);
  const opener = useRef(null);
  const id = useId();

  // Let a previous panel restore its opener before capturing focus for the next one.
  useEffect(() => {
    if (!open) return undefined;
    opener.current = document.activeElement;
    return () => {
      const back = opener.current;
      opener.current = null;
      // The panel is out of the page by now, so a focus that was inside it is on the body.
      const now = document.activeElement;
      if (now && now !== document.body) return;
      if (back && back.isConnected) back.focus();
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const node = panel.current;
    if (modal) node.showModal();
    closeButton.current?.focus();
    return () => { if (modal) node.close(); };
  }, [open, modal]);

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
    // Changing a drill step unmounts its button. Do not replace the opener with the document body.
    if (now && now !== document.body && !panel.current?.contains(now)) opener.current = now;
    closeButton.current?.focus();
  }, [open, focusKey]);

  if (!open) return null;
  const onKeyDown = (event) => {
    // A confirmation rendered through a portal owns its own keys.
    if (!event.currentTarget.contains(event.target)) return;
    if (modal && event.key === 'Tab') {
      const items = [...event.currentTarget.querySelectorAll('button:enabled, input:enabled, select:enabled, textarea:enabled, a[href]')]
        .filter(el => el.tabIndex >= 0 && el.getClientRects().length && !el.matches('input[type=radio]:not(:checked)'));
      const first = items[0], last = items.at(-1);
      if (event.target === (event.shiftKey ? first : last)) {
        event.preventDefault();
        (event.shiftKey ? last : first).focus();
      }
    }
    if (event.key === 'Escape') {
      if (modal) event.preventDefault();
      event.stopPropagation();
      onClose();
    }
  };
  return (
    <Panel className="side-panel" role="dialog" aria-modal={modal}
      aria-labelledby={`${id}-title`} ref={panel} onKeyDown={onKeyDown}
      onCancel={modal ? event => {
        if (event.target !== event.currentTarget) return;
        event.preventDefault();
        onClose();
      } : undefined}>
      <div className="side-panel-head">
        <h2 id={`${id}-title`}>{title}</h2>
        <IconButton icon="close" label={strings.close} onClick={onClose} ref={closeButton} />
      </div>
      <div className="side-panel-body">{children}</div>
      {footer && <div className="side-panel-foot">{footer}</div>}
    </Panel>
  );
}
