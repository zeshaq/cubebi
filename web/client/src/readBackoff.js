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
    if (response.status === 429) {
      const seconds = response.headers.get('Retry-After');
      if (limited >= retrySpreads.length || !/^[1-3]$/.test(seconds)) break;
      const now = performance.now();
      const quiet = trafficWaits === 0 && now - lastLimitAt >= 2000;
      const spread = limited === 0 && quiet ? 1500 : retrySpreads[limited];
      lastLimitAt = now;
      limited++;
      const delay = Number(seconds) * 1000 + Math.floor(Math.random() * spread);
      trafficWaits++;
      try {
        await wait(delay, signal);
      } finally {
        trafficWaits--;
      }
    } else {
      if (!url.startsWith('/cubejs-api/') || startup >= startupDelays.length || !(await coldCube(url, response))) break;
      await wait(startupDelays[startup++], signal);
    }
    signal?.throwIfAborted();
    if (!stillCurrent()) break;
    response = await send();
  }
  return response;
}
