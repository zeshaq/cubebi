// A page shares one download, even across route changes and React strict-mode remounts.
// Loading starts with the first mounted chart, never while importing the chart registry.
export function chartLibrary(load, clock = globalThis) {
  const listeners = new Set();
  let state = { status: 'loading' };
  let request;
  function update(next) {
    state = next;
    listeners.forEach((notify) => notify());
  }
  return {
    snapshot: () => state,
    subscribe(notify) {
      listeners.add(notify);
      if (!request) {
        const timer = clock.setTimeout(() => update({ status: 'slow' }), 30_000);
        request = Promise.resolve().then(load).then(
          (echarts) => update({ status: 'ready', echarts }),
          () => update({ status: 'failed' }),
        ).finally(() => clock.clearTimeout(timer));
      }
      return () => listeners.delete(notify);
    },
  };
}
