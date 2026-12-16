import { useEffect, useId, useRef } from 'react';
import Button from './Button.jsx';

// A confirmation, and nothing else (pattern 3 of plan 2.0: settings go in a side panel; a dialog only asks "are you
// sure?"). It is the browser's own modal <dialog>, so focus stays inside it while it is open. It opens with focus on
// Cancel, the safe answer; Escape and Cancel call onCancel (not while busy); and when it closes focus returns to the
// control that was focused when it opened.

const strings = {
  confirm: 'Confirm',
  cancel: 'Cancel',
};

export default function Dialog({
  open, title, children, confirmLabel = strings.confirm, busyLabel, cancelLabel = strings.cancel,
  danger = false, busy = false, error = '', onConfirm, onCancel,
}) {
  const dialog = useRef(null);
  const cancel = useRef(null);
  const opener = useRef(null);
  const id = useId();

  useEffect(() => {
    const d = dialog.current;
    if (!d) return;
    if (open && !d.open) {
      opener.current = document.activeElement;
      d.showModal();
      cancel.current?.focus();
    } else if (!open && d.open) {
      d.close();
      const back = opener.current;
      opener.current = null;
      if (back && back.isConnected) back.focus();
    }
  }, [open]);

  // Escape: the browser's cancel event. Kept from closing the dialog itself, so that the parent's state stays the one
  // source of whether it is open.
  const onCancelEvent = (event) => {
    event.preventDefault();
    if (!busy) onCancel?.();
  };
  // A close the parent did not ask for (the browser may close a dialog on a second Escape): tell the parent.
  const onClose = () => {
    if (open) onCancel?.();
  };

  return (
    <dialog ref={dialog} className="dialog" aria-labelledby={`${id}-title`} aria-describedby={`${id}-body`} onCancel={onCancelEvent} onClose={onClose}>
      <h2 id={`${id}-title`}>{title}</h2>
      <div id={`${id}-body`} className="dialog-body">{children}</div>
      {error && <p className="error small" role="alert">{error}</p>}
      <div className="dialog-actions">
        <Button ref={cancel} disabled={busy} onClick={() => onCancel?.()}>{cancelLabel}</Button>
        <Button variant={danger ? 'danger' : 'primary'} disabled={busy} onClick={() => onConfirm?.()}>
          {busy && busyLabel ? busyLabel : confirmLabel}
        </Button>
      </div>
    </dialog>
  );
}
