// Only standalone dashboard and Cube reads. Long Cube queries use POST even for reads.
function eligible(url, method) {
  if (method === 'GET' && /^\/api\/dashboards(?:\/[\w-]+)?$/.test(url)) return true;
  return (method === 'GET' || method === 'POST') && /^\/cubejs-api\/v1\/(?:load|cubesql)(?:\?|$)/.test(url);
}

// Cube reports an empty store as a query error until the first complete
// rollup is published. Leave other 400 responses readable by the caller.
async function coldCube(response) {
  if (response.status === 502) return true;
  if (response.status !== 400) return false;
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

// A group behind one proxy shares a traffic budget. Spread retries over the
// refill period, leaving longer or unspecified waits to the normal error UI.
export async function readWithBackoff(url, init, signal, stillCurrent, send, wait = pause) {
  let response = await send();
  if (!eligible(url, init.method)) return response;
  // A cold Cube process can be unreachable while its replacement starts.
  // Retry only Cube reads, never actions such as an alert check or delivery.
  if (url.startsWith('/cubejs-api/')) {
    for (const delay of [1000, 2000, 4000, 8000, 15000, 15000, 15000, 15000, 15000]) {
      if (!stillCurrent() || !(await coldCube(response))) break;
      await wait(delay, signal);
      signal?.throwIfAborted();
      if (!stillCurrent()) break;
      response = await send();
    }
  }
  if (response.status !== 429) return response;
  // At 20 reads per second, a synchronized group can exhaust several
  // seconds of refill. Spread the first wave widely to avoid a second rush.
  for (const spread of [5000, 3000]) {
    const seconds = response.headers.get('Retry-After');
    if (!/^[1-3]$/.test(seconds) || !stillCurrent()) break;
    await wait(Number(seconds) * 1000 + Math.floor(Math.random() * spread), signal);
    signal?.throwIfAborted();
    if (!stillCurrent()) break;
    response = await send();
    if (response.status !== 429) break;
  }
  return response;
}
