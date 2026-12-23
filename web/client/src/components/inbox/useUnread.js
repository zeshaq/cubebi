import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../../api.js';

// The unread count of the signed-in person's inbox (GET /api/inbox/unread; plan 4.4 package 4a, D-4.6-b). Asked when the
// address changes and when the window gets focus, and again when the inbox itself says its items changed (the window
// "cubebi-inbox" event, which the inbox page raises after marking items as read). One request at a time: a refresh
// asked while one runs makes one more when it ends, and no more. Under "view as" the answer is empty with
// viewAs: true, so the count shown is then the admin's, not the context's, and the caller hides it.
export function useUnread() {
  const [state, setState] = useState({ count: 0, viewAs: false });
  const asking = useRef(null); // { again } while a request runs
  const live = useRef(true);
  useEffect(() => { live.current = true; return () => { live.current = false; }; }, []);

  const refresh = useCallback(async () => {
    if (asking.current) {
      asking.current.again = true;
      return;
    }
    const run = { again: false };
    asking.current = run;
    try {
      const answer = await api.get('/api/inbox/unread');
      if (live.current) {
        setState({
          count: Number.isFinite(answer?.count) && answer.count > 0 ? Math.floor(answer.count) : 0,
          viewAs: answer?.viewAs === true,
        });
      }
    } catch {
      // A failed count keeps the last one shown; the next occasion asks again.
    } finally {
      asking.current = null;
      if (run.again && live.current) refresh();
    }
  }, []);

  useEffect(() => {
    refresh();
    const onVisible = () => { if (document.visibilityState === 'visible') refresh(); };
    window.addEventListener('hashchange', refresh);
    window.addEventListener('focus', refresh);
    window.addEventListener('cubebi-inbox', refresh);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.removeEventListener('hashchange', refresh);
      window.removeEventListener('focus', refresh);
      window.removeEventListener('cubebi-inbox', refresh);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [refresh]);

  return { ...state, refresh };
}
