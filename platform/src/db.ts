// The bi_app database: the connection pool. Its schema is created and changed only by the migrations in
// platform/migrations, applied by src/migrate.ts in the one-shot cubebi-migrate container (ADR 0020).
import pg from 'pg';

export function createPool(connectionString: string): pg.Pool {
  const pool = new pg.Pool({ connectionString, max: 10 });
  // Without a listener, an error on an idle connection (e.g. a database restart) crashes the process.
  pool.on('error', (e) => console.error('Idle database connection error:', e.message));
  return pool;
}

/**
 * Runs fn in one transaction on a client of the pool: BEGIN, fn, COMMIT; anything fn throws sends ROLLBACK (never
 * COMMIT) and is thrown again. The content routes use it so that a change and its audit record commit together or not at
 * all (plan 1.7 package 1, rule 3). While the client is checked out the pool's own listener is off, so a listener of its
 * own marks it broken on a lost connection (as src/session.ts's store does); a client whose ROLLBACK failed is released
 * as broken too, so the pool drops it.
 */
export function inTransaction<T>(pool: Pick<pg.Pool, 'connect'>, fn: (db: pg.PoolClient) => Promise<T>): Promise<T> {
  return run(pool, 'BEGIN', fn);
}

/** What opens a read of several statements that must see one state of the database. */
export const SNAPSHOT = 'BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY';

/**
 * Runs fn in one read-only transaction whose statements all see the same snapshot. The content reads use it, so that an
 * object is never shown by a grant or a folder of another moment (ADR 0041).
 */
export function inSnapshot<T>(pool: Pick<pg.Pool, 'connect'>, fn: (db: pg.PoolClient) => Promise<T>): Promise<T> {
  return run(pool, SNAPSHOT, fn);
}

async function run<T>(
  pool: Pick<pg.Pool, 'connect'>,
  begin: string,
  fn: (db: pg.PoolClient) => Promise<T>,
): Promise<T> {
  const client = await pool.connect();
  let broken = false;
  const onError = (): void => {
    broken = true;
  };
  client.on('error', onError);
  try {
    await client.query(begin);
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {
      broken = true;
    });
    throw e;
  } finally {
    client.off('error', onError);
    client.release(broken);
  }
}
