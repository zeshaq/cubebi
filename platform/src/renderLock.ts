import type pg from 'pg';
import { HttpError } from './errors.js';

// CUBE / RNDR. Both callers use this session lock without holding a
// transaction open during the browser's reads on other connections.
const RENDER_LOCK = [0x43554245, 0x524e4452];

function unavailable(): never {
  throw new HttpError(503, 'Renderer unavailable');
}

export async function withRenderLock<T>(pool: pg.Pool, run: (lockLost: AbortSignal) => Promise<T>): Promise<T> {
  const client = await pool.connect().catch(unavailable);
  const lost = new AbortController();
  let reusable = false;
  const onError = () => {
    // Stop further ticket reads immediately, even while the original
    // renderer request is still settling.
    lost.abort();
  };
  client.on('error', onError);
  try {
    const acquired = await client
      .query<{ locked: boolean }>('SELECT pg_try_advisory_lock($1, $2) AS locked', RENDER_LOCK)
      .catch(unavailable);
    const locked = acquired.rows[0]?.locked;
    if (lost.signal.aborted || typeof locked !== 'boolean') unavailable();
    if (!locked) {
      reusable = true;
      throw new HttpError(503, 'Renderer busy');
    }

    let result: T;
    try {
      result = await run(lost.signal);
    } finally {
      // Even a refused render must release the lock. Never pool a session
      // whose lock state is uncertain or return a file after losing it.
      if (!lost.signal.aborted) {
        const released = await client
          .query<{ unlocked: boolean }>('SELECT pg_advisory_unlock($1, $2) AS unlocked', RENDER_LOCK)
          .catch(() => undefined);
        reusable = released?.rows[0]?.unlocked === true;
      }
    }
    if (lost.signal.aborted || !reusable) unavailable();
    return result;
  } finally {
    client.off('error', onError);
    client.release(lost.signal.aborted || !reusable);
  }
}
