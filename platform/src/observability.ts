import { randomUUID } from 'node:crypto';
import type { RequestHandler, Response } from 'express';

// Never trust a request header for correlation. A fresh id prevents two callers
// from merging their records in Cube. Caddy forwards the response header.
const ids = new WeakMap<Response, string>();
export function requestId(res: Response) {
  return ids.get(res);
}
export const observeRequest: RequestHandler = (req, res, next) => {
  const id = randomUUID();
  const start = performance.now();
  const area = req.path.startsWith('/cubejs-api/') ? 'cube' : req.path.startsWith('/api/') ? 'api' : 'other';
  ids.set(res, id);
  res.setHeader('X-CubeBI-Request-Id', id);
  res.once('close', () => {
    console.log(
      JSON.stringify({
        service: 'platform',
        event: 'request',
        requestId: id,
        area,
        status: res.writableFinished ? res.statusCode : 'aborted',
        durationMs: Math.round(performance.now() - start),
      }),
    );
  });
  next();
};

const attempts = { attempts_ok_total: 0, attempts_failed_total: 0, attempts_in_flight: 0 };
export function workerMetrics() {
  return { ...attempts };
}
export async function observeAttempt(id: string, execute: () => Promise<void>) {
  if (process.env.CUBEBI_OBSERVABILITY !== 'true') return execute();
  const start = performance.now();
  attempts.attempts_in_flight++;
  let outcome = 'failed';
  try {
    await execute();
    outcome = 'ok';
    attempts.attempts_ok_total++;
  } catch (e) {
    attempts.attempts_failed_total++;
    throw e;
  } finally {
    attempts.attempts_in_flight--;
    console.log(
      JSON.stringify({
        service: 'worker',
        event: 'attempt',
        requestId: id,
        outcome,
        durationMs: Math.round(performance.now() - start),
      }),
    );
  }
}
