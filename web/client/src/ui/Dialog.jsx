import { useEffect, useId, useLayoutEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import Button from './Button.jsx';

// A confirmation (pattern 3 of plan 2.0: settings go in a side panel; a dialog asks "are you sure?"), with one exception:
// Explore's save dialog, which asks for the new report's name in one field (plan 2.0 package 4, D-2.0-d). It is the
// browser's own modal <dialog>, so focus stays inside it while it is open. It opens with focus on Cancel, the safe answer,
// unless the caller names a first-focus target (`initialFocus`, a ref: the save dialog's name field), which is then
// focused and, when it is a text field, its text selected, so that typing replaces it. `describedBy` names the element
// that describes the dialog (default: its body; the save dialog names its sentence, so that the field is not read as the
// description). Escape and Cancel call onCancel (not while busy); and when it closes focus returns to the control that was
// focused when it opened. The parent's `open` is the one source of whether it is open: a close the
// parent did not ask for (the browser may close a dialog on a second Escape, whatever the cancel handler says) opens
// it again at once and, unless busy, tells the parent as Cancel does. While busy it therefore stays open, so the
// outcome of the confirmed action (its error above all) is shown where the person is looking. A parent whose action
// can wait without an end must not leave it busy for that wait, but give the dialog a way out (UserMenu: "Try again"
// and Cancel while the sign-out waits for the sign-in service). `cancelable` keeps Cancel and Escape working while busy,
// for an action that has not been sent yet and can still be dropped (the dashboard's delete waiting for the saves before
// it): the confirm button stays busy, and the parent's onCancel decides.
//
// onCancel may be called twice for one close: when Escape's cancel event cannot be cancelled (the browser closes the
// dialog anyway, for example on a second Escape without a user gesture between), the cancel event calls it, and the
// observer below, seeing the close the parent did not ask for, calls it again if the parent has not yet set `open` to
// false. A parent's onCancel must therefore be safe to call twice (UserMenu's is: it closes, or drops a waiting request,
// and a second call finds nothing left to do).
//
// The element is rendered into document.body (a portal), not where the parent stands: a modal dialog inside a hidden
// ancestor (the narrow screen's closed navigation overlay holds the account menu) would be modal and invisible at once.
// React events still bubble to the parent's tree, so a keyboard handler above it must leave keys inside a dialog alone,
// and a document handler every key while the dialog is open, since focus may be on no element (after a click on its
// text, or while its buttons are disabled): Shell does both.

const strings = {
  confirm: 'Confirm',
  cancel: 'Cancel',
};

export default function Dialog({
  open, title, children, confirmLabel = strings.confirm, busyLabel, cancelLabel = strings.cancel,
  danger = false, busy = false, cancelable = false, error = '', onConfirm, onCancel, initialFocus, describedBy,
}) {
  const dialog = useRef(null);
  const cancel = useRef(null);
  const opener = useRef(null);
  const id = useId();
  // What this component last asked of the element (open or closed), and whether Cancel is locked (busy, not cancelable)
  // and onCancel as last committed, for the observer.
  const wanted = useRef(false);
  const locked = busy && !cancelable;
  const latest = useRef({ locked, onCancel });
  useLayoutEffect(() => {
    latest.current = { locked, onCancel };
  });

  useEffect(() => {
    const d = dialog.current;
    if (!d) return;
    if (open && !d.open) {
      opener.current = document.activeElement;
      wanted.current = true;
      d.showModal();
      const first = initialFocus?.current;
      if (first && first.isConnected) {
        first.focus();
        if (typeof first.select === 'function') first.select();
      } else {
        cancel.current?.focus();
      }
    } else if (!open && d.open) {
      wanted.current = false;
      d.close();
      const back = opener.current;
      opener.current = null;
      if (back && back.isConnected) back.focus();
    } else {
      wanted.current = open;
    }
  }, [open]);

  // A close the parent did not ask for, seen by a MutationObserver on the `open` attribute. It runs at the end of the
  // task that closed the dialog, so `busy` is read as committed when it closed: a failure of the confirmed action
  // that lands between the close and the browser's later close event can no longer pass for a cancel and clear its
  // own error. The dialog opens again (the browser's own focusing steps choose where focus goes); then, unless busy,
  // the parent is told, as Cancel does, and its state decides.
  useEffect(() => {
    const d = dialog.current;
    if (!d) return undefined;
    const observer = new MutationObserver(() => {
      if (d.open || !wanted.current || !d.isConnected) return;
      d.showModal();
      if (!latest.current.locked) latest.current.onCancel?.();
    });
    observer.observe(d, { attributes: true, attributeFilter: ['open'] });
    return () => observer.disconnect();
  }, []);

  // Escape: the browser's cancel event. Kept from closing the dialog itself, so that the parent's state stays the one
  // source of whether it is open.
  const onCancelEvent = (event) => {
    event.preventDefault();
    if (!locked) onCancel?.();
  };
  return createPortal(
    <dialog ref={dialog} className="dialog" aria-labelledby={`${id}-title`} aria-describedby={describedBy || `${id}-body`} onCancel={onCancelEvent}>
      <h2 id={`${id}-title`}>{title}</h2>
      <div id={`${id}-body`} className="dialog-body">{children}</div>
      {error && <p className="error small" role="alert">{error}</p>}
      <div className="dialog-actions">
        <Button ref={cancel} disabled={locked} onClick={() => onCancel?.()}>{cancelLabel}</Button>
        <Button variant={danger ? 'danger' : 'primary'} disabled={busy} onClick={() => onConfirm?.()}>
          {busy && busyLabel ? busyLabel : confirmLabel}
        </Button>
      </div>
    </dialog>,
    document.body,
  );
}
