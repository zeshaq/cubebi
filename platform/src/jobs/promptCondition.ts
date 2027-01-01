import type pg from 'pg';
import { checkAlert, type AlertOwner, type StoredCheck } from '../alerts/check.js';
import { parseAlert } from '../alerts/definition.js';
import { alertLoader } from '../alerts/load.js';
import { alertTarget } from '../alerts/target.js';
import { contentIdentity, loadContent, reportObject, type ReportRow } from '../contentAccess.js';
import { deliveryContext } from './dashboardDelivery.js';
import { StopDelivery } from './policy.js';
import { answerPublisher } from './reportAnswer.js';
import type { Handler } from './runner.js';

type Job = Parameters<Handler['run']>[0];
type History = Pick<StoredCheck, 'basis' | 'check_state' | 'earlier'>;
export type ConditionalReport = ReportRow & {
  version: number;
  prompt_condition: ReturnType<typeof parseAlert> | null;
  condition_state: History | null;
  condition_current: boolean | null;
};

export async function checkPrompt(
  report: ConditionalReport,
  owner: AlertOwner,
  job: Job,
  cube: { cubeUrl: string; cubeApiSecret: string },
  signal: AbortSignal,
) {
  const plan = alertTarget(report);
  if (!('target' in plan) || !report.condition_current) throw new StopDelivery();
  const condition = parseAlert(report.prompt_condition, plan.target.measures);
  const previous = report.condition_state;
  const checked = await checkAlert(
    owner,
    report.id,
    plan.target,
    {
      ...condition,
      generation: 0,
      basis: previous?.basis ?? null,
      check_state: previous?.check_state ?? null,
      earlier: previous?.earlier ?? [],
    },
    alertLoader(cube, { signal, requestId: job.request_id }),
  );
  const { checkedAt, answer, timeZone, numbers } = checked.result;
  // Each scheduled or manual check has its own decision. Repeated matches
  // are eligible, even when an ordinary alert would suppress a second notice.
  const facts = answer === 'holds' ? { ...condition, checkedAt, timeZone, numbers } : null;
  const history = {
    basis: checked.basis,
    check_state: checked.state,
    earlier: checked.history,
    latest: { answer, checkedAt },
  };
  return {
    facts,
    publish(text: string | null) {
      if (Boolean(text) !== Boolean(facts)) throw new Error('Unexpected prompt outcome');
      return async (db: pg.PoolClient) => {
        // Count an observation only if this attempt still owns the schedule.
        // A skipped prompt also retires the previous answer and its Inbox link.
        const {
          rows: [row],
        } = await db.query<Pick<ReportRow, 'id' | 'owner_sub' | 'folder_id'>>(
          `SELECT r.id,r.owner_sub,r.folder_id FROM report_deliveries d
           JOIN reports r ON r.id=d.report_id AND r.version=d.condition_version
           JOIN schedules s ON s.kind='delivery' AND s.target_id=d.id AND s.owner_sub=d.owner_sub AND s.issuer=d.issuer
           JOIN job_runs j ON j.schedule_id=s.id AND j.person_sub=d.owner_sub AND j.kind=s.kind AND j.target_id=d.id
           WHERE d.id=$1 AND d.owner_sub=$2 AND d.issuer=$3 AND s.id=$4 AND s.state='active'
             AND j.id=$5 AND j.attempt=$6 AND j.status='running'
             AND d.condition_context=$7::jsonb AND d.prompt_condition=$8::jsonb AND r.id=$9 AND r.version=$10
           FOR UPDATE OF d,s,j FOR SHARE OF r`,
          [
            job.target_id,
            job.person_sub,
            job.issuer,
            job.schedule_id,
            job.id,
            job.attempt,
            deliveryContext(owner),
            condition,
            report.id,
            report.version,
          ],
        );
        const who = contentIdentity(owner);
        if (
          !row ||
          who.sub !== job.person_sub ||
          !(await loadContent(db, [reportObject(row)])).mayView(who, reportObject(row))
        )
          throw new StopDelivery();
        await db.query(
          `UPDATE report_deliveries SET condition_state=$2,answer=$3,
             answer_run_id=$4,answer_context=CASE WHEN $3::text IS NOT NULL THEN condition_context END,
             answer_version=CASE WHEN $3::text IS NOT NULL THEN condition_version END,
             answered_at=CASE WHEN $3::text IS NOT NULL THEN now() END WHERE id=$1`,
          [job.target_id, history, text, text ? job.id : null],
        );
        if (text) await answerPublisher(job, owner)(db);
      };
    },
  };
}
