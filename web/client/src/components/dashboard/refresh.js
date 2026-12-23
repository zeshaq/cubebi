export const refreshOptions = [
  [60, '1 minute'], [300, '5 minutes'], [900, '15 minutes'], [1800, '30 minutes'], [3600, '1 hour'],
];

// One clock per dashboard. Resume with a single read if a deadline passed in the background.
// Never overlap reads. Abort the current read when editing, navigating or hiding the tab.
export function scheduleRefresh(seconds, read, page = document, clock = window) {
  if (!refreshOptions.some(([s]) => seconds === s)) return undefined;
  const interval = seconds * 1000;
  let due = clock.Date.now() + interval;
  let timer;
  let active;
  function schedule() {
    if (!page.hidden) timer = clock.setTimeout(tick, Math.max(0, due - clock.Date.now()));
  }
  async function tick() {
    if (page.hidden) return;
    const controller = new AbortController();
    active = controller;
    try {
      await read(controller.signal);
    } finally {
      if (!controller.signal.aborted) {
        active = null;
        due = clock.Date.now() + interval;
        schedule();
      }
    }
  }
  function cancel() {
    clock.clearTimeout(timer);
    active?.abort();
  }
  function visibility() {
    cancel();
    schedule();
  }
  page.addEventListener('visibilitychange', visibility);
  schedule();
  return () => {
    page.removeEventListener('visibilitychange', visibility);
    cancel();
  };
}
