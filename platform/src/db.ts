// The bi_app database: the connection pool. Its schema is created and changed only by the migrations in
// platform/migrations, applied by src/migrate.ts in the one-shot cubebi-migrate container (ADR 0020).
import pg from 'pg';

export function createPool(connectionString: string): pg.Pool {
  const pool = new pg.Pool({ connectionString, max: 10 });
  // Without a listener, an error on an idle connection (e.g. a database restart) crashes the process.
  pool.on('error', (e) => console.error('Idle database connection error:', e.message));
  return pool;
}
