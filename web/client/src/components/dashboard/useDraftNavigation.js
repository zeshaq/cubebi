import { useLayoutEffect, useState } from 'react';
import { currentMe, sentToSignIn } from '../../api.js';

// The queue ref advances *synchronously* on blur. React's unsaved state may
// still describe the previous render when the link or Back takes effect.
export default function useDraftNavigation(guard, editing, queue, errors, unsaved) {
  const [blocked, setBlocked] = useState(false);
  useLayoutEffect(() => {
    if (!editing || !guard) return;
    const source = location.hash;
    const check = async () => {
      // Browser history can change the route without moving focus first.
      if (document.activeElement?.matches('[data-draft-field]')) document.activeElement.blur();
      const last = queue.current;
      await last;
      const saved = last === queue.current && !Object.values(errors.current).some(e => !e.reloadOnly)
        && !document.querySelector('[data-draft-dirty]');
      if (!saved) setBlocked(true);
      return saved;
    };
    guard.current = { source, check, entry: window.navigation?.currentEntry?.key };
    return () => { guard.current = null; };
  }, [guard, editing, queue, errors]);

  useLayoutEffect(() => {
    if (!editing || !unsaved) setBlocked(false);
  }, [editing, unsaved]);
  useUnloadWarning(editing && unsaved);
  return blocked && unsaved;
}

// Register only while there is something to lose. A clean editor should
// navigate without a browser unload round trip, including in background tabs.
export function useUnloadWarning(dirty) {
  useLayoutEffect(() => {
    if (!dirty) return;
    const warn = event => {
      if (!currentMe() || sentToSignIn()) return;
      event.preventDefault();
      event.returnValue = true;
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);
}
