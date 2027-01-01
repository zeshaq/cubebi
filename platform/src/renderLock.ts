import type pg from 'pg';
import { HttpError } from './errors.js';

// CUBE / RNDR. Both callers use this session lock without holding a
// transaction open during the browser's reads on other connections.
const RENDER_LOCK = [0x43554245, 0x524e4452];

function unavailable(): never {
  throw new HttpError(503, 'Renderer unavailable');
}

export async function withRenderLock<T>(pool: pg.Pool, run: () => Promise<T>): Promise<T> {
  const client = await pool.connect().catch(unavailable);
  let broken = false;
  let reusable = false;
  const onError = () => {
    broken = true;
  };
  client.on('error', onError);
  try {
    const acquired = await client
      .query<{ locked: boolean }>('SELECT pg_try_advisory_lock($1, $2) AS locked', RENDER_LOCK)
      .catch(unavailable);
    const locked = acquired.rows[0]?.locked;
    if (broken || typeof locked !== 'boolean') unavailable();
    if (!locked) {
      reusable = true;
      throw new HttpError(503, 'Renderer busy');
    }

    let result: T;
    try {
      result = await run();
    } finally {
      // Even a refused render must release the lock. Never pool a session
      // whose lock state is uncertain or return a file after losing it.
      if (!broken) {
        const released = await client
          .query<{ unlocked: boolean }>('SELECT pg_advisory_unlock($1, $2) AS unlocked', RENDER_LOCK)
          .catch(() => undefined);
        reusable = released?.rows[0]?.unlocked === true;
      }
    }
    if (broken || !reusable) unavailable();
    return result;
  } finally {
    client.off('error', onError);
    client.release(broken || !reusable);
  }
}
