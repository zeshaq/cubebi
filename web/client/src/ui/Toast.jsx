import { useEffect, useRef } from 'react';
import IconButton from './IconButton.jsx';

// A short note that an action finished (plan 2.0 package 1). It is announced politely (role="status"), it leaves by
// itself after `duration` milliseconds (every wait has a limit) and it can be dismissed at once. A failure is never
// only a toast: the place that failed shows an ErrorState as well.
//
// `id` tells two toasts with the same text apart (the dashboard counts its toasts): a new id is a new toast, announced
// again (its node is new in the live region) and given its full time again, so a second "Moved" in a row is not lost.

const strings = {
  dismiss: 'Dismiss',
};

export default function Toast({ message, id, tone = 'info', duration = 6000, onDismiss }) {
  // The latest onDismiss, read when the timer ends: an inline handler is a new function on every render of the parent,
  // and as a dependency of the effect it would start the timer again each time, so the toast might never leave.
  const dismiss = useRef(onDismiss);
  dismiss.current = onDismiss;
  useEffect(() => {
    if (!message) return undefined;
    const timer = setTimeout(() => dismiss.current?.(), duration);
    return () => clearTimeout(timer);
  }, [message, id, duration]);
  return (
    <div className="toast-region" role="status" aria-live="polite">
      {message && (
        <div key={id} className={`toast toast-${tone}`}>
          <span>{message}</span>
          <IconButton icon="close" variant="link" label={strings.dismiss} onClick={() => onDismiss?.()} />
        </div>
      )}
    </div>
  );
}
