// Runs one eval truth through /cubejs-api/v1/load as a signed-in session ({ jar, csrf } from tests/api), keeping
// Cube's row keys whole (grade.mjs looks rows up by the full member name), and returns { rows }.
import { randomUUID } from 'node:crypto';
import { BASE, TIMEOUT_MS } from '../../api/lib.mjs';

const DEADLINE_MS = 60_000; // as cubeViaProxy: "Continue wait" may outlast one request, not a minute
const PAUSE_MS = 1_000;

export async function loadTruth(session, query) {
  if (!session || typeof session.jar?.header !== 'function') throw new Error('loadTruth needs a session with a jar');
  if (!query || typeof query !== 'object' || Array.isArray(query)) throw new Error('loadTruth needs a query object');
  const path = `/cubejs-api/v1/load?query=${encodeURIComponent(JSON.stringify(query))}`;
  const headers = {
    origin: new URL(BASE).origin,
    cookie: session.jar.header(new URL(BASE + path).pathname),
    'x-request-id': `eval-truth-${randomUUID().slice(0, 8)}`,
  };
  const deadline = Date.now() + DEADLINE_MS;
  for (;;) {
    const left = deadline - Date.now();
    if (left <= 0) throw new Error('Cube still answered "Continue wait" when the deadline stopped');
    const res = await fetch(BASE + path, { headers, redirect: 'error', signal: AbortSignal.timeout(Math.min(TIMEOUT_MS, left)) });
    let body;
    try { body = await res.json(); } catch { throw new Error(`load answered HTTP ${res.status} with no JSON`); }
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw new Error(`load answered HTTP ${res.status} with an unexpected shape`);
    if (body.error === 'Continue wait') {
      if (deadline - Date.now() <= 0) throw new Error('Cube still answered "Continue wait" when the deadline stopped');
      await new Promise((resolve) => setTimeout(resolve, Math.min(PAUSE_MS, deadline - Date.now())));
      continue;
    }
    if (body.error !== undefined) throw new Error(`load failed (HTTP ${res.status})`);
    if (!res.ok) throw new Error(`load answered HTTP ${res.status} with no error`);
    if (!Array.isArray(body.data) || body.data.some((row) => !row || typeof row !== 'object' || Array.isArray(row))) {
      throw new Error('load answered with no list of row objects');
    }
    return { rows: body.data };
  }
}
