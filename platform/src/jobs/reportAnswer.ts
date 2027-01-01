import type pg from 'pg';
import { contentIdentity, loadContent, reportObject, type ReportRow } from '../contentAccess.js';
import { roleHolds } from '../permissions.js';
import type { SessionRow } from '../sessionStore.js';
import { identityFor } from '../viewAs.js';
import { deliveryContext } from './dashboardDelivery.js';
import { StopDelivery } from './policy.js';
import type { Handler } from './runner.js';

type Owner = Pick<SessionRow, 'userSub' | 'claims' | 'viewAs'>;
type Job = Parameters<Handler['run']>[0];
type Source = Omit<ReportRow, 'query_kind' | 'query'>;

// The worker has already saved the answer and attempted any requested email.
// Publish only the reference, in the same transaction that finishes this run.
export function answerPublisher(job: Job, owner: Owner) {
  return async (db: pg.PoolClient) => {
    const who = contentIdentity(owner);
    const {
      rows: [row],
    } = await db.query<Source>(
      `SELECT r.id,r.folder_id,r.owner_sub
       FROM report_deliveries d JOIN reports r ON r.id=d.report_id
       JOIN schedules s ON s.kind='delivery' AND s.target_id=d.id AND s.owner_sub=d.owner_sub AND s.issuer=d.issuer
       WHERE d.id=$1 AND d.owner_sub=$2 AND d.issuer=$3 AND s.id=$4 AND s.state='active'
         AND d.answer_run_id=$5 AND d.answer_version=r.version AND d.answer_context=$6::jsonb AND r.query_kind='json'
       FOR SHARE OF r,d FOR UPDATE OF s`,
      [job.target_id, job.person_sub, job.issuer, job.schedule_id, job.id, deliveryContext(owner)],
    );
    if (
      !row ||
      who.sub !== job.person_sub ||
      !(await loadContent(db, [reportObject(row)])).mayView(who, reportObject(row))
    )
      throw new StopDelivery();
    await db.query('SELECT pg_advisory_xact_lock(73112, hashtext($1))', [who.sub]);
    await db.query("INSERT INTO notices(person_sub,kind,detail) VALUES($1,'report_answer',$2)", [
      who.sub,
      { deliveryId: job.target_id, runId: job.id },
    ]);
  };
}

type AnswerRow = Source & {
  notice_id: number;
  name: string;
  answer?: string;
  answered_at?: Date;
};

// A notification is never an access grant. Both lookups use the current session,
// report version and access policy. The list never selects private text.
export async function reportAnswers(
  db: pg.PoolClient,
  owner: Owner,
  issuer: string | undefined,
  ids: number[],
  read = false,
) {
  const who = contentIdentity(owner);
  const found = new Map<number, AnswerRow>();
  if (!ids.length || !issuer || !who.sub) return found;
  const { role } = identityFor(owner);
  if (role === 'viewer' || !roleHolds(role, 'cube.query')) return found;
  const { rows } = await db.query<AnswerRow>(
    `SELECT n.id AS notice_id,r.id,r.name,r.folder_id,r.owner_sub${read ? ',d.answer,d.answered_at' : ''}
     FROM notices n
     JOIN report_deliveries d ON d.id=(n.detail->>'deliveryId')::int AND d.owner_sub=n.person_sub
       AND d.answer_run_id=(n.detail->>'runId')::int
     JOIN reports r ON r.id=d.report_id AND d.answer_version=r.version AND r.query_kind='json'
     JOIN schedules s ON s.kind='delivery' AND s.target_id=d.id AND s.owner_sub=d.owner_sub AND s.issuer=d.issuer
     JOIN job_runs j ON j.id=d.answer_run_id AND j.status='ok' AND j.person_sub=d.owner_sub
       AND j.schedule_id=s.id AND j.kind=s.kind AND j.target_id=d.id
     WHERE n.kind='report_answer' AND n.id=ANY($1::int[]) AND n.person_sub=$2 AND d.issuer=$3
       AND d.answer_context=$4::jsonb AND d.answered_at>now()-interval '1 day' AND s.state='active'`,
    [ids, who.sub, issuer, deliveryContext(owner)],
  );
  const access = await loadContent(db, rows.map(reportObject));
  for (const row of rows) {
    if (access.mayView(who, reportObject(row))) found.set(row.notice_id, row);
  }
  return found;
}
