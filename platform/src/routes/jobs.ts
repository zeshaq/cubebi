// Metadata only. Neither history nor its drill-down grants access to a target.
import type { Express } from 'express';
import type pg from 'pg';
import { HttpError, wrap } from '../errors.js';
import { PATHS } from '../permissions.js';
import { readSchedule, StoredScheduleError } from '../schedule.js';
import { parseDbId } from '../validate.js';

const size = 25;

function owner(subject: 's.owner_sub' | 'r.person_sub') {
  return `(SELECT actor_name FROM audit_log WHERE actor_sub=${subject} AND action='sign-in'
           ORDER BY at DESC,id DESC LIMIT 1) AS owner`;
}

const schedules = `
  SELECT s.id,s.kind,${owner('s.owner_sub')},s.state,s.reason,s.next_run_at AS "nextRunAt",s.form,
    last.status AS "lastStatus",last.held_since AS "heldSince",last.planned_for AS "plannedFor"
  FROM schedules s LEFT JOIN LATERAL (
    SELECT status,held_since,planned_for FROM job_runs WHERE schedule_id=s.id AND parent_id IS NULL
    ORDER BY id DESC LIMIT 1
  ) last ON true
  WHERE ($1::int IS NULL OR s.id<$1) ORDER BY s.id DESC LIMIT ${size + 1}`;

const runs = `
  SELECT r.id,r.kind,${owner('r.person_sub')},r.status,r.reason,r.started_at AS "startedAt",
    r.ended_at AS "endedAt",r.planned_for AS "plannedFor",r.attempt,r.schedule_id AS "scheduleId",
    r.held_since AS "heldSince",r.missed_count AS "missedCount",r.retry_at AS "retryAt",
    CASE WHEN r.started_at IS NOT NULL AND r.ended_at IS NOT NULL
         THEN greatest(0,round(extract(epoch FROM (r.ended_at-r.started_at))*1000))::float8 END AS "durationMs",
    (SELECT count(*)::int FROM job_runs c WHERE c.parent_id=r.id) AS "childCount"
  FROM job_runs r WHERE ($1::int IS NULL OR r.id<$1) AND ($2::int IS NULL OR r.schedule_id=$2)
    AND (($3::int IS NULL AND r.parent_id IS NULL) OR r.parent_id=$3)
  ORDER BY r.id DESC LIMIT ${size + 1}`;

function safeForm(value: unknown) {
  try {
    return readSchedule(value);
  } catch (error) {
    if (error instanceof StoredScheduleError) return null;
    throw error;
  }
}

export function registerJobs(app: Express, pool: pg.Pool): void {
  app.get(
    PATHS.adminJobs,
    wrap(async (req, res) => {
      const { view = 'runs', before, schedule, parent } = req.query;
      if (
        (view !== 'schedules' && view !== 'runs') ||
        Object.keys(req.query).some((key) => !['view', 'before', 'schedule', 'parent'].includes(key)) ||
        (schedule !== undefined && parent !== undefined) ||
        (view === 'schedules' && (schedule !== undefined || parent !== undefined))
      ) {
        throw new HttpError(400, 'Invalid job history selection');
      }
      const id = (value: unknown) => (value === undefined ? null : parseDbId(value));
      const { rows } =
        view === 'schedules'
          ? await pool.query<{ id: number; form?: unknown }>(schedules, [id(before)])
          : await pool.query<{ id: number; form?: unknown }>(runs, [id(before), id(schedule), id(parent)]);
      const items = rows.slice(0, size);
      if (view === 'schedules') for (const row of items) row.form = safeForm(row.form);
      res.json({ items, next: rows.length > size ? items.at(-1)?.id : null });
    }),
  );
}
