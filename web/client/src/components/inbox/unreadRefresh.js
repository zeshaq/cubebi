// The list and its dashboard can be opened in rapid succession. While someone
// moves between them, schedule one final count at a fixed deadline. A stream
// of navigation events cannot push that deadline back.
export function unreadRefresh(refresh) {
  let last = -Infinity;
  let timer;
  function cancel() {
    clearTimeout(timer);
    timer = undefined;
  }
  function now() {
    cancel();
    last = performance.now();
    refresh();
  }
  function navigate(hash) {
    if (!/^#\/dashboards(?:[/?]|$)/.test(hash)) return now();
    const left = last + 10000 - performance.now();
    if (left <= 0) now();
    else timer ??= setTimeout(now, left);
  }
  return { now, navigate, cancel };
}
