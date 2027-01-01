import type pg from 'pg';
import { contentIdentity } from '../contentAccess.js';
import { roleHolds } from '../permissions.js';
import type { SessionRow } from '../sessionStore.js';
import { identityFor } from '../viewAs.js';
import { deliveryContext } from './dashboardDelivery.js';

type Answer = { notice_id: number; answer?: string; answered_at?: Date };

// The list checks availability without retrieving text. Resolve the same delivery,
// successful run and current personal scope again when opening one notice.
export async function chatAnswers(
  db: pg.PoolClient,
  session: SessionRow,
  issuer: string | undefined,
  ids: number[],
  read = false,
) {
  const found = new Map<number, Answer>();
  const { sub } = contentIdentity(session);
  if (!ids.length || !issuer || !sub || session.viewAs != null) return found;
  const { role } = identityFor(session);
  if (role === 'viewer' || !roleHolds(role, 'cube.query')) return found;
  const { rows } = await db.query<Answer>(
    `SELECT n.id AS notice_id${read ? ',d.answer,d.answered_at' : ''}
       FROM notices n
       JOIN report_deliveries d ON d.id=(n.detail->>'deliveryId')::int AND d.owner_sub=n.person_sub
         AND d.answer_run_id=(n.detail->>'runId')::int
       JOIN schedules s ON s.kind='delivery' AND s.target_id=d.id AND s.owner_sub=d.owner_sub AND s.issuer=d.issuer
       JOIN job_runs j ON j.id=d.answer_run_id AND j.status='ok' AND j.person_sub=d.owner_sub
         AND j.schedule_id=s.id AND j.kind=s.kind AND j.target_id=d.id
       WHERE n.kind='chat_answer' AND n.id=ANY($1::int[]) AND n.person_sub=$2 AND d.issuer=$3
         AND d.chat_context=$4::jsonb AND d.answer_context=d.chat_context
         AND d.answered_at>now()-interval '1 day' AND s.state='active'`,
    [ids, sub, issuer, deliveryContext(session)],
  );
  for (const row of rows) found.set(row.notice_id, row);
  return found;
}
