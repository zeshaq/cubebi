import { useEffect } from 'react';
import IconButton from './IconButton.jsx';

// A short note that an action finished (plan 2.0 package 1). It is announced politely (role="status"), it leaves by
// itself after `duration` milliseconds (every wait has a limit) and it can be dismissed at once. A failure is never
// only a toast: the place that failed shows an ErrorState as well.

const strings = {
  dismiss: 'Dismiss',
};

export default function Toast({ message, tone = 'info', duration = 6000, onDismiss }) {
  useEffect(() => {
    if (!message) return undefined;
    const timer = setTimeout(() => onDismiss?.(), duration);
    return () => clearTimeout(timer);
  }, [message, duration, onDismiss]);
  return (
    <div className="toast-region" role="status" aria-live="polite">
      {message && (
        <div className={`toast toast-${tone}`}>
          <span>{message}</span>
          <IconButton icon="close" variant="link" label={strings.dismiss} onClick={() => onDismiss?.()} />
        </div>
      )}
    </div>
  );
}
