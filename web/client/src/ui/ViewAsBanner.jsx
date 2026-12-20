import { useLayoutEffect, useRef, useState } from 'react';
import { loadAgain, stopViewAs } from '../api.js';
import Button from './Button.jsx';
import Dialog from './Dialog.jsx';
import Icon from './icons.jsx';
import Tooltip from './Tooltip.jsx';

// What an active "view as" context shows on every page of the shell (plan 1.4 package 9, ADR 0036): the banner with its
// stop, above the session-service banner; the sign of the context in the shell (below); and the notice of a page that is held
// back (App.jsx, useSessionInStep).
//
// The banner scrolls away with the page, the shell does not. So the shell always shows one sign with the same sentence, in
// the form it has room for (placed by Shell.jsx): the line under the head of the open rail (ContextLine), an icon in the
// collapsed rail (ContextIcon), one cut line in the narrow screen's bar (ContextBarLine).
//
// The banner is where the sentence is read out. The rail's line only repeats it (`repeats`), so it is hidden from assistive
// technology, except while it scrolls and so takes a Tab stop. The icon and the cut line do not show the whole sentence, so
// each is one image named by it; the icon's tooltip is not a description of it as well. None is a live region. So the
// sentence is met at most twice on a page, and never announced by a sign.
//
// The banner's `text` is the sentence of the latest answer of GET /api/me (contextSentence, from `viewAs` alone), also while
// the page itself still shows an older one. It cannot be dismissed, and it is a display only: the server decides every
// request. Its stop asks first only when the page holds unsaved changes the client knows of, then sends the DELETE and loads
// the page again; so does a 409, which means the context had ended already. Any other refusal is shown as the server wrote
// it, and the banner stays.

const strings = {
  region: 'Viewing as',
  names: 'The context you view as',
  stop: 'Stop viewing as',
  stopping: 'Stopping…',
  failed: 'The context could not be stopped',
  confirmTitle: 'Stop viewing as',
  confirmText: 'This page loads again when you stop. The changes on it that are not saved are lost.',
  cancel: 'Cancel',
  changed: 'Your view has changed. What this page shows may be from before.',
  changedUnsaved: 'It holds changes that are not saved; they are lost when it loads again.',
  loadAgain: 'Load again',
};

/**
 * The sentence of a context, at most a few lines high (styles.css) and then scrolling. It takes a Tab stop only while it
 * scrolls, so that every name can be reached by keyboard.
 */
export function ContextLine({ text, className = '', repeats = false }) {
  const box = useRef(null);
  const [scrolls, setScrolls] = useState(false);
  useLayoutEffect(() => {
    const el = box.current;
    const look = () => setScrolls(el.scrollHeight > el.clientHeight);
    look();
    const size = new ResizeObserver(look);
    size.observe(el);
    return () => size.disconnect();
  }, [text]);
  return (
    <div
      ref={box}
      className={['context-line', className].filter(Boolean).join(' ')}
      {...(scrolls ? { tabIndex: 0, role: 'group', 'aria-label': strings.names } : { 'aria-hidden': repeats || undefined })}
    >
      {text}
    </div>
  );
}

/** The sign in the collapsed rail. It takes a Tab stop, so that its tooltip can be reached by keyboard. */
export function ContextIcon({ text }) {
  return (
    <Tooltip text={text} placement="beside" describes={false}>
      <span className="rail-sign" role="img" aria-label={text} tabIndex={0}><Icon name="viewAs" /></span>
    </Tooltip>
  );
}

/** The sign in the narrow screen's bar: one line, cut with an ellipsis where the room ends. */
export function ContextBarLine({ text }) {
  return <span className="bar-context" role="img" aria-label={text}>{text}</span>;
}

export default function ViewAsBanner({ text, csrf, unsaved }) {
  const [asks, setAsks] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const sending = useRef(false);
  const stop = async () => {
    if (sending.current) return;
    sending.current = true;
    setBusy(true);
    setError('');
    try {
      await stopViewAs({ csrf });
      loadAgain();
    } catch (e) {
      if (e.status === 409) {
        loadAgain();
        return;
      }
      sending.current = false;
      setBusy(false);
      setError(`${strings.failed}: ${e.message}`);
    }
  };
  return (
    <section className="view-as-banner" aria-label={strings.region}>
      <ContextLine text={text} />
      <div className="view-as-stop">
        <Button aria-disabled={busy || undefined} onClick={() => { if (unsaved) setAsks(true); else stop(); }}>
          {busy ? strings.stopping : strings.stop}
        </Button>
        {error && <span className="error small" role="alert">{error}</span>}
      </div>
      {/* The dialog closes before the request is sent, so that a wait for the sign-in service leaves its banner in reach. */}
      <Dialog
        open={asks}
        title={strings.confirmTitle}
        danger
        confirmLabel={strings.stop}
        cancelLabel={strings.cancel}
        onConfirm={() => { setAsks(false); stop(); }}
        onCancel={() => setAsks(false)}
      >
        <p>{strings.confirmText}</p>
      </Dialog>
    </section>
  );
}

/** The notice of a page that is not loaded again by itself yet. Its region is always there, so that its text is announced. */
export function ViewChangedNotice({ shown, unsaved, onLoadAgain }) {
  return (
    <div role="status" className={shown ? 'view-changed-notice' : undefined}>
      {shown && (
        <>
          <span>{strings.changed}{unsaved ? ` ${strings.changedUnsaved}` : ''}</span>
          <Button onClick={onLoadAgain}>{strings.loadAgain}</Button>
        </>
      )}
    </div>
  );
}
