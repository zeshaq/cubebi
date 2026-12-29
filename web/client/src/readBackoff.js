// Only standalone dashboard and Cube reads. Long Cube queries use POST even for reads.
const modelPath = '/cubejs-api/v1/meta';

function eligible(url, method) {
  if (method === 'GET' && url === modelPath) return true;
  if (method === 'GET' && /^\/api\/dashboards(?:\/[\w-]+)?$/.test(url)) return true;
  return (method === 'GET' || method === 'POST') && /^\/cubejs-api\/v1\/(?:load|cubesql)(?:\?|$)/.test(url);
}

// Cube reports an empty store as a query error until the first complete
// rollup is published. Leave other 400 responses readable by the caller.
async function coldCube(url, response) {
  if (response.status === 502) return true;
  if (url === modelPath || response.status !== 400) return false;
  const body = await response.clone().json().catch(() => null);
  return typeof body?.error === 'string' && body.error.includes('No pre-aggregation partitions were built yet');
}

// A response replaced by a retry still holds its fetch stream. Finish small
// gateway replies without waiting on them in the read path. Stop reading a
// larger body. The caller still receives every terminal response untouched.
async function discardReply(response) {
  const reader = response.body?.getReader();
  if (!reader) return;
  const timeout = setTimeout(() => { void reader.cancel().catch(() => {}); }, 2000);
  try {
    let bytes = 0;
    while (bytes < 4096) {
      const { done, value } = await reader.read();
      if (done) return;
      bytes += value.byteLength;
    }
    await reader.cancel();
  } finally {
    clearTimeout(timeout);
    reader.releaseLock();
  }
}

function pause(ms, signal) {
  return new Promise((resolve, reject) => {
    signal?.throwIfAborted();
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', cancel);
      resolve();
    }, ms);
    function cancel() {
      clearTimeout(timer);
      reject(signal.reason);
    }
    signal?.addEventListener('abort', cancel, { once: true });
  });
}

// As with the existing retry window, keep only timing information in this tab.
let pacedUntil = -Infinity;

// Space successive list and detail navigations in this tab only when the
// last authorized response reported pressure. Measure from the request start
// so time spent loading or reading a page already counts toward the interval.
// Each navigation still performs a fresh read with the normal retry limits.
export function dashboardNavigation(wait = pause) {
  let next = 0;
  let latest = 0;
  return async (read, signal, current) => {
    const id = ++latest;
    const delay = next - performance.now();
    if (delay > 0) await wait(delay, signal);
    signal?.throwIfAborted();
    if (!current() || id !== latest) throw new DOMException('Dashboard navigation changed', 'AbortError');
    const started = performance.now();
    // After a substantial wait, reserve the next second for a possible
    // rate-limited list, detail or tile. Only the extra random delay changes.
    if (delay >= 1500) pacedUntil = started + 1000;
    const response = await read();
    if (current() && !signal?.aborted && id === latest) {
      next = response.ok && response.headers.get('X-CubeBI-Read-Pressure') === 'busy' ? started + 3400 : 0;
    }
    return response;
  };
}

const startupDelays = [1000, 2000, 4000, 8000, 15000, 15000, 15000, 15000, 15000];
// Spread retries from clients sharing the same proxy over its refill period.
const retrySpreads = [5000, 3000];
// Every eligible retry restarts the page's quiet period, including second retries.
let lastLimitAt = -Infinity;
let trafficWaits = 0;

export async function readWithBackoff(url, init, signal, stillCurrent, send, wait = pause) {
  let response = await send();
  if (!eligible(url, init.method)) return response;

  // A traffic limit can occur before or during Cube startup. Neither
  // response should reset the other retry budget.
  let startup = 0;
  let limited = 0;
  while (stillCurrent()) {
    let delay;
    const traffic = response.status === 429;
    if (traffic) {
      const seconds = response.headers.get('Retry-After');
      if (limited >= retrySpreads.length || !/^[1-3]$/.test(seconds)) break;
      const now = performance.now();
      const quiet = trafficWaits === 0 && now - lastLimitAt >= 2000;
      const quietSpread = now < pacedUntil ? 250 : 1500;
      const spread = limited === 0 && quiet ? quietSpread : retrySpreads[limited];
      lastLimitAt = now;
      limited++;
      delay = Number(seconds) * 1000 + Math.floor(Math.random() * spread);
      trafficWaits++;
    } else {
      if (!url.startsWith('/cubejs-api/') || startup >= startupDelays.length || !(await coldCube(url, response))) break;
      delay = startupDelays[startup++];
    }
    try {
      await wait(delay, signal);
      signal?.throwIfAborted();
    } catch (error) {
      void discardReply(response).catch(() => {});
      throw error;
    } finally {
      if (traffic) trafficWaits--;
    }
    if (!stillCurrent()) break;
    void discardReply(response).catch(() => {});
    response = await send();
  }
  return response;
}
