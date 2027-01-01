// One queue, cancellation policy and owner limit across all delivery targets.
// Call these helpers in the transaction that reads and audits the owner's settings.
import type pg from 'pg';
import { HttpError } from '../errors.js';
import { nextRun, parseSchedule } from '../schedule.js';

type Existing = { id: number; run_now: boolean };
type Target = 'report' | 'dashboard' | 'chat';
const unfinished = "status IN ('queued','running','waiting','held')";
const busy = `(d.run_now OR EXISTS(SELECT 1 FROM job_runs WHERE schedule_id=s.id AND ${unfinished}))`;

function recentRun(target: Target) {
  const action =
    target === 'dashboard' ? 'dashboard.delivery.now' : target === 'chat' ? 'chat.schedule.now' : 'delivery.now';
  const object =
    target === 'chat'
      ? 'object_id IS NULL'
      : target === 'dashboard'
        ? 'object_id=d.dashboard_id::text'
        : 'object_id=d.report_id::text';
  const interval =
    target === 'dashboard'
      ? "CASE WHEN cardinality(d.dashboard_readers)>0 THEN interval '5 minutes' ELSE interval '1 minute' END"
      : "interval '1 minute'";
  return `(EXISTS(SELECT 1 FROM audit_log WHERE action='${action}' AND actor_sub=d.owner_sub
    AND ${object} AND at>now()-${interval})
  OR EXISTS(SELECT 1 FROM job_runs WHERE schedule_id=s.id AND created_at>now()-${interval}))`;
}

export function deliveryStatus(target: Target) {
  const recent = recentRun(target);
  return `s.state,s.reason,s.next_run_at AS "nextRunAt",
      ${busy} AS busy, ${recent} AS recent,
      CASE WHEN d.run_now THEN jsonb_build_object('requestId',d.pending_request_id,'status','queued')
        ELSE (SELECT jsonb_build_object('requestId',request_id,'status',status) FROM job_runs
              WHERE schedule_id=s.id AND trigger='now' ORDER BY id DESC LIMIT 1) END AS manual,
      CASE WHEN d.run_now THEN 'queued' ELSE (SELECT status FROM job_runs WHERE schedule_id=s.id
        ORDER BY (${unfinished}) DESC,id DESC LIMIT 1) END AS "lastStatus"`;
}

export async function lockSchedule(db: pg.PoolClient, old: Existing | undefined, owner: string, issuer: string) {
  // Serialize with scheduled tick before taking a fresh snapshot of runs.
  return old
    ? (
        await db.query<{ id: number }>(
          "SELECT id FROM schedules WHERE kind='delivery' AND target_id=$1 AND owner_sub=$2 AND issuer=$3 FOR UPDATE",
          [old.id, owner, issuer],
        )
      ).rows[0]
    : undefined;
}

export async function queueDelivery(db: pg.PoolClient, old: Existing, target: Target, accepted: string) {
  const recent = recentRun(target);
  const queued = await db.query(
    `UPDATE report_deliveries d SET run_now=true,pending_request_id=$2,pending_accepted_at=clock_timestamp()
     FROM schedules s WHERE d.id=$1 AND s.kind='delivery' AND s.target_id=d.id AND s.state='active'
     AND s.owner_sub=d.owner_sub AND s.issuer=d.issuer AND NOT ${busy} AND NOT ${recent}`,
    [old.id, accepted],
  );
  if (!queued.rowCount) throw new HttpError(409, 'Schedule paused, busy or recently run');
}

export async function clearDelivery(
  db: pg.PoolClient,
  old: Existing,
  schedule: { id: number } | undefined,
  replacing: boolean,
) {
  if (old.run_now && replacing) throw new HttpError(409, 'Delivery pending');
  const active = schedule
    ? (
        await db.query<{ id: number; status: string }>(
          `SELECT id,status FROM job_runs WHERE schedule_id=$1 AND ${unfinished} LIMIT 1`,
          [schedule.id],
        )
      ).rows[0]
    : undefined;
  if (active) {
    if (replacing || active.status !== 'queued') throw new HttpError(409, 'Delivery busy');
    // The cleanup trigger records cancellation. Refuse if dispatch won the claim.
    const locked = await db.query("SELECT id FROM job_runs WHERE id=$1 AND status='queued' FOR UPDATE", [active.id]);
    if (!locked.rowCount) throw new HttpError(409, 'Delivery busy');
  }
  const cancelled = old.run_now || !!active;
  await db.query('DELETE FROM report_deliveries WHERE id=$1', [old.id]);
  return cancelled;
}

export async function saveDelivery(
  db: pg.PoolClient,
  owner: string,
  issuer: string,
  settings: unknown,
  insert: { text: string; values: unknown[] },
) {
  const form = parseSchedule(settings, { forms: ['day', 'week', 'month'] });
  await db.query('SELECT pg_advisory_xact_lock(73114,hashtext($1))', [owner]);
  const quota = await db.query(
    `SELECT 1 FROM report_deliveries WHERE owner_sub=$1 AND NOT EXISTS (
      SELECT 1 FROM schedules s WHERE s.kind='delivery' AND s.target_id=report_deliveries.id
      AND s.owner_sub=report_deliveries.owner_sub AND s.issuer=report_deliveries.issuer
      AND s.state='stopped' AND s.reason='no_access'
    ) LIMIT 20`,
    [owner],
  );
  if (quota.rows.length >= 20) throw new HttpError(409, 'Limit of 20 schedules');
  const saved = (await db.query<{ id: number }>(insert.text, insert.values)).rows[0]!;
  await db.query(
    "INSERT INTO schedules(kind,target_id,owner_sub,issuer,form,next_run_at) VALUES('delivery',$1,$2,$3,$4,$5)",
    [saved.id, owner, issuer, form, nextRun(form, new Date())],
  );
}
