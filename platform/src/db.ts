// The bi_app database: the connection pool, and the schema step run at start until versioned migrations replace it
// (package 5 of the 1.1 plan).
import pg from 'pg';

export function createPool(connectionString: string): pg.Pool {
  const pool = new pg.Pool({ connectionString, max: 10 });
  // Without a listener, an error on an idle connection (e.g. a database restart) crashes the process.
  pool.on('error', (e) => console.error('Idle database connection error:', e.message));
  return pool;
}

// Idempotent schema changes applied at startup (fresh installs get the base tables from db/init).
export async function migrate(pool: pg.Pool): Promise<void> {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS query_log (
      id                    bigserial PRIMARY KEY,
      at                    timestamptz NOT NULL DEFAULT now(),
      request_id            text,
      status                text NOT NULL,
      event                 text NOT NULL,
      api_type              text,
      user_sub              text,
      query                 jsonb,
      sql                   text,
      duration_ms           integer,
      used_pre_aggregations boolean NOT NULL DEFAULT false,
      db_type               text,
      error                 text
    );
    CREATE INDEX IF NOT EXISTS query_log_at_idx ON query_log (at DESC);
    CREATE INDEX IF NOT EXISTS query_log_status_idx ON query_log (status, at DESC);
  `);
}
