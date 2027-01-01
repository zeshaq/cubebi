import type pg from 'pg';
import { basisFor, checkAlert, type AlertOwner, type StoredCheck } from '../alerts/check.js';
import type { DailyState, Match } from '../alerts/daily.js';
import { alertLoader } from '../alerts/load.js';
import { startsAgain } from '../alerts/state.js';
import { alertTarget } from '../alerts/target.js';
import { contentIdentity, loadContent, reportObject, type ReportRow } from '../contentAccess.js';
import { inSnapshot } from '../db.js';
import { DisabledOwnerError, jobDirectory, resolveOwner } from './owner.js';
import { StopAlert, type Handler } from './runner.js';

type Row = ReportRow &
  Pick<StoredCheck, 'measure' | 'rule'> & {
    alert_state: DailyState | null;
    version: number;
    schedule_revision: string;
  };

export function alertHandler(pool: pg.Pool, env: NodeJS.ProcessEnv): Handler {
  const { directory, provider, send } = jobDirectory(env);
  const cubeApiSecret = env.CUBEJS_API_SECRET;
  if (!cubeApiSecret || !cubeApiSecret.trim()) throw new Error('Scheduled alerts require Cube');
  return {
    repeatable: false,
    async run(job, signal) {
      if (job.kind !== 'alert' || !job.schedule_id || job.issuer !== provider.issuer) throw Error('Unknown schedule');
      const resolve = async () => {
        try {
          return await resolveOwner(directory, job.person_sub, signal, send);
        } catch (e) {
          if (e instanceof DisabledOwnerError) throw new StopAlert('no_access');
          throw e;
        }
      };
      // Re-read the same active schedule and permissions when publishing.
      // Its own run must still own the claim, including after recovery.
      const read = async (db: pg.PoolClient, owner: AlertOwner, lock: boolean) => {
        const row = (
          await db.query<Row>(
            `SELECT r.id,r.owner_sub,r.folder_id,r.query_kind,r.query,r.version,a.measure,a.rule,s.alert_state,
               extract(epoch FROM s.updated_at)::text AS schedule_revision
             FROM reports r JOIN report_alerts a ON a.report_id=r.id
             JOIN schedules s ON s.target_id=a.id AND s.owner_sub=a.owner_sub AND s.kind='alert'
             JOIN job_runs j ON j.schedule_id=s.id AND j.person_sub=s.owner_sub AND j.kind=s.kind AND j.target_id=s.target_id
            WHERE s.state='active' AND s.issuer=$1 AND s.owner_sub=$2 AND s.id=$3 AND a.id=$4
              AND j.id=$5 AND j.status='running' AND j.attempt=$6 ${lock ? 'FOR UPDATE OF r,a,s,j' : ''}`,
            [job.issuer, job.person_sub, job.schedule_id, job.target_id, job.id, job.attempt],
          )
        ).rows[0];
        if (!row) throw Error('Daily check no longer active');
        const object = reportObject(row);
        if (!(await loadContent(db, [object])).mayView(contentIdentity(owner), object))
          throw new StopAlert('no_access');
        const plan = alertTarget(row);
        if (!('target' in plan) || !plan.target.measures.includes(row.measure)) throw new StopAlert('not_watchable');
        const saved: StoredCheck = {
          measure: row.measure,
          rule: row.rule,
          generation: 0,
          basis: row.alert_state?.basis ?? null,
          check_state: row.alert_state?.check_state ?? null,
          earlier: row.alert_state?.earlier ?? [],
        };
        return { row, target: plan.target, saved };
      };
      const owner = await resolve();
      const { row, target, saved } = await inSnapshot(pool, (db) => read(db, owner, false));
      signal.throwIfAborted();
      const load = alertLoader({ cubeUrl: 'http://cube:4000', cubeApiSecret }, { signal, requestId: job.request_id });
      const check = await checkAlert(owner, row.id, target, saved, load, job.planned_for);
      const confirmed = await resolve();
      signal.throwIfAborted();
      return async (db) => {
        const current = await read(db, confirmed, true);
        const basis = basisFor(confirmed, current.row.id, current.target, current.saved);
        if (
          row.version !== current.row.version ||
          row.schedule_revision !== current.row.schedule_revision ||
          startsAgain(check.basis, basis, false)
        )
          throw new Error('Alert context changed');
        const { fired, checkedAt, numbers } = check.result;
        // Only a new match has a notice. Discard its numbers when its
        // outcome ages out or checkAlert resets the underlying baseline.
        const matches: Match[] = (row.alert_state?.matches ?? []).filter((m) =>
          check.state.checks.slice(1).some((c) => c.fired && c.checkedAt === m.checkedAt),
        );
        if (fired && numbers.value !== null) {
          const { value, percent, low, high } = numbers;
          matches.unshift({ runId: job.id, checkedAt, numbers: { value, percent, low, high } });
          await db.query('SELECT pg_advisory_xact_lock(73112,hashtext($1))', [job.person_sub]);
          await db.query("INSERT INTO notices(person_sub,kind,detail) VALUES($1,'alert_fired',$2)", [
            job.person_sub,
            { alertId: job.target_id, runId: job.id },
          ]);
        }
        const state: DailyState = { basis, earlier: check.history, check_state: check.state, matches };
        await db.query('UPDATE schedules SET alert_state=$2 WHERE id=$1', [job.schedule_id, state]);
      };
    },
  };
}
