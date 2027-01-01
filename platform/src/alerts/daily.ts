import type pg from 'pg';
import { visibleChecks, type AlertOwner, type StoredCheck } from './check.js';
import type { AlertRule, AlertTarget } from './target.js';
import type { Schedule } from '../schedule.js';
import { nextRun } from '../schedule.js';
import { HttpError } from '../errors.js';

// Baselines for daily runs live and die with the schedule. The inbox has
// only pointers. Retain the minimum numbers to explain a recent crossing.
export type Match = {
  checkedAt: string;
  runId: number;
  numbers: { value: number; percent?: number; low?: number; high?: number };
};
export type DailyState = Pick<StoredCheck, 'basis' | 'check_state' | 'earlier'> & { matches: Match[] };
export type DailyRow = {
  id: number;
  target_id: number;
  form: Schedule;
  state: 'active' | 'paused' | 'stopped';
  next_run_at: Date;
  reason: string;
  alert_state: DailyState | null;
};

type Definition = { id: number; measure: string; rule: AlertRule };

const fields = 'id,target_id,form,state,next_run_at,reason,alert_state';
export const DAILY_SQL = {
  list: `SELECT ${fields} FROM schedules WHERE kind='alert' AND owner_sub=$1 AND issuer=$2 AND target_id=ANY($3::int[])`,
  definition: 'SELECT id,measure,rule FROM report_alerts WHERE report_id=$1 AND owner_sub=$2 AND id=$3 FOR UPDATE',
  lock: `SELECT ${fields},issuer,owner_sub FROM schedules WHERE kind='alert' AND target_id=$1 FOR UPDATE`,
};

export function dailyView(
  owner: AlertOwner,
  reportId: number,
  target: AlertTarget | undefined,
  definition: Definition,
  schedule: DailyRow,
) {
  const saved = schedule.alert_state;
  return {
    form: schedule.form,
    state: schedule.state,
    reason: schedule.reason,
    nextRunAt: schedule.state === 'active' ? schedule.next_run_at : null,
    checks: target && saved ? visibleChecks(owner, reportId, target, { ...definition, ...saved }) : [],
  };
}

// Called with the report locked. Lock the personal condition before its
// schedule, then read the current runs after the scheduler has released it.
export async function changeDaily(
  db: pg.PoolClient,
  owner: AlertOwner,
  issuer: string,
  reportId: number,
  alertId: number,
  target: AlertTarget | undefined,
  form: Schedule | null,
) {
  const definition = (await db.query<Definition>(DAILY_SQL.definition, [reportId, owner.userSub, alertId])).rows[0];
  if (!definition) throw new HttpError(404, 'Not found');
  const old = (await db.query<DailyRow & { issuer: string; owner_sub: string }>(DAILY_SQL.lock, [alertId])).rows[0];
  if (old && (old.issuer !== issuer || old.owner_sub !== owner.userSub)) throw new HttpError(404, 'Not found');
  if (old) {
    const busy = await db.query(
      "SELECT 1 FROM job_runs WHERE schedule_id=$1 AND status IN ('queued','running','waiting','held') LIMIT 1",
      [old.id],
    );
    if (busy.rowCount) throw new HttpError(409, 'Wait for the daily check to finish');
  }
  if (!form) {
    if (!old) throw new HttpError(404, 'Not found');
    await db.query('DELETE FROM schedules WHERE id=$1', [old.id]);
    return null;
  }
  if (!target?.measures.includes(definition.measure))
    throw new HttpError(409, 'This report no longer supports the saved condition');
  if (old?.state === 'paused') throw new HttpError(409, 'An administrator has paused this schedule');
  // Replacing the time on an active alert must not re-arm a current match.
  const next = nextRun(form, new Date());
  const changed = old
    ? await db.query<DailyRow>(
        `UPDATE schedules SET form=$2,next_run_at=$3,
        alert_state=CASE WHEN state='active' THEN alert_state END, failures=0,state='active',reason='',updated_at=now()
        WHERE id=$1 RETURNING ${fields}`,
        [old.id, form, next],
      )
    : await db.query<DailyRow>(
        `INSERT INTO schedules(kind,target_id,owner_sub,issuer,form,next_run_at)
      VALUES('alert',$1,$2,$3,$4,$5) RETURNING ${fields}`,
        [alertId, owner.userSub, issuer, form, next],
      );
  return dailyView(owner, reportId, target, definition, changed.rows[0]!);
}
