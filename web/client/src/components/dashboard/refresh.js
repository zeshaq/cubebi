export const refreshOptions = [
  [60, '1 minute'], [300, '5 minutes'], [900, '15 minutes'], [1800, '30 minutes'], [3600, '1 hour'],
];

// One clock per dashboard. Resume with a single read if a deadline passed in the background.
// Never overlap reads. Abort the current read when editing, navigating or hiding the tab.
export function scheduleRefresh(seconds, read, page = document, clock = window, random = Math.random) {
  if (!refreshOptions.some(([s]) => seconds === s)) return undefined;
  const interval = seconds * 1000;
  // Spread starts and overdue resumes across five seconds without adding drift to later reads.
  const jitter = Math.floor(random() * 5001);
  let due = clock.Date.now() + interval + jitter;
  let timer;
  let active;
  let stopped = false;
  function schedule() {
    if (stopped || page.hidden || active) return;
    timer = clock.setTimeout(tick, Math.max(0, due - clock.Date.now()));
  }
  async function tick() {
    if (page.hidden) return;
    const controller = new AbortController();
    active = controller;
    try {
      await read(controller.signal);
    } finally {
      active = null;
      if (!controller.signal.aborted) due = clock.Date.now() + interval;
      schedule();
    }
  }
  function cancel() {
    clock.clearTimeout(timer);
    active?.abort();
  }
  function visibility() {
    cancel();
    const now = clock.Date.now();
    if (!page.hidden && due <= now) due = now + jitter;
    schedule();
  }
  page.addEventListener('visibilitychange', visibility);
  schedule();
  return () => {
    stopped = true;
    page.removeEventListener('visibilitychange', visibility);
    cancel();
  };
}
