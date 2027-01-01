import type pg from 'pg';
import { nextRun, readSchedule } from '../schedule.js';

interface ScheduleRow {
  id: number;
  form: unknown;
  state: string;
  next_run_at: Date | null;
  reason: string | null;
  failures: number;
  updated_at: Date;
}

/**
 * Pauses or resumes one schedule. The caller already holds an authorized transaction, so the row is locked
 * with FOR UPDATE and the change commits or rolls back with the caller's audit record. Returns false when the
 * schedule is absent or in the wrong state: only an active schedule can pause and only a paused one can resume.
 */
export async function controlSchedule(
  db: Pick<pg.PoolClient, 'query'>,
  id: number,
  action: 'pause' | 'resume',
): Promise<boolean> {
  const { rows } = await db.query<ScheduleRow>(
    'SELECT id, form, state, next_run_at, reason, failures, updated_at FROM public.schedules WHERE id = $1 FOR UPDATE',
    [id],
  );
  const row = rows[0];
  if (!row) return false;
  if (action === 'pause') {
    if (row.state !== 'active') return false;
    await db.query(
      "UPDATE public.schedules SET state = 'paused', reason = 'admin', alert_state = NULL, updated_at = now() WHERE id = $1",
      [id],
    );
    return true;
  }
  if (row.state !== 'paused') return false;
  const { rows: nowRows } = await db.query<{ now: Date }>('SELECT clock_timestamp() AS now');
  const now = nowRows[0]?.now;
  if (!now) throw new Error('database returned no now()');
  const next = nextRun(readSchedule(row.form), now);
  await db.query(
    "UPDATE public.schedules SET state = 'active', reason = '', next_run_at = $2, updated_at = now() WHERE id = $1",
    [id, next],
  );
  return true;
}
